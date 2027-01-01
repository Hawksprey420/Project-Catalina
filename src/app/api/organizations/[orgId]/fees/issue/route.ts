import { getRuntimePool } from '@/lib/db'
import { commitFeeIssuance } from '@/lib/fees'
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
      operationKey?: unknown
      targetMembershipIds?: unknown
    }>(req)

    const result = await commitFeeIssuance({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      chargeVersionId: typeof body?.chargeVersionId === 'string' ? body.chargeVersionId : '',
      operationKey: typeof body?.operationKey === 'string' ? body.operationKey : '',
      targetMembershipIds: body?.targetMembershipIds as string[] | null | undefined,
      now: ctx.now,
    })

    const status = result.idempotent || result.batch.status === 'partial' ? 200 : 201
    return jsonPrivate({ ok: true, ...result }, { status })
  } catch (error) {
    return jsonError(error)
  }
}
