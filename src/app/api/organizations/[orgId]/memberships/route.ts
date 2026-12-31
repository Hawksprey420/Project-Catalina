import { NextResponse } from 'next/server'
import { getRuntimePool } from '@/lib/db'
import { jsonError, readSameOriginJson } from '@/lib/http'
import { createMembership } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId } = await context.params
    const body = await readSameOriginJson<{ personId?: unknown }>(req)
    const membership = await createMembership({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      targetPersonId: typeof body?.personId === 'string' ? body.personId : '',
      now: ctx.now,
    })
    return NextResponse.json({ ok: true, membership }, { status: 201 })
  } catch (error) {
    return jsonError(error)
  }
}
