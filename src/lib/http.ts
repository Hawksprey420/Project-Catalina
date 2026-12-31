import { NextResponse } from 'next/server'
import { loadLocalEnvFile } from './db'
import { AppError } from './organizations'

function getTrustedOrigins(): Set<string> {
  loadLocalEnvFile()
  const origins = new Set<string>(['http://127.0.0.1:3101', 'http://localhost:3101'])
  const baseUrl = process.env.BETTER_AUTH_URL
  if (baseUrl) {
    try {
      origins.add(new URL(baseUrl).origin)
    } catch {
      // Ignore malformed env value; default loopback origins remain enforced.
    }
  }
  return origins
}

export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get('origin')
  if (!origin || !getTrustedOrigins().has(origin)) {
    throw new AppError('FORBIDDEN', 'Cross-origin or missing Origin header rejected', 403)
  }
}

export async function readSameOriginJson<T>(req: Request): Promise<T> {
  assertSameOrigin(req)
  const contentType = req.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new AppError('INVALID_INPUT', 'Content-Type must be application/json', 400)
  }
  try {
    return (await req.json()) as T
  } catch {
    throw new AppError('INVALID_INPUT', 'Malformed JSON request body', 400)
  }
}

export const PRIVATE_NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private, max-age=0',
  Vary: 'Cookie',
} as const

export function jsonPrivate(data: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers)
  for (const [key, value] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
    headers.set(key, value)
  }
  return NextResponse.json(data, { ...init, headers })
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value)
  const neutralized = /^[=+\-@\t\r\n]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replaceAll('"', '""')}"`
  }
  return neutralized
}

export function jsonError(error: unknown) {
  if (error instanceof AppError) {
    return jsonPrivate({ ok: false, code: error.code, error: error.message }, { status: error.status })
  }
  return jsonPrivate(
    {
      ok: false,
      code: 'INTERNAL_ERROR',
      error: 'Unexpected server error',
    },
    { status: 500 },
  )
}
