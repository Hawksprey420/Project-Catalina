import { listOrganizationReviewItems, resolveOrganizationReviewItem } from '@/lib/collections'
import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate, readSameOriginJson } from '@/lib/http'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId } = await context.params
    const result = await listOrganizationReviewItems({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result })
  } catch (error) {
    return jsonError(error)
  }
}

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
      reviewItemId?: unknown
      resolutionNote?: unknown
    }>(req)

    const result = await resolveOrganizationReviewItem({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      reviewItemId: typeof body?.reviewItemId === 'string' ? body.reviewItemId : '',
      resolutionNote: typeof body?.resolutionNote === 'string' ? body.resolutionNote : '',
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result })
  } catch (error) {
    return jsonError(error)
  }
}
