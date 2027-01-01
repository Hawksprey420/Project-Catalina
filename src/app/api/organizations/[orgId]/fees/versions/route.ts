import { getRuntimePool } from '@/lib/db'
import { createChargeVersion } from '@/lib/fees'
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
      familyId?: unknown
      termId?: unknown
      amount?: unknown
      amountCentavos?: unknown
      currency?: unknown
      accreditationFactId?: unknown
      revalidationFactId?: unknown
      feeApprovalFactId?: unknown
      increasePlebisciteFactId?: unknown
      increaseUsgConfirmationFactId?: unknown
    }>(req)

    const version = await createChargeVersion({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      familyId: typeof body?.familyId === 'string' ? body.familyId : '',
      termId: typeof body?.termId === 'string' ? body.termId : '',
      amount: body?.amount,
      amountCentavos: body?.amountCentavos,
      currency: body?.currency,
      accreditationFactId:
        typeof body?.accreditationFactId === 'string' ? body.accreditationFactId : '',
      revalidationFactId:
        typeof body?.revalidationFactId === 'string' ? body.revalidationFactId : '',
      feeApprovalFactId:
        typeof body?.feeApprovalFactId === 'string' ? body.feeApprovalFactId : '',
      increasePlebisciteFactId:
        typeof body?.increasePlebisciteFactId === 'string' ? body.increasePlebisciteFactId : null,
      increaseUsgConfirmationFactId:
        typeof body?.increaseUsgConfirmationFactId === 'string'
          ? body.increaseUsgConfirmationFactId
          : null,
      now: ctx.now,
    })

    return jsonPrivate({ ok: true, chargeVersion: version }, { status: 201 })
  } catch (error) {
    return jsonError(error)
  }
}
