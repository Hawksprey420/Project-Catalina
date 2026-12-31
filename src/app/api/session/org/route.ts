import { NextResponse } from 'next/server'
import { assertSameOrigin, jsonError, readSameOriginJson } from '@/lib/http'
import { ACTIVE_ORG_COOKIE, resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const body = await readSameOriginJson<{ orgId?: unknown }>(req)
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : ''
    if (!orgId) {
      return NextResponse.json({ ok: false, code: 'INVALID_INPUT', error: 'orgId is required' }, { status: 400 })
    }

    const ctx = await resolveSessionContext(req, { orgSelector: orgId })
    if (!ctx) {
      return NextResponse.json({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }

    if (!ctx.activeOrg) {
      const res = NextResponse.json(
        { ok: false, code: 'FORBIDDEN', error: 'You do not have active membership in that organization' },
        { status: 403 },
      )
      res.cookies.delete(ACTIVE_ORG_COOKIE)
      return res
    }

    const res = NextResponse.json({
      ok: true,
      now: ctx.now.toISOString(),
      activeOrg: ctx.activeOrg,
      memberships: ctx.memberships,
    })
    res.cookies.set(ACTIVE_ORG_COOKIE, ctx.activeOrg.orgId, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production' && req.url.startsWith('https://'),
    })
    return res
  } catch (error) {
    return jsonError(error)
  }
}

export async function DELETE(req: Request) {
  try {
    assertSameOrigin(req)
    const res = NextResponse.json({ ok: true })
    res.cookies.delete(ACTIVE_ORG_COOKIE)
    return res
  } catch (error) {
    return jsonError(error)
  }
}
