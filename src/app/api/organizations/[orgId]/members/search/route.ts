import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate } from '@/lib/http'
import { searchOrganizationMembers } from '@/lib/organizations'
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
    const url = new URL(req.url)
    const query = url.searchParams.get('q') ?? ''
    const rawLimit = url.searchParams.get('limit')
    const limit = rawLimit !== null ? Number(rawLimit) : undefined

    const result = await searchOrganizationMembers({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      query,
      limit,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result })
  } catch (error) {
    return jsonError(error)
  }
}
