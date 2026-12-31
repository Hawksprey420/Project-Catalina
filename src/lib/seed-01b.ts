import { Client } from 'pg'
import { getAuth } from './auth'
import {
  TERM_2026_2027_END,
  TERM_2026_2027_START,
  TERM_2027_2028_END,
  TERM_2027_2028_START,
  TERM_EXPIRED_END,
  TERM_EXPIRED_START,
} from './clock'
import { loadLocalEnvFile } from './db'
import { assertDisposableDatabaseName, assertDisposableHost, assertNonEmptyEnv } from './db-guard'

export const SYNTHETIC_01B_PASSWORD = 'SyntheticOnly-01B-Pass!'

export const SYNTHETIC_01B_PEOPLE = [
  { id: 'M', email: 'm@synthetic.test', displayName: 'Synthetic Member M', isPlatformReviewer: false },
  { id: 'N', email: 'n@synthetic.test', displayName: 'Synthetic Successor N', isPlatformReviewer: false },
  { id: 'C', email: 'c@synthetic.test', displayName: 'Synthetic Collector C', isPlatformReviewer: false },
  { id: 'D', email: 'd@synthetic.test', displayName: 'Synthetic Collector D', isPlatformReviewer: false },
  { id: 'F', email: 'f@synthetic.test', displayName: 'Synthetic Fee Officer F', isPlatformReviewer: false },
  { id: 'FB', email: 'fb@synthetic.test', displayName: 'Synthetic Fee Officer FB', isPlatformReviewer: false },
  { id: 'A_ADMIN', email: 'admin-a@synthetic.test', displayName: 'Synthetic Org Admin A', isPlatformReviewer: false },
  { id: 'B_ADMIN', email: 'admin-b@synthetic.test', displayName: 'Synthetic Org Admin B', isPlatformReviewer: false },
  { id: 'B_TREAS', email: 'treas-b@synthetic.test', displayName: 'Synthetic Treasurer B', isPlatformReviewer: false },
  { id: 'PLATFORM', email: 'platform@synthetic.test', displayName: 'Synthetic Platform Reviewer', isPlatformReviewer: true },
  { id: 'EXP_COL', email: 'expired-c@synthetic.test', displayName: 'Synthetic Expired Collector', isPlatformReviewer: false },
  { id: 'APPLICANT', email: 'applicant@synthetic.test', displayName: 'Synthetic Applicant', isPlatformReviewer: false },
  { id: 'UNRELATED', email: 'unrelated@synthetic.test', displayName: 'Synthetic Unrelated Member', isPlatformReviewer: false },
] as const

export async function seed01B(opts?: { database?: string; includeSuccessorN?: boolean }): Promise<void> {
  loadLocalEnvFile()
  const host = assertNonEmptyEnv('PGHOST')
  const port = Number(assertNonEmptyEnv('PGPORT'))
  const database = opts?.database ?? assertNonEmptyEnv('PGDATABASE')
  assertDisposableHost(host)
  assertDisposableDatabaseName(database)

  const auth = getAuth()
  const authUserIdByEmail = new Map<string, string>()

  const migrator = new Client({
    host,
    port,
    database,
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
  await migrator.connect()

  try {
    for (const person of SYNTHETIC_01B_PEOPLE) {
      const existingAuth = await migrator.query('SELECT id FROM auth."user" WHERE email = $1', [
        person.email,
      ])
      if (existingAuth.rowCount && existingAuth.rowCount > 0) {
        authUserIdByEmail.set(person.email, existingAuth.rows[0].id as string)
      } else {
        const created = await auth.api.signUpEmail({
          body: {
            email: person.email,
            password: SYNTHETIC_01B_PASSWORD,
            name: person.displayName,
          },
        })
        authUserIdByEmail.set(person.email, created.user.id)
      }
    }

    await migrator.query('BEGIN')
    try {
      for (const person of SYNTHETIC_01B_PEOPLE) {
        const authUserId = authUserIdByEmail.get(person.email) ?? null
        await migrator.query(
          `INSERT INTO public.people (id, auth_user_id, email, display_name, is_platform_reviewer)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING`,
          [person.id, authUserId, person.email, person.displayName, person.isPlatformReviewer],
        )
      }

      const memberships: Array<[string, string, string]> = [
        ['mem_a_m', 'A', 'M'],
        ['mem_b_m', 'B', 'M'],
        ['mem_a_n', 'A', 'N'],
        ['mem_a_c', 'A', 'C'],
        ['mem_b_d', 'B', 'D'],
        ['mem_a_f', 'A', 'F'],
        ['mem_b_fb', 'B', 'FB'],
        ['mem_a_admin', 'A', 'A_ADMIN'],
        ['mem_b_admin', 'B', 'B_ADMIN'],
        ['mem_b_treas', 'B', 'B_TREAS'],
        ['mem_a_exp_col', 'A', 'EXP_COL'],
      ]
      for (const [id, orgId, personId] of memberships) {
        await migrator.query(
          `INSERT INTO public.memberships (id, org_id, person_id, status)
           VALUES ($1, $2, $3, 'active')
           ON CONFLICT (org_id, person_id) DO NOTHING`,
          [id, orgId, personId],
        )
      }

      const terms: Array<[string, string, string, Date, Date]> = [
        ['term_a_2526', 'A', 'AY 2025-2026', TERM_EXPIRED_START, TERM_EXPIRED_END],
        ['term_a_2627', 'A', 'AY 2026-2027', TERM_2026_2027_START, TERM_2026_2027_END],
        ['term_a_2728', 'A', 'AY 2027-2028', TERM_2027_2028_START, TERM_2027_2028_END],
        ['term_b_2627', 'B', 'AY 2026-2027', TERM_2026_2027_START, TERM_2026_2027_END],
        ['term_b_2728', 'B', 'AY 2027-2028', TERM_2027_2028_START, TERM_2027_2028_END],
      ]
      for (const [id, orgId, label, startsAt, endsAt] of terms) {
        await migrator.query(
          `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING`,
          [id, orgId, label, startsAt.toISOString(), endsAt.toISOString()],
        )
      }

      const appointments: Array<[string, string, string, string, string, string]> = [
        ['appt_a_admin_2627', 'A', 'mem_a_admin', 'term_a_2627', 'org_admin', 'A_ADMIN'],
        ['appt_a_admin_2728', 'A', 'mem_a_admin', 'term_a_2728', 'org_admin', 'A_ADMIN'],
        ['appt_a_m_treas_2627', 'A', 'mem_a_m', 'term_a_2627', 'treasurer', 'A_ADMIN'],
        ['appt_a_c_col_2627', 'A', 'mem_a_c', 'term_a_2627', 'collector', 'A_ADMIN'],
        ['appt_a_f_fee_2627', 'A', 'mem_a_f', 'term_a_2627', 'fee_officer', 'A_ADMIN'],
        ['appt_a_exp_col_2526', 'A', 'mem_a_exp_col', 'term_a_2526', 'collector', 'A_ADMIN'],
        ['appt_b_admin_2627', 'B', 'mem_b_admin', 'term_b_2627', 'org_admin', 'B_ADMIN'],
        ['appt_b_admin_2728', 'B', 'mem_b_admin', 'term_b_2728', 'org_admin', 'B_ADMIN'],
        ['appt_b_treas_2627', 'B', 'mem_b_treas', 'term_b_2627', 'treasurer', 'B_ADMIN'],
        ['appt_b_d_col_2627', 'B', 'mem_b_d', 'term_b_2627', 'collector', 'B_ADMIN'],
        ['appt_b_fb_fee_2627', 'B', 'mem_b_fb', 'term_b_2627', 'fee_officer', 'B_ADMIN'],
      ]
      if (opts?.includeSuccessorN !== false) {
        appointments.push(['appt_a_n_treas_2728', 'A', 'mem_a_n', 'term_a_2728', 'treasurer', 'A_ADMIN'])
      }

      for (const [id, orgId, membershipId, termId, role, assignedBy] of appointments) {
        await migrator.query(
          `INSERT INTO public.appointments
             (id, org_id, membership_id, term_id, role, status, assigned_by_person_id)
           VALUES ($1, $2, $3, $4, $5, 'active', $6)
           ON CONFLICT (membership_id, term_id, role) DO NOTHING`,
          [id, orgId, membershipId, termId, role, assignedBy],
        )
      }

      await migrator.query('COMMIT')
    } catch (error) {
      await migrator.query('ROLLBACK')
      throw error
    }
  } finally {
    await migrator.end()
  }
}
