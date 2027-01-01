'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AppShell } from '@/components/AppShell'

interface AuthorityFact {
  id: string
  term_id: string
  term_label: string
  fact_type: string
  status: string
  reference_code: string
}

interface ChargeFamily {
  id: string
  code: string
  title: string
}

interface TermOption {
  id: string
  label: string
}

interface ChargeVersionItem {
  id: string
  family_id: string
  family_code: string
  family_title: string
  term_id: string
  term_label: string
  version_number: number
  currency: string
  amount_centavos: number
  formatted_amount: string
}

interface PreviewRow {
  targetMembershipId: string
  personId: string | null
  displayName: string | null
  membershipStatus: string | null
  outcome: string
  existingObligationId: string | null
  reason: string | null
}

interface PreviewResult {
  counts: {
    total: number
    eligible: number
    alreadyIssued: number
    skippedInactive: number
    invalid: number
  }
  rows: PreviewRow[]
}

interface BatchItemRow {
  id: string
  target_membership_id: string
  outcome: string
  obligation_id: string | null
  reason: string | null
}

interface IssueResult {
  idempotent: boolean
  batch: { id: string; status: string; operation_key: string }
  counts: {
    total: number
    issued: number
    alreadyIssued: number
    skippedInactive: number
    invalid: number
    failed: number
  }
  items: BatchItemRow[]
}

interface FeeSetup {
  orgId: string
  now: string
  authorityFacts: AuthorityFact[]
  families: ChargeFamily[]
  terms: TermOption[]
  chargeVersions: ChargeVersionItem[]
}

function makeBatchKey() {
  return `fee-op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export default function FeesPage() {
  const [signedIn, setSignedIn] = useState(true)
  const [contextLoaded, setContextLoaded] = useState(false)
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null)
  const [canIssueFees, setCanIssueFees] = useState(false)
  const [setup, setSetup] = useState<FeeSetup | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeAction, setActiveAction] = useState<'preview' | 'issue' | 'version' | null>(null)
  const submitting = activeAction !== null
  const [sessionVersion, setSessionVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [familyId, setFamilyId] = useState('')
  const [termId, setTermId] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('PHP')
  const [accFactId, setAccFactId] = useState('')
  const [revFactId, setRevFactId] = useState('')
  const [feeFactId, setFeeFactId] = useState('')
  const [plebFactId, setPlebFactId] = useState('')
  const [usgFactId, setUsgFactId] = useState('')

  const [selectedVersionId, setSelectedVersionId] = useState('')
  const [operationKey, setOperationKey] = useState(makeBatchKey)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [issueResult, setIssueResult] = useState<IssueResult | null>(null)

  const loadSeqRef = useRef(0)
  const orgEpochRef = useRef(0)

  const clearPrivilegedState = useCallback(() => {
    orgEpochRef.current += 1
    setActiveAction(null)
    setSetup(null)
    setPreview(null)
    setIssueResult(null)
    setFamilyId('')
    setTermId('')
    setAmount('')
    setCurrency('PHP')
    setAccFactId('')
    setRevFactId('')
    setFeeFactId('')
    setPlebFactId('')
    setUsgFactId('')
    setSelectedVersionId('')
    setOperationKey(makeBatchKey())
  }, [])

  const loadSetup = useCallback(async () => {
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
        setCanIssueFees(false)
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
      const allowed = Boolean(ctx.activeOrg?.allowedActions?.includes('fee:issue'))
      setActiveOrgId(orgId)
      setCanIssueFees(allowed)
      if (!orgId || !allowed) {
        clearPrivilegedState()
        return
      }

      const feeRes = await fetch(`/api/organizations/${encodeURIComponent(orgId)}/fees`, {
        cache: 'no-store',
      })
      if (seq !== loadSeqRef.current) return
      const data = (await feeRes.json()) as { ok: boolean; error?: string } & Partial<FeeSetup>
      if (seq !== loadSeqRef.current) return
      if (!feeRes.ok || !data.ok) {
        clearPrivilegedState()
        setError(data.error ?? 'Could not load fee setup.')
        if (feeRes.status === 401 || feeRes.status === 403) {
          setCanIssueFees(false)
          setSessionVersion((v) => v + 1)
        }
        return
      }
      const nextSetup = data as FeeSetup
      setSetup(nextSetup)
      setFamilyId((prev) => prev || nextSetup.families[0]?.id || '')
      setTermId((prev) => prev || nextSetup.terms[0]?.id || '')
      setSelectedVersionId((prev) => prev || nextSetup.chargeVersions[0]?.id || '')
    } catch {
      if (seq === loadSeqRef.current) {
        clearPrivilegedState()
        setContextLoaded(false)
        setError('Network error while loading fee setup.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [clearPrivilegedState])

  useEffect(() => {
    loadSetup()
  }, [loadSetup])

  const handleOrgChanged = useCallback(() => {
    clearPrivilegedState()
    setError(null)
    setNotice(null)
    loadSetup()
  }, [clearPrivilegedState, loadSetup])

  async function handlePrivilegeLoss(message: string) {
    clearPrivilegedState()
    setCanIssueFees(false)
    setSessionVersion((v) => v + 1)
    await loadSetup()
    setError(message)
  }

  async function handleCreateVersion(e: FormEvent) {
    e.preventDefault()
    if (!activeOrgId) return
    const epoch = orgEpochRef.current
    setActiveAction('version')
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(activeOrgId)}/fees/versions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            familyId,
            termId,
            amount: amount.trim(),
            currency: currency.trim(),
            accreditationFactId: accFactId,
            revalidationFactId: revFactId,
            feeApprovalFactId: feeFactId,
            increasePlebisciteFactId: plebFactId || null,
            increaseUsgConfirmationFactId: usgFactId || null,
          }),
        },
      )
      const data = (await res.json()) as {
        ok: boolean
        error?: string
        chargeVersion?: ChargeVersionItem
      }
      if (epoch !== orgEpochRef.current) return
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          await handlePrivilegeLoss(data.error ?? 'Access denied or session expired.')
          return
        }
        setError(data.error ?? 'Could not create charge version.')
        return
      }
      setNotice(
        `Created charge version ${data.chargeVersion?.id} (${data.chargeVersion?.formatted_amount}).`,
      )
      setAmount('')
      setPreview(null)
      setIssueResult(null)
      if (data.chargeVersion?.id) setSelectedVersionId(data.chargeVersion.id)
      await loadSetup()
    } catch {
      if (epoch === orgEpochRef.current) {
        setError('Network error while creating charge version.')
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setActiveAction(null)
      }
    }
  }

  async function handlePreview(e: FormEvent) {
    e.preventDefault()
    if (!activeOrgId || !selectedVersionId) return
    const epoch = orgEpochRef.current
    setActiveAction('preview')
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(activeOrgId)}/fees/preview`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chargeVersionId: selectedVersionId }),
        },
      )
      const data = (await res.json()) as { ok: boolean; error?: string } & Partial<PreviewResult>
      if (epoch !== orgEpochRef.current) return
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          await handlePrivilegeLoss(data.error ?? 'Access denied or session expired.')
          return
        }
        setError(data.error ?? 'Preview failed.')
        setPreview(null)
        return
      }
      setPreview(data as PreviewResult)
    } catch {
      if (epoch === orgEpochRef.current) {
        setError('Network error while previewing roster.')
        setPreview(null)
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setActiveAction(null)
      }
    }
  }

  async function handleIssue() {
    if (!activeOrgId || !selectedVersionId) return
    const epoch = orgEpochRef.current
    setActiveAction('issue')
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(activeOrgId)}/fees/issue`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chargeVersionId: selectedVersionId,
            operationKey: operationKey.trim(),
          }),
        },
      )
      const data = (await res.json()) as { ok: boolean; error?: string } & Partial<IssueResult>
      if (epoch !== orgEpochRef.current) return
      if (!res.ok || !data.ok) {
        if (res.status === 401 || res.status === 403) {
          await handlePrivilegeLoss(data.error ?? 'Access denied or session expired.')
          return
        }
        setError(data.error ?? 'Fee issuance failed.')
        return
      }
      const resData = data as IssueResult
      setIssueResult(resData)
      setNotice(
        resData.idempotent
          ? `Recovered completed batch ${resData.batch.id}.`
          : `Batch ${resData.batch.id} finished with status ${resData.batch.status}.`,
      )
      if (resData.batch.status === 'completed') {
        setOperationKey(makeBatchKey())
      }
      await loadSetup()
    } catch {
      if (epoch === orgEpochRef.current) {
        // Keep the same operation key so retrying after a lost response recovers safely.
        setError('Network error. Retry with the same operation key to recover safely.')
      }
    } finally {
      if (epoch === orgEpochRef.current) {
        setActiveAction(null)
      }
    }
  }

  const factsByType = (factType: string) =>
    (setup?.authorityFacts ?? []).filter((f) => f.fact_type === factType)

  return (
    <AppShell onOrgChanged={handleOrgChanged} sessionVersion={sessionVersion}>
      <h1>Authorized fees</h1>
      <p className="muted">
        SRC-01a synthetic fee versioning and batch issuance. Blank, zero, negative, excess-precision,
        and non-PHP values are rejected.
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
        <p role="status">Loading fee console...</p>
      ) : !signedIn ? (
        <section className="panel">
          <p>
            You must <Link href="/signin">sign in</Link> with a fee officer account.
          </p>
        </section>
      ) : !contextLoaded && error ? (
        <section className="panel">
          <p>Fee setup could not be loaded.</p>
          <button type="button" className="secondary" onClick={loadSetup}>
            Retry
          </button>
        </section>
      ) : !canIssueFees ? (
        <section className="panel">
          <p role="alert">
            Active fee officer appointment required in the selected organization. Collectors,
            treasurers, administrators, and activity reviewers cannot issue fees.
          </p>
        </section>
      ) : !setup && error ? (
        <section className="panel">
          <p>Fee setup could not be loaded.</p>
          <button type="button" className="secondary" onClick={loadSetup}>
            Retry
          </button>
        </section>
      ) : !setup ? null : (
        <>
          <section className="panel">
            <h2>Approved charge versions ({setup.orgId})</h2>
            {setup.chargeVersions.length === 0 ? (
              <p className="muted">No approved charge versions configured yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Version ID</th>
                      <th>Family</th>
                      <th>Period</th>
                      <th>Version</th>
                      <th>Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {setup.chargeVersions.map((cv) => (
                      <tr key={cv.id}>
                        <td>{cv.id}</td>
                        <td>
                          {cv.family_code}: {cv.family_title}
                        </td>
                        <td>{cv.term_label}</td>
                        <td>v{cv.version_number}</td>
                        <td>{cv.formatted_amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel">
            <h2>Preview and issue fee batch</h2>
            <form className="form-grid" onSubmit={handlePreview}>
              <div className="field">
                <label htmlFor="fee-version-select">Charge version</label>
                <select
                  id="fee-version-select"
                  value={selectedVersionId}
                  onChange={(e) => {
                    setSelectedVersionId(e.target.value)
                    setPreview(null)
                  }}
                >
                  <option value="">Select charge version</option>
                  {setup.chargeVersions.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.family_code} v{cv.version_number} ({cv.term_label}, {cv.formatted_amount})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="fee-op-key">Operation key (for safe retry)</label>
                <input
                  id="fee-op-key"
                  value={operationKey}
                  onChange={(e) => setOperationKey(e.target.value)}
                />
              </div>
              <div className="inline-row">
                <button type="submit" className="secondary" disabled={submitting || !selectedVersionId}>
                  {activeAction === 'preview' ? 'Previewing...' : 'Preview roster'}
                </button>
                <button
                  type="button"
                  disabled={submitting || !selectedVersionId || !operationKey.trim()}
                  onClick={handleIssue}
                >
                  {activeAction === 'issue' ? 'Issuing...' : 'Issue batch'}
                </button>
              </div>
            </form>

            {preview ? (
              <div style={{ marginTop: '1rem' }}>
                <p role="status" aria-live="polite">
                  Preview counts: <strong>{preview.counts.eligible}</strong> eligible,{' '}
                  <strong>{preview.counts.alreadyIssued}</strong> already issued,{' '}
                  <strong>{preview.counts.skippedInactive}</strong> skipped inactive,{' '}
                  <strong>{preview.counts.invalid}</strong> invalid.
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Membership</th>
                        <th>Person</th>
                        <th>Status</th>
                        <th>Outcome</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r) => (
                        <tr key={r.targetMembershipId}>
                          <td>{r.targetMembershipId}</td>
                          <td>{r.personId ? `${r.personId}: ${r.displayName ?? ''}` : 'Unknown'}</td>
                          <td>{r.membershipStatus ?? 'N/A'}</td>
                          <td>{r.outcome}</td>
                          <td>{r.reason ?? 'Ready to issue'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {issueResult ? (
              <div style={{ marginTop: '1rem' }}>
                <h3>Batch results ({issueResult.batch.id})</h3>
                <p role="status" aria-live="polite">
                  Status: <strong>{issueResult.batch.status}</strong>. Counts:{' '}
                  <strong>{issueResult.counts.issued}</strong> issued,{' '}
                  <strong>{issueResult.counts.alreadyIssued}</strong> already issued,{' '}
                  <strong>{issueResult.counts.skippedInactive}</strong> skipped inactive,{' '}
                  <strong>{issueResult.counts.invalid}</strong> invalid,{' '}
                  <strong>{issueResult.counts.failed}</strong> failed.
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Membership</th>
                        <th>Outcome</th>
                        <th>Obligation ID</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {issueResult.items.map((item) => (
                        <tr key={item.id}>
                          <td>{item.target_membership_id}</td>
                          <td>{item.outcome}</td>
                          <td>{item.obligation_id ?? 'None'}</td>
                          <td>{item.reason ?? 'OK'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </section>

          <section className="panel">
            <h2>Create approved charge version</h2>
            <form className="form-grid" onSubmit={handleCreateVersion} noValidate>
              <div className="field">
                <label htmlFor="cv-family">Charge family</label>
                <select
                  id="cv-family"
                  value={familyId}
                  onChange={(e) => setFamilyId(e.target.value)}
                >
                  <option value="">Select family</option>
                  {setup.families.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.code}: {f.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cv-term">Term</label>
                <select id="cv-term" value={termId} onChange={(e) => setTermId(e.target.value)}>
                  <option value="">Select term</option>
                  {setup.terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cv-amount">Amount (PHP major units, max 2 decimals)</label>
                <input
                  id="cv-amount"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Example: 175.00"
                />
              </div>
              <div className="field">
                <label htmlFor="cv-currency">Currency</label>
                <input
                  id="cv-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  placeholder="PHP"
                />
              </div>
              <div className="field">
                <label htmlFor="cv-acc">Accreditation fact</label>
                <select id="cv-acc" value={accFactId} onChange={(e) => setAccFactId(e.target.value)}>
                  <option value="">Select accreditation fact</option>
                  {factsByType('accreditation').map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} ({f.term_label}, {f.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cv-rev">Revalidation fact</label>
                <select id="cv-rev" value={revFactId} onChange={(e) => setRevFactId(e.target.value)}>
                  <option value="">Select revalidation fact</option>
                  {factsByType('revalidation').map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} ({f.term_label}, {f.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cv-fee">Fee approval fact</label>
                <select id="cv-fee" value={feeFactId} onChange={(e) => setFeeFactId(e.target.value)}>
                  <option value="">Select fee approval fact</option>
                  {factsByType('fee_approval').map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} ({f.term_label}, {f.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cv-pleb">Plebiscite fact (required for increases)</label>
                <select id="cv-pleb" value={plebFactId} onChange={(e) => setPlebFactId(e.target.value)}>
                  <option value="">None</option>
                  {factsByType('fee_increase_plebiscite').map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} ({f.term_label}, {f.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cv-usg">USG confirmation fact (required for increases)</label>
                <select id="cv-usg" value={usgFactId} onChange={(e) => setUsgFactId(e.target.value)}>
                  <option value="">None</option>
                  {factsByType('fee_increase_usg_confirmation').map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id} ({f.term_label}, {f.status})
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" disabled={submitting}>
                {activeAction === 'version' ? 'Saving...' : 'Create charge version'}
              </button>
            </form>
          </section>
        </>
      )}
    </AppShell>
  )
}
