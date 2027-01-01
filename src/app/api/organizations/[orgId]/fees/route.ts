import { getRuntimePool } from '@/lib/db'
import { listOrganizationFeeSetup } from '@/lib/fees'
import { jsonError, jsonPrivate } from '@/lib/http'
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
    const setup = await listOrganizationFeeSetup({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...setup })
  } catch (error) {
    return jsonError(error)
  }
}
