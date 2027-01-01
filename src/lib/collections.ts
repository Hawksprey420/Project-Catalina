import crypto from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { isActionAllowedForRoles, requireOrgActionInTx, resolveOrgAuthInTx } from './authorization'
import { withPersonOrgTx } from './db'
import { formatPhpCentavos, parsePhpCentavosInput } from './money'
import { AppError } from './organizations'

const MAX_CORRELATION_REF_LENGTH = 120

function pgErrCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('INVALID_INPUT', `${field} is required`, 400)
  }
  return value.trim()
}

function sanitizeCorrelationRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  return trimmed.slice(0, MAX_CORRELATION_REF_LENGTH)
}

function parseBusinessTimestamp(raw: unknown, fallbackNow: Date): Date {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
    return fallbackNow
  }
  if (typeof raw !== 'string') {
    throw new AppError('INVALID_INPUT', 'businessAt must be a valid ISO timestamp', 400)
  }
  const parsed = new Date(raw.trim())
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError('INVALID_INPUT', 'businessAt must be a valid ISO timestamp', 400)
  }
  return parsed
}

function makeReceiptNumber(orgId: string): string {
  const safeOrg = orgId.replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase()
  const token = crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()
  return `ACK-${safeOrg}-${token}`
}

async function fetchStoredPostingBundle(
  tx: PoolClient,
  orgId: string,
  postingId: string,
) {
  const postingRes = await tx.query(
    'SELECT * FROM public.postings WHERE org_id = $1 AND id = $2',
    [orgId, postingId],
  )
  const allocationRes = await tx.query(
    'SELECT * FROM public.allocations WHERE org_id = $1 AND posting_id = $2',
    [orgId, postingId],
  )
  const receiptRes = await tx.query(
    `SELECT r.*, o.term_id, t.label AS term_label, cf.code AS family_code, cf.title AS family_title,
            p.display_name AS member_display_name, m.person_id AS member_person_id,
            public.get_receipt_operator_display_name(r.org_id, r.id) AS operator_display_name,
            r.issued_by_person_id AS operator_person_id,
            dr.label AS drawer_label, dr.count_status AS drawer_count_status,
            dr.reconciliation_status AS drawer_reconciliation_status
     FROM public.receipts r
     JOIN public.obligations o ON o.id = r.obligation_id AND o.org_id = r.org_id
     JOIN public.terms t ON t.id = o.term_id AND t.org_id = o.org_id
     JOIN public.charge_families cf ON cf.id = o.family_id AND cf.org_id = o.org_id
     JOIN public.memberships m ON m.id = r.membership_id AND m.org_id = r.org_id
     JOIN public.people p ON p.id = m.person_id
     JOIN public.postings po ON po.id = r.posting_id AND po.org_id = r.org_id
     LEFT JOIN public.cash_drawers dr ON dr.id = po.drawer_id AND dr.org_id = po.org_id
     WHERE r.org_id = $1 AND r.posting_id = $2`,
    [orgId, postingId],
  )
  const posting = postingRes.rows[0]
  const drawerRes = posting?.drawer_id
    ? await tx.query('SELECT * FROM public.cash_drawers WHERE org_id = $1 AND id = $2', [
        orgId,
        posting.drawer_id,
      ])
    : { rows: [] }
  const receipt = receiptRes.rows[0]
  return {
    posting: {
      ...posting,
      formatted_amount: formatPhpCentavos(Number(posting.amount_centavos)),
    },
    allocation: allocationRes.rows[0] ?? null,
    receipt: receipt
      ? {
          ...receipt,
          formatted_amount: formatPhpCentavos(Number(receipt.amount_centavos)),
        }
      : null,
    drawer: drawerRes.rows[0] ?? null,
  }
}

export async function postCashCollection(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  obligationId: string
  drawerId: string
  operationKey: string
  amount?: unknown
  amountCentavos?: unknown
  currency?: unknown
  correlationRef?: unknown
  businessAt?: unknown
  now: Date
  _injectFailureBeforeAllocation?: boolean
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const obligationId = requireNonEmpty(params.obligationId, 'obligationId')
  const drawerId = requireNonEmpty(params.drawerId, 'drawerId')
  const operationKey = requireNonEmpty(params.operationKey, 'operationKey')
  const correlationRef = sanitizeCorrelationRef(params.correlationRef)
  const businessAt = parseBusinessTimestamp(params.businessAt, params.now)
  const { amountCentavos, currency } = parsePhpCentavosInput({
    amount: params.amount,
    amountCentavos: params.amountCentavos,
    currency: params.currency,
  })

  const outcome = await withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      // Authorize before checking operation keys so unauthorized retries never probe stored keys.
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'collection:post_cash',
        now: params.now,
      })

      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_post_op:${orgId}:${operationKey}`,
      ])

      const existingRes = await tx.query(
        'SELECT * FROM public.postings WHERE org_id = $1 AND operation_key = $2',
        [orgId, operationKey],
      )

      if (existingRes.rowCount && existingRes.rowCount > 0) {
        const existing = existingRes.rows[0]
        const allocRes = await tx.query(
          'SELECT obligation_id FROM public.allocations WHERE org_id = $1 AND posting_id = $2',
          [orgId, existing.id],
        )
        const existingObligationId = (allocRes.rows[0]?.obligation_id as string | undefined) ?? null
        const matches =
          existing.method === 'cash' &&
          existing.operator_person_id === params.actorPersonId &&
          existing.drawer_id === drawerId &&
          existing.currency === currency &&
          Number(existing.amount_centavos) === amountCentavos &&
          existingObligationId === obligationId

        if (matches) {
          const bundle = await fetchStoredPostingBundle(tx, orgId, existing.id as string)
          return {
            kind: 'ok' as const,
            payload: {
              idempotent: true,
              ...bundle,
              obligationBalanceCentavos: 0,
              formattedBalance: formatPhpCentavos(0),
            },
          }
        }

        // Record conflicting retry and return normally so the review item commits before raising 409.
        const reviewId = `rev_${crypto.randomUUID().slice(0, 12)}`
        const validOblRes = await tx.query(
          'SELECT id FROM public.obligations WHERE org_id = $1 AND id = $2',
          [orgId, obligationId],
        )
        const reviewObligationId = validOblRes.rowCount ? obligationId : existingObligationId
        await tx.query(
          `INSERT INTO public.collection_review_items
             (id, org_id, obligation_id, operation_key, source_channel, reason_code,
              summary, amount_centavos, currency, correlation_ref, status, created_by_person_id, observed_at)
           VALUES ($1, $2, $3, $4, 'cash', 'conflicting_retry',
                   'Conflicting retry submitted for an already posted operation key',
                   $5, $6, $7, 'open', $8, $9)`,
          [
            reviewId,
            orgId,
            reviewObligationId,
            operationKey,
            amountCentavos,
            currency,
            correlationRef,
            params.actorPersonId,
            params.now.toISOString(),
          ],
        )
        return { kind: 'conflict_retry' as const }
      }

      const drawerRes = await tx.query(
        'SELECT * FROM public.cash_drawers WHERE org_id = $1 AND id = $2',
        [orgId, drawerId],
      )
      if (
        !drawerRes.rowCount ||
        drawerRes.rows[0].status !== 'open' ||
        drawerRes.rows[0].assigned_collector_person_id !== params.actorPersonId
      ) {
        throw new AppError(
          'FORBIDDEN',
          'Cash posting requires an open drawer assigned to the collecting operator',
          403,
        )
      }

      // Serialize competing collectors on the same obligation without requiring UPDATE grant on immutable obligations.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `catalina_post_obl:${orgId}:${obligationId}`,
      ])

      const oblRes = await tx.query(
        `SELECT o.id, o.org_id, o.membership_id, o.currency, o.amount_centavos, m.person_id AS obligor_person_id
         FROM public.obligations o
         JOIN public.memberships m ON m.id = o.membership_id AND m.org_id = o.org_id
         WHERE o.org_id = $1 AND o.id = $2`,
        [orgId, obligationId],
      )
      if (!oblRes.rowCount || oblRes.rowCount === 0) {
        throw new AppError('NOT_FOUND', 'Obligation not found in this organization', 404)
      }
      const obl = oblRes.rows[0]

      if (obl.obligor_person_id === params.actorPersonId) {
        throw new AppError('FORBIDDEN', 'Collectors cannot collect payment for their own dues', 403)
      }

      const priorAllocRes = await tx.query(
        'SELECT id FROM public.allocations WHERE org_id = $1 AND obligation_id = $2',
        [orgId, obligationId],
      )
      if (priorAllocRes.rowCount && priorAllocRes.rowCount > 0) {
        throw new AppError('CONFLICT', 'This obligation is already settled', 409)
      }

      if (obl.currency !== currency || Number(obl.amount_centavos) !== amountCentavos) {
        throw new AppError(
          'INVALID_INPUT',
          `Phase 01 accepts exact full payment only (${formatPhpCentavos(Number(obl.amount_centavos))})`,
          400,
        )
      }

      const postingId = `post_${crypto.randomUUID().slice(0, 12)}`
      const allocationId = `alloc_${crypto.randomUUID().slice(0, 12)}`
      const receiptId = `rcpt_${crypto.randomUUID().slice(0, 12)}`
      const receiptNumber = makeReceiptNumber(orgId)
      const recordedAtIso = params.now.toISOString()
      const businessAtIso = businessAt.toISOString()

      try {
        await tx.query(
          `INSERT INTO public.postings
             (id, org_id, operation_key, method, drawer_id, provider_account_ref,
              currency, amount_centavos, operator_person_id, business_at, recorded_at,
              correlation_ref, reconciliation_status)
           VALUES ($1, $2, $3, 'cash', $4, NULL, $5, $6, $7, $8, $9, $10, 'pending_phase_02')`,
          [
            postingId,
            orgId,
            operationKey,
            drawerId,
            currency,
            amountCentavos,
            params.actorPersonId,
            businessAtIso,
            recordedAtIso,
            correlationRef,
          ],
        )

        if (params._injectFailureBeforeAllocation) {
          throw new Error('Injected failure before allocation')
        }

        await tx.query(
          `INSERT INTO public.allocations
             (id, org_id, posting_id, obligation_id, currency, amount_centavos, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [allocationId, orgId, postingId, obligationId, currency, amountCentavos, recordedAtIso],
        )

        await tx.query(
          `INSERT INTO public.receipts
             (id, org_id, receipt_number, posting_id, allocation_id, obligation_id, membership_id,
              method, currency, amount_centavos, issued_by_person_id, business_at, issued_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'cash', $8, $9, $10, $11, $12)`,
          [
            receiptId,
            orgId,
            receiptNumber,
            postingId,
            allocationId,
            obligationId,
            obl.membership_id,
            currency,
            amountCentavos,
            params.actorPersonId,
            businessAtIso,
            recordedAtIso,
          ],
        )

        await tx.query(
          `INSERT INTO public.posting_audit_events
             (org_id, posting_id, event_type, actor_person_id, correlation_ref, business_at, recorded_at)
           VALUES ($1, $2, 'cash_posted', $3, $4, $5, $6)`,
          [orgId, postingId, params.actorPersonId, correlationRef, businessAtIso, recordedAtIso],
        )
      } catch (error) {
        const code = pgErrCode(error)
        if (code === '23505') {
          throw new AppError('CONFLICT', 'This obligation or operation key was already posted', 409)
        }
        if (code === 'P0001') {
          throw new AppError(
            'INVALID_INPUT',
            error instanceof Error ? error.message : 'Posting validation failed',
            400,
          )
        }
        if (code === '42501') {
          throw new AppError('FORBIDDEN', 'Access denied for this organization action', 403)
        }
        throw error
      }

      const bundle = await fetchStoredPostingBundle(tx, orgId, postingId)
      return {
        kind: 'ok' as const,
        payload: {
          idempotent: false,
          ...bundle,
          obligationBalanceCentavos: 0,
          formattedBalance: formatPhpCentavos(0),
        },
      }
    },
    params.now,
  )

  if (outcome.kind === 'conflict_retry') {
    throw new AppError(
      'CONFLICT',
      'Operation key was already used with different collection details; logged for treasurer review',
      409,
    )
  }

  return outcome.payload
}

export async function listCollectorCashConsole(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'collection:post_cash',
        now: params.now,
      })

      const drawersRes = await tx.query(
        `SELECT id, org_id, label, assigned_collector_person_id, count_status, reconciliation_status, status
         FROM public.cash_drawers
         WHERE org_id = $1 AND assigned_collector_person_id = $2
         ORDER BY id ASC`,
        [orgId, params.personId],
      )

      const obligationsRes = await tx.query(
        `SELECT o.id, o.org_id, o.membership_id, m.person_id AS member_person_id, p.display_name AS member_display_name,
                cf.code AS family_code, cf.title AS family_title, t.label AS term_label, cv.version_number,
                o.currency, o.amount_centavos,
                COALESCE(a.amount_centavos, 0)::int AS allocated_centavos,
                r.id AS receipt_id, r.receipt_number
         FROM public.obligations o
         JOIN public.memberships m ON m.id = o.membership_id AND m.org_id = o.org_id
         JOIN public.people p ON p.id = m.person_id
         JOIN public.charge_families cf ON cf.id = o.family_id AND cf.org_id = o.org_id
         JOIN public.terms t ON t.id = o.term_id AND t.org_id = o.org_id
         JOIN public.charge_versions cv ON cv.id = o.charge_version_id AND cv.org_id = o.org_id
         LEFT JOIN public.allocations a ON a.obligation_id = o.id AND a.org_id = o.org_id
         LEFT JOIN public.receipts r ON r.obligation_id = o.id AND r.org_id = o.org_id
         WHERE o.org_id = $1
         ORDER BY t.starts_at DESC, p.display_name ASC, o.id ASC`,
        [orgId],
      )

      const receiptsRes = await tx.query(
        `SELECT r.id, r.receipt_number, r.obligation_id, r.method, r.currency, r.amount_centavos,
                r.issued_at, r.business_at, r.issued_by_person_id,
                m.person_id AS member_person_id, p.display_name AS member_display_name,
                t.label AS term_label, po.operation_key, po.reconciliation_status,
                dr.count_status AS drawer_count_status
         FROM public.receipts r
         JOIN public.memberships m ON m.id = r.membership_id AND m.org_id = r.org_id
         JOIN public.people p ON p.id = m.person_id
         JOIN public.obligations o ON o.id = r.obligation_id AND o.org_id = r.org_id
         JOIN public.terms t ON t.id = o.term_id AND t.org_id = o.org_id
         JOIN public.postings po ON po.id = r.posting_id AND po.org_id = r.org_id
         LEFT JOIN public.cash_drawers dr ON dr.id = po.drawer_id AND dr.org_id = po.org_id
         WHERE r.org_id = $1
         ORDER BY r.issued_at DESC, r.id ASC
         LIMIT 50`,
        [orgId],
      )

      return {
        orgId,
        now: params.now.toISOString(),
        drawers: drawersRes.rows,
        obligations: obligationsRes.rows.map((row) => {
          const original = Number(row.amount_centavos)
          const allocated = Number(row.allocated_centavos)
          const balance = original - allocated
          return {
            id: row.id as string,
            membershipId: row.membership_id as string,
            memberPersonId: row.member_person_id as string,
            memberDisplayName: row.member_display_name as string,
            familyCode: row.family_code as string,
            familyTitle: row.family_title as string,
            termLabel: row.term_label as string,
            versionNumber: Number(row.version_number),
            currency: row.currency as 'PHP',
            amountCentavos: original,
            allocatedCentavos: allocated,
            balanceCentavos: balance,
            formattedOriginal: formatPhpCentavos(original),
            formattedBalance: formatPhpCentavos(balance),
            status: balance === 0 ? ('settled' as const) : ('open' as const),
            selfOwned: row.member_person_id === params.personId,
            receiptId: (row.receipt_id as string | null) ?? null,
            receiptNumber: (row.receipt_number as string | null) ?? null,
          }
        }),
        receipts: receiptsRes.rows.map((row) => ({
          ...row,
          formatted_amount: formatPhpCentavos(Number(row.amount_centavos)),
        })),
      }
    },
    params.now,
  )
}

export async function getScopedReceipt(params: {
  pool: Pool
  personId: string
  orgId: string
  receiptId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const receiptId = requireNonEmpty(params.receiptId, 'receiptId')

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      const auth = await resolveOrgAuthInTx(tx, {
        personId: params.personId,
        orgId,
        now: params.now,
      })
      if (!auth) {
        throw new AppError('FORBIDDEN', 'Access denied for this receipt', 403)
      }

      const canViewOrg = isActionAllowedForRoles('receipt:view_org', auth.effectiveRoles)
      const res = await tx.query(
        `SELECT r.id, r.org_id, r.receipt_number, r.posting_id, r.allocation_id, r.obligation_id,
                r.membership_id, r.method, r.currency, r.amount_centavos, r.issued_by_person_id,
                r.business_at, r.issued_at, r.acknowledgment_label,
                m.person_id AS member_person_id, p.display_name AS member_display_name,
                public.get_receipt_operator_display_name(r.org_id, r.id) AS operator_display_name,
                t.label AS term_label, cf.code AS family_code, cf.title AS family_title,
                po.operation_key, po.correlation_ref, po.reconciliation_status, po.drawer_id,
                dr.label AS drawer_label, dr.count_status AS drawer_count_status
         FROM public.receipts r
         JOIN public.memberships m ON m.id = r.membership_id AND m.org_id = r.org_id
         JOIN public.people p ON p.id = m.person_id
         JOIN public.obligations o ON o.id = r.obligation_id AND o.org_id = r.org_id
         JOIN public.terms t ON t.id = o.term_id AND t.org_id = o.org_id
         JOIN public.charge_families cf ON cf.id = o.family_id AND cf.org_id = o.org_id
         JOIN public.postings po ON po.id = r.posting_id AND po.org_id = r.org_id
         LEFT JOIN public.cash_drawers dr ON dr.id = po.drawer_id AND dr.org_id = po.org_id
         WHERE r.org_id = $1 AND r.id = $2`,
        [orgId, receiptId],
      )

      if (!res.rowCount || res.rowCount === 0) {
        // Uniform 403 prevents disclosing whether a foreign or missing receipt ID exists.
        throw new AppError('FORBIDDEN', 'Access denied for this receipt', 403)
      }

      const row = res.rows[0]
      if (!canViewOrg && row.member_person_id !== params.personId) {
        throw new AppError('FORBIDDEN', 'Access denied for this receipt', 403)
      }

      return {
        receipt: {
          ...row,
          formatted_amount: formatPhpCentavos(Number(row.amount_centavos)),
        },
        now: params.now.toISOString(),
      }
    },
    params.now,
  )
}

export async function listOwnReceipts(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'receipt:view_self',
        now: params.now,
      })

      const res = await tx.query(
        `SELECT r.id, r.org_id, r.receipt_number, r.obligation_id, r.method, r.currency,
                r.amount_centavos, r.business_at, r.issued_at, r.acknowledgment_label,
                t.label AS term_label, cf.code AS family_code, cf.title AS family_title,
                po.reconciliation_status, dr.count_status AS drawer_count_status
         FROM public.receipts r
         JOIN public.memberships m ON m.id = r.membership_id AND m.org_id = r.org_id
         JOIN public.obligations o ON o.id = r.obligation_id AND o.org_id = r.org_id
         JOIN public.terms t ON t.id = o.term_id AND t.org_id = o.org_id
         JOIN public.charge_families cf ON cf.id = o.family_id AND cf.org_id = o.org_id
         JOIN public.postings po ON po.id = r.posting_id AND po.org_id = r.org_id
         LEFT JOIN public.cash_drawers dr ON dr.id = po.drawer_id AND dr.org_id = po.org_id
         WHERE r.org_id = $1 AND m.person_id = $2
         ORDER BY r.issued_at DESC, r.id ASC`,
        [orgId, params.personId],
      )

      return {
        orgId,
        personId: params.personId,
        now: params.now.toISOString(),
        receipts: res.rows.map((row) => ({
          ...row,
          formatted_amount: formatPhpCentavos(Number(row.amount_centavos)),
        })),
      }
    },
    params.now,
  )
}

export async function postVerifiedSimulatedQrInTx(
  tx: PoolClient,
  params: {
    orgId: string
    obligationId: string
    membershipId: string
    providerAccountRef: string
    operationKey: string
    amountCentavos: number
    currency: 'PHP'
    correlationRef: string | null
    businessAt: Date
    recordedAt: Date
    _injectFailureBeforeAllocation?: boolean
  },
): Promise<{
  postingId: string
  allocationId: string
  receiptId: string
  receiptNumber: string
}> {
  const postingId = `post_${crypto.randomUUID().slice(0, 12)}`
  const allocationId = `alloc_${crypto.randomUUID().slice(0, 12)}`
  const receiptId = `rcpt_${crypto.randomUUID().slice(0, 12)}`
  const receiptNumber = makeReceiptNumber(params.orgId)
  const businessAtIso = params.businessAt.toISOString()
  const recordedAtIso = params.recordedAt.toISOString()

  await tx.query(
    `INSERT INTO public.postings
       (id, org_id, operation_key, method, drawer_id, provider_account_ref,
        currency, amount_centavos, operator_person_id, business_at, recorded_at,
        correlation_ref, reconciliation_status)
     VALUES ($1, $2, $3, 'simulated_qr', NULL, $4, $5, $6, 'SYSTEM_QR_MOCK', $7, $8, $9, 'pending_phase_02')`,
    [
      postingId,
      params.orgId,
      params.operationKey,
      params.providerAccountRef,
      params.currency,
      params.amountCentavos,
      businessAtIso,
      recordedAtIso,
      params.correlationRef,
    ],
  )

  if (params._injectFailureBeforeAllocation) {
    throw new Error('Injected failure before allocation')
  }

  await tx.query(
    `INSERT INTO public.allocations
       (id, org_id, posting_id, obligation_id, currency, amount_centavos, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      allocationId,
      params.orgId,
      postingId,
      params.obligationId,
      params.currency,
      params.amountCentavos,
      recordedAtIso,
    ],
  )

  await tx.query(
    `INSERT INTO public.receipts
       (id, org_id, receipt_number, posting_id, allocation_id, obligation_id, membership_id,
        method, currency, amount_centavos, issued_by_person_id, business_at, issued_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'simulated_qr', $8, $9, 'SYSTEM_QR_MOCK', $10, $11)`,
    [
      receiptId,
      params.orgId,
      receiptNumber,
      postingId,
      allocationId,
      params.obligationId,
      params.membershipId,
      params.currency,
      params.amountCentavos,
      businessAtIso,
      recordedAtIso,
    ],
  )

  await tx.query(
    `INSERT INTO public.posting_audit_events
       (org_id, posting_id, event_type, actor_person_id, correlation_ref, business_at, recorded_at)
     VALUES ($1, $2, 'simulated_qr_posted', 'SYSTEM_QR_MOCK', $3, $4, $5)`,
    [params.orgId, postingId, params.correlationRef, businessAtIso, recordedAtIso],
  )

  return { postingId, allocationId, receiptId, receiptNumber }
}

export async function listOrganizationReviewItems(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'review:triage',
        now: params.now,
      })

      const res = await tx.query(
        `SELECT * FROM public.collection_review_items
         WHERE org_id = $1
         ORDER BY observed_at DESC, id ASC`,
        [orgId],
      )
      return {
        orgId,
        now: params.now.toISOString(),
        items: res.rows,
      }
    },
    params.now,
  )
}

export async function resolveOrganizationReviewItem(params: {
  pool: Pool
  personId: string
  orgId: string
  reviewItemId: string
  resolutionNote: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const reviewItemId = requireNonEmpty(params.reviewItemId, 'reviewItemId')
  const resolutionNote = requireNonEmpty(params.resolutionNote, 'resolutionNote')

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'review:triage',
        now: params.now,
      })

      const existingRes = await tx.query(
        'SELECT id, status FROM public.collection_review_items WHERE org_id = $1 AND id = $2',
        [orgId, reviewItemId],
      )
      if (!existingRes.rowCount || existingRes.rowCount === 0) {
        throw new AppError('NOT_FOUND', 'Review item not found in this organization', 404)
      }
      if (existingRes.rows[0].status === 'resolved') {
        throw new AppError('CONFLICT', 'Review item is already resolved', 409)
      }

      const updRes = await tx.query(
        `UPDATE public.collection_review_items
         SET status = 'resolved',
             resolved_by_person_id = $3,
             resolved_at = $4,
             resolution_note = $5
         WHERE org_id = $1 AND id = $2 AND status = 'open'
         RETURNING *`,
        [orgId, reviewItemId, params.personId, params.now.toISOString(), resolutionNote],
      )
      if (!updRes.rowCount || updRes.rowCount === 0) {
        throw new AppError('CONFLICT', 'Review item was already resolved concurrently', 409)
      }

      return {
        orgId,
        now: params.now.toISOString(),
        item: updRes.rows[0],
      }
    },
    params.now,
  )
}
