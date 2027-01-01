'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AppShell } from '@/components/AppShell'

interface DrawerRow {
  id: string
  label: string
  count_status: string
  reconciliation_status: string
  status: string
}

interface ObligationRow {
  id: string
  membershipId: string
  memberPersonId: string
  memberDisplayName: string
  familyCode: string
  familyTitle: string
  termLabel: string
  versionNumber: number
  currency: string
  amountCentavos: number
  formattedOriginal: string
  formattedBalance: string
  status: 'open' | 'settled'
  selfOwned: boolean
  receiptId: string | null
  receiptNumber: string | null
}

interface ReceiptSummary {
  id: string
  receipt_number: string
  member_person_id: string
  member_display_name: string
  term_label: string
  formatted_amount: string
  issued_at: string
  operation_key: string
  drawer_count_status: string | null
  reconciliation_status: string
}

interface CashConsoleData {
  orgId: string
  now: string
  drawers: DrawerRow[]
  obligations: ObligationRow[]
  receipts: ReceiptSummary[]
}

function makeCashOpKey() {
  return `cash-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export default function CashPage() {
  const [signedIn, setSignedIn] = useState(true)
  const [contextLoaded, setContextLoaded] = useState(false)
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null)
  const [canCollect, setCanCollect] = useState(false)
  const [consoleData, setConsoleData] = useState<CashConsoleData | null>(null)
  const [loading, setLoading] = useState(true)
  const [posting, setPosting] = useState(false)
  const [sessionVersion, setSessionVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [drawerId, setDrawerId] = useState('')
  const [obligationId, setObligationId] = useState('')
  const [amount, setAmount] = useState('')
  const [operationKey, setOperationKey] = useState(makeCashOpKey)
  const [correlationRef, setCorrelationRef] = useState('')
  const [lastReceipt, setLastReceipt] = useState<{ id: string; receipt_number: string; idempotent: boolean } | null>(null)

  const loadSeqRef = useRef(0)
  const orgEpochRef = useRef(0)

  const clearPrivilegedState = useCallback(() => {
    orgEpochRef.current += 1
    setPosting(false)
    setConsoleData(null)
    setDrawerId('')
    setObligationId('')
    setAmount('')
    setCorrelationRef('')
    setLastReceipt(null)
    setOperationKey(makeCashOpKey())
  }, [])

  const loadConsole = useCallback(async () => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError(null)
    try {
      const ctxRes = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== loadSeqRef.current) return
      if (ctxRes.status === 401) {
        clearPrivilegedState()
        setContextLoaded(true)
        setSignedIn(false)
        setActiveOrgId(null)
        setCanCollect(false)
        return
      }
      if (!ctxRes.ok) {
        clearPrivilegedState()
        setContextLoaded(false)
        setError('Could not load session context.')
        return
      }
      setContextLoaded(true)
      setSignedIn(true)
      const ctx = (await ctxRes.json()) as {
        activeOrg?: { orgId: string; allowedActions?: string[] } | null
      }
      if (seq !== loadSeqRef.current) return
      const orgId = ctx.activeOrg?.orgId ?? null
      const allowed = Boolean(ctx.activeOrg?.allowedActions?.includes('collection:post_cash'))
      setActiveOrgId(orgId)
      setCanCollect(allowed)
      if (!orgId || !allowed) {
        clearPrivilegedState()
        return
      }

      const res = await fetch(`/api/organizations/${encodeURIComponent(orgId)}/collections/cash`, {
        cache: 'no-store',
      })
      if (seq !== loadSeqRef.current) return
      const data = (await res.json()) as { ok: boolean; error?: string } & Partial<CashConsoleData>
      if (seq !== loadSeqRef.current) return
      if (!res.ok || !data.ok) {
        clearPrivilegedState()
        setError(data.error ?? 'Could not load cash collection console.')
        if (res.status === 401 || res.status === 403) {
          setCanCollect(false)
          setSessionVersion((v) => v + 1)
        }
        return
      }
      const next = data as CashConsoleData
      setConsoleData(next)
      setDrawerId((prev) => prev || next.drawers[0]?.id || '')
    } catch {
      if (seq === loadSeqRef.current) {
        clearPrivilegedState()
        setContextLoaded(false)
        setError('Network error while loading cash collection console.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [clearPrivilegedState])

  useEffect(() => {
    loadConsole()
  }, [loadConsole])

  const handleOrgChanged = useCallback(() => {
    clearPrivilegedState()
    setError(null)
    setNotice(null)
    loadConsole()
  }, [clearPrivilegedState, loadConsole])

  async function handleSelectObligation(nextId: string) {
    setObligationId(nextId)
    const found = consoleData?.obligations.find((o) => o.id === nextId)
    if (found) {
      setAmount((found.amountCentavos / 100).toFixed(2))
    } else {
      setAmount('')
    }
  }

  async function handlePostCash(e: FormEvent) {
    e.preventDefault()
    if (!activeOrgId) return
    const epoch = orgEpochRef.current
    setPosting(true)
    setError(null)
    setNotice('Posting pending: confirming exact cash payment. Do not create a new operation key.')
    setLastReceipt(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(activeOrgId)}/collections/cash`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            drawerId,
            obligationId,
            operationKey: operationKey.trim(),
            amount: amount.trim(),
            currency: 'PHP',
            correlationRef: correlationRef.trim() || null,
          }),
        },
      )
      const data = (await res.json()) as {
        ok: boolean
        idempotent?: boolean
        error?: string
        receipt?: { id: string; receipt_number: string }
      }
      if (epoch !== orgEpochRef.current) return
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          clearPrivilegedState()
          setCanCollect(false)
          setSessionVersion((v) => v + 1)
          await loadConsole()
          setNotice(null)
          setError(data.error ?? 'Access denied or session expired.')
          return
        }
        setNotice(null)
        setError(data.error ?? 'Cash posting failed.')
        return
      }
      if (data.receipt) {
        setLastReceipt({
          id: data.receipt.id,
          receipt_number: data.receipt.receipt_number,
          idempotent: Boolean(data.idempotent),
        })
      }
      setNotice(
        data.idempotent
          ? `Recovered existing acknowledgment ${data.receipt?.receipt_number ?? ''}. No duplicate posting created.`
          : `Cash posted once. Acknowledgment ${data.receipt?.receipt_number ?? ''} issued. Drawer remains uncounted.`,
      )
      setOperationKey(makeCashOpKey())
      setCorrelationRef('')
      setObligationId('')
      setAmount('')
      await loadConsole()
    } catch {
      if (epoch === orgEpochRef.current) {
        // Keep the same operation key so retrying recovers cleanly after a lost response.
        setNotice(null)
        setError(
          'Result unknown due to network error. Retry with the exact same operation key to recover safely without duplicating cash.',
        )
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setPosting(false)
      }
    }
  }

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
      <h1>Cash collection</h1>
      <p className="muted">
        Synthetic PAY-01 exact cash posting. Drawers remain uncounted and reconciliation stays
        pending Phase 02. Self-collection is blocked.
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
      {lastReceipt && activeOrgId ? (
        <div className="status-note" role="status" aria-live="polite">
          Acknowledgment ready: <strong>{lastReceipt.receipt_number}</strong>{' '}
          <Link href={`/receipts/${encodeURIComponent(lastReceipt.id)}`}>
            Open acknowledgment
          </Link>
        </div>
      ) : null}

      {loading ? (
        <p role="status">Loading cash collection console...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> with a collector account.
          </p>
        </section>
      ) : !contextLoaded && error ? (
        <section className="panel">
          <p>Cash console could not be loaded.</p>
          <button type="button" className="secondary" onClick={loadConsole}>
            Retry
          </button>
        </section>
      ) : !canCollect ? (
        <section className="panel">
          <p role="alert">
            Active collector appointment required in the selected organization to record cash.
          </p>
        </section>
      ) : !consoleData && error ? (
        <section className="panel">
          <p>Cash console could not be loaded.</p>
          <button type="button" className="secondary" onClick={loadConsole}>
            Retry
          </button>
        </section>
      ) : !consoleData ? null : (
        <>
          <section className="panel panel-muted">
            <h2>Assigned drawers ({consoleData.orgId})</h2>
            {consoleData.drawers.length === 0 ? (
              <p className="muted">No cash drawers are assigned to your account in this organization.</p>
            ) : (
              <ul>
                {consoleData.drawers.map((d) => (
                  <li key={d.id}>
                    <strong>{d.id}</strong>: {d.label} (status: {d.status}, count:{' '}
                    <strong>{d.count_status}</strong>, reconciliation:{' '}
                    <strong>{d.reconciliation_status}</strong>)
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <h2>Record exact cash payment</h2>
            <form className="form-grid" onSubmit={handlePostCash} noValidate>
              <div className="field">
                <label htmlFor="cash-drawer">Assigned drawer</label>
                <select
                  id="cash-drawer"
                  value={drawerId}
                  onChange={(e) => setDrawerId(e.target.value)}
                >
                  <option value="">Select drawer</option>
                  {consoleData.drawers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.id}: {d.label} ({d.count_status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cash-obligation">Obligation</label>
                <select
                  id="cash-obligation"
                  value={obligationId}
                  onChange={(e) => handleSelectObligation(e.target.value)}
                >
                  <option value="">Select obligation</option>
                  {consoleData.obligations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.memberPersonId}: {o.familyCode} ({o.termLabel}) {o.formattedOriginal}{' '}
                      [{o.status}{o.selfOwned ? ', own dues blocked' : ''}]
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cash-amount">Exact amount received (PHP)</label>
                <input
                  id="cash-amount"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Example: 150.00"
                />
              </div>
              <div className="field">
                <label htmlFor="cash-op-key">Operation key (reuse to recover after timeout)</label>
                <input
                  id="cash-op-key"
                  value={operationKey}
                  onChange={(e) => setOperationKey(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="cash-corr-ref">Correlation reference (optional)</label>
                <input
                  id="cash-corr-ref"
                  value={correlationRef}
                  onChange={(e) => setCorrelationRef(e.target.value)}
                  placeholder="Example: pay01-run-1"
                />
              </div>
              <button type="submit" disabled={posting || !drawerId || !obligationId || !operationKey.trim()}>
                {posting ? 'Posting pending...' : 'Record exact cash'}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>Issued acknowledgments</h2>
            {consoleData.receipts.length === 0 ? (
              <p className="muted">No cash acknowledgments recorded yet in {consoleData.orgId}.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Acknowledgment</th>
                      <th>Member</th>
                      <th>Period</th>
                      <th>Amount</th>
                      <th>Drawer</th>
                      <th>Reconciliation</th>
                      <th>Operation key</th>
                    </tr>
                  </thead>
                  <tbody>
                    {consoleData.receipts.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <Link href={`/receipts/${encodeURIComponent(r.id)}`}>
                            {r.receipt_number}
                          </Link>
                        </td>
                        <td>
                          {r.member_person_id}: {r.member_display_name}
                        </td>
                        <td>{r.term_label}</td>
                        <td>{r.formatted_amount}</td>
                        <td>{r.drawer_count_status ?? 'N/A'}</td>
                        <td>{r.reconciliation_status}</td>
                        <td>{r.operation_key}</td>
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
