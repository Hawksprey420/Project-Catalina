'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AppShell } from '@/components/AppShell'

interface Workspace {
  now: string
  organization: { id: string; name: string; status: string }
  effectiveRoles: string[]
  treasurerStatus: 'assigned' | 'vacant'
  activeTreasurerPersonId: string | null
  memberships: Array<{ id: string; person_id: string; display_name: string; email: string; status: string }>
  terms: Array<{ id: string; label: string; starts_at: string; ends_at: string; active_now: boolean }>
  appointments: Array<{
    id: string
    person_id: string
    display_name: string
    membership_id: string
    term_id: string
    term_label: string
    role: string
    status: string
    active_now: boolean
    assigned_by_person_id: string
  }>
}

export default function OrganizationsPage() {
  const [signedIn, setSignedIn] = useState(true)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [requestedOrgDenied, setRequestedOrgDenied] = useState(false)
  const [membershipCount, setMembershipCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [newPersonId, setNewPersonId] = useState('')
  const [termLabel, setTermLabel] = useState('')
  const [termStart, setTermStart] = useState('')
  const [termEnd, setTermEnd] = useState('')
  const [apptMembershipId, setApptMembershipId] = useState('')
  const [apptTermId, setApptTermId] = useState('')
  const [apptRole, setApptRole] = useState('collector')

  const loadWorkspace = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (ctxRes.status === 401) {
        setSignedIn(false)
        setWorkspace(null)
        setRequestedOrgDenied(false)
        setMembershipCount(0)
        return
      }
      if (!ctxRes.ok) {
        setError('Could not load session context.')
        return
      }
      setSignedIn(true)
      const ctx = (await ctxRes.json()) as {
        activeOrg?: { orgId: string } | null
        memberships?: Array<{ orgId: string }>
        requestedOrgDenied?: boolean
      }
      const memberships = ctx.memberships ?? []
      setMembershipCount(memberships.length)
      setRequestedOrgDenied(Boolean(ctx.requestedOrgDenied))
      if (!ctx.activeOrg?.orgId) {
        setWorkspace(null)
        return
      }

      const wsRes = await fetch(`/api/organizations/${encodeURIComponent(ctx.activeOrg.orgId)}`, {
        cache: 'no-store',
      })
      const data = (await wsRes.json()) as { ok: boolean; error?: string } & Partial<Workspace>
      if (!wsRes.ok || !data.ok) {
        setError(data.error ?? 'Could not load organization workspace.')
        setWorkspace(null)
        return
      }
      setWorkspace(data as Workspace)
    } catch {
      setError('Network error while loading organization workspace.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

  const isOrgAdmin = workspace?.effectiveRoles.includes('org_admin') ?? false

  async function submitAdminAction(url: string, body: unknown, successMessage: string, onSuccess?: () => void) {
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json()) as { ok: boolean; error?: string }
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          await loadWorkspace()
        }
        setError(data.error ?? 'Action denied or failed.')
        return
      }
      setNotice(successMessage)
      if (onSuccess) onSuccess()
      await loadWorkspace()
    } catch {
      setError('Network error while saving changes.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault()
    if (!workspace) return
    await submitAdminAction(
      `/api/organizations/${encodeURIComponent(workspace.organization.id)}/memberships`,
      { personId: newPersonId.trim() },
      'Membership added.',
      () => setNewPersonId(''),
    )
  }

  async function handleAddTerm(e: FormEvent) {
    e.preventDefault()
    if (!workspace) return
    await submitAdminAction(
      `/api/organizations/${encodeURIComponent(workspace.organization.id)}/terms`,
      { label: termLabel.trim(), startsAt: termStart.trim(), endsAt: termEnd.trim() },
      'Term created.',
      () => {
        setTermLabel('')
        setTermStart('')
        setTermEnd('')
      },
    )
  }

  async function handleAddAppointment(e: FormEvent) {
    e.preventDefault()
    if (!workspace) return
    await submitAdminAction(
      `/api/organizations/${encodeURIComponent(workspace.organization.id)}/appointments`,
      {
        membershipId: apptMembershipId,
        termId: apptTermId,
        role: apptRole,
      },
      'Appointment created.',
    )
  }

  return (
    <AppShell onOrgChanged={loadWorkspace}>
      <h1>Organizations</h1>
      {error ? (
        <div className="alert" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="status-note" role="status" aria-live="polite">
          {notice}
        </div>
      ) : null}

      {loading ? (
        <p role="status">Loading organization workspace...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> to view your organizations.
          </p>
        </section>
      ) : !workspace && requestedOrgDenied && membershipCount > 0 ? (
        <section className="panel">
          <p role="alert">
            The previously selected organization is not available to this account. Use the Active org
            switcher above and click Switch to select one of your active organizations.
          </p>
        </section>
      ) : !workspace ? (
        <section className="panel">
          <p className="muted">
            No active organization membership is assigned to your account. Platform reviewers do not
            receive automatic organization access.
          </p>
        </section>
      ) : (
        <>
          <section className="panel panel-muted">
            <h2>
              {workspace.organization.id}: {workspace.organization.name}
            </h2>
            <p>
              Effective roles now: <strong>{workspace.effectiveRoles.join(', ')}</strong>
            </p>
            <p>
              Treasurer status:{' '}
              <strong>
                {workspace.treasurerStatus === 'assigned'
                  ? `Assigned (${workspace.activeTreasurerPersonId})`
                  : 'Vacant'}
              </strong>
            </p>
            <p className="muted">Evaluated at {workspace.now} (term start inclusive, end exclusive).</p>
          </section>

          <section className="panel">
            <h2>Memberships</h2>
            {workspace.memberships.length === 0 ? (
              <p className="muted">No memberships recorded for this organization yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Email</th>
                      <th>Membership ID</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.memberships.map((m) => (
                      <tr key={m.id}>
                        <td>
                          {m.person_id}: {m.display_name}
                        </td>
                        <td>{m.email}</td>
                        <td>{m.id}</td>
                        <td>{m.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <h2>Terms</h2>
            {workspace.terms.length === 0 ? (
              <p className="muted">No terms configured for this organization yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Label</th>
                      <th>Starts (inclusive)</th>
                      <th>Ends (exclusive)</th>
                      <th>Active now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.terms.map((t) => (
                      <tr key={t.id}>
                        <td>{t.label}</td>
                        <td>{t.starts_at}</td>
                        <td>{t.ends_at}</td>
                        <td>{t.active_now ? 'Yes' : 'No'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <h2>Appointments history</h2>
            {workspace.appointments.length === 0 ? (
              <p className="muted">No appointments recorded for this organization yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>Role</th>
                      <th>Term</th>
                      <th>Status</th>
                      <th>Active now</th>
                      <th>Assigned by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workspace.appointments.map((a) => (
                      <tr key={a.id}>
                        <td>
                          {a.person_id}: {a.display_name}
                        </td>
                        <td>{a.role}</td>
                        <td>{a.term_label}</td>
                        <td>{a.status}</td>
                        <td>{a.active_now ? 'Yes' : 'No'}</td>
                        <td>{a.assigned_by_person_id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {isOrgAdmin ? (
            <section className="panel">
              <h2>Admin management</h2>
              <form className="form-grid" onSubmit={handleAddMember}>
                <h3>Add membership</h3>
                <div className="field">
                  <label htmlFor="new-person-id">Person ID</label>
                  <input
                    id="new-person-id"
                    value={newPersonId}
                    onChange={(e) => setNewPersonId(e.target.value)}
                    placeholder="Example: UNRELATED"
                  />
                </div>
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Saving...' : 'Add member'}
                </button>
              </form>

              <hr style={{ margin: '1.5rem 0', borderColor: 'var(--border)' }} />

              <form className="form-grid" onSubmit={handleAddTerm}>
                <h3>Add term</h3>
                <div className="field">
                  <label htmlFor="term-label">Label</label>
                  <input
                    id="term-label"
                    value={termLabel}
                    onChange={(e) => setTermLabel(e.target.value)}
                    placeholder="Example: AY 2028-2029"
                  />
                </div>
                <div className="field">
                  <label htmlFor="term-start">Start (ISO UTC)</label>
                  <input
                    id="term-start"
                    value={termStart}
                    onChange={(e) => setTermStart(e.target.value)}
                    placeholder="2028-06-30T16:00:00.000Z"
                  />
                </div>
                <div className="field">
                  <label htmlFor="term-end">End (ISO UTC)</label>
                  <input
                    id="term-end"
                    value={termEnd}
                    onChange={(e) => setTermEnd(e.target.value)}
                    placeholder="2029-06-30T16:00:00.000Z"
                  />
                </div>
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Saving...' : 'Create term'}
                </button>
              </form>

              <hr style={{ margin: '1.5rem 0', borderColor: 'var(--border)' }} />

              <form className="form-grid" onSubmit={handleAddAppointment}>
                <h3>Assign appointment</h3>
                <div className="field">
                  <label htmlFor="appt-membership">Membership</label>
                  <select
                    id="appt-membership"
                    value={apptMembershipId}
                    onChange={(e) => setApptMembershipId(e.target.value)}
                  >
                    <option value="">Select membership</option>
                    {workspace.memberships.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.person_id}: {m.display_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="appt-term">Term</label>
                  <select
                    id="appt-term"
                    value={apptTermId}
                    onChange={(e) => setApptTermId(e.target.value)}
                  >
                    <option value="">Select term</option>
                    {workspace.terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="appt-role">Role</label>
                  <select
                    id="appt-role"
                    value={apptRole}
                    onChange={(e) => setApptRole(e.target.value)}
                  >
                    <option value="org_admin">org_admin</option>
                    <option value="treasurer">treasurer</option>
                    <option value="collector">collector</option>
                    <option value="fee_officer">fee_officer</option>
                    <option value="activity_reviewer">activity_reviewer</option>
                  </select>
                </div>
                <button type="submit" disabled={submitting}>
                  {submitting ? 'Saving...' : 'Assign appointment'}
                </button>
              </form>
            </section>
          ) : null}
        </>
      )}
    </AppShell>
  )
}
