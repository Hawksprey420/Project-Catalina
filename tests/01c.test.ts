import type { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resetDatabase } from '../scripts/db-ops'
import {
  getAllowedActionsForRoles,
  isActionAllowedForRoles,
} from '../src/lib/authorization'
import { MANILA_CUTOFF_UTC } from '../src/lib/clock'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withPersonOrgTx,
} from '../src/lib/db'
import { escapeCsvCell } from '../src/lib/http'
import {
  createAppointment,
  createMembership,
  createTerm,
  exportOrganizationTreasurySummary,
  getOrganizationWorkspace,
  searchOrganizationMembers,
} from '../src/lib/organizations'
import { seed01C } from '../src/lib/seed-01c'

loadLocalEnvFile(process.cwd())

const TEST_DB = 'catalina_01a_test'

describe('01C authorization matrix, oracle hardening, and isolation', () => {
  let runtimePool: Pool
  const beforeCutoff = new Date(MANILA_CUTOFF_UTC.getTime() - 1) // 2027-06-30T15:59:59.999Z
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime()) // 2027-06-30T16:00:00.000Z

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01C({ database: TEST_DB })
    runtimePool = createRuntimePool(TEST_DB)
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  it('keeps non-owner FORCE RLS preflight clean under catalina_runtime', async () => {
    const report = await runPreflight(runtimePool)
    expect(report.current_user).toBe('catalina_runtime')
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('matches pure policy helpers to the documented role matrix', () => {
    expect(isActionAllowedForRoles('org:view_roster', ['member'])).toBe(false)
    expect(isActionAllowedForRoles('org:view_roster', ['member', 'activity_reviewer'])).toBe(false)
    expect(isActionAllowedForRoles('org:view_roster', ['member', 'collector'])).toBe(true)
    expect(isActionAllowedForRoles('org:search_roster', ['member', 'fee_officer'])).toBe(true)
    expect(isActionAllowedForRoles('org:export_treasury', ['member', 'org_admin'])).toBe(false)
    expect(isActionAllowedForRoles('org:export_treasury', ['member', 'treasurer'])).toBe(true)
    expect(isActionAllowedForRoles('org:manage_memberships', ['member', 'treasurer'])).toBe(false)
    expect(isActionAllowedForRoles('org:manage_memberships', ['member', 'org_admin'])).toBe(true)
    expect(getAllowedActionsForRoles(['member', 'activity_reviewer'])).not.toContain('org:view_roster')
    expect(getAllowedActionsForRoles(['member', 'activity_reviewer'])).not.toContain('org:search_roster')
    expect(getAllowedActionsForRoles(['member', 'activity_reviewer'])).not.toContain('org:export_treasury')
  })

  it('blocks raw-SQL boolean oracle probes against foreign actors and spoofed p_now under catalina_runtime', async () => {
    const beforeProbe = await withPersonOrgTx(
      runtimePool,
      'M',
      'A',
      async (tx) => {
        const res = await tx.query(
          `SELECT
             public.is_active_org_member('D', 'B') AS foreign_member,
             public.is_active_org_admin('B_ADMIN', 'B', $1::timestamptz) AS foreign_admin,
             public.is_platform_reviewer('PLATFORM') AS foreign_reviewer,
             public.is_org_member_any_status('D', 'B') AS foreign_any_status,
             public.is_visible_request_person('APPLICANT', 'PLATFORM') AS foreign_req_person,
             public.has_active_org_role('B', 'treasurer') AS foreign_role_b,
             public.has_active_officer_roster_access('B') AS foreign_roster_b,
             public.get_active_org_treasurer_person_id('B') AS foreign_treas_b,
             public.is_active_org_member('M', 'A') AS self_member_a,
             public.has_active_org_role('A', 'treasurer') AS self_treas_a,
             public.has_active_officer_roster_access('A') AS self_roster_a,
             public.get_active_org_treasurer_person_id('A') AS self_treas_id_a`,
          [beforeCutoff.toISOString()],
        )
        return res.rows[0]
      },
      beforeCutoff,
    )

    expect(beforeProbe.foreign_member).toBe(false)
    expect(beforeProbe.foreign_admin).toBe(false)
    expect(beforeProbe.foreign_reviewer).toBe(false)
    expect(beforeProbe.foreign_any_status).toBe(false)
    expect(beforeProbe.foreign_req_person).toBe(false)
    expect(beforeProbe.foreign_role_b).toBe(false)
    expect(beforeProbe.foreign_roster_b).toBe(false)
    expect(beforeProbe.foreign_treas_b).toBeNull()
    expect(beforeProbe.self_member_a).toBe(true)
    expect(beforeProbe.self_treas_a).toBe(true)
    expect(beforeProbe.self_roster_a).toBe(true)
    expect(beforeProbe.self_treas_id_a).toBe('M')

    // At cutoff, caller passing pre-cutoff p_now must NOT regain admin access via spoofing.
    const spoofProbe = await withPersonOrgTx(
      runtimePool,
      'A_ADMIN',
      'A',
      async (tx) => {
        const res = await tx.query(
          `SELECT
             public.is_active_org_admin('A_ADMIN', 'A', '2026-08-01T00:00:00.000Z'::timestamptz) AS admin_spoof_check,
             public.is_active_org_admin('B_ADMIN', 'B', '2026-08-01T00:00:00.000Z'::timestamptz) AS foreign_admin_spoof`,
        )
        return res.rows[0]
      },
      atCutoff,
    )
    expect(spoofProbe.admin_spoof_check).toBe(true) // A_ADMIN holds AY 2027-2028 term
    expect(spoofProbe.foreign_admin_spoof).toBe(false)

    // EXP_COL at cutoff passing historical p_now gets false for admin and roster checks.
    const expSpoof = await withPersonOrgTx(
      runtimePool,
      'EXP_COL',
      'A',
      async (tx) => {
        const res = await tx.query(
          `SELECT
             public.is_active_org_admin('A_ADMIN', 'A', '2026-08-01T00:00:00.000Z'::timestamptz) AS other_admin,
             public.has_active_officer_roster_access('A') AS exp_roster`,
        )
        return res.rows[0]
      },
      atCutoff,
    )
    expect(expSpoof.other_admin).toBe(false)
    expect(expSpoof.exp_roster).toBe(false)
  })

  it('restricts direct SQL SELECT on people, memberships, and appointments to own row for non-roster roles', async () => {
    const cases: Array<{ personId: string; orgId: string }> = [
      { personId: 'M', orgId: 'B' },
      { personId: 'B_TREAS', orgId: 'A' },
      { personId: 'ACT_REV', orgId: 'A' },
      { personId: 'B_ACT_REV', orgId: 'B' },
      { personId: 'EXP_COL', orgId: 'A' },
    ]

    for (const c of cases) {
      const visible = await withPersonOrgTx(
        runtimePool,
        c.personId,
        c.orgId,
        async (tx) => {
          const people = (await tx.query('SELECT id FROM public.people ORDER BY id')).rows.map(
            (r) => r.id as string,
          )
          const memberships = (
            await tx.query('SELECT person_id, org_id FROM public.memberships WHERE org_id = $1', [
              c.orgId,
            ])
          ).rows
          const appointments = (
            await tx.query(
              `SELECT m.person_id
               FROM public.appointments a
               JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
               WHERE a.org_id = $1`,
              [c.orgId],
            )
          ).rows.map((r) => r.person_id as string)
          return { people, memberships, appointments }
        },
        beforeCutoff,
      )

      expect(visible.people, `${c.personId} in ${c.orgId} people`).toEqual([c.personId])
      expect(
        visible.memberships.every((m) => m.person_id === c.personId),
        `${c.personId} in ${c.orgId} memberships`,
      ).toBe(true)
      expect(
        visible.appointments.every((pid) => pid === c.personId),
        `${c.personId} in ${c.orgId} appointments`,
      ).toBe(true)
    }

    // Active officers in Org A CAN see inactive member INACTIVE_A for historical attribution.
    const officerPeople = await withPersonOrgTx(
      runtimePool,
      'M',
      'A',
      async (tx) => {
        return (await tx.query('SELECT id FROM public.people ORDER BY id')).rows.map(
          (r) => r.id as string,
        )
      },
      beforeCutoff,
    )
    expect(officerPeople).toContain('INACTIVE_A')
    expect(officerPeople).not.toContain('D')
    expect(officerPeople).not.toContain('B_ADMIN')
  })

  it('scopes getOrganizationWorkspace between officer_roster and member_self and blocks inactive members', async () => {
    // Officer roster view for M in A
    const mA = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(mA.viewScope).toBe('officer_roster')
    expect(mA.effectiveRoles).toEqual(['member', 'treasurer'])
    expect(mA.allowedActions).toContain('org:export_treasury')
    expect(mA.totals).not.toBeNull()
    expect(mA.totals?.inactiveMembers).toBe(1)
    expect(mA.memberships.length).toBeGreaterThan(1)

    // Member self view for M in B (zero peer emails, zero roster totals)
    const mB = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'M',
      orgId: 'B',
      now: beforeCutoff,
    })
    expect(mB.viewScope).toBe('member_self')
    expect(mB.effectiveRoles).toEqual(['member'])
    expect(mB.totals).toBeNull()
    expect(mB.memberships.map((m) => m.person_id)).toEqual(['M'])
    expect(mB.appointments).toEqual([])
    expect(mB.activeTreasurerPersonId).toBe('B_TREAS')

    // Activity reviewer gets member_self only (zero roster/search/export inheritance)
    const actRev = await getOrganizationWorkspace({
      pool: runtimePool,
      personId: 'ACT_REV',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(actRev.viewScope).toBe('member_self')
    expect(actRev.effectiveRoles).toEqual(['activity_reviewer', 'member'].sort((a, b) =>
      a === 'member' ? -1 : b === 'member' ? 1 : a.localeCompare(b),
    ))
    expect(actRev.totals).toBeNull()
    expect(actRev.memberships.map((m) => m.person_id)).toEqual(['ACT_REV'])

    // Inactive member with an active-status collector appointment is denied everywhere
    for (const [personId, orgId] of [
      ['INACTIVE_A', 'A'],
      ['INACTIVE_B', 'B'],
    ] as const) {
      await expect(
        getOrganizationWorkspace({ pool: runtimePool, personId, orgId, now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403, message: 'Access denied for this organization action' })
      await expect(
        searchOrganizationMembers({ pool: runtimePool, personId, orgId, query: '', now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
      await expect(
        exportOrganizationTreasurySummary({ pool: runtimePool, personId, orgId, now: beforeCutoff }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    }
  })

  it('pairs allow and deny checks across roster search, treasury export, and admin actions with LIKE and CSV escaping', async () => {
    // Search: officer allowed, LIKE wildcards escaped so '%' does not dump unintended rows
    const officerSearchAll = await searchOrganizationMembers({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      query: '',
      now: beforeCutoff,
    })
    expect(officerSearchAll.count).toBeGreaterThan(1)
    expect(officerSearchAll.results.every((r) => r.org_id === 'A')).toBe(true)

    const foreignSearch = await searchOrganizationMembers({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      query: 'treas-b@synthetic.test',
      now: beforeCutoff,
    })
    expect(foreignSearch.count).toBe(0)

    const wildcardLiteral = await searchOrganizationMembers({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      query: '%',
      now: beforeCutoff,
    })
    expect(wildcardLiteral.count).toBe(0)

    const underscoreLiteral = await searchOrganizationMembers({
      pool: runtimePool,
      personId: 'C',
      orgId: 'A',
      query: 'mem_a_m',
      now: beforeCutoff,
    })
    expect(underscoreLiteral.results.map((r) => r.person_id)).toEqual(['M'])

    // Search denied for member, activity_reviewer, expired collector, foreign officer, platform, unrelated
    for (const denied of [
      ['M', 'B'],
      ['ACT_REV', 'A'],
      ['EXP_COL', 'A'],
      ['D', 'A'],
      ['PLATFORM', 'A'],
      ['UNRELATED', 'A'],
    ] as const) {
      await expect(
        searchOrganizationMembers({
          pool: runtimePool,
          personId: denied[0],
          orgId: denied[1],
          query: '',
          now: beforeCutoff,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    }

    // Export: active treasurer allowed; everyone else denied (including org_admin, collector, fee_officer, activity_reviewer, and M at cutoff)
    const exportA = await exportOrganizationTreasurySummary({
      pool: runtimePool,
      personId: 'M',
      orgId: 'A',
      now: beforeCutoff,
    })
    expect(exportA.orgId).toBe('A')
    expect(exportA.csv).toContain('record_type,org_id,org_name')
    expect(exportA.csv).toContain('Synthetic Phase 01C treasury scope summary only')
    expect(exportA.csv).not.toContain('treas-b@synthetic.test')

    for (const denied of [
      ['M', 'B', beforeCutoff],
      ['M', 'A', atCutoff],
      ['A_ADMIN', 'A', beforeCutoff],
      ['C', 'A', beforeCutoff],
      ['F', 'A', beforeCutoff],
      ['ACT_REV', 'A', beforeCutoff],
      ['EXP_COL', 'A', beforeCutoff],
      ['B_TREAS', 'A', beforeCutoff],
      ['PLATFORM', 'A', beforeCutoff],
      ['UNRELATED', 'A', beforeCutoff],
      ['PLATFORM', 'ORG_NONEXISTENT', beforeCutoff],
    ] as const) {
      await expect(
        exportOrganizationTreasurySummary({
          pool: runtimePool,
          personId: denied[0],
          orgId: denied[1],
          now: denied[2],
        }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Access denied for this organization action',
      })
    }

    // Successor N gains export at exact cutoff
    const exportN = await exportOrganizationTreasurySummary({
      pool: runtimePool,
      personId: 'N',
      orgId: 'A',
      now: atCutoff,
    })
    expect(exportN.orgId).toBe('A')

    // Admin actions denied for non-admins holding other active roles
    await expect(
      createMembership({
        pool: runtimePool,
        actorPersonId: 'ACT_REV',
        orgId: 'A',
        targetPersonId: 'UNRELATED',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    await expect(
      createTerm({
        pool: runtimePool,
        actorPersonId: 'C',
        orgId: 'A',
        label: 'Denied',
        startsAt: '2029-06-30T16:00:00.000Z',
        endsAt: '2030-06-30T16:00:00.000Z',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
    await expect(
      createAppointment({
        pool: runtimePool,
        actorPersonId: 'F',
        orgId: 'A',
        membershipId: 'mem_a_f',
        termId: 'term_a_2627',
        role: 'collector',
        now: beforeCutoff,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })

    // CSV formula-injection neutralization
    expect(escapeCsvCell('=1+1')).toBe("'=1+1")
    expect(escapeCsvCell('+cmd')).toBe("'+cmd")
    expect(escapeCsvCell('-2+3')).toBe("'-2+3")
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(escapeCsvCell('safe, "quoted"')).toBe('"safe, ""quoted"""')
  })
})
