import Link from 'next/link'
import { AppShell } from '@/components/AppShell'

export default function HomePage() {
  return (
    <AppShell>
      <h1>Project Catalina: Local 01A and 01B Baseline</h1>
      <p>
        This local runtime verifies PostgreSQL 18.7 row isolation, organization registration requests,
        scoped memberships, and term-bounded officer appointments using synthetic accounts only.
      </p>
      <section className="panel">
        <h2>Available workflows</h2>
        <ul>
          <li>
            <Link href="/signin">Sign in</Link> with a synthetic test account.
          </li>
          <li>
            <Link href="/requests">Organization requests</Link>: submit a request, review pending
            applications, and handle stale approval or rejection decisions.
          </li>
          <li>
            <Link href="/organizations">Organizations</Link>: inspect your active organization,
            effective roles, memberships, terms, and appointment history.
          </li>
          <li>
            <a href="/api/health">Health check</a>: verify non-owner PostgreSQL runtime status.
          </li>
        </ul>
      </section>
    </AppShell>
  )
}
