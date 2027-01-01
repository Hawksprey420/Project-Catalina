import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate, readSameOriginJson } from '@/lib/http'
import { createQrCheckoutAttempt } from '@/lib/qr-payments'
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
    const body = await readSameOriginJson<{ obligationId?: unknown }>(req)

    const result = await createQrCheckoutAttempt({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      obligationId: typeof body?.obligationId === 'string' ? body.obligationId : '',
      now: ctx.now,
    })

    return jsonPrivate({ ok: true, ...result }, { status: 201 })
  } catch (error) {
    return jsonError(error)
  }
}
