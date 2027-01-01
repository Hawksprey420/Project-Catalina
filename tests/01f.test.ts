import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../scripts/db-ops'
import { MANILA_CUTOFF_UTC } from '../src/lib/clock'
import {
  getScopedReceipt,
  listOrganizationReviewItems,
  postCashCollection,
  resolveOrganizationReviewItem,
} from '../src/lib/collections'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
  withProviderEventTx,
} from '../src/lib/db'
import { assertNonEmptyEnv } from '../src/lib/db-guard'
import { commitFeeIssuance, getMemberOwnBalances } from '../src/lib/fees'
import {
  cancelQrCheckoutAttempt,
  createQrCheckoutAttempt,
  getQrCheckoutAttempt,
  handleUnverifiedQrReturn,
  ingestMockProviderEvent,
} from '../src/lib/qr-payments'
import {
  MOCK_QR_PROVIDER,
  canonicalizeMockEvent,
  signMockProviderEvent,
  type MockProviderEventPayload,
} from '../src/lib/qr-provider'
import { seed01F } from '../src/lib/seed-01f'

loadLocalEnvFile(process.cwd())

const TEST_DB = 'catalina_01a_test'

function pgErrCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

async function withMigrator<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database: TEST_DB,
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

function makeSignedEvent(
  payload: MockProviderEventPayload,
  signingAccountRef = payload.providerAccountRef,
) {
  const rawBody = canonicalizeMockEvent(payload)
  const signatureHeader = signMockProviderEvent(signingAccountRef, rawBody)
  return { rawBody, signatureHeader }
}

describe('01F simulated QR payment lifecycle (PAY-02)', () => {
  let runtimePool: Pool
  const beforeCutoff = new Date(MANILA_CUTOFF_UTC.getTime() - 10_000)
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime())
  const afterCutoff = new Date(MANILA_CUTOFF_UTC.getTime() + 10_000)

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01F({ database: TEST_DB, includeSuccessorN: true })
    runtimePool = createRuntimePool(TEST_DB)
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'op-01f-setup-a',
      now: beforeCutoff,
    })
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: 'op-01f-setup-b',
      now: beforeCutoff,
    })
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  it('keeps non-owner FORCE RLS preflight clean with 0006 tables installed', async () => {
    const report = await runPreflight(runtimePool)
    expect(report.current_user).toBe('catalina_runtime')
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('runs full PAY-02 lifecycle: unverified return no-op, invalid HMAC/mismatch, rollback/retry, distinct event dedupe, stale failure ignored', async () => {
    const mDuesStart = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    const mObl = mDuesStart.obligations[0]!
    expect(mObl.balanceCentavos).toBe(15000)

    const created = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      obligationId: mObl.id,
      now: beforeCutoff,
    })
    expect(created.attempt.status).toBe('pending')
    expect(created.simulatedQr.scannable).toBe(false)

    // Unverified return leaves PHP 150 due and attempt pending.
    const ret = await handleUnverifiedQrReturn({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: created.attempt.id,
      now: beforeCutoff,
    })
    expect(ret.verified).toBe(false)
    expect(ret.status).toBe('pending')
    expect(ret.obligationBalanceCentavos).toBe(15000)

    // Wrong signing key (Org B key used for Org A account) is rejected before DB mutation.
    const badSigPayload: MockProviderEventPayload = {
      eventId: 'ev-bad-sig-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pay-bad-sig-1',
      attemptId: created.attempt.id,
      orgId: 'A',
      internalRef: created.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    }
    const badSig = makeSignedEvent(badSigPayload, 'mock_acct_org_b')
    await expect(
      ingestMockProviderEvent({
        pool: runtimePool,
        rawBody: badSig.rawBody,
        signatureHeader: badSig.signatureHeader,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })

    // Validly signed Org A event with mismatched amount goes to scoped review and leaves PHP 150 due.
    const mismatchPayload: MockProviderEventPayload = {
      eventId: 'ev-mismatch-amt-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pay-mismatch-amt-1',
      attemptId: created.attempt.id,
      orgId: 'A',
      internalRef: created.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 14000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    }
    const mismatchEv = makeSignedEvent(mismatchPayload)
    const mismatchRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: mismatchEv.rawBody,
      signatureHeader: mismatchEv.signatureHeader,
      now: beforeCutoff,
    })
    expect(mismatchRes.processingStatus).toBe('review_mismatch')
    expect(mismatchRes.reviewItemId).toBeTruthy()

    const mAfterMismatch = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(mAfterMismatch.obligations[0]!.balanceCentavos).toBe(15000)
    expect(mAfterMismatch.obligations[0]!.pendingReviewCount).toBe(1)

    // Injected DB failure before allocation rolls back posting, event, verified payment, and receipt.
    const validPayload1: MockProviderEventPayload = {
      eventId: 'ev-m-paid-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pay-m-paid-1',
      attemptId: created.attempt.id,
      orgId: 'A',
      internalRef: created.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    }
    const validEv1 = makeSignedEvent(validPayload1)
    await expect(
      ingestMockProviderEvent({
        pool: runtimePool,
        rawBody: validEv1.rawBody,
        signatureHeader: validEv1.signatureHeader,
        now: beforeCutoff,
        _injectFailureBeforeAllocation: true,
      }),
    ).rejects.toThrow('Injected failure before allocation')

    const attemptAfterRollback = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: created.attempt.id,
      now: beforeCutoff,
    })
    expect(attemptAfterRollback.attempt.status).toBe('pending')
    expect(attemptAfterRollback.attempt.receipt_id).toBeNull()
    expect(attemptAfterRollback.attempt.obligation_balance_centavos).toBe(15000)

    // Retry after recovery succeeds atomically once.
    const paidRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: validEv1.rawBody,
      signatureHeader: validEv1.signatureHeader,
      now: beforeCutoff,
    })
    expect(paidRes.processingStatus).toBe('processed')
    expect(paidRes.receiptId).toBeTruthy()

    // Exact duplicate event_id is idempotent and returns committed posting/receipt identifiers.
    const dupEvRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: validEv1.rawBody,
      signatureHeader: validEv1.signatureHeader,
      now: beforeCutoff,
    })
    expect(dupEvRes.idempotent).toBe(true)
    expect(dupEvRes.processingStatus).toBe('processed')
    expect(dupEvRes.postingId).toBe(paidRes.postingId)
    expect(dupEvRes.receiptId).toBe(paidRes.receiptId)
    expect(dupEvRes.receiptNumber).toBe(paidRes.receiptNumber)

    // Distinct event_id for the same provider_payment_id returns duplicate_payment without second posting.
    const validEv2 = makeSignedEvent({ ...validPayload1, eventId: 'ev-m-paid-2' })
    const dupPayRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: validEv2.rawBody,
      signatureHeader: validEv2.signatureHeader,
      now: beforeCutoff,
    })
    expect(dupPayRes.idempotent).toBe(true)
    expect(dupPayRes.processingStatus).toBe('duplicate_payment')
    expect(dupPayRes.receiptId).toBe(paidRes.receiptId)

    // Conflicting payload reusing ev-m-paid-1 rejects with 409 and logs mismatched_evidence.
    const conflictEv = makeSignedEvent({ ...validPayload1, amountCentavos: 16000 })
    await expect(
      ingestMockProviderEvent({
        pool: runtimePool,
        rawBody: conflictEv.rawBody,
        signatureHeader: conflictEv.signatureHeader,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 409 })

    // Stale failed event arriving after paid cannot downgrade attempt.
    const staleFailEv = makeSignedEvent({
      ...validPayload1,
      eventId: 'ev-m-stale-fail-1',
      outcome: 'failed',
    })
    const staleRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: staleFailEv.rawBody,
      signatureHeader: staleFailEv.signatureHeader,
      now: beforeCutoff,
    })
    expect(staleRes.processingStatus).toBe('ignored_stale')

    const mAfterPaid = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(mAfterPaid.obligations[0]!.balanceCentavos).toBe(0)
    expect(mAfterPaid.obligations[0]!.receiptId).toBe(paidRes.receiptId)

    // Receipt retrievable by member M, denied to Org B collector D.
    const receiptForM = await getScopedReceipt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      receiptId: paidRes.receiptId!,
      now: beforeCutoff,
    })
    expect(receiptForM.receipt.method).toBe('simulated_qr')
    expect(receiptForM.receipt.operator_display_name).toBe('Simulated QR Provider (Local Mock)')

    await expect(
      getScopedReceipt({
        pool: runtimePool,
        personId: 'D',
        orgId: 'A',
        receiptId: paidRes.receiptId!,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })

    // Confirm exactly 1 posting, 1 allocation, 1 receipt for M in Org A.
    await withMigrator(async (m) => {
      const counts = await m.query(
        `SELECT
           (SELECT count(*)::int FROM public.postings WHERE org_id = 'A' AND method = 'simulated_qr') AS postings,
           (SELECT count(*)::int FROM public.allocations WHERE org_id = 'A' AND obligation_id = $1) AS allocations,
           (SELECT count(*)::int FROM public.receipts WHERE org_id = 'A' AND obligation_id = $1) AS receipts`,
        [mObl.id],
      )
      expect(counts.rows[0]).toEqual({ postings: 1, allocations: 1, receipts: 1 })
    })
  })

  it('retains late success after expiry and duplicate verified QR after cash settlement for review', async () => {
    // Use C's obligation in Org A for late success after expiry (non-self).
    const cDues = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      now: beforeCutoff,
    })
    const cObl = cDues.obligations[0]!
    const cAttempt = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      obligationId: cObl.id,
      now: beforeCutoff,
      ttlMs: 5_000,
    })

    const lateEv = makeSignedEvent({
      eventId: 'ev-c-late-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pay-c-late-1',
      attemptId: cAttempt.attempt.id,
      orgId: 'A',
      internalRef: cAttempt.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: new Date(beforeCutoff.getTime() + 6_000).toISOString(),
    })
    const lateRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: lateEv.rawBody,
      signatureHeader: lateEv.signatureHeader,
      now: beforeCutoff,
    })
    expect(lateRes.processingStatus).toBe('review_late')
    expect(lateRes.reviewItemId).toBeTruthy()

    const cAfterLate = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(cAfterLate.obligations[0]!.balanceCentavos).toBe(15000)

    // Use M's obligation in Org B for cash-first then valid QR duplicate review (Org B symmetry).
    const mbDues = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      now: beforeCutoff,
    })
    const mbObl = mbDues.obligations[0]!
    const mbAttempt = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      obligationId: mbObl.id,
      now: beforeCutoff,
    })

    await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'D',
      orgId: 'B',
      obligationId: mbObl.id,
      drawerId: 'drawer_b_d',
      operationKey: 'op-01f-b-cash-first',
      amount: '150.00',
      currency: 'PHP',
      now: beforeCutoff,
    })

    const dupQrEv = makeSignedEvent({
      eventId: 'ev-mb-after-cash-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_b',
      providerPaymentId: 'pay-mb-after-cash-1',
      attemptId: mbAttempt.attempt.id,
      orgId: 'B',
      internalRef: mbAttempt.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    })
    const dupQrRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: dupQrEv.rawBody,
      signatureHeader: dupQrEv.signatureHeader,
      now: beforeCutoff,
    })
    expect(dupQrRes.processingStatus).toBe('review_duplicate')
    expect(dupQrRes.postingId).toBeNull()

    const mbAfter = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      now: beforeCutoff,
    })
    expect(mbAfter.obligations[0]!.balanceCentavos).toBe(0)
    expect(mbAfter.obligations[0]!.pendingReviewCount).toBe(1)

    // M is only a member in Org B, so M cannot triage Org B reviews (only TB/active treasurer can).
    await expect(
      listOrganizationReviewItems({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })
  })

  it('enforces treasurer review:triage term cutoff from M to N and blocks direct SQL tampering', async () => {
    // Before cutoff: M can list and resolve an open review item in Org A.
    const reviewsBefore = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(reviewsBefore.items.length).toBeGreaterThan(0)
    const openItem = reviewsBefore.items.find((i) => i.status === 'open')!

    const resolved = await resolveOrganizationReviewItem({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      reviewItemId: openItem.id,
      resolutionNote: 'Verified synthetic mismatch retained for Phase 02 audit',
      now: beforeCutoff,
    })
    expect(resolved.item.status).toBe('resolved')
    expect(resolved.item.resolved_by_person_id).toBe('M')

    // Re-resolving returns 409.
    await expect(
      resolveOrganizationReviewItem({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        reviewItemId: openItem.id,
        resolutionNote: 'Second attempt',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 409 })

    // At cutoff: M loses review:triage; successor N gains it.
    await expect(
      listOrganizationReviewItems({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: atCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })

    const reviewsN = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      now: afterCutoff,
    })
    expect(reviewsN.items.length).toBeGreaterThan(0)

    // Cancelled attempt cannot be marked paid.
    const fDues = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      now: beforeCutoff,
    })
    const fAttempt = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      obligationId: fDues.obligations[0]!.id,
      now: beforeCutoff,
    })
    await cancelQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      attemptId: fAttempt.attempt.id,
      now: beforeCutoff,
    })

    // Direct SQL check: updating a cancelled attempt matches 0 rows under USING (status = 'pending').
    const updCancelledCount = await withPersonOrgTx(
      runtimePool,
      'F',
      'A',
      async (tx) => {
        const res = await tx.query(
          `UPDATE public.payment_attempts SET status = 'paid' WHERE id = $1`,
          [fAttempt.attempt.id],
        )
        return res.rowCount ?? 0
      },
      beforeCutoff,
    )
    expect(updCancelledCount).toBe(0)
    const fAttemptAfter = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      attemptId: fAttempt.attempt.id,
      now: beforeCutoff,
    })
    expect(fAttemptAfter.attempt.status).toBe('cancelled')

    // Direct SQL check: updating a pending attempt to 'paid' as member fails WITH CHECK (42501 / 23514 / P0001).
    const fPending = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      obligationId: fDues.obligations[0]!.id,
      now: beforeCutoff,
    })
    await expect(
      withPersonOrgTx(
        runtimePool,
        'F',
        'A',
        async (tx) => {
          await tx.query(
            `UPDATE public.payment_attempts SET status = 'paid' WHERE id = $1`,
            [fPending.attempt.id],
          )
        },
        beforeCutoff,
      ),
    ).rejects.toSatisfy((err: unknown) => {
      const code = pgErrCode(err)
      return code === '42501' || code === '23514' || code === 'P0001'
    })

    // Direct SQL check: provider context for Org B cannot read Org A payment_attempts.
    const leaked = await withProviderEventTx(
      runtimePool,
      'B',
      'mock_acct_org_b',
      async (tx) => {
        const res = await tx.query(
          `SELECT id FROM public.payment_attempts WHERE org_id = 'A'`,
        )
        return res.rowCount ?? 0
      },
      beforeCutoff,
    )
    expect(leaked).toBe(0)

    // Direct SQL check: migrator cannot delete immutable provider_events (P0001).
    await withMigrator(async (m) => {
      await expect(m.query(`DELETE FROM public.provider_events`)).rejects.toSatisfy(
        (err: unknown) => pgErrCode(err) === 'P0001',
      )
    })

    // Regression (Carbon #2): cross-attempt reuse of an existing provider_payment_id routes to review_mismatch.
    const fReuse = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      obligationId: fDues.obligations[0]!.id,
      now: beforeCutoff,
    })
    const crossAttemptReuse = makeSignedEvent({
      eventId: 'ev-cross-attempt-reuse-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pay-m-paid-1',
      attemptId: fReuse.attempt.id,
      orgId: 'A',
      internalRef: fReuse.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    })
    const reuseRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: crossAttemptReuse.rawBody,
      signatureHeader: crossAttemptReuse.signatureHeader,
      now: beforeCutoff,
    })
    expect(reuseRes.processingStatus).toBe('review_mismatch')
    expect(reuseRes.receiptId).toBeNull()

    // Regression (Carbon #3): non-PHP mismatch preserves original currency ('USD') in evidence and review queue.
    const usdMismatch = makeSignedEvent({
      eventId: 'ev-usd-mismatch-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pay-usd-mismatch-1',
      attemptId: fReuse.attempt.id,
      orgId: 'A',
      internalRef: fReuse.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'USD',
      occurredAt: beforeCutoff.toISOString(),
    })
    const usdRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: usdMismatch.rawBody,
      signatureHeader: usdMismatch.signatureHeader,
      now: beforeCutoff,
    })
    expect(usdRes.processingStatus).toBe('review_mismatch')
    await withMigrator(async (m) => {
      const vpp = await m.query(
        `SELECT currency FROM public.verified_provider_payments WHERE provider_payment_id = 'pay-usd-mismatch-1'`,
      )
      expect(vpp.rows[0]?.currency).toBe('USD')
      const rev = await m.query(
        `SELECT currency FROM public.collection_review_items WHERE id = $1`,
        [usdRes.reviewItemId],
      )
      expect(rev.rows[0]?.currency).toBe('USD')
    })

    // Regression (Carbon #4): direct SQL INSERT of a pre-resolved review item is denied.
    await expect(
      withPersonOrgTx(
        runtimePool,
        'C',
        'A',
        async (tx) => {
          await tx.query(
            `INSERT INTO public.collection_review_items
               (id, org_id, source_channel, reason_code, summary, currency, status,
                created_by_person_id, resolved_by_person_id, resolved_at, resolution_note)
             VALUES ('rev_forged_1', 'A', 'cash', 'conflicting_retry', 'forged', 'PHP', 'resolved',
                     'C', 'M', $1, 'forged resolution')`,
            [beforeCutoff.toISOString()],
          )
        },
        beforeCutoff,
      ),
    ).rejects.toSatisfy((err: unknown) => {
      const code = pgErrCode(err)
      return code === 'P0001' || code === '42501'
    })

    // Regression (Carbon #6): provider context cannot swap posting_id on an already-paid attempt.
    await expect(
      withProviderEventTx(
        runtimePool,
        'A',
        'mock_acct_org_a',
        async (tx) => {
          await tx.query(
            `UPDATE public.payment_attempts SET posting_id = NULL, receipt_id = NULL
             WHERE org_id = 'A' AND status = 'paid'`,
          )
        },
        beforeCutoff,
      ),
    ).rejects.toSatisfy((err: unknown) => {
      const code = pgErrCode(err)
      return code === 'P0001' || code === '23514'
    })
  })
})
