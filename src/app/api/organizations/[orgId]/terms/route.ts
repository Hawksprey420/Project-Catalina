import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate, readSameOriginJson } from '@/lib/http'
import { createTerm } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId } = await context.params
    const body = await readSameOriginJson<{ label?: unknown; startsAt?: unknown; endsAt?: unknown }>(req)
    const term = await createTerm({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      label: typeof body?.label === 'string' ? body.label : '',
      startsAt: typeof body?.startsAt === 'string' ? body.startsAt : '',
      endsAt: typeof body?.endsAt === 'string' ? body.endsAt : '',
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, term }, { status: 201 })
  } catch (error) {
    return jsonError(error)
  }
}
