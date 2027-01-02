'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '@/components/AppShell'

interface AttemptDetail {
  id: string
  org_id: string
  obligation_id: string
  provider_account_ref: string
  internal_ref: string
  currency: string
  formatted_amount: string
  obligation_balance_centavos: number
  formatted_obligation_balance: string
  status: 'pending' | 'paid' | 'failed' | 'expired' | 'cancelled'
  posting_id: string | null
  receipt_id: string | null
  receipt_number: string | null
  open_review_count: number
  created_at: string
  expires_at: string
  last_return_at: string | null
}

interface SimulatedQrDisplay {
  label: string
  patternRows: string[]
  altText: string
  scannable: false
}

export default function QrAttemptPage() {
  const params = useParams<{ attemptId: string }>()
  const attemptId = params?.attemptId ?? ''

  const [signedIn, setSignedIn] = useState(true)
  const [activeOrgId, setActiveOrgId] = useState('')
  const [attempt, setAttempt] = useState<AttemptDetail | null>(null)
  const [simulatedQr, setSimulatedQr] = useState<SimulatedQrDisplay | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<'return' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [sessionVersion, setSessionVersion] = useState(0)
  const loadSeqRef = useRef(0)

  const loadAttempt = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== loadSeqRef.current) return
      if (ctxRes.status === 401) {
        setSignedIn(false)
        setAttempt(null)
        setSimulatedQr(null)
        setActiveOrgId('')
        return
      }
      if (!ctxRes.ok) {
        setAttempt(null)
        setSimulatedQr(null)
        setError('Could not load session context.')
        return
      }
      setSignedIn(true)
      const ctx = (await ctxRes.json()) as { activeOrg?: { orgId: string } | null }
      if (seq !== loadSeqRef.current) return
      const orgId = ctx.activeOrg?.orgId || ''
      setActiveOrgId(orgId)
      if (!orgId) {
        setAttempt(null)
        setSimulatedQr(null)
        setError('Access denied for this payment attempt.')
        return
      }

      const res = await fetch(
        `/api/organizations/${encodeURIComponent(orgId)}/payments/qr/attempts/${encodeURIComponent(attemptId)}`,
        { cache: 'no-store' },
      )
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as {
        ok: boolean
        error?: string
        attempt?: AttemptDetail
        simulatedQr?: SimulatedQrDisplay
      }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok || !data.attempt) {
        setAttempt(null)
        setSimulatedQr(null)
        setError(data.error ?? 'Access denied for this payment attempt.')
        if (res.status === 401 || res.status === 403) {
          setSessionVersion((v) => v + 1)
        }
        return
      }
      setAttempt(data.attempt)
      setSimulatedQr(data.simulatedQr ?? null)
    } catch {
      if (seq === loadSeqRef.current) {
        setAttempt(null)
        setSimulatedQr(null)
        setError('Network error while loading simulated QR attempt.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [attemptId])

  useEffect(() => {
    loadAttempt()
  }, [loadAttempt])

  const handleOrgChanged = useCallback(() => {
    setAttempt(null)
    setSimulatedQr(null)
    setActiveOrgId('')
    setBusyAction(null)
    setError(null)
    setStatusMessage(null)
    loadAttempt()
  }, [loadAttempt])

  async function handleUnverifiedReturn() {
    if (!activeOrgId || !attempt) return
    const seq = loadSeqRef.current
    setBusyAction('return')
    setError(null)
    setStatusMessage(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(activeOrgId)}/payments/qr/attempts/${encodeURIComponent(attempt.id)}/return`,
        { method: 'POST' },
      )
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as { ok: boolean; error?: string; message?: string }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Could not record unverified return.')
        if (res.status === 401 || res.status === 403) setSessionVersion((v) => v + 1)
        return
      }
      setStatusMessage(
        data.message ??
          'Return recorded without verified provider evidence. Your balance remains unchanged.',
      )
      setBusyAction(null)
      await loadAttempt()
    } catch {
      if (seq === loadSeqRef.current) {
        setError('Network error while recording unverified return.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setBusyAction(null)
      }
    }
  }

  async function handleCancel() {
    if (!activeOrgId || !attempt) return
    const seq = loadSeqRef.current
    setBusyAction('cancel')
    setError(null)
    setStatusMessage(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(activeOrgId)}/payments/qr/attempts/${encodeURIComponent(attempt.id)}`,
        { method: 'DELETE' },
      )
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as { ok: boolean; error?: string }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Could not cancel this attempt.')
        if (res.status === 401 || res.status === 403) setSessionVersion((v) => v + 1)
        return
      }
      setStatusMessage('Simulated QR attempt cancelled. No payment was posted.')
      setBusyAction(null)
      await loadAttempt()
    } catch {
      if (seq === loadSeqRef.current) {
        setError('Network error while cancelling attempt.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setBusyAction(null)
      }
    }
  }

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
      <h1>Simulated QR payment</h1>
      <p className="muted">
        Local mock provider only (no real merchant endpoint, no PayMongo credentials, no scannable
        payment code). A redirect or screenshot never marks this obligation paid.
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
        <p role="status">Loading simulated QR attempt...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> to inspect a payment attempt.
          </p>
        </section>
      ) : !attempt ? (
        <section className="panel">
          <div className="inline-row">
            <button type="button" className="secondary" onClick={loadAttempt}>
              Retry
            </button>
            <Link href="/dues" className="nav-link">
              Back to My dues
            </Link>
          </div>
        </section>
      ) : (
        <>
          <section className="panel panel-muted">
            <h2>Attempt status: {attempt.status}</h2>
            <dl>
              <dt>Internal reference</dt>
              <dd>{attempt.internal_ref}</dd>
              <dt>Organization</dt>
              <dd>{attempt.org_id}</dd>
              <dt>Mock provider account</dt>
              <dd>{attempt.provider_account_ref}</dd>
              <dt>Attempt amount</dt>
              <dd>
                <strong>{attempt.formatted_amount}</strong> ({attempt.currency})
              </dd>
              <dt>Current obligation balance</dt>
              <dd>
                <strong>{attempt.formatted_obligation_balance}</strong>
              </dd>
              <dt>Open review items</dt>
              <dd>{attempt.open_review_count}</dd>
              <dt>Expires at</dt>
              <dd>{attempt.expires_at}</dd>
              <dt>Last unverified return</dt>
              <dd>{attempt.last_return_at ?? 'None'}</dd>
            </dl>
            {attempt.status === 'paid' && attempt.receipt_id && attempt.receipt_number ? (
              <div className="inline-row" style={{ marginTop: '1rem' }}>
                <Link
                  href={`/receipts/${encodeURIComponent(attempt.receipt_id)}`}
                  className="nav-link"
                >
                  Open acknowledgment ({attempt.receipt_number})
                </Link>
              </div>
            ) : null}
          </section>

          {simulatedQr ? (
            <section className="panel">
              <h2>{simulatedQr.label}</h2>
              <pre className="qr-pattern" role="img" aria-label={simulatedQr.altText}>
                {simulatedQr.patternRows.join('\n')}
              </pre>
              <p className="muted">{simulatedQr.altText}</p>
            </section>
          ) : null}

          <section className="panel">
            <h2>Actions</h2>
            <div className="inline-row">
              <button type="button" className="secondary" onClick={loadAttempt} disabled={busyAction !== null}>
                Refresh status
              </button>
              {attempt.status === 'pending' ? (
                <>
                  <button
                    type="button"
                    className="secondary"
                    onClick={handleUnverifiedReturn}
                    disabled={busyAction !== null}
                  >
                    {busyAction === 'return' ? 'Recording return...' : 'Simulate unverified return'}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={handleCancel}
                    disabled={busyAction !== null}
                  >
                    {busyAction === 'cancel' ? 'Cancelling...' : 'Cancel attempt'}
                  </button>
                </>
              ) : null}
              <Link href="/dues" className="nav-link">
                Back to My dues
              </Link>
            </div>
          </section>
        </>
      )}
    </AppShell>
  )
}
