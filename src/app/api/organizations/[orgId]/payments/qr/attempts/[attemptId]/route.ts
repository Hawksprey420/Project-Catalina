import { getRuntimePool } from '@/lib/db'
import { assertSameOrigin, jsonError, jsonPrivate } from '@/lib/http'
import { cancelQrCheckoutAttempt, getQrCheckoutAttempt } from '@/lib/qr-payments'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ orgId: string; attemptId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId, attemptId } = await context.params
    const result = await getQrCheckoutAttempt({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      attemptId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result })
  } catch (error) {
    return jsonError(error)
  }
}

export async function DELETE(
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
    const result = await cancelQrCheckoutAttempt({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      attemptId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...result })
  } catch (error) {
    return jsonError(error)
  }
}
