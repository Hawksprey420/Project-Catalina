'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AppShell } from '@/components/AppShell'

interface SearchMemberRow {
  membership_id: string
  org_id: string
  person_id: string
  status: string
  display_name: string
  email: string
}

interface Workspace {
  now: string
  organization: { id: string; name: string; status: string }
  viewScope: 'member_self' | 'officer_roster'
  effectiveRoles: string[]
  allowedActions: string[]
  treasurerStatus: 'assigned' | 'vacant'
  activeTreasurerPersonId: string | null
  totals: { activeMembers: number; inactiveMembers: number; activeOfficers: number } | null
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
  const [searching, setSearching] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [sessionVersion, setSessionVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [newPersonId, setNewPersonId] = useState('')
  const [termLabel, setTermLabel] = useState('')
  const [termStart, setTermStart] = useState('')
  const [termEnd, setTermEnd] = useState('')
  const [apptMembershipId, setApptMembershipId] = useState('')
  const [apptTermId, setApptTermId] = useState('')
  const [apptRole, setApptRole] = useState('collector')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchMemberRow[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const loadSeqRef = useRef(0)
  const orgEpochRef = useRef(0)

  const clearPrivilegedState = useCallback(() => {
    orgEpochRef.current += 1
    setSubmitting(false)
    setSearching(false)
    setExporting(false)
    setNewPersonId('')
    setTermLabel('')
    setTermStart('')
    setTermEnd('')
    setApptMembershipId('')
    setApptTermId('')
    setApptRole('collector')
    setSearchQuery('')
    setSearchResults(null)
    setSearchError(null)
    setExportError(null)
  }, [])

  const loadWorkspace = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== loadSeqRef.current) return
      if (ctxRes.status === 401) {
        clearPrivilegedState()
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
      if (seq !== loadSeqRef.current) return
      const memberships = ctx.memberships ?? []
      setMembershipCount(memberships.length)
      setRequestedOrgDenied(Boolean(ctx.requestedOrgDenied))
      if (!ctx.activeOrg?.orgId) {
        clearPrivilegedState()
        setWorkspace(null)
        return
      }

      const wsRes = await fetch(`/api/organizations/${encodeURIComponent(ctx.activeOrg.orgId)}`, {
        cache: 'no-store',
      })
      if (seq !== loadSeqRef.current) return
      const data = (await wsRes.json()) as { ok: boolean; error?: string } & Partial<Workspace>
      if (seq !== loadSeqRef.current) return
      if (!wsRes.ok || !data.ok) {
        clearPrivilegedState()
        setError(data.error ?? 'Could not load organization workspace.')
        setWorkspace(null)
        return
      }
      setWorkspace(data as Workspace)
    } catch {
      if (seq === loadSeqRef.current) {
        setError('Network error while loading organization workspace.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [clearPrivilegedState])

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

  const handleOrgChanged = useCallback(() => {
    clearPrivilegedState()
    setWorkspace(null)
    setNotice(null)
    setError(null)
    loadWorkspace()
  }, [clearPrivilegedState, loadWorkspace])

  const allowedActions = workspace?.allowedActions ?? []
  const canViewRoster = allowedActions.includes('org:view_roster')
  const canSearchRoster = allowedActions.includes('org:search_roster')
  const canExportTreasury = allowedActions.includes('org:export_treasury')
  const canManageOrg = allowedActions.includes('org:manage_memberships')

  async function handlePrivilegeLoss(message: string) {
    clearPrivilegedState()
    setSessionVersion((prev) => prev + 1)
    await loadWorkspace()
    setError(message)
  }

  async function submitAdminAction(url: string, body: unknown, successMessage: string, onSuccess?: () => void) {
    const epoch = orgEpochRef.current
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
      if (epoch !== orgEpochRef.current) return
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          await handlePrivilegeLoss(data.error ?? 'Access denied or session expired.')
          return
        }
        setError(data.error ?? 'Action denied or failed.')
        return
      }
      setNotice(successMessage)
      if (onSuccess) onSuccess()
      await loadWorkspace()
    } catch {
      if (epoch === orgEpochRef.current) {
        setError('Network error while saving changes.')
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setSubmitting(false)
      }
    }
  }

  async function handleSearchRoster(e: FormEvent) {
    e.preventDefault()
    if (!workspace) return
    const epoch = orgEpochRef.current
    setSearching(true)
    setSearchError(null)
    try {
      const params = new URLSearchParams({ q: searchQuery.trim() })
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(workspace.organization.id)}/members/search?${params.toString()}`,
        { cache: 'no-store' },
      )
      const data = (await res.json()) as {
        ok: boolean
        error?: string
        results?: SearchMemberRow[]
      }
      if (epoch !== orgEpochRef.current) return
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          await handlePrivilegeLoss(data.error ?? 'Roster search access denied or expired.')
          return
        }
        setSearchError(data.error ?? 'Roster search failed.')
        setSearchResults(null)
        return
      }
      setSearchResults(data.results ?? [])
    } catch {
      if (epoch === orgEpochRef.current) {
        setSearchError('Network error while searching roster.')
        setSearchResults(null)
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setSearching(false)
      }
    }
  }

  async function handleExportTreasury() {
    if (!workspace) return
    const epoch = orgEpochRef.current
    const safeFileOrg = workspace.organization.id.replace(/[^A-Za-z0-9_-]/g, '_')
    setExporting(true)
    setExportError(null)
    setNotice(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(workspace.organization.id)}/export`,
        { cache: 'no-store' },
      )
      if (epoch !== orgEpochRef.current) return
      if (!res.ok) {
        let message = 'Treasury export denied or failed.'
        try {
          const data = (await res.json()) as { error?: string }
          if (data.error) message = data.error
        } catch {
          // Keep fallback error message if body is not JSON.
        }
        if (epoch !== orgEpochRef.current) return
        if (res.status === 401 || res.status === 403) {
          await handlePrivilegeLoss(message)
          return
        }
        setExportError(message)
        return
      }
      const csvText = await res.text()
      if (epoch !== orgEpochRef.current) return
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `catalina-01c-${safeFileOrg}-treasury-scope.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setNotice('Treasury scope summary exported.')
    } catch {
      if (epoch === orgEpochRef.current) {
        setExportError('Network error while exporting treasury scope summary.')
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setExporting(false)
      }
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
      () => {
        setApptMembershipId('')
        setApptTermId('')
      },
    )
  }

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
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
      ) : !workspace && error ? (
        <section className="panel">
          <p>Workspace data could not be loaded.</p>
          <button type="button" className="secondary" onClick={loadWorkspace}>
            Retry
          </button>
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
              View scope:{' '}
              <strong>
                {canViewRoster ? 'Officer roster (scoped to this org)' : 'Member self-service only'}
              </strong>
            </p>
            <p>
              Treasurer status:{' '}
              <strong>
                {workspace.treasurerStatus === 'assigned'
                  ? `Assigned (${workspace.activeTreasurerPersonId})`
                  : 'Vacant'}
              </strong>
            </p>
            {canViewRoster && workspace.totals ? (
              <p>
                Org totals: <strong>{workspace.totals.activeMembers}</strong> active members,{' '}
                <strong>{workspace.totals.inactiveMembers}</strong> inactive,{' '}
                <strong>{workspace.totals.activeOfficers}</strong> active officers.
              </p>
            ) : null}
            <p className="muted">Evaluated at {workspace.now} (term start inclusive, end exclusive).</p>
            {canExportTreasury ? (
              <div style={{ marginTop: '0.75rem' }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={exporting}
                  onClick={handleExportTreasury}
                >
                  {exporting ? 'Exporting...' : 'Export treasury scope CSV'}
                </button>
                {exportError ? (
                  <p className="alert" role="alert" style={{ marginTop: '0.5rem' }}>
                    {exportError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>

          {canSearchRoster ? (
            <section className="panel">
              <h2>Roster search</h2>
              <form className="inline-row" onSubmit={handleSearchRoster}>
                <label htmlFor="roster-search-q">Search org members</label>
                <input
                  id="roster-search-q"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ID, name, or email"
                />
                <button type="submit" disabled={searching}>
                  {searching ? 'Searching...' : 'Search'}
                </button>
              </form>
              {searchError ? (
                <div className="alert" role="alert" style={{ marginTop: '0.75rem' }}>
                  {searchError}
                </div>
              ) : null}
              {searchResults ? (
                searchResults.length === 0 ? (
                  <p className="muted" role="status" aria-live="polite" style={{ marginTop: '0.75rem' }}>
                    No matching members in {workspace.organization.id}.
                  </p>
                ) : (
                  <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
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
                        {searchResults.map((row) => (
                          <tr key={row.membership_id}>
                            <td>
                              {row.person_id}: {row.display_name}
                            </td>
                            <td>{row.email}</td>
                            <td>{row.membership_id}</td>
                            <td>{row.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}
            </section>
          ) : null}

          <section className="panel">
            <h2>{canViewRoster ? 'Memberships' : 'Your membership'}</h2>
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
            <h2>{canViewRoster ? 'Appointments history' : 'Your appointments'}</h2>
            {workspace.appointments.length === 0 ? (
              <p className="muted">
                {canViewRoster
                  ? 'No appointments recorded for this organization yet.'
                  : 'No officer appointments are recorded for your membership.'}
              </p>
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

          {canManageOrg ? (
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
