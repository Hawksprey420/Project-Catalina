import { NextResponse } from 'next/server'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const ctx = await resolveSessionContext(req)
  if (!ctx) {
    return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
  }
  return NextResponse.json({
    ok: true,
    now: ctx.now.toISOString(),
    person: {
      id: ctx.person.id,
      email: ctx.person.email,
      displayName: ctx.person.displayName,
      isPlatformReviewer: ctx.person.isPlatformReviewer,
    },
    memberships: ctx.memberships,
    activeOrg: ctx.activeOrg,
    requestedOrgDenied: ctx.requestedOrgDenied,
  })
}
