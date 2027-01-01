import fs from 'node:fs'
import path from 'node:path'
import { Pool, type PoolClient } from 'pg'
import { assertDisposableTarget, assertNonEmptyEnv } from './db-guard'

let envLoaded = false

export function loadLocalEnvFile(repoRoot = process.cwd()): void {
  if (envLoaded) return
  envLoaded = true
  const envPath = path.join(repoRoot, '.env')
  if (!fs.existsSync(envPath)) return
  const content = fs.readFileSync(envPath, 'utf8')
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim()
    if (!(key in process.env)) {
      process.env[key] = val
    }
  }
}

export function getRuntimeConfig(databaseOverride?: string) {
  loadLocalEnvFile()
  const config = {
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database: databaseOverride ?? assertNonEmptyEnv('PGDATABASE'),
    user: assertNonEmptyEnv('PGUSER_RUNTIME'),
    password: assertNonEmptyEnv('PGPASSWORD_RUNTIME'),
    ssl: false as const,
  }
  assertDisposableTarget(config)
  return config
}

export function createRuntimePool(databaseOverride?: string): Pool {
  return new Pool({
    ...getRuntimeConfig(databaseOverride),
    max: 5,
    idleTimeoutMillis: 5000,
  })
}

export function createAuthPool(databaseOverride?: string): Pool {
  return new Pool({
    ...getRuntimeConfig(databaseOverride),
    options: '-c search_path=auth',
    max: 5,
    idleTimeoutMillis: 5000,
  })
}

// Transaction-local scope prevents pooled connections from carrying actor or org identity across requests.
export async function withOrgTx<T>(
  pool: Pool,
  actorId: string,
  orgId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('app.actor_id', $1, true), set_config('app.org_id', $2, true)",
      [actorId, orgId],
    )
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function withAuthUserTx<T>(
  pool: Pool,
  authUserId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.auth_user_id', $1, true)", [authUserId])
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function withPersonTx<T>(
  pool: Pool,
  personId: string,
  fn: (client: PoolClient) => Promise<T>,
  now?: Date,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('app.person_id', $1, true), set_config('app.now', $2, true)",
      [personId, now ? now.toISOString() : ''],
    )
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function withPersonOrgTx<T>(
  pool: Pool,
  personId: string,
  orgId: string,
  fn: (client: PoolClient) => Promise<T>,
  now?: Date,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('app.person_id', $1, true), set_config('app.org_id', $2, true), set_config('app.now', $3, true)",
      [personId, orgId, now ? now.toISOString() : ''],
    )
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function withProviderEventTx<T>(
  pool: Pool,
  orgId: string,
  providerAccountRef: string,
  fn: (client: PoolClient) => Promise<T>,
  now?: Date,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('app.org_id', $1, true), set_config('app.provider_account_ref', $2, true), set_config('app.person_id', '', true), set_config('app.now', $3, true)",
      [orgId, providerAccountRef, now ? now.toISOString() : ''],
    )
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export interface PreflightReport {
  current_database: string
  current_user: string
  rolsuper: boolean
  rolbypassrls: boolean
  rolcreatedb: boolean
  rolcreaterole: boolean
  owned_tables: number
  unprotected_tables: number
}

export async function runPreflight(pool: Pool): Promise<PreflightReport> {
  const res = await pool.query(`
    SELECT
      current_database() AS current_database,
      current_user AS current_user,
      r.rolsuper,
      r.rolbypassrls,
      r.rolcreatedb,
      r.rolcreaterole,
      (SELECT count(*)::int FROM pg_tables
       WHERE schemaname = 'public' AND tableowner = current_user) AS owned_tables,
      (SELECT count(*)::int FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
         AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)) AS unprotected_tables
    FROM pg_roles r
    WHERE r.rolname = current_user
  `)
  return res.rows[0] as PreflightReport
}

export function assertPreflightSafe(report: PreflightReport): void {
  if (
    report.rolsuper ||
    report.rolbypassrls ||
    report.rolcreatedb ||
    report.rolcreaterole ||
    report.owned_tables !== 0 ||
    report.unprotected_tables !== 0
  ) {
    throw new Error(`Unsafe PostgreSQL runtime role posture: ${JSON.stringify(report)}`)
  }
}

let cachedRuntimePool: Pool | null = null
let cachedAuthPool: Pool | null = null

export function getRuntimePool(): Pool {
  if (!cachedRuntimePool) {
    cachedRuntimePool = createRuntimePool()
    cachedRuntimePool.on('error', () => {
      // Prevent unhandled emitter crash when a disposable test database is reset.
    })
  }
  return cachedRuntimePool
}

export function getAuthPool(): Pool {
  if (!cachedAuthPool) {
    cachedAuthPool = createAuthPool()
    cachedAuthPool.on('error', () => {
      // Prevent unhandled emitter crash when a disposable test database is reset.
    })
  }
  return cachedAuthPool
}
