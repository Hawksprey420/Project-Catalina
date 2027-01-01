import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../../scripts/db-ops'
import { MANILA_CUTOFF_UTC } from '../../src/lib/clock'
import {
  getScopedReceipt,
  listOrganizationReviewItems,
  postCashCollection,
  resolveOrganizationReviewItem,
} from '../../src/lib/collections'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
  withProviderEventTx,
} from '../../src/lib/db'
import { assertNonEmptyEnv } from '../../src/lib/db-guard'
import { commitFeeIssuance, getMemberOwnBalances } from '../../src/lib/fees'
import { formatPhpCentavos } from '../../src/lib/money'
import { AppError } from '../../src/lib/organizations'
import {
  cancelQrCheckoutAttempt,
  createQrCheckoutAttempt,
  getQrCheckoutAttempt,
  handleUnverifiedQrReturn,
  ingestMockProviderEvent,
} from '../../src/lib/qr-payments'
import {
  MOCK_QR_PROVIDER,
  SYSTEM_QR_MOCK_PERSON_ID,
  canonicalizeMockEvent,
  signMockProviderEvent,
  type MockProviderEventPayload,
} from '../../src/lib/qr-provider'
import { seed01F } from '../../src/lib/seed-01f'

loadLocalEnvFile(process.cwd())

const TEST_DB = 'catalina_01a_test'

const UNIFORM_ACTION_DENY = {
  code: 'FORBIDDEN',
  status: 403,
  message: 'Access denied for this organization action',
} as const

const UNIFORM_RECEIPT_DENY = {
  code: 'FORBIDDEN',
  status: 403,
  message: 'Access denied for this receipt',
} as const

const TABLES_0006 = [
  'mock_provider_accounts',
  'payment_attempts',
  'verified_provider_payments',
  'provider_events',
] as const

function createMigratorClient(): Client {
  return new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database: TEST_DB,
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
}

async function withMigrator<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = createMigratorClient()
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

async function expectAppError(
  promise: Promise<unknown>,
  code: AppError['code'],
  status: number,
  label: string,
  expectedMessage?: string,
): Promise<AppError> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught, `${label} should reject`).toBeInstanceOf(AppError)
  const err = caught as AppError
  expect(err.code, `${label} code`).toBe(code)
  expect(err.status, `${label} status`).toBe(status)
  if (expectedMessage !== undefined) {
    expect(err.message, `${label} message`).toBe(expectedMessage)
  }
  return err
}

async function expectUniformActionDeny(
  promise: Promise<unknown>,
  label: string,
): Promise<AppError> {
  return expectAppError(
    promise,
    UNIFORM_ACTION_DENY.code,
    UNIFORM_ACTION_DENY.status,
    label,
    UNIFORM_ACTION_DENY.message,
  )
}

async function expectUniformReceiptDeny(
  promise: Promise<unknown>,
  label: string,
): Promise<AppError> {
  return expectAppError(
    promise,
    UNIFORM_RECEIPT_DENY.code,
    UNIFORM_RECEIPT_DENY.status,
    label,
    UNIFORM_RECEIPT_DENY.message,
  )
}

async function expectPgErrorCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
  label: string,
): Promise<Error> {
  let caught: unknown
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  expect(caught, `${label} should throw pg error ${expectedCode}`).toBeTruthy()
  const pgCode =
    typeof caught === 'object' && caught !== null && 'code' in caught
      ? String((caught as { code: unknown }).code)
      : undefined
  expect(pgCode, `${label} pg error code`).toBe(expectedCode)
  return caught as Error
}

interface QrLifecycleCounts {
  postings: number
  allocations: number
  receipts: number
  posting_audit_events: number
  payment_attempts: number
  verified_provider_payments: number
  provider_events: number
  collection_review_items: number
}

async function snapshotCounts(): Promise<QrLifecycleCounts> {
  return withMigrator(async (m) => {
    const res = await m.query(`
      SELECT
        (SELECT count(*)::int FROM public.postings) AS postings,
        (SELECT count(*)::int FROM public.allocations) AS allocations,
        (SELECT count(*)::int FROM public.receipts) AS receipts,
        (SELECT count(*)::int FROM public.posting_audit_events) AS posting_audit_events,
        (SELECT count(*)::int FROM public.payment_attempts) AS payment_attempts,
        (SELECT count(*)::int FROM public.verified_provider_payments) AS verified_provider_payments,
        (SELECT count(*)::int FROM public.provider_events) AS provider_events,
        (SELECT count(*)::int FROM public.collection_review_items) AS collection_review_items
    `)
    return res.rows[0] as QrLifecycleCounts
  })
}

async function findObligationId(orgId: string, membershipId: string): Promise<string> {
  return withMigrator(async (m) => {
    const res = await m.query(
      `SELECT id FROM public.obligations WHERE org_id = $1 AND membership_id = $2`,
      [orgId, membershipId],
    )
    expect(res.rowCount, `obligation for ${orgId}/${membershipId}`).toBe(1)
    return res.rows[0].id as string
  })
}

function buildSignedEvent(
  payload: MockProviderEventPayload,
  signingAccountRef: string = payload.providerAccountRef,
): { rawBody: string; signatureHeader: string } {
  const rawBody = canonicalizeMockEvent(payload)
  const signatureHeader = signMockProviderEvent(signingAccountRef, rawBody)
  return { rawBody, signatureHeader }
}

describe('01F Independent Acceptance Suite', () => {
  let runtimePool: Pool

  const t0 = new Date('2027-06-30T15:00:00.000Z')
  const t1 = new Date('2027-06-30T15:01:00.000Z')
  const t2 = new Date('2027-06-30T15:02:00.000Z')
  const beforeCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() - 1) // 2027-06-30T15:59:59.999Z
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime()) // 2027-06-30T16:00:00.000Z

  // Obligations allocated across independent test cases.
  let mOblIdA: string
  let fOblIdA: string
  let nOblIdA: string
  let actRevOblIdA: string
  let adminOblIdA: string
  let mOblIdB: string

  // Shared attempt & evidence IDs generated during the lifecycle suite.
  let attemptM: { id: string; internal_ref: string; expires_at: string }
  let paidEventPayload: MockProviderEventPayload
  let paidPostingId: string
  let paidReceiptId: string
  let paidReceiptNumber: string
  let lateOnCancelledReviewId: string
  let lateOnExpiredReviewId: string
  let orgBReviewId: string

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01F({ database: TEST_DB, includeSuccessorN: true })
    runtimePool = createRuntimePool(TEST_DB)
    runtimePool.on('error', () => {
      // Prevent unhandled emitter crash when a disposable test database is reset.
    })

    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'acc-01f-seed-fees-a',
      now: t0,
    })
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: 'acc-01f-seed-fees-b',
      now: t0,
    })

    mOblIdA = await findObligationId('A', 'mem_a_m')
    fOblIdA = await findObligationId('A', 'mem_a_f')
    nOblIdA = await findObligationId('A', 'mem_a_n')
    actRevOblIdA = await findObligationId('A', 'mem_a_act_rev')
    adminOblIdA = await findObligationId('A', 'mem_a_admin')
    mOblIdB = await findObligationId('B', 'mem_b_m')
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  it('1. passes non-owner catalina_runtime preflight with 0006 FORCE RLS tables installed', async () => {
    const report = await runPreflight(runtimePool)
    expect(report.current_database).toBe(TEST_DB)
    expect(report.current_user).toBe('catalina_runtime')
    expect(report.rolsuper).toBe(false)
    expect(report.rolbypassrls).toBe(false)
    expect(report.rolcreatedb).toBe(false)
    expect(report.rolcreaterole).toBe(false)
    expect(report.owned_tables).toBe(0)
    expect(report.unprotected_tables).toBe(0)
    expect(() => assertPreflightSafe(report)).not.toThrow()

    await withMigrator(async (m) => {
      const res = await m.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
         ORDER BY c.relname ASC`,
        [TABLES_0006],
      )
      expect(res.rows.map((r) => r.relname as string)).toEqual([...TABLES_0006].sort())
      for (const row of res.rows) {
        expect(row.relrowsecurity, `${row.relname} relrowsecurity`).toBe(true)
        expect(row.relforcerowsecurity, `${row.relname} relforcerowsecurity`).toBe(true)
      }

      const accts = await m.query(
        `SELECT id, org_id, provider, provider_account_ref, status
         FROM public.mock_provider_accounts
         ORDER BY id ASC`,
      )
      expect(accts.rows).toEqual([
        {
          id: 'acct_a_mock',
          org_id: 'A',
          provider: MOCK_QR_PROVIDER,
          provider_account_ref: 'mock_acct_org_a',
          status: 'active',
        },
        {
          id: 'acct_b_mock',
          org_id: 'B',
          provider: MOCK_QR_PROVIDER,
          provider_account_ref: 'mock_acct_org_b',
          status: 'active',
        },
      ])
    })
  })

  it('2. blocks QR attempt creation for foreign (403) or settled (409) obligations and renders non-scannable QR display', async () => {
    // M cannot create an attempt for N's or F's obligation.
    await expectAppError(
      createQrCheckoutAttempt({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        obligationId: nOblIdA,
        now: t0,
      }),
      'FORBIDDEN',
      403,
      'M creating QR attempt for N obligation',
    )
    await expectUniformActionDeny(
      createQrCheckoutAttempt({
        pool: runtimePool,
        personId: 'UNRELATED',
        orgId: 'A',
        obligationId: mOblIdA,
        now: t0,
      }),
      'UNRELATED creating QR attempt in Org A',
    )

    // Settle F's Org A obligation with cash via collector C, then verify F cannot create a QR attempt.
    await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'C',
      orgId: 'A',
      obligationId: fOblIdA,
      drawerId: 'drawer_a_c',
      operationKey: 'acc-01f-settle-f-cash',
      amount: '150.00',
      currency: 'PHP',
      now: t0,
    })

    await expectAppError(
      createQrCheckoutAttempt({
        pool: runtimePool,
        personId: 'F',
        orgId: 'A',
        obligationId: fOblIdA,
        now: t0,
      }),
      'CONFLICT',
      409,
      'F creating QR attempt for already settled obligation',
    )

    // M creates a valid QR attempt for own open Org A obligation.
    const created = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      obligationId: mOblIdA,
      now: t0,
      ttlMs: 15 * 60 * 1000,
    })

    expect(created.attempt.status).toBe('pending')
    expect(created.attempt.org_id).toBe('A')
    expect(created.attempt.obligation_id).toBe(mOblIdA)
    expect(created.attempt.provider_account_ref).toBe('mock_acct_org_a')
    expect(Number(created.attempt.amount_centavos)).toBe(15000)
    expect(created.attempt.currency).toBe('PHP')
    expect(created.attempt.formatted_amount).toBe(formatPhpCentavos(15000))
    expect(created.attempt.posting_id).toBeNull()
    expect(created.attempt.receipt_id).toBeNull()

    expect(created.simulatedQr.scannable).toBe(false)
    expect(created.simulatedQr.altText).toContain(created.attempt.internal_ref as string)
    expect(created.simulatedQr.altText).toContain('150.00')
    expect(created.simulatedQr.patternRows.length).toBeGreaterThan(0)

    attemptM = {
      id: created.attempt.id as string,
      internal_ref: created.attempt.internal_ref as string,
      expires_at: new Date(created.attempt.expires_at as string | Date).toISOString(),
    }
  })

  it('3. unverified return leaves pending status, PHP 150.00 due, zero postings/allocations/receipts, and sets last_return_at', async () => {
    const countsBefore = await snapshotCounts()
    expect(countsBefore.postings).toBe(1) // only F's cash settlement
    expect(countsBefore.allocations).toBe(1)
    expect(countsBefore.receipts).toBe(1)

    const ret = await handleUnverifiedQrReturn({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: attemptM.id,
      now: t1,
    })

    expect(ret.verified).toBe(false)
    expect(ret.status).toBe('pending')
    expect(ret.obligationBalanceCentavos).toBe(15000)
    expect(ret.formattedObligationBalance).toBe(formatPhpCentavos(15000))

    const detail = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: attemptM.id,
      now: t1,
    })
    expect(detail.attempt.status).toBe('pending')
    expect(detail.attempt.last_return_at).not.toBeNull()
    expect(new Date(detail.attempt.last_return_at as string | Date).toISOString()).toBe(
      t1.toISOString(),
    )
    expect(detail.attempt.obligation_balance_centavos).toBe(15000)
    expect(detail.attempt.posting_id).toBeNull()
    expect(detail.attempt.receipt_id).toBeNull()

    const mDues = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: t1,
    })
    expect(mDues.summary.totalBalanceCentavos).toBe(15000)
    expect(mDues.obligations[0].status).toBe('open')

    expect(await snapshotCounts()).toEqual(countsBefore)
  })

  it('4. rejects missing, malformed hex, wrong account key, and tampered body HMAC signatures with 403 and zero rows written', async () => {
    const countsBefore = await snapshotCounts()
    const basePayload: MockProviderEventPayload = {
      eventId: 'ev_acc01f_bad_sig',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pp_acc01f_bad_sig',
      attemptId: attemptM.id,
      orgId: 'A',
      internalRef: attemptM.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t1.toISOString(),
    }
    const rawBody = canonicalizeMockEvent(basePayload)
    const validOrgASig = signMockProviderEvent('mock_acct_org_a', rawBody)
    const wrongOrgBSig = signMockProviderEvent('mock_acct_org_b', rawBody)
    const tamperedBody = canonicalizeMockEvent({ ...basePayload, amountCentavos: 100 })

    const cases: Array<{ label: string; body: string; sig: string | null | undefined }> = [
      { label: 'missing signature null', body: rawBody, sig: null },
      { label: 'missing signature undefined', body: rawBody, sig: undefined },
      { label: 'malformed hex short', body: rawBody, sig: 'deadbeef' },
      { label: 'malformed hex non-hex', body: rawBody, sig: 'z'.repeat(64) },
      { label: 'wrong account key (Org B key on Org A)', body: rawBody, sig: wrongOrgBSig },
      { label: 'tampered body', body: tamperedBody, sig: validOrgASig },
    ]

    for (const tc of cases) {
      await expectAppError(
        ingestMockProviderEvent({
          pool: runtimePool,
          rawBody: tc.body,
          signatureHeader: tc.sig,
          now: t1,
        }),
        'FORBIDDEN',
        403,
        tc.label,
      )
    }

    expect(await snapshotCounts()).toEqual(countsBefore)
  })

  it('5. rejects valid Org B key claiming orgId A with 403 and zero rows written', async () => {
    const countsBefore = await snapshotCounts()
    const payload: MockProviderEventPayload = {
      eventId: 'ev_acc01f_acct_org_mismatch',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_b',
      providerPaymentId: 'pp_acc01f_acct_org_mismatch',
      attemptId: attemptM.id,
      orgId: 'A',
      internalRef: attemptM.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t1.toISOString(),
    }
    const { rawBody, signatureHeader } = buildSignedEvent(payload, 'mock_acct_org_b')

    await expectAppError(
      ingestMockProviderEvent({
        pool: runtimePool,
        rawBody,
        signatureHeader,
        now: t1,
      }),
      'FORBIDDEN',
      403,
      'valid Org B key claiming orgId A',
    )

    expect(await snapshotCounts()).toEqual(countsBefore)
  })

  it('6. routes mismatched internalRef, currency USD, and amountCentavos 14900 to review_mismatch keeping 15000 due and retaining evidence', async () => {
    const mismatches: Array<{ label: string; payload: MockProviderEventPayload }> = [
      {
        label: 'mismatched internalRef',
        payload: {
          eventId: 'ev_acc01f_mm_ref',
          provider: MOCK_QR_PROVIDER,
          providerAccountRef: 'mock_acct_org_a',
          providerPaymentId: 'pp_acc01f_mm_ref',
          attemptId: attemptM.id,
          orgId: 'A',
          internalRef: 'CAT-QR-A-WRONGREF00',
          outcome: 'paid',
          amountCentavos: 15000,
          currency: 'PHP',
          occurredAt: t1.toISOString(),
        },
      },
      {
        label: 'mismatched currency USD',
        payload: {
          eventId: 'ev_acc01f_mm_cur',
          provider: MOCK_QR_PROVIDER,
          providerAccountRef: 'mock_acct_org_a',
          providerPaymentId: 'pp_acc01f_mm_cur',
          attemptId: attemptM.id,
          orgId: 'A',
          internalRef: attemptM.internal_ref,
          outcome: 'paid',
          amountCentavos: 15000,
          currency: 'USD',
          occurredAt: t1.toISOString(),
        },
      },
      {
        label: 'mismatched amountCentavos 14900',
        payload: {
          eventId: 'ev_acc01f_mm_amt',
          provider: MOCK_QR_PROVIDER,
          providerAccountRef: 'mock_acct_org_a',
          providerPaymentId: 'pp_acc01f_mm_amt',
          attemptId: attemptM.id,
          orgId: 'A',
          internalRef: attemptM.internal_ref,
          outcome: 'paid',
          amountCentavos: 14900,
          currency: 'PHP',
          occurredAt: t1.toISOString(),
        },
      },
    ]

    for (const tc of mismatches) {
      const { rawBody, signatureHeader } = buildSignedEvent(tc.payload)
      const res = await ingestMockProviderEvent({
        pool: runtimePool,
        rawBody,
        signatureHeader,
        now: t1,
      })
      expect(res.idempotent, `${tc.label} idempotent`).toBe(false)
      expect(res.processingStatus, `${tc.label} processingStatus`).toBe('review_mismatch')
      expect(res.postingId, `${tc.label} postingId`).toBeNull()
      expect(res.receiptId, `${tc.label} receiptId`).toBeNull()
      expect(res.reviewItemId, `${tc.label} reviewItemId`).toBeTruthy()
    }

    // Balance remains PHP 150.00 due; attempt remains pending.
    const mDues = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: t1,
    })
    expect(mDues.summary.totalBalanceCentavos).toBe(15000)

    await withMigrator(async (m) => {
      const vpp = await m.query(
        `SELECT provider_payment_id, disposition
         FROM public.verified_provider_payments
         WHERE provider_payment_id = ANY($1::text[])
         ORDER BY provider_payment_id ASC`,
        [['pp_acc01f_mm_amt', 'pp_acc01f_mm_cur', 'pp_acc01f_mm_ref']],
      )
      expect(vpp.rows).toEqual([
        { provider_payment_id: 'pp_acc01f_mm_amt', disposition: 'review_mismatch' },
        { provider_payment_id: 'pp_acc01f_mm_cur', disposition: 'review_mismatch' },
        { provider_payment_id: 'pp_acc01f_mm_ref', disposition: 'review_mismatch' },
      ])

      const evs = await m.query(
        `SELECT event_id, processing_status
         FROM public.provider_events
         WHERE event_id = ANY($1::text[])
         ORDER BY event_id ASC`,
        [['ev_acc01f_mm_amt', 'ev_acc01f_mm_cur', 'ev_acc01f_mm_ref']],
      )
      expect(evs.rows).toEqual([
        { event_id: 'ev_acc01f_mm_amt', processing_status: 'review_mismatch' },
        { event_id: 'ev_acc01f_mm_cur', processing_status: 'review_mismatch' },
        { event_id: 'ev_acc01f_mm_ref', processing_status: 'review_mismatch' },
      ])

      const revs = await m.query(
        `SELECT reason_code, correlation_ref, status
         FROM public.collection_review_items
         WHERE org_id = 'A' AND correlation_ref = ANY($1::text[])
         ORDER BY correlation_ref ASC`,
        [['ev_acc01f_mm_amt', 'ev_acc01f_mm_cur', 'ev_acc01f_mm_ref']],
      )
      expect(revs.rows).toEqual([
        { reason_code: 'mismatched_evidence', correlation_ref: 'ev_acc01f_mm_amt', status: 'open' },
        { reason_code: 'mismatched_evidence', correlation_ref: 'ev_acc01f_mm_cur', status: 'open' },
        { reason_code: 'mismatched_evidence', correlation_ref: 'ev_acc01f_mm_ref', status: 'open' },
      ])
    })
  })

  it('7. PAY-02 failure injection rolls back completely and retry commits once with simulated_qr receipt', async () => {
    const countsBefore = await snapshotCounts()
    paidEventPayload = {
      eventId: 'ev_acc01f_m_paid_1',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pp_acc01f_m_paid_1',
      attemptId: attemptM.id,
      orgId: 'A',
      internalRef: attemptM.internal_ref,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t1.toISOString(),
    }
    const { rawBody, signatureHeader } = buildSignedEvent(paidEventPayload)

    let caught: unknown
    try {
      await ingestMockProviderEvent({
        pool: runtimePool,
        rawBody,
        signatureHeader,
        now: t1,
        _injectFailureBeforeAllocation: true,
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toBe('Injected failure before allocation')

    // Zero new postings, allocations, receipts, provider_events, verified_provider_payments, or review items.
    expect(await snapshotCounts()).toEqual(countsBefore)

    const detailAfterRollback = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: attemptM.id,
      now: t1,
    })
    expect(detailAfterRollback.attempt.status).toBe('pending')
    expect(detailAfterRollback.attempt.obligation_balance_centavos).toBe(15000)
    expect(detailAfterRollback.attempt.posting_id).toBeNull()
    expect(detailAfterRollback.attempt.receipt_id).toBeNull()

    // Retry succeeds once.
    const committed = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody,
      signatureHeader,
      now: t2,
    })
    expect(committed.idempotent).toBe(false)
    expect(committed.processingStatus).toBe('processed')
    expect(committed.postingId).toBeTruthy()
    expect(committed.receiptId).toBeTruthy()
    expect(committed.receiptNumber).toMatch(/^ACK-A-/)
    expect(committed.reviewItemId).toBeNull()

    paidPostingId = committed.postingId as string
    paidReceiptId = committed.receiptId as string
    paidReceiptNumber = committed.receiptNumber as string

    const countsAfter = await snapshotCounts()
    expect(countsAfter.postings).toBe(countsBefore.postings + 1)
    expect(countsAfter.allocations).toBe(countsBefore.allocations + 1)
    expect(countsAfter.receipts).toBe(countsBefore.receipts + 1)
    expect(countsAfter.posting_audit_events).toBe(countsBefore.posting_audit_events + 1)
    expect(countsAfter.provider_events).toBe(countsBefore.provider_events + 1)
    expect(countsAfter.verified_provider_payments).toBe(
      countsBefore.verified_provider_payments + 1,
    )
    expect(countsAfter.collection_review_items).toBe(countsBefore.collection_review_items)

    const mDuesAfter = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: t2,
    })
    expect(mDuesAfter.summary.totalBalanceCentavos).toBe(0)
    expect(mDuesAfter.obligations[0].status).toBe('settled')
    expect(mDuesAfter.obligations[0].receiptId).toBe(paidReceiptId)

    await withMigrator(async (m) => {
      const r = await m.query(
        `SELECT method, issued_by_person_id, amount_centavos FROM public.receipts WHERE id = $1`,
        [paidReceiptId],
      )
      expect(r.rows[0]).toEqual({
        method: 'simulated_qr',
        issued_by_person_id: SYSTEM_QR_MOCK_PERSON_ID,
        amount_centavos: 15000,
      })
    })
  })

  it('8. handles exact duplicate event_id, distinct event_id with same provider_payment_id, and conflicting payload reusing event_id', async () => {
    const countsBefore = await snapshotCounts()

    // Exact duplicate event_id.
    const exactDup = buildSignedEvent(paidEventPayload)
    const exactDupRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: exactDup.rawBody,
      signatureHeader: exactDup.signatureHeader,
      now: t2,
    })
    expect(exactDupRes.idempotent).toBe(true)
    expect(exactDupRes.processingStatus).toBe('processed')
    expect(await snapshotCounts()).toEqual(countsBefore)

    // Distinct event_id referencing the same provider_payment_id.
    const dupPayPayload: MockProviderEventPayload = {
      ...paidEventPayload,
      eventId: 'ev_acc01f_m_paid_1_dup_ev',
    }
    const dupPaySigned = buildSignedEvent(dupPayPayload)
    const dupPayRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: dupPaySigned.rawBody,
      signatureHeader: dupPaySigned.signatureHeader,
      now: t2,
    })
    expect(dupPayRes.idempotent).toBe(true)
    expect(dupPayRes.processingStatus).toBe('duplicate_payment')
    expect(dupPayRes.postingId).toBe(paidPostingId)
    expect(dupPayRes.receiptId).toBe(paidReceiptId)
    expect(dupPayRes.receiptNumber).toBe(paidReceiptNumber)

    // Conflicting payload reusing the original event_id throws 409 and inserts mismatched_evidence review item.
    const conflictPayload: MockProviderEventPayload = {
      ...paidEventPayload,
      amountCentavos: 14900,
    }
    const conflictSigned = buildSignedEvent(conflictPayload)
    await expectAppError(
      ingestMockProviderEvent({
        pool: runtimePool,
        rawBody: conflictSigned.rawBody,
        signatureHeader: conflictSigned.signatureHeader,
        now: t2,
      }),
      'CONFLICT',
      409,
      'conflicting payload reusing event_id',
    )

    const countsAfter = await snapshotCounts()
    expect(countsAfter.postings).toBe(countsBefore.postings)
    expect(countsAfter.allocations).toBe(countsBefore.allocations)
    expect(countsAfter.receipts).toBe(countsBefore.receipts)
    expect(countsAfter.provider_events).toBe(countsBefore.provider_events + 1)
    expect(countsAfter.collection_review_items).toBe(countsBefore.collection_review_items + 1)

    await withMigrator(async (m) => {
      const rev = await m.query(
        `SELECT reason_code, correlation_ref, status, amount_centavos
         FROM public.collection_review_items
         WHERE org_id = 'A' AND correlation_ref = $1`,
        [paidEventPayload.eventId],
      )
      expect(rev.rows).toEqual([
        {
          reason_code: 'mismatched_evidence',
          correlation_ref: paidEventPayload.eventId,
          status: 'open',
          amount_centavos: 14900,
        },
      ])
    })
  })

  it('9. ignores stale failed and expired events arriving after paid', async () => {
    for (const outcome of ['failed', 'expired'] as const) {
      const stalePayload: MockProviderEventPayload = {
        eventId: `ev_acc01f_stale_${outcome}`,
        provider: MOCK_QR_PROVIDER,
        providerAccountRef: 'mock_acct_org_a',
        providerPaymentId: `pp_acc01f_stale_${outcome}`,
        attemptId: attemptM.id,
        orgId: 'A',
        internalRef: attemptM.internal_ref,
        outcome,
        amountCentavos: 15000,
        currency: 'PHP',
        occurredAt: t2.toISOString(),
      }
      const { rawBody, signatureHeader } = buildSignedEvent(stalePayload)
      const res = await ingestMockProviderEvent({
        pool: runtimePool,
        rawBody,
        signatureHeader,
        now: t2,
      })
      expect(res.processingStatus, `stale ${outcome}`).toBe('ignored_stale')
      expect(res.reviewItemId).toBeNull()
    }

    const detail = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      attemptId: attemptM.id,
      now: t2,
    })
    expect(detail.attempt.status).toBe('paid')
    expect(detail.attempt.receipt_id).toBe(paidReceiptId)
    expect(detail.attempt.posting_id).toBe(paidPostingId)
    expect(detail.attempt.obligation_balance_centavos).toBe(0)
  })

  it('10. records late_success_after_expiry when verified paid event arrives for a cancelled attempt', async () => {
    const created = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      obligationId: nOblIdA,
      now: t0,
    })
    const cancelled = await cancelQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      attemptId: created.attempt.id as string,
      now: t1,
    })
    expect(cancelled.attempt.status).toBe('cancelled')

    const latePayload: MockProviderEventPayload = {
      eventId: 'ev_acc01f_n_late_cancelled',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pp_acc01f_n_late_cancelled',
      attemptId: created.attempt.id as string,
      orgId: 'A',
      internalRef: created.attempt.internal_ref as string,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t2.toISOString(),
    }
    const { rawBody, signatureHeader } = buildSignedEvent(latePayload)
    const res = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody,
      signatureHeader,
      now: t2,
    })

    expect(res.processingStatus).toBe('review_late')
    expect(res.postingId).toBeNull()
    expect(res.receiptId).toBeNull()
    expect(res.reviewItemId).toBeTruthy()
    lateOnCancelledReviewId = res.reviewItemId as string

    const nDues = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      now: t2,
    })
    expect(nDues.summary.totalBalanceCentavos).toBe(15000)

    const detail = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      attemptId: created.attempt.id as string,
      now: t2,
    })
    expect(detail.attempt.status).toBe('cancelled')

    await withMigrator(async (m) => {
      const rev = await m.query(
        `SELECT reason_code, status FROM public.collection_review_items WHERE id = $1`,
        [lateOnCancelledReviewId],
      )
      expect(rev.rows[0]).toEqual({
        reason_code: 'late_success_after_expiry',
        status: 'open',
      })
    })
  })

  it('11. moves pending attempt to expired and records late_success_after_expiry when paid occurredAt >= expires_at', async () => {
    const created = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'ACT_REV',
      orgId: 'A',
      obligationId: actRevOblIdA,
      now: t0,
      ttlMs: 60 * 1000, // expires at t1
    })
    const expiresAtIso = new Date(created.attempt.expires_at as string | Date).toISOString()
    expect(expiresAtIso).toBe(t1.toISOString())

    const latePayload: MockProviderEventPayload = {
      eventId: 'ev_acc01f_actrev_late_expired',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pp_acc01f_actrev_late_expired',
      attemptId: created.attempt.id as string,
      orgId: 'A',
      internalRef: created.attempt.internal_ref as string,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: expiresAtIso, // exact boundary: occurredAt === expires_at
    }
    const { rawBody, signatureHeader } = buildSignedEvent(latePayload)
    const res = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody,
      signatureHeader,
      now: t1,
    })

    expect(res.processingStatus).toBe('review_late')
    expect(res.postingId).toBeNull()
    expect(res.receiptId).toBeNull()
    expect(res.reviewItemId).toBeTruthy()
    lateOnExpiredReviewId = res.reviewItemId as string

    const detail = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'ACT_REV',
      orgId: 'A',
      attemptId: created.attempt.id as string,
      now: t1,
    })
    expect(detail.attempt.status).toBe('expired')
    expect(detail.attempt.obligation_balance_centavos).toBe(15000)

    await withMigrator(async (m) => {
      const rev = await m.query(
        `SELECT reason_code, status FROM public.collection_review_items WHERE id = $1`,
        [lateOnExpiredReviewId],
      )
      expect(rev.rows[0]).toEqual({
        reason_code: 'late_success_after_expiry',
        status: 'open',
      })
    })
  })

  it('12. transitions fresh pending attempt to failed on failed event, then sends subsequent paid event to review_late', async () => {
    const created = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'A_ADMIN',
      orgId: 'A',
      obligationId: adminOblIdA,
      now: t0,
    })

    const failedPayload: MockProviderEventPayload = {
      eventId: 'ev_acc01f_admin_failed',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pp_acc01f_admin_failed',
      attemptId: created.attempt.id as string,
      orgId: 'A',
      internalRef: created.attempt.internal_ref as string,
      outcome: 'failed',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t1.toISOString(),
    }
    const failedSigned = buildSignedEvent(failedPayload)
    const failedRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: failedSigned.rawBody,
      signatureHeader: failedSigned.signatureHeader,
      now: t1,
    })
    expect(failedRes.processingStatus).toBe('failed_status')

    const afterFail = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'A_ADMIN',
      orgId: 'A',
      attemptId: created.attempt.id as string,
      now: t1,
    })
    expect(afterFail.attempt.status).toBe('failed')
    expect(afterFail.attempt.obligation_balance_centavos).toBe(15000)

    const paidAfterFailPayload: MockProviderEventPayload = {
      eventId: 'ev_acc01f_admin_paid_after_fail',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_a',
      providerPaymentId: 'pp_acc01f_admin_paid_after_fail',
      attemptId: created.attempt.id as string,
      orgId: 'A',
      internalRef: created.attempt.internal_ref as string,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t2.toISOString(),
    }
    const paidAfterFailSigned = buildSignedEvent(paidAfterFailPayload)
    const paidRes = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody: paidAfterFailSigned.rawBody,
      signatureHeader: paidAfterFailSigned.signatureHeader,
      now: t2,
    })
    expect(paidRes.processingStatus).toBe('review_late')
    expect(paidRes.postingId).toBeNull()
    expect(paidRes.receiptId).toBeNull()
    expect(paidRes.reviewItemId).toBeTruthy()

    const afterPaid = await getQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'A_ADMIN',
      orgId: 'A',
      attemptId: created.attempt.id as string,
      now: t2,
    })
    expect(afterPaid.attempt.status).toBe('failed')
    expect(afterPaid.attempt.obligation_balance_centavos).toBe(15000)
  })

  it('13. reversed Org B cash-first then valid QR event records review_duplicate, keeps 1 allocation, and hides Org B review from Org A treasurer M', async () => {
    // M opens a QR attempt in Org B while the Org B obligation is still open.
    const createdB = await createQrCheckoutAttempt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      obligationId: mOblIdB,
      now: t0,
    })

    // Collector D settles M's Org B obligation with cash first.
    await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'D',
      orgId: 'B',
      obligationId: mOblIdB,
      drawerId: 'drawer_b_d',
      operationKey: 'acc-01f-orgb-cash-first',
      amount: '150.00',
      currency: 'PHP',
      now: t1,
    })

    // Valid Org B QR paid event arrives after cash cleared the obligation.
    const qrPayloadB: MockProviderEventPayload = {
      eventId: 'ev_acc01f_orgb_dup_after_cash',
      provider: MOCK_QR_PROVIDER,
      providerAccountRef: 'mock_acct_org_b',
      providerPaymentId: 'pp_acc01f_orgb_dup_after_cash',
      attemptId: createdB.attempt.id as string,
      orgId: 'B',
      internalRef: createdB.attempt.internal_ref as string,
      outcome: 'paid',
      amountCentavos: 15000,
      currency: 'PHP',
      occurredAt: t2.toISOString(),
    }
    const { rawBody, signatureHeader } = buildSignedEvent(qrPayloadB)
    const res = await ingestMockProviderEvent({
      pool: runtimePool,
      rawBody,
      signatureHeader,
      now: t2,
    })

    expect(res.processingStatus).toBe('review_duplicate')
    expect(res.postingId).toBeNull()
    expect(res.receiptId).toBeNull()
    expect(res.reviewItemId).toBeTruthy()
    orgBReviewId = res.reviewItemId as string

    const mDuesB = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      now: t2,
    })
    expect(mDuesB.summary.totalBalanceCentavos).toBe(0)

    await withMigrator(async (m) => {
      const allocs = await m.query(
        `SELECT count(*)::int AS cnt FROM public.allocations WHERE org_id = 'B' AND obligation_id = $1`,
        [mOblIdB],
      )
      expect(allocs.rows[0].cnt).toBe(1)

      const rev = await m.query(
        `SELECT org_id, reason_code, status FROM public.collection_review_items WHERE id = $1`,
        [orgBReviewId],
      )
      expect(rev.rows[0]).toEqual({
        org_id: 'B',
        reason_code: 'duplicate_payment_after_settled',
        status: 'open',
      })
    })

    // Org B treasurer sees it; Org A treasurer M is denied Org B triage and does not see it in Org A.
    const bReviews = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'B_TREAS',
      orgId: 'B',
      now: beforeCutoffMs,
    })
    expect(bReviews.items.map((r) => r.id)).toContain(orgBReviewId)

    await expectUniformActionDeny(
      listOrganizationReviewItems({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoffMs,
      }),
      'M denied review:triage on Org B',
    )

    const aReviews = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoffMs,
    })
    expect(aReviews.items.map((r) => r.id)).not.toContain(orgBReviewId)
  })

  it('14. enforces review:triage RBAC, blank-note 400, double-resolve 409, and cutoff handover M -> N', async () => {
    for (const deniedPerson of ['N', 'C', 'F', 'A_ADMIN', 'ACT_REV', 'D', 'B_TREAS', 'PLATFORM', 'UNRELATED']) {
      await expectUniformActionDeny(
        listOrganizationReviewItems({
          pool: runtimePool,
          personId: deniedPerson,
          orgId: 'A',
          now: beforeCutoffMs,
        }),
        `list reviews denied for ${deniedPerson}`,
      )
      await expectUniformActionDeny(
        resolveOrganizationReviewItem({
          pool: runtimePool,
          personId: deniedPerson,
          orgId: 'A',
          reviewItemId: lateOnCancelledReviewId,
          resolutionNote: 'Unauthorized attempt',
          now: beforeCutoffMs,
        }),
        `resolve review denied for ${deniedPerson}`,
      )
    }

    // Blank note rejected with 400.
    await expectAppError(
      resolveOrganizationReviewItem({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        reviewItemId: lateOnCancelledReviewId,
        resolutionNote: '   ',
        now: beforeCutoffMs,
      }),
      'INVALID_INPUT',
      400,
      'blank resolution note',
    )

    // Active treasurer M resolves open review with note.
    const resolvedByM = await resolveOrganizationReviewItem({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      reviewItemId: lateOnCancelledReviewId,
      resolutionNote: 'Verified synthetic late event; manual follow-up scheduled in Phase 02',
      now: beforeCutoffMs,
    })
    expect(resolvedByM.item.status).toBe('resolved')
    expect(resolvedByM.item.resolved_by_person_id).toBe('M')
    expect(resolvedByM.item.resolution_note).toBe(
      'Verified synthetic late event; manual follow-up scheduled in Phase 02',
    )
    expect(resolvedByM.item.resolved_at).not.toBeNull()

    // Cannot resolve twice (409).
    await expectAppError(
      resolveOrganizationReviewItem({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        reviewItemId: lateOnCancelledReviewId,
        resolutionNote: 'Second resolution attempt',
        now: beforeCutoffMs,
      }),
      'CONFLICT',
      409,
      'double resolve review item',
    )

    // At exact Manila cutoff: M loses review:triage (403); successor N retains/gains it.
    await expectUniformActionDeny(
      listOrganizationReviewItems({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: atCutoff,
      }),
      'M loses list reviews at cutoff',
    )
    await expectUniformActionDeny(
      resolveOrganizationReviewItem({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        reviewItemId: lateOnExpiredReviewId,
        resolutionNote: 'Post-cutoff attempt by outgoing treasurer',
        now: atCutoff,
      }),
      'M loses resolve review at cutoff',
    )

    const nReviewsAtCutoff = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      now: atCutoff,
    })
    expect(nReviewsAtCutoff.items.map((r) => r.id)).toContain(lateOnExpiredReviewId)

    const resolvedByN = await resolveOrganizationReviewItem({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      reviewItemId: lateOnExpiredReviewId,
      resolutionNote: 'Triaged by successor treasurer N at term start',
      now: atCutoff,
    })
    expect(resolvedByN.item.status).toBe('resolved')
    expect(resolvedByN.item.resolved_by_person_id).toBe('N')
  })

  it('15. enforces direct SQL hardening for catalina_runtime (monotonic attempts, no deletes, no reopen, no forged operator, no cross-org reads)', async () => {
    // Paid attempt cannot be downgraded under provider context (P0001).
    await expectPgErrorCode(
      () =>
        withProviderEventTx(
          runtimePool,
          'A',
          'mock_acct_org_a',
          (tx) =>
            tx.query(
              `UPDATE public.payment_attempts
               SET status = 'failed', posting_id = NULL, receipt_id = NULL
               WHERE id = $1`,
              [attemptM.id],
            ),
          t2,
        ),
      'P0001',
      'provider context downgrade paid attempt',
    )

    // Member context cannot update a paid attempt (RLS filters out non-pending rows -> 0 rows updated).
    const memberUpdatePaid = await withPersonOrgTx(
      runtimePool,
      'M',
      'A',
      (tx) =>
        tx.query(`UPDATE public.payment_attempts SET status = 'cancelled' WHERE id = $1`, [
          attemptM.id,
        ]),
      beforeCutoffMs,
    )
    expect(memberUpdatePaid.rowCount).toBe(0)

    // catalina_runtime cannot DELETE from payment_attempts, provider_events, verified_provider_payments, or collection_review_items (42501).
    for (const table of [
      'payment_attempts',
      'provider_events',
      'verified_provider_payments',
      'collection_review_items',
    ]) {
      await expectPgErrorCode(
        () =>
          withProviderEventTx(
            runtimePool,
            'A',
            'mock_acct_org_a',
            (tx) => tx.query(`DELETE FROM public.${table} WHERE org_id = 'A'`),
            t2,
          ),
        '42501',
        `catalina_runtime DELETE ${table}`,
      )
    }

    // Cannot reopen a resolved review item (RLS 0 rows for catalina_runtime; P0001 trigger for migrator).
    const runtimeReopen = await withPersonOrgTx(
      runtimePool,
      'M',
      'A',
      (tx) =>
        tx.query(
          `UPDATE public.collection_review_items
           SET status = 'open', resolved_by_person_id = NULL, resolved_at = NULL, resolution_note = NULL
           WHERE id = $1`,
          [lateOnCancelledReviewId],
        ),
      beforeCutoffMs,
    )
    expect(runtimeReopen.rowCount).toBe(0)

    await withMigrator(async (m) => {
      await expectPgErrorCode(
        () =>
          m.query(
            `UPDATE public.collection_review_items
             SET status = 'open', resolved_by_person_id = NULL, resolved_at = NULL, resolution_note = NULL
             WHERE id = $1`,
            [lateOnCancelledReviewId],
          ),
        'P0001',
        'trigger blocks reopening resolved review item',
      )
    })

    // Cannot forge operator_person_id in postings under provider context (RLS 42501).
    await expectPgErrorCode(
      () =>
        withProviderEventTx(
          runtimePool,
          'A',
          'mock_acct_org_a',
          (tx) =>
            tx.query(
              `INSERT INTO public.postings
                 (id, org_id, operation_key, method, drawer_id, provider_account_ref,
                  currency, amount_centavos, operator_person_id, business_at, recorded_at,
                  correlation_ref, reconciliation_status)
               VALUES ('post_forged_01f', 'A', 'op-forged-01f', 'simulated_qr', NULL, 'mock_acct_org_a',
                       'PHP', 15000, 'C', $1, $1, 'forged', 'pending_phase_02')`,
              [t2.toISOString()],
            ),
          t2,
        ),
      '42501',
      'provider context forged operator_person_id',
    )

    // Cannot cross-read Org A provider rows under Org B provider context.
    await withProviderEventTx(
      runtimePool,
      'B',
      'mock_acct_org_b',
      async (tx) => {
        for (const table of [
          'payment_attempts',
          'provider_events',
          'verified_provider_payments',
          'collection_review_items',
          'postings',
        ]) {
          const res = await tx.query(`SELECT count(*)::int AS cnt FROM public.${table} WHERE org_id = 'A'`)
          expect(res.rows[0].cnt, `Org B provider cross-read ${table}`).toBe(0)
        }
      },
      t2,
    )
  })

  it('16. allows member M to retrieve simulated QR receipt while denying Org B collector D and unrelated member with 403', async () => {
    const res = await getScopedReceipt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      receiptId: paidReceiptId,
      now: beforeCutoffMs,
    })

    expect(res.receipt.id).toBe(paidReceiptId)
    expect(res.receipt.receipt_number).toBe(paidReceiptNumber)
    expect(res.receipt.method).toBe('simulated_qr')
    expect(res.receipt.issued_by_person_id).toBe(SYSTEM_QR_MOCK_PERSON_ID)
    expect(res.receipt.operator_display_name).toBe('Simulated QR Provider (Local Mock)')
    expect(res.receipt.reconciliation_status).toBe('pending_phase_02')
    expect(Number(res.receipt.amount_centavos)).toBe(15000)

    for (const denied of [
      { personId: 'D', orgId: 'A', label: 'D with Org A selector' },
      { personId: 'D', orgId: 'B', label: 'D with Org B selector' },
      { personId: 'UNRELATED', orgId: 'A', label: 'UNRELATED with Org A selector' },
      { personId: 'B_TREAS', orgId: 'A', label: 'B_TREAS with Org A selector' },
    ]) {
      await expectUniformReceiptDeny(
        getScopedReceipt({
          pool: runtimePool,
          personId: denied.personId,
          orgId: denied.orgId,
          receiptId: paidReceiptId,
          now: beforeCutoffMs,
        }),
        `getScopedReceipt denied for ${denied.label}`,
      )
    }
  })

  it('17. keeps SYSTEM_QR_MOCK non-login and non-platform-reviewer', async () => {
    await withMigrator(async (m) => {
      const res = await m.query(
        `SELECT id, auth_user_id, display_name, is_platform_reviewer
         FROM public.people
         WHERE id = $1`,
        [SYSTEM_QR_MOCK_PERSON_ID],
      )
      expect(res.rowCount).toBe(1)
      expect(res.rows[0]).toEqual({
        id: 'SYSTEM_QR_MOCK',
        auth_user_id: null,
        display_name: 'Simulated QR Provider (Local Mock)',
        is_platform_reviewer: false,
      })
    })
  })
})
