import { getAllowedActionsForRoles } from '@/lib/authorization'
import { assertSameOrigin, jsonError, jsonPrivate, readSameOriginJson } from '@/lib/http'
import { ACTIVE_ORG_COOKIE, resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const body = await readSameOriginJson<{ orgId?: unknown }>(req)
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : ''

    const ctx = await resolveSessionContext(req, { orgSelector: orgId || null })
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    if (!orgId) {
      return jsonPrivate({ ok: false, code: 'INVALID_INPUT', error: 'orgId is required' }, { status: 400 })
    }

    if (!ctx.activeOrg) {
      const res = jsonPrivate(
        { ok: false, code: 'FORBIDDEN', error: 'Access denied for this organization action' },
        { status: 403 },
      )
      res.cookies.delete(ACTIVE_ORG_COOKIE)
      return res
    }

    const res = jsonPrivate({
      ok: true,
      now: ctx.now.toISOString(),
      activeOrg: {
        ...ctx.activeOrg,
        allowedActions: getAllowedActionsForRoles(ctx.activeOrg.effectiveRoles),
      },
      memberships: ctx.memberships.map((m) => ({
        ...m,
        allowedActions: getAllowedActionsForRoles(m.effectiveRoles),
      })),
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
    const res = jsonPrivate({ ok: true })
    res.cookies.delete(ACTIVE_ORG_COOKIE)
    return res
  } catch (error) {
    return jsonError(error)
  }
}
