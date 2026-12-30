import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client, type Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  assertDisposableDatabaseName,
  assertDisposableHost,
  assertDisposableUrl,
  assertDistinctDatabases,
  assertNewFilePath,
  assertNonEmptyEnv,
} from '../src/lib/db-guard'
import {
  assertPreflightSafe,
  createRuntimePool,
  loadLocalEnvFile,
  runPreflight,
  withOrgTx,
} from '../src/lib/db'
import {
  backupAndRestore,
  bootstrapDatabase,
  resetDatabase,
  runMigrations,
  seedDatabase,
} from '../scripts/db-ops'

loadLocalEnvFile(process.cwd())

function pgErrCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

async function queryAllRows(database: string) {
  const client = new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database,
    user: assertNonEmptyEnv('PGUSER_MIGRATOR'),
    password: assertNonEmptyEnv('PGPASSWORD_MIGRATOR'),
    ssl: false,
  })
  await client.connect()
  try {
    const orgs = (await client.query('SELECT id, name FROM public.organizations ORDER BY id')).rows
    const collectors = (
      await client.query('SELECT actor_id, org_id FROM public.collectors ORDER BY org_id, actor_id')
    ).rows
    const ops = (
      await client.query('SELECT org_id, id, created_by FROM public.operations ORDER BY org_id, id')
    ).rows
    return { orgs, collectors, ops }
  } finally {
    await client.end()
  }
}

async function dropDatabaseIfExists(database: string) {
  const admin = new Client({
    host: assertNonEmptyEnv('PGHOST'),
    port: Number(assertNonEmptyEnv('PGPORT')),
    database: 'postgres',
    user: assertNonEmptyEnv('PGUSER_ADMIN'),
    password: assertNonEmptyEnv('PGPASSWORD_ADMIN'),
    ssl: false,
  })
  await admin.connect()
  try {
    await admin.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [database],
    )
    await admin.query(`DROP DATABASE IF EXISTS "${database}"`)
  } finally {
    await admin.end()
  }
}

describe('01A PostgreSQL non-owner RLS, contention, recovery, and guards', () => {
  let runtimePool: Pool
  let tempDir: string
  const sourceDb = 'catalina_01a_test'
  const restoreDb = 'catalina_01a_restore_test'
  const tamperDb = 'catalina_01a_tamper_test'

  beforeAll(async () => {
    await resetDatabase(sourceDb)
    runtimePool = createRuntimePool(sourceDb)
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalina-01a-test-'))
  })

  afterAll(async () => {
    await runtimePool?.end()
    await dropDatabaseIfExists(tamperDb)
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('pre-flight confirms runtime role is non-owner, non-superuser, without bypassrls', async () => {
    const report = await runPreflight(runtimePool)
    expect(report.current_database).toBe(sourceDb)
    expect(report.current_user).toBe('catalina_runtime')
    expect(report.rolsuper).toBe(false)
    expect(report.rolbypassrls).toBe(false)
    expect(report.rolcreatedb).toBe(false)
    expect(report.rolcreaterole).toBe(false)
    expect(report.owned_tables).toBe(0)
    expect(report.unprotected_tables).toBe(0)
    expect(() => assertPreflightSafe(report)).not.toThrow()
  })

  it('PG-01 & PG-02: permitted reads return own org rows only', async () => {
    const aRows = await withOrgTx(runtimePool, 'C', 'A', async (tx) => {
      const scoped = await tx.query('SELECT org_id, id FROM public.operations WHERE org_id = $1 ORDER BY id', ['A'])
      const unfiltered = await tx.query('SELECT org_id, id FROM public.operations ORDER BY id')
      return { scoped: scoped.rows, unfiltered: unfiltered.rows }
    })
    expect(aRows.scoped).toEqual([{ org_id: 'A', id: 'A1' }])
    expect(aRows.unfiltered).toEqual([{ org_id: 'A', id: 'A1' }])

    const bRows = await withOrgTx(runtimePool, 'D', 'B', async (tx) => {
      const scoped = await tx.query('SELECT org_id, id FROM public.operations WHERE org_id = $1 ORDER BY id', ['B'])
      const unfiltered = await tx.query('SELECT org_id, id FROM public.operations ORDER BY id')
      return { scoped: scoped.rows, unfiltered: unfiltered.rows }
    })
    expect(bRows.scoped).toEqual([{ org_id: 'B', id: 'B1' }])
    expect(bRows.unfiltered).toEqual([{ org_id: 'B', id: 'B1' }])
  })

  it('PG-03 & PG-04: foreign selector and unfiltered counts return zero rows', async () => {
    const cReadingB = await withOrgTx(runtimePool, 'C', 'B', async (tx) => {
      const rows = await tx.query('SELECT org_id, id FROM public.operations WHERE org_id = $1', ['B'])
      const count = await tx.query('SELECT count(*)::int AS n FROM public.operations')
      return { rows: rows.rows, count: count.rows[0].n }
    })
    expect(cReadingB).toEqual({ rows: [], count: 0 })

    const dReadingA = await withOrgTx(runtimePool, 'D', 'A', async (tx) => {
      const rows = await tx.query('SELECT org_id, id FROM public.operations WHERE org_id = $1', ['A'])
      const count = await tx.query('SELECT count(*)::int AS n FROM public.operations')
      return { rows: rows.rows, count: 0 + count.rows[0].n }
    })
    expect(dReadingA).toEqual({ rows: [], count: 0 })
  })

  it('PG-05 & PG-06: unknown actor and foreign collector writes are rejected with 42501', async () => {
    const unknownRead = await withOrgTx(runtimePool, 'unknown', 'A', async (tx) => {
      return (await tx.query('SELECT org_id, id FROM public.operations')).rows
    })
    expect(unknownRead).toEqual([])

    let unknownErr: unknown
    try {
      await withOrgTx(runtimePool, 'unknown', 'A', async (tx) => {
        await tx.query('INSERT INTO public.operations (org_id, id, created_by) VALUES ($1, $2, $3)', [
          'A',
          'ghost',
          'unknown',
        ])
      })
    } catch (error) {
      unknownErr = error
    }
    expect(pgErrCode(unknownErr)).toBe('42501')

    let foreignErr: unknown
    try {
      await withOrgTx(runtimePool, 'C', 'B', async (tx) => {
        await tx.query('INSERT INTO public.operations (org_id, id, created_by) VALUES ($1, $2, $3)', [
          'B',
          'foreign',
          'C',
        ])
      })
    } catch (error) {
      foreignErr = error
    }
    expect(pgErrCode(foreignErr)).toBe('42501')

    const bAfter = await queryAllRows(sourceDb)
    expect(bAfter.ops.filter((r) => r.org_id === 'B').map((r) => r.id)).toEqual(['B1'])
  })

  it('PG-07: unauthorized retry against existing operation key is denied with no payload leak', async () => {
    const lookup = await withOrgTx(runtimePool, 'D', 'A', async (tx) => {
      return (await tx.query('SELECT org_id, id, created_by FROM public.operations WHERE org_id = $1 AND id = $2', ['A', 'A1'])).rows
    })
    expect(lookup).toEqual([])

    let retryErr: unknown
    try {
      await withOrgTx(runtimePool, 'D', 'A', async (tx) => {
        await tx.query('INSERT INTO public.operations (org_id, id, created_by) VALUES ($1, $2, $3)', [
          'A',
          'A1',
          'D',
        ])
      })
    } catch (error) {
      retryErr = error
    }
    expect(pgErrCode(retryErr)).toBe('42501')
  })

  it('PG-08: two separate PostgreSQL connections racing on (A, race) produce one commit and one 23505', async () => {
    const config = {
      host: assertNonEmptyEnv('PGHOST'),
      port: Number(assertNonEmptyEnv('PGPORT')),
      database: sourceDb,
      user: assertNonEmptyEnv('PGUSER_RUNTIME'),
      password: assertNonEmptyEnv('PGPASSWORD_RUNTIME'),
      ssl: false as const,
    }
    const c1 = new Client(config)
    const c2 = new Client(config)
    await Promise.all([c1.connect(), c2.connect()])

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = 0
    let markReady!: () => void
    const bothReady = new Promise<void>((resolve) => {
      markReady = resolve
    })

    const runInsert = async (client: Client) => {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.actor_id', 'C', true), set_config('app.org_id', 'A', true)")
      arrived += 1
      if (arrived === 2) markReady()
      await gate
      try {
        await client.query("INSERT INTO public.operations (org_id, id, created_by) VALUES ('A', 'race', 'C')")
        await client.query('COMMIT')
        return 'committed'
      } catch (error) {
        await client.query('ROLLBACK')
        return pgErrCode(error) ?? 'unknown_error'
      }
    }

    try {
      const p1 = runInsert(c1)
      const p2 = runInsert(c2)
      await bothReady
      release()
      const outcomes = (await Promise.all([p1, p2])).sort()
      expect(outcomes).toEqual(['23505', 'committed'])
    } finally {
      await Promise.all([c1.end(), c2.end()])
    }

    const snap = await queryAllRows(sourceDb)
    expect(snap.ops.filter((r) => r.org_id === 'A').map((r) => r.id)).toEqual(['A1', 'race'])
    expect(snap.ops.filter((r) => r.org_id === 'B').map((r) => r.id)).toEqual(['B1'])
  })

  it('PG-09: failed multi-statement transaction rolls back with zero partial rows', async () => {
    await expect(
      withOrgTx(runtimePool, 'C', 'A', async (tx) => {
        await tx.query("INSERT INTO public.operations (org_id, id, created_by) VALUES ('A', 'rolled_back', 'C')")
        throw new Error('simulated allocation failure')
      }),
    ).rejects.toThrow('simulated allocation failure')

    const snap = await queryAllRows(sourceDb)
    expect(snap.ops.some((r) => r.id === 'rolled_back')).toBe(false)
  })

  it('PG-10: empty-string operation id is rejected with check_violation (23514)', async () => {
    let err: unknown
    try {
      await withOrgTx(runtimePool, 'C', 'A', async (tx) => {
        await tx.query("INSERT INTO public.operations (org_id, id, created_by) VALUES ('A', '', 'C')")
      })
    } catch (error) {
      err = error
    }
    expect(pgErrCode(err)).toBe('23514')
  })

  it('PG-11: pooled connection after COMMIT leaks zero actor/org context', async () => {
    const client = await runtimePool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.actor_id', 'C', true), set_config('app.org_id', 'A', true)")
      const inside = await client.query('SELECT count(*)::int AS n FROM public.operations')
      expect(inside.rows[0].n).toBe(2)
      await client.query('COMMIT')

      const outside = await client.query('SELECT count(*)::int AS n FROM public.operations')
      expect(outside.rows[0].n).toBe(0)
    } finally {
      client.release()
    }
  })

  it('PG-13: backup and restore into a separate DB matches snapshot, enforces RLS, and blocks replay', async () => {
    const before = await queryAllRows(sourceDb)
    const dumpPath = path.join(tempDir, 'backup.sql')
    const stats = await backupAndRestore(sourceDb, restoreDb, dumpPath)
    expect(stats.bytes).toBeGreaterThan(0)
    expect(fs.existsSync(dumpPath)).toBe(true)

    const restorePool = createRuntimePool(restoreDb)
    try {
      const preflight = await runPreflight(restorePool)
      assertPreflightSafe(preflight)
      const after = await queryAllRows(restoreDb)
      expect(after).toEqual(before)

      const aRestored = await withOrgTx(restorePool, 'C', 'A', async (tx) => {
        return (await tx.query('SELECT id FROM public.operations ORDER BY id')).rows.map((r) => r.id)
      })
      expect(aRestored).toEqual(['A1', 'race'])

      const cForeign = await withOrgTx(restorePool, 'C', 'B', async (tx) => {
        return (await tx.query('SELECT id FROM public.operations')).rows
      })
      expect(cForeign).toEqual([])

      let replayErr: unknown
      try {
        await withOrgTx(restorePool, 'C', 'A', async (tx) => {
          await tx.query("INSERT INTO public.operations (org_id, id, created_by) VALUES ('A', 'race', 'C')")
        })
      } catch (error) {
        replayErr = error
      }
      expect(pgErrCode(replayErr)).toBe('23505')
      expect(await queryAllRows(restoreDb)).toEqual(before)
    } finally {
      await restorePool.end()
    }
  })

  it('PG-14: fail-closed guards refuse remote host, non-allowlisted DB, overrides, same-DB restore, and existing files', () => {
    expect(() => assertDisposableHost('db.example.com')).toThrow()
    expect(() => assertDisposableDatabaseName('production')).toThrow()
    expect(() => assertDisposableUrl('postgresql://u:p@127.0.0.1:15432/catalina_01a_test?options=-c')).toThrow()
    expect(() => assertDisposableUrl('postgresql://u:p@127.0.0.1:15432/catalina_01a_test#frag')).toThrow()
    expect(() => assertDistinctDatabases(sourceDb, sourceDb)).toThrow()

    const emptyFile = path.join(tempDir, 'empty.sql')
    fs.writeFileSync(emptyFile, '')
    expect(() => assertNewFilePath(emptyFile)).toThrow()
    expect(fs.readFileSync(emptyFile).byteLength).toBe(0)

    const nonEmptyFile = path.join(tempDir, 'keep.sql')
    fs.writeFileSync(nonEmptyFile, 'keep-bytes')
    expect(() => assertNewFilePath(nonEmptyFile)).toThrow()
    expect(fs.readFileSync(nonEmptyFile, 'utf8')).toBe('keep-bytes')
  })

  it('negative controls: tamper proofs fail when RLS, role, PK, or is_local are weakened', async () => {
    await dropDatabaseIfExists(tamperDb)
    await bootstrapDatabase(tamperDb)
    await runMigrations(tamperDb)
    await seedDatabase(tamperDb)

    const admin = new Client({
      host: assertNonEmptyEnv('PGHOST'),
      port: Number(assertNonEmptyEnv('PGPORT')),
      database: tamperDb,
      user: assertNonEmptyEnv('PGUSER_ADMIN'),
      password: assertNonEmptyEnv('PGPASSWORD_ADMIN'),
      ssl: false,
    })
    await admin.connect()
    const tamperRuntime = createRuntimePool(tamperDb)
    try {
      // (a) Admin/superuser connection fails preflight guard
      const adminPreflight = (
        await admin.query(`
          SELECT
            current_database() AS current_database,
            current_user AS current_user,
            r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole,
            (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user) AS owned_tables,
            (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r' AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)) AS unprotected_tables
          FROM pg_roles r WHERE r.rolname = current_user
        `)
      ).rows[0]
      expect(() => assertPreflightSafe(adminPreflight)).toThrow()

      // (b) Disabling RLS exposes foreign rows and fails preflight
      await admin.query('ALTER TABLE public.operations DISABLE ROW LEVEL SECURITY')
      expect(() => assertPreflightSafe({ ...adminPreflight, rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, owned_tables: 0, unprotected_tables: 1 })).toThrow()
      const leaked = await withOrgTx(tamperRuntime, 'C', 'B', async (tx) => {
        return (await tx.query('SELECT org_id, id FROM public.operations ORDER BY org_id, id')).rows
      })
      expect(leaked.length).toBeGreaterThan(0)
      await admin.query('ALTER TABLE public.operations ENABLE ROW LEVEL SECURITY')

      // (c) Dropping PK allows duplicate operation rows
      await admin.query('ALTER TABLE public.operations DROP CONSTRAINT operations_pkey')
      await withOrgTx(tamperRuntime, 'C', 'A', async (tx) => {
        await tx.query("INSERT INTO public.operations (org_id, id, created_by) VALUES ('A', 'A1', 'C')")
      })
      const dupCount = await withOrgTx(tamperRuntime, 'C', 'A', async (tx) => {
        return (await tx.query("SELECT count(*)::int AS n FROM public.operations WHERE org_id = 'A' AND id = 'A1'")).rows[0].n
      })
      expect(dupCount).toBe(2)

      // (d) set_config(..., false) leaks tenant context across requests on the same pooled connection
      const pooled = await tamperRuntime.connect()
      try {
        await pooled.query("SELECT set_config('app.actor_id', 'C', false), set_config('app.org_id', 'A', false)")
        const bleed = await pooled.query('SELECT count(*)::int AS n FROM public.operations')
        expect(bleed.rows[0].n).toBeGreaterThan(0)
      } finally {
        await pooled.query('RESET ALL')
        pooled.release()
      }
    } finally {
      await tamperRuntime.end()
      await admin.end()
    }
  })
})
