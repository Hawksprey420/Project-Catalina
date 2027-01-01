import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../scripts/db-ops'
import { MANILA_CUTOFF_UTC } from '../src/lib/clock'
import {
  getScopedReceipt,
  listCollectorCashConsole,
  listOrganizationReviewItems,
  listOwnReceipts,
  postCashCollection,
} from '../src/lib/collections'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../src/lib/db'
import { assertNonEmptyEnv } from '../src/lib/db-guard'
import { commitFeeIssuance, getMemberOwnBalances } from '../src/lib/fees'
import { seed01E } from '../src/lib/seed-01e'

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

describe('01E cash collection, exact acknowledgment, rollback, and receipt isolation (PAY-01)', () => {
  let runtimePool: Pool
  let secondaryPool: Pool
  const beforeCutoff = new Date(MANILA_CUTOFF_UTC.getTime() - 1)
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime())

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01E({ database: TEST_DB })
    runtimePool = createRuntimePool(TEST_DB)
    secondaryPool = createRuntimePool(TEST_DB)
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'F',
      orgId: 'A',
      chargeVersionId: 'cv_a_dues_2627_v1',
      operationKey: 'op-01e-setup-a',
      now: beforeCutoff,
    })
    await commitFeeIssuance({
      pool: runtimePool,
      actorPersonId: 'FB',
      orgId: 'B',
      chargeVersionId: 'cv_b_dues_2627_v1',
      operationKey: 'op-01e-setup-b',
      now: beforeCutoff,
    })
  })

  afterAll(async () => {
    await Promise.all([runtimePool?.end(), secondaryPool?.end()])
  })

  it('keeps non-owner FORCE RLS preflight clean with 0005 tables installed', async () => {
    const report = await runPreflight(runtimePool)
    expect(report.current_user).toBe('catalina_runtime')
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('rolls back cleanly on failure before allocation, then posts exact cash once with idempotent recovery and uncounted drawer', async () => {
    const consoleA = await listCollectorCashConsole({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      now: beforeCutoff,
    })
    const mObl = consoleA.obligations.find((o) => o.memberPersonId === 'M')
    expect(mObl).toBeDefined()
    expect(mObl?.amountCentavos).toBe(15000)

    // Inject failure before allocation: entire unit rolls back, PHP 150 still due, zero receipt.
    await expect(
      postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mObl!.id,
        drawerId: 'drawer_a_c',
        operationKey: 'pay01-m-cash-1',
        amount: '150.00',
        currency: 'PHP',
        correlationRef: 'pay01-rollback',
        now: beforeCutoff,
        _injectFailureBeforeAllocation: true,
      }),
    ).rejects.toThrow('Injected failure before allocation')

    const mAfterRollback = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(mAfterRollback.summary.totalBalanceCentavos).toBe(15000)
    expect(mAfterRollback.obligations[0]?.receiptId).toBeNull()

    await withMigrator(async (m) => {
      const pCount = (
        await m.query("SELECT count(*)::int AS n FROM public.postings WHERE operation_key = 'pay01-m-cash-1'")
      ).rows[0].n
      expect(pCount).toBe(0)
    })

    // Partial and overpayment rejected before posting.
    for (const badAmt of ['149.99', '150.01', '0', '-150.00', '']) {
      await expect(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: 'C',
          orgId: 'A',
          obligationId: mObl!.id,
          drawerId: 'drawer_a_c',
          operationKey: 'pay01-bad-amt',
          amount: badAmt,
          currency: 'PHP',
          now: beforeCutoff,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })
    }

    // Valid exact cash post succeeds once.
    const posted = await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'C',
      orgId: 'A',
      obligationId: mObl!.id,
      drawerId: 'drawer_a_c',
      operationKey: 'pay01-m-cash-1',
      amount: '150.00',
      currency: 'PHP',
      correlationRef: 'pay01-retry-ok',
      now: beforeCutoff,
    })
    expect(posted.idempotent).toBe(false)
    expect(posted.obligationBalanceCentavos).toBe(0)
    expect(posted.drawer?.count_status).toBe('uncounted')
    expect(posted.posting.reconciliation_status).toBe('pending_phase_02')
    expect(posted.receipt?.acknowledgment_label).toBe(
      'Synthetic Payment Acknowledgment (Non-Official Receipt)',
    )

    // Identical retry after lost response returns same acknowledgment and zero duplicate posting.
    const retry = await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'C',
      orgId: 'A',
      obligationId: mObl!.id,
      drawerId: 'drawer_a_c',
      operationKey: 'pay01-m-cash-1',
      amount: '150.00',
      currency: 'PHP',
      correlationRef: 'pay01-retry-ok',
      now: beforeCutoff,
    })
    expect(retry.idempotent).toBe(true)
    expect(retry.receipt?.id).toBe(posted.receipt?.id)
    expect(retry.receipt?.receipt_number).toBe(posted.receipt?.receipt_number)

    // Conflicting retry with same operationKey logs a scoped review item and leaves original posting intact.
    await expect(
      postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mObl!.id,
        drawerId: 'drawer_a_c',
        operationKey: 'pay01-m-cash-1',
        amount: '175.00',
        currency: 'PHP',
        correlationRef: 'pay01-conflict',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })

    const reviews = await listOrganizationReviewItems({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(reviews.items.some((r) => r.reason_code === 'conflicting_retry' && r.operation_key === 'pay01-m-cash-1')).toBe(true)

    // Member sees PHP 0 due, 1 pending review item, and can reopen the stored receipt.
    const mAfterPay = await getMemberOwnBalances({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(mAfterPay.summary.totalOriginalCentavos).toBe(15000)
    expect(mAfterPay.summary.totalAllocatedCentavos).toBe(15000)
    expect(mAfterPay.summary.totalBalanceCentavos).toBe(0)
    expect(mAfterPay.summary.totalPendingReviewCount).toBe(1)
    expect(mAfterPay.obligations[0]?.status).toBe('settled')
    expect(mAfterPay.obligations[0]?.receiptId).toBe(posted.receipt?.id)

    // Second proposed cash action with a fresh key is rejected BEFORE creating any extra posting/receipt.
    await expect(
      postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: mObl!.id,
        drawerId: 'drawer_a_c',
        operationKey: 'pay01-m-cash-second',
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })

    // Receipt isolation: M, C, and treasurer M allowed; D, F, A_ADMIN, ACT_REV, PLATFORM, UNRELATED, and missing ID get uniform 403.
    const rcptId = posted.receipt!.id as string
    for (const allowed of ['M', 'C']) {
      const r = await getScopedReceipt({ pool: runtimePool, personId: allowed, orgId: 'A', receiptId: rcptId, now: beforeCutoff })
      expect(r.receipt.id).toBe(rcptId)
    }
    const ownList = await listOwnReceipts({ pool: runtimePool, personId: 'M', orgId: 'A', now: beforeCutoff })
    expect(ownList.receipts.map((r) => r.id)).toEqual([rcptId])

    for (const [personId, orgId, targetId] of [
      ['D', 'A', rcptId],
      ['D', 'B', rcptId],
      ['F', 'A', rcptId],
      ['A_ADMIN', 'A', rcptId],
      ['ACT_REV', 'A', rcptId],
      ['PLATFORM', 'A', rcptId],
      ['UNRELATED', 'A', rcptId],
      ['M', 'B', rcptId],
      ['C', 'A', 'rcpt_does_not_exist'],
    ] as const) {
      await expect(
        getScopedReceipt({ pool: runtimePool, personId, orgId, receiptId: targetId, now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403, message: 'Access denied for this receipt' })
    }
  })

  it('blocks self-collection (service + SQL), serializes competing keys, denies unauthorized retries, enforces cutoff, and keeps financial records immutable', async () => {
    const consoleA = await listCollectorCashConsole({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      now: beforeCutoff,
    })
    const cOwnObl = consoleA.obligations.find((o) => o.memberPersonId === 'C')!
    const nObl = consoleA.obligations.find((o) => o.memberPersonId === 'N')!
    expect(cOwnObl.selfOwned).toBe(true)

    // Self-collection ban at service layer (403).
    await expect(
      postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: cOwnObl.id,
        drawerId: 'drawer_a_c',
        operationKey: 'pay01-self-c',
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    // Self-collection ban at SQL trigger (P0001).
    let sqlSelfErr: unknown
    try {
      await withPersonOrgTx(
        runtimePool,
        'C',
        'A',
        async (tx) => {
          await tx.query(
            `INSERT INTO public.postings
               (id, org_id, operation_key, method, drawer_id, provider_account_ref,
                currency, amount_centavos, operator_person_id, business_at, recorded_at)
             VALUES ('post_sql_self', 'A', 'sql-self-key', 'cash', 'drawer_a_c', NULL,
                     'PHP', 15000, 'C', $1, $1)`,
            [beforeCutoff.toISOString()],
          )
          await tx.query(
            `INSERT INTO public.allocations (id, org_id, posting_id, obligation_id, currency, amount_centavos)
             VALUES ('alloc_sql_self', 'A', 'post_sql_self', $1, 'PHP', 15000)`,
            [cOwnObl.id],
          )
        },
        beforeCutoff,
      )
    } catch (err) {
      sqlSelfErr = err
    }
    expect(pgErrCode(sqlSelfErr)).toBe('P0001')

    // Competing dual-connection race with two DIFFERENT operation keys: 1 commits, 1 fails with 409.
    const [r1, r2] = await Promise.allSettled([
      postCashCollection({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: nObl.id,
        drawerId: 'drawer_a_c',
        operationKey: 'pay01-race-n-1',
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoff,
      }),
      postCashCollection({
        pool: secondaryPool,
        actorPersonId: 'C',
        orgId: 'A',
        obligationId: nObl.id,
        drawerId: 'drawer_a_c',
        operationKey: 'pay01-race-n-2',
        amount: '150.00',
        currency: 'PHP',
        now: beforeCutoff,
      }),
    ])
    const fulfilled = [r1, r2].filter((x) => x.status === 'fulfilled')
    const rejected = [r1, r2].filter((x) => x.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'CONFLICT', status: 409 })

    // Unauthorized retry against an existing operation key returns 403 (never returns stored receipt).
    for (const [personId, orgId, now] of [
      ['D', 'A', beforeCutoff],
      ['M', 'A', beforeCutoff],
      ['F', 'A', beforeCutoff],
      ['A_ADMIN', 'A', beforeCutoff],
      ['ACT_REV', 'A', beforeCutoff],
      ['EXP_COL', 'A', beforeCutoff],
      ['INACTIVE_A', 'A', beforeCutoff],
      ['PLATFORM', 'A', beforeCutoff],
      ['UNRELATED', 'A', beforeCutoff],
      ['C', 'A', atCutoff],
    ] as const) {
      await expect(
        postCashCollection({
          pool: runtimePool,
          actorPersonId: personId,
          orgId,
          obligationId: nObl.id,
          drawerId: 'drawer_a_c',
          operationKey: 'pay01-m-cash-1',
          amount: '150.00',
          currency: 'PHP',
          now,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    }

    // Reversed Org B cash post by D works cleanly and stays isolated from Org A.
    const consoleB = await listCollectorCashConsole({
      pool: runtimePool,
      personId: 'D',
      orgId: 'B',
      now: beforeCutoff,
    })
    const mOblB = consoleB.obligations.find((o) => o.memberPersonId === 'M')!
    const postedB = await postCashCollection({
      pool: runtimePool,
      actorPersonId: 'D',
      orgId: 'B',
      obligationId: mOblB.id,
      drawerId: 'drawer_b_d',
      operationKey: 'pay01-b-m-1',
      amount: '150.00',
      currency: 'PHP',
      now: beforeCutoff,
    })
    expect(postedB.receipt?.org_id).toBe('B')
    await expect(
      getScopedReceipt({
        pool: runtimePool,
        personId: 'C',
        orgId: 'B',
        receiptId: postedB.receipt!.id as string,
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    const mRcpt = await getScopedReceipt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      receiptId: postedB.receipt!.id as string,
      now: beforeCutoff,
    })
    expect(mRcpt.receipt.drawer_count_status).toBe('uncounted')
    expect(mRcpt.receipt.operator_display_name).toBe('Synthetic Collector D')

    // Former treasurer M retains own Org A receipt access at exact Manila cutoff.
    const rcptA = await listOwnReceipts({ pool: runtimePool, personId: 'M', orgId: 'A', now: atCutoff })
    expect(rcptA.receipts).toHaveLength(1)
    const rcptADetail = await getScopedReceipt({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      receiptId: rcptA.receipts[0].id as string,
      now: atCutoff,
    })
    expect(rcptADetail.receipt.drawer_count_status).toBe('uncounted')
    expect(rcptADetail.receipt.operator_display_name).toBe('Synthetic Collector C')

    // Direct SQL posting against a closed/foreign drawer or simulated_qr under catalina_runtime is denied.
    let directPostErr: unknown
    try {
      await withPersonOrgTx(
        runtimePool,
        'C',
        'A',
        async (tx) => {
          await tx.query(
            `INSERT INTO public.postings
               (id, org_id, operation_key, method, drawer_id, provider_account_ref,
                currency, amount_centavos, operator_person_id, business_at, recorded_at)
             VALUES ('post_sql_qr_cheat', 'A', 'sql-qr-cheat', 'simulated_qr', NULL, 'fake_acct',
                     'PHP', 15000, 'C', $1, $1)`,
            [beforeCutoff.toISOString()],
          )
        },
        beforeCutoff,
      )
    } catch (err) {
      directPostErr = err
    }
    expect(pgErrCode(directPostErr)).toBe('42501')

    // Immutability triggers on postings, allocations, receipts, posting_audit_events (P0001).
    await withMigrator(async (m) => {
      for (const stmt of [
        `UPDATE public.postings SET amount_centavos = 1 WHERE id = '${postedB.posting.id}'`,
        `DELETE FROM public.allocations WHERE id = '${postedB.allocation?.id}'`,
        `UPDATE public.receipts SET amount_centavos = 1 WHERE id = '${postedB.receipt?.id}'`,
        `DELETE FROM public.posting_audit_events WHERE posting_id = '${postedB.posting.id}'`,
      ]) {
        let mutErr: unknown
        try {
          await m.query(stmt)
        } catch (err) {
          mutErr = err
        }
        expect(pgErrCode(mutErr), stmt).toBe('P0001')
      }
    })
  })
})
