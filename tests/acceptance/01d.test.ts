import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../../scripts/db-ops'
import { MANILA_CUTOFF_UTC } from '../../src/lib/clock'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../../src/lib/db'
import { assertNonEmptyEnv } from '../../src/lib/db-guard'
import {
  commitFeeIssuance,
  createChargeVersion,
  getMemberOwnBalances,
  listOrganizationFeeSetup,
  previewFeeIssuance,
} from '../../src/lib/fees'
import { formatPhpCentavos, parsePhpCentavosInput } from '../../src/lib/money'
import { AppError } from '../../src/lib/organizations'
import { seed01D } from '../../src/lib/seed-01d'

loadLocalEnvFile(process.cwd())

const TEST_DB = 'catalina_01a_test'

const UNIFORM_DENY = {
  code: 'FORBIDDEN',
  status: 403,
  message: 'Access denied for this organization action',
} as const

const TABLES_0004 = [
  'organization_authority_facts',
  'charge_families',
  'charge_versions',
  'obligations',
  'fee_issuance_batches',
  'fee_issuance_batch_items',
] as const

const ORG_A_ACTIVE_PEOPLE = ['A_ADMIN', 'ACT_REV', 'C', 'EXP_COL', 'F', 'M', 'N'] as const
const ORG_B_ACTIVE_PEOPLE = ['B_ACT_REV', 'B_ADMIN', 'B_TREAS', 'D', 'FB', 'M'] as const

const ORG_A_ACTIVE_MEMBERSHIPS = [
  'mem_a_admin',
  'mem_a_act_rev',
  'mem_a_c',
  'mem_a_exp_col',
  'mem_a_f',
  'mem_a_m',
  'mem_a_n',
] as const

const ORG_B_ACTIVE_MEMBERSHIPS = [
  'mem_b_act_rev',
  'mem_b_admin',
  'mem_b_d',
  'mem_b_fb',
  'mem_b_m',
  'mem_b_treas',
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

async function expectUniformDeny(promise: Promise<unknown>, label: string): Promise<AppError> {
  let caught: unknown
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught, `${label} should reject`).toBeInstanceOf(AppError)
  const err = caught as AppError
  expect(err.code, `${label} code`).toBe(UNIFORM_DENY.code)
  expect(err.status, `${label} status`).toBe(UNIFORM_DENY.status)
  expect(err.message, `${label} message`).toBe(UNIFORM_DENY.message)
  return err
}

async function expectAppError(
  promise: Promise<unknown>,
  code: AppError['code'],
  status: number,
  label: string,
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
  return err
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

interface FeeCounts {
  authority_facts: number
  charge_families: number
  charge_versions: number
  obligations: number
  fee_issuance_batches: number
  fee_issuance_batch_items: number
}

async function snapshotFeeCounts(): Promise<FeeCounts> {
  return withMigrator(async (m) => {
    const res = await m.query(`
      SELECT
        (SELECT count(*)::int FROM public.organization_authority_facts) AS authority_facts,
        (SELECT count(*)::int FROM public.charge_families) AS charge_families,
        (SELECT count(*)::int FROM public.charge_versions) AS charge_versions,
        (SELECT count(*)::int FROM public.obligations) AS obligations,
        (SELECT count(*)::int FROM public.fee_issuance_batches) AS fee_issuance_batches,
        (SELECT count(*)::int FROM public.fee_issuance_batch_items) AS fee_issuance_batch_items
    `)
    return res.rows[0] as FeeCounts
  })
}

describe('01D Independent Acceptance Suite', () => {
  let runtimePool: Pool

  const beforeCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() - 1) // 2027-06-30T15:59:59.999Z
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime()) // 2027-06-30T16:00:00.000Z

  async function resetAndSeed(): Promise<void> {
    if (runtimePool) {
      await runtimePool.end()
    }
    await resetDatabase(TEST_DB)
    await seed01D({ database: TEST_DB, includeSuccessorN: true })
    runtimePool = createRuntimePool(TEST_DB)
    runtimePool.on('error', () => {
      // Prevent unhandled emitter crash when the disposable database is reset.
    })
  }

  beforeAll(async () => {
    await resetAndSeed()
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  describe('1. Safe runtime preflight posture and FORCE RLS on 0004 tables', () => {
    it('runs under catalina_runtime (non-owner, no bypass) with FORCE RLS on all 0004 tables', async () => {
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
          [TABLES_0004],
        )
        expect(res.rows.map((r) => r.relname as string)).toEqual([...TABLES_0004].sort())
        for (const row of res.rows) {
          expect(row.relrowsecurity, `${row.relname} relrowsecurity`).toBe(true)
          expect(row.relforcerowsecurity, `${row.relname} relforcerowsecurity`).toBe(true)
        }
      })
    })
  })

  describe('2. Independent worksheet verification (Org A, reversed Org B, cross-org M)', () => {
    it('matches Org A AY 2026-2027 worksheet (7 active * 15,000 = 105,000, F self-dues, INACTIVE_A skipped)', async () => {
      // Before FB issues Org B, M has 0 obligations in Org B.
      const mOrgBBefore = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(mOrgBBefore.summary.obligationCount).toBe(0)
      expect(mOrgBBefore.summary.totalOriginalCentavos).toBe(0)
      expect(mOrgBBefore.summary.totalBalanceCentavos).toBe(0)

      const preview = await previewFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        now: beforeCutoffMs,
      })
      expect(preview.counts).toEqual({
        total: 8,
        eligible: 7,
        alreadyIssued: 0,
        skippedInactive: 1,
        invalid: 0,
      })
      const inactivePreview = preview.rows.find((r) => r.targetMembershipId === 'mem_a_inactive')
      expect(inactivePreview?.outcome).toBe('skipped_inactive')

      const committed = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-a-2627-v1',
        now: beforeCutoffMs,
      })
      expect(committed.idempotent).toBe(false)
      expect(committed.batch.status).toBe('completed')
      expect(committed.counts).toEqual({
        total: 8,
        eligible: 0,
        issued: 7,
        alreadyIssued: 0,
        skippedInactive: 1,
        invalid: 0,
        failed: 0,
      })

      const inactiveItem = committed.items.find(
        (item) => item.target_membership_id === 'mem_a_inactive',
      )
      expect(inactiveItem?.outcome).toBe('skipped_inactive')
      expect(inactiveItem?.obligation_id).toBeNull()

      for (const mid of ORG_A_ACTIVE_MEMBERSHIPS) {
        const item = committed.items.find((i) => i.target_membership_id === mid)
        expect(item?.outcome, `Org A ${mid} outcome`).toBe('issued')
        expect(item?.obligation_id, `Org A ${mid} obligation_id`).toBeTruthy()
      }

      // Independent DB total for Org A AY 2026-2027.
      await withMigrator(async (m) => {
        const totals = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations
           WHERE org_id = 'A' AND family_id = 'fam_a_dues' AND term_id = 'term_a_2627'`,
        )
        expect(totals.rows[0]).toEqual({ cnt: 7, total_centavos: 105000 })

        const inactiveObl = await m.query(
          `SELECT count(*)::int AS cnt
           FROM public.obligations
           WHERE org_id = 'A' AND membership_id = 'mem_a_inactive'`,
        )
        expect(inactiveObl.rows[0].cnt).toBe(0)
      })

      // Every active Org A member (including uniform self-dues for F and expired collector EXP_COL) sees 15,000.
      for (const personId of ORG_A_ACTIVE_PEOPLE) {
        const dues = await getMemberOwnBalances({
          pool: runtimePool,
          personId,
          orgId: 'A',
          now: beforeCutoffMs,
        })
        expect(dues.summary, `${personId} Org A summary`).toEqual({
          obligationCount: 1,
          totalOriginalCentavos: 15000,
          totalAllocatedCentavos: 0,
          totalBalanceCentavos: 15000,
          totalPendingReviewCount: 0,
          formattedOriginal: formatPhpCentavos(15000),
          formattedAllocated: formatPhpCentavos(0),
          formattedBalance: formatPhpCentavos(15000),
        })
        expect(dues.obligations[0].originalAmountCentavos).toBe(15000)
        expect(dues.obligations[0].allocatedCentavos).toBe(0)
        expect(dues.obligations[0].balanceCentavos).toBe(15000)
        expect(dues.obligations[0].pendingReviewCount).toBe(0)
        expect(dues.obligations[0].status).toBe('open')
        expect(dues.obligations[0].currency).toBe('PHP')
        expect(dues.obligations[0].termId).toBe('term_a_2627')
      }

      // Cross-org isolation: M in Org B still has 0 obligations after Org A issuance.
      const mOrgBAfterA = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(mOrgBAfterA.summary.obligationCount).toBe(0)
      expect(mOrgBAfterA.summary.totalBalanceCentavos).toBe(0)
    })

    it('matches reversed Org B AY 2026-2027 worksheet (6 active * 15,000 = 90,000, INACTIVE_B skipped) and isolates M', async () => {
      const committed = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'FB',
        orgId: 'B',
        chargeVersionId: 'cv_b_dues_2627_v1',
        operationKey: 'acc-01d-b-2627-v1',
        now: beforeCutoffMs,
      })
      expect(committed.idempotent).toBe(false)
      expect(committed.batch.status).toBe('completed')
      expect(committed.counts).toEqual({
        total: 7,
        eligible: 0,
        issued: 6,
        alreadyIssued: 0,
        skippedInactive: 1,
        invalid: 0,
        failed: 0,
      })

      const inactiveItem = committed.items.find(
        (item) => item.target_membership_id === 'mem_b_inactive',
      )
      expect(inactiveItem?.outcome).toBe('skipped_inactive')
      expect(inactiveItem?.obligation_id).toBeNull()

      for (const mid of ORG_B_ACTIVE_MEMBERSHIPS) {
        const item = committed.items.find((i) => i.target_membership_id === mid)
        expect(item?.outcome, `Org B ${mid} outcome`).toBe('issued')
        expect(item?.obligation_id, `Org B ${mid} obligation_id`).toBeTruthy()
      }

      await withMigrator(async (m) => {
        const totals = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations
           WHERE org_id = 'B' AND family_id = 'fam_b_dues' AND term_id = 'term_b_2627'`,
        )
        expect(totals.rows[0]).toEqual({ cnt: 6, total_centavos: 90000 })

        const inactiveObl = await m.query(
          `SELECT count(*)::int AS cnt
           FROM public.obligations
           WHERE org_id = 'B' AND membership_id = 'mem_b_inactive'`,
        )
        expect(inactiveObl.rows[0].cnt).toBe(0)
      })

      for (const personId of ORG_B_ACTIVE_PEOPLE) {
        const dues = await getMemberOwnBalances({
          pool: runtimePool,
          personId,
          orgId: 'B',
          now: beforeCutoffMs,
        })
        expect(dues.summary.obligationCount, `${personId} Org B count`).toBe(1)
        expect(dues.summary.totalOriginalCentavos, `${personId} Org B original`).toBe(15000)
        expect(dues.summary.totalAllocatedCentavos, `${personId} Org B allocated`).toBe(0)
        expect(dues.summary.totalBalanceCentavos, `${personId} Org B balance`).toBe(15000)
        expect(dues.summary.totalPendingReviewCount, `${personId} Org B pending`).toBe(0)
        expect(dues.obligations.every((o) => o.orgId === 'B')).toBe(true)
      }

      // Cross-org isolation on M: A contains only Org A obligations; B contains only Org B obligations.
      const mInA = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      const mInB = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(mInA.summary.totalOriginalCentavos).toBe(15000)
      expect(mInA.obligations.every((o) => o.orgId === 'A')).toBe(true)
      expect(mInB.summary.totalOriginalCentavos).toBe(15000)
      expect(mInB.obligations.every((o) => o.orgId === 'B')).toBe(true)
      expect(mInA.obligations[0].id).not.toBe(mInB.obligations[0].id)
    })
  })

  describe('3. SRC-01a authority facts, increase governance, and immutability triggers', () => {
    it('rejects unapproved PHP 175.00 increase and pending plebiscite at both service and direct SQL trigger', async () => {
      const countsBefore = await snapshotFeeCounts()

      // Service rejections: missing both, missing USG, missing plebiscite, pending plebiscite.
      const invalidAttempts = [
        {
          label: 'missing both increase facts',
          pleb: null,
          usg: null,
        },
        {
          label: 'missing USG confirmation',
          pleb: 'fact_a_inc_pleb_2728',
          usg: null,
        },
        {
          label: 'missing plebiscite',
          pleb: null,
          usg: 'fact_a_inc_usg_2728',
        },
        {
          label: 'pending plebiscite fact',
          pleb: 'fact_a_inc_pleb_2728_pending',
          usg: 'fact_a_inc_usg_2728',
        },
      ] as const

      for (const attempt of invalidAttempts) {
        await expectAppError(
          createChargeVersion({
            pool: runtimePool,
            actorPersonId: 'F',
            orgId: 'A',
            familyId: 'fam_a_dues',
            termId: 'term_a_2728',
            amount: '175.00',
            amountCentavos: 17500,
            currency: 'PHP',
            accreditationFactId: 'fact_a_acc_2728',
            revalidationFactId: 'fact_a_rev_2728',
            feeApprovalFactId: 'fact_a_fee_2728',
            increasePlebisciteFactId: attempt.pleb,
            increaseUsgConfirmationFactId: attempt.usg,
            now: beforeCutoffMs,
          }),
          'INVALID_INPUT',
          400,
          `service ${attempt.label}`,
        )
      }

      // Direct SQL trigger rejections (migrator bypasses RLS, still blocked by BEFORE INSERT trigger).
      await withMigrator(async (m) => {
        for (const attempt of invalidAttempts) {
          await expectPgErrorCode(
            () =>
              m.query(
                `INSERT INTO public.charge_versions
                   (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
                    accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id,
                    increase_plebiscite_fact_id, increase_usg_confirmation_fact_id,
                    approved_by_person_id)
                 VALUES ('cv_sql_reject', 'A', 'fam_a_dues', 'term_a_2728', 99, 'PHP', 17500,
                         'fact_a_acc_2728', 'fact_a_rev_2728', 'fact_a_fee_2728', $1, $2, 'F')`,
                [attempt.pleb, attempt.usg],
              ),
            'P0001',
            `SQL trigger ${attempt.label}`,
          )
        }
      })

      expect(await snapshotFeeCounts()).toEqual(countsBefore)
    })

    it('approves v2 PHP 175.00 for AY 2027-2028, keeps 2627 pinned at 15,000, combines M to 32,500, and retry creates 0 duplicates', async () => {
      const v2 = await createChargeVersion({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        familyId: 'fam_a_dues',
        termId: 'term_a_2728',
        amount: '175.00',
        amountCentavos: 17500,
        currency: 'PHP',
        accreditationFactId: 'fact_a_acc_2728',
        revalidationFactId: 'fact_a_rev_2728',
        feeApprovalFactId: 'fact_a_fee_2728',
        increasePlebisciteFactId: 'fact_a_inc_pleb_2728',
        increaseUsgConfirmationFactId: 'fact_a_inc_usg_2728',
        now: beforeCutoffMs,
      })
      expect(v2.version_number).toBe(2)
      expect(Number(v2.amount_centavos)).toBe(17500)
      expect(v2.currency).toBe('PHP')
      expect(v2.term_id).toBe('term_a_2728')

      const v2Batch = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: v2.id as string,
        operationKey: 'acc-01d-a-2728-v2',
        now: beforeCutoffMs,
      })
      expect(v2Batch.batch.status).toBe('completed')
      expect(v2Batch.counts.issued).toBe(7)
      expect(v2Batch.counts.skippedInactive).toBe(1)

      // Retry old AY 2026-2027 roster with both original key and a fresh operation key.
      const retrySameKey = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-a-2627-v1',
        now: beforeCutoffMs,
      })
      expect(retrySameKey.idempotent).toBe(true)
      expect(retrySameKey.counts.issued).toBe(7)

      const retryFreshKey = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-a-2627-reissue-after-v2',
        now: beforeCutoffMs,
      })
      expect(retryFreshKey.idempotent).toBe(false)
      expect(retryFreshKey.counts).toEqual({
        total: 8,
        eligible: 0,
        issued: 0,
        alreadyIssued: 7,
        skippedInactive: 1,
        invalid: 0,
        failed: 0,
      })

      // M in Org A: 2627 pinned at 15,000 + 2728 at 17,500 = 32,500 centavos.
      const mInA = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(mInA.summary).toEqual({
        obligationCount: 2,
        totalOriginalCentavos: 32500,
        totalAllocatedCentavos: 0,
        totalBalanceCentavos: 32500,
        totalPendingReviewCount: 0,
        formattedOriginal: formatPhpCentavos(32500),
        formattedAllocated: formatPhpCentavos(0),
        formattedBalance: formatPhpCentavos(32500),
      })
      const obl2627 = mInA.obligations.find((o) => o.termId === 'term_a_2627')
      const obl2728 = mInA.obligations.find((o) => o.termId === 'term_a_2728')
      expect(obl2627?.originalAmountCentavos).toBe(15000)
      expect(obl2627?.versionNumber).toBe(1)
      expect(obl2728?.originalAmountCentavos).toBe(17500)
      expect(obl2728?.versionNumber).toBe(2)

      // Org A 2627 total remains strictly 7 / 105,000.
      await withMigrator(async (m) => {
        const res = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations
           WHERE org_id = 'A' AND family_id = 'fam_a_dues' AND term_id = 'term_a_2627'`,
        )
        expect(res.rows[0]).toEqual({ cnt: 7, total_centavos: 105000 })
      })
    })

    it('enforces direct SQL immutability on charge_versions and obligations (P0001)', async () => {
      await withMigrator(async (m) => {
        const oblRes = await m.query(
          `SELECT id FROM public.obligations
           WHERE org_id = 'A' AND membership_id = 'mem_a_m' AND term_id = 'term_a_2627'`,
        )
        const oblId = oblRes.rows[0].id as string

        await expectPgErrorCode(
          () =>
            m.query(
              `UPDATE public.charge_versions SET amount_centavos = 1 WHERE id = 'cv_a_dues_2627_v1'`,
            ),
          'P0001',
          'UPDATE charge_versions',
        )
        await expectPgErrorCode(
          () => m.query(`DELETE FROM public.charge_versions WHERE id = 'cv_a_dues_2627_v1'`),
          'P0001',
          'DELETE charge_versions',
        )
        await expectPgErrorCode(
          () => m.query(`UPDATE public.obligations SET amount_centavos = 1 WHERE id = $1`, [oblId]),
          'P0001',
          'UPDATE obligations',
        )
        await expectPgErrorCode(
          () => m.query(`DELETE FROM public.obligations WHERE id = $1`, [oblId]),
          'P0001',
          'DELETE obligations',
        )
      })
    })

    it('rejects forged obligation amount/currency/term mismatch and inactive-membership insert via trigger (P0001)', async () => {
      const countsBefore = await snapshotFeeCounts()

      await withMigrator(async (m) => {
        await expectPgErrorCode(
          () =>
            m.query(
              `INSERT INTO public.obligations
                 (id, org_id, family_id, term_id, charge_version_id, membership_id,
                  currency, amount_centavos, issued_by_person_id)
               VALUES ('obl_forge_amt', 'A', 'fam_a_dues', 'term_a_2627', 'cv_a_dues_2627_v1',
                       'mem_a_m', 'PHP', 14999, 'F')`,
            ),
          'P0001',
          'forged obligation amount',
        )
        await expectPgErrorCode(
          () =>
            m.query(
              `INSERT INTO public.obligations
                 (id, org_id, family_id, term_id, charge_version_id, membership_id,
                  currency, amount_centavos, issued_by_person_id)
               VALUES ('obl_forge_ccy', 'A', 'fam_a_dues', 'term_a_2627', 'cv_a_dues_2627_v1',
                       'mem_a_m', 'USD', 15000, 'F')`,
            ),
          'P0001',
          'forged obligation currency',
        )
        await expectPgErrorCode(
          () =>
            m.query(
              `INSERT INTO public.obligations
                 (id, org_id, family_id, term_id, charge_version_id, membership_id,
                  currency, amount_centavos, issued_by_person_id)
               VALUES ('obl_forge_term', 'A', 'fam_a_dues', 'term_a_2728', 'cv_a_dues_2627_v1',
                       'mem_a_m', 'PHP', 15000, 'F')`,
            ),
          'P0001',
          'forged obligation term mismatch',
        )
        await expectPgErrorCode(
          () =>
            m.query(
              `INSERT INTO public.obligations
                 (id, org_id, family_id, term_id, charge_version_id, membership_id,
                  currency, amount_centavos, issued_by_person_id)
               VALUES ('obl_inactive_mem', 'A', 'fam_a_dues', 'term_a_2627', 'cv_a_dues_2627_v1',
                       'mem_a_inactive', 'PHP', 15000, 'F')`,
            ),
          'P0001',
          'inactive membership obligation insert',
        )
      })

      expect(await snapshotFeeCounts()).toEqual(countsBefore)
    })
  })

  describe('4. Full paired allow/deny matrix and direct SQL RLS verification', () => {
    it('allows fee_officer only in own active org/term and denies all other actors with uniform 403 and zero mutations', async () => {
      const countsBefore = await snapshotFeeCounts()

      // Allowed: F in A and FB in B before cutoff.
      const fSetup = await listOrganizationFeeSetup({
        pool: runtimePool,
        personId: 'F',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(fSetup.orgId).toBe('A')
      expect(fSetup.chargeVersions.every((v) => v.org_id === 'A')).toBe(true)

      const fbSetup = await listOrganizationFeeSetup({
        pool: runtimePool,
        personId: 'FB',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(fbSetup.orgId).toBe('B')
      expect(fbSetup.chargeVersions.every((v) => v.org_id === 'B')).toBe(true)

      const fbPreview = await previewFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'FB',
        orgId: 'B',
        chargeVersionId: 'cv_b_dues_2627_v1',
        now: beforeCutoffMs,
      })
      expect(fbPreview.orgId).toBe('B')

      // Denied actors on Org A fee setup, preview, issue, and charge version creation.
      const deniedForA: Array<{ label: string; personId: string; now: Date }> = [
        { label: 'collector C in A', personId: 'C', now: beforeCutoffMs },
        { label: 'treasurer M in A', personId: 'M', now: beforeCutoffMs },
        { label: 'org_admin A_ADMIN in A', personId: 'A_ADMIN', now: beforeCutoffMs },
        { label: 'activity_reviewer ACT_REV in A', personId: 'ACT_REV', now: beforeCutoffMs },
        { label: 'expired collector EXP_COL in A', personId: 'EXP_COL', now: beforeCutoffMs },
        { label: 'inactive member INACTIVE_A in A', personId: 'INACTIVE_A', now: beforeCutoffMs },
        { label: 'foreign collector D in A', personId: 'D', now: beforeCutoffMs },
        { label: 'foreign fee_officer FB in A', personId: 'FB', now: beforeCutoffMs },
        { label: 'platform reviewer PLATFORM in A', personId: 'PLATFORM', now: beforeCutoffMs },
        { label: 'unrelated UNRELATED in A', personId: 'UNRELATED', now: beforeCutoffMs },
        { label: 'F at exact Manila cutoff in A', personId: 'F', now: atCutoff },
      ]

      for (const actor of deniedForA) {
        await expectUniformDeny(
          listOrganizationFeeSetup({
            pool: runtimePool,
            personId: actor.personId,
            orgId: 'A',
            now: actor.now,
          }),
          `${actor.label} listOrganizationFeeSetup`,
        )
        await expectUniformDeny(
          previewFeeIssuance({
            pool: runtimePool,
            actorPersonId: actor.personId,
            orgId: 'A',
            chargeVersionId: 'cv_a_dues_2627_v1',
            now: actor.now,
          }),
          `${actor.label} previewFeeIssuance`,
        )
        await expectUniformDeny(
          commitFeeIssuance({
            pool: runtimePool,
            actorPersonId: actor.personId,
            orgId: 'A',
            chargeVersionId: 'cv_a_dues_2627_v1',
            operationKey: `deny-${actor.personId}-${actor.now.getTime()}`,
            now: actor.now,
          }),
          `${actor.label} commitFeeIssuance`,
        )
        await expectUniformDeny(
          createChargeVersion({
            pool: runtimePool,
            actorPersonId: actor.personId,
            orgId: 'A',
            familyId: 'fam_a_dues',
            termId: 'term_a_2728',
            amount: '150.00',
            currency: 'PHP',
            accreditationFactId: 'fact_a_acc_2728',
            revalidationFactId: 'fact_a_rev_2728',
            feeApprovalFactId: 'fact_a_fee_2728',
            now: actor.now,
          }),
          `${actor.label} createChargeVersion`,
        )
      }

      // Cross-org symmetry: F in B denied fee setup/preview/issue.
      await expectUniformDeny(
        listOrganizationFeeSetup({
          pool: runtimePool,
          personId: 'F',
          orgId: 'B',
          now: beforeCutoffMs,
        }),
        'F listOrganizationFeeSetup in B',
      )
      await expectUniformDeny(
        previewFeeIssuance({
          pool: runtimePool,
          actorPersonId: 'F',
          orgId: 'B',
          chargeVersionId: 'cv_b_dues_2627_v1',
          now: beforeCutoffMs,
        }),
        'F previewFeeIssuance in B',
      )
      await expectUniformDeny(
        commitFeeIssuance({
          pool: runtimePool,
          actorPersonId: 'F',
          orgId: 'B',
          chargeVersionId: 'cv_b_dues_2627_v1',
          operationKey: 'deny-F-in-B',
          now: beforeCutoffMs,
        }),
        'F commitFeeIssuance in B',
      )

      // F at exact Manila cutoff retains dues:view_self.
      const fAtCutoffDues = await getMemberOwnBalances({
        pool: runtimePool,
        personId: 'F',
        orgId: 'A',
        now: atCutoff,
      })
      expect(fAtCutoffDues.summary.obligationCount).toBe(2)
      expect(fAtCutoffDues.summary.totalOriginalCentavos).toBe(32500)
      expect(fAtCutoffDues.summary.totalBalanceCentavos).toBe(32500)

      // Non-members / inactive / platform / unrelated denied dues:view_self.
      for (const denied of [
        { personId: 'INACTIVE_A', orgId: 'A' },
        { personId: 'INACTIVE_B', orgId: 'B' },
        { personId: 'PLATFORM', orgId: 'A' },
        { personId: 'UNRELATED', orgId: 'A' },
        { personId: 'FB', orgId: 'A' },
        { personId: 'F', orgId: 'B' },
        { personId: 'D', orgId: 'A' },
      ] as const) {
        await expectUniformDeny(
          getMemberOwnBalances({
            pool: runtimePool,
            personId: denied.personId,
            orgId: denied.orgId,
            now: beforeCutoffMs,
          }),
          `dues:view_self ${denied.personId} in ${denied.orgId}`,
        )
      }

      expect(await snapshotFeeCounts()).toEqual(countsBefore)
    })

    it('restricts direct SQL SELECT on obligations to own rows and blocks catalina_runtime writes to authority facts', async () => {
      const peerRestrictedActors = [
        { label: 'org_admin A_ADMIN in A', personId: 'A_ADMIN', orgId: 'A', ownMembership: 'mem_a_admin', expectedMinOwn: 2 },
        { label: 'activity_reviewer ACT_REV in A', personId: 'ACT_REV', orgId: 'A', ownMembership: 'mem_a_act_rev', expectedMinOwn: 2 },
        { label: 'ordinary member M in B', personId: 'M', orgId: 'B', ownMembership: 'mem_b_m', expectedMinOwn: 1 },
        { label: 'inactive member INACTIVE_A in A', personId: 'INACTIVE_A', orgId: 'A', ownMembership: null, expectedMinOwn: 0 },
      ] as const

      for (const actor of peerRestrictedActors) {
        const visible = await withPersonOrgTx(
          runtimePool,
          actor.personId,
          actor.orgId,
          async (tx) => {
            const res = await tx.query(
              'SELECT id, org_id, membership_id FROM public.obligations ORDER BY id',
            )
            return res.rows as Array<{ id: string; org_id: string; membership_id: string }>
          },
          beforeCutoffMs,
        )

        if (actor.ownMembership === null) {
          expect(visible, `${actor.label} sees zero obligations`).toEqual([])
        } else {
          expect(visible.length, `${actor.label} sees own obligations`).toBe(actor.expectedMinOwn)
          expect(
            visible.every((r) => r.org_id === actor.orgId && r.membership_id === actor.ownMembership),
            `${actor.label} cannot read peer obligations`,
          ).toBe(true)
        }
      }

      // catalina_runtime has SELECT-only grant on organization_authority_facts.
      await expectPgErrorCode(
        () =>
          withPersonOrgTx(
            runtimePool,
            'F',
            'A',
            (tx) =>
              tx.query(
                `INSERT INTO public.organization_authority_facts
                   (id, org_id, term_id, fact_type, status, reference_code)
                 VALUES ('fact_runtime_forge', 'A', 'term_a_2728', 'fee_increase_usg_confirmation',
                         'verified', 'forged')`,
              ),
            beforeCutoffMs,
          ),
        '42501',
        'catalina_runtime INSERT organization_authority_facts',
      )

      await expectPgErrorCode(
        () =>
          withPersonOrgTx(
            runtimePool,
            'F',
            'A',
            (tx) =>
              tx.query(
                `UPDATE public.organization_authority_facts
                 SET status = 'verified'
                 WHERE id = 'fact_a_inc_pleb_2728_pending'`,
              ),
            beforeCutoffMs,
          ),
        '42501',
        'catalina_runtime UPDATE organization_authority_facts',
      )
    })
  })

  describe('5. Post-preview roster deactivation re-check', () => {
    beforeAll(async () => {
      await resetAndSeed()
    })

    it('re-checks membership eligibility at commit and skips a member deactivated after preview', async () => {
      const preview = await previewFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        now: beforeCutoffMs,
      })
      const targetBefore = preview.rows.find((r) => r.targetMembershipId === 'mem_a_n')
      expect(targetBefore?.outcome).toBe('eligible')

      await withMigrator(async (m) => {
        await m.query(`UPDATE public.memberships SET status = 'inactive' WHERE id = 'mem_a_n'`)
      })

      const committed = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-post-preview-deactivate',
        now: beforeCutoffMs,
      })
      expect(committed.batch.status).toBe('completed')
      expect(committed.counts).toEqual({
        total: 8,
        eligible: 0,
        issued: 6,
        alreadyIssued: 0,
        skippedInactive: 2,
        invalid: 0,
        failed: 0,
      })

      const nItem = committed.items.find((i) => i.target_membership_id === 'mem_a_n')
      expect(nItem?.outcome).toBe('skipped_inactive')
      expect(nItem?.obligation_id).toBeNull()

      await withMigrator(async (m) => {
        const nObl = await m.query(
          `SELECT count(*)::int AS cnt FROM public.obligations
           WHERE org_id = 'A' AND membership_id = 'mem_a_n'`,
        )
        expect(nObl.rows[0].cnt).toBe(0)
        const total = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations WHERE org_id = 'A'`,
        )
        expect(total.rows[0]).toEqual({ cnt: 6, total_centavos: 90000 })
      })
    })
  })

  describe('6. Partial batch failure injection, recovery, and concurrent dual-connection race', () => {
    beforeAll(async () => {
      await resetAndSeed()
    })

    it('records partial failure without reporting failed row as issued, then recovers cleanly on retry', async () => {
      const partial = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-partial-op',
        now: beforeCutoffMs,
        _injectFailureOnMembershipId: 'mem_a_c',
      })
      expect(partial.idempotent).toBe(false)
      expect(partial.batch.status).toBe('partial')
      expect(partial.batch.completed_at).toBeNull()
      expect(partial.counts).toEqual({
        total: 8,
        eligible: 0,
        issued: 6,
        alreadyIssued: 0,
        skippedInactive: 1,
        invalid: 0,
        failed: 1,
      })

      const failedItem = partial.items.find((i) => i.target_membership_id === 'mem_a_c')
      expect(failedItem?.outcome).toBe('failed')
      expect(failedItem?.obligation_id).toBeNull()

      await withMigrator(async (m) => {
        const cObl = await m.query(
          `SELECT count(*)::int AS cnt FROM public.obligations
           WHERE org_id = 'A' AND membership_id = 'mem_a_c'`,
        )
        expect(cObl.rows[0].cnt).toBe(0)
        const total = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations WHERE org_id = 'A'`,
        )
        expect(total.rows[0]).toEqual({ cnt: 6, total_centavos: 90000 })
      })

      // Reusing operation key with different target roster conflicts.
      await expectAppError(
        commitFeeIssuance({
          pool: runtimePool,
          actorPersonId: 'F',
          orgId: 'A',
          chargeVersionId: 'cv_a_dues_2627_v1',
          operationKey: 'acc-01d-partial-op',
          targetMembershipIds: ['mem_a_m'],
          now: beforeCutoffMs,
        }),
        'CONFLICT',
        409,
        'reused operationKey with different target roster',
      )

      // Retry same operationKey recovers only the failed row.
      const recovered = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-partial-op',
        now: beforeCutoffMs,
      })
      expect(recovered.idempotent).toBe(false)
      expect(recovered.batch.status).toBe('completed')
      expect(recovered.batch.completed_at).not.toBeNull()
      expect(recovered.counts).toEqual({
        total: 8,
        eligible: 0,
        issued: 7,
        alreadyIssued: 0,
        skippedInactive: 1,
        invalid: 0,
        failed: 0,
      })
      const recoveredC = recovered.items.find((i) => i.target_membership_id === 'mem_a_c')
      expect(recoveredC?.outcome).toBe('issued')
      expect(recoveredC?.obligation_id).toBeTruthy()

      // Third call with same key is idempotent.
      const replay = await commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'acc-01d-partial-op',
        now: beforeCutoffMs,
      })
      expect(replay.idempotent).toBe(true)

      await withMigrator(async (m) => {
        const total = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations WHERE org_id = 'A'`,
        )
        expect(total.rows[0]).toEqual({ cnt: 7, total_centavos: 105000 })
      })
    })

    it('creates exactly one obligation per eligible member under concurrent dual-connection race with distinct operationKeys', async () => {
      const [run1, run2] = await Promise.all([
        commitFeeIssuance({
          pool: runtimePool,
          actorPersonId: 'FB',
          orgId: 'B',
          chargeVersionId: 'cv_b_dues_2627_v1',
          operationKey: 'acc-01d-race-b-1',
          now: beforeCutoffMs,
        }),
        commitFeeIssuance({
          pool: runtimePool,
          actorPersonId: 'FB',
          orgId: 'B',
          chargeVersionId: 'cv_b_dues_2627_v1',
          operationKey: 'acc-01d-race-b-2',
          now: beforeCutoffMs,
        }),
      ])

      expect(run1.batch.status).toBe('completed')
      expect(run2.batch.status).toBe('completed')
      expect(run1.counts.failed).toBe(0)
      expect(run2.counts.failed).toBe(0)
      expect(run1.counts.skippedInactive).toBe(1)
      expect(run2.counts.skippedInactive).toBe(1)
      expect(run1.counts.issued + run1.counts.alreadyIssued).toBe(6)
      expect(run2.counts.issued + run2.counts.alreadyIssued).toBe(6)
      expect(run1.counts.issued + run2.counts.issued).toBe(6)
      expect(run1.counts.alreadyIssued + run2.counts.alreadyIssued).toBe(6)

      for (const mid of ORG_B_ACTIVE_MEMBERSHIPS) {
        const item1 = run1.items.find((i) => i.target_membership_id === mid)
        const item2 = run2.items.find((i) => i.target_membership_id === mid)
        expect(item1?.obligation_id, `${mid} run1 obligation_id`).toBeTruthy()
        expect(item2?.obligation_id, `${mid} run2 obligation_id`).toBe(item1?.obligation_id)
      }

      await withMigrator(async (m) => {
        const perMember = await m.query(
          `SELECT membership_id, count(*)::int AS cnt
           FROM public.obligations
           WHERE org_id = 'B' AND family_id = 'fam_b_dues' AND term_id = 'term_b_2627'
           GROUP BY membership_id
           ORDER BY membership_id ASC`,
        )
        expect(perMember.rows).toEqual(
          [...ORG_B_ACTIVE_MEMBERSHIPS].sort().map((membership_id) => ({ membership_id, cnt: 1 })),
        )
        const total = await m.query(
          `SELECT count(*)::int AS cnt, COALESCE(sum(amount_centavos), 0)::int AS total_centavos
           FROM public.obligations
           WHERE org_id = 'B'`,
        )
        expect(total.rows[0]).toEqual({ cnt: 6, total_centavos: 90000 })
      })
    })
  })

  describe('7. Money boundary validation', () => {
    it('rejects blank, whitespace, zero, negative, excess precision, scientific notation, symbols/commas, wrong currency, float centavos, and mismatched inputs', async () => {
      const invalidInputs: Array<{ label: string; input: { amount?: unknown; amountCentavos?: unknown; currency?: unknown } }> = [
        { label: 'blank amount', input: { amount: '', currency: 'PHP' } },
        { label: 'missing amount and centavos', input: { currency: 'PHP' } },
        { label: 'whitespace amount', input: { amount: '   ', currency: 'PHP' } },
        { label: 'zero string', input: { amount: '0', currency: 'PHP' } },
        { label: 'zero decimal string', input: { amount: '0.00', currency: 'PHP' } },
        { label: 'zero number', input: { amount: 0, currency: 'PHP' } },
        { label: 'zero centavos', input: { amountCentavos: 0, currency: 'PHP' } },
        { label: 'negative string', input: { amount: '-150.00', currency: 'PHP' } },
        { label: 'negative number', input: { amount: -150, currency: 'PHP' } },
        { label: 'negative centavos', input: { amountCentavos: -15000, currency: 'PHP' } },
        { label: 'excess precision string', input: { amount: '150.005', currency: 'PHP' } },
        { label: 'excess precision number', input: { amount: 150.005, currency: 'PHP' } },
        { label: 'scientific notation', input: { amount: '1.5e2', currency: 'PHP' } },
        { label: 'comma formatted', input: { amount: '1,500.00', currency: 'PHP' } },
        { label: 'peso symbol prefix', input: { amount: '₱150.00', currency: 'PHP' } },
        { label: 'dollar symbol prefix', input: { amount: '$150.00', currency: 'PHP' } },
        { label: 'wrong currency USD', input: { amount: '150.00', currency: 'USD' } },
        { label: 'lowercase currency php', input: { amount: '150.00', currency: 'php' } },
        { label: 'missing currency', input: { amount: '150.00' } },
        { label: 'float amountCentavos', input: { amountCentavos: 150.5, currency: 'PHP' } },
        { label: 'mismatched amount vs amountCentavos', input: { amount: '150.00', amountCentavos: 15001, currency: 'PHP' } },
      ]

      const countsBefore = await snapshotFeeCounts()

      for (const tc of invalidInputs) {
        expect(() => parsePhpCentavosInput(tc.input), `parsePhpCentavosInput ${tc.label}`).toThrow(
          AppError,
        )
        await expectAppError(
          createChargeVersion({
            pool: runtimePool,
            actorPersonId: 'F',
            orgId: 'A',
            familyId: 'fam_a_dues',
            termId: 'term_a_2728',
            amount: tc.input.amount,
            amountCentavos: tc.input.amountCentavos,
            currency: tc.input.currency,
            accreditationFactId: 'fact_a_acc_2728',
            revalidationFactId: 'fact_a_rev_2728',
            feeApprovalFactId: 'fact_a_fee_2728',
            now: beforeCutoffMs,
          }),
          'INVALID_INPUT',
          400,
          `createChargeVersion ${tc.label}`,
        )
      }

      // Valid boundary check.
      expect(parsePhpCentavosInput({ amount: '150.00', amountCentavos: 15000, currency: 'PHP' })).toEqual({
        amountCentavos: 15000,
        currency: 'PHP',
      })
      expect(await snapshotFeeCounts()).toEqual(countsBefore)
    })
  })
})
