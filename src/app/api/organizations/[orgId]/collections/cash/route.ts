import { listCollectorCashConsole, postCashCollection } from '@/lib/collections'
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
    const consoleData = await listCollectorCashConsole({
      pool: getRuntimePool(),
      personId: ctx.person.id,
      orgId,
      now: ctx.now,
    })
    return jsonPrivate({ ok: true, ...consoleData })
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
      obligationId?: unknown
      drawerId?: unknown
      operationKey?: unknown
      amount?: unknown
      amountCentavos?: unknown
      currency?: unknown
      correlationRef?: unknown
      businessAt?: unknown
    }>(req)

    const result = await postCashCollection({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      obligationId: typeof body?.obligationId === 'string' ? body.obligationId : '',
      drawerId: typeof body?.drawerId === 'string' ? body.drawerId : '',
      operationKey: typeof body?.operationKey === 'string' ? body.operationKey : '',
      amount: body?.amount,
      amountCentavos: body?.amountCentavos,
      currency: body?.currency,
      correlationRef: body?.correlationRef,
      businessAt: body?.businessAt,
      now: ctx.now,
    })

    return jsonPrivate({ ok: true, ...result }, { status: result.idempotent ? 200 : 201 })
  } catch (error) {
    return jsonError(error)
  }
}
