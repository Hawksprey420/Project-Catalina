import fs from 'node:fs'
import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { backupAndRestore, resetDatabase } from '../scripts/db-ops'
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
} from '../src/lib/db'
import { assertNonEmptyEnv } from '../src/lib/db-guard'
import { commitFeeIssuance, createChargeVersion, getMemberOwnBalances } from '../src/lib/fees'
import {
  exportOrganizationTreasurySummary,
  getOrganizationWorkspace,
} from '../src/lib/organizations'
import {
  createQrCheckoutAttempt,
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
const RESTORE_DB = 'catalina_01a_restore_test'

interface ScopedSnapshot {
  obligations: Array<{ id: string; org_id: string; amount_centavos: number; currency: string }>
  allocations: Array<{ id: string; org_id: string; obligation_id: string; amount_centavos: number }>
  postings: Array<{ id: string; org_id: string; method: string; amount_centavos: number; reconciliation_status: string }>
  receipts: Array<{ id: string; org_id: string; receipt_number: string; obligation_id: string; amount_centavos: number }>
  paymentAttempts: Array<{ id: string; org_id: string; status: string; amount_centavos: number; receipt_id: string | null }>
  verifiedPayments: Array<{ id: string; org_id: string; provider_payment_id: string; disposition: string; currency: string; amount_centavos: number }>
  providerEvents: Array<{ id: string; org_id: string; event_id: string; processing_status: string }>
  reviews: Array<{ id: string; org_id: string; reason_code: string; status: string; currency: string }>
  memberships: Array<{ id: string; org_id: string; person_id: string; status: string }>
}

async function captureSnapshot(database: string): Promise<ScopedSnapshot> {
  const client = new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database,
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
  await client.connect()
  try {
    const obligations = (
      await client.query(
        'SELECT id, org_id, amount_centavos, currency FROM public.obligations ORDER BY org_id, id',
      )
    ).rows
    const allocations = (
      await client.query(
        'SELECT id, org_id, obligation_id, amount_centavos FROM public.allocations ORDER BY org_id, id',
      )
    ).rows
    const postings = (
      await client.query(
        'SELECT id, org_id, method, amount_centavos, reconciliation_status FROM public.postings ORDER BY org_id, id',
      )
    ).rows
    const receipts = (
      await client.query(
        'SELECT id, org_id, receipt_number, obligation_id, amount_centavos FROM public.receipts ORDER BY org_id, id',
      )
    ).rows
    const paymentAttempts = (
      await client.query(
        'SELECT id, org_id, status, amount_centavos, receipt_id FROM public.payment_attempts ORDER BY org_id, id',
      )
    ).rows
    const verifiedPayments = (
      await client.query(
        'SELECT id, org_id, provider_payment_id, disposition, currency, amount_centavos FROM public.verified_provider_payments ORDER BY org_id, id',
      )
    ).rows
    const providerEvents = (
      await client.query(
        'SELECT id, org_id, event_id, processing_status FROM public.provider_events ORDER BY org_id, id',
      )
    ).rows
    const reviews = (
      await client.query(
        'SELECT id, org_id, reason_code, status, currency FROM public.collection_review_items ORDER BY org_id, id',
      )
    ).rows
    const memberships = (
      await client.query(
        'SELECT id, org_id, person_id, status FROM public.memberships ORDER BY org_id, id',
      )
    ).rows
    return {
      obligations,
      allocations,
      postings,
      receipts,
      paymentAttempts,
      verifiedPayments,
      providerEvents,
      reviews,
      memberships,
    }
  } finally {
    await client.end()
  }
}

function signEvent(payload: MockProviderEventPayload) {
  const rawBody = canonicalizeMockEvent(payload)
  const signatureHeader = signMockProviderEvent(payload.providerAccountRef, rawBody)
  return { rawBody, signatureHeader }
}

describe('01G combined rehearsal matrix and backup/restore replay', () => {
  let runtimePool: Pool
  let restorePool: Pool | null = null
  const beforeCutoff = new Date(MANILA_CUTOFF_UTC.getTime() - 60_000)
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime())
  const afterCutoff = new Date(MANILA_CUTOFF_UTC.getTime() + 60_000)

  let backupFilePath: string | null = null

  beforeAll(async () => {
    const t0 = performance.now()
    await resetDatabase(TEST_DB)
    await seed01F({ database: TEST_DB, includeSuccessorN: true })
    const setupMs = Number((performance.now() - t0).toFixed(2))
    console.log(JSON.stringify({ rehearsal: '01G', phase: 'reset_and_seed', elapsedMs: setupMs }))
    runtimePool = createRuntimePool(TEST_DB)
  })

  afterAll(async () => {
    await runtimePool?.end()
    if (restorePool) await restorePool.end()
    if (backupFilePath && fs.existsSync(backupFilePath)) {
      fs.rmSync(backupFilePath, { force: true })
    }
  })

  it('executes all 10 mandatory rehearsal cases (reversed org symmetry, expiry, rollback, replay) and restores cleanly', async () => {
    // 1. ORG-01: M switches A -> B -> A (treasury in A only, ordinary member in B).
    const wsA = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(wsA.viewScope).toBe('officer_roster')
    expect(wsA.effectiveRoles).toContain('treasurer')

    const wsB = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      now: beforeCutoff,
    })
    expect(wsB.viewScope).toBe('member_self')
    expect(wsB.effectiveRoles).toEqual(['member'])

    // 2. Fee revision in Org A and reversed Org B: repeat issuance, add future PHP 175 version, keep PHP 150 pinned.
    const tFee0 = performance.now()
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: '01g-fee-a-1',
      now: beforeCutoff,
    })
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: '01g-fee-a-2',
      now: beforeCutoff,
    })
    const cvA2 = await createChargeVersion({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      familyId: 'fam_a_dues',
      termId: 'term_a_2728',
      amount: '175.00',
      currency: 'PHP',
      accreditationFactId: 'fact_a_acc_2728',
      revalidationFactId: 'fact_a_rev_2728',
      feeApprovalFactId: 'fact_a_fee_2728',
      increasePlebisciteFactId: 'fact_a_inc_pleb_2728',
      increaseUsgConfirmationFactId: 'fact_a_inc_usg_2728',
      now: beforeCutoff,
    })
    expect(Number(cvA2.amount_centavos)).toBe(17500)

    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: '01g-fee-b-1',
      now: beforeCutoff,
    })
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: '01g-fee-b-2',
      now: beforeCutoff,
    })
    const cvB2 = await createChargeVersion({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      familyId: 'fam_b_dues',
      termId: 'term_b_2728',
      amount: '175.00',
      currency: 'PHP',
      accreditationFactId: 'fact_b_acc_2728',
      revalidationFactId: 'fact_b_rev_2728',
      feeApprovalFactId: 'fact_b_fee_2728',
      increasePlebisciteFactId: 'fact_b_inc_pleb_2728',
      increaseUsgConfirmationFactId: 'fact_b_inc_usg_2728',
      now: beforeCutoff,
    })
    expect(Number(cvB2.amount_centavos)).toBe(17500)
    const feeMs = Number((performance.now() - tFee0).toFixed(2))

    const mDuesAStart = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(mDuesAStart.obligations).toHaveLength(1)
    expect(mDuesAStart.obligations[0]!.originalAmountCentavos).toBe(15000)

    // 3. PAY-01 cash rollback + lost-response retry (F in Org A, collected by C).
    const fOblA = (
      await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'F',
        orgId: 'A',
        now: beforeCutoff,
      })
    ).obligations[0]!

    await expect(
      postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: fOblA.id,
        drawerId: 'drawer_a_c',
        operationKey: '01g-cash-f-a',
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoff,
        _injectFailureBeforeAllocation: true,
      }),
    ).rejects.toThrow('Injected failure before allocation')

    const fAfterRollback = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'F',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(fAfterRollback.obligations[0]!.balanceCentavos).toBe(15000)

    const tCash0 = performance.now()
    const cashFirst = await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'C',
      orgId: 'A',
      obligationId: fOblA.id,
      drawerId: 'drawer_a_c',
      operationKey: '01g-cash-f-a',
      amount: '150.00',
      currency: 'PHP',
      now: beforeCutoff,
    })
    const cashRetry = await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'C',
      orgId: 'A',
      obligationId: fOblA.id,
      drawerId: 'drawer_a_c',
      operationKey: '01g-cash-f-a',
      amount: '150.00',
      currency: 'PHP',
      now: beforeCutoff,
    })
    const cashMs = Number((performance.now() - tCash0).toFixed(2))
    expect(cashRetry.idempotent).toBe(true)
    expect(cashRetry.receipt.id).toBe(cashFirst.receipt.id)
    expect(cashFirst.drawer.count_status).toBe('uncounted')

    // 4. PAY-02 evidence, mismatch (USD), rollback, recovery, distinct event IDs, stale failure (M in Org A).
    const mOblA = mDuesAStart.obligations[0]!
    const qrAttemptA = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      obligationId: mOblA.id,
      now: beforeCutoff,
    })

    const unverifiedRet = await handleUnverifiedQrReturn({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: qrAttemptA.attempt.id,
      now: beforeCutoff,
    })
    expect(unverifiedRet.verified).toBe(false)
    expect(unverifiedRet.obligationBalanceCentavos).toBe(15000)

    const usdMismatch = signEvent({
      eventId: '01g-ev-usd-mismatch',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: '01g-pay-usd-mismatch',
      attemptId: qrAttemptA.attempt.id,
      orgId: 'A',
      internalRef: qrAttemptA.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'USD',
      occurredAt: beforeCutoff.toISOString(),
    })
    const mismatchOut = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: usdMismatch.rawBody,
      signatureHeader: usdMismatch.signatureHeader,
      now: beforeCutoff,
    })
    expect(mismatchOut.processingStatus).toBe('review_mismatch')

    const validQrPayload: MockProviderEventPayload = {
      eventId: '01g-ev-m-a-1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: '01g-pay-m-a',
      attemptId: qrAttemptA.attempt.id,
      orgId: 'A',
      internalRef: qrAttemptA.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    }
    const validQr1 = signEvent(validQrPayload)

    await expect(
      ingestMockProviderEvent({
        pool: runtimePool,
        rawBody: validQr1.rawBody,
        signatureHeader: validQr1.signatureHeader,
        now: beforeCutoff,
        _injectFailureBeforeAllocation: true,
      }),
    ).rejects.toThrow('Injected failure before allocation')

    const tQr0 = performance.now()
    const qrPaid = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: validQr1.rawBody,
      signatureHeader: validQr1.signatureHeader,
      now: beforeCutoff,
    })
    const qrMs = Number((performance.now() - tQr0).toFixed(2))
    expect(qrPaid.processingStatus).toBe('processed')

    const validQr2 = signEvent({ ...validQrPayload, eventId: '01g-ev-m-a-2' })
    const qrDup = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: validQr2.rawBody,
      signatureHeader: validQr2.signatureHeader,
      now: beforeCutoff,
    })
    expect(qrDup.idempotent).toBe(true)
    expect(qrDup.processingStatus).toBe('duplicate_payment')
    expect(qrDup.receiptId).toBe(qrPaid.receiptId)

    const staleFail = signEvent({
      ...validQrPayload,
      eventId: '01g-ev-m-a-stale-fail',
      outcome: 'failed',
    })
    const staleOut = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: staleFail.rawBody,
      signatureHeader: staleFail.signatureHeader,
      now: beforeCutoff,
    })
    expect(staleOut.processingStatus).toBe('ignored_stale')

    // 5. Concurrent channels (reversed Org B): D posts cash first, then valid QR arrives -> review_duplicate.
    const mOblB = (
      await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoff,
      })
    ).obligations[0]!
    const qrAttemptB = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      obligationId: mOblB.id,
      now: beforeCutoff,
    })
    const cashB = await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'D',
      orgId: 'B',
      obligationId: mOblB.id,
      drawerId: 'drawer_b_d',
      operationKey: '01g-cash-m-b',
      amount: '150.00',
      currency: 'PHP',
      now: beforeCutoff,
    })
    const qrBAfterCash = signEvent({
      eventId: '01g-ev-m-b-after-cash',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_b',
      providerPaymentId: '01g-pay-m-b-after-cash',
      attemptId: qrAttemptB.attempt.id,
      orgId: 'B',
      internalRef: qrAttemptB.attempt.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: beforeCutoff.toISOString(),
    })
    const dupAfterCash = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: qrBAfterCash.rawBody,
      signatureHeader: qrBAfterCash.signatureHeader,
      now: beforeCutoff,
    })
    expect(dupAfterCash.processingStatus).toBe('review_duplicate')
    expect(dupAfterCash.postingId).toBeNull()

    // 6. Receipt isolation (bidirectional) + open review visibility.
    await expect(
      getScopedReceipt({
        pool: runtimePool,
        personId: 'D',
        orgId: 'A',
        receiptId: qrPaid.receiptId!,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      getScopedReceipt({
        pool: runtimePool,
        personId: 'C',
        orgId: 'B',
        receiptId: cashB.receipt.id,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      getScopedReceipt({
        pool: runtimePool,
        personId: 'UNRELATED',
        orgId: 'A',
        receiptId: qrPaid.receiptId!,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })

    const mRecA = await getScopedReceipt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      receiptId: qrPaid.receiptId!,
      now: beforeCutoff,
    })
    expect(mRecA.receipt.receipt_number).toBe(qrPaid.receiptNumber)
    const mRecB = await getScopedReceipt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      receiptId: cashB.receipt.id,
      now: beforeCutoff,
    })
    expect(mRecB.receipt.id).toBe(cashB.receipt.id)

    // 7. Term expiry at MANILA_CUTOFF_UTC: M loses privileged A actions, keeps own dues/receipt, N gains A treasury.
    await expect(
      exportOrganizationTreasurySummary({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: atCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      listOrganizationReviewItems({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: atCutoff,
      }),
    ).rejects.toMatchObject({ status: 403 })

    const mOwnAtCutoff = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: atCutoff,
    })
    expect(mOwnAtCutoff.obligations[0]!.balanceCentavos).toBe(0)

    const nReviews = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      now: afterCutoff,
    })
    expect(nReviews.items.some((r) => r.id === mismatchOut.reviewItemId && r.currency === 'USD')).toBe(true)

    const bTreasReviews = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'B_TREAS',
      orgId: 'B',
      now: beforeCutoff,
    })
    expect(bTreasReviews.items.some((r) => r.id === dupAfterCash.reviewItemId)).toBe(true)

    // Resolve Org A USD mismatch as successor N? Keep open for restore snapshot verification!
    // Verify pre-restore snapshot, backup/restore into RESTORE_DB, compare, and replay last accepted cash + QR.
    const beforeSnap = await captureSnapshot(TEST_DB)
    const brResult = await backupAndRestore(TEST_DB, RESTORE_DB)
    backupFilePath = brResult.backupFile

    const afterSnap = await captureSnapshot(RESTORE_DB)
    expect(afterSnap).toEqual(beforeSnap)

    restorePool = createRuntimePool(RESTORE_DB)
    const restorePreflight = await runPreflight(restorePool)
    expect(restorePreflight.current_user).toBe('catalina_runtime')
    expect(() => assertPreflightSafe(restorePreflight)).not.toThrow()

    // Replay last accepted cash collection (F in Org A) and last accepted QR event (M in Org A).
    const replayCash = await postCashCollection({
      pool: restorePool,
      actorPersonId: 'C',
      orgId: 'A',
      obligationId: fOblA.id,
      drawerId: 'drawer_a_c',
      operationKey: '01g-cash-f-a',
      amount: '150.00',
      currency: 'PHP',
      now: beforeCutoff,
    })
    expect(replayCash.idempotent).toBe(true)
    expect(replayCash.receipt.id).toBe(cashFirst.receipt.id)

    const replayQr = await ingestMockProviderEvent({
      pool: restorePool,
      rawBody: validQr1.rawBody,
      signatureHeader: validQr1.signatureHeader,
      now: beforeCutoff,
    })
    expect(replayQr.idempotent).toBe(true)
    expect(replayQr.postingId).toBe(qrPaid.postingId)
    expect(replayQr.receiptId).toBe(qrPaid.receiptId)

    // Confirm zero extra postings, allocations, receipts, or obligations after replay.
    const postReplaySnap = await captureSnapshot(RESTORE_DB)
    expect(postReplaySnap).toEqual(beforeSnap)

    // Also confirm successor N can resolve the restored open USD review item cleanly on RESTORE_DB.
    const resolvedOnRestore = await resolveOrganizationReviewItem({
      pool: restorePool,
      personId: 'N',
      orgId: 'A',
      reviewItemId: mismatchOut.reviewItemId!,
      resolutionNote: 'Confirmed USD mismatch retained for Phase 02 audit after restore replay',
      now: afterCutoff,
    })
    expect(resolvedOnRestore.item.status).toBe('resolved')

    console.log(
      JSON.stringify({
        rehearsal: '01G',
        timingsMs: {
          feeRevisionPair: feeMs,
          cashPostAndRetry: cashMs,
          qrVerifiedPost: qrMs,
          backupMs: brResult.backupMs,
          restoreMs: brResult.restoreMs,
        },
        backupBytes: brResult.bytes,
        counts: {
          obligations: beforeSnap.obligations.length,
          postings: beforeSnap.postings.length,
          allocations: beforeSnap.allocations.length,
          receipts: beforeSnap.receipts.length,
          reviews: beforeSnap.reviews.length,
        },
      }),
    )
  })
})
