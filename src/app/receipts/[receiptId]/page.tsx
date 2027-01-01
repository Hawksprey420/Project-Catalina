'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '@/components/AppShell'

interface ReceiptDetail {
  id: string
  org_id: string
  receipt_number: string
  posting_id: string
  allocation_id: string
  obligation_id: string
  method: string
  currency: string
  formatted_amount: string
  acknowledgment_label: string
  member_person_id: string
  member_display_name: string
  issued_by_person_id: string
  operator_display_name: string | null
  term_label: string
  family_code: string
  family_title: string
  operation_key: string
  correlation_ref: string | null
  reconciliation_status: string
  drawer_id: string | null
  drawer_label: string | null
  drawer_count_status: string | null
  business_at: string
  issued_at: string
}

export default function ReceiptDetailPage() {
  const params = useParams<{ receiptId: string }>()
  const receiptId = params?.receiptId ?? ''

  const [signedIn, setSignedIn] = useState(true)
  const [receipt, setReceipt] = useState<ReceiptDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [printError, setPrintError] = useState<string | null>(null)
  const [sessionVersion, setSessionVersion] = useState(0)
  const loadSeqRef = useRef(0)

  const loadReceipt = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    setPrintError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== loadSeqRef.current) return
      if (ctxRes.status === 401) {
        setSignedIn(false)
        setReceipt(null)
        return
      }
      if (!ctxRes.ok) {
        setReceipt(null)
        setError('Could not load session context.')
        return
      }
      setSignedIn(true)
      const ctx = (await ctxRes.json()) as { activeOrg?: { orgId: string } | null }
      if (seq !== loadSeqRef.current) return
      const orgId = ctx.activeOrg?.orgId || ''
      if (!orgId) {
        setReceipt(null)
        setError('Access denied for this receipt.')
        return
      }

      const res = await fetch(
        `/api/organizations/${encodeURIComponent(orgId)}/receipts/${encodeURIComponent(receiptId)}`,
        { cache: 'no-store' },
      )
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as { ok: boolean; error?: string; receipt?: ReceiptDetail }
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok || !data.receipt) {
        setReceipt(null)
        setError(data.error ?? 'Access denied for this receipt.')
        if (res.status === 401 || res.status === 403) {
          setSessionVersion((v) => v + 1)
        }
        return
      }
      setReceipt(data.receipt)
    } catch {
      if (seq === loadSeqRef.current) {
        setReceipt(null)
        setError('Network error while loading acknowledgment.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [receiptId])

  useEffect(() => {
    loadReceipt()
  }, [loadReceipt])

  const handleOrgChanged = useCallback(() => {
    setReceipt(null)
    setError(null)
    setPrintError(null)
    loadReceipt()
  }, [loadReceipt])

  function handlePrint() {
    setPrintError(null)
    try {
      window.print()
    } catch {
      setPrintError(
        'Print failed in this browser. Your payment acknowledgment remains safely stored and can be reopened anytime.',
      )
    }
  }

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
      <h1>Payment acknowledgment</h1>

      {error ? (
        <div className="alert" role="alert">
          {error}
        </div>
      ) : null}
      {printError ? (
        <div className="alert" role="alert">
          {printError}
        </div>
      ) : null}

      {loading ? (
        <p role="status">Loading acknowledgment...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> to retrieve an acknowledgment.
          </p>
        </section>
      ) : !receipt ? (
        <section className="panel">
          <div className="inline-row">
            <button type="button" className="secondary" onClick={loadReceipt}>
              Retry
            </button>
            <Link href="/dues" className="nav-link">
              Back to My dues
            </Link>
            <Link href="/cash" className="nav-link">
              Cash collection
            </Link>
          </div>
        </section>
      ) : (
        <section className="panel">
          <div className="status-note" role="note">
            {receipt.acknowledgment_label}
          </div>
          <h2>{receipt.receipt_number}</h2>
          <dl>
            <dt>Organization</dt>
            <dd>{receipt.org_id}</dd>
            <dt>Member</dt>
            <dd>
              {receipt.member_person_id}: {receipt.member_display_name}
            </dd>
            <dt>Charge and period</dt>
            <dd>
              {receipt.family_code}: {receipt.family_title} ({receipt.term_label})
            </dd>
            <dt>Amount posted</dt>
            <dd>
              <strong>{receipt.formatted_amount}</strong> ({receipt.currency})
            </dd>
            <dt>Method</dt>
            <dd>{receipt.method}</dd>
            <dt>Recorded by</dt>
            <dd>
              {receipt.issued_by_person_id}: {receipt.operator_display_name ?? 'Collector'}
            </dd>
            <dt>Business time</dt>
            <dd>{receipt.business_at}</dd>
            <dt>Recorded time</dt>
            <dd>{receipt.issued_at}</dd>
            <dt>Operation key</dt>
            <dd>{receipt.operation_key}</dd>
            <dt>Correlation reference</dt>
            <dd>{receipt.correlation_ref ?? 'None'}</dd>
            <dt>Drawer status</dt>
            <dd>
              {receipt.drawer_id
                ? `${receipt.drawer_id} (${receipt.drawer_count_status ?? 'uncounted'})`
                : 'N/A'}
            </dd>
            <dt>Reconciliation</dt>
            <dd>{receipt.reconciliation_status}</dd>
          </dl>
          <div className="inline-row" style={{ marginTop: '1rem' }}>
            <button type="button" className="secondary" onClick={handlePrint}>
              Print acknowledgment
            </button>
            <Link href="/dues" className="nav-link">
              Back to My dues
            </Link>
          </div>
        </section>
      )}
    </AppShell>
  )
}
