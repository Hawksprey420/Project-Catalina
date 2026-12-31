import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  MANILA_CUTOFF_UTC,
  TERM_2026_2027_END,
  TERM_2026_2027_START,
} from '../src/lib/clock'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../src/lib/db'
import { assertNonEmptyEnv } from '../src/lib/db-guard'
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
} from '../src/lib/organizations'
import { resetDatabase } from '../scripts/db-ops'
import { seed01B } from '../src/lib/seed-01b'
import { getSessionContextForPerson } from '../src/lib/session'

loadLocalEnvFile(process.cwd())

function errCode(error: unknown): string | undefined {
  return error instanceof AppError ? error.code : undefined
}

async function getPerson(pool: Pool, personId: string) {
  const client = new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database: 'catalina_01a_test',
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
  await client.connect()
  try {
    const res = await client.query(
      'SELECT id, auth_user_id, email, display_name, is_platform_reviewer FROM public.people WHERE id = $1',
      [personId],
    )
    const r = res.rows[0]
    return {
      id: r.id as string,
      authUserId: r.auth_user_id as string,
      email: r.email as string,
      displayName: r.display_name as string,
      isPlatformReviewer: Boolean(r.is_platform_reviewer),
    }
  } finally {
    await client.end()
  }
}

describe('01B organization requests, memberships, and term appointments', () => {
  let runtimePool: Pool
  const beforeCutoff = new Date(MANILA_CUTOFF_UTC.getTime() - 1000)
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime())
  const afterCutoff = new Date(MANILA_CUTOFF_UTC.getTime() + 1000)

  beforeAll(async () => {
    await resetDatabase('catalina_01a_test')
    runtimePool = createRuntimePool('catalina_01a_test')
    await seed01B({ database: 'catalina_01a_test' })
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  it('keeps 01A non-owner FORCE RLS preflight clean with all 01B tables installed', async () => {
    const report = await runPreflight(runtimePool)
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('handles request resubmission idempotently and rejects conflicting payloads', async () => {
    const first = await submitOrganizationRequest({
      pool: runtimePool,
      personId: 'APPLICANT',
      operationKey: 'op-org-c-1',
      proposedOrgId: 'ORG_C',
      proposedName: 'Synthetic Organization C',
      now: beforeCutoff,
    })
    expect(first.idempotent).toBe(false)
    expect(first.request.status).toBe('pending')

    const retry = await submitOrganizationRequest({
      pool: runtimePool,
      personId: 'APPLICANT',
      operationKey: 'op-org-c-1',
      proposedOrgId: 'ORG_C',
      proposedName: 'Synthetic Organization C',
      now: beforeCutoff,
    })
    expect(retry.idempotent).toBe(true)
    expect(retry.request.id).toBe(first.request.id)

    await expect(
      submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'op-org-c-1',
        proposedOrgId: 'ORG_C',
        proposedName: 'Different Name',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })

    // Pending applicant cannot open the proposed organization.
    await expect(
      getOrganizationWorkspace({ pool: runtimePool, personId: 'APPLICANT', orgId: 'ORG_C', now: beforeCutoff }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    // Unrelated user cannot see applicant's request.
    const unrelatedView = await listOrganizationRequests({
      pool: runtimePool,
      personId: 'UNRELATED',
      now: beforeCutoff,
    })
    expect(unrelatedView).toEqual([])
  })

  it('approves once idempotently with zero automatic treasury grant and rejects stale opposite decision', async () => {
    const submitted = await submitOrganizationRequest({
      pool: runtimePool,
      personId: 'APPLICANT',
      operationKey: 'op-org-d-approve',
      proposedOrgId: 'ORG_D',
      proposedName: 'Synthetic Organization D',
      now: beforeCutoff,
    })

    // Platform reviewer cannot self-approve own request.
    const selfReq = await submitOrganizationRequest({
      pool: runtimePool,
      personId: 'PLATFORM',
      operationKey: 'op-self-approve',
      proposedOrgId: 'ORG_SELF',
      proposedName: 'Self Request Org',
      now: beforeCutoff,
    })
    await expect(
      decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: selfReq.request.id,
        decision: 'approved',
        reason: 'Self approval attempt',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    // Non-reviewer cannot approve.
    await expect(
      decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'APPLICANT',
        requestId: submitted.request.id,
        decision: 'approved',
        reason: 'self approve attempt',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    // Simultaneous approve and reject yield exactly one terminal decision.
    const [r1, r2] = await Promise.allSettled([
      decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: submitted.request.id,
        decision: 'approved',
        reason: 'Verified fixture',
        now: beforeCutoff,
      }),
      decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: submitted.request.id,
        decision: 'rejected',
        reason: 'Competing rejection',
        now: beforeCutoff,
      }),
    ])
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
    const rejected = [r1, r2].filter((r) => r.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(errCode((rejected[0] as PromiseRejectedResult).reason)).toBe('STALE_DECISION')

    const winner = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof decideOrganizationRequest>>>).value
    if (winner.request.status === 'approved') {
      const dupApprove = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: submitted.request.id,
        decision: 'approved',
        reason: 'Retry after lost response',
        now: beforeCutoff,
      })
      expect(dupApprove.idempotent).toBe(true)
      expect(dupApprove.organization?.id).toBe('ORG_D')

      // Neither platform reviewer nor applicant gets automatic treasury or org workspace access.
      await expect(
        getOrganizationWorkspace({ pool: runtimePool, personId: 'PLATFORM', orgId: 'ORG_D', now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        getOrganizationWorkspace({ pool: runtimePool, personId: 'APPLICANT', orgId: 'ORG_D', now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }

    // Deterministic rejection checks independent of race outcome.
    const rejectReq = await submitOrganizationRequest({
      pool: runtimePool,
      personId: 'APPLICANT',
      operationKey: 'op-org-rej-det',
      proposedOrgId: 'ORG_REJ',
      proposedName: 'Rejected Org',
      now: beforeCutoff,
    })
    await expect(
      decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: rejectReq.request.id,
        decision: 'rejected',
        reason: '   ',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })
    const rejectedRes = await decideOrganizationRequest({
      pool: runtimePool,
      reviewerPersonId: 'PLATFORM',
      requestId: rejectReq.request.id,
      decision: 'rejected',
      reason: 'Missing charter evidence',
      now: beforeCutoff,
    })
    expect(rejectedRes.request.status).toBe('rejected')
    expect(rejectedRes.organization).toBeNull()
    await expect(
      getOrganizationWorkspace({ pool: runtimePool, personId: 'APPLICANT', orgId: 'ORG_REJ', now: beforeCutoff }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
  })

  it('switches M between A and B without leaking treasury privileges and enforces Manila cutoff', async () => {
    const personM = await getPerson(runtimePool, 'M')
    const personN = await getPerson(runtimePool, 'N')

    // Before cutoff: M is treasurer in A, ordinary member in B; N is ordinary member only.
    const mA = await getSessionContextForPerson({ pool: runtimePool, person: personM, orgSelector: 'A', now: beforeCutoff })
    expect(mA.activeOrg?.orgId).toBe('A')
    expect(mA.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

    const nABefore = await getSessionContextForPerson({ pool: runtimePool, person: personN, orgSelector: 'A', now: beforeCutoff })
    expect(nABefore.activeOrg?.effectiveRoles).toEqual(['member'])

    const mB = await getSessionContextForPerson({ pool: runtimePool, person: personM, orgSelector: 'B', now: beforeCutoff })
    expect(mB.activeOrg?.orgId).toBe('B')
    expect(mB.activeOrg?.effectiveRoles).toEqual(['member'])

    // Exact cutoff (2027-07-01 00:00 Asia/Manila, end exclusive): M loses treasury, keeps member; N gets treasury.
    const mAAt = await getSessionContextForPerson({ pool: runtimePool, person: personM, orgSelector: 'A', now: atCutoff })
    expect(mAAt.activeOrg?.effectiveRoles).toEqual(['member'])

    const nAAt = await getSessionContextForPerson({ pool: runtimePool, person: personN, orgSelector: 'A', now: atCutoff })
    expect(nAAt.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

    const mAAfter = await getSessionContextForPerson({ pool: runtimePool, person: personM, orgSelector: 'A', now: afterCutoff })
    expect(mAAfter.activeOrg?.effectiveRoles).toEqual(['member'])

    // Expired collector retains ordinary membership only.
    const expCol = await getPerson(runtimePool, 'EXP_COL')
    const expCtx = await getSessionContextForPerson({ pool: runtimePool, person: expCol, orgSelector: 'A', now: beforeCutoff })
    expect(expCtx.activeOrg?.effectiveRoles).toEqual(['member'])
  })

  it('validates term order, blocks overlapping exclusive treasurer appointments, and preserves ended history', async () => {
    await expect(
      createTerm({
        pool: runtimePool,
        actorPersonId: 'A_ADMIN',
        orgId: 'A',
        label: 'Invalid Term',
        startsAt: TERM_2026_2027_END.toISOString(),
        endsAt: TERM_2026_2027_START.toISOString(),
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 })

    // Overlapping active treasurer in Org A during AY 2026-2027 must fail (23P01 -> 409).
    await expect(
      createAppointment({
        pool: runtimePool,
        actorPersonId: 'A_ADMIN',
        orgId: 'A',
        membershipId: 'mem_a_f',
        termId: 'term_a_2627',
        role: 'treasurer',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'OVERLAPPING_EXCLUSIVE_APPOINTMENT', status: 409 })

    // Non-admin (M) cannot create memberships.
    await expect(
      createMembership({
        pool: runtimePool,
        actorPersonId: 'M',
        orgId: 'A',
        targetPersonId: 'UNRELATED',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    // Ending N's future treasurer appointment exposes vacancy at cutoff while preserving attribution.
    await endAppointment({
      pool: runtimePool,
      actorPersonId: 'A_ADMIN',
      orgId: 'A',
      appointmentId: 'appt_a_n_treas_2728',
      now: beforeCutoff,
    })
    const wsAtCutoff = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'A_ADMIN',
      orgId: 'A',
      now: atCutoff,
    })
    expect(wsAtCutoff.treasurerStatus).toBe('vacant')
    const endedRow = wsAtCutoff.appointments.find((a) => a.id === 'appt_a_n_treas_2728')
    expect(endedRow?.status).toBe('ended')
    expect(endedRow?.assigned_by_person_id).toBe('A_ADMIN')

    // Platform reviewer cannot read org A operations under RLS.
    const reviewerOps = await withPersonOrgTx(runtimePool, 'PLATFORM', 'A', async (tx) => {
      return (await tx.query('SELECT id FROM public.operations')).rows
    })
    expect(reviewerOps).toEqual([])
  })
})
