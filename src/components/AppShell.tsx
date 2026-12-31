'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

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
  const [switching, setSwitching] = useState(false)

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch('/api/session/context', { cache: 'no-store' })
      if (!res.ok) {
        setSession(null)
        setSelectedOrg('')
        return
      }
      const data = (await res.json()) as SessionData
      setSession(data)
      setSelectedOrg(data.activeOrg?.orgId ?? data.memberships[0]?.orgId ?? '')
    } catch {
      setSession(null)
      setSelectedOrg('')
    }
  }, [])

  useEffect(() => {
    refreshSession()
  }, [refreshSession, sessionVersion])

  async function handleSwitch() {
    if (!selectedOrg) return
    setSwitching(true)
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
      if (!res.ok || !data.ok) {
        setSwitchStatus(data.error ?? 'Switch denied.')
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
      setSwitchStatus(`Active organization: ${data.activeOrg?.orgName ?? selectedOrg}`)
      if (onOrgChanged) onOrgChanged()
    } catch {
      setSwitchStatus('Network error while switching organization.')
    } finally {
      setSwitching(false)
    }
  }

  return (
    <div>
      <div className="draft-banner" role="note">
        <div className="draft-banner-inner">
          Synthetic local-only prototype (01B). UI status: draft without direction (ENERGY 1 / RHYTHM 1 / MOTION 1).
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
          <div className="draft-banner-inner" role="status" aria-live="polite" style={{ marginTop: '0.5rem' }}>
            {switchStatus}
          </div>
        ) : null}
      </header>
      <main className="page-main">{children}</main>
    </div>
  )
}
