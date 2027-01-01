'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '@/components/AppShell'

interface ObligationItem {
  id: string
  familyCode: string
  familyTitle: string
  termLabel: string
  versionNumber: number
  currency: string
  formattedOriginal: string
  formattedAllocated: string
  formattedBalance: string
  pendingReviewCount: number
  status: 'open' | 'settled'
  receiptId: string | null
  receiptNumber: string | null
  issuedAt: string
}

interface BalancesResponse {
  ok: boolean
  orgId: string
  personId: string
  now: string
  currency: string
  summary: {
    obligationCount: number
    formattedOriginal: string
    formattedAllocated: string
    formattedBalance: string
    totalPendingReviewCount: number
  }
  obligations: ObligationItem[]
  error?: string
}

export default function DuesPage() {
  const router = useRouter()
  const [signedIn, setSignedIn] = useState(true)
  const [balances, setBalances] = useState<BalancesResponse | null>(null)
  const [requestedOrgDenied, setRequestedOrgDenied] = useState(false)
  const [membershipCount, setMembershipCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [creatingAttemptFor, setCreatingAttemptFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sessionVersion, setSessionVersion] = useState(0)
  const loadSeqRef = useRef(0)

  const loadBalances = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== loadSeqRef.current) return
      if (ctxRes.status === 401) {
        setSignedIn(false)
        setBalances(null)
        setRequestedOrgDenied(false)
        setMembershipCount(0)
        return
      }
      if (!ctxRes.ok) {
        setBalances(null)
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
      setMembershipCount((ctx.memberships ?? []).length)
      setRequestedOrgDenied(Boolean(ctx.requestedOrgDenied))
      if (!ctx.activeOrg?.orgId) {
        setBalances(null)
        return
      }

      const duesRes = await fetch(
        `/api/organizations/${encodeURIComponent(ctx.activeOrg.orgId)}/dues/me`,
        { cache: 'no-store' },
      )
      if (seq !== loadSeqRef.current) return
      const data = (await duesRes.json()) as BalancesResponse
      if (seq !== loadSeqRef.current) return
      if (!duesRes.ok || !data.ok) {
        setBalances(null)
        setError(data.error ?? 'Could not load your dues.')
        if (duesRes.status === 401 || duesRes.status === 403) {
          setSessionVersion((v) => v + 1)
        }
        return
      }
      setBalances(data)
    } catch {
      if (seq === loadSeqRef.current) {
        setBalances(null)
        setError('Network error while loading your dues.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    loadBalances()
  }, [loadBalances])

  const handleOrgChanged = useCallback(() => {
    setBalances(null)
    setError(null)
    setCreatingAttemptFor(null)
    loadBalances()
  }, [loadBalances])

  async function handleStartSimulatedQr(obligationId: string) {
    if (!balances?.orgId) return
    const seq = loadSeqRef.current
    setCreatingAttemptFor(obligationId)
    setError(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(balances.orgId)}/payments/qr/attempts`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ obligationId }),
        },
      )
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as {
        ok: boolean
        error?: string
        attempt?: { id: string }
      }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok || !data.attempt?.id) {
        setError(data.error ?? 'Could not create simulated QR attempt.')
        if (res.status === 401 || res.status === 403) setSessionVersion((v) => v + 1)
        return
      }
      router.push(`/pay/qr/${encodeURIComponent(data.attempt.id)}`)
    } catch {
      if (seq === loadSeqRef.current) {
        setError('Network error while creating simulated QR attempt.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setCreatingAttemptFor(null)
      }
    }
  }

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
      <h1>My dues</h1>
      <p className="muted">
        Read-only member balance view in exact PHP centavos. Exact cash acknowledgment (01E) and
        simulated local QR checkout (01F) are available; no live payments occur.
      </p>

      {error ? (
        <div className="alert" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <p role="status">Loading your dues...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> to view your dues.
          </p>
        </section>
      ) : !balances && requestedOrgDenied && membershipCount > 0 ? (
        <section className="panel">
          <p role="alert">
            The previously selected organization is not available to this account. Use the Active org
            switcher above to select an active organization.
          </p>
        </section>
      ) : !balances && error ? (
        <section className="panel">
          <p>Your dues could not be loaded.</p>
          <button type="button" className="secondary" onClick={loadBalances}>
            Retry
          </button>
        </section>
      ) : !balances ? (
        <section className="panel">
          <p className="muted">No active organization membership is assigned to your account.</p>
        </section>
      ) : (
        <>
          <section className="panel panel-muted">
            <h2>{balances.orgId} summary</h2>
            <p>
              Total original charge: <strong>{balances.summary.formattedOriginal}</strong>
            </p>
            <p>
              Allocated total: <strong>{balances.summary.formattedAllocated}</strong>
            </p>
            <p>
              Outstanding balance: <strong>{balances.summary.formattedBalance}</strong>
            </p>
            <p>
              Pending review items: <strong>{balances.summary.totalPendingReviewCount}</strong>
            </p>
            <p className="muted">
              Evaluated at {balances.now}. Obligations are pinned to their original approved charge version.
            </p>
          </section>

          <section className="panel">
            <h2>Issued obligations</h2>
            {balances.obligations.length === 0 ? (
              <p className="muted">No authorized charges have been issued to your membership in {balances.orgId}.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Period</th>
                      <th>Charge</th>
                      <th>Version</th>
                      <th>Original</th>
                      <th>Allocated</th>
                      <th>Balance</th>
                      <th>Pending review</th>
                      <th>Status</th>
                      <th>Acknowledgment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {balances.obligations.map((o) => (
                      <tr key={o.id}>
                        <td>{o.termLabel}</td>
                        <td>
                          {o.familyCode}: {o.familyTitle}
                        </td>
                        <td>v{o.versionNumber}</td>
                        <td>{o.formattedOriginal}</td>
                        <td>{o.formattedAllocated}</td>
                        <td>{o.formattedBalance}</td>
                        <td>{o.pendingReviewCount}</td>
                        <td>
                          <span className="tag">{o.status}</span>
                        </td>
                        <td>
                          {o.receiptId && o.receiptNumber ? (
                            <Link href={`/receipts/${encodeURIComponent(o.receiptId)}`}>
                              {o.receiptNumber}
                            </Link>
                          ) : o.status === 'open' ? (
                            <button
                              type="button"
                              className="secondary"
                              disabled={creatingAttemptFor !== null}
                              onClick={() => handleStartSimulatedQr(o.id)}
                            >
                              {creatingAttemptFor === o.id ? 'Creating...' : 'Pay (simulated QR)'}
                            </button>
                          ) : (
                            'Pending'
                          )}
                        </td>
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
