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
  withPersonTx,
} from '../../src/lib/db'
import { assertNonEmptyEnv } from '../../src/lib/db-guard'
import {
  AppError,
  createAppointment,
  createMembership,
  createTerm,
  decideOrganizationRequest,
  endAppointment,
  exportOrganizationTreasurySummary,
  getOrganizationWorkspace,
  searchOrganizationMembers,
  submitOrganizationRequest,
} from '../../src/lib/organizations'
import { seed01C } from '../../src/lib/seed-01c'
import { getSessionContextForPerson, type SessionPerson } from '../../src/lib/session'

loadLocalEnvFile(process.cwd())

const TEST_DB = 'catalina_01a_test'

const UNIFORM_DENY = {
  code: 'FORBIDDEN',
  status: 403,
  message: 'Access denied for this organization action',
} as const

const ORG_B_ONLY_MARKERS = [
  'admin-b@synthetic.test',
  'treas-b@synthetic.test',
  'd@synthetic.test',
  'fb@synthetic.test',
  'act-rev-b@synthetic.test',
  'inactive-b@synthetic.test',
  'mem_b_',
  'term_b_',
  'appt_b_',
] as const

const ORG_A_ONLY_MARKERS = [
  'admin-a@synthetic.test',
  'c@synthetic.test',
  'f@synthetic.test',
  'n@synthetic.test',
  'expired-c@synthetic.test',
  'act-rev-a@synthetic.test',
  'inactive-a@synthetic.test',
  'mem_a_',
  'term_a_',
  'appt_a_',
] as const

const ORG_A_PEER_EMAILS_EXCEPT_M = [
  'admin-a@synthetic.test',
  'c@synthetic.test',
  'f@synthetic.test',
  'n@synthetic.test',
  'expired-c@synthetic.test',
  'act-rev-a@synthetic.test',
  'inactive-a@synthetic.test',
] as const

const ORG_B_PEER_EMAILS_EXCEPT_M = [
  'admin-b@synthetic.test',
  'treas-b@synthetic.test',
  'd@synthetic.test',
  'fb@synthetic.test',
  'act-rev-b@synthetic.test',
  'inactive-b@synthetic.test',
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

interface ProtectedCounts {
  organizations: number
  people: number
  memberships: number
  terms: number
  appointments: number
  organization_requests: number
  organization_request_audit: number
  collectors: number
  operations: number
}

async function snapshotProtectedCounts(): Promise<ProtectedCounts> {
  return withMigrator(async (m) => {
    const res = await m.query(`
      SELECT
        (SELECT count(*)::int FROM public.organizations) AS organizations,
        (SELECT count(*)::int FROM public.people) AS people,
        (SELECT count(*)::int FROM public.memberships) AS memberships,
        (SELECT count(*)::int FROM public.terms) AS terms,
        (SELECT count(*)::int FROM public.appointments) AS appointments,
        (SELECT count(*)::int FROM public.organization_requests) AS organization_requests,
        (SELECT count(*)::int FROM public.organization_request_audit) AS organization_request_audit,
        (SELECT count(*)::int FROM public.collectors) AS collectors,
        (SELECT count(*)::int FROM public.operations) AS operations
    `)
    return res.rows[0] as ProtectedCounts
  })
}

async function expectUniformDeny(
  promise: Promise<unknown>,
  label: string,
  forbiddenSubstrings: readonly string[] = [],
): Promise<AppError> {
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
  const serialized = JSON.stringify({ code: err.code, status: err.status, message: err.message })
  for (const needle of forbiddenSubstrings) {
    expect(serialized, `${label} must not leak ${needle}`).not.toContain(needle)
  }
  return err
}

function expectNoMarkers(payload: unknown, markers: readonly string[], label: string): void {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload)
  for (const marker of markers) {
    expect(serialized, `${label} must not contain ${marker}`).not.toContain(marker)
  }
}

describe('01C Independent Acceptance Suite', () => {
  let runtimePool: Pool

  const beforeCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() - 1) // 2027-06-30T15:59:59.999Z
  const atCutoff = new Date(MANILA_CUTOFF_UTC.getTime()) // 2027-06-30T16:00:00.000Z
  const afterCutoffMs = new Date(MANILA_CUTOFF_UTC.getTime() + 1) // 2027-06-30T16:00:00.001Z

  beforeAll(async () => {
    await resetDatabase(TEST_DB)
    await seed01C({ database: TEST_DB, includeSuccessorN: false })
    runtimePool = createRuntimePool(TEST_DB)
  })

  afterAll(async () => {
    await runtimePool?.end()
  })

  it('0. maintains safe runtime preflight posture (catalina_runtime, non-owner, FORCE RLS)', async () => {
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
  })

  describe('1. Exact Manila midnight cutoff and vacancy variant', () => {
    it('denies both M and N at cutoff when successor N is vacant, then enables N once seeded', async () => {
      const countsBefore = await snapshotProtectedCounts()

      const adminViewVacant = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'A_ADMIN',
        orgId: 'A',
        now: atCutoff,
      })
      expect(adminViewVacant.treasurerStatus).toBe('vacant')
      expect(adminViewVacant.activeTreasurerPersonId).toBeNull()

      for (const actor of ['M', 'N'] as const) {
        const ws = await getOrganizationWorkspace({
          pool: runtimePool,
          personId: actor,
          orgId: 'A',
          now: atCutoff,
        })
        expect(ws.viewScope, `${actor} vacant viewScope`).toBe('member_self')
        expect(ws.effectiveRoles, `${actor} vacant roles`).toEqual(['member'])
        expect(ws.treasurerStatus).toBe('vacant')
        expect(ws.activeTreasurerPersonId).toBeNull()
        expect(ws.totals).toBeNull()
        expect(ws.memberships.map((m) => m.person_id)).toEqual([actor])

        await expectUniformDeny(
          searchOrganizationMembers({
            pool: runtimePool,
            personId: actor,
            orgId: 'A',
            query: '',
            now: atCutoff,
          }),
          `${actor} vacant search at cutoff`,
        )
        await expectUniformDeny(
          exportOrganizationTreasurySummary({
            pool: runtimePool,
            personId: actor,
            orgId: 'A',
            now: atCutoff,
          }),
          `${actor} vacant export at cutoff`,
        )
      }

      expect(await snapshotProtectedCounts()).toEqual(countsBefore)

      // Idempotently add successor N for the remaining tests.
      await seed01C({ database: TEST_DB, includeSuccessorN: true })
      const adminViewAssigned = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'A_ADMIN',
        orgId: 'A',
        now: atCutoff,
      })
      expect(adminViewAssigned.treasurerStatus).toBe('assigned')
      expect(adminViewAssigned.activeTreasurerPersonId).toBe('N')
    })

    it('enforces half-open cutoff [starts_at, ends_at) across 15:59:59.999Z, 16:00:00.000Z, and 16:00:00.001Z', async () => {
      // Pre-cutoff session snapshot simulates an already-open privileged tab for M.
      const mTabBefore = await getSessionContextForPerson({
        pool: runtimePool,
        person: await getPerson('M'),
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(mTabBefore.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      // 2027-06-30T15:59:59.999Z: M allowed roster/search/export; N is member_self only.
      const mBeforeWs = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(mBeforeWs.viewScope).toBe('officer_roster')
      expect(mBeforeWs.effectiveRoles).toEqual(['member', 'treasurer'])
      expect(mBeforeWs.treasurerStatus).toBe('assigned')
      expect(mBeforeWs.activeTreasurerPersonId).toBe('M')
      expect(mBeforeWs.totals).not.toBeNull()
      expect(mBeforeWs.memberships.length).toBeGreaterThan(1)

      const mBeforeSearch = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        query: '',
        now: beforeCutoffMs,
      })
      expect(mBeforeSearch.count).toBeGreaterThan(1)
      expect(mBeforeSearch.results.every((r) => r.org_id === 'A')).toBe(true)

      const mBeforeExport = await exportOrganizationTreasurySummary({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(mBeforeExport.orgId).toBe('A')
      expectNoMarkers(mBeforeExport.csv, ORG_B_ONLY_MARKERS, 'M pre-cutoff export A')

      const nBeforeWs = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'N',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(nBeforeWs.viewScope).toBe('member_self')
      expect(nBeforeWs.effectiveRoles).toEqual(['member'])
      expect(nBeforeWs.totals).toBeNull()
      expect(nBeforeWs.memberships.map((m) => m.person_id)).toEqual(['N'])
      expect(nBeforeWs.appointments.every((a) => a.active_now === false)).toBe(true)
      expect(nBeforeWs.activeTreasurerPersonId).toBe('M')
      await expectUniformDeny(
        searchOrganizationMembers({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          query: '',
          now: beforeCutoffMs,
        }),
        'N pre-cutoff search A',
      )
      await expectUniformDeny(
        exportOrganizationTreasurySummary({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          now: beforeCutoffMs,
        }),
        'N pre-cutoff export A',
      )

      const countsBeforeDenied = await snapshotProtectedCounts()

      // Exact cutoff (16:00:00.000Z) and 1ms after (16:00:00.001Z):
      // M loses all privileged actions immediately; N gains roster/search/export.
      for (const [label, instant] of [
        ['atCutoff', atCutoff],
        ['afterCutoffMs', afterCutoffMs],
      ] as const) {
        const mWs = await getOrganizationWorkspace({
          pool: runtimePool,
          personId: 'M',
          orgId: 'A',
          now: instant,
        })
        expect(mWs.viewScope, `M ${label} viewScope`).toBe('member_self')
        expect(mWs.effectiveRoles, `M ${label} roles`).toEqual(['member'])
        expect(mWs.allowedActions, `M ${label} no roster`).not.toContain('org:view_roster')
        expect(mWs.allowedActions, `M ${label} no search`).not.toContain('org:search_roster')
        expect(mWs.allowedActions, `M ${label} no export`).not.toContain('org:export_treasury')
        expect(mWs.totals, `M ${label} totals`).toBeNull()
        expect(mWs.memberships.map((m) => m.person_id), `M ${label} memberships`).toEqual(['M'])
        expect(mWs.appointments.every((a) => a.active_now === false), `M ${label} appts`).toBe(true)
        expect(mWs.treasurerStatus).toBe('assigned')
        expect(mWs.activeTreasurerPersonId).toBe('N')
        expectNoMarkers(mWs, ORG_A_PEER_EMAILS_EXCEPT_M, `M ${label} workspace`)

        // Replaying deferred actions from the pre-cutoff open tab fails uniformly.
        await expectUniformDeny(
          searchOrganizationMembers({
            pool: runtimePool,
            personId: 'M',
            orgId: 'A',
            query: '',
            now: instant,
          }),
          `M ${label} deferred search`,
          ORG_A_PEER_EMAILS_EXCEPT_M,
        )
        await expectUniformDeny(
          exportOrganizationTreasurySummary({
            pool: runtimePool,
            personId: 'M',
            orgId: 'A',
            now: instant,
          }),
          `M ${label} deferred export`,
          ORG_A_PEER_EMAILS_EXCEPT_M,
        )

        const mCtxNow = await getSessionContextForPerson({
          pool: runtimePool,
          person: await getPerson('M'),
          orgSelector: 'A',
          now: instant,
        })
        expect(mCtxNow.activeOrg?.effectiveRoles).toEqual(['member'])

        const nWs = await getOrganizationWorkspace({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          now: instant,
        })
        expect(nWs.viewScope, `N ${label} viewScope`).toBe('officer_roster')
        expect(nWs.effectiveRoles, `N ${label} roles`).toEqual(['member', 'treasurer'])
        expect(nWs.treasurerStatus).toBe('assigned')
        expect(nWs.activeTreasurerPersonId).toBe('N')
        expect(nWs.totals).not.toBeNull()
        expect(nWs.memberships.length).toBeGreaterThan(1)
        expect(nWs.appointments.some((a) => a.person_id === 'N' && a.role === 'treasurer' && a.active_now)).toBe(true)

        const nSearch = await searchOrganizationMembers({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          query: '',
          now: instant,
        })
        expect(nSearch.count).toBeGreaterThan(1)
        expect(nSearch.results.every((r) => r.org_id === 'A')).toBe(true)

        const nExport = await exportOrganizationTreasurySummary({
          pool: runtimePool,
          personId: 'N',
          orgId: 'A',
          now: instant,
        })
        expect(nExport.orgId).toBe('A')
        expect(nExport.csv).toContain('treasurer:N')
        expect(nExport.csv).not.toContain('treasurer:M')
        expectNoMarkers(nExport.csv, ORG_B_ONLY_MARKERS, `N ${label} export`)
      }

      expect(await snapshotProtectedCounts()).toEqual(countsBeforeDenied)
    })
  })

  describe('2. Paired allow/deny matrix and anti-existence oracle', () => {
    it('enforces the full role matrix against fixed Org A and Org B records with uniform denials and zero mutations', async () => {
      const countsBefore = await snapshotProtectedCounts()

      type MatrixRow = {
        label: string
        personId: string
        orgId: string
        now: Date
        workspace: 'officer_roster' | 'member_self' | 'deny'
        search: boolean
        exportTreasury: boolean
        manageOrg: boolean
        expectedRoles?: readonly string[]
      }

      const matrix: MatrixRow[] = [
        // Org A fixed target
        {
          label: 'org_admin (A_ADMIN -> A)',
          personId: 'A_ADMIN',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'officer_roster',
          search: true,
          exportTreasury: false,
          manageOrg: true,
          expectedRoles: ['member', 'org_admin'],
        },
        {
          label: 'treasurer (M -> A before cutoff)',
          personId: 'M',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'officer_roster',
          search: true,
          exportTreasury: true,
          manageOrg: false,
          expectedRoles: ['member', 'treasurer'],
        },
        {
          label: 'collector (C -> A)',
          personId: 'C',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'officer_roster',
          search: true,
          exportTreasury: false,
          manageOrg: false,
          expectedRoles: ['member', 'collector'],
        },
        {
          label: 'fee_officer (F -> A)',
          personId: 'F',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'officer_roster',
          search: true,
          exportTreasury: false,
          manageOrg: false,
          expectedRoles: ['member', 'fee_officer'],
        },
        {
          label: 'activity_reviewer (ACT_REV -> A)',
          personId: 'ACT_REV',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'member_self',
          search: false,
          exportTreasury: false,
          manageOrg: false,
          expectedRoles: ['member', 'activity_reviewer'],
        },
        {
          label: 'expired_officer (EXP_COL -> A)',
          personId: 'EXP_COL',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'member_self',
          search: false,
          exportTreasury: false,
          manageOrg: false,
          expectedRoles: ['member'],
        },
        {
          label: 'inactive_member with unexpired collector appt (INACTIVE_A -> A)',
          personId: 'INACTIVE_A',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'platform_reviewer (PLATFORM -> A)',
          personId: 'PLATFORM',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'unrelated (UNRELATED -> A)',
          personId: 'UNRELATED',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'foreign treasurer (B_TREAS -> A, before membership)',
          personId: 'B_TREAS',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'foreign activity_reviewer (B_ACT_REV -> A)',
          personId: 'B_ACT_REV',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'foreign collector (D -> A)',
          personId: 'D',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'foreign fee_officer (FB -> A)',
          personId: 'FB',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'foreign org_admin (B_ADMIN -> A)',
          personId: 'B_ADMIN',
          orgId: 'A',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        // Org B fixed target checks (symmetry + B_ACT_REV + INACTIVE_B)
        {
          label: 'ordinary member (M -> B)',
          personId: 'M',
          orgId: 'B',
          now: beforeCutoffMs,
          workspace: 'member_self',
          search: false,
          exportTreasury: false,
          manageOrg: false,
          expectedRoles: ['member'],
        },
        {
          label: 'activity_reviewer B (B_ACT_REV -> B)',
          personId: 'B_ACT_REV',
          orgId: 'B',
          now: beforeCutoffMs,
          workspace: 'member_self',
          search: false,
          exportTreasury: false,
          manageOrg: false,
          expectedRoles: ['member', 'activity_reviewer'],
        },
        {
          label: 'inactive_member B with unexpired collector appt (INACTIVE_B -> B)',
          personId: 'INACTIVE_B',
          orgId: 'B',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
        {
          label: 'foreign activity_reviewer A (ACT_REV -> B)',
          personId: 'ACT_REV',
          orgId: 'B',
          now: beforeCutoffMs,
          workspace: 'deny',
          search: false,
          exportTreasury: false,
          manageOrg: false,
        },
      ]

      for (const row of matrix) {
        const foreignMarkers = row.orgId === 'A' ? ORG_B_ONLY_MARKERS : ORG_A_ONLY_MARKERS

        if (row.workspace === 'deny') {
          await expectUniformDeny(
            getOrganizationWorkspace({
              pool: runtimePool,
              personId: row.personId,
              orgId: row.orgId,
              now: row.now,
            }),
            `${row.label} workspace`,
            [...ORG_A_ONLY_MARKERS, ...ORG_B_ONLY_MARKERS],
          )
        } else {
          const ws = await getOrganizationWorkspace({
            pool: runtimePool,
            personId: row.personId,
            orgId: row.orgId,
            now: row.now,
          })
          expect(ws.viewScope, `${row.label} viewScope`).toBe(row.workspace)
          if (row.expectedRoles) {
            expect(ws.effectiveRoles, `${row.label} roles`).toEqual(row.expectedRoles)
          }
          expectNoMarkers(ws, foreignMarkers, `${row.label} workspace foreign leak`)
          if (row.workspace === 'member_self') {
            expect(ws.totals, `${row.label} member_self totals`).toBeNull()
            expect(ws.memberships.map((m) => m.person_id), `${row.label} self row only`).toEqual([
              row.personId,
            ])
            expect(
              ws.appointments.every((a) => a.person_id === row.personId),
              `${row.label} self appointments only`,
            ).toBe(true)
          } else {
            expect(ws.totals, `${row.label} officer totals`).not.toBeNull()
            expect(ws.memberships.every((m) => m.org_id === row.orgId)).toBe(true)
          }
        }

        if (row.search) {
          const sr = await searchOrganizationMembers({
            pool: runtimePool,
            personId: row.personId,
            orgId: row.orgId,
            query: '',
            now: row.now,
          })
          expect(sr.results.every((r) => r.org_id === row.orgId), `${row.label} search scope`).toBe(
            true,
          )
          expectNoMarkers(sr, foreignMarkers, `${row.label} search foreign leak`)
        } else {
          await expectUniformDeny(
            searchOrganizationMembers({
              pool: runtimePool,
              personId: row.personId,
              orgId: row.orgId,
              query: '',
              now: row.now,
            }),
            `${row.label} search`,
            [...ORG_A_ONLY_MARKERS, ...ORG_B_ONLY_MARKERS],
          )
        }

        if (row.exportTreasury) {
          const exp = await exportOrganizationTreasurySummary({
            pool: runtimePool,
            personId: row.personId,
            orgId: row.orgId,
            now: row.now,
          })
          expect(exp.orgId, `${row.label} export orgId`).toBe(row.orgId)
          expectNoMarkers(exp.csv, foreignMarkers, `${row.label} export foreign leak`)
        } else {
          await expectUniformDeny(
            exportOrganizationTreasurySummary({
              pool: runtimePool,
              personId: row.personId,
              orgId: row.orgId,
              now: row.now,
            }),
            `${row.label} export`,
            [...ORG_A_ONLY_MARKERS, ...ORG_B_ONLY_MARKERS],
          )
        }

        if (!row.manageOrg) {
          await expectUniformDeny(
            createMembership({
              pool: runtimePool,
              actorPersonId: row.personId,
              orgId: row.orgId,
              targetPersonId: 'UNRELATED',
              now: row.now,
            }),
            `${row.label} createMembership`,
          )
          await expectUniformDeny(
            createTerm({
              pool: runtimePool,
              actorPersonId: row.personId,
              orgId: row.orgId,
              label: 'Unauthorized Term',
              startsAt: '2029-06-30T16:00:00.000Z',
              endsAt: '2030-06-30T16:00:00.000Z',
              now: row.now,
            }),
            `${row.label} createTerm`,
          )
          await expectUniformDeny(
            createAppointment({
              pool: runtimePool,
              actorPersonId: row.personId,
              orgId: row.orgId,
              membershipId: row.orgId === 'A' ? 'mem_a_m' : 'mem_b_m',
              termId: row.orgId === 'A' ? 'term_a_2627' : 'term_b_2627',
              role: 'collector',
              now: row.now,
            }),
            `${row.label} createAppointment`,
          )
          await expectUniformDeny(
            endAppointment({
              pool: runtimePool,
              actorPersonId: row.personId,
              orgId: row.orgId,
              appointmentId: row.orgId === 'A' ? 'appt_a_c_col_2627' : 'appt_b_d_col_2627',
              now: row.now,
            }),
            `${row.label} endAppointment`,
          )
        }
      }

      expect(await snapshotProtectedCounts()).toEqual(countsBefore)
    })

    it('returns identical uniform FORBIDDEN errors for non-existent org IDs as for existing forbidden org IDs', async () => {
      const probeActors = ['M', 'A_ADMIN', 'PLATFORM', 'UNRELATED', 'INACTIVE_A', 'ACT_REV', 'EXP_COL'] as const
      const countsBefore = await snapshotProtectedCounts()

      for (const actor of probeActors) {
        // M is an active member of both A and B, so ws is allowed (member_self) on B;
        // search/export remain forbidden on B. Other actors have a real forbidden org.
        const realForbiddenOrg = actor === 'PLATFORM' || actor === 'UNRELATED' ? 'A' : 'B'

        if (actor !== 'M') {
          const errRealWs = await expectUniformDeny(
            getOrganizationWorkspace({
              pool: runtimePool,
              personId: actor,
              orgId: realForbiddenOrg,
              now: beforeCutoffMs,
            }),
            `${actor} real forbidden ws`,
          )
          const errMissingWs = await expectUniformDeny(
            getOrganizationWorkspace({
              pool: runtimePool,
              personId: actor,
              orgId: 'ORG_DOES_NOT_EXIST',
              now: beforeCutoffMs,
            }),
            `${actor} missing org ws`,
          )
          expect({ code: errMissingWs.code, status: errMissingWs.status, message: errMissingWs.message }).toEqual({
            code: errRealWs.code,
            status: errRealWs.status,
            message: errRealWs.message,
          })
        } else {
          await expectUniformDeny(
            getOrganizationWorkspace({
              pool: runtimePool,
              personId: actor,
              orgId: 'ORG_DOES_NOT_EXIST',
              now: beforeCutoffMs,
            }),
            'M missing org ws',
          )
        }

        const errRealSearch = await expectUniformDeny(
          searchOrganizationMembers({
            pool: runtimePool,
            personId: actor,
            orgId: realForbiddenOrg,
            query: '',
            now: beforeCutoffMs,
          }),
          `${actor} real forbidden search`,
        )
        const errMissingSearch = await expectUniformDeny(
          searchOrganizationMembers({
            pool: runtimePool,
            personId: actor,
            orgId: 'ORG_DOES_NOT_EXIST',
            query: '',
            now: beforeCutoffMs,
          }),
          `${actor} missing org search`,
        )
        expect({ code: errMissingSearch.code, status: errMissingSearch.status, message: errMissingSearch.message }).toEqual({
          code: errRealSearch.code,
          status: errRealSearch.status,
          message: errRealSearch.message,
        })

        const errRealExport = await expectUniformDeny(
          exportOrganizationTreasurySummary({
            pool: runtimePool,
            personId: actor,
            orgId: realForbiddenOrg,
            now: beforeCutoffMs,
          }),
          `${actor} real forbidden export`,
        )
        const errMissingExport = await expectUniformDeny(
          exportOrganizationTreasurySummary({
            pool: runtimePool,
            personId: actor,
            orgId: 'ORG_DOES_NOT_EXIST',
            now: beforeCutoffMs,
          }),
          `${actor} missing org export`,
        )
        expect({ code: errMissingExport.code, status: errMissingExport.status, message: errMissingExport.message }).toEqual({
          code: errRealExport.code,
          status: errRealExport.status,
          message: errRealExport.message,
        })
      }

      expect(await snapshotProtectedCounts()).toEqual(countsBefore)
    })
  })

  describe('3. Full bidirectional ORG-01 (A->B->A and reversed B->A->B)', () => {
    it('isolates M in A -> B -> A across workspace, search, and export with zero role or data bleed', async () => {
      const mPerson = await getPerson('M')
      const countsBefore = await snapshotProtectedCounts()

      // Step 1: M in A (treasurer + officer_roster)
      const ctxA1 = await getSessionContextForPerson({
        pool: runtimePool,
        person: mPerson,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(ctxA1.activeOrg?.orgId).toBe('A')
      expect(ctxA1.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      const wsA1 = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(wsA1.viewScope).toBe('officer_roster')
      expect(wsA1.effectiveRoles).toEqual(['member', 'treasurer'])
      expect(wsA1.totals).not.toBeNull()
      expectNoMarkers(wsA1, ORG_B_ONLY_MARKERS, 'M wsA1')

      const searchA1 = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        query: '',
        now: beforeCutoffMs,
      })
      expect(searchA1.count).toBeGreaterThan(1)
      expect(searchA1.results.every((r) => r.org_id === 'A')).toBe(true)
      expectNoMarkers(searchA1, ORG_B_ONLY_MARKERS, 'M searchA1')

      const foreignLookupA1 = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        query: 'treas-b@synthetic.test',
        now: beforeCutoffMs,
      })
      expect(foreignLookupA1.count).toBe(0)

      const exportA1 = await exportOrganizationTreasurySummary({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(exportA1.orgId).toBe('A')
      expect(exportA1.csv).toContain('treasurer:M')
      expectNoMarkers(exportA1.csv, ORG_B_ONLY_MARKERS, 'M exportA1')

      // Step 2: Switch M -> B (ordinary member_self only; search & export denied)
      const ctxB = await getSessionContextForPerson({
        pool: runtimePool,
        person: mPerson,
        orgSelector: 'B',
        now: beforeCutoffMs,
      })
      expect(ctxB.activeOrg?.orgId).toBe('B')
      expect(ctxB.activeOrg?.effectiveRoles).toEqual(['member'])

      const wsB = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'M',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(wsB.viewScope).toBe('member_self')
      expect(wsB.effectiveRoles).toEqual(['member'])
      expect(wsB.totals).toBeNull()
      expect(wsB.memberships.map((m) => m.person_id)).toEqual(['M'])
      expect(wsB.appointments).toEqual([])
      expect(wsB.treasurerStatus).toBe('assigned')
      expect(wsB.activeTreasurerPersonId).toBe('B_TREAS')
      expectNoMarkers(wsB, ORG_B_PEER_EMAILS_EXCEPT_M, 'M wsB peer emails')

      await expectUniformDeny(
        searchOrganizationMembers({
          pool: runtimePool,
          personId: 'M',
          orgId: 'B',
          query: '',
          now: beforeCutoffMs,
        }),
        'M search B',
        ORG_B_PEER_EMAILS_EXCEPT_M,
      )
      await expectUniformDeny(
        exportOrganizationTreasurySummary({
          pool: runtimePool,
          personId: 'M',
          orgId: 'B',
          now: beforeCutoffMs,
        }),
        'M export B',
        ORG_B_PEER_EMAILS_EXCEPT_M,
      )

      // Step 3: Switch M back B -> A (treasurer privileges restored while before cutoff)
      const ctxA2 = await getSessionContextForPerson({
        pool: runtimePool,
        person: mPerson,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(ctxA2.activeOrg?.orgId).toBe('A')
      expect(ctxA2.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      const wsA2 = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(wsA2.viewScope).toBe('officer_roster')
      expect(wsA2.effectiveRoles).toEqual(['member', 'treasurer'])

      const searchA2 = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        query: 'mem_a_m',
        now: beforeCutoffMs,
      })
      expect(searchA2.results.map((r) => r.person_id)).toEqual(['M'])

      const exportA2 = await exportOrganizationTreasurySummary({
        pool: runtimePool,
        personId: 'M',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(exportA2.orgId).toBe('A')
      expectNoMarkers(exportA2.csv, ORG_B_ONLY_MARKERS, 'M exportA2')

      expect(await snapshotProtectedCounts()).toEqual(countsBefore)
    })

    it('isolates reversed B_TREAS (given ordinary membership in A) in B -> A -> B across workspace, search, and export', async () => {
      // Grant ordinary active membership in Org A to B_TREAS with zero appointments in A.
      await createMembership({
        pool: runtimePool,
        actorPersonId: 'A_ADMIN',
        orgId: 'A',
        targetPersonId: 'B_TREAS',
        now: beforeCutoffMs,
      })

      await withMigrator(async (m) => {
        const people = await m.query("SELECT id FROM public.people WHERE id = 'B_TREAS'")
        expect(people.rowCount).toBe(1)
        const apptsInA = await m.query(
          `SELECT a.id
           FROM public.appointments a
           JOIN public.memberships mem ON mem.id = a.membership_id AND mem.org_id = a.org_id
           WHERE a.org_id = 'A' AND mem.person_id = 'B_TREAS'`,
        )
        expect(apptsInA.rowCount).toBe(0)
      })

      const countsAfterGrant = await snapshotProtectedCounts()
      const bTreasPerson = await getPerson('B_TREAS')

      // Step 1: B_TREAS in B (treasurer + officer_roster)
      const ctxB1 = await getSessionContextForPerson({
        pool: runtimePool,
        person: bTreasPerson,
        orgSelector: 'B',
        now: beforeCutoffMs,
      })
      expect(ctxB1.activeOrg?.orgId).toBe('B')
      expect(ctxB1.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      const wsB1 = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(wsB1.viewScope).toBe('officer_roster')
      expect(wsB1.effectiveRoles).toEqual(['member', 'treasurer'])
      expect(wsB1.totals).not.toBeNull()
      expectNoMarkers(wsB1, ORG_A_ONLY_MARKERS, 'B_TREAS wsB1')

      const searchB1 = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        query: '',
        now: beforeCutoffMs,
      })
      expect(searchB1.count).toBeGreaterThan(1)
      expect(searchB1.results.every((r) => r.org_id === 'B')).toBe(true)
      expectNoMarkers(searchB1, ORG_A_ONLY_MARKERS, 'B_TREAS searchB1')

      const foreignLookupB1 = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        query: 'admin-a@synthetic.test',
        now: beforeCutoffMs,
      })
      expect(foreignLookupB1.count).toBe(0)

      const exportB1 = await exportOrganizationTreasurySummary({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(exportB1.orgId).toBe('B')
      expect(exportB1.csv).toContain('treasurer:B_TREAS')
      expectNoMarkers(exportB1.csv, ORG_A_ONLY_MARKERS, 'B_TREAS exportB1')

      // Step 2: Switch B_TREAS -> A (ordinary member_self only; search & export denied)
      const ctxA = await getSessionContextForPerson({
        pool: runtimePool,
        person: bTreasPerson,
        orgSelector: 'A',
        now: beforeCutoffMs,
      })
      expect(ctxA.activeOrg?.orgId).toBe('A')
      expect(ctxA.activeOrg?.effectiveRoles).toEqual(['member'])

      const wsA = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'A',
        now: beforeCutoffMs,
      })
      expect(wsA.viewScope).toBe('member_self')
      expect(wsA.effectiveRoles).toEqual(['member'])
      expect(wsA.totals).toBeNull()
      expect(wsA.memberships.map((m) => m.person_id)).toEqual(['B_TREAS'])
      expect(wsA.appointments).toEqual([])
      expect(wsA.treasurerStatus).toBe('assigned')
      expect(wsA.activeTreasurerPersonId).toBe('M')
      expectNoMarkers(
        wsA,
        ['m@synthetic.test', ...ORG_A_PEER_EMAILS_EXCEPT_M],
        'B_TREAS wsA peer emails',
      )

      await expectUniformDeny(
        searchOrganizationMembers({
          pool: runtimePool,
          personId: 'B_TREAS',
          orgId: 'A',
          query: '',
          now: beforeCutoffMs,
        }),
        'B_TREAS search A',
        ['m@synthetic.test', ...ORG_A_PEER_EMAILS_EXCEPT_M],
      )
      await expectUniformDeny(
        exportOrganizationTreasurySummary({
          pool: runtimePool,
          personId: 'B_TREAS',
          orgId: 'A',
          now: beforeCutoffMs,
        }),
        'B_TREAS export A',
        ['m@synthetic.test', ...ORG_A_PEER_EMAILS_EXCEPT_M],
      )

      // Step 3: Switch B_TREAS back A -> B (treasurer privileges restored while before cutoff)
      const ctxB2 = await getSessionContextForPerson({
        pool: runtimePool,
        person: bTreasPerson,
        orgSelector: 'B',
        now: beforeCutoffMs,
      })
      expect(ctxB2.activeOrg?.orgId).toBe('B')
      expect(ctxB2.activeOrg?.effectiveRoles).toEqual(['member', 'treasurer'])

      const wsB2 = await getOrganizationWorkspace({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(wsB2.viewScope).toBe('officer_roster')
      expect(wsB2.effectiveRoles).toEqual(['member', 'treasurer'])

      const searchB2 = await searchOrganizationMembers({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        query: 'mem_b_treas',
        now: beforeCutoffMs,
      })
      expect(searchB2.results.map((r) => r.person_id)).toEqual(['B_TREAS'])

      const exportB2 = await exportOrganizationTreasurySummary({
        pool: runtimePool,
        personId: 'B_TREAS',
        orgId: 'B',
        now: beforeCutoffMs,
      })
      expect(exportB2.orgId).toBe('B')
      expectNoMarkers(exportB2.csv, ORG_A_ONLY_MARKERS, 'B_TREAS exportB2')

      expect(await snapshotProtectedCounts()).toEqual(countsAfterGrant)
    })
  })

  describe('4. Direct SQL RLS and SECURITY DEFINER anti-oracle probes under catalina_runtime', () => {
    it('binds all 8 SECURITY DEFINER helpers to session GUCs and ignores spoofed p_now', async () => {
      // Ensure a request exists so is_visible_request_person has real target data to guard.
      await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-01c-oracle-req',
        proposedOrgId: 'ORG_01C_ORACLE_PEND',
        proposedName: 'Oracle Probe Pending Org',
        now: beforeCutoffMs,
      })

      // 1. M in A probing Org B / foreign actors / PLATFORM / APPLICANT
      const mProbe = await withPersonOrgTx(
        runtimePool,
        'M',
        'A',
        async (tx) => {
          const res = await tx.query(
            `SELECT
               public.is_active_org_member('D', 'B') AS foreign_member,
               public.is_active_org_member('INACTIVE_A', 'A') AS other_inactive_member,
               public.is_active_org_admin('B_ADMIN', 'B', $1::timestamptz) AS foreign_admin,
               public.is_active_org_admin('A_ADMIN', 'A', $1::timestamptz) AS other_admin_same_org,
               public.is_platform_reviewer('PLATFORM') AS foreign_platform,
               public.is_org_member_any_status('D', 'B') AS foreign_any_status,
               public.is_visible_request_person('APPLICANT', 'PLATFORM') AS spoofed_viewer_req_person,
               public.is_visible_request_person('APPLICANT', 'M') AS non_reviewer_req_person,
               public.has_active_org_role('B', 'treasurer') AS foreign_role_b,
               public.has_active_officer_roster_access('B') AS foreign_roster_b,
               public.get_active_org_treasurer_person_id('B') AS foreign_treas_b,
               public.is_active_org_member('M', 'A') AS self_member_a,
               public.is_org_member_any_status('INACTIVE_A', 'A') AS officer_sees_inactive_a,
               public.has_active_org_role('A', 'treasurer') AS self_treas_a,
               public.has_active_officer_roster_access('A') AS self_roster_a,
               public.get_active_org_treasurer_person_id('A') AS self_treas_id_a`,
            [beforeCutoffMs.toISOString()],
          )
          return res.rows[0]
        },
        beforeCutoffMs,
      )
      expect(mProbe).toEqual({
        foreign_member: false,
        other_inactive_member: false,
        foreign_admin: false,
        other_admin_same_org: false,
        foreign_platform: false,
        foreign_any_status: false,
        spoofed_viewer_req_person: false,
        non_reviewer_req_person: false,
        foreign_role_b: false,
        foreign_roster_b: false,
        foreign_treas_b: null,
        self_member_a: true,
        officer_sees_inactive_a: true,
        self_treas_a: true,
        self_roster_a: true,
        self_treas_id_a: 'M',
      })

      // 2. PLATFORM reviewer can check self reviewer flag and request participants, but zero org authority.
      const platProbe = await withPersonOrgTx(
        runtimePool,
        'PLATFORM',
        'A',
        async (tx) => {
          const res = await tx.query(
            `SELECT
               public.is_platform_reviewer('PLATFORM') AS self_platform,
               public.is_platform_reviewer('M') AS other_platform,
               public.is_visible_request_person('APPLICANT', 'PLATFORM') AS applicant_visible,
               public.is_visible_request_person('D', 'PLATFORM') AS unrelated_visible,
               public.is_active_org_member('M', 'A') AS probe_m_member,
               public.is_active_org_admin('A_ADMIN', 'A', $1::timestamptz) AS probe_a_admin,
               public.is_org_member_any_status('M', 'A') AS probe_m_any,
               public.has_active_org_role('A', 'treasurer') AS plat_treas_a,
               public.has_active_officer_roster_access('A') AS plat_roster_a,
               public.get_active_org_treasurer_person_id('A') AS plat_treas_id_a`,
            [beforeCutoffMs.toISOString()],
          )
          return res.rows[0]
        },
        beforeCutoffMs,
      )
      expect(platProbe).toEqual({
        self_platform: true,
        other_platform: false,
        applicant_visible: true,
        unrelated_visible: false,
        probe_m_member: false,
        probe_a_admin: false,
        probe_m_any: false,
        plat_treas_a: false,
        plat_roster_a: false,
        plat_treas_id_a: null,
      })

      // 3. Spoofed historical p_now at cutoff does NOT restore expired roles or disclose foreign admins.
      const mAtCutoffProbe = await withPersonOrgTx(
        runtimePool,
        'M',
        'A',
        async (tx) => {
          const res = await tx.query(
            `SELECT
               public.is_active_org_admin('A_ADMIN', 'A', '2026-08-01T00:00:00.000Z'::timestamptz) AS spoof_admin,
               public.has_active_org_role('A', 'treasurer') AS m_treas_at_cutoff,
               public.has_active_officer_roster_access('A') AS m_roster_at_cutoff,
               public.is_org_member_any_status('INACTIVE_A', 'A') AS m_sees_inactive_at_cutoff,
               public.get_active_org_treasurer_person_id('A') AS treas_at_cutoff`,
          )
          return res.rows[0]
        },
        atCutoff,
      )
      expect(mAtCutoffProbe).toEqual({
        spoof_admin: false,
        m_treas_at_cutoff: false,
        m_roster_at_cutoff: false,
        m_sees_inactive_at_cutoff: false,
        treas_at_cutoff: 'N',
      })

      const expColProbe = await withPersonOrgTx(
        runtimePool,
        'EXP_COL',
        'A',
        async (tx) => {
          const res = await tx.query(
            `SELECT
               public.is_active_org_admin('A_ADMIN', 'A', '2025-08-01T00:00:00.000Z'::timestamptz) AS spoof_admin,
               public.has_active_org_role('A', 'collector') AS exp_collector,
               public.has_active_officer_roster_access('A') AS exp_roster`,
          )
          return res.rows[0]
        },
        beforeCutoffMs,
      )
      expect(expColProbe).toEqual({
        spoof_admin: false,
        exp_collector: false,
        exp_roster: false,
      })

      // 4. INACTIVE_A with unexpired active-status collector appointment fails all active checks.
      const inactiveProbe = await withPersonOrgTx(
        runtimePool,
        'INACTIVE_A',
        'A',
        async (tx) => {
          const res = await tx.query(
            `SELECT
               public.is_active_org_member('INACTIVE_A', 'A') AS active_member,
               public.has_active_org_role('A', 'collector') AS active_collector,
               public.has_active_officer_roster_access('A') AS roster_access,
               public.is_org_member_any_status('INACTIVE_A', 'A') AS any_status_self,
               public.get_active_org_treasurer_person_id('A') AS treas_id`,
          )
          return res.rows[0]
        },
        beforeCutoffMs,
      )
      expect(inactiveProbe).toEqual({
        active_member: false,
        active_collector: false,
        roster_access: false,
        any_status_self: false,
        treas_id: null,
      })

      // 5. ACT_REV holds activity_reviewer role but zero roster/any-status privilege.
      const actRevProbe = await withPersonOrgTx(
        runtimePool,
        'ACT_REV',
        'A',
        async (tx) => {
          const res = await tx.query(
            `SELECT
               public.is_active_org_member('ACT_REV', 'A') AS active_member,
               public.has_active_org_role('A', 'activity_reviewer') AS has_act_rev,
               public.has_active_officer_roster_access('A') AS roster_access,
               public.is_org_member_any_status('INACTIVE_A', 'A') AS any_status_inactive,
               public.get_active_org_treasurer_person_id('A') AS treas_id`,
          )
          return res.rows[0]
        },
        beforeCutoffMs,
      )
      expect(actRevProbe).toEqual({
        active_member: true,
        has_act_rev: true,
        roster_access: false,
        any_status_inactive: false,
        treas_id: 'M',
      })

      // 6. Bare runtime transaction without session GUCs returns false/NULL and zero rows.
      const client = await runtimePool.connect()
      try {
        await client.query('BEGIN')
        const emptyProbe = (
          await client.query(
            `SELECT
               public.is_active_org_member('M', 'A') AS m1,
               public.is_active_org_admin('A_ADMIN', 'A', $1::timestamptz) AS m2,
               public.is_platform_reviewer('PLATFORM') AS m3,
               public.is_org_member_any_status('M', 'A') AS m4,
               public.is_visible_request_person('APPLICANT', 'PLATFORM') AS m5,
               public.has_active_org_role('A', 'treasurer') AS m6,
               public.has_active_officer_roster_access('A') AS m7,
               public.get_active_org_treasurer_person_id('A') AS m8`,
            [beforeCutoffMs.toISOString()],
          )
        ).rows[0]
        expect(emptyProbe).toEqual({
          m1: false,
          m2: false,
          m3: false,
          m4: false,
          m5: false,
          m6: false,
          m7: false,
          m8: null,
        })
        const zeroRows = {
          people: (await client.query('SELECT id FROM public.people')).rowCount,
          memberships: (await client.query('SELECT id FROM public.memberships')).rowCount,
          appointments: (await client.query('SELECT id FROM public.appointments')).rowCount,
          terms: (await client.query('SELECT id FROM public.terms')).rowCount,
          organizations: (await client.query('SELECT id FROM public.organizations')).rowCount,
          operations: (await client.query('SELECT id FROM public.operations')).rowCount,
        }
        expect(zeroRows).toEqual({
          people: 0,
          memberships: 0,
          appointments: 0,
          terms: 0,
          organizations: 0,
          operations: 0,
        })
        await client.query('ROLLBACK')
      } finally {
        client.release()
      }
    })

    it('restricts direct SQL SELECT under FORCE RLS to own rows for non-roster actors and scoped org rows for officers', async () => {
      const nonRosterActors = [
        { personId: 'M', orgId: 'B' },
        { personId: 'ACT_REV', orgId: 'A' },
        { personId: 'B_ACT_REV', orgId: 'B' },
        { personId: 'EXP_COL', orgId: 'A' },
        { personId: 'INACTIVE_A', orgId: 'A' },
        { personId: 'UNRELATED', orgId: 'A' },
      ] as const

      for (const actor of nonRosterActors) {
        const rows = await withPersonOrgTx(
          runtimePool,
          actor.personId,
          actor.orgId,
          async (tx) => ({
            people: (await tx.query('SELECT id FROM public.people ORDER BY id')).rows.map(
              (r) => r.id as string,
            ),
            memberships: (
              await tx.query('SELECT person_id FROM public.memberships WHERE org_id = $1', [
                actor.orgId,
              ])
            ).rows.map((r) => r.person_id as string),
            appointments: (
              await tx.query(
                `SELECT m.person_id
                 FROM public.appointments a
                 JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
                 WHERE a.org_id = $1`,
                [actor.orgId],
              )
            ).rows.map((r) => r.person_id as string),
            organizations: (
              await tx.query('SELECT id FROM public.organizations WHERE id = $1', [actor.orgId])
            ).rows.map((r) => r.id as string),
          }),
          beforeCutoffMs,
        )

        expect(rows.people, `${actor.personId}/${actor.orgId} people`).toEqual([actor.personId])
        expect(
          rows.memberships.every((pid) => pid === actor.personId),
          `${actor.personId}/${actor.orgId} memberships`,
        ).toBe(true)
        expect(
          rows.appointments.every((pid) => pid === actor.personId),
          `${actor.personId}/${actor.orgId} appointments`,
        ).toBe(true)

        if (actor.personId === 'INACTIVE_A' || actor.personId === 'UNRELATED') {
          expect(rows.organizations, `${actor.personId} org visibility`).toEqual([])
        } else {
          expect(rows.organizations, `${actor.personId} org visibility`).toEqual([actor.orgId])
        }
      }

      // Active officer C in Org A sees Org A (including INACTIVE_A for historical attribution) and zero Org B rows.
      const cVisible = await withPersonOrgTx(
        runtimePool,
        'C',
        'A',
        async (tx) => ({
          people: (await tx.query('SELECT id FROM public.people ORDER BY id')).rows.map(
            (r) => r.id as string,
          ),
          membershipsB: (await tx.query("SELECT id FROM public.memberships WHERE org_id = 'B'"))
            .rowCount,
          appointmentsB: (await tx.query("SELECT id FROM public.appointments WHERE org_id = 'B'"))
            .rowCount,
          termsB: (await tx.query("SELECT id FROM public.terms WHERE org_id = 'B'")).rowCount,
        }),
        beforeCutoffMs,
      )
      expect(cVisible.people).toContain('INACTIVE_A')
      expect(cVisible.people).not.toContain('D')
      expect(cVisible.people).not.toContain('B_ADMIN')
      expect(cVisible.people).not.toContain('INACTIVE_B')
      expect(cVisible.membershipsB).toBe(0)
      expect(cVisible.appointmentsB).toBe(0)
      expect(cVisible.termsB).toBe(0)
    })
  })

  describe('5. Platform approval isolation', () => {
    it('grants zero workspace, roster, search, export, admin, or public.operations access to PLATFORM or APPLICANT on a newly approved org', async () => {
      const submitted = await submitOrganizationRequest({
        pool: runtimePool,
        personId: 'APPLICANT',
        operationKey: 'acc-01c-approval-iso',
        proposedOrgId: 'ORG_01C_ISO',
        proposedName: 'Phase 01C Approval Isolation Org',
        now: beforeCutoffMs,
      })

      const approved = await decideOrganizationRequest({
        pool: runtimePool,
        reviewerPersonId: 'PLATFORM',
        requestId: submitted.request.id,
        decision: 'approved',
        reason: 'Approved for 01C isolation check',
        now: beforeCutoffMs,
      })
      expect(approved.idempotent).toBe(false)
      expect(approved.organization?.id).toBe('ORG_01C_ISO')

      // Confirm no implicit memberships, terms, appointments, collectors, or operations were created.
      await withMigrator(async (m) => {
        const res = await m.query(
          `SELECT
             (SELECT count(*)::int FROM public.organizations WHERE id = $1) AS orgs,
             (SELECT count(*)::int FROM public.memberships WHERE org_id = $1) AS memberships,
             (SELECT count(*)::int FROM public.terms WHERE org_id = $1) AS terms,
             (SELECT count(*)::int FROM public.appointments WHERE org_id = $1) AS appointments,
             (SELECT count(*)::int FROM public.collectors WHERE org_id = $1) AS collectors,
             (SELECT count(*)::int FROM public.operations WHERE org_id = $1) AS operations`,
          ['ORG_01C_ISO'],
        )
        expect(res.rows[0]).toEqual({
          orgs: 1,
          memberships: 0,
          terms: 0,
          appointments: 0,
          collectors: 0,
          operations: 0,
        })
      })

      const countsBefore = await snapshotProtectedCounts()

      for (const actor of ['PLATFORM', 'APPLICANT'] as const) {
        await expectUniformDeny(
          getOrganizationWorkspace({
            pool: runtimePool,
            personId: actor,
            orgId: 'ORG_01C_ISO',
            now: beforeCutoffMs,
          }),
          `${actor} workspace ORG_01C_ISO`,
        )
        await expectUniformDeny(
          searchOrganizationMembers({
            pool: runtimePool,
            personId: actor,
            orgId: 'ORG_01C_ISO',
            query: '',
            now: beforeCutoffMs,
          }),
          `${actor} search ORG_01C_ISO`,
        )
        await expectUniformDeny(
          exportOrganizationTreasurySummary({
            pool: runtimePool,
            personId: actor,
            orgId: 'ORG_01C_ISO',
            now: beforeCutoffMs,
          }),
          `${actor} export ORG_01C_ISO`,
        )
        await expectUniformDeny(
          createMembership({
            pool: runtimePool,
            actorPersonId: actor,
            orgId: 'ORG_01C_ISO',
            targetPersonId: actor,
            now: beforeCutoffMs,
          }),
          `${actor} createMembership ORG_01C_ISO`,
        )
        await expectUniformDeny(
          createTerm({
            pool: runtimePool,
            actorPersonId: actor,
            orgId: 'ORG_01C_ISO',
            label: 'Self Term',
            startsAt: '2026-06-30T16:00:00.000Z',
            endsAt: '2027-06-30T16:00:00.000Z',
            now: beforeCutoffMs,
          }),
          `${actor} createTerm ORG_01C_ISO`,
        )

        const ctx = await getSessionContextForPerson({
          pool: runtimePool,
          person: await getPerson(actor),
          orgSelector: 'ORG_01C_ISO',
          now: beforeCutoffMs,
        })
        expect(ctx.activeOrg, `${actor} activeOrg`).toBeNull()
        expect(ctx.requestedOrgDenied, `${actor} requestedOrgDenied`).toBe(true)

        // Direct SQL probe on public.operations, memberships, terms, and appointments.
        const opsAndScoped = await withPersonOrgTx(
          runtimePool,
          actor,
          'ORG_01C_ISO',
          async (tx) => {
            await tx.query("SELECT set_config('app.actor_id', $1, true)", [actor])
            return {
              operations: (
                await tx.query('SELECT org_id, id FROM public.operations WHERE org_id = $1', [
                  'ORG_01C_ISO',
                ])
              ).rows,
              memberships: (
                await tx.query('SELECT id FROM public.memberships WHERE org_id = $1', [
                  'ORG_01C_ISO',
                ])
              ).rows,
              terms: (
                await tx.query('SELECT id FROM public.terms WHERE org_id = $1', ['ORG_01C_ISO'])
              ).rows,
              appointments: (
                await tx.query('SELECT id FROM public.appointments WHERE org_id = $1', [
                  'ORG_01C_ISO',
                ])
              ).rows,
            }
          },
          beforeCutoffMs,
        )
        expect(opsAndScoped, `${actor} direct SQL on ORG_01C_ISO`).toEqual({
          operations: [],
          memberships: [],
          terms: [],
          appointments: [],
        })

        // Without org context, operations remain empty too.
        const opsNoOrg = await withPersonTx(
          runtimePool,
          actor,
          async (tx) => (await tx.query('SELECT org_id, id FROM public.operations')).rows,
          beforeCutoffMs,
        )
        expect(opsNoOrg).toEqual([])
      }

      expect(await snapshotProtectedCounts()).toEqual(countsBefore)
    })
  })
})
