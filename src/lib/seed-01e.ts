import { Client } from 'pg'
import { loadLocalEnvFile } from './db'
import { assertDisposableDatabaseName, assertDisposableHost, assertNonEmptyEnv } from './db-guard'
import { seed01D } from './seed-01d'

export async function seed01E(opts?: {
  database?: string
  includeSuccessorN?: boolean
}): Promise<void> {
  await seed01D(opts)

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
      const drawers: Array<[string, string, string, string]> = [
        ['drawer_a_c', 'A', 'Synthetic Cash Drawer A (Collector C)', 'C'],
        ['drawer_b_d', 'B', 'Synthetic Cash Drawer B (Collector D)', 'D'],
      ]
      for (const [id, orgId, label, collectorPersonId] of drawers) {
        await migrator.query(
          `INSERT INTO public.cash_drawers
             (id, org_id, label, assigned_collector_person_id, count_status, reconciliation_status, status)
           VALUES ($1, $2, $3, $4, 'uncounted', 'pending_phase_02', 'open')
           ON CONFLICT (id) DO NOTHING`,
          [id, orgId, label, collectorPersonId],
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
