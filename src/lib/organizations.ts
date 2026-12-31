import crypto from 'node:crypto'
import type { Pool } from 'pg'
import {
  isActionAllowedForRoles,
  requireOrgActionInTx,
  requirePlatformReviewerInTx,
} from './authorization'
import { isTermActive } from './clock'
import { withPersonOrgTx, withPersonTx } from './db'
import { escapeCsvCell } from './http'

export type AppointmentRole =
  | 'org_admin'
  | 'treasurer'
  | 'collector'
  | 'fee_officer'
  | 'activity_reviewer'

export type AppErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'STALE_DECISION'
  | 'OVERLAPPING_EXCLUSIVE_APPOINTMENT'
  | 'INVALID_INPUT'

export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly status: number,
  ) {
    super(message)
  }
}

export interface OrganizationRequestRecord {
  id: string
  applicant_person_id: string
  operation_key: string
  proposed_org_id: string
  proposed_name: string
  status: 'pending' | 'approved' | 'rejected'
  reviewer_person_id: string | null
  decision_reason: string | null
  decided_at: string | null
  resulting_organization_id: string | null
  created_at: string
}

function pgErrCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('INVALID_INPUT', `${field} is required`, 400)
  }
  return value.trim()
}

function normalizeOrgId(value: unknown): string {
  const id = requireNonEmpty(value, 'proposedOrgId')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new AppError(
      'INVALID_INPUT',
      'Organization ID must use letters, digits, underscores, or hyphens',
      400,
    )
  }
  return id
}

const VALID_ROLES = new Set<AppointmentRole>([
  'org_admin',
  'treasurer',
  'collector',
  'fee_officer',
  'activity_reviewer',
])

export async function submitOrganizationRequest(params: {
  pool: Pool
  personId: string
  operationKey: string
  proposedOrgId: string
  proposedName: string
  now: Date
}): Promise<{ request: OrganizationRequestRecord; idempotent: boolean }> {
  const operationKey = requireNonEmpty(params.operationKey, 'operationKey')
  const proposedOrgId = normalizeOrgId(params.proposedOrgId)
  const proposedName = requireNonEmpty(params.proposedName, 'proposedName')

  return withPersonTx(
    params.pool,
    params.personId,
    async (tx) => {
      const existing = await tx.query(
        `SELECT * FROM public.organization_requests
         WHERE applicant_person_id = $1 AND operation_key = $2`,
        [params.personId, operationKey],
      )
      if (existing.rowCount && existing.rowCount > 0) {
        const row = existing.rows[0] as OrganizationRequestRecord
        if (row.proposed_org_id === proposedOrgId && row.proposed_name === proposedName) {
          return { request: row, idempotent: true }
        }
        throw new AppError(
          'CONFLICT',
          'Operation key was already used with different request details',
          409,
        )
      }

      const id = `req_${crypto.randomUUID().slice(0, 12)}`
      let inserted: OrganizationRequestRecord
      try {
        const res = await tx.query(
          `INSERT INTO public.organization_requests
             (id, applicant_person_id, operation_key, proposed_org_id, proposed_name, status, created_at)
           VALUES ($1, $2, $3, $4, $5, 'pending', $6)
           RETURNING *`,
          [id, params.personId, operationKey, proposedOrgId, proposedName, params.now.toISOString()],
        )
        inserted = res.rows[0] as OrganizationRequestRecord
      } catch (error) {
        if (pgErrCode(error) === '23505') {
          const retry = await tx.query(
            `SELECT * FROM public.organization_requests
             WHERE applicant_person_id = $1 AND operation_key = $2`,
            [params.personId, operationKey],
          )
          if (retry.rowCount && retry.rowCount > 0) {
            const row = retry.rows[0] as OrganizationRequestRecord
            if (row.proposed_org_id === proposedOrgId && row.proposed_name === proposedName) {
              return { request: row, idempotent: true }
            }
          }
          throw new AppError('CONFLICT', 'Conflicting request submission', 409)
        }
        throw error
      }

      await tx.query(
        `INSERT INTO public.organization_request_audit
           (request_id, action, actor_person_id, recorded_at)
         VALUES ($1, 'submitted', $2, $3)`,
        [inserted.id, params.personId, params.now.toISOString()],
      )
      return { request: inserted, idempotent: false }
    },
    params.now,
  )
}

export async function listOrganizationRequests(params: {
  pool: Pool
  personId: string
  now: Date
}): Promise<OrganizationRequestRecord[]> {
  return withPersonTx(
    params.pool,
    params.personId,
    async (tx) => {
      const res = await tx.query(
        'SELECT * FROM public.organization_requests ORDER BY created_at DESC, id ASC',
      )
      return res.rows as OrganizationRequestRecord[]
    },
    params.now,
  )
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

export async function decideOrganizationRequest(params: {
  pool: Pool
  reviewerPersonId: string
  requestId: string
  decision: 'approved' | 'rejected'
  reason?: string | null
  now: Date
}): Promise<{
  request: OrganizationRequestRecord
  organization: { id: string; name: string; status: string } | null
  idempotent: boolean
}> {
  const requestId = requireNonEmpty(params.requestId, 'requestId')
  if (params.decision !== 'approved' && params.decision !== 'rejected') {
    throw new AppError('INVALID_INPUT', 'Decision must be approved or rejected', 400)
  }
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim() : ''
  if (params.decision === 'rejected' && !cleanReason) {
    throw new AppError('INVALID_INPUT', 'Rejection reason is required', 400)
  }

  return withPersonTx(
    params.pool,
    params.reviewerPersonId,
    async (tx) => {
      await requirePlatformReviewerInTx(tx, params.reviewerPersonId)

      const visible = await tx.query(
        'SELECT applicant_person_id FROM public.organization_requests WHERE id = $1',
        [requestId],
      )
      if (!visible.rowCount || visible.rowCount === 0) {
        throw new AppError('NOT_FOUND', 'Organization request not found', 404)
      }
      if (visible.rows[0].applicant_person_id === params.reviewerPersonId) {
        throw new AppError('FORBIDDEN', 'A reviewer cannot decide their own organization request', 403)
      }

      const locked = await tx.query(
        'SELECT * FROM public.organization_requests WHERE id = $1 FOR UPDATE',
        [requestId],
      )
      if (!locked.rowCount || locked.rowCount === 0) {
        throw new AppError('NOT_FOUND', 'Organization request not found', 404)
      }

      const current = locked.rows[0] as OrganizationRequestRecord
      if (current.status !== 'pending') {
        if (current.status === params.decision && current.status === 'approved') {
          const orgRes = await tx.query(
            'SELECT id, name, status FROM public.organizations WHERE id = $1',
            [current.resulting_organization_id],
          )
          return {
            request: current,
            organization: (orgRes.rows[0] as { id: string; name: string; status: string }) ?? null,
            idempotent: true,
          }
        }
        if (current.status === params.decision && current.status === 'rejected') {
          return { request: current, organization: null, idempotent: true }
        }
        throw new AppError(
          'STALE_DECISION',
          `This request was already ${current.status}. Refresh to review the recorded decision.`,
          409,
        )
      }

      if (params.decision === 'approved') {
        let org: { id: string; name: string; status: string }
        try {
          const orgRes = await tx.query(
            `INSERT INTO public.organizations (id, name, status, approved_request_id, created_at)
             VALUES ($1, $2, 'active', $3, $4)
             RETURNING id, name, status`,
            [current.proposed_org_id, current.proposed_name, current.id, params.now.toISOString()],
          )
          org = orgRes.rows[0] as { id: string; name: string; status: string }
        } catch (error) {
          if (pgErrCode(error) === '23505') {
            throw new AppError('CONFLICT', 'Organization ID already exists', 409)
          }
          throw error
        }

        const updatedRes = await tx.query(
          `UPDATE public.organization_requests
           SET status = 'approved',
               reviewer_person_id = $2,
               decision_reason = $3,
               decided_at = $4,
               resulting_organization_id = $5
           WHERE id = $1
           RETURNING *`,
          [
            current.id,
            params.reviewerPersonId,
            cleanReason || null,
            params.now.toISOString(),
            org.id,
          ],
        )
        const updated = updatedRes.rows[0] as OrganizationRequestRecord

        await tx.query(
          `INSERT INTO public.organization_request_audit
             (request_id, action, actor_person_id, reason, resulting_organization_id, recorded_at)
           VALUES ($1, 'approved', $2, $3, $4, $5)`,
          [current.id, params.reviewerPersonId, cleanReason || null, org.id, params.now.toISOString()],
        )

        return { request: updated, organization: org, idempotent: false }
      }

      const updatedRes = await tx.query(
        `UPDATE public.organization_requests
         SET status = 'rejected',
             reviewer_person_id = $2,
             decision_reason = $3,
             decided_at = $4
         WHERE id = $1
         RETURNING *`,
        [current.id, params.reviewerPersonId, cleanReason, params.now.toISOString()],
      )
      const updated = updatedRes.rows[0] as OrganizationRequestRecord

      await tx.query(
        `INSERT INTO public.organization_request_audit
           (request_id, action, actor_person_id, reason, recorded_at)
         VALUES ($1, 'rejected', $2, $3, $4)`,
        [current.id, params.reviewerPersonId, cleanReason, params.now.toISOString()],
      )

      return { request: updated, organization: null, idempotent: false }
    },
    params.now,
  )
}

export async function getOrganizationWorkspace(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      const auth = await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'org:view_self',
        now: params.now,
      })

      const orgRes = await tx.query(
        'SELECT id, name, status, approved_request_id, created_at FROM public.organizations WHERE id = $1',
        [orgId],
      )
      if (!orgRes.rowCount || orgRes.rowCount === 0) {
        throw new AppError('FORBIDDEN', 'Access denied for this organization action', 403)
      }

      const viewScope = isActionAllowedForRoles('org:view_roster', auth.effectiveRoles)
        ? ('officer_roster' as const)
        : ('member_self' as const)

      const membershipsRes =
        viewScope === 'officer_roster'
          ? await tx.query(
              `SELECT m.id, m.org_id, m.person_id, m.status, m.created_at, p.display_name, p.email
               FROM public.memberships m
               JOIN public.people p ON p.id = m.person_id
               WHERE m.org_id = $1
               ORDER BY p.display_name ASC, m.id ASC`,
              [orgId],
            )
          : await tx.query(
              `SELECT m.id, m.org_id, m.person_id, m.status, m.created_at, p.display_name, p.email
               FROM public.memberships m
               JOIN public.people p ON p.id = m.person_id
               WHERE m.org_id = $1 AND m.person_id = $2
               ORDER BY p.display_name ASC, m.id ASC`,
              [orgId, params.personId],
            )

      const termsRes = await tx.query(
        `SELECT id, org_id, label, starts_at, ends_at, created_at
         FROM public.terms
         WHERE org_id = $1
         ORDER BY starts_at DESC, id ASC`,
        [orgId],
      )

      const apptsRes =
        viewScope === 'officer_roster'
          ? await tx.query(
              `SELECT a.id, a.org_id, a.membership_id, a.term_id, a.role, a.status,
                      a.assigned_by_person_id, a.created_at,
                      m.person_id, m.status AS membership_status, p.display_name, t.label AS term_label, t.starts_at, t.ends_at
               FROM public.appointments a
               JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
               JOIN public.people p ON p.id = m.person_id
               JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
               WHERE a.org_id = $1
               ORDER BY t.starts_at DESC, a.role ASC, a.id ASC`,
              [orgId],
            )
          : await tx.query(
              `SELECT a.id, a.org_id, a.membership_id, a.term_id, a.role, a.status,
                      a.assigned_by_person_id, a.created_at,
                      m.person_id, m.status AS membership_status, p.display_name, t.label AS term_label, t.starts_at, t.ends_at
               FROM public.appointments a
               JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
               JOIN public.people p ON p.id = m.person_id
               JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
               WHERE a.org_id = $1 AND m.person_id = $2
               ORDER BY t.starts_at DESC, a.role ASC, a.id ASC`,
              [orgId, params.personId],
            )

      const appointments = apptsRes.rows.map((row) => {
        const activeNow =
          row.status === 'active' &&
          row.membership_status === 'active' &&
          isTermActive(row.starts_at, row.ends_at, params.now)
        return { ...row, active_now: activeNow }
      })

      const treasRes = await tx.query(
        'SELECT public.get_active_org_treasurer_person_id($1) AS person_id',
        [orgId],
      )
      const activeTreasurerPersonId = (treasRes.rows[0]?.person_id as string | null) ?? null

      const totals =
        viewScope === 'officer_roster'
          ? {
              activeMembers: membershipsRes.rows.filter((m) => m.status === 'active').length,
              inactiveMembers: membershipsRes.rows.filter((m) => m.status === 'inactive').length,
              activeOfficers: new Set(
                appointments.filter((a) => a.active_now).map((a) => a.person_id as string),
              ).size,
            }
          : null

      return {
        now: params.now.toISOString(),
        organization: orgRes.rows[0],
        viewScope,
        effectiveRoles: auth.effectiveRoles,
        allowedActions: auth.allowedActions,
        treasurerStatus: activeTreasurerPersonId ? ('assigned' as const) : ('vacant' as const),
        activeTreasurerPersonId,
        totals,
        memberships: membershipsRes.rows,
        terms: termsRes.rows.map((t) => ({
          ...t,
          active_now: isTermActive(t.starts_at, t.ends_at, params.now),
        })),
        appointments,
      }
    },
    params.now,
  )
}

export async function searchOrganizationMembers(params: {
  pool: Pool
  personId: string
  orgId: string
  query: string
  limit?: number
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const trimmed = typeof params.query === 'string' ? params.query.trim() : ''
  const limit = Number.isFinite(params.limit)
    ? Math.min(Math.max(Math.trunc(params.limit as number), 1), 50)
    : 20

  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'org:search_roster',
        now: params.now,
      })

      const pattern = `%${escapeLikePattern(trimmed)}%`
      const res =
        trimmed.length === 0
          ? await tx.query(
              `SELECT m.id AS membership_id, m.org_id, m.person_id, m.status, p.display_name, p.email
               FROM public.memberships m
               JOIN public.people p ON p.id = m.person_id
               WHERE m.org_id = $1
               ORDER BY p.display_name ASC, m.id ASC
               LIMIT $2`,
              [orgId, limit],
            )
          : await tx.query(
              `SELECT m.id AS membership_id, m.org_id, m.person_id, m.status, p.display_name, p.email
               FROM public.memberships m
               JOIN public.people p ON p.id = m.person_id
               WHERE m.org_id = $1
                 AND (
                   p.id ILIKE $2 ESCAPE '\\'
                   OR p.display_name ILIKE $2 ESCAPE '\\'
                   OR p.email ILIKE $2 ESCAPE '\\'
                   OR m.id ILIKE $2 ESCAPE '\\'
                 )
               ORDER BY p.display_name ASC, m.id ASC
               LIMIT $3`,
              [orgId, pattern, limit],
            )

      return {
        orgId,
        query: trimmed,
        count: res.rows.length,
        results: res.rows,
      }
    },
    params.now,
  )
}

export async function exportOrganizationTreasurySummary(params: {
  pool: Pool
  personId: string
  orgId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  return withPersonOrgTx(
    params.pool,
    params.personId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.personId,
        orgId,
        action: 'org:export_treasury',
        now: params.now,
      })

      const orgRes = await tx.query(
        'SELECT id, name, status FROM public.organizations WHERE id = $1',
        [orgId],
      )
      if (!orgRes.rowCount || orgRes.rowCount === 0) {
        throw new AppError('FORBIDDEN', 'Access denied for this organization action', 403)
      }
      const org = orgRes.rows[0] as { id: string; name: string; status: string }

      const memCounts = await tx.query(
        `SELECT
           count(*) FILTER (WHERE status = 'active')::int AS active_members,
           count(*) FILTER (WHERE status = 'inactive')::int AS inactive_members
         FROM public.memberships
         WHERE org_id = $1`,
        [orgId],
      )
      const apptsRes = await tx.query(
        `SELECT a.role, a.status, m.person_id, m.status AS membership_status, t.label AS term_label, t.starts_at, t.ends_at
         FROM public.appointments a
         JOIN public.memberships m ON m.id = a.membership_id AND m.org_id = a.org_id
         JOIN public.terms t ON t.id = a.term_id AND t.org_id = a.org_id
         WHERE a.org_id = $1
         ORDER BY t.starts_at DESC, a.role ASC, m.person_id ASC`,
        [orgId],
      )
      const termsRes = await tx.query(
        'SELECT id, label, starts_at, ends_at FROM public.terms WHERE org_id = $1 ORDER BY starts_at DESC, id ASC',
        [orgId],
      )

      const activeAppointments = apptsRes.rows.filter(
        (r) =>
          r.status === 'active' &&
          r.membership_status === 'active' &&
          isTermActive(r.starts_at, r.ends_at, params.now),
      )

      const summary = {
        orgId: org.id,
        orgName: org.name,
        orgStatus: org.status,
        activeMembers: Number(memCounts.rows[0]?.active_members ?? 0),
        inactiveMembers: Number(memCounts.rows[0]?.inactive_members ?? 0),
        activeOfficerAppointments: activeAppointments.length,
        activeOfficers: new Set(activeAppointments.map((r) => r.person_id as string)).size,
        termCount: termsRes.rows.length,
        note: 'Synthetic Phase 01C treasury scope summary only; financial ledger rows arrive in 01D-01F.',
      }

      const generatedAt = params.now.toISOString()
      const safeFileOrg = org.id.replace(/[^A-Za-z0-9_-]/g, '_')
      const filename = `catalina-01c-${safeFileOrg}-treasury-scope.csv`

      const lines = [
        ['record_type', 'org_id', 'org_name', 'key', 'value', 'generated_at']
          .map(escapeCsvCell)
          .join(','),
        ['summary', org.id, org.name, 'active_members', summary.activeMembers, generatedAt]
          .map(escapeCsvCell)
          .join(','),
        ['summary', org.id, org.name, 'inactive_members', summary.inactiveMembers, generatedAt]
          .map(escapeCsvCell)
          .join(','),
        [
          'summary',
          org.id,
          org.name,
          'active_officer_appointments',
          summary.activeOfficerAppointments,
          generatedAt,
        ]
          .map(escapeCsvCell)
          .join(','),
        ['summary', org.id, org.name, 'active_officers', summary.activeOfficers, generatedAt]
          .map(escapeCsvCell)
          .join(','),
        ['summary', org.id, org.name, 'term_count', summary.termCount, generatedAt]
          .map(escapeCsvCell)
          .join(','),
        ['note', org.id, org.name, 'scope', summary.note, generatedAt].map(escapeCsvCell).join(','),
        ...activeAppointments.map((r) =>
          [
            'active_appointment',
            org.id,
            org.name,
            `${r.role}:${r.person_id}`,
            r.term_label as string,
            generatedAt,
          ]
            .map(escapeCsvCell)
            .join(','),
        ),
      ]

      return {
        orgId: org.id,
        generatedAt,
        filename,
        summary,
        csv: `${lines.join('\r\n')}\r\n`,
      }
    },
    params.now,
  )
}

export async function createMembership(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  targetPersonId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const targetPersonId = requireNonEmpty(params.targetPersonId, 'personId')

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'org:manage_memberships',
        now: params.now,
      })

      const id = `mem_${crypto.randomUUID().slice(0, 12)}`
      try {
        const res = await tx.query(
          `INSERT INTO public.memberships (id, org_id, person_id, status, created_at)
           VALUES ($1, $2, $3, 'active', $4)
           RETURNING *`,
          [id, orgId, targetPersonId, params.now.toISOString()],
        )
        return res.rows[0]
      } catch (error) {
        const code = pgErrCode(error)
        if (code === '23505') throw new AppError('CONFLICT', 'Membership already exists', 409)
        if (code === '23503') throw new AppError('INVALID_INPUT', 'Unknown person or organization', 400)
        if (code === '42501') throw new AppError('FORBIDDEN', 'Membership creation denied', 403)
        throw error
      }
    },
    params.now,
  )
}

export async function createTerm(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  label: string
  startsAt: string
  endsAt: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const label = requireNonEmpty(params.label, 'label')
  const start = new Date(params.startsAt)
  const end = new Date(params.endsAt)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new AppError('INVALID_INPUT', 'Valid startsAt and endsAt timestamps are required', 400)
  }
  if (start.getTime() >= end.getTime()) {
    throw new AppError('INVALID_INPUT', 'Term start must be strictly before term end', 400)
  }

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'org:manage_terms',
        now: params.now,
      })

      const id = `term_${crypto.randomUUID().slice(0, 12)}`
      try {
        const res = await tx.query(
          `INSERT INTO public.terms (id, org_id, label, starts_at, ends_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [id, orgId, label, start.toISOString(), end.toISOString(), params.now.toISOString()],
        )
        return res.rows[0]
      } catch (error) {
        const code = pgErrCode(error)
        if (code === '23514') throw new AppError('INVALID_INPUT', 'Invalid term date order', 400)
        if (code === '42501') throw new AppError('FORBIDDEN', 'Term creation denied', 403)
        throw error
      }
    },
    params.now,
  )
}

export async function createAppointment(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  membershipId: string
  termId: string
  role: AppointmentRole
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const membershipId = requireNonEmpty(params.membershipId, 'membershipId')
  const termId = requireNonEmpty(params.termId, 'termId')
  if (!VALID_ROLES.has(params.role)) {
    throw new AppError('INVALID_INPUT', 'Invalid appointment role', 400)
  }

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'org:manage_appointments',
        now: params.now,
      })

      const memCheck = await tx.query(
        'SELECT status FROM public.memberships WHERE id = $1 AND org_id = $2',
        [membershipId, orgId],
      )
      if (!memCheck.rowCount || memCheck.rowCount === 0) {
        throw new AppError('INVALID_INPUT', 'Membership does not belong to this organization', 400)
      }
      if (memCheck.rows[0].status !== 'active') {
        throw new AppError('INVALID_INPUT', 'Cannot assign an appointment to an inactive membership', 400)
      }

      const id = `appt_${crypto.randomUUID().slice(0, 12)}`
      try {
        const res = await tx.query(
          `INSERT INTO public.appointments
             (id, org_id, membership_id, term_id, role, status, assigned_by_person_id, created_at)
           VALUES ($1, $2, $3, $4, $5, 'active', $6, $7)
           RETURNING *`,
          [
            id,
            orgId,
            membershipId,
            termId,
            params.role,
            params.actorPersonId,
            params.now.toISOString(),
          ],
        )
        return res.rows[0]
      } catch (error) {
        const code = pgErrCode(error)
        if (code === '23P01') {
          throw new AppError(
            'OVERLAPPING_EXCLUSIVE_APPOINTMENT',
            `Another active ${params.role} appointment overlaps this term`,
            409,
          )
        }
        if (code === '23505') {
          throw new AppError('CONFLICT', 'Duplicate appointment for this membership, term, and role', 409)
        }
        if (code === '23503') {
          throw new AppError('INVALID_INPUT', 'Membership or term does not belong to this organization', 400)
        }
        if (code === '42501') {
          throw new AppError('FORBIDDEN', 'Appointment creation denied', 403)
        }
        throw error
      }
    },
    params.now,
  )
}

export async function endAppointment(params: {
  pool: Pool
  actorPersonId: string
  orgId: string
  appointmentId: string
  now: Date
}) {
  const orgId = requireNonEmpty(params.orgId, 'orgId')
  const appointmentId = requireNonEmpty(params.appointmentId, 'appointmentId')

  return withPersonOrgTx(
    params.pool,
    params.actorPersonId,
    orgId,
    async (tx) => {
      await requireOrgActionInTx(tx, {
        personId: params.actorPersonId,
        orgId,
        action: 'org:manage_appointments',
        now: params.now,
      })

      const res = await tx.query(
        `UPDATE public.appointments
         SET status = 'ended'
         WHERE id = $1 AND org_id = $2
         RETURNING *`,
        [appointmentId, orgId],
      )
      if (!res.rowCount || res.rowCount === 0) {
        throw new AppError('NOT_FOUND', 'Appointment not found', 404)
      }
      return res.rows[0]
    },
    params.now,
  )
}
