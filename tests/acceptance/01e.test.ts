import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../../scripts/db-ops'
import { MANILA_CUTOFF_UTC } from '../../src/lib/clock'
import {
  getScopedReceipt,
  listCollectorCashConsole,
  listOrganizationReviewItems,
  listOwnReceipts,
  postCashCollection,
} from '../../src/lib/collections'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../../src/lib/db'
import { assertNonEmptyEnv } from '../../src/lib/db-guard'
import { commitFeeIssuance, getMemberOwnBalances } from '../../src/lib/fees'
import { formatPhpCentavos } from '../../src/lib/money'
import { AppError } from '../../src/lib/organizations'
import { seed01E } from '../../src/lib/seed-01e'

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

const ACK_LABEL = 'Synthetic Payment Acknowledgment (Non-Official Receipt)'

const TABLES_0005 = [
  'cash_drawers',
  'postings',
  'allocations',
  'receipts',
  'posting_audit_events',
  'collection_review_items',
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

interface CollectionCounts {
  postings: number
  allocations: number
  receipts: number
  posting_audit_events: number
  collection_review_items: number
}

async function snapshotCollectionCounts(): Promise<CollectionCounts> {
  return withMigrator(async (m) => {
    const res = await m.query(`
      SELECT
        (SELECT count(*)::int FROM public.postings) AS postings,
        (SELECT count(*)::int FROM public.allocations) AS allocations,
        (SELECT count(*)::int FROM public.receipts) AS receipts,
        (SELECT count(*)::int FROM public.posting_audit_events) AS posting_audit_events,
        (SELECT count(*)::int FROM public.collection_review_items) AS collection_review_items
    `)
    return res.rows[0] as CollectionCounts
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

describe('01E Independent Acceptance Suite', () => {
  let runtimePool: Pool

  const beforeCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() - 1) // 2027-06-30T15:59:59.999Z
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime()) // 2027-06-30T16:00:00.000Z

  async function resetAndSeed(): Promise<void> {
    if (runtimePool) {
      await runtimePool.end()
    }
    await resetDatabase(TEST_DB)
    await seed01E({ database: TEST_DB, includeSuccessorN: true })
    runtimePool = createRuntimePool(TEST_DB)
    runtimePool.on('error', () => {
      // Prevent unhandled emitter crash when the disposable database is reset.
    })
  }

  async function issueOrgAObligations(): Promise<void> {
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'acc-01e-seed-fees-a',
      now: beforeCutoffMs,
    })
  }

  async function issueOrgBObligations(): Promise<void> {
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: 'acc-01e-seed-fees-b',
      now: beforeCutoffMs,
    })
  }

  beforeAll(async () => {
    await resetAndSeed()
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  describe('1. Safe runtime preflight posture and FORCE RLS on 0005 tables', () => {
    it('runs under catalina_runtime (non-owner, no bypass) with FORCE RLS on all 0005 tables', async () => {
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
          [TABLES_0005],
        )
        expect(res.rows.map((r) => r.relname as string)).toEqual([...TABLES_0005].sort())
        for (const row of res.rows) {
          expect(row.relrowsecurity, `${row.relname} relrowsecurity`).toBe(true)
          expect(row.relforcerowsecurity, `${row.relname} relforcerowsecurity`).toBe(true)
        }
      })
    })
  })

  describe('2. PAY-01 full happy path, lost-response recovery, and conflicting retry review', () => {
    it('records exact PHP 150.00 cash once, recovers idempotently, and routes conflicting retry to treasurer review', async () => {
      await issueOrgAObligations()
      const mOblId = await findObligationId('A', 'mem_a_m')

      // Collector cash console exposes assigned uncounted drawer and flags own dues as selfOwned.
      const cashConsole = await listCollectorCashConsole({
        pool: runtimePool,
        personId: 'C',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(cashConsole.drawers).toHaveLength(1)
      expect(cashConsole.drawers[0].id).toBe('drawer_a_c')
      expect(cashConsole.drawers[0].count_status).toBe('uncounted')
      expect(cashConsole.drawers[0].reconciliation_status).toBe('pending_phase_02')
      expect(cashConsole.drawers[0].status).toBe('open')
      expect(cashConsole.obligations.find((o) => o.memberPersonId === 'C')?.selfOwned).toBe(true)
      expect(cashConsole.obligations.find((o) => o.id === mOblId)?.selfOwned).toBe(false)

      const opKey = 'acc-01e-pay01-m-a'
      const first = await postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mOblId,
        drawerId: 'drawer_a_c',
        operationKey: opKey,
        amount: '150.00',
        amountCentavos: 15000,
        currency: 'PHP',
        correlationRef: 'corr-01e-pay01-m',
        now: beforeCutoffMs,
      })

      expect(first.idempotent).toBe(false)
      expect(first.obligationBalanceCentavos).toBe(0)
      expect(first.formattedBalance).toBe(formatPhpCentavos(0))
      expect(first.posting.method).toBe('cash')
      expect(Number(first.posting.amount_centavos)).toBe(15000)
      expect(first.posting.currency).toBe('PHP')
      expect(first.posting.drawer_id).toBe('drawer_a_c')
      expect(first.posting.operator_person_id).toBe('C')
      expect(first.posting.reconciliation_status).toBe('pending_phase_02')
      expect(first.posting.correlation_ref).toBe('corr-01e-pay01-m')
      expect(Number(first.allocation.amount_centavos)).toBe(15000)
      expect(first.receipt.acknowledgment_label).toBe(ACK_LABEL)
      expect(first.receipt.receipt_number).toMatch(/^ACK-A-/)
      expect(Number(first.receipt.amount_centavos)).toBe(15000)
      expect(first.drawer.count_status).toBe('uncounted')
      expect(first.drawer.reconciliation_status).toBe('pending_phase_02')

      expect(await snapshotCollectionCounts()).toEqual({
        postings: 1,
        allocations: 1,
        receipts: 1,
        posting_audit_events: 1,
        collection_review_items: 0,
      })

      await withMigrator(async (m) => {
        const auditRes = await m.query(
          `SELECT event_type, actor_person_id, posting_id, correlation_ref
           FROM public.posting_audit_events
           WHERE org_id = 'A'`,
        )
        expect(auditRes.rows).toEqual([
          {
            event_type: 'cash_posted',
            actor_person_id: 'C',
            posting_id: first.posting.id,
            correlation_ref: 'corr-01e-pay01-m',
          },
        ])

        const drawerRes = await m.query(
          `SELECT count_status, reconciliation_status, status FROM public.cash_drawers WHERE id = 'drawer_a_c'`,
        )
        expect(drawerRes.rows[0]).toEqual({
          count_status: 'uncounted',
          reconciliation_status: 'pending_phase_02',
          status: 'open',
        })
      })

      // Member sees PHP 0.00 balance and retrieves the acknowledgment read-only.
      const mDuesAfter = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(mDuesAfter.summary.totalOriginalCentavos).toBe(15000)
      expect(mDuesAfter.summary.totalAllocatedCentavos).toBe(15000)
      expect(mDuesAfter.summary.totalBalanceCentavos).toBe(0)
      expect(mDuesAfter.summary.totalPendingReviewCount).toBe(0)
      expect(mDuesAfter.obligations[0].status).toBe('settled')
      expect(mDuesAfter.obligations[0].receiptId).toBe(first.receipt.id)
      expect(mDuesAfter.obligations[0].receiptNumber).toBe(first.receipt.receipt_number)

      const ownReceipts = await listOwnReceipts({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(ownReceipts.receipts).toHaveLength(1)
      expect(ownReceipts.receipts[0].receipt_number).toBe(first.receipt.receipt_number)

      const reopened1 = await getScopedReceipt({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        receiptId: first.receipt.id as string,
        now: beforeCutoffMs,
      })
      const reopened2 = await getScopedReceipt({
        pool: runtimePool,
        personId: 'C',
        orgId: 'A',
        receiptId: first.receipt.id as string,
        now: beforeCutoffMs,
      })
      expect(reopened1.receipt.receipt_number).toBe(first.receipt.receipt_number)
      expect(reopened2.receipt.receipt_number).toBe(first.receipt.receipt_number)
      expect(reopened1.receipt.acknowledgment_label).toBe(ACK_LABEL)

      // Lost-response identical retry returns idempotent: true and identical identifiers.
      const retry = await postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mOblId,
        drawerId: 'drawer_a_c',
        operationKey: opKey,
        amount: '150.00',
        amountCentavos: 15000,
        currency: 'PHP',
        correlationRef: 'corr-01e-pay01-m-retry',
        now: beforeCutoffMs,
      })
      expect(retry.idempotent).toBe(true)
      expect(retry.posting.id).toBe(first.posting.id)
      expect(retry.allocation.id).toBe(first.allocation.id)
      expect(retry.receipt.id).toBe(first.receipt.id)
      expect(retry.receipt.receipt_number).toBe(first.receipt.receipt_number)
      expect(retry.obligationBalanceCentavos).toBe(0)

      expect(await snapshotCollectionCounts()).toEqual({
        postings: 1,
        allocations: 1,
        receipts: 1,
        posting_audit_events: 1,
        collection_review_items: 0,
      })

      // Conflicting retry with reused operationKey returns 409 CONFLICT and logs review item.
      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: mOblId,
          drawerId: 'drawer_a_c',
          operationKey: opKey,
          amount: '149.99',
          amountCentavos: 14999,
          currency: 'PHP',
          correlationRef: 'corr-01e-conflict',
          now: beforeCutoffMs,
        }),
        'CONFLICT',
        409,
        'conflicting retry on reused operationKey',
      )

      expect(await snapshotCollectionCounts()).toEqual({
        postings: 1,
        allocations: 1,
        receipts: 1,
        posting_audit_events: 1,
        collection_review_items: 1,
      })

      // Visible to active treasurer M; denied to collector C and all non-treasurer actors.
      const reviews = await listOrganizationReviewItems({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(reviews.items).toHaveLength(1)
      expect(reviews.items[0].reason_code).toBe('conflicting_retry')
      expect(reviews.items[0].source_channel).toBe('cash')
      expect(reviews.items[0].obligation_id).toBe(mOblId)
      expect(reviews.items[0].operation_key).toBe(opKey)
      expect(Number(reviews.items[0].amount_centavos)).toBe(14999)
      expect(reviews.items[0].currency).toBe('PHP')
      expect(reviews.items[0].status).toBe('open')

      for (const deniedPerson of [
        'C',
        'F',
        'A_ADMIN',
        'ACT_REV',
        'EXP_COL',
        'INACTIVE_A',
        'D',
        'B_TREAS',
        'PLATFORM',
        'UNRELATED',
      ]) {
        await expectUniformActionDeny(
          listOrganizationReviewItems({
            pool: runtimePool,
            personId: deniedPerson,
            orgId: 'A',
            now: beforeCutoffMs,
          }),
          `review:triage denied for ${deniedPerson}`,
        )
      }

      // Member pendingReviewCount increments to 1 while balance and receipt remain untouched.
      const mDuesWithReview = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(mDuesWithReview.summary.totalBalanceCentavos).toBe(0)
      expect(mDuesWithReview.summary.totalPendingReviewCount).toBe(1)
      expect(mDuesWithReview.obligations[0].pendingReviewCount).toBe(1)
      expect(mDuesWithReview.obligations[0].receiptNumber).toBe(first.receipt.receipt_number)

      // Original posting, allocation, and receipt remain strictly untouched.
      await withMigrator(async (m) => {
        const p = await m.query(`SELECT id, amount_centavos FROM public.postings`)
        const r = await m.query(`SELECT id, receipt_number, amount_centavos FROM public.receipts`)
        expect(p.rows).toEqual([{ id: first.posting.id, amount_centavos: 15000 }])
        expect(r.rows).toEqual([
          {
            id: first.receipt.id,
            receipt_number: first.receipt.receipt_number,
            amount_centavos: 15000,
          },
        ])
      })
    })
  })

  describe('3. Failure injection before allocation rolls back atomically', () => {
    beforeAll(async () => {
      await resetAndSeed()
      await issueOrgAObligations()
    })

    it('leaves zero financial records and PHP 150.00 due on injected failure, then succeeds once on retry', async () => {
      const mOblId = await findObligationId('A', 'mem_a_m')
      const opKey = 'acc-01e-fail-before-alloc'

      let caught: unknown
      try {
        await postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: mOblId,
          drawerId: 'drawer_a_c',
          operationKey: opKey,
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
          _injectFailureBeforeAllocation: true,
        })
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toBe('Injected failure before allocation')

      expect(await snapshotCollectionCounts()).toEqual({
        postings: 0,
        allocations: 0,
        receipts: 0,
        posting_audit_events: 0,
        collection_review_items: 0,
      })

      const duesAfterRollback = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(duesAfterRollback.summary.totalBalanceCentavos).toBe(15000)
      expect(duesAfterRollback.summary.totalAllocatedCentavos).toBe(0)
      expect(duesAfterRollback.obligations[0].status).toBe('open')
      expect(duesAfterRollback.obligations[0].receiptId).toBeNull()

      const recovered = await postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mOblId,
        drawerId: 'drawer_a_c',
        operationKey: opKey,
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoffMs,
      })
      expect(recovered.idempotent).toBe(false)
      expect(recovered.obligationBalanceCentavos).toBe(0)
      expect(recovered.receipt.receipt_number).toMatch(/^ACK-A-/)

      expect(await snapshotCollectionCounts()).toEqual({
        postings: 1,
        allocations: 1,
        receipts: 1,
        posting_audit_events: 1,
        collection_review_items: 0,
      })
    })
  })

  describe('4. Competing dual-connection race with distinct operation keys', () => {
    beforeAll(async () => {
      await resetAndSeed()
      await issueOrgAObligations()
    })

    it('lets strictly one competing key win and returns 409 CONFLICT to the other with 1 posting/allocation/receipt', async () => {
      const mOblId = await findObligationId('A', 'mem_a_m')

      const results = await Promise.allSettled([
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: mOblId,
          drawerId: 'drawer_a_c',
          operationKey: 'acc-01e-race-key-1',
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: mOblId,
          drawerId: 'drawer_a_c',
          operationKey: 'acc-01e-race-key-2',
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
      ])

      const fulfilled = results.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof postCashCollection>>> =>
          r.status === 'fulfilled',
      )
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')

      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      expect(fulfilled[0].value.idempotent).toBe(false)
      expect(fulfilled[0].value.obligationBalanceCentavos).toBe(0)
      expect(fulfilled[0].value.receipt.receipt_number).toMatch(/^ACK-A-/)

      expect(rejected[0].reason).toBeInstanceOf(AppError)
      const err = rejected[0].reason as AppError
      expect(err.code).toBe('CONFLICT')
      expect(err.status).toBe(409)

      expect(await snapshotCollectionCounts()).toEqual({
        postings: 1,
        allocations: 1,
        receipts: 1,
        posting_audit_events: 1,
        collection_review_items: 0,
      })
    })
  })

  describe('5. Self-collection ban, drawer validation, invalid payments, and post-settlement rejection', () => {
    it('blocks self-collection for C and D (service 403 and SQL trigger P0001), foreign/closed drawers, invalid amounts, and post-settlement cash', async () => {
      await issueOrgBObligations()

      const cOblId = await findObligationId('A', 'mem_a_c')
      const dOblId = await findObligationId('B', 'mem_b_d')
      const mOblIdA = await findObligationId('A', 'mem_a_m') // already settled in Group 4
      const nOblIdA = await findObligationId('A', 'mem_a_n') // still open

      const countsBefore = await snapshotCollectionCounts()

      // Self-collection ban at service boundary (403 FORBIDDEN).
      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: cOblId,
          drawerId: 'drawer_a_c',
          operationKey: 'acc-01e-self-c',
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        'FORBIDDEN',
        403,
        'self-collection C in A',
      )

      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'D',
          orgId: 'B',
          obligationId: dOblId,
          drawerId: 'drawer_b_d',
          operationKey: 'acc-01e-self-d',
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        'FORBIDDEN',
        403,
        'self-collection D in B',
      )

      // Self-collection ban at direct SQL trigger (P0001) inside rolled-back transactions.
      await withMigrator(async (m) => {
        for (const tc of [
          { label: 'SQL self-collect C in A', orgId: 'A', drawerId: 'drawer_a_c', actor: 'C', oblId: cOblId },
          { label: 'SQL self-collect D in B', orgId: 'B', drawerId: 'drawer_b_d', actor: 'D', oblId: dOblId },
        ]) {
          await m.query('BEGIN')
          try {
            const pId = `post_sql_self_${tc.orgId}`
            await m.query(
              `INSERT INTO public.postings
                 (id, org_id, operation_key, method, drawer_id, provider_account_ref,
                  currency, amount_centavos, operator_person_id, business_at, recorded_at)
               VALUES ($1, $2, $3, 'cash', $4, NULL, 'PHP', 15000, $5, $6, $6)`,
              [pId, tc.orgId, `sql-self-${tc.orgId}`, tc.drawerId, tc.actor, beforeCutoffMs.toISOString()],
            )
            await expectPgErrorCode(
              () =>
                m.query(
                  `INSERT INTO public.allocations
                     (id, org_id, posting_id, obligation_id, currency, amount_centavos)
                   VALUES ($1, $2, $3, $4, 'PHP', 15000)`,
                  [`alloc_sql_self_${tc.orgId}`, tc.orgId, pId, tc.oblId],
                ),
              'P0001',
              tc.label,
            )
          } finally {
            await m.query('ROLLBACK')
          }
        }
      })

      // Foreign drawer denial (C using B's drawer_b_d).
      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: nOblIdA,
          drawerId: 'drawer_b_d',
          operationKey: 'acc-01e-foreign-drawer',
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        'FORBIDDEN',
        403,
        'C using foreign drawer_b_d',
      )

      // Closed drawer denial (C using a closed drawer in A).
      await withMigrator(async (m) => {
        await m.query(
          `INSERT INTO public.cash_drawers
             (id, org_id, label, assigned_collector_person_id, count_status, reconciliation_status, status)
           VALUES ('drawer_a_c_closed', 'A', 'Synthetic Closed Drawer A', 'C', 'uncounted', 'pending_phase_02', 'closed')
           ON CONFLICT (id) DO NOTHING`,
        )
      })
      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: nOblIdA,
          drawerId: 'drawer_a_c_closed',
          operationKey: 'acc-01e-closed-drawer',
          amount: '150.00',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        'FORBIDDEN',
        403,
        'C using closed drawer',
      )

      // Partial, overpayment, blank, zero, and USD rejections (400 INVALID_INPUT).
      const invalidPayments: Array<{
        label: string
        amount?: unknown
        amountCentavos?: unknown
        currency?: unknown
      }> = [
        { label: 'partial 149.99', amount: '149.99', amountCentavos: 14999, currency: 'PHP' },
        { label: 'overpayment 150.01', amount: '150.01', amountCentavos: 15001, currency: 'PHP' },
        { label: 'blank amount', amount: '', currency: 'PHP' },
        { label: 'zero decimal', amount: '0.00', currency: 'PHP' },
        { label: 'zero centavos', amountCentavos: 0, currency: 'PHP' },
        { label: 'USD currency', amount: '150.00', amountCentavos: 15000, currency: 'USD' },
      ]
      for (const tc of invalidPayments) {
        await expectAppError(
          postCashCollection({
            pool: runtimePool,
            actorPersonId: 'C',
            orgId: 'A',
            obligationId: nOblIdA,
            drawerId: 'drawer_a_c',
            operationKey: `acc-01e-invalid-${tc.label.replace(/\s+/g, '-')}`,
            amount: tc.amount,
            amountCentavos: tc.amountCentavos,
            currency: tc.currency,
            now: beforeCutoffMs,
          }),
          'INVALID_INPUT',
          400,
          `invalid cash payment: ${tc.label}`,
        )
      }

      // Post-settlement cash rejection returns 409 with zero extra posting/receipt/review item.
      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: mOblIdA,
          drawerId: 'drawer_a_c',
          operationKey: 'acc-01e-post-settlement-new-key',
          amount: '150.00',
          amountCentavos: 15000,
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        'CONFLICT',
        409,
        'post-settlement cash with new operationKey',
      )

      expect(await snapshotCollectionCounts()).toEqual(countsBefore)
    })
  })

  describe('6. Bidirectional receipt isolation and unauthorized operationKey retry', () => {
    let rcptAMId: string
    let rcptANId: string
    let rcptBActRevId: string
    let nOblIdA: string
    const opKeyAN = 'acc-01e-iso-a-n'
    const opKeyBActRev = 'acc-01e-iso-b-actrev'

    beforeAll(async () => {
      await resetAndSeed()
      await issueOrgAObligations()
      await issueOrgBObligations()

      const mOblIdA = await findObligationId('A', 'mem_a_m')
      nOblIdA = await findObligationId('A', 'mem_a_n')
      const bActRevOblId = await findObligationId('B', 'mem_b_act_rev')

      const resAM = await postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mOblIdA,
        drawerId: 'drawer_a_c',
        operationKey: 'acc-01e-iso-a-m',
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoffMs,
      })
      rcptAMId = resAM.receipt.id as string

      const resAN = await postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: nOblIdA,
        drawerId: 'drawer_a_c',
        operationKey: opKeyAN,
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoffMs,
      })
      rcptANId = resAN.receipt.id as string

      const resB = await postCashCollection({
        pool: runtimePool,
        actorPersonId: 'D',
        orgId: 'B',
        obligationId: bActRevOblId,
        drawerId: 'drawer_b_d',
        operationKey: opKeyBActRev,
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoffMs,
      })
      rcptBActRevId = resB.receipt.id as string

      // Create one open conflicting_retry review item on N's Org A obligation for Groups 7 & 8.
      await expectAppError(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: nOblIdA,
          drawerId: 'drawer_a_c',
          operationKey: opKeyAN,
          amount: '149.99',
          currency: 'PHP',
          now: beforeCutoffMs,
        }),
        'CONFLICT',
        409,
        'seed conflicting_retry review item on N obligation',
      )
    })

    it('enforces uniform 403 bidirectional isolation for Org A and reversed Org B receipts', async () => {
      // Org A receipt (rcptA_N): allowed for obligor N, collector C, active treasurer M.
      for (const allowedPerson of ['N', 'C', 'M']) {
        const res = await getScopedReceipt({
          pool: runtimePool,
          personId: allowedPerson,
          orgId: 'A',
          receiptId: rcptANId,
          now: beforeCutoffMs,
        })
        expect(res.receipt.id, `${allowedPerson} reads Org A receipt`).toBe(rcptANId)
      }

      // Org A receipt denied uniformly with 403.
      for (const deniedPerson of [
        'D',
        'F',
        'A_ADMIN',
        'ACT_REV',
        'EXP_COL',
        'INACTIVE_A',
        'B_TREAS',
        'PLATFORM',
        'UNRELATED',
      ]) {
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: deniedPerson,
            orgId: 'A',
            receiptId: rcptANId,
            now: beforeCutoffMs,
          }),
          `${deniedPerson} denied Org A receipt`,
        )
      }

      // Cross-org selector swap and nonexistent receipt ID return exact same uniform 403.
      await expectUniformReceiptDeny(
        getScopedReceipt({
          pool: runtimePool,
          personId: 'D',
          orgId: 'B',
          receiptId: rcptANId,
          now: beforeCutoffMs,
        }),
        'D Org B selector for Org A receipt',
      )
      for (const prober of ['C', 'M', 'D', 'UNRELATED']) {
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: prober,
            orgId: 'A',
            receiptId: 'rcpt_nonexistent_01e',
            now: beforeCutoffMs,
          }),
          `${prober} nonexistent Org A receipt`,
        )
      }

      // Reversed Org B receipt (rcptB_ActRev): allowed for obligor B_ACT_REV, collector D, treasurer B_TREAS.
      for (const allowedPerson of ['B_ACT_REV', 'D', 'B_TREAS']) {
        const res = await getScopedReceipt({
          pool: runtimePool,
          personId: allowedPerson,
          orgId: 'B',
          receiptId: rcptBActRevId,
          now: beforeCutoffMs,
        })
        expect(res.receipt.id, `${allowedPerson} reads Org B receipt`).toBe(rcptBActRevId)
      }

      // Reversed Org B receipt denied uniformly (note M is ordinary member in B, treasurer in A only).
      for (const deniedPerson of [
        'C',
        'M',
        'FB',
        'B_ADMIN',
        'INACTIVE_B',
        'PLATFORM',
        'UNRELATED',
      ]) {
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: deniedPerson,
            orgId: 'B',
            receiptId: rcptBActRevId,
            now: beforeCutoffMs,
          }),
          `${deniedPerson} denied Org B receipt`,
        )
      }

      await expectUniformReceiptDeny(
        getScopedReceipt({
          pool: runtimePool,
          personId: 'C',
          orgId: 'A',
          receiptId: rcptBActRevId,
          now: beforeCutoffMs,
        }),
        'C Org A selector for Org B receipt',
      )
      for (const prober of ['D', 'B_TREAS', 'C', 'UNRELATED']) {
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: prober,
            orgId: 'B',
            receiptId: 'rcpt_nonexistent_01e',
            now: beforeCutoffMs,
          }),
          `${prober} nonexistent Org B receipt`,
        )
      }

      // listOwnReceipts returns only viewer's own receipts and denies non-members.
      const mOwnB = await listOwnReceipts({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(mOwnB.receipts).toEqual([])
      for (const denied of [
        { personId: 'INACTIVE_A', orgId: 'A' },
        { personId: 'D', orgId: 'A' },
        { personId: 'C', orgId: 'B' },
        { personId: 'PLATFORM', orgId: 'A' },
        { personId: 'UNRELATED', orgId: 'A' },
      ]) {
        await expectUniformActionDeny(
          listOwnReceipts({
            pool: runtimePool,
            personId: denied.personId,
            orgId: denied.orgId,
            now: beforeCutoffMs,
          }),
          `listOwnReceipts denied for ${denied.personId} in ${denied.orgId}`,
        )
      }
    })

    it('rejects unauthorized retry on an existing operationKey with 403 without leaking receipt or mutating state', async () => {
      const countsBefore = await snapshotCollectionCounts()

      for (const actor of ['D', 'M', 'F', 'A_ADMIN', 'ACT_REV', 'EXP_COL', 'INACTIVE_A', 'PLATFORM', 'UNRELATED']) {
        await expectUniformActionDeny(
          postCashCollection({
            pool: runtimePool,
            actorPersonId: actor,
            orgId: 'A',
            obligationId: nOblIdA,
            drawerId: 'drawer_a_c',
            operationKey: opKeyAN,
            amount: '150.00',
            currency: 'PHP',
            now: beforeCutoffMs,
          }),
          `${actor} unauthorized retry on Org A opKey`,
        )
      }

      const bActRevOblId = await findObligationId('B', 'mem_b_act_rev')
      for (const actor of ['C', 'M', 'FB', 'B_ADMIN', 'B_TREAS', 'INACTIVE_B', 'PLATFORM', 'UNRELATED']) {
        await expectUniformActionDeny(
          postCashCollection({
            pool: runtimePool,
            actorPersonId: actor,
            orgId: 'B',
            obligationId: bActRevOblId,
            drawerId: 'drawer_b_d',
            operationKey: opKeyBActRev,
            amount: '150.00',
            currency: 'PHP',
            now: beforeCutoffMs,
          }),
          `${actor} unauthorized retry on Org B opKey`,
        )
      }

      expect(await snapshotCollectionCounts()).toEqual(countsBefore)
    })

    describe('7. Exact Manila midnight cutoff (2027-06-30T16:00:00.000Z)', () => {
      it('revokes C and M privileged actions, preserves own receipt:view_self, and grants N receipt:view_org and review:triage', async () => {
        // Pre-cutoff baseline: N does NOT yet have receipt:view_org or review:triage.
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: 'N',
            orgId: 'A',
            receiptId: rcptAMId,
            now: beforeCutoffMs,
          }),
          'N denied receipt:view_org before cutoff',
        )
        await expectUniformActionDeny(
          listOrganizationReviewItems({
            pool: runtimePool,
            personId: 'N',
            orgId: 'A',
            now: beforeCutoffMs,
          }),
          'N denied review:triage before cutoff',
        )

        // C at exact cutoff: loses collection:post_cash and receipt:view_org, keeps receipt:view_self.
        await expectUniformActionDeny(
          listCollectorCashConsole({
            pool: runtimePool,
            personId: 'C',
            orgId: 'A',
            now: atCutoff,
          }),
          'C loses cash console at cutoff',
        )
        await expectUniformActionDeny(
          postCashCollection({
            pool: runtimePool,
            actorPersonId: 'C',
            orgId: 'A',
            obligationId: nOblIdA,
            drawerId: 'drawer_a_c',
            operationKey: opKeyAN,
            amount: '150.00',
            currency: 'PHP',
            now: atCutoff,
          }),
          'C loses postCashCollection retry at cutoff',
        )
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: 'C',
            orgId: 'A',
            receiptId: rcptANId,
            now: atCutoff,
          }),
          'C loses receipt:view_org at cutoff',
        )
        const cOwnAtCutoff = await listOwnReceipts({
          pool: runtimePool,
          personId: 'C',
          orgId: 'A',
          now: atCutoff,
        })
        expect(cOwnAtCutoff.receipts).toEqual([])

        // M at exact cutoff: loses receipt:view_org and review:triage, keeps own receipt:view_self.
        await expectUniformReceiptDeny(
          getScopedReceipt({
            pool: runtimePool,
            personId: 'M',
            orgId: 'A',
            receiptId: rcptANId,
            now: atCutoff,
          }),
          'M loses receipt:view_org at cutoff',
        )
        await expectUniformActionDeny(
          listOrganizationReviewItems({
            pool: runtimePool,
            personId: 'M',
            orgId: 'A',
            now: atCutoff,
          }),
          'M loses review:triage at cutoff',
        )
        const mOwnAtCutoff = await listOwnReceipts({
          pool: runtimePool,
          personId: 'M',
          orgId: 'A',
          now: atCutoff,
        })
        expect(mOwnAtCutoff.receipts.map((r) => r.id)).toEqual([rcptAMId])
        const mReadOwnAtCutoff = await getScopedReceipt({
          pool: runtimePool,
          personId: 'M',
          orgId: 'A',
          receiptId: rcptAMId,
          now: atCutoff,
        })
        expect(mReadOwnAtCutoff.receipt.id).toBe(rcptAMId)

        // N at exact cutoff: gains receipt:view_org and review:triage.
        const nReadOrgAtCutoff = await getScopedReceipt({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          receiptId: rcptAMId,
          now: atCutoff,
        })
        expect(nReadOrgAtCutoff.receipt.id).toBe(rcptAMId)

        const nReviewsAtCutoff = await listOrganizationReviewItems({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          now: atCutoff,
        })
        expect(nReviewsAtCutoff.items).toHaveLength(1)
        expect(nReviewsAtCutoff.items[0].reason_code).toBe('conflicting_retry')
        expect(nReviewsAtCutoff.items[0].obligation_id).toBe(nOblIdA)
      })
    })

    describe('8. Direct SQL invariants (immutability, receipt validation, anti-oracle, runtime grants)', () => {
      it('enforces P0001 immutability triggers on postings, allocations, receipts, and posting_audit_events', async () => {
        await withMigrator(async (m) => {
          const ids = await m.query(
            `SELECT p.id AS posting_id, a.id AS allocation_id, r.id AS receipt_id,
                    (SELECT id FROM public.posting_audit_events WHERE posting_id = p.id LIMIT 1) AS audit_id
             FROM public.postings p
             JOIN public.allocations a ON a.posting_id = p.id AND a.org_id = p.org_id
             JOIN public.receipts r ON r.posting_id = p.id AND r.org_id = p.org_id
             WHERE r.id = $1`,
            [rcptAMId],
          )
          const row = ids.rows[0]

          await expectPgErrorCode(
            () => m.query(`UPDATE public.postings SET amount_centavos = 1 WHERE id = $1`, [row.posting_id]),
            'P0001',
            'UPDATE postings',
          )
          await expectPgErrorCode(
            () => m.query(`DELETE FROM public.postings WHERE id = $1`, [row.posting_id]),
            'P0001',
            'DELETE postings',
          )
          await expectPgErrorCode(
            () => m.query(`UPDATE public.allocations SET amount_centavos = 1 WHERE id = $1`, [row.allocation_id]),
            'P0001',
            'UPDATE allocations',
          )
          await expectPgErrorCode(
            () => m.query(`DELETE FROM public.allocations WHERE id = $1`, [row.allocation_id]),
            'P0001',
            'DELETE allocations',
          )
          await expectPgErrorCode(
            () => m.query(`UPDATE public.receipts SET amount_centavos = 1 WHERE id = $1`, [row.receipt_id]),
            'P0001',
            'UPDATE receipts',
          )
          await expectPgErrorCode(
            () => m.query(`DELETE FROM public.receipts WHERE id = $1`, [row.receipt_id]),
            'P0001',
            'DELETE receipts',
          )
          await expectPgErrorCode(
            () =>
              m.query(
                `UPDATE public.posting_audit_events SET event_type = 'simulated_qr_posted' WHERE id = $1`,
                [row.audit_id],
              ),
            'P0001',
            'UPDATE posting_audit_events',
          )
          await expectPgErrorCode(
            () => m.query(`DELETE FROM public.posting_audit_events WHERE id = $1`, [row.audit_id]),
            'P0001',
            'DELETE posting_audit_events',
          )
        })
      })

      it('rejects mismatched receipt amount via trg_receipts_validate (P0001)', async () => {
        await withMigrator(async (m) => {
          const ids = await m.query(
            `SELECT r.posting_id, r.allocation_id, r.obligation_id, r.membership_id
             FROM public.receipts r
             WHERE r.id = $1`,
            [rcptAMId],
          )
          const row = ids.rows[0]

          await expectPgErrorCode(
            () =>
              m.query(
                `INSERT INTO public.receipts
                   (id, org_id, receipt_number, posting_id, allocation_id, obligation_id, membership_id,
                    method, currency, amount_centavos, issued_by_person_id, business_at)
                 VALUES ('rcpt_mismatch_amt', 'A', 'ACK-A-MISMATCH', $1, $2, $3, $4,
                         'cash', 'PHP', 14999, 'C', $5)`,
                [row.posting_id, row.allocation_id, row.obligation_id, row.membership_id, beforeCutoffMs.toISOString()],
              ),
            'P0001',
            'trg_receipts_validate mismatched amount',
          )
        })
      })

      it('returns 0 from count_open_reviews_for_obligation for non-obligor, foreign, expired, and non-financial actors', async () => {
        async function queryReviewCount(personId: string, orgId: string, now: Date): Promise<number> {
          return withPersonOrgTx(
            runtimePool,
            personId,
            orgId,
            async (tx) => {
              const res = await tx.query(
                `SELECT public.count_open_reviews_for_obligation('A', $1)::int AS cnt`,
                [nOblIdA],
              )
              return Number(res.rows[0].cnt)
            },
            now,
          )
        }

        // Authorized viewers see the open conflicting_retry review item on N's Org A obligation.
        expect(await queryReviewCount('N', 'A', beforeCutoffMs)).toBe(1) // obligor before cutoff
        expect(await queryReviewCount('N', 'A', atCutoff)).toBe(1) // obligor & treasurer at cutoff
        expect(await queryReviewCount('M', 'A', beforeCutoffMs)).toBe(1) // active treasurer
        expect(await queryReviewCount('C', 'A', beforeCutoffMs)).toBe(1) // active collector
        expect(await queryReviewCount('F', 'A', beforeCutoffMs)).toBe(1) // active fee_officer

        // Anti-oracle: non-obligor / non-financial / foreign / expired actors receive 0.
        for (const tc of [
          { label: 'A_ADMIN', personId: 'A_ADMIN', orgId: 'A', now: beforeCutoffMs },
          { label: 'ACT_REV', personId: 'ACT_REV', orgId: 'A', now: beforeCutoffMs },
          { label: 'EXP_COL', personId: 'EXP_COL', orgId: 'A', now: beforeCutoffMs },
          { label: 'INACTIVE_A', personId: 'INACTIVE_A', orgId: 'A', now: beforeCutoffMs },
          { label: 'D with org A', personId: 'D', orgId: 'A', now: beforeCutoffMs },
          { label: 'D with org B', personId: 'D', orgId: 'B', now: beforeCutoffMs },
          { label: 'B_TREAS with org A', personId: 'B_TREAS', orgId: 'A', now: beforeCutoffMs },
          { label: 'PLATFORM', personId: 'PLATFORM', orgId: 'A', now: beforeCutoffMs },
          { label: 'UNRELATED', personId: 'UNRELATED', orgId: 'A', now: beforeCutoffMs },
          { label: 'M at cutoff (no longer treasurer)', personId: 'M', orgId: 'A', now: atCutoff },
          { label: 'C at cutoff (expired collector)', personId: 'C', orgId: 'A', now: atCutoff },
          { label: 'F at cutoff (expired fee_officer)', personId: 'F', orgId: 'A', now: atCutoff },
        ]) {
          expect(await queryReviewCount(tc.personId, tc.orgId, tc.now), tc.label).toBe(0)
        }
      })

      it('denies catalina_runtime UPDATE and DELETE (42501) on cash_drawers and financial tables', async () => {
        const deniedStatements: Array<{ label: string; sql: string }> = [
          {
            label: 'INSERT cash_drawers',
            sql: `INSERT INTO public.cash_drawers (id, org_id, label, assigned_collector_person_id) VALUES ('dr_x', 'A', 'X', 'C')`,
          },
          { label: 'UPDATE cash_drawers', sql: `UPDATE public.cash_drawers SET count_status = 'counted' WHERE id = 'drawer_a_c'` },
          { label: 'DELETE cash_drawers', sql: `DELETE FROM public.cash_drawers WHERE id = 'drawer_a_c'` },
          { label: 'UPDATE postings', sql: `UPDATE public.postings SET amount_centavos = 1 WHERE org_id = 'A'` },
          { label: 'DELETE postings', sql: `DELETE FROM public.postings WHERE org_id = 'A'` },
          { label: 'UPDATE allocations', sql: `UPDATE public.allocations SET amount_centavos = 1 WHERE org_id = 'A'` },
          { label: 'DELETE allocations', sql: `DELETE FROM public.allocations WHERE org_id = 'A'` },
          { label: 'UPDATE receipts', sql: `UPDATE public.receipts SET amount_centavos = 1 WHERE org_id = 'A'` },
          { label: 'DELETE receipts', sql: `DELETE FROM public.receipts WHERE org_id = 'A'` },
          { label: 'UPDATE posting_audit_events', sql: `UPDATE public.posting_audit_events SET event_type = 'simulated_qr_posted' WHERE org_id = 'A'` },
          { label: 'DELETE posting_audit_events', sql: `DELETE FROM public.posting_audit_events WHERE org_id = 'A'` },
          { label: 'UPDATE collection_review_items', sql: `UPDATE public.collection_review_items SET status = 'resolved' WHERE org_id = 'A'` },
          { label: 'DELETE collection_review_items', sql: `DELETE FROM public.collection_review_items WHERE org_id = 'A'` },
        ]

        for (const stmt of deniedStatements) {
          await expectPgErrorCode(
            () =>
              withPersonOrgTx(
                runtimePool,
                'M',
                'A',
                (tx) => tx.query(stmt.sql),
                beforeCutoffMs,
              ),
            '42501',
            `catalina_runtime ${stmt.label}`,
          )
        }
      })
    })
  })
})
