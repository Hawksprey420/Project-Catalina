import { NextResponse } from 'next/server'
import { getRuntimePool } from '@/lib/db'
import { jsonError, readSameOriginJson } from '@/lib/http'
import { listOrganizationRequests, submitOrganizationRequest } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const requests = await listOrganizationRequests({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      now: ctx.now,
    })
    return NextResponse.json({ ok: true, requests })
  } catch (error) {
    return jsonError(error)
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const body = await readSameOriginJson<{
      operationKey?: unknown
      proposedOrgId?: unknown
      proposedName?: unknown
    }>(req)
    const result = await submitOrganizationRequest({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      operationKey: typeof body?.operationKey === 'string' ? body.operationKey : '',
      proposedOrgId: typeof body?.proposedOrgId === 'string' ? body.proposedOrgId : '',
      proposedName: typeof body?.proposedName === 'string' ? body.proposedName : '',
      now: ctx.now,
    })
    return NextResponse.json({ ok: true, ...result }, { status: result.idempotent ? 200 : 201 })
  } catch (error) {
    return jsonError(error)
  }
}
