import type { PoolClient } from 'pg'
import { isTermActive } from './clock'
import { AppError, type AppointmentRole } from './organizations'

export type EffectiveRole = 'member' | AppointmentRole

export type CatalinaOrgAction =
  | 'org:view_self'
  | 'org:view_roster'
  | 'org:search_roster'
  | 'org:manage_memberships'
  | 'org:manage_terms'
  | 'org:manage_appointments'
  | 'org:export_treasury'
  | 'fee:issue'
  | 'dues:view_self'
  | 'collection:post_cash'
  | 'receipt:view_self'
  | 'receipt:view_org'
  | 'print:receipt'
  // Typed placeholder for 01F; enforcement and tests land in that iteration.
  | 'review:triage'

export const OFFICER_ROSTER_ROLES = [
  'org_admin',
  'treasurer',
  'collector',
  'fee_officer',
] as const satisfies readonly AppointmentRole[]

export const ORG_ACTION_ROLES: Record<CatalinaOrgAction, readonly EffectiveRole[]> = {
  'org:view_self': ['member', 'org_admin', 'treasurer', 'collector', 'fee_officer', 'activity_reviewer'],
  'org:view_roster': OFFICER_ROSTER_ROLES,
  'org:search_roster': OFFICER_ROSTER_ROLES,
  'org:manage_memberships': ['org_admin'],
  'org:manage_terms': ['org_admin'],
  'org:manage_appointments': ['org_admin'],
  'org:export_treasury': ['treasurer'],
  'fee:issue': ['fee_officer'],
  'dues:view_self': ['member'],
  'collection:post_cash': ['collector'],
  'receipt:view_self': ['member'],
  'receipt:view_org': ['collector', 'treasurer'],
  'print:receipt': ['member', 'collector', 'treasurer'],
  'review:triage': ['treasurer'],
}

export const IMPLEMENTED_01C_ORG_ACTIONS: readonly CatalinaOrgAction[] = [
  'org:view_self',
  'org:view_roster',
  'org:search_roster',
  'org:manage_memberships',
  'org:manage_terms',
  'org:manage_appointments',
  'org:export_treasury',
]

export const IMPLEMENTED_ORG_ACTIONS: readonly CatalinaOrgAction[] = [
  ...IMPLEMENTED_01C_ORG_ACTIONS,
  'fee:issue',
  'dues:view_self',
  'collection:post_cash',
  'receipt:view_self',
  'receipt:view_org',
  'print:receipt',
]

export function isActionAllowedForRoles(
  action: CatalinaOrgAction,
  effectiveRoles: readonly string[],
): boolean {
  const allowed = ORG_ACTION_ROLES[action]
  return effectiveRoles.some((role) => (allowed as readonly string[]).includes(role))
}

export function getAllowedActionsForRoles(effectiveRoles: readonly string[]): CatalinaOrgAction[] {
  return IMPLEMENTED_ORG_ACTIONS.filter((action) =>
    isActionAllowedForRoles(action, effectiveRoles),
  )
}

export interface ResolvedOrgAuth {
  membershipId: string
  orgId: string
  effectiveRoles: EffectiveRole[]
  allowedActions: CatalinaOrgAction[]
}

export async function resolveOrgAuthInTx(
  tx: PoolClient,
  params: { personId: string; orgId: string; now: Date },
): Promise<ResolvedOrgAuth | null> {
  const memRes = await tx.query(
    `SELECT m.id
     FROM public.memberships m
     JOIN public.organizations o ON o.id = m.org_id
     WHERE m.person_id = $1 AND m.org_id = $2 AND m.status = 'active' AND o.status = 'active'`,
    [params.personId, params.orgId],
  )
  if (!memRes.rowCount || memRes.rowCount === 0) {
    return null
  }
  const membershipId = memRes.rows[0].id as string

  const apptRes = await tx.query(
    `SELECT a.role, a.status, t.starts_at, t.ends_at
     FROM public.appointments a
     JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
     WHERE a.org_id = $1 AND a.membership_id = $2 AND a.status = 'active'`,
    [params.orgId, membershipId],
  )

  const extraRoles = new Set<AppointmentRole>()
  for (const row of apptRes.rows) {
    if (row.status === 'active' && isTermActive(row.starts_at, row.ends_at, params.now)) {
      extraRoles.add(row.role as AppointmentRole)
    }
  }

  const effectiveRoles: EffectiveRole[] = ['member', ...Array.from(extraRoles).sort()]
  return {
    membershipId,
    orgId: params.orgId,
    effectiveRoles,
    allowedActions: getAllowedActionsForRoles(effectiveRoles),
  }
}

export async function requireOrgActionInTx(
  tx: PoolClient,
  params: { personId: string; orgId: string; action: CatalinaOrgAction; now: Date },
): Promise<ResolvedOrgAuth> {
  const auth = await resolveOrgAuthInTx(tx, params)
  if (!auth || !isActionAllowedForRoles(params.action, auth.effectiveRoles)) {
    // Uniform denial prevents disclosing foreign organization existence or counts.
    throw new AppError('FORBIDDEN', 'Access denied for this organization action', 403)
  }
  return auth
}

export async function requirePlatformReviewerInTx(
  tx: PoolClient,
  personId: string,
): Promise<void> {
  const res = await tx.query('SELECT public.is_platform_reviewer($1) AS allowed', [personId])
  if (!res.rows[0]?.allowed) {
    throw new AppError('FORBIDDEN', 'Only a platform reviewer can decide organization requests', 403)
  }
}
