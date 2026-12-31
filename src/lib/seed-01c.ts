import { Client } from 'pg'
import { getAuth } from './auth'
import { loadLocalEnvFile } from './db'
import { assertDisposableDatabaseName, assertDisposableHost, assertNonEmptyEnv } from './db-guard'
import { SYNTHETIC_01B_PASSWORD, seed01B } from './seed-01b'

export const SYNTHETIC_01C_PEOPLE = [
  {
    id: 'ACT_REV',
    email: 'act-rev-a@synthetic.test',
    displayName: 'Synthetic Activity Reviewer A',
    isPlatformReviewer: false,
  },
  {
    id: 'B_ACT_REV',
    email: 'act-rev-b@synthetic.test',
    displayName: 'Synthetic Activity Reviewer B',
    isPlatformReviewer: false,
  },
  {
    id: 'INACTIVE_A',
    email: 'inactive-a@synthetic.test',
    displayName: 'Synthetic Inactive Member A',
    isPlatformReviewer: false,
  },
  {
    id: 'INACTIVE_B',
    email: 'inactive-b@synthetic.test',
    displayName: 'Synthetic Inactive Member B',
    isPlatformReviewer: false,
  },
] as const

export async function seed01C(opts?: {
  database?: string
  includeSuccessorN?: boolean
}): Promise<void> {
  await seed01B(opts)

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
    for (const person of SYNTHETIC_01C_PEOPLE) {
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
      for (const person of SYNTHETIC_01C_PEOPLE) {
        const authUserId = authUserIdByEmail.get(person.email) ?? null
        await migrator.query(
          `INSERT INTO public.people (id, auth_user_id, email, display_name, is_platform_reviewer)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING`,
          [person.id, authUserId, person.email, person.displayName, person.isPlatformReviewer],
        )
      }

      const memberships: Array<[string, string, string, 'active' | 'inactive']> = [
        ['mem_a_act_rev', 'A', 'ACT_REV', 'active'],
        ['mem_b_act_rev', 'B', 'B_ACT_REV', 'active'],
        // Inactive memberships keep unexpired collector appointments to verify membership gates role checks.
        ['mem_a_inactive', 'A', 'INACTIVE_A', 'inactive'],
        ['mem_b_inactive', 'B', 'INACTIVE_B', 'inactive'],
      ]
      for (const [id, orgId, personId, status] of memberships) {
        await migrator.query(
          `INSERT INTO public.memberships (id, org_id, person_id, status)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (org_id, person_id) DO NOTHING`,
          [id, orgId, personId, status],
        )
      }

      const appointments: Array<[string, string, string, string, string, string]> = [
        ['appt_a_act_rev_2627', 'A', 'mem_a_act_rev', 'term_a_2627', 'activity_reviewer', 'A_ADMIN'],
        ['appt_b_act_rev_2627', 'B', 'mem_b_act_rev', 'term_b_2627', 'activity_reviewer', 'B_ADMIN'],
        ['appt_a_inactive_col_2627', 'A', 'mem_a_inactive', 'term_a_2627', 'collector', 'A_ADMIN'],
        ['appt_b_inactive_col_2627', 'B', 'mem_b_inactive', 'term_b_2627', 'collector', 'B_ADMIN'],
      ]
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
