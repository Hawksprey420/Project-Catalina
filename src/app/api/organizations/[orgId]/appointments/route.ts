import { NextResponse } from 'next/server'
import { getRuntimePool } from '@/lib/db'
import { jsonError, readSameOriginJson } from '@/lib/http'
import { createAppointment, type AppointmentRole } from '@/lib/organizations'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(
  req: Request,
  context: { params: Promise<{ orgId: string }> },
) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    const { orgId } = await context.params
    const body = await readSameOriginJson<{ membershipId?: unknown; termId?: unknown; role?: unknown }>(req)
    const appointment = await createAppointment({
      pool: getRuntimePool(),
      actorPersonId: ctx.person.id,
      orgId,
      membershipId: typeof body?.membershipId === 'string' ? body.membershipId : '',
      termId: typeof body?.termId === 'string' ? body.termId : '',
      role: (typeof body?.role === 'string' ? body.role : '') as AppointmentRole,
      now: ctx.now,
    })
    return NextResponse.json({ ok: true, appointment }, { status: 201 })
  } catch (error) {
    return jsonError(error)
  }
}
