import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../scripts/db-ops'
import { MANILA_CUTOFF_UTC } from '../src/lib/clock'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../src/lib/db'
import { assertNonEmptyEnv } from '../src/lib/db-guard'
import {
  commitFeeIssuance,
  createChargeVersion,
  getMemberOwnBalances,
  listOrganizationFeeSetup,
  previewFeeIssuance,
} from '../src/lib/fees'
import { deriveObligationBalance, formatPhpCentavos, parsePhpCentavosInput } from '../src/lib/money'
import { seed01D } from '../src/lib/seed-01d'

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

describe('01D authorized fees, SRC-01a versioning, partial batch retry, and member balances', () => {
  let runtimePool: Pool
  let secondaryPool: Pool
  const beforeCutoff = new Date(MANILA_CUTOFF_UTC.getTime() - 1)
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime())

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01D({ database: TEST_DB })
    runtimePool = createRuntimePool(TEST_DB)
    secondaryPool = createRuntimePool(TEST_DB)
  })

  afterAll(async () => {
    await Promise.all([runtimePool?.end(), secondaryPool?.end()])
  })

  it('keeps non-owner FORCE RLS preflight clean with 0004 tables installed', async () => {
    const report = await runPreflight(runtimePool)
    expect(report.current_user).toBe('catalina_runtime')
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('validates PHP centavos strictly (never treats blank, zero, negative, excess precision, or wrong currency as valid)', () => {
    expect(parsePhpCentavosInput({ amount: '150', currency: 'PHP' })).toEqual({
      amountCentavos: 15000,
      currency: 'PHP',
    })
    expect(parsePhpCentavosInput({ amount: '150.5', currency: 'PHP' })).toEqual({
      amountCentavos: 15050,
      currency: 'PHP',
    })
    expect(parsePhpCentavosInput({ amount: '175.00', amountCentavos: 17500, currency: 'PHP' })).toEqual({
      amountCentavos: 17500,
      currency: 'PHP',
    })
    expect(formatPhpCentavos(15000)).toBe('\u20B1150.00')
    expect(deriveObligationBalance({ originalAmountCentavos: 15000, allocatedCentavos: 0, pendingReviewCount: 0 })).toEqual({
      originalAmountCentavos: 15000,
      allocatedCentavos: 0,
      balanceCentavos: 15000,
      pendingReviewCount: 0,
      status: 'open',
    })

    const badInputs: Array<{ amount?: unknown; amountCentavos?: unknown; currency?: unknown }> = [
      { currency: 'PHP' },
      { amount: '', currency: 'PHP' },
      { amount: '   ', currency: 'PHP' },
      { amount: '0', currency: 'PHP' },
      { amount: '0.00', currency: 'PHP' },
      { amount: '-150.00', currency: 'PHP' },
      { amount: '150.005', currency: 'PHP' },
      { amount: '1e2', currency: 'PHP' },
      { amount: '1,500.00', currency: 'PHP' },
      { amount: '₱150.00', currency: 'PHP' },
      { amount: '150.00', currency: 'USD' },
      { amount: '150.00', currency: 'php' },
      { amount: '150.00', currency: '' },
      { amount: 150, currency: 'PHP' },
      { amount: 1.5e2, currency: 'PHP' },
      { amountCentavos: 0, currency: 'PHP' },
      { amountCentavos: -100, currency: 'PHP' },
      { amountCentavos: 150.5, currency: 'PHP' },
      { amount: '150.00', amountCentavos: 17500, currency: 'PHP' },
    ]
    for (const bad of badInputs) {
      expect(() => parsePhpCentavosInput(bad), JSON.stringify(bad)).toThrow()
    }
  })

  it('previews eligibility, issues exact PHP 150 with uniform self-dues, skips inactive, handles partial retry, and resists concurrent duplication', async () => {
    // Preview full roster including one invalid foreign membership selector
    const preview = await previewFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      targetMembershipIds: [
        'mem_a_m',
        'mem_a_n',
        'mem_a_c',
        'mem_a_f',
        'mem_a_admin',
        'mem_a_exp_col',
        'mem_a_act_rev',
        'mem_a_inactive',
        'mem_b_d',
      ],
      now: beforeCutoff,
    })
    expect(preview.counts).toEqual({
      total: 9,
      eligible: 7,
      alreadyIssued: 0,
      skippedInactive: 1,
      invalid: 1,
    })

    // Partial failure injection on mem_a_m: failed row MUST NOT be reported issued.
    const partial = await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'op-a-2627-main',
      targetMembershipIds: [
        'mem_a_m',
        'mem_a_n',
        'mem_a_c',
        'mem_a_f',
        'mem_a_admin',
        'mem_a_exp_col',
        'mem_a_act_rev',
        'mem_a_inactive',
        'mem_b_d',
      ],
      now: beforeCutoff,
      _injectFailureOnMembershipId: 'mem_a_m',
    })
    expect(partial.batch.status).toBe('partial')
    expect(partial.counts).toEqual({
      total: 9,
      eligible: 0,
      issued: 6,
      alreadyIssued: 0,
      skippedInactive: 1,
      invalid: 1,
      failed: 1,
    })
    const failedM = partial.items.find((i) => i.target_membership_id === 'mem_a_m')
    expect(failedM?.outcome).toBe('failed')
    expect(failedM?.obligation_id).toBeNull()

    // Retry same operationKey recovers ONLY mem_a_m without duplicating the 6 already-issued rows.
    const retried = await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'op-a-2627-main',
      targetMembershipIds: [
        'mem_a_m',
        'mem_a_n',
        'mem_a_c',
        'mem_a_f',
        'mem_a_admin',
        'mem_a_exp_col',
        'mem_a_act_rev',
        'mem_a_inactive',
        'mem_b_d',
      ],
      now: beforeCutoff,
    })
    expect(retried.idempotent).toBe(false)
    expect(retried.batch.status).toBe('completed')
    expect(retried.counts.issued).toBe(7)
    expect(retried.counts.failed).toBe(0)

    // Third call with same operationKey returns stored idempotent batch.
    const idem = await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'op-a-2627-main',
      targetMembershipIds: [
        'mem_a_m',
        'mem_a_n',
        'mem_a_c',
        'mem_a_f',
        'mem_a_admin',
        'mem_a_exp_col',
        'mem_a_act_rev',
        'mem_a_inactive',
        'mem_b_d',
      ],
      now: beforeCutoff,
    })
    expect(idem.idempotent).toBe(true)

    // Mismatched target roster on same operationKey -> 409 CONFLICT
    await expect(
      commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'op-a-2627-main',
        targetMembershipIds: ['mem_a_m'],
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })

    // Concurrent batches with DIFFERENT operation keys produce zero duplicate obligations.
    const [b1, b2] = await Promise.all([
      commitFeeIssuance({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'op-a-2627-conc-1',
        now: beforeCutoff,
      }),
      commitFeeIssuance({
        pool: secondaryPool,
        actorPersonId: 'F',
        orgId: 'A',
        chargeVersionId: 'cv_a_dues_2627_v1',
        operationKey: 'op-a-2627-conc-2',
        now: beforeCutoff,
      }),
    ])
    expect(b1.counts.issued).toBe(0)
    expect(b2.counts.issued).toBe(0)
    expect(b1.counts.alreadyIssued).toBe(7)
    expect(b2.counts.alreadyIssued).toBe(7)

    // Verify independent worksheet totals via migrator.
    await withMigrator(async (m) => {
      const res = await m.query(
        `SELECT count(*)::int AS n, COALESCE(sum(amount_centavos), 0)::int AS total
         FROM public.obligations WHERE org_id = 'A' AND term_id = 'term_a_2627'`,
      )
      expect(res.rows[0]).toEqual({ n: 7, total: 105000 })
    })

    // Fee officer F has own uniform PHP 150 obligation; M has PHP 150 in A and 0 in B.
    const fOwn = await getMemberOwnBalances({ pool: runtimePool, personId: 'F', orgId: 'A', now: beforeCutoff })
    expect(fOwn.summary.totalOriginalCentavos).toBe(15000)
    expect(fOwn.summary.totalBalanceCentavos).toBe(15000)
    const mInB = await getMemberOwnBalances({ pool: runtimePool, personId: 'M', orgId: 'B', now: beforeCutoff })
    expect(mInB.summary.obligationCount).toBe(0)
  })

  it('blocks unapproved fee increases (service + SQL), pins PHP 150 after approved PHP 175 v2, and enforces immutability', async () => {
    // Unapproved increase (missing plebiscite/USG confirmation) -> 400
    await expect(
      createChargeVersion({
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
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })

    // Pending plebiscite fact -> 400
    await expect(
      createChargeVersion({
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
        increasePlebisciteFactId: 'fact_a_inc_pleb_2728_pending',
        increaseUsgConfirmationFactId: 'fact_a_inc_usg_2728',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })

    // Approved PHP 175.00 v2 succeeds with both verified SRC-01a increase facts
    const v2 = await createChargeVersion({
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
    expect(v2.amount_centavos).toBe(17500)
    expect(v2.version_number).toBe(2)

    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: v2.id,
      operationKey: 'op-a-2728-v2',
      now: beforeCutoff,
    })

    // M sees pinned PHP 150 (2627) + PHP 175 (2728) = PHP 325.00 (32,500 centavos)
    const mBal = await getMemberOwnBalances({ pool: runtimePool, personId: 'M', orgId: 'A', now: beforeCutoff })
    expect(mBal.summary.totalOriginalCentavos).toBe(32500)
    expect(mBal.summary.totalBalanceCentavos).toBe(32500)
    const obl2627 = mBal.obligations.find((o) => o.termId === 'term_a_2627')
    const obl2728 = mBal.obligations.find((o) => o.termId === 'term_a_2728')
    expect(obl2627?.originalAmountCentavos).toBe(15000)
    expect(obl2728?.originalAmountCentavos).toBe(17500)

    // Direct SQL immutability check on charge_versions and obligations -> P0001
    let cvMutErr: unknown
    try {
      await withMigrator(async (m) => {
        await m.query("UPDATE public.charge_versions SET amount_centavos = 99999 WHERE id = 'cv_a_dues_2627_v1'")
      })
    } catch (error) {
      cvMutErr = error
    }
    expect(pgErrCode(cvMutErr)).toBe('P0001')

    let oblMutErr: unknown
    try {
      await withMigrator(async (m) => {
        await m.query('UPDATE public.obligations SET amount_centavos = 99999 WHERE id = $1', [obl2627?.id])
      })
    } catch (error) {
      oblMutErr = error
    }
    expect(pgErrCode(oblMutErr)).toBe('P0001')

    // SRC-01a out-of-order term backfill bypass must be blocked (P0001)
    let backfillErr: unknown
    try {
      await withMigrator(async (m) => {
        await m.query("INSERT INTO public.charge_families (id, org_id, code, title) VALUES ('fam_a_backfill', 'A', 'BACKFILL', 'Backfill Test')")
        await m.query(
          `INSERT INTO public.charge_versions
             (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
              accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id, approved_by_person_id)
           VALUES ('cv_a_bf_2728', 'A', 'fam_a_backfill', 'term_a_2728', 1, 'PHP', 17500,
                   'fact_a_acc_2728', 'fact_a_rev_2728', 'fact_a_fee_2728', 'F')`,
        )
        await m.query(
          `INSERT INTO public.charge_versions
             (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
              accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id, approved_by_person_id)
           VALUES ('cv_a_bf_2627', 'A', 'fam_a_backfill', 'term_a_2627', 2, 'PHP', 15000,
                   'fact_a_acc_2627', 'fact_a_rev_2627', 'fact_a_fee_2627', 'F')`,
        )
      })
    } catch (error) {
      backfillErr = error
    }
    expect(pgErrCode(backfillErr)).toBe('P0001')

    // SRC-01a decrease-then-increase bypass must be blocked (P0001)
    let decIncErr: unknown
    try {
      await withMigrator(async (m) => {
        await m.query("INSERT INTO public.terms (id, org_id, label, starts_at, ends_at) VALUES ('term_a_2829', 'A', 'AY 2028-2029', '2028-06-30T16:00:00.000Z', '2029-06-30T16:00:00.000Z')")
        await m.query("INSERT INTO public.terms (id, org_id, label, starts_at, ends_at) VALUES ('term_a_2930', 'A', 'AY 2029-2030', '2029-06-30T16:00:00.000Z', '2030-06-30T16:00:00.000Z')")
        await m.query(
          `INSERT INTO public.organization_authority_facts (id, org_id, term_id, fact_type, status, reference_code) VALUES
             ('fact_a_acc_2829', 'A', 'term_a_2829', 'accreditation', 'verified', 'ref'),
             ('fact_a_rev_2829', 'A', 'term_a_2829', 'revalidation', 'verified', 'ref'),
             ('fact_a_fee_2829', 'A', 'term_a_2829', 'fee_approval', 'verified', 'ref'),
             ('fact_a_acc_2930', 'A', 'term_a_2930', 'accreditation', 'verified', 'ref'),
             ('fact_a_rev_2930', 'A', 'term_a_2930', 'revalidation', 'verified', 'ref'),
             ('fact_a_fee_2930', 'A', 'term_a_2930', 'fee_approval', 'verified', 'ref')`,
        )
        await m.query("INSERT INTO public.charge_families (id, org_id, code, title) VALUES ('fam_a_decinc', 'A', 'DECINC', 'DecInc Test')")
        await m.query(
          `INSERT INTO public.charge_versions
             (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
              accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id, approved_by_person_id)
           VALUES
             ('cv_di_1', 'A', 'fam_a_decinc', 'term_a_2627', 1, 'PHP', 15000, 'fact_a_acc_2627', 'fact_a_rev_2627', 'fact_a_fee_2627', 'F'),
             ('cv_di_2', 'A', 'fam_a_decinc', 'term_a_2829', 2, 'PHP', 10000, 'fact_a_acc_2829', 'fact_a_rev_2829', 'fact_a_fee_2829', 'F')`,
        )
        await m.query(
          `INSERT INTO public.charge_versions
             (id, org_id, family_id, term_id, version_number, currency, amount_centavos,
              accreditation_fact_id, revalidation_fact_id, fee_approval_fact_id, approved_by_person_id)
           VALUES
             ('cv_di_3', 'A', 'fam_a_decinc', 'term_a_2930', 3, 'PHP', 15000, 'fact_a_acc_2930', 'fact_a_rev_2930', 'fact_a_fee_2930', 'F')`,
        )
      })
    } catch (error) {
      decIncErr = error
    }
    expect(pgErrCode(decIncErr)).toBe('P0001')
  })

  it('enforces paired allow/deny permissions across fee setup, preview, issuance, cutoff expiry, and SQL RLS', async () => {
    // Only F allowed in A; all other roles denied 403
    for (const [personId, orgId, now] of [
      ['C', 'A', beforeCutoff],
      ['M', 'A', beforeCutoff],
      ['A_ADMIN', 'A', beforeCutoff],
      ['ACT_REV', 'A', beforeCutoff],
      ['EXP_COL', 'A', beforeCutoff],
      ['INACTIVE_A', 'A', beforeCutoff],
      ['D', 'A', beforeCutoff],
      ['FB', 'A', beforeCutoff],
      ['F', 'B', beforeCutoff],
      ['PLATFORM', 'A', beforeCutoff],
      ['UNRELATED', 'A', beforeCutoff],
      ['F', 'A', atCutoff],
    ] as const) {
      await expect(
        listOrganizationFeeSetup({ pool: runtimePool, personId, orgId, now }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
      await expect(
        previewFeeIssuance({
          pool: runtimePool,
          actorPersonId: personId,
          orgId,
          chargeVersionId: 'cv_a_dues_2627_v1',
          now,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
      await expect(
        commitFeeIssuance({
          pool: runtimePool,
          actorPersonId: personId,
          orgId,
          chargeVersionId: 'cv_a_dues_2627_v1',
          operationKey: 'op-a-2627-main',
          now,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    }

    // Denied actors cannot read dues:view_self.
    for (const [personId, orgId] of [
      ['INACTIVE_A', 'A'],
      ['PLATFORM', 'A'],
      ['UNRELATED', 'A'],
      ['FB', 'A'],
      ['D', 'A'],
      ['F', 'B'],
    ] as const) {
      await expect(
        getMemberOwnBalances({ pool: runtimePool, personId, orgId, now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    }

    // Runtime fee_officer cannot tamper with organization_authority_facts and cannot oracle foreign financial access.
    const tamperAndOracle = await withPersonOrgTx(
      runtimePool,
      'F',
      'A',
      async (tx) => {
        const oracle = (
          await tx.query("SELECT public.has_active_financial_officer_access('B') AS foreign_fin")
        ).rows[0].foreign_fin
        let insertCode: string | undefined
        try {
          await tx.query('SAVEPOINT sp_fact_ins')
          await tx.query(
            `INSERT INTO public.organization_authority_facts (id, org_id, term_id, fact_type, status, reference_code)
             VALUES ('fact_tamper', 'A', 'term_a_2627', 'fee_approval', 'verified', 'fake')`,
          )
        } catch (err) {
          insertCode = pgErrCode(err)
          await tx.query('ROLLBACK TO SAVEPOINT sp_fact_ins')
        }
        return { oracle, insertCode }
      },
      beforeCutoff,
    )
    expect(tamperAndOracle.oracle).toBe(false)
    expect(tamperAndOracle.insertCode).toBe('42501')

    // F retains own dues:view_self even after officer term expiry at cutoff
    const fAtCutoff = await getMemberOwnBalances({ pool: runtimePool, personId: 'F', orgId: 'A', now: atCutoff })
    expect(fAtCutoff.summary.obligationCount).toBe(2)

    // Direct SQL RLS: org_admin and ordinary member cannot read peer obligations; financial officers can
    const adminVisible = await withPersonOrgTx(
      runtimePool,
      'A_ADMIN',
      'A',
      async (tx) => {
        return (await tx.query('SELECT membership_id FROM public.obligations')).rows.map(
          (r) => r.membership_id as string,
        )
      },
      beforeCutoff,
    )
    expect(adminVisible.every((mid) => mid === 'mem_a_admin')).toBe(true)

    const actRevVisible = await withPersonOrgTx(
      runtimePool,
      'ACT_REV',
      'A',
      async (tx) => {
        return (await tx.query('SELECT membership_id FROM public.obligations')).rows.map(
          (r) => r.membership_id as string,
        )
      },
      beforeCutoff,
    )
    expect(actRevVisible.every((mid) => mid === 'mem_a_act_rev')).toBe(true)

    // Reversed check: FB issues Org B fees cleanly without touching Org A
    const bIssue = await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: 'op-b-2627-main',
      now: beforeCutoff,
    })
    expect(bIssue.counts.issued).toBe(6)
    expect(bIssue.counts.skippedInactive).toBe(1)

    const mB = await getMemberOwnBalances({ pool: runtimePool, personId: 'M', orgId: 'B', now: beforeCutoff })
    expect(mB.summary.totalOriginalCentavos).toBe(15000)
  })
})
