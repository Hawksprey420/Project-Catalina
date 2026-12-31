import { getAllowedActionsForRoles } from '@/lib/authorization'
import { jsonError, jsonPrivate } from '@/lib/http'
import { resolveSessionContext } from '@/lib/session'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const ctx = await resolveSessionContext(req)
    if (!ctx) {
      return jsonPrivate({ ok: false, code: 'UNAUTHORIZED', error: 'Sign in required' }, { status: 401 })
    }
    return jsonPrivate({
      ok: true,
      now: ctx.now.toISOString(),
      person: {
        id: ctx.person.id,
        email: ctx.person.email,
        displayName: ctx.person.displayName,
        isPlatformReviewer: ctx.person.isPlatformReviewer,
      },
      memberships: ctx.memberships.map((m) => ({
        ...m,
        allowedActions: getAllowedActionsForRoles(m.effectiveRoles),
      })),
      activeOrg: ctx.activeOrg
        ? {
            ...ctx.activeOrg,
            allowedActions: getAllowedActionsForRoles(ctx.activeOrg.effectiveRoles),
          }
        : null,
      requestedOrgDenied: ctx.requestedOrgDenied,
    })
  } catch (error) {
    return jsonError(error)
  }
}
