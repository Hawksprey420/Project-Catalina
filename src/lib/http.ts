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

export function jsonError(error: unknown) {
  if (error instanceof AppError) {
    return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status })
  }
  return NextResponse.json(
    {
      ok: false,
      code: 'INTERNAL_ERROR',
      error: 'Unexpected server error',
    },
    { status: 500 },
  )
}
