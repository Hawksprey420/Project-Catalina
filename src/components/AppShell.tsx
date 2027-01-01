'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

interface MembershipItem {
  orgId: string
  orgName: string
  effectiveRoles: string[]
}

interface SessionData {
  person: {
    id: string
    email: string
    displayName: string
    isPlatformReviewer: boolean
  }
  memberships: MembershipItem[]
  activeOrg: MembershipItem | null
}

export function AppShell({
  children,
  onOrgChanged,
  sessionVersion = 0,
}: {
  children: ReactNode
  onOrgChanged?: () => void
  sessionVersion?: number
}) {
  const [session, setSession] = useState<SessionData | null>(null)
  const [selectedOrg, setSelectedOrg] = useState('')
  const [switchStatus, setSwitchStatus] = useState<string | null>(null)
  const [switchIsError, setSwitchIsError] = useState(false)
  const [switching, setSwitching] = useState(false)
  const refreshSeqRef = useRef(0)

  const refreshSession = useCallback(async () => {
    const seq = ++refreshSeqRef.current
    try {
      const res = await fetch('/api/session/context', { cache: 'no-store' })
      if (seq !== refreshSeqRef.current) return
      if (!res.ok) {
        setSession(null)
        setSelectedOrg('')
        return
      }
      const data = (await res.json()) as SessionData
      if (seq !== refreshSeqRef.current) return
      setSession(data)
      setSelectedOrg(data.activeOrg?.orgId ?? data.memberships[0]?.orgId ?? '')
    } catch {
      if (seq !== refreshSeqRef.current) return
      setSession(null)
      setSelectedOrg('')
    }
  }, [])

  useEffect(() => {
    refreshSession()
  }, [refreshSession, sessionVersion])

  async function handleSwitch() {
    if (!selectedOrg) return
    const seq = ++refreshSeqRef.current
    setSwitching(true)
    setSwitchIsError(false)
    setSwitchStatus('Switching organization...')
    try {
      const res = await fetch('/api/session/org', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId: selectedOrg }),
      })
      const data = (await res.json()) as {
        ok: boolean
        error?: string
        activeOrg?: MembershipItem
        memberships?: MembershipItem[]
      }
      if (seq !== refreshSeqRef.current) return
      if (!res.ok || !data.ok) {
        setSwitchIsError(true)
        setSwitchStatus(data.error ?? 'Switch denied.')
        await refreshSession()
        if (onOrgChanged) onOrgChanged()
        return
      }
      setSession((prev) =>
        prev
          ? {
              ...prev,
              activeOrg: data.activeOrg ?? prev.activeOrg,
              memberships: data.memberships ?? prev.memberships,
            }
          : prev,
      )
      setSwitchIsError(false)
      setSwitchStatus(`Active organization: ${data.activeOrg?.orgName ?? selectedOrg}`)
      if (onOrgChanged) onOrgChanged()
    } catch {
      if (seq !== refreshSeqRef.current) return
      setSwitchIsError(true)
      setSwitchStatus('Network error while switching organization.')
    } finally {
      if (seq === refreshSeqRef.current) {
        setSwitching(false)
      }
    }
  }

  return (
    <div>
      <div className="draft-banner" role="note">
        <div className="draft-banner-inner">
          Synthetic local-only prototype (01F). UI status: draft without direction (ENERGY 1 / RHYTHM 1 / MOTION 1).
        </div>
      </div>
      <header className="site-header">
        <div className="header-inner">
          <Link href="/" className="brand-link">
            Project Catalina
          </Link>
          <nav className="site-nav" aria-label="Primary">
            <Link href="/requests" className="nav-link">
              Requests
            </Link>
            <Link href="/organizations" className="nav-link">
              Organizations
            </Link>
            <Link href="/dues" className="nav-link">
              My dues
            </Link>
            <Link href="/fees" className="nav-link">
              Fees
            </Link>
            <Link href="/cash" className="nav-link">
              Cash
            </Link>
            <Link href="/reviews" className="nav-link">
              Reviews
            </Link>
            <Link href="/signin" className="nav-link">
              {session ? session.person.id : 'Sign in'}
            </Link>
          </nav>
          {session && session.memberships.length > 0 ? (
            <div className="inline-row">
              <label htmlFor="global-org-switch">Active org</label>
              <select
                id="global-org-switch"
                value={selectedOrg}
                onChange={(e) => setSelectedOrg(e.target.value)}
                disabled={switching}
              >
                {session.memberships.map((m) => (
                  <option key={m.orgId} value={m.orgId}>
                    {m.orgId}: {m.orgName}
                  </option>
                ))}
              </select>
              <button type="button" className="secondary" disabled={switching || !selectedOrg} onClick={handleSwitch}>
                {switching ? 'Switching...' : 'Switch'}
              </button>
            </div>
          ) : null}
        </div>
        {switchStatus ? (
          <div
            className={switchIsError ? 'alert draft-banner-inner' : 'draft-banner-inner'}
            role={switchIsError ? 'alert' : 'status'}
            aria-live={switchIsError ? undefined : 'polite'}
            style={{ marginTop: '0.5rem' }}
          >
            {switchStatus}
          </div>
        ) : null}
      </header>
      <main className="page-main">{children}</main>
    </div>
  )
}
