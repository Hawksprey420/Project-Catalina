import crypto from 'node:crypto'
import type { Pool } from 'pg'
import { isTermActive } from './clock'
import { withPersonOrgTx, withPersonTx } from './db'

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
      const reviewerRes = await tx.query(
        'SELECT public.is_platform_reviewer($1) AS allowed',
        [params.reviewerPersonId],
      )
      if (!reviewerRes.rows[0]?.allowed) {
        throw new AppError('FORBIDDEN', 'Only a platform reviewer can decide organization requests', 403)
      }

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
      const memberCheck = await tx.query(
        'SELECT public.is_active_org_member($1, $2) AS ok',
        [params.personId, orgId],
      )
      if (!memberCheck.rows[0]?.ok) {
        throw new AppError('FORBIDDEN', 'You do not have active membership in this organization', 403)
      }

      const orgRes = await tx.query(
        'SELECT id, name, status, approved_request_id, created_at FROM public.organizations WHERE id = $1',
        [orgId],
      )
      if (!orgRes.rowCount || orgRes.rowCount === 0) {
        throw new AppError('NOT_FOUND', 'Organization not found', 404)
      }

      const membershipsRes = await tx.query(
        `SELECT m.id, m.org_id, m.person_id, m.status, m.created_at, p.display_name, p.email
         FROM public.memberships m
         JOIN public.people p ON p.id = m.person_id
         WHERE m.org_id = $1
         ORDER BY p.display_name ASC, m.id ASC`,
        [orgId],
      )

      const termsRes = await tx.query(
        `SELECT id, org_id, label, starts_at, ends_at, created_at
         FROM public.terms
         WHERE org_id = $1
         ORDER BY starts_at DESC, id ASC`,
        [orgId],
      )

      const apptsRes = await tx.query(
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

      const appointments = apptsRes.rows.map((row) => {
        const activeNow =
          row.status === 'active' &&
          row.membership_status === 'active' &&
          isTermActive(row.starts_at, row.ends_at, params.now)
        return { ...row, active_now: activeNow }
      })

      const extraRoles = new Set<string>()
      for (const appt of appointments) {
        if (appt.person_id === params.personId && appt.active_now) {
          extraRoles.add(appt.role as string)
        }
      }

      const activeTreasurer = appointments.find((a) => a.role === 'treasurer' && a.active_now) ?? null

      return {
        now: params.now.toISOString(),
        organization: orgRes.rows[0],
        effectiveRoles: ['member', ...Array.from(extraRoles).sort()],
        treasurerStatus: activeTreasurer ? 'assigned' : 'vacant',
        activeTreasurerPersonId: activeTreasurer?.person_id ?? null,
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
      const adminCheck = await tx.query(
        'SELECT public.is_active_org_admin($1, $2, $3) AS ok',
        [params.actorPersonId, orgId, params.now.toISOString()],
      )
      if (!adminCheck.rows[0]?.ok) {
        throw new AppError('FORBIDDEN', 'Active org_admin appointment required', 403)
      }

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
      const adminCheck = await tx.query(
        'SELECT public.is_active_org_admin($1, $2, $3) AS ok',
        [params.actorPersonId, orgId, params.now.toISOString()],
      )
      if (!adminCheck.rows[0]?.ok) {
        throw new AppError('FORBIDDEN', 'Active org_admin appointment required', 403)
      }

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
      const adminCheck = await tx.query(
        'SELECT public.is_active_org_admin($1, $2, $3) AS ok',
        [params.actorPersonId, orgId, params.now.toISOString()],
      )
      if (!adminCheck.rows[0]?.ok) {
        throw new AppError('FORBIDDEN', 'Active org_admin appointment required', 403)
      }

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
      const adminCheck = await tx.query(
        'SELECT public.is_active_org_admin($1, $2, $3) AS ok',
        [params.actorPersonId, orgId, params.now.toISOString()],
      )
      if (!adminCheck.rows[0]?.ok) {
        throw new AppError('FORBIDDEN', 'Active org_admin appointment required', 403)
      }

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
