import { getRuntimePool } from '@/lib/db'
import { previewFeeIssuance } from '@/lib/fees'
import { jsonError, jsonPrivate, readSameOriginJson } from '@/lib/http'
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
    const body = await readSameOriginJson<{
      chargeVersionId?: unknown
      targetMembershipIds?: unknown
    }>(req)

    const preview = await previewFeeIssuance({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      chargeVersionId: typeof body?.chargeVersionId === 'string' ? body.chargeVersionId : '',
      targetMembershipIds: body?.targetMembershipIds as string[] | null | undefined,
      now: ctx.now,
    })

    return jsonPrivate({ ok: true, ...preview })
  } catch (error) {
    return jsonError(error)
  }
}
