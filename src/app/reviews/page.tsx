'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '@/components/AppShell'

interface ReviewItem {
  id: string
  org_id: string
  obligation_id: string | null
  operation_key: string | null
  source_channel: string
  reason_code: string
  summary: string
  amount_centavos: number | null
  currency: string
  correlation_ref: string | null
  status: 'open' | 'resolved'
  created_by_person_id: string
  observed_at: string
  resolved_by_person_id: string | null
  resolved_at: string | null
  resolution_note: string | null
}

function formatCentavos(value: number | null, currency: string): string {
  if (value === null || !Number.isFinite(value)) return 'N/A'
  return `${currency} ${(value / 100).toFixed(2)}`
}

export default function ReviewsPage() {
  const [signedIn, setSignedIn] = useState(true)
  const [activeOrgId, setActiveOrgId] = useState('')
  const [items, setItems] = useState<ReviewItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [sessionVersion, setSessionVersion] = useState(0)
  const loadSeqRef = useRef(0)

  const loadReviews = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== loadSeqRef.current) return
      if (ctxRes.status === 401) {
        setSignedIn(false)
        setItems([])
        setLoaded(false)
        setActiveOrgId('')
        return
      }
      if (!ctxRes.ok) {
        setItems([])
        setLoaded(false)
        setError('Could not load session context.')
        return
      }
      setSignedIn(true)
      const ctx = (await ctxRes.json()) as { activeOrg?: { orgId: string } | null }
      if (seq !== loadSeqRef.current) return
      const orgId = ctx.activeOrg?.orgId || ''
      setActiveOrgId(orgId)
      if (!orgId) {
        setItems([])
        setLoaded(false)
        setError('No active organization selected.')
        return
      }

      const res = await fetch(`/api/organizations/${encodeURIComponent(orgId)}/reviews`, {
        cache: 'no-store',
      })
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as {
        ok: boolean
        error?: string
        items?: ReviewItem[]
      }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok) {
        setItems([])
        setLoaded(false)
        setError(data.error ?? 'Access denied for review triage.')
        if (res.status === 401 || res.status === 403) {
          setSessionVersion((v) => v + 1)
        }
        return
      }
      setItems(data.items ?? [])
      setLoaded(true)
    } catch {
      if (seq === loadSeqRef.current) {
        setItems([])
        setLoaded(false)
        setError('Network error while loading review queue.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    loadReviews()
  }, [loadReviews])

  const handleOrgChanged = useCallback(() => {
    setItems([])
    setLoaded(false)
    setActiveOrgId('')
    setNotes({})
    setBusyId(null)
    setError(null)
    setStatusMessage(null)
    loadReviews()
  }, [loadReviews])

  async function handleResolve(reviewItemId: string) {
    const seq = loadSeqRef.current
    const note = (notes[reviewItemId] ?? '').trim()
    if (!note) {
      setError('A resolution note is required before closing a review item.')
      return
    }
    if (!activeOrgId) return
    setBusyId(reviewItemId)
    setError(null)
    setStatusMessage(null)
    try {
      const res = await fetch(`/api/organizations/${encodeURIComponent(activeOrgId)}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewItemId, resolutionNote: note }),
      })
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as { ok: boolean; error?: string }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Could not resolve review item.')
        if (res.status === 401 || res.status === 403) {
          setItems([])
          setLoaded(false)
          setNotes({})
          setSessionVersion((v) => v + 1)
        }
        return
      }
      setNotes((prev) => {
        const next = { ...prev }
        delete next[reviewItemId]
        return next
      })
      setStatusMessage(`Review item ${reviewItemId} marked resolved.`)
      setBusyId(null)
      await loadReviews()
    } catch {
      if (seq === loadSeqRef.current) {
        setError('Network error while resolving review item.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setBusyId(null)
      }
    }
  }

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
      <h1>Collection review queue</h1>
      <p className="muted">
        Treasurer-only triage for conflicting retries, mismatched simulated QR evidence, late
        success after expiry, and duplicate payments after settlement.
      </p>

      {error ? (
        <div className="alert" role="alert">
          {error}
        </div>
      ) : null}
      {statusMessage ? (
        <div className="status-note" role="status" aria-live="polite">
          {statusMessage}
        </div>
      ) : null}

      {loading ? (
        <p role="status">Loading review queue...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> as an active treasurer to view review
            items.
          </p>
        </section>
      ) : !loaded ? (
        <section className="panel">
          <div className="inline-row">
            <button type="button" className="secondary" onClick={loadReviews}>
              Retry
            </button>
            <Link href="/organizations" className="nav-link">
              Organizations
            </Link>
          </div>
        </section>
      ) : items.length === 0 ? (
        <section className="panel">
          <p className="muted">No review items recorded for {activeOrgId}.</p>
        </section>
      ) : (
        <section className="panel">
          <h2>{activeOrgId} items ({items.length})</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID / Reason</th>
                  <th>Channel</th>
                  <th>Amount</th>
                  <th>Summary</th>
                  <th>Status</th>
                  <th>Triage</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div>{item.id}</div>
                      <span className="tag">{item.reason_code}</span>
                    </td>
                    <td>{item.source_channel}</td>
                    <td>{formatCentavos(item.amount_centavos, item.currency)}</td>
                    <td>
                      <div>{item.summary}</div>
                      <div className="muted">
                        Obligation: {item.obligation_id ?? 'None'} | Ref: {item.correlation_ref ?? 'None'}
                      </div>
                    </td>
                    <td>
                      <span className="tag">{item.status}</span>
                    </td>
                    <td>
                      {item.status === 'open' ? (
                        <div className="field">
                          <label htmlFor={`note-${item.id}`}>Resolution note</label>
                          <textarea
                            id={`note-${item.id}`}
                            rows={2}
                            value={notes[item.id] ?? ''}
                            onChange={(e) =>
                              setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            disabled={busyId !== null}
                          />
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => handleResolve(item.id)}
                            disabled={busyId !== null}
                          >
                            {busyId === item.id ? 'Resolving...' : 'Mark resolved'}
                          </button>
                        </div>
                      ) : (
                        <div>
                          <div>{item.resolution_note}</div>
                          <div className="muted">
                            By {item.resolved_by_person_id} at {item.resolved_at}
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </AppShell>
  )
}
