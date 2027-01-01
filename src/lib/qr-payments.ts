import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { requireOrgActionInTx } from './authorization'
import { postVerifiedSimulatedQrInTx } from './collections'
import { withPersonOrgTx, withProviderEventTx } from './db'
import { formatPhpCentavos } from './money'
import { AppError } from './organizations'
import {
  MOCK_QR_PROVIDER,
  SYSTEM_QR_MOCK_PERSON_ID,
  buildSimulatedQrDisplay,
  canonicalizeMockEvent,
  verifyMockProviderEventSignature,
  type MockProviderEventPayload,
  type MockProviderOutcome,
} from './qr-provider'

const DEFAULT_ATTEMPT_TTL_MS = 15 * 60 * 1000

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('INVALID_INPUT', `${field} is required`, 400)
  }
  return value.trim()
}

function parseIsoTimestamp(value: unknown, field: string): Date {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('INVALID_INPUT', `${field} must be a valid ISO timestamp`, 400)
  }
  const d = new Date(value.trim())
  if (Number.isNaN(d.getTime())) {
    throw new AppError('INVALID_INPUT', `${field} must be a valid ISO timestamp`, 400)
  }
  return d
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex')
}

async function insertReviewItemInProviderTx(
  tx: PoolClient,
  params: {
    orgId: string
    obligationId: string | null
    operationKey: string | null
    reasonCode:
      | 'mismatched_evidence'
      | 'duplicate_payment_after_settled'
      | 'late_success_after_expiry'
    summary: string
    amountCentavos: number | null
    currency: string
    correlationRef: string | null
    observedAt: Date
  },
): Promise<string> {
  const reviewId = `rev_${crypto.randomUUID().slice(0, 12)}`
  const safeAmount =
    params.amountCentavos !== null &&
    Number.isInteger(params.amountCentavos) &&
    params.amountCentavos > 0 &&
    params.amountCentavos <= 100000000
      ? params.amountCentavos
      : null

  await tx.query(
    `INSERT INTO public.collection_review_items
       (id, org_id, obligation_id, operation_key, source_channel, reason_code,
        summary, amount_centavos, currency, correlation_ref, status, created_by_person_id, observed_at)
     VALUES ($1, $2, $3, $4, 'simulated_qr', $5, $6, $7, $8, $9, 'open', $10, $11)`,
    [
      reviewId,
      params.orgId,
      params.obligationId,
      params.operationKey,
      params.reasonCode,
      params.summary,
      safeAmount,
      params.currency,
      params.correlationRef ? params.correlationRef.slice(0, 120) : null,
      SYSTEM_QR_MOCK_PERSON_ID,
      params.observedAt.toISOString(),
    ],
  )
  return reviewId
}

export async function createQrCheckoutAttempt(params: {
  pool: Pool
  personId: string
  orgId: string
  obligationId: string
  now: Date
  ttlMs?: number
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const obligationId = requireNonEmpty(params.obligationId, 'obligationId')
  const ttlMs = params.ttlMs ?? DEFAULT_ATTEMPT_TTL_MS
  if (!Number.isFinite(ttlMs) || ttlMs < 1000 || ttlMs > 24 * 60 * 60 * 1000) {
    throw new AppError('INVALID_INPUT', 'ttlMs must be between 1000 and 86400000', 400)
  }

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      const auth = await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'dues:view_self',
        now: params.now,
      })

      const oblRes = await tx.query(
        `SELECT o.id, o.org_id, o.membership_id, o.currency, o.amount_centavos,
                COALESCE(a.amount_centavos, 0)::int AS allocated_centavos
         FROM public.obligations o
         LEFT JOIN public.allocations a ON a.obligation_id = o.id AND a.org_id = o.org_id
         WHERE o.org_id = $1 AND o.id = $2`,
        [orgId, obligationId],
      )
      if (!oblRes.rowCount || oblRes.rowCount === 0) {
        throw new AppError('FORBIDDEN', 'Access denied for this obligation', 403)
      }
      const obl = oblRes.rows[0]
      if (obl.membership_id !== auth.membershipId) {
        throw new AppError('FORBIDDEN', 'Access denied for this obligation', 403)
      }
      if (Number(obl.allocated_centavos) >= Number(obl.amount_centavos)) {
        throw new AppError('CONFLICT', 'This obligation is already settled', 409)
      }

      const acctRes = await tx.query(
        `SELECT id, provider_account_ref
         FROM public.mock_provider_accounts
         WHERE org_id = $1 AND provider = $2 AND status = 'active'
         ORDER BY id ASC
         LIMIT 1`,
        [orgId, MOCK_QR_PROVIDER],
      )
      if (!acctRes.rowCount || acctRes.rowCount === 0) {
        throw new AppError('CONFLICT', 'No active simulated QR account for this organization', 409)
      }
      const acct = acctRes.rows[0]

      const attemptId = `qra_${crypto.randomUUID().slice(0, 12)}`
      const internalRef = `CAT-QR-${orgId.replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase()}-${crypto
        .randomUUID()
        .replaceAll('-', '')
        .slice(0, 10)
        .toUpperCase()}`
      const createdAt = params.now
      const expiresAt = new Date(createdAt.getTime() + ttlMs)

      const insRes = await tx.query(
        `INSERT INTO public.payment_attempts
           (id, org_id, obligation_id, membership_id, provider_account_id, provider_account_ref,
            internal_ref, currency, amount_centavos, status, created_by_person_id, created_at, expires_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10, $11, $12, $11)
         RETURNING *`,
        [
          attemptId,
          orgId,
          obligationId,
          auth.membershipId,
          acct.id,
          acct.provider_account_ref,
          internalRef,
          obl.currency,
          Number(obl.amount_centavos),
          params.personId,
          createdAt.toISOString(),
          expiresAt.toISOString(),
        ],
      )

      const attempt = insRes.rows[0]
      return {
        attempt: {
          ...attempt,
          formatted_amount: formatPhpCentavos(Number(attempt.amount_centavos)),
        },
        simulatedQr: buildSimulatedQrDisplay(internalRef, Number(attempt.amount_centavos)),
        notice:
          'Simulated QR attempt created. A redirect or screenshot never marks this obligation paid; only verified mock provider evidence can clear the balance.',
      }
    },
    params.now,
  )
}

export async function getQrCheckoutAttempt(params: {
  pool: Pool
  personId: string
  orgId: string
  attemptId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const attemptId = requireNonEmpty(params.attemptId, 'attemptId')

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      const auth = await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'dues:view_self',
        now: params.now,
      })

      const res = await tx.query(
        `SELECT pa.*,
                o.amount_centavos AS obligation_amount_centavos,
                COALESCE(a.amount_centavos, 0)::int AS obligation_allocated_centavos,
                r.receipt_number,
                public.count_open_reviews_for_obligation(pa.org_id, pa.obligation_id) AS open_review_count
         FROM public.payment_attempts pa
         JOIN public.obligations o ON o.id = pa.obligation_id AND o.org_id = pa.org_id
         LEFT JOIN public.allocations a ON a.obligation_id = pa.obligation_id AND a.org_id = pa.org_id
         LEFT JOIN public.receipts r ON r.id = pa.receipt_id AND r.org_id = pa.org_id
         WHERE pa.org_id = $1 AND pa.id = $2`,
        [orgId, attemptId],
      )
      if (!res.rowCount || res.rowCount === 0) {
        throw new AppError('FORBIDDEN', 'Access denied for this payment attempt', 403)
      }
      const row = res.rows[0]
      const canViewOrg =
        auth.effectiveRoles.includes('treasurer') || auth.effectiveRoles.includes('collector')
      if (!canViewOrg && row.membership_id !== auth.membershipId) {
        throw new AppError('FORBIDDEN', 'Access denied for this payment attempt', 403)
      }

      const obligationBalanceCentavos =
        Number(row.obligation_amount_centavos) - Number(row.obligation_allocated_centavos)
      return {
        attempt: {
          ...row,
          formatted_amount: formatPhpCentavos(Number(row.amount_centavos)),
          obligation_balance_centavos: obligationBalanceCentavos,
          formatted_obligation_balance: formatPhpCentavos(obligationBalanceCentavos),
        },
        simulatedQr: buildSimulatedQrDisplay(row.internal_ref as string, Number(row.amount_centavos)),
        now: params.now.toISOString(),
      }
    },
    params.now,
  )
}

export async function handleUnverifiedQrReturn(params: {
  pool: Pool
  personId: string
  orgId: string
  attemptId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const attemptId = requireNonEmpty(params.attemptId, 'attemptId')

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      const auth = await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'dues:view_self',
        now: params.now,
      })

      // Serialize with cancel/webhook transitions on the same attempt without FOR UPDATE (RLS USING hides non-pending rows).
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_qr_attempt:${orgId}:${attemptId}`,
      ])

      const res = await tx.query(
        'SELECT * FROM public.payment_attempts WHERE org_id = $1 AND id = $2',
        [orgId, attemptId],
      )
      if (!res.rowCount || res.rowCount === 0 || res.rows[0].membership_id !== auth.membershipId) {
        throw new AppError('FORBIDDEN', 'Access denied for this payment attempt', 403)
      }
      const current = res.rows[0]

      if (current.status === 'pending') {
        await tx.query(
          `UPDATE public.payment_attempts
           SET last_return_at = $3, updated_at = $3
           WHERE org_id = $1 AND id = $2 AND status = 'pending'`,
          [orgId, attemptId, params.now.toISOString()],
        )
      }

      const balRes = await tx.query(
        `SELECT o.amount_centavos, COALESCE(a.amount_centavos, 0)::int AS allocated_centavos
         FROM public.obligations o
         LEFT JOIN public.allocations a ON a.obligation_id = o.id AND a.org_id = o.org_id
         WHERE o.org_id = $1 AND o.id = $2`,
        [orgId, current.obligation_id],
      )
      const obl = balRes.rows[0]
      const balanceCentavos = Number(obl.amount_centavos) - Number(obl.allocated_centavos)

      return {
        verified: false,
        status: current.status as string,
        obligationBalanceCentavos: balanceCentavos,
        formattedObligationBalance: formatPhpCentavos(balanceCentavos),
        message:
          current.status === 'paid'
            ? 'This attempt already has verified payment evidence on record.'
            : 'Return received without verified provider confirmation. Your balance remains unchanged until verified evidence arrives.',
      }
    },
    params.now,
  )
}

export async function cancelQrCheckoutAttempt(params: {
  pool: Pool
  personId: string
  orgId: string
  attemptId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const attemptId = requireNonEmpty(params.attemptId, 'attemptId')

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      const auth = await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'dues:view_self',
        now: params.now,
      })

      // Serialize with cancel/webhook transitions on the same attempt without FOR UPDATE (RLS USING hides non-pending rows).
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_qr_attempt:${orgId}:${attemptId}`,
      ])

      const res = await tx.query(
        'SELECT * FROM public.payment_attempts WHERE org_id = $1 AND id = $2',
        [orgId, attemptId],
      )
      if (!res.rowCount || res.rowCount === 0 || res.rows[0].membership_id !== auth.membershipId) {
        throw new AppError('FORBIDDEN', 'Access denied for this payment attempt', 403)
      }
      const current = res.rows[0]
      if (current.status === 'cancelled') {
        return { attempt: current, idempotent: true }
      }
      if (current.status !== 'pending') {
        throw new AppError('CONFLICT', `Cannot cancel attempt in status ${current.status}`, 409)
      }

      const updRes = await tx.query(
        `UPDATE public.payment_attempts
         SET status = 'cancelled', updated_at = $3
         WHERE org_id = $1 AND id = $2 AND status = 'pending'
         RETURNING *`,
        [orgId, attemptId, params.now.toISOString()],
      )
      if (!updRes.rowCount || updRes.rowCount === 0) {
        throw new AppError('CONFLICT', 'Attempt could not be cancelled', 409)
      }
      return { attempt: updRes.rows[0], idempotent: false }
    },
    params.now,
  )
}

function parseMockEventPayload(rawBody: string): MockProviderEventPayload {
  let parsed: Record<string, unknown>
  try {
    const json = JSON.parse(rawBody) as unknown
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new Error('not object')
    }
    parsed = json as Record<string, unknown>
  } catch {
    throw new AppError('INVALID_INPUT', 'Malformed JSON event payload', 400)
  }

  const outcome = parsed.outcome
  if (outcome !== 'paid' && outcome !== 'failed' && outcome !== 'expired') {
    throw new AppError('INVALID_INPUT', 'Invalid provider event outcome', 400)
  }
  const amountCentavos = parsed.amountCentavos
  if (
    typeof amountCentavos !== 'number' ||
    !Number.isInteger(amountCentavos) ||
    amountCentavos <= 0 ||
    amountCentavos > 100000000
  ) {
    throw new AppError('INVALID_INPUT', 'amountCentavos must be a positive integer', 400)
  }
  const occurredAt = parseIsoTimestamp(parsed.occurredAt, 'occurredAt').toISOString()

  return {
    eventId: requireNonEmpty(parsed.eventId, 'eventId'),
    provider: requireNonEmpty(parsed.provider, 'provider'),
    providerAccountRef: requireNonEmpty(parsed.providerAccountRef, 'providerAccountRef'),
    providerPaymentId: requireNonEmpty(parsed.providerPaymentId, 'providerPaymentId'),
    attemptId: requireNonEmpty(parsed.attemptId, 'attemptId'),
    orgId: requireNonEmpty(parsed.orgId, 'orgId'),
    internalRef: requireNonEmpty(parsed.internalRef, 'internalRef'),
    outcome: outcome as MockProviderOutcome,
    amountCentavos,
    currency: requireNonEmpty(parsed.currency, 'currency'),
    occurredAt,
  }
}

export async function ingestMockProviderEvent(params: {
  pool: Pool
  rawBody: string
  signatureHeader: string | null | undefined
  now: Date
  _injectFailureBeforeAllocation?: boolean
}) {
  const payload = parseMockEventPayload(params.rawBody)

  if (payload.provider !== MOCK_QR_PROVIDER) {
    throw new AppError('FORBIDDEN', 'Unsupported mock provider', 403)
  }

  // Verify HMAC-SHA256 signature using the isolated key for providerAccountRef BEFORE touching the DB.
  if (
    !verifyMockProviderEventSignature(
      payload.providerAccountRef,
      params.rawBody,
      params.signatureHeader,
    )
  ) {
    throw new AppError('FORBIDDEN', 'Invalid mock provider event signature', 403)
  }

  const payloadSha256 = sha256Hex(canonicalizeMockEvent(payload))
  const operationKey = `mockqr:${payload.providerAccountRef}:${payload.providerPaymentId}`

  const outcome = await withProviderEventTx(
    params.pool,
    payload.orgId,
    payload.providerAccountRef,
    async (tx) => {
      // Confirm the signed providerAccountRef is actually bound to the claimed active orgId.
      const acctRes = await tx.query(
        `SELECT id, org_id, provider, provider_account_ref, status
         FROM public.mock_provider_accounts
         WHERE org_id = $1 AND provider = $2 AND provider_account_ref = $3 AND status = 'active'`,
        [payload.orgId, payload.provider, payload.providerAccountRef],
      )
      if (!acctRes.rowCount || acctRes.rowCount === 0) {
        return { kind: 'invalid_account_binding' as const }
      }

      // Serialize competing deliveries, payments, and cancel transitions on the same attempt.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_mock_ev:${payload.provider}:${payload.providerAccountRef}:${payload.eventId}`,
      ])
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_mock_pay:${payload.provider}:${payload.providerAccountRef}:${payload.providerPaymentId}`,
      ])
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_qr_attempt:${payload.orgId}:${payload.attemptId}`,
      ])

      const existingEventRes = await tx.query(
        `SELECT * FROM public.provider_events
         WHERE provider = $1 AND provider_account_ref = $2 AND event_id = $3`,
        [payload.provider, payload.providerAccountRef, payload.eventId],
      )
      if (existingEventRes.rowCount && existingEventRes.rowCount > 0) {
        const existingEvent = existingEventRes.rows[0]
        if (existingEvent.payload_sha256 === payloadSha256) {
          const procStatus = existingEvent.processing_status as string
          let postingId: string | null = null
          let receiptId: string | null = null
          let receiptNumber: string | null = null
          let reviewItemId: string | null = null

          if (procStatus === 'processed' || procStatus === 'duplicate_payment') {
            const payRes = await tx.query(
              `SELECT posting_id FROM public.verified_provider_payments
               WHERE provider = $1 AND provider_account_ref = $2 AND provider_payment_id = $3`,
              [payload.provider, payload.providerAccountRef, payload.providerPaymentId],
            )
            postingId = (payRes.rows[0]?.posting_id as string | null) ?? null
            if (postingId) {
              const rcptRes = await tx.query(
                'SELECT id, receipt_number FROM public.receipts WHERE org_id = $1 AND posting_id = $2',
                [payload.orgId, postingId],
              )
              receiptId = (rcptRes.rows[0]?.id as string | undefined) ?? null
              receiptNumber = (rcptRes.rows[0]?.receipt_number as string | undefined) ?? null
            }
          }
          if (procStatus.startsWith('review_')) {
            const revRes = await tx.query(
              `SELECT id FROM public.collection_review_items
               WHERE org_id = $1 AND correlation_ref IN ($2, $3)
               ORDER BY observed_at DESC, id ASC
               LIMIT 1`,
              [payload.orgId, payload.eventId, payload.providerPaymentId],
            )
            reviewItemId = (revRes.rows[0]?.id as string | undefined) ?? null
          }

          return {
            kind: 'ok' as const,
            payload: {
              idempotent: true,
              processingStatus: procStatus,
              eventId: payload.eventId,
              providerPaymentId: payload.providerPaymentId,
              attemptId: (existingEvent.attempt_id as string | null) ?? null,
              postingId,
              receiptId,
              receiptNumber,
              reviewItemId,
            },
          }
        }
        const reviewId = await insertReviewItemInProviderTx(tx, {
          orgId: payload.orgId,
          obligationId: null,
          operationKey,
          reasonCode: 'mismatched_evidence',
          summary: `Conflicting payload reused mock event ID ${payload.eventId}`,
          amountCentavos: payload.amountCentavos,
          currency: payload.currency,
          correlationRef: payload.eventId,
          observedAt: params.now,
        })
        return { kind: 'conflict_event' as const, reviewItemId: reviewId }
      }

      const attemptRes = await tx.query(
        'SELECT * FROM public.payment_attempts WHERE org_id = $1 AND id = $2',
        [payload.orgId, payload.attemptId],
      )
      const attempt = attemptRes.rowCount ? attemptRes.rows[0] : null

      const eventRecordId = `ev_${crypto.randomUUID().slice(0, 12)}`
      const occurredAtDate = new Date(payload.occurredAt)

      // Check correlation against the stored attempt before mutating state.
      const mismatchReasons: string[] = []
      if (!attempt) {
        mismatchReasons.push('unknown_attempt')
      } else {
        if (attempt.provider_account_ref !== payload.providerAccountRef) mismatchReasons.push('account')
        if (attempt.internal_ref !== payload.internalRef) mismatchReasons.push('internal_ref')
        if (attempt.currency !== payload.currency) mismatchReasons.push(`currency(${payload.currency})`)
        if (Number(attempt.amount_centavos) !== payload.amountCentavos) mismatchReasons.push(`amount(${payload.amountCentavos})`)
      }
      const evidenceMismatch = mismatchReasons.length > 0

      if (evidenceMismatch) {
        const reviewId = await insertReviewItemInProviderTx(tx, {
          orgId: payload.orgId,
          obligationId: (attempt?.obligation_id as string | undefined) ?? null,
          operationKey,
          reasonCode: 'mismatched_evidence',
          summary: attempt
            ? `Mock provider evidence mismatched attempt ${payload.attemptId}: ${mismatchReasons.join(', ')}`
            : `Mock provider evidence referenced unknown attempt ${payload.attemptId} in org ${payload.orgId}`,
          amountCentavos: payload.amountCentavos,
          currency: payload.currency,
          correlationRef: payload.eventId,
          observedAt: params.now,
        })

        if (payload.outcome === 'paid') {
          const existingPayRes = await tx.query(
            `SELECT id FROM public.verified_provider_payments
             WHERE provider = $1 AND provider_account_ref = $2 AND provider_payment_id = $3`,
            [payload.provider, payload.providerAccountRef, payload.providerPaymentId],
          )
          if (!existingPayRes.rowCount || existingPayRes.rowCount === 0) {
            await tx.query(
              `INSERT INTO public.verified_provider_payments
                 (id, org_id, provider, provider_account_ref, provider_payment_id,
                  attempt_id, obligation_id, currency, amount_centavos, posting_id,
                  disposition, occurred_at, recorded_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, 'review_mismatch', $10, $11)`,
              [
                `vpp_${crypto.randomUUID().slice(0, 12)}`,
                payload.orgId,
                payload.provider,
                payload.providerAccountRef,
                payload.providerPaymentId,
                attempt ? (attempt.id as string) : null,
                attempt ? (attempt.obligation_id as string) : null,
                payload.currency,
                payload.amountCentavos,
                occurredAtDate.toISOString(),
                params.now.toISOString(),
              ],
            )
          }
        }

        await tx.query(
          `INSERT INTO public.provider_events
             (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
              attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
              occurred_at, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'review_mismatch', $12, $13)`,
          [
            eventRecordId,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.eventId,
            payload.providerPaymentId,
            attempt ? (attempt.id as string) : null,
            payload.outcome,
            payload.currency,
            payload.amountCentavos,
            payloadSha256,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        return {
          kind: 'ok' as const,
          payload: {
            idempotent: false,
            processingStatus: 'review_mismatch',
            eventId: payload.eventId,
            providerPaymentId: payload.providerPaymentId,
            attemptId: attempt ? (attempt.id as string) : null,
            postingId: null,
            receiptId: null,
            receiptNumber: null,
            reviewItemId: reviewId,
          },
        }
      }

      // Non-paid events (failed / expired): ignore if already paid (monotonic terminal guard).
      if (payload.outcome === 'failed' || payload.outcome === 'expired') {
        let processingStatus: string
        if (attempt.status === 'paid' || attempt.status === 'cancelled' || attempt.status === 'failed' || attempt.status === 'expired') {
          processingStatus = 'ignored_stale'
        } else {
          await tx.query(
            `UPDATE public.payment_attempts
             SET status = $3, updated_at = $4
             WHERE org_id = $1 AND id = $2 AND status = 'pending'`,
            [payload.orgId, attempt.id, payload.outcome, params.now.toISOString()],
          )
          processingStatus = payload.outcome === 'failed' ? 'failed_status' : 'expired_status'
        }

        await tx.query(
          `INSERT INTO public.provider_events
             (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
              attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
              occurred_at, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            eventRecordId,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.eventId,
            payload.providerPaymentId,
            attempt.id,
            payload.outcome,
            payload.currency,
            payload.amountCentavos,
            payloadSha256,
            processingStatus,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        return {
          kind: 'ok' as const,
          payload: {
            idempotent: false,
            processingStatus,
            eventId: payload.eventId,
            providerPaymentId: payload.providerPaymentId,
            attemptId: attempt.id as string,
            postingId: null,
            receiptId: null,
            receiptNumber: null,
            reviewItemId: null,
          },
        }
      }

      // outcome === 'paid': check distinct event_id for an already-recorded provider_payment_id.
      const existingPaymentRes = await tx.query(
        `SELECT * FROM public.verified_provider_payments
         WHERE provider = $1 AND provider_account_ref = $2 AND provider_payment_id = $3`,
        [payload.provider, payload.providerAccountRef, payload.providerPaymentId],
      )
      if (existingPaymentRes.rowCount && existingPaymentRes.rowCount > 0) {
        const existingPay = existingPaymentRes.rows[0]
        const matchesExistingPayment =
          existingPay.attempt_id === attempt.id &&
          Number(existingPay.amount_centavos) === payload.amountCentavos &&
          existingPay.currency === payload.currency

        if (!matchesExistingPayment) {
          const reviewId = await insertReviewItemInProviderTx(tx, {
            orgId: payload.orgId,
            obligationId: attempt.obligation_id as string,
            operationKey,
            reasonCode: 'mismatched_evidence',
            summary: `Provider payment ${payload.providerPaymentId} reused across mismatched attempt, currency, or amount`,
            amountCentavos: payload.amountCentavos,
            currency: payload.currency,
            correlationRef: payload.eventId,
            observedAt: params.now,
          })
          await tx.query(
            `INSERT INTO public.provider_events
               (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
                attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
                occurred_at, received_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'paid', $8, $9, $10, 'review_mismatch', $11, $12)`,
            [
              eventRecordId,
              payload.orgId,
              payload.provider,
              payload.providerAccountRef,
              payload.eventId,
              payload.providerPaymentId,
              attempt.id,
              payload.currency,
              payload.amountCentavos,
              payloadSha256,
              occurredAtDate.toISOString(),
              params.now.toISOString(),
            ],
          )
          return {
            kind: 'ok' as const,
            payload: {
              idempotent: false,
              processingStatus: 'review_mismatch',
              eventId: payload.eventId,
              providerPaymentId: payload.providerPaymentId,
              attemptId: attempt.id as string,
              postingId: null,
              receiptId: null,
              receiptNumber: null,
              reviewItemId: reviewId,
            },
          }
        }

        const receiptRes = existingPay.posting_id
          ? await tx.query(
              'SELECT id, receipt_number FROM public.receipts WHERE org_id = $1 AND posting_id = $2',
              [payload.orgId, existingPay.posting_id],
            )
          : { rows: [] }
        await tx.query(
          `INSERT INTO public.provider_events
             (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
              attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
              occurred_at, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'paid', $8, $9, $10, 'duplicate_payment', $11, $12)`,
          [
            eventRecordId,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.eventId,
            payload.providerPaymentId,
            attempt.id,
            payload.currency,
            payload.amountCentavos,
            payloadSha256,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        return {
          kind: 'ok' as const,
          payload: {
            idempotent: true,
            processingStatus: 'duplicate_payment',
            eventId: payload.eventId,
            providerPaymentId: payload.providerPaymentId,
            attemptId: attempt.id as string,
            postingId: (existingPay.posting_id as string | null) ?? null,
            receiptId: (receiptRes.rows[0]?.id as string | undefined) ?? null,
            receiptNumber: (receiptRes.rows[0]?.receipt_number as string | undefined) ?? null,
            reviewItemId: null,
          },
        }
      }

      // Serialize competing cash/QR allocations on the same obligation without FOR UPDATE on immutable rows.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_post_obl:${payload.orgId}:${attempt.obligation_id}`,
      ])

      const priorAllocRes = await tx.query(
        'SELECT id FROM public.allocations WHERE org_id = $1 AND obligation_id = $2',
        [payload.orgId, attempt.obligation_id],
      )
      const alreadySettled = Boolean(priorAllocRes.rowCount && priorAllocRes.rowCount > 0)
      const isExpiredOrTerminal =
        attempt.status !== 'pending' ||
        occurredAtDate.getTime() >= new Date(attempt.expires_at as string).getTime()

      if (alreadySettled) {
        const reviewId = await insertReviewItemInProviderTx(tx, {
          orgId: payload.orgId,
          obligationId: attempt.obligation_id as string,
          operationKey,
          reasonCode: 'duplicate_payment_after_settled',
          summary: `Verified simulated QR payment ${payload.providerPaymentId} arrived after obligation was already settled`,
          amountCentavos: payload.amountCentavos,
          currency: payload.currency,
          correlationRef: payload.providerPaymentId,
          observedAt: params.now,
        })

        await tx.query(
          `INSERT INTO public.verified_provider_payments
             (id, org_id, provider, provider_account_ref, provider_payment_id,
              attempt_id, obligation_id, currency, amount_centavos, posting_id,
              disposition, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, 'review_duplicate', $10, $11)`,
          [
            `vpp_${crypto.randomUUID().slice(0, 12)}`,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.providerPaymentId,
            attempt.id,
            attempt.obligation_id,
            payload.currency,
            payload.amountCentavos,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        await tx.query(
          `INSERT INTO public.provider_events
             (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
              attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
              occurred_at, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'paid', $8, $9, $10, 'review_duplicate', $11, $12)`,
          [
            eventRecordId,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.eventId,
            payload.providerPaymentId,
            attempt.id,
            payload.currency,
            payload.amountCentavos,
            payloadSha256,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        return {
          kind: 'ok' as const,
          payload: {
            idempotent: false,
            processingStatus: 'review_duplicate',
            eventId: payload.eventId,
            providerPaymentId: payload.providerPaymentId,
            attemptId: attempt.id as string,
            postingId: null,
            receiptId: null,
            receiptNumber: null,
            reviewItemId: reviewId,
          },
        }
      }

      if (isExpiredOrTerminal) {
        const reviewId = await insertReviewItemInProviderTx(tx, {
          orgId: payload.orgId,
          obligationId: attempt.obligation_id as string,
          operationKey,
          reasonCode: 'late_success_after_expiry',
          summary: `Verified simulated QR payment ${payload.providerPaymentId} arrived for ${attempt.status} or expired attempt ${attempt.id}`,
          amountCentavos: payload.amountCentavos,
          currency: payload.currency,
          correlationRef: payload.providerPaymentId,
          observedAt: params.now,
        })

        if (attempt.status === 'pending') {
          await tx.query(
            `UPDATE public.payment_attempts
             SET status = 'expired', updated_at = $3
             WHERE org_id = $1 AND id = $2 AND status = 'pending'`,
            [payload.orgId, attempt.id, params.now.toISOString()],
          )
        }

        await tx.query(
          `INSERT INTO public.verified_provider_payments
             (id, org_id, provider, provider_account_ref, provider_payment_id,
              attempt_id, obligation_id, currency, amount_centavos, posting_id,
              disposition, occurred_at, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, 'review_late', $10, $11)`,
          [
            `vpp_${crypto.randomUUID().slice(0, 12)}`,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.providerPaymentId,
            attempt.id,
            attempt.obligation_id,
            payload.currency,
            payload.amountCentavos,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        await tx.query(
          `INSERT INTO public.provider_events
             (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
              attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
              occurred_at, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'paid', $8, $9, $10, 'review_late', $11, $12)`,
          [
            eventRecordId,
            payload.orgId,
            payload.provider,
            payload.providerAccountRef,
            payload.eventId,
            payload.providerPaymentId,
            attempt.id,
            payload.currency,
            payload.amountCentavos,
            payloadSha256,
            occurredAtDate.toISOString(),
            params.now.toISOString(),
          ],
        )

        return {
          kind: 'ok' as const,
          payload: {
            idempotent: false,
            processingStatus: 'review_late',
            eventId: payload.eventId,
            providerPaymentId: payload.providerPaymentId,
            attemptId: attempt.id as string,
            postingId: null,
            receiptId: null,
            receiptNumber: null,
            reviewItemId: reviewId,
          },
        }
      }

      const posted = await postVerifiedSimulatedQrInTx(tx, {
        orgId: payload.orgId,
        obligationId: attempt.obligation_id as string,
        membershipId: attempt.membership_id as string,
        providerAccountRef: payload.providerAccountRef,
        operationKey,
        amountCentavos: payload.amountCentavos,
        currency: 'PHP',
        correlationRef: payload.providerPaymentId,
        businessAt: occurredAtDate,
        recordedAt: params.now,
        _injectFailureBeforeAllocation: params._injectFailureBeforeAllocation,
      })

      const updAttemptRes = await tx.query(
        `UPDATE public.payment_attempts
         SET status = 'paid',
             posting_id = $3,
             receipt_id = $4,
             updated_at = $5
         WHERE org_id = $1 AND id = $2 AND status = 'pending'`,
        [payload.orgId, attempt.id, posted.postingId, posted.receiptId, params.now.toISOString()],
      )
      if (updAttemptRes.rowCount !== 1) {
        throw new Error('Expected pending payment attempt transition to paid')
      }

      await tx.query(
        `INSERT INTO public.verified_provider_payments
           (id, org_id, provider, provider_account_ref, provider_payment_id,
            attempt_id, obligation_id, currency, amount_centavos, posting_id,
            disposition, occurred_at, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'posted', $11, $12)`,
        [
          `vpp_${crypto.randomUUID().slice(0, 12)}`,
          payload.orgId,
          payload.provider,
          payload.providerAccountRef,
          payload.providerPaymentId,
          attempt.id,
          attempt.obligation_id,
          payload.currency,
          payload.amountCentavos,
          posted.postingId,
          occurredAtDate.toISOString(),
          params.now.toISOString(),
        ],
      )

      await tx.query(
        `INSERT INTO public.provider_events
           (id, org_id, provider, provider_account_ref, event_id, provider_payment_id,
            attempt_id, outcome, currency, amount_centavos, payload_sha256, processing_status,
            occurred_at, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'paid', $8, $9, $10, 'processed', $11, $12)`,
        [
          eventRecordId,
          payload.orgId,
          payload.provider,
          payload.providerAccountRef,
          payload.eventId,
          payload.providerPaymentId,
          attempt.id,
          payload.currency,
          payload.amountCentavos,
          payloadSha256,
          occurredAtDate.toISOString(),
          params.now.toISOString(),
        ],
      )

      return {
        kind: 'ok' as const,
        payload: {
          idempotent: false,
          processingStatus: 'processed',
          eventId: payload.eventId,
          providerPaymentId: payload.providerPaymentId,
          attemptId: attempt.id as string,
          postingId: posted.postingId,
          receiptId: posted.receiptId,
          receiptNumber: posted.receiptNumber,
          reviewItemId: null,
        },
      }
    },
    params.now,
  )

  if (outcome.kind === 'invalid_account_binding') {
    throw new AppError('FORBIDDEN', 'Provider account does not belong to this active organization', 403)
  }
  if (outcome.kind === 'conflict_event') {
    throw new AppError(
      'CONFLICT',
      'Event ID was already recorded with a different payload; logged for treasurer review',
      409,
    )
  }
  return outcome.payload
}
