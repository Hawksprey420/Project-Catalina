import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../../scripts/db-ops'
import {
  MANILA_CUTOFF_UTC,
  TERM_2026_2027_END,
  TERM_2026_2027_START,
  TERM_EXPIRED_END,
} from '../../src/lib/clock'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../../src/lib/db'
import { assertNonEmptyEnv } from '../../src/lib/db-guard'
import {
  AppError,
  createAppointment,
  createMembership,
  createTerm,
  decideOrganizationRequest,
  endAppointment,
  getOrganizationWorkspace,
  listOrganizationRequests,
  submitOrganizationRequest,
} from '../../src/lib/organizations'
import { seed01B } from '../../src/lib/seed-01b'
import { getSessionContextForPerson, type SessionPerson } from '../../src/lib/session'

loadLocalEnvFile(process.cwd())

const TEST_DB = 'catalina_01a_test'

function pgErrCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

function appErrCode(error: unknown): string | undefined {
  return error instanceof AppError ? error.code : undefined
}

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

function createRuntimeClient(): Client {
  return new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database: TEST_DB,
    user: assertNonEmptyEnv('PGUSER_RUNTIME'),
    password: assertNonEmptyEnv('PGPASSWORD_RUNTIME'),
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

async function getPerson(personId: string): Promise<SessionPerson> {
  return withMigrator(async (client) => {
    const res = await client.query(
      `SELECT id, auth_user_id, email, display_name, is_platform_reviewer
       FROM public.people
       WHERE id = $1`,
      [personId],
    )
    expect(res.rowCount).toBe(1)
    const r = res.rows[0]
    return {
      id: r.id as string,
      authUserId: r.auth_user_id as string,
      email: r.email as string,
      displayName: r.display_name as string,
      isPlatformReviewer: Boolean(r.is_platform_reviewer),
    }
  })
}

async function createBarrier(count: number): Promise<{ wait: () => Promise<void> }> {
  let arrived = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    wait: async () => {
      arrived += 1
      if (arrived === count) {
        release()
      }
      await gate
    },
  }
}

describe('01B Independent Acceptance Suite', () => {
  let runtimePool: Pool
  let secondaryPool: Pool

  const beforeCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() - 1) // 2027-06-30T15:59:59.999Z
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime()) // 2027-06-30T16:00:00.000Z
  const afterCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() + 1) // 2027-06-30T16:00:00.001Z

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01B({ database: TEST_DB, includeSuccessorN: false })
    runtimePool = createRuntimePool(TEST_DB)
    secondaryPool = createRuntimePool(TEST_DB)
  })

  afterAll(async () => {
    await Promise.all([runtimePool?.end(), secondaryPool?.end()])
  })

  it('0. preflight remains safe (non-owner, FORCE RLS on all public tables)', async () => {
    const report = await runPreflight(runtimePool)
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('0b. vacancy variant (includeSuccessorN: false) exposes treasurerStatus=vacant at cutoff before seeding N', async () => {
    const wsAt = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'A_ADMIN',
      orgId: 'A',
      now: atCutoff,
    })
    expect(wsAt.treasurerStatus).toBe('vacant')
    expect(wsAt.activeTreasurerPersonId).toBeNull()

    const mAt = await getSessionContextForPerson({
      pool: runtimePool,
      person: await getPerson('M'),
      orgSelector: 'A',
      now: atCutoff,
    })
    expect(mAt.activeOrg?.effectiveRoles).toEqual(['member'])

    const nAt = await getSessionContextForPerson({
      pool: runtimePool,
      person: await getPerson('N'),
      orgSelector: 'A',
      now: atCutoff,
    })
    expect(nAt.activeOrg?.effectiveRoles).toEqual(['member'])

    // Now idempotently add successor N for the remaining cutoff & concurrency tests.
    await seed01B({ database: TEST_DB, includeSuccessorN: true })
    const wsWithN = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'A_ADMIN',
      orgId: 'A',
      now: atCutoff,
    })
    expect(wsWithN.treasurerStatus).toBe('assigned')
    expect(wsWithN.activeTreasurerPersonId).toBe('N')
  })

  describe('1. Pending & rejected applicants and terminal immutability', () => {
    it('blocks pending and rejected applicants from workspace and operations, requires rejection reason, and keeps rejection immutable at SQL', async () => {
      const pending = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-pending-org',
        proposedOrgId: 'ORG_ACC_PEND',
        proposedName: 'Acceptance Pending Org',
        now: beforeCutoffMs,
      })
      expect(pending.idempotent).toBe(false)
      expect(pending.request.status).toBe('pending')

      // Pending applicant cannot open proposed org workspace (403)
      await expect(
        getOrganizationWorkspace({
          pool: runtimePool,
          personId: 'APPLICANT',
          orgId: 'ORG_ACC_PEND',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      // Pending applicant cannot read public.operations (proposed org or existing org A)
      for (const targetOrg of ['ORG_ACC_PEND', 'A']) {
        const ops = await withPersonOrgTx(
          runtimePool,
          'APPLICANT',
          targetOrg,
          async (tx) => {
            await tx.query("SELECT set_config('app.actor_id', 'APPLICANT', true)")
            return (await tx.query('SELECT org_id, id FROM public.operations')).rows
          },
          beforeCutoffMs,
        )
        expect(ops).toEqual([])
      }

      // Unrelated user cannot view applicant's pending request
      const unrelatedReqs = await listOrganizationRequests({
        pool: runtimePool,
        personId: 'UNRELATED',
        now: beforeCutoffMs,
      })
      expect(unrelatedReqs.find((r) => r.id === pending.request.id)).toBeUndefined()

      // Non-reviewer cannot reject
      await expect(
        decideOrganizationRequest({
          pool: runtimePool,
          reviewerPersonId: 'UNRELATED',
          requestId: pending.request.id,
          decision: 'rejected',
          reason: 'Unauthorized reviewer attempt',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      // Rejection requires non-empty reason (400) for undefined, null, empty, and whitespace
      for (const badReason of [undefined, null, '', '   \t\n  ']) {
        await expect(
          decideOrganizationRequest({
            pool: runtimePool,
            reviewerPersonId: 'PLATFORM',
            requestId: pending.request.id,
            decision: 'rejected',
            reason: badReason,
            now: beforeCutoffMs,
          }),
        ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })
      }

      // Reject cleanly with a valid reason
      const rejected = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: pending.request.id,
        decision: 'rejected',
        reason: 'Missing accreditation proof',
        now: beforeCutoffMs,
      })
      expect(rejected.idempotent).toBe(false)
      expect(rejected.request.status).toBe('rejected')
      expect(rejected.request.decision_reason).toBe('Missing accreditation proof')
      expect(rejected.request.reviewer_person_id).toBe('PLATFORM')
      expect(rejected.request.resulting_organization_id).toBeNull()
      expect(rejected.organization).toBeNull()

      // Rejected organization was NOT created in public.organizations
      await withMigrator(async (m) => {
        const orgRow = await m.query('SELECT id FROM public.organizations WHERE id = $1', [
          'ORG_ACC_PEND',
        ])
        expect(orgRow.rowCount).toBe(0)
      })

      // Rejected applicant still cannot open proposed org workspace (403)
      await expect(
        getOrganizationWorkspace({
          pool: runtimePool,
          personId: 'APPLICANT',
          orgId: 'ORG_ACC_PEND',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      // Rejected applicant still cannot read public.operations
      const rejectedOps = await withPersonOrgTx(
        runtimePool,
        'APPLICANT',
        'ORG_ACC_PEND',
        async (tx) => {
          await tx.query("SELECT set_config('app.actor_id', 'APPLICANT', true)")
          return (await tx.query('SELECT org_id, id FROM public.operations')).rows
        },
        beforeCutoffMs,
      )
      expect(rejectedOps).toEqual([])

      // Duplicate rejection retry returns idempotent: true and preserves original reason
      const dupReject = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: pending.request.id,
        decision: 'rejected',
        reason: 'Second retry note',
        now: afterCutoffMs,
      })
      expect(dupReject.idempotent).toBe(true)
      expect(dupReject.request.decision_reason).toBe('Missing accreditation proof')

      // Direct SQL trigger rejects reverting rejected -> pending (P0001)
      let revertErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `UPDATE public.organization_requests
             SET status = 'pending', reviewer_person_id = NULL, decided_at = NULL
             WHERE id = $1`,
            [pending.request.id],
          )
        })
      } catch (error) {
        revertErr = error
      }
      expect(pgErrCode(revertErr)).toBe('P0001')

      // Direct SQL trigger rejects flipping rejected -> approved (P0001) inside a rolled-back tx
      let flipErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query('BEGIN')
          try {
            await m.query(
              `INSERT INTO public.organizations (id, name, status, approved_request_id)
               VALUES ('ORG_ACC_PEND', 'Forced Org', 'active', $1)`,
              [pending.request.id],
            )
            await m.query(
              `UPDATE public.organization_requests
               SET status = 'approved', resulting_organization_id = 'ORG_ACC_PEND'
               WHERE id = $1`,
              [pending.request.id],
            )
            await m.query('COMMIT')
          } catch (inner) {
            await m.query('ROLLBACK')
            throw inner
          }
        })
      } catch (error) {
        flipErr = error
      }
      expect(pgErrCode(flipErr)).toBe('P0001')

      // Confirm ORG_ACC_PEND still does not exist after rolled-back attempt
      await withMigrator(async (m) => {
        const orgRow = await m.query('SELECT id FROM public.organizations WHERE id = $1', [
          'ORG_ACC_PEND',
        ])
        expect(orgRow.rowCount).toBe(0)
      })

      // Runtime reviewer role also hits P0001 on direct UPDATE of rejected request
      let runtimeFlipErr: unknown
      try {
        await withPersonOrgTx(runtimePool, 'PLATFORM', 'A', async (tx) => {
          await tx.query(
            `UPDATE public.organization_requests
             SET status = 'pending', reviewer_person_id = NULL, decided_at = NULL
             WHERE id = $1`,
            [pending.request.id],
          )
        })
      } catch (error) {
        runtimeFlipErr = error
      }
      expect(pgErrCode(runtimeFlipErr)).toBe('P0001')

      // Audit log recorded exactly submitted + rejected (no duplicate or bogus approved row)
      await withMigrator(async (m) => {
        const audit = await m.query(
          `SELECT action, actor_person_id, reason, resulting_organization_id
           FROM public.organization_request_audit
           WHERE request_id = $1
           ORDER BY id ASC`,
          [pending.request.id],
        )
        expect(audit.rows).toEqual([
          {
            action: 'submitted',
            actor_person_id: 'APPLICANT',
            reason: null,
            resulting_organization_id: null,
          },
          {
            action: 'rejected',
            actor_person_id: 'PLATFORM',
            reason: 'Missing accreditation proof',
            resulting_organization_id: null,
          },
        ])
      })
    })
  })

  describe('2. Idempotency & lost-response resubmission', () => {
    it('returns existing request on identical retry and throws CONFLICT (409) on payload mismatch', async () => {
      const first = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-idem-key-1',
        proposedOrgId: 'ORG_ACC_IDEM',
        proposedName: 'Acceptance Idempotent Org',
        now: beforeCutoffMs,
      })
      expect(first.idempotent).toBe(false)

      // Exact repeat simulates resubmission after lost response
      const retry = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-idem-key-1',
        proposedOrgId: 'ORG_ACC_IDEM',
        proposedName: 'Acceptance Idempotent Org',
        now: afterCutoffMs,
      })
      expect(retry.idempotent).toBe(true)
      expect(retry.request.id).toBe(first.request.id)

      // Conflicting proposedName on same operationKey => CONFLICT (409)
      await expect(
        submitOrganizationRequest({
          pool: runtimePool,
          personId: 'APPLICANT',
          operationKey: 'acc-idem-key-1',
          proposedOrgId: 'ORG_ACC_IDEM',
          proposedName: 'Tampered Name',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })

      // Conflicting proposedOrgId on same operationKey => CONFLICT (409)
      await expect(
        submitOrganizationRequest({
          pool: runtimePool,
          personId: 'APPLICANT',
          operationKey: 'acc-idem-key-1',
          proposedOrgId: 'ORG_ACC_OTHER',
          proposedName: 'Acceptance Idempotent Org',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })

      // Same operationKey for a different applicant is independently scoped
      const otherApplicant = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'UNRELATED',
        operationKey: 'acc-idem-key-1',
        proposedOrgId: 'ORG_ACC_UNREL',
        proposedName: 'Unrelated Org',
        now: beforeCutoffMs,
      })
      expect(otherApplicant.idempotent).toBe(false)
      expect(otherApplicant.request.id).not.toBe(first.request.id)

      // Approve the request, then resubmit same operationKey (lost response after approval)
      const approved = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: first.request.id,
        decision: 'approved',
        reason: 'Approved for idempotency check',
        now: beforeCutoffMs,
      })
      expect(approved.request.status).toBe('approved')

      const postApprovalRetry = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-idem-key-1',
        proposedOrgId: 'ORG_ACC_IDEM',
        proposedName: 'Acceptance Idempotent Org',
        now: afterCutoffMs,
      })
      expect(postApprovalRetry.idempotent).toBe(true)
      expect(postApprovalRetry.request.id).toBe(first.request.id)
      expect(postApprovalRetry.request.status).toBe('approved')
      expect(postApprovalRetry.request.resulting_organization_id).toBe('ORG_ACC_IDEM')
    })
  })

  describe('3. Approval isolation & contention', () => {
    it('creates one organization on duplicate approval and denies automatic workspace/treasury access', async () => {
      const submitted = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-dup-approve',
        proposedOrgId: 'ORG_ACC_DUP',
        proposedName: 'Acceptance Dup Approve Org',
        now: beforeCutoffMs,
      })

      const first = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: submitted.request.id,
        decision: 'approved',
        reason: 'Initial approval',
        now: beforeCutoffMs,
      })
      expect(first.idempotent).toBe(false)
      expect(first.organization?.id).toBe('ORG_ACC_DUP')

      const second = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: submitted.request.id,
        decision: 'approved',
        reason: 'Retry after lost response',
        now: afterCutoffMs,
      })
      expect(second.idempotent).toBe(true)
      expect(second.organization?.id).toBe('ORG_ACC_DUP')
      expect(second.request.decision_reason).toBe('Initial approval')

      // Exactly one organization row exists
      await withMigrator(async (m) => {
        const orgs = await m.query(
          'SELECT id, approved_request_id FROM public.organizations WHERE id = $1',
          ['ORG_ACC_DUP'],
        )
        expect(orgs.rows).toEqual([
          { id: 'ORG_ACC_DUP', approved_request_id: submitted.request.id },
        ])
        const mems = await m.query('SELECT id FROM public.memberships WHERE org_id = $1', [
          'ORG_ACC_DUP',
        ])
        expect(mems.rowCount).toBe(0)
        const appts = await m.query('SELECT id FROM public.appointments WHERE org_id = $1', [
          'ORG_ACC_DUP',
        ])
        expect(appts.rowCount).toBe(0)
      })

      // Neither platform reviewer nor applicant receives automatic org workspace or treasury access
      for (const actor of ['PLATFORM', 'APPLICANT']) {
        await expect(
          getOrganizationWorkspace({
            pool: runtimePool,
            personId: actor,
            orgId: 'ORG_ACC_DUP',
            now: beforeCutoffMs,
          }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

        const person = await getPerson(actor)
        const ctx = await getSessionContextForPerson({
          pool: runtimePool,
          person,
          orgSelector: 'ORG_ACC_DUP',
          now: beforeCutoffMs,
        })
        expect(ctx.activeOrg).toBeNull()
        expect(ctx.requestedOrgDenied).toBe(true)

        const ops = await withPersonOrgTx(runtimePool, actor, 'ORG_ACC_DUP', async (tx) => {
          return (await tx.query('SELECT id FROM public.operations')).rows
        })
        expect(ops).toEqual([])

        const scoped = await withPersonOrgTx(runtimePool, actor, 'ORG_ACC_DUP', async (tx) => {
          const m = (await tx.query('SELECT id FROM public.memberships WHERE org_id = $1', ['ORG_ACC_DUP'])).rows
          const t = (await tx.query('SELECT id FROM public.terms WHERE org_id = $1', ['ORG_ACC_DUP'])).rows
          const a = (await tx.query('SELECT id FROM public.appointments WHERE org_id = $1', ['ORG_ACC_DUP'])).rows
          return { m, t, a }
        })
        expect(scoped).toEqual({ m: [], t: [], a: [] })
      }

      // Approved request is also immutable under direct SQL trigger (P0001)
      let approvedRevertErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `UPDATE public.organization_requests
             SET status = 'rejected', resulting_organization_id = NULL, decision_reason = 'Illegal flip'
             WHERE id = $1`,
            [submitted.request.id],
          )
        })
      } catch (error) {
        approvedRevertErr = error
      }
      expect(pgErrCode(approvedRevertErr)).toBe('P0001')
    })

    it('preserves exactly one terminal decision on simultaneous approve vs reject (2 real DB transactions)', async () => {
      const submitted = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-race-decision-1',
        proposedOrgId: 'ORG_ACC_RACE1',
        proposedName: 'Acceptance Race Org 1',
        now: beforeCutoffMs,
      })

      const [r1, r2] = await Promise.allSettled([
        decideOrganizationRequest({
          pool: runtimePool,
          reviewerPersonId: 'PLATFORM',
          requestId: submitted.request.id,
          decision: 'approved',
          reason: 'Approve side',
          now: beforeCutoffMs,
        }),
        decideOrganizationRequest({
          pool: secondaryPool,
          reviewerPersonId: 'PLATFORM',
          requestId: submitted.request.id,
          decision: 'rejected',
          reason: 'Reject side',
          now: beforeCutoffMs,
        }),
      ])

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
      const rejected = [r1, r2].filter((r) => r.status === 'rejected')
      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      const losingErr = (rejected[0] as PromiseRejectedResult).reason
      expect(appErrCode(losingErr)).toBe('STALE_DECISION')
      expect((losingErr as AppError).status).toBe(409)

      const winner = (
        fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof decideOrganizationRequest>>>
      ).value
      await withMigrator(async (m) => {
        const reqRow = await m.query(
          'SELECT status, resulting_organization_id FROM public.organization_requests WHERE id = $1',
          [submitted.request.id],
        )
        expect(reqRow.rows[0].status).toBe(winner.request.status)
        const orgCount = await m.query(
          'SELECT count(*)::int AS n FROM public.organizations WHERE id = $1',
          ['ORG_ACC_RACE1'],
        )
        expect(orgCount.rows[0].n).toBe(winner.request.status === 'approved' ? 1 : 0)
        const decisionAudits = await m.query(
          `SELECT action FROM public.organization_request_audit
           WHERE request_id = $1 AND action IN ('approved', 'rejected')`,
          [submitted.request.id],
        )
        expect(decisionAudits.rowCount).toBe(1)
        expect(decisionAudits.rows[0].action).toBe(winner.request.status)
      })
    })

    it('deterministically returns STALE_DECISION (409) when a blocked transaction wakes up after the lock holder commits the opposite decision', async () => {
      // Case A: lock holder commits approval while reject waits on FOR UPDATE
      const reqA = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-det-lock-approve',
        proposedOrgId: 'ORG_ACC_LOCK_A',
        proposedName: 'Det Lock Org A',
        now: beforeCutoffMs,
      })

      const holderA = createRuntimeClient()
      await holderA.connect()
      try {
        await holderA.query('BEGIN')
        await holderA.query(
          "SELECT set_config('app.person_id', 'PLATFORM', true), set_config('app.now', $1, true)",
          [beforeCutoffMs.toISOString()],
        )
        await holderA.query('SELECT id FROM public.organization_requests WHERE id = $1 FOR UPDATE', [
          reqA.request.id,
        ])

        const rejectPromise = decideOrganizationRequest({
          pool: secondaryPool,
          reviewerPersonId: 'PLATFORM',
          requestId: reqA.request.id,
          decision: 'rejected',
          reason: 'Late rejection',
          now: beforeCutoffMs,
        })
        // Allow the waiter to reach FOR UPDATE lock wait.
        await new Promise((resolve) => setTimeout(resolve, 150))

        await holderA.query(
          `INSERT INTO public.organizations (id, name, status, approved_request_id, created_at)
           VALUES ('ORG_ACC_LOCK_A', 'Det Lock Org A', 'active', $1, $2)`,
          [reqA.request.id, beforeCutoffMs.toISOString()],
        )
        await holderA.query(
          `UPDATE public.organization_requests
           SET status = 'approved', reviewer_person_id = 'PLATFORM', decision_reason = 'First commit',
               decided_at = $2, resulting_organization_id = 'ORG_ACC_LOCK_A'
           WHERE id = $1`,
          [reqA.request.id, beforeCutoffMs.toISOString()],
        )
        await holderA.query('COMMIT')

        await expect(rejectPromise).rejects.toMatchObject({
          code: 'STALE_DECISION',
          status: 409,
        })
      } finally {
        await holderA.end()
      }

      // Case B: lock holder commits rejection while approve waits on FOR UPDATE
      const reqB = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-det-lock-reject',
        proposedOrgId: 'ORG_ACC_LOCK_B',
        proposedName: 'Det Lock Org B',
        now: beforeCutoffMs,
      })

      const holderB = createRuntimeClient()
      await holderB.connect()
      try {
        await holderB.query('BEGIN')
        await holderB.query(
          "SELECT set_config('app.person_id', 'PLATFORM', true), set_config('app.now', $1, true)",
          [beforeCutoffMs.toISOString()],
        )
        await holderB.query('SELECT id FROM public.organization_requests WHERE id = $1 FOR UPDATE', [
          reqB.request.id,
        ])

        const approvePromise = decideOrganizationRequest({
          pool: secondaryPool,
          reviewerPersonId: 'PLATFORM',
          requestId: reqB.request.id,
          decision: 'approved',
          reason: 'Late approval',
          now: beforeCutoffMs,
        })
        await new Promise((resolve) => setTimeout(resolve, 150))

        await holderB.query(
          `UPDATE public.organization_requests
           SET status = 'rejected', reviewer_person_id = 'PLATFORM', decision_reason = 'First reject',
               decided_at = $2
           WHERE id = $1`,
          [reqB.request.id, beforeCutoffMs.toISOString()],
        )
        await holderB.query('COMMIT')

        await expect(approvePromise).rejects.toMatchObject({
          code: 'STALE_DECISION',
          status: 409,
        })
      } finally {
        await holderB.end()
      }
    })
  })

  describe('4. Reversed A/B symmetry & single people row', () => {
    it('keeps a single people row per person across A and B, switches cleanly without role bleed, and blocks cross-org admin actions', async () => {
      // M has exactly 1 people row across 2 memberships (A and B)
      await withMigrator(async (m) => {
        const peopleM = await m.query(
          "SELECT id, email FROM public.people WHERE id = 'M' OR email = 'm@synthetic.test'",
        )
        expect(peopleM.rowCount).toBe(1)

        const memsM = await m.query(
          "SELECT id, org_id, person_id FROM public.memberships WHERE person_id = 'M' ORDER BY org_id",
        )
        expect(memsM.rows).toEqual([
          { id: 'mem_a_m', org_id: 'A', person_id: 'M' },
          { id: 'mem_b_m', org_id: 'B', person_id: 'M' },
        ])
      })

      // M switches A -> B -> A without carrying treasurer into B
      const personM = await getPerson('M')
      const mA1 = await getSessionContextForPerson({
        pool: runtimePool,
        person: personM,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(mA1.activeOrg?.orgId).toBe('A')
      expect(mA1.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      const mB = await getSessionContextForPerson({
        pool: runtimePool,
        person: personM,
        orgSelector: 'B',
        now: beforeCutoffMs,
      })
      expect(mB.activeOrg?.orgId).toBe('B')
      expect(mB.activeOrg?.effectiveRoles).toEqual(['member'])

      const mA2 = await getSessionContextForPerson({
        pool: runtimePool,
        person: personM,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(mA2.activeOrg?.orgId).toBe('A')
      expect(mA2.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      // Reversed case: give B_TREAS an ordinary membership in A via A_ADMIN
      const memBTreasInA = await createMembership({
        pool: runtimePool,
        actorPersonId: 'A_ADMIN',
        orgId: 'A',
        targetPersonId: 'B_TREAS',
        now: beforeCutoffMs,
      })
      expect(memBTreasInA.org_id).toBe('A')
      expect(memBTreasInA.person_id).toBe('B_TREAS')

      // Still exactly 1 people row for B_TREAS across 2 memberships (A and B)
      await withMigrator(async (m) => {
        const peopleBT = await m.query(
          "SELECT id, email FROM public.people WHERE id = 'B_TREAS' OR email = 'treas-b@synthetic.test'",
        )
        expect(peopleBT.rowCount).toBe(1)

        const memsBT = await m.query(
          "SELECT org_id, person_id FROM public.memberships WHERE person_id = 'B_TREAS' ORDER BY org_id",
        )
        expect(memsBT.rows).toEqual([
          { org_id: 'A', person_id: 'B_TREAS' },
          { org_id: 'B', person_id: 'B_TREAS' },
        ])
      })

      // B_TREAS switches B -> A -> B: treasurer in B, member only in A
      const personBT = await getPerson('B_TREAS')
      const btB1 = await getSessionContextForPerson({
        pool: runtimePool,
        person: personBT,
        orgSelector: 'B',
        now: beforeCutoffMs,
      })
      expect(btB1.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      const btA = await getSessionContextForPerson({
        pool: runtimePool,
        person: personBT,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(btA.activeOrg?.effectiveRoles).toEqual(['member'])

      const wsAAsBT = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(wsAAsBT.effectiveRoles).toEqual(['member'])
      expect(wsAAsBT.activeTreasurerPersonId).toBe('M')

      const btB2 = await getSessionContextForPerson({
        pool: runtimePool,
        person: personBT,
        orgSelector: 'B',
        now: beforeCutoffMs,
      })
      expect(btB2.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      // B_ADMIN cannot create memberships or terms in A (service layer 403)
      await expect(
        createMembership({
          pool: runtimePool,
          actorPersonId: 'B_ADMIN',
          orgId: 'A',
          targetPersonId: 'UNRELATED',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      await expect(
        createTerm({
          pool: runtimePool,
          actorPersonId: 'B_ADMIN',
          orgId: 'A',
          label: 'Illegal Cross-Org Term',
          startsAt: '2029-06-30T16:00:00.000Z',
          endsAt: '2030-06-30T16:00:00.000Z',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      // B_ADMIN also blocked directly by RLS (42501) on memberships and terms in A
      let memRlsErr: unknown
      try {
        await withPersonOrgTx(
          runtimePool,
          'B_ADMIN',
          'A',
          async (tx) => {
            await tx.query(
              `INSERT INTO public.memberships (id, org_id, person_id, status)
               VALUES ('mem_evil_a', 'A', 'UNRELATED', 'active')`,
            )
          },
          beforeCutoffMs,
        )
      } catch (error) {
        memRlsErr = error
      }
      expect(pgErrCode(memRlsErr)).toBe('42501')

      let termRlsErr: unknown
      try {
        await withPersonOrgTx(
          runtimePool,
          'B_ADMIN',
          'A',
          async (tx) => {
            await tx.query(
              `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at)
               VALUES ('term_evil_a', 'A', 'Evil', '2029-06-30T16:00:00.000Z', '2030-06-30T16:00:00.000Z')`,
            )
          },
          beforeCutoffMs,
        )
      } catch (error) {
        termRlsErr = error
      }
      expect(pgErrCode(termRlsErr)).toBe('42501')

      // Symmetrically, A_ADMIN cannot create memberships or terms in B
      await expect(
        createMembership({
          pool: runtimePool,
          actorPersonId: 'A_ADMIN',
          orgId: 'B',
          targetPersonId: 'UNRELATED',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      await expect(
        createTerm({
          pool: runtimePool,
          actorPersonId: 'A_ADMIN',
          orgId: 'B',
          label: 'Illegal Cross-Org Term B',
          startsAt: '2029-06-30T16:00:00.000Z',
          endsAt: '2030-06-30T16:00:00.000Z',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    })
  })

  describe('5. Exact Manila midnight cutoff (start inclusive, end exclusive) & expired collector', () => {
    it('flips M -> N at 2027-06-30T16:00:00.000Z with millisecond precision and restricts EXP_COL to member only', async () => {
      const personM = await getPerson('M')
      const personN = await getPerson('N')
      const personExp = await getPerson('EXP_COL')

      // 15:59:59.999Z — M is treasurer, N is member only
      const mBefore = await getSessionContextForPerson({
        pool: runtimePool,
        person: personM,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      const nBefore = await getSessionContextForPerson({
        pool: runtimePool,
        person: personN,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      const wsBefore = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'A_ADMIN',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(mBefore.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])
      expect(nBefore.activeOrg?.effectiveRoles).toEqual(['member'])
      expect(wsBefore.treasurerStatus).toBe('assigned')
      expect(wsBefore.activeTreasurerPersonId).toBe('M')

      // 16:00:00.000Z — exact cutoff: end exclusive for M, start inclusive for N
      const mAt = await getSessionContextForPerson({
        pool: runtimePool,
        person: personM,
        orgSelector: 'A',
        now: atCutoff,
      })
      const nAt = await getSessionContextForPerson({
        pool: runtimePool,
        person: personN,
        orgSelector: 'A',
        now: atCutoff,
      })
      const wsAt = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'A_ADMIN',
        orgId: 'A',
        now: atCutoff,
      })
      expect(mAt.activeOrg?.effectiveRoles).toEqual(['member'])
      expect(nAt.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])
      expect(wsAt.treasurerStatus).toBe('assigned')
      expect(wsAt.activeTreasurerPersonId).toBe('N')

      // 16:00:00.001Z — still M member only, N treasurer
      const mAfter = await getSessionContextForPerson({
        pool: runtimePool,
        person: personM,
        orgSelector: 'A',
        now: afterCutoffMs,
      })
      const nAfter = await getSessionContextForPerson({
        pool: runtimePool,
        person: personN,
        orgSelector: 'A',
        now: afterCutoffMs,
      })
      const wsAfter = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'A_ADMIN',
        orgId: 'A',
        now: afterCutoffMs,
      })
      expect(mAfter.activeOrg?.effectiveRoles).toEqual(['member'])
      expect(nAfter.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])
      expect(wsAfter.treasurerStatus).toBe('assigned')
      expect(wsAfter.activeTreasurerPersonId).toBe('N')

      // Expired collector EXP_COL has ['member'] only across all cutoff probes & its own expired boundary
      for (const ts of [TERM_EXPIRED_END, beforeCutoffMs, atCutoff, afterCutoffMs]) {
        const expCtx = await getSessionContextForPerson({
          pool: runtimePool,
          person: personExp,
          orgSelector: 'A',
          now: ts,
        })
        expect(expCtx.activeOrg?.effectiveRoles).toEqual(['member'])
      }
      const expWs = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'EXP_COL',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(expWs.effectiveRoles).toEqual(['member'])
    })

    it('reports treasurerStatus=vacant at cutoff when appt_a_n_treas_2728 is ended while preserving assigned_by_person_id', async () => {
      // B_ADMIN cannot end A's appointment
      await expect(
        endAppointment({
          pool: runtimePool,
          actorPersonId: 'B_ADMIN',
          orgId: 'A',
          appointmentId: 'appt_a_n_treas_2728',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

      const ended = await endAppointment({
        pool: runtimePool,
        actorPersonId: 'A_ADMIN',
        orgId: 'A',
        appointmentId: 'appt_a_n_treas_2728',
        now: beforeCutoffMs,
      })
      expect(ended.status).toBe('ended')
      expect(ended.assigned_by_person_id).toBe('A_ADMIN')

      const wsAt = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'A_ADMIN',
        orgId: 'A',
        now: atCutoff,
      })
      expect(wsAt.treasurerStatus).toBe('vacant')
      expect(wsAt.activeTreasurerPersonId).toBeNull()

      const historicalRow = wsAt.appointments.find((a) => a.id === 'appt_a_n_treas_2728')
      expect(historicalRow?.status).toBe('ended')
      expect(historicalRow?.active_now).toBe(false)
      expect(historicalRow?.assigned_by_person_id).toBe('A_ADMIN')

      const nAt = await getSessionContextForPerson({
        pool: runtimePool,
        person: await getPerson('N'),
        orgSelector: 'A',
        now: atCutoff,
      })
      expect(nAt.activeOrg?.effectiveRoles).toEqual(['member'])
    })
  })

  describe('6. DB-level constraints & triggers', () => {
    it('rejects starts_at >= ends_at (23514), overlapping active treasurer (23P01), and cross-org composite FK (23503) directly at SQL', async () => {
      // starts_at == ends_at -> 23514
      let eqTermErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at)
             VALUES ('term_bad_eq', 'A', 'Equal Dates', $1, $1)`,
            [TERM_2026_2027_START.toISOString()],
          )
        })
      } catch (error) {
        eqTermErr = error
      }
      expect(pgErrCode(eqTermErr)).toBe('23514')

      // starts_at > ends_at -> 23514
      let gtTermErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at)
             VALUES ('term_bad_gt', 'A', 'Reversed Dates', $1, $2)`,
            [TERM_2026_2027_END.toISOString(), TERM_2026_2027_START.toISOString()],
          )
        })
      } catch (error) {
        gtTermErr = error
      }
      expect(pgErrCode(gtTermErr)).toBe('23514')

      // Overlapping active treasurer appointment directly at SQL -> 23P01
      let overlapErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `INSERT INTO public.appointments
               (id, org_id, membership_id, term_id, role, status, assigned_by_person_id)
             VALUES ('appt_sql_overlap', 'A', 'mem_a_f', 'term_a_2627', 'treasurer', 'active', 'A_ADMIN')`,
          )
        })
      } catch (error) {
        overlapErr = error
      }
      expect(pgErrCode(overlapErr)).toBe('23P01')

      // Partial 1ms overlap against term_a_2627 directly at SQL -> 23P01
      await withMigrator(async (m) => {
        await m.query(
          `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at)
           VALUES ('term_a_1ms_ovl', 'A', '1ms Overlap', '2027-06-30T15:59:59.999Z', '2027-07-15T00:00:00.000Z')
           ON CONFLICT (id) DO NOTHING`,
        )
      })
      let partialOverlapErr: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `INSERT INTO public.appointments
               (id, org_id, membership_id, term_id, role, status, assigned_by_person_id)
             VALUES ('appt_sql_1ms_overlap', 'A', 'mem_a_f', 'term_a_1ms_ovl', 'treasurer', 'active', 'A_ADMIN')`,
          )
        })
      } catch (error) {
        partialOverlapErr = error
      }
      expect(pgErrCode(partialOverlapErr)).toBe('23P01')

      // Cross-org composite FK: mem_a_m paired with term_b_2627 (with org_id='A') -> 23503
      let fkErrA: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `INSERT INTO public.appointments
               (id, org_id, membership_id, term_id, role, status, assigned_by_person_id)
             VALUES ('appt_fk_cross_a', 'A', 'mem_a_m', 'term_b_2627', 'collector', 'active', 'A_ADMIN')`,
          )
        })
      } catch (error) {
        fkErrA = error
      }
      expect(pgErrCode(fkErrA)).toBe('23503')

      // Cross-org composite FK: mem_a_m paired with term_b_2627 (with org_id='B') -> 23503
      let fkErrB: unknown
      try {
        await withMigrator(async (m) => {
          await m.query(
            `INSERT INTO public.appointments
               (id, org_id, membership_id, term_id, role, status, assigned_by_person_id)
             VALUES ('appt_fk_cross_b', 'B', 'mem_a_m', 'term_b_2627', 'collector', 'active', 'B_ADMIN')`,
          )
        })
      } catch (error) {
        fkErrB = error
      }
      expect(pgErrCode(fkErrB)).toBe('23503')

      // Service layer also rejects cross-org pairing
      await expect(
        createAppointment({
          pool: runtimePool,
          actorPersonId: 'A_ADMIN',
          orgId: 'A',
          membershipId: 'mem_a_m',
          termId: 'term_b_2627',
          role: 'collector',
          now: beforeCutoffMs,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })
    })
  })

  describe('7. Concurrent overlapping treasurer race', () => {
    it('allows exactly 1 commit and rejects the other with 23P01 across 2 separate pg.Client connections on overlapping terms', async () => {
      // Seed an active org_admin term covering 2028-2029 and two partially overlapping terms (1ms overlap)
      await withMigrator(async (m) => {
        await m.query(
          `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at)
           VALUES
             ('term_a_race_p1', 'A', 'Race Part 1', '2028-06-30T16:00:00.000Z', '2029-01-01T00:00:00.000Z'),
             ('term_a_race_p2', 'A', 'Race Part 2', '2028-12-31T23:59:59.999Z', '2029-06-30T16:00:00.000Z')
           ON CONFLICT (id) DO NOTHING`,
        )
      })

      const c1 = createRuntimeClient()
      const c2 = createRuntimeClient()
      await Promise.all([c1.connect(), c2.connect()])
      const barrier = await createBarrier(2)

      const attempt = async (client: Client, apptId: string, membershipId: string, termId: string) => {
        await client.query('BEGIN')
        await client.query(
          "SELECT set_config('app.person_id', 'A_ADMIN', true), set_config('app.org_id', 'A', true), set_config('app.now', $1, true)",
          [beforeCutoffMs.toISOString()],
        )
        await barrier.wait()
        try {
          await client.query(
            `INSERT INTO public.appointments
               (id, org_id, membership_id, term_id, role, status, assigned_by_person_id)
             VALUES ($1, 'A', $2, $3, 'treasurer', 'active', 'A_ADMIN')`,
            [apptId, membershipId, termId],
          )
          await client.query('COMMIT')
          return 'committed'
        } catch (error) {
          await client.query('ROLLBACK')
          return pgErrCode(error) ?? String(error)
        }
      }

      try {
        const outcomes = (
          await Promise.all([
            attempt(c1, 'appt_race_t1', 'mem_a_m', 'term_a_race_p1'),
            attempt(c2, 'appt_race_t2', 'mem_a_n', 'term_a_race_p2'),
          ])
        ).sort()
        expect(outcomes).toEqual(['23P01', 'committed'])
      } finally {
        await Promise.all([c1.end(), c2.end()])
      }

      await withMigrator(async (m) => {
        const countRes = await m.query(
          `SELECT count(*)::int AS n
           FROM public.appointments
           WHERE id IN ('appt_race_t1', 'appt_race_t2') AND status = 'active'`,
        )
        expect(countRes.rows[0].n).toBe(1)
      })
    })
  })
})
