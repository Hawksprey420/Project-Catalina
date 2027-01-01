import { Client } from 'pg'
import { loadLocalEnvFile } from './db'
import { assertDisposableDatabaseName, assertDisposableHost, assertNonEmptyEnv } from './db-guard'
import { MOCK_QR_PROVIDER, SYSTEM_QR_MOCK_PERSON_ID } from './qr-provider'
import { seed01E } from './seed-01e'

export async function seed01F(opts?: {
  database?: string
  includeSuccessorN?: boolean
}): Promise<void> {
  await seed01E(opts)

  loadLocalEnvFile()
  const host = assertNonEmptyEnv('PGHOST')
  const port = Number(assertNonEmptyEnv('PGPORT'))
  const database = opts?.database ?? assertNonEmptyEnv('PGDATABASE')
  assertDisposableHost(host)
  assertDisposableDatabaseName(database)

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
    await migrator.query('BEGIN')
    try {
      await migrator.query(
        `INSERT INTO public.people (id, auth_user_id, email, display_name, is_platform_reviewer)
         VALUES ($1, NULL, 'system-qr-mock@synthetic.local', 'Simulated QR Provider (Local Mock)', false)
         ON CONFLICT (id) DO NOTHING`,
        [SYSTEM_QR_MOCK_PERSON_ID],
      )

      const accounts: Array<[string, string, string, string]> = [
        ['acct_a_mock', 'A', 'mock_acct_org_a', 'Synthetic Mock QR Merchant A'],
        ['acct_b_mock', 'B', 'mock_acct_org_b', 'Synthetic Mock QR Merchant B'],
      ]
      for (const [id, orgId, providerAccountRef, label] of accounts) {
        await migrator.query(
          `INSERT INTO public.mock_provider_accounts
             (id, org_id, provider, provider_account_ref, label, status)
           VALUES ($1, $2, $3, $4, $5, 'active')
           ON CONFLICT (id) DO NOTHING`,
          [id, orgId, MOCK_QR_PROVIDER, providerAccountRef, label],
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
