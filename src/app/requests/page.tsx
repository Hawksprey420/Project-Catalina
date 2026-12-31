'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { AppShell } from '@/components/AppShell'

interface OrgRequest {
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
}

interface SessionSummary {
  person: { id: string; isPlatformReviewer: boolean }
}

function makeOperationKey() {
  return `req-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export default function RequestsPage() {
  const [session, setSession] = useState<SessionSummary | null>(null)
  const [requests, setRequests] = useState<OrgRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [proposedOrgId, setProposedOrgId] = useState('')
  const [proposedName, setProposedName] = useState('')
  const [operationKey, setOperationKey] = useState(makeOperationKey)
  const [submitting, setSubmitting] = useState(false)
  const [reasonById, setReasonById] = useState<Record<string, string>>({})

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (ctxRes.status === 401) {
        setSession(null)
        setRequests([])
        return
      }
      if (!ctxRes.ok) {
        setError('Could not load session context.')
        return
      }
      setSession((await ctxRes.json()) as SessionSummary)

      const reqRes = await fetch('/api/requests', { cache: 'no-store' })
      const data = (await reqRes.json()) as { ok: boolean; requests?: OrgRequest[]; error?: string }
      if (!reqRes.ok || !data.ok) {
        setError(data.error ?? 'Could not load organization requests.')
        return
      }
      setRequests(data.requests ?? [])
    } catch {
      setError('Network error while loading organization requests.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refresh()
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)
    if (!proposedOrgId.trim() || !proposedName.trim()) {
      setError('Provide both a proposed organization ID and name.')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationKey,
          proposedOrgId: proposedOrgId.trim(),
          proposedName: proposedName.trim(),
        }),
      })
      const data = (await res.json()) as {
        ok: boolean
        idempotent?: boolean
        request?: OrgRequest
        error?: string
      }
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Request submission failed.')
        return
      }
      setNotice(
        data.idempotent
          ? `Recovered existing request ${data.request?.id}.`
          : `Submitted request ${data.request?.id}.`,
      )
      setProposedOrgId('')
      setProposedName('')
      setOperationKey(makeOperationKey())
      await refresh()
    } catch {
      // Keep the same operation key so retrying after a lost response cannot duplicate the request.
      setError('Network error. Retry with the same operation key to recover safely.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDecision(id: string, decision: 'approved' | 'rejected') {
    setError(null)
    setNotice(null)
    const reason = (reasonById[id] ?? '').trim()
    if (decision === 'rejected' && !reason) {
      setError('Enter a reason before rejecting a request.')
      return
    }
    try {
      const res = await fetch(`/api/requests/${encodeURIComponent(id)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason }),
      })
      const data = (await res.json()) as {
        ok: boolean
        code?: string
        error?: string
        idempotent?: boolean
      }
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Could not record decision.')
        if (data.code === 'STALE_DECISION') {
          await refresh()
        }
        return
      }
      setNotice(
        data.idempotent
          ? `Request ${id} was already ${decision}.`
          : `Request ${id} marked ${decision}.`,
      )
      await refresh()
    } catch {
      setError('Network error while recording decision.')
    }
  }

  return (
    <AppShell>
      <h1>Organization requests</h1>
      <p className="muted">
        Approving a request creates the organization record only. It does not grant treasury access.
      </p>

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
        <p role="status">Loading requests...</p>
      ) : !session ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> to submit or review organization requests.
          </p>
        </section>
      ) : (
        <>
          <section className="panel">
            <h2>Submit a request</h2>
            <form className="form-grid" onSubmit={handleSubmit} noValidate>
              <div className="field">
                <label htmlFor="proposed-org-id">Proposed organization ID</label>
                <input
                  id="proposed-org-id"
                  value={proposedOrgId}
                  onChange={(e) => setProposedOrgId(e.target.value)}
                  placeholder="Example: ORG_C"
                />
              </div>
              <div className="field">
                <label htmlFor="proposed-name">Proposed organization name</label>
                <input
                  id="proposed-name"
                  value={proposedName}
                  onChange={(e) => setProposedName(e.target.value)}
                  placeholder="Example: Synthetic Organization C"
                />
              </div>
              <div className="field">
                <label htmlFor="operation-key">Operation key (for safe retry)</label>
                <input
                  id="operation-key"
                  value={operationKey}
                  onChange={(e) => setOperationKey(e.target.value)}
                />
              </div>
              <button type="submit" disabled={submitting}>
                {submitting ? 'Submitting...' : 'Submit request'}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>{session.person.isPlatformReviewer ? 'All requests' : 'Your requests'}</h2>
            {requests.length === 0 ? (
              <p className="muted">No organization requests found for your account.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Proposed org</th>
                      <th>Applicant</th>
                      <th>Status</th>
                      <th>Decision details</th>
                      {session.person.isPlatformReviewer ? <th>Review action</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((r) => (
                      <tr key={r.id}>
                        <td>{r.id}</td>
                        <td>
                          {r.proposed_org_id}: {r.proposed_name}
                        </td>
                        <td>{r.applicant_person_id}</td>
                        <td>
                          <span className="tag">{r.status}</span>
                        </td>
                        <td>
                          {r.status === 'pending'
                            ? 'Awaiting review'
                            : `${r.reviewer_person_id ?? 'unknown'} (${r.decision_reason ?? 'no reason recorded'})${r.decided_at ? ` at ${r.decided_at}` : ''}${r.resulting_organization_id ? ` -> ${r.resulting_organization_id}` : ''}`}
                        </td>
                        {session.person.isPlatformReviewer ? (
                          <td>
                            {r.status === 'pending' ? (
                              <div className="form-grid">
                                <input
                                  aria-label={`Decision reason for ${r.id}`}
                                  placeholder="Reason (required to reject)"
                                  value={reasonById[r.id] ?? ''}
                                  onChange={(e) =>
                                    setReasonById((prev) => ({ ...prev, [r.id]: e.target.value }))
                                  }
                                />
                                <div className="inline-row">
                                  <button type="button" onClick={() => handleDecision(r.id, 'approved')}>
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    className="danger"
                                    onClick={() => handleDecision(r.id, 'rejected')}
                                  >
                                    Reject
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <span className="muted">Finalized</span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </AppShell>
  )
}
