import fs from 'node:fs'

export const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
export const ALLOWED_DISPOSABLE_DBS = new Set([
  'catalina_01a_test',
  'catalina_01a_restore_test',
  'catalina_01a_tamper_test',
])
export const DISPOSABLE_DB_COMMENT = 'catalina-disposable-01a'
export const DISPOSABLE_MARKER = 'catalina-01a-disposable'

export interface TargetConfig {
  host: string
  port: number
  database: string
  user: string
  password: string
}

export function assertDisposableHost(host: string): void {
  const normalized = host.trim().toLowerCase()
  if (!ALLOWED_LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(`Refusing non-loopback PostgreSQL host: ${host}`)
  }
}

export function assertDisposableDatabaseName(database: string): void {
  const normalized = database.trim()
  if (!ALLOWED_DISPOSABLE_DBS.has(normalized)) {
    throw new Error(`Refusing non-allowlisted database name: ${database}`)
  }
}

export function assertDisposableUrl(rawUrl: string): URL {
  if (rawUrl.includes('#')) {
    throw new Error('Refusing database URL with fragment override')
  }
  const parsed = new URL(rawUrl)
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`Refusing unsupported database protocol: ${parsed.protocol}`)
  }
  if (parsed.search.length > 0) {
    throw new Error(`Refusing database URL with query overrides: ${parsed.search}`)
  }
  assertDisposableHost(parsed.hostname)
  const dbName = parsed.pathname.replace(/^\/+/, '')
  assertDisposableDatabaseName(dbName)
  return parsed
}

export function assertNewFilePath(filePath: string): void {
  if (fs.existsSync(filePath)) {
    throw new Error(`Refusing to overwrite existing file: ${filePath}`)
  }
}

export function assertDistinctDatabases(sourceDb: string, targetDb: string): void {
  assertDisposableDatabaseName(sourceDb)
  assertDisposableDatabaseName(targetDb)
  if (sourceDb === targetDb) {
    throw new Error(`Refusing restore into source database: ${sourceDb}`)
  }
}

export function assertDisposableTarget(config: TargetConfig): void {
  assertDisposableHost(config.host)
  assertDisposableDatabaseName(config.database)
  if (!config.user.trim()) {
    throw new Error('Missing database user')
  }
  if (!config.password) {
    throw new Error(`Missing password for database user: ${config.user}`)
  }
}

export function assertNonEmptyEnv(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name]
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value.trim()
}
