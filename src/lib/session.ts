import type { Pool } from 'pg'
import { getAuth } from './auth'
import { isTermActive, resolveRequestNow } from './clock'
import { getRuntimePool, withAuthUserTx, withPersonTx } from './db'
import type { AppointmentRole } from './organizations'

export const ACTIVE_ORG_COOKIE = 'catalina_active_org'

export interface SessionPerson {
  id: string
  authUserId: string
  email: string
  displayName: string
  isPlatformReviewer: boolean
}

export interface SessionMembershipSummary {
  membershipId: string
  orgId: string
  orgName: string
  effectiveRoles: string[]
}

export interface SessionContext {
  person: SessionPerson
  now: Date
  memberships: SessionMembershipSummary[]
  activeOrg: SessionMembershipSummary | null
  requestedOrgDenied: boolean
}

export function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim())
    }
  }
  return null
}

export async function getSessionContextForPerson(params: {
  pool: Pool
  person: SessionPerson
  orgSelector?: string | null
  now: Date
}): Promise<SessionContext> {
  const memberships = await withPersonTx(
    params.pool,
    params.person.id,
    async (tx) => {
      const memRes = await tx.query(
        `SELECT m.id AS membership_id, m.org_id, o.name AS org_name
         FROM public.memberships m
         JOIN public.organizations o ON o.id = m.org_id
         WHERE m.person_id = $1 AND m.status = 'active' AND o.status = 'active'
         ORDER BY o.id ASC`,
        [params.person.id],
      )

      const apptRes = await tx.query(
        `SELECT a.org_id, a.role, a.status, t.starts_at, t.ends_at
         FROM public.appointments a
         JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
         JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
         WHERE m.person_id = $1 AND m.status = 'active'`,
        [params.person.id],
      )

      const rolesByOrg = new Map<string, Set<string>>()
      for (const row of apptRes.rows) {
        if (row.status === 'active' && isTermActive(row.starts_at, row.ends_at, params.now)) {
          const set = rolesByOrg.get(row.org_id) ?? new Set<string>()
          set.add(row.role as AppointmentRole)
          rolesByOrg.set(row.org_id, set)
        }
      }

      return memRes.rows.map((row) => {
        const extra = rolesByOrg.get(row.org_id) ?? new Set<string>()
        const roles = ['member', ...Array.from(extra).sort()]
        return {
          membershipId: row.membership_id as string,
          orgId: row.org_id as string,
          orgName: row.org_name as string,
          effectiveRoles: roles,
        }
      })
    },
    params.now,
  )

  const selector = params.orgSelector?.trim() || null
  if (selector) {
    const match = memberships.find((m) => m.orgId === selector) ?? null
    return {
      person: params.person,
      now: params.now,
      memberships,
      activeOrg: match,
      requestedOrgDenied: match === null,
    }
  }

  return {
    person: params.person,
    now: params.now,
    memberships,
    activeOrg: memberships[0] ?? null,
    requestedOrgDenied: false,
  }
}

export async function resolveSessionContext(
  req: Request,
  opts?: { orgSelector?: string | null; now?: Date },
): Promise<SessionContext | null> {
  const session = await getAuth().api.getSession({ headers: req.headers })
  if (!session?.user?.id) {
    return null
  }

  const pool = getRuntimePool()
  const person = await withAuthUserTx(pool, session.user.id, async (tx) => {
    const res = await tx.query(
      `SELECT id, auth_user_id, email, display_name, is_platform_reviewer
       FROM public.people
       WHERE auth_user_id = $1`,
      [session.user.id],
    )
    if (!res.rowCount || res.rowCount === 0) return null
    const row = res.rows[0]
    return {
      id: row.id as string,
      authUserId: row.auth_user_id as string,
      email: row.email as string,
      displayName: row.display_name as string,
      isPlatformReviewer: Boolean(row.is_platform_reviewer),
    } satisfies SessionPerson
  })

  if (!person) return null

  const selector =
    opts?.orgSelector !== undefined
      ? opts.orgSelector
      : readCookieValue(req.headers.get('cookie'), ACTIVE_ORG_COOKIE)
  const now = opts?.now ?? resolveRequestNow(req)
  return getSessionContextForPerson({ pool, person, orgSelector: selector, now })
}
