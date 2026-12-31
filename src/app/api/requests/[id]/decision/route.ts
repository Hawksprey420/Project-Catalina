import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate, readSameOriginJson } from '@/lib/http'
import { decideOrganizationRequest } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { id } = await context.params
    const body = await readSameOriginJson<{ decision?: unknown; reason?: unknown }>(req)
    const decision = body?.decision === 'approved' || body?.decision === 'rejected' ? body.decision : null
    if (!decision) {
      return jsonPrivate(
        { ok: false, code: 'INVALID_INPUT', error: 'decision must be approved or rejected' },
        { status: 400 },
      )
    }

    const result = await decideOrganizationRequest({
      pool: getRuntimePool(),
      reviewerPersonId: ctx.person.id,
      requestId: id,
      decision,
      reason: typeof body?.reason === 'string' ? body.reason : null,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result })
  } catch (error) {
    return jsonError(error)
  }
}
