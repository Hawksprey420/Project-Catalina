import { betterAuth } from 'better-auth'
import { getAuthPool, loadLocalEnvFile } from './db'
import { assertNonEmptyEnv } from './db-guard'

let cachedAuth: ReturnType<typeof createAuthInstance> | null = null

function createAuthInstance() {
  loadLocalEnvFile()
  return betterAuth({
    database: getAuthPool(),
    secret: assertNonEmptyEnv('BETTER_AUTH_SECRET'),
    baseURL: assertNonEmptyEnv('BETTER_AUTH_URL'),
    emailAndPassword: {
      enabled: true,
    },
    trustedOrigins: ['http://127.0.0.1:3101', 'http://localhost:3101'],
  })
}

export function getAuth() {
  if (!cachedAuth) cachedAuth = createAuthInstance()
  return cachedAuth
}
