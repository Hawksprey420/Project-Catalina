import { getScopedReceipt } from '@/lib/collections'
import { getRuntimePool } from '@/lib/db'
import { jsonError, jsonPrivate } from '@/lib/http'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ orgId: string; receiptId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId, receiptId } = await context.params
    const data = await getScopedReceipt({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      receiptId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...data })
  } catch (error) {
    return jsonError(error)
  }
}
