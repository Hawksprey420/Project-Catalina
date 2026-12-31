'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { AppShell } from '@/components/AppShell'

interface CurrentSession {
  person: {
    id: string
    email: string
    displayName: string
    isPlatformReviewer: boolean
  }
  activeOrg: { orgId: string; orgName: string; effectiveRoles: string[] } | null
}

export default function SignInPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [current, setCurrent] = useState<CurrentSession | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sessionVersion, setSessionVersion] = useState(0)

  async function loadCurrent() {
    setLoading(true)
    try {
      const res = await fetch('/api/session/context', { cache: 'no-store' })
      if (!res.ok) {
        setCurrent(null)
      } else {
        setCurrent((await res.json()) as CurrentSession)
      }
    } catch {
      setCurrent(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadCurrent()
  }, [])

  async function handleSignIn(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)
    if (!email.trim() || !password) {
      setError('Enter both email and password.')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setError(data.message ?? 'Sign in failed. Check the email and password.')
        return
      }
      setNotice('Signed in.')
      setPassword('')
      setSessionVersion((v) => v + 1)
      await loadCurrent()
    } catch {
      setError('Network error while signing in.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignOut() {
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!res.ok) {
        setError('Sign out failed. Please try again.')
        return
      }
      await fetch('/api/session/org', { method: 'DELETE' }).catch(() => undefined)
      setCurrent(null)
      setSessionVersion((v) => v + 1)
      setNotice('Signed out.')
    } catch {
      setError('Network error while signing out.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AppShell sessionVersion={sessionVersion}>
      <h1>Sign in</h1>
      <p className="muted">Use a synthetic local account seeded for Phase 01B testing.</p>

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
        <p role="status">Loading session...</p>
      ) : current ? (
        <section className="panel">
          <h2>Signed in as {current.person.displayName}</h2>
          <p>
            ID: <strong>{current.person.id}</strong> ({current.person.email})
          </p>
          <p>
            Platform reviewer: <strong>{current.person.isPlatformReviewer ? 'Yes' : 'No'}</strong>
          </p>
          <p>
            Active organization:{' '}
            {current.activeOrg
              ? `${current.activeOrg.orgId} (${current.activeOrg.effectiveRoles.join(', ')})`
              : 'None'}
          </p>
          <button type="button" className="secondary" disabled={submitting} onClick={handleSignOut}>
            Sign out
          </button>
        </section>
      ) : (
        <section className="panel">
          <form className="form-grid" onSubmit={handleSignIn} noValidate>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" disabled={submitting}>
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        </section>
      )}
    </AppShell>
  )
}
