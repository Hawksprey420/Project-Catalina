import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import {
  DISPOSABLE_DB_COMMENT,
  DISPOSABLE_MARKER,
  assertDisposableDatabaseName,
  assertDisposableHost,
  assertDistinctDatabases,
  assertNewFilePath,
  assertNonEmptyEnv,
} from '../src/lib/db-guard'
import { loadLocalEnvFile } from '../src/lib/db'

const CONTAINER = 'catalina-01a-pg'
const REPO_ROOT = process.cwd()

loadLocalEnvFile(REPO_ROOT)

function envOrThrow(name: string): string {
  return assertNonEmptyEnv(name)
}

function getBaseConn() {
  const host = envOrThrow('PGHOST')
  const port = Number(envOrThrow('PGPORT'))
  assertDisposableHost(host)
  return { host, port, ssl: false as const }
}

function quoteIdent(name: string): string {
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`)
  }
  return `"${name}"`
}

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

async function withAdminClient<T>(database: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    ...getBaseConn(),
    database,
    user: envOrThrow('PGUSER_ADMIN'),
    password: envOrThrow('PGPASSWORD_ADMIN'),
  })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

async function withMigratorClient<T>(database: string, fn: (client: Client) => Promise<T>): Promise<T> {
  assertDisposableDatabaseName(database)
  const client = new Client({
    ...getBaseConn(),
    database,
    user: envOrThrow('PGUSER_MIGRATOR'),
    password: envOrThrow('PGPASSWORD_MIGRATOR'),
  })
  await client.connect()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

async function assertDisposableComment(database: string): Promise<void> {
  assertDisposableDatabaseName(database)
  await withAdminClient('postgres', async (admin) => {
    const res = await admin.query(
      "SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = $1",
      [database],
    )
    if (res.rowCount === 0) {
      throw new Error(`Database does not exist: ${database}`)
    }
    if (res.rows[0].comment !== DISPOSABLE_DB_COMMENT) {
      throw new Error(`Refusing operation: database ${database} lacks disposable comment`)
    }
  })
}

export async function bootstrapDatabase(database = envOrThrow('PGDATABASE')): Promise<void> {
  assertDisposableDatabaseName(database)
  const migratorUser = envOrThrow('PGUSER_MIGRATOR')
  const migratorPassword = envOrThrow('PGPASSWORD_MIGRATOR')
  const runtimeUser = envOrThrow('PGUSER_RUNTIME')
  const runtimePassword = envOrThrow('PGPASSWORD_RUNTIME')

  await withAdminClient('postgres', async (admin) => {
    const existingRoles = await admin.query('SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])', [
      [migratorUser, runtimeUser],
    ])
    const roleSet = new Set(existingRoles.rows.map((r) => r.rolname as string))

    if (!roleSet.has(migratorUser)) {
      await admin.query(
        `CREATE ROLE ${quoteIdent(migratorUser)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD ${quoteLiteral(migratorPassword)}`,
      )
    } else {
      await admin.query(
        `ALTER ROLE ${quoteIdent(migratorUser)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD ${quoteLiteral(migratorPassword)}`,
      )
    }

    if (!roleSet.has(runtimeUser)) {
      await admin.query(
        `CREATE ROLE ${quoteIdent(runtimeUser)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD ${quoteLiteral(runtimePassword)}`,
      )
    } else {
      await admin.query(
        `ALTER ROLE ${quoteIdent(runtimeUser)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD ${quoteLiteral(runtimePassword)}`,
      )
    }

    const dbCheck = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [database])
    if (dbCheck.rowCount === 0) {
      await admin.query(`CREATE DATABASE ${quoteIdent(database)} OWNER ${quoteIdent(migratorUser)}`)
      await admin.query(
        `COMMENT ON DATABASE ${quoteIdent(database)} IS ${quoteLiteral(DISPOSABLE_DB_COMMENT)}`,
      )
    }
  })

  await assertDisposableComment(database)

  await withAdminClient(database, async (dbAdmin) => {
    await dbAdmin.query(`ALTER SCHEMA public OWNER TO ${quoteIdent(migratorUser)}`)
    await dbAdmin.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    await dbAdmin.query(`GRANT USAGE ON SCHEMA public TO ${quoteIdent(runtimeUser)}`)
    await dbAdmin.query(`CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION ${quoteIdent(migratorUser)}`)
    await dbAdmin.query('REVOKE ALL ON SCHEMA auth FROM PUBLIC')
    await dbAdmin.query(`GRANT USAGE ON SCHEMA auth TO ${quoteIdent(runtimeUser)}`)
  })
}

export async function runMigrations(database = envOrThrow('PGDATABASE')): Promise<void> {
  await assertDisposableComment(database)
  const migrationsDir = path.join(REPO_ROOT, 'db', 'migrations')
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  await withMigratorClient(database, async (client) => {
    for (const file of files) {
      const fullPath = path.join(migrationsDir, file)
      const sql = fs.readFileSync(fullPath, 'utf8').replaceAll('\r\n', '\n')
      const sha256 = crypto.createHash('sha256').update(sql).digest('hex')

      const tableExists = await client.query(
        "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present",
      )
      if (tableExists.rows[0].present) {
        const applied = await client.query('SELECT sha256 FROM public.schema_migrations WHERE filename = $1', [file])
        if (applied.rowCount && applied.rowCount > 0) {
          if (applied.rows[0].sha256 !== sha256) {
            throw new Error(`Migration digest mismatch for ${file}`)
          }
          continue
        }
      }

      await client.query('BEGIN')
      try {
        await client.query(sql)
        await client.query('INSERT INTO public.schema_migrations (filename, sha256) VALUES ($1, $2)', [
          file,
          sha256,
        ])
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    }
  })
}

export async function seedDatabase(database = envOrThrow('PGDATABASE')): Promise<void> {
  await assertDisposableComment(database)
  const seedSql = fs.readFileSync(path.join(REPO_ROOT, 'db', 'seed.sql'), 'utf8').replaceAll('\r\n', '\n')
  await withMigratorClient(database, async (client) => {
    await client.query('BEGIN')
    try {
      await client.query(seedSql)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  })
}

export async function resetDatabase(database = envOrThrow('PGDATABASE')): Promise<void> {
  await assertDisposableComment(database)
  await withMigratorClient(database, async (client) => {
    const markerCheck = await client.query(
      "SELECT to_regclass('public.catalina_disposable_marker') IS NOT NULL AS present",
    )
    if (markerCheck.rows[0].present) {
      const m = await client.query('SELECT marker FROM public.catalina_disposable_marker')
      if (m.rowCount !== 1 || m.rows[0].marker !== DISPOSABLE_MARKER) {
        throw new Error(`Refusing reset: missing ${DISPOSABLE_MARKER} marker in ${database}`)
      }
    }
  })

  await withAdminClient('postgres', async (admin) => {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [database],
    )
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(database)}`)
  })
  await bootstrapDatabase(database)
  await runMigrations(database)
  await seedDatabase(database)
}

function runDockerPsql(args: string[], input?: Buffer): Buffer {
  const res = spawnSync('docker', args, {
    input,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (res.status !== 0) {
    throw new Error(`docker command failed (${res.status}): ${res.stderr.toString('utf8')}`)
  }
  return res.stdout
}

export async function backupAndRestore(
  sourceDb = envOrThrow('PGDATABASE'),
  restoreDb = envOrThrow('PGDATABASE_RESTORE'),
  backupFile?: string,
): Promise<{ backupFile: string; backupMs: number; restoreMs: number; bytes: number }> {
  assertDistinctDatabases(sourceDb, restoreDb)
  await assertDisposableComment(sourceDb)
  const adminUser = envOrThrow('PGUSER_ADMIN')

  const outFile =
    backupFile ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'catalina-01a-pg-')), 'backup.sql')
  assertNewFilePath(outFile)

  const t0 = performance.now()
  const dump = runDockerPsql([
    'exec',
    CONTAINER,
    'pg_dump',
    '-U',
    adminUser,
    '-d',
    sourceDb,
    '--clean',
    '--if-exists',
    '--no-tablespaces',
  ])
  fs.writeFileSync(outFile, dump, { flag: 'wx' })
  const backupMs = Number((performance.now() - t0).toFixed(2))

  const t1 = performance.now()
  await withAdminClient('postgres', async (admin) => {
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [restoreDb],
    )
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(restoreDb)}`)
  })
  await bootstrapDatabase(restoreDb)
  runDockerPsql(
    ['exec', '-i', CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', adminUser, '-d', restoreDb],
    dump,
  )
  const restoreMs = Number((performance.now() - t1).toFixed(2))

  return { backupFile: outFile, backupMs, restoreMs, bytes: dump.byteLength }
}

async function main() {
  const cmd = process.argv[2]
  const t0 = performance.now()
  if (cmd === 'bootstrap') {
    await bootstrapDatabase()
  } else if (cmd === 'migrate') {
    await runMigrations()
  } else if (cmd === 'seed') {
    await seedDatabase()
  } else if (cmd === 'reset') {
    await resetDatabase()
  } else if (cmd === 'backup-restore') {
    const result = await backupAndRestore()
    console.log(JSON.stringify(result))
    return
  } else {
    throw new Error(`Unknown command: ${cmd ?? '(none)'}`)
  }
  console.log(JSON.stringify({ cmd, elapsedMs: Number((performance.now() - t0).toFixed(2)) }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
