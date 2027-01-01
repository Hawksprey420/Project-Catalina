import { getRuntimePool } from '@/lib/db'
import { assertSameOrigin, jsonError, jsonPrivate } from '@/lib/http'
import { handleUnverifiedQrReturn } from '@/lib/qr-payments'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  context: { params: Promise<{ orgId: string; attemptId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    assertSameOrigin(req)
    const { orgId, attemptId } = await context.params
    const result = await handleUnverifiedQrReturn({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      attemptId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result }, { status: 200 })
  } catch (error) {
    return jsonError(error)
  }
}
