import { NextResponse } from 'next/server'
import { getRuntimePool } from '@/lib/db'
import { jsonError } from '@/lib/http'
import { getOrganizationWorkspace } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId } = await context.params
    const workspace = await getOrganizationWorkspace({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      now: ctx.now,
    })
    return NextResponse.json({ ok: true, ...workspace })
  } catch (error) {
    return jsonError(error)
  }
}
