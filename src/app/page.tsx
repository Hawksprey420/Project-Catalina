import Link from 'next/link'
import { AppShell } from '@/components/AppShell'

export default function HomePage() {
  return (
    <AppShell>
      <h1>Project Catalina: Local 01A to 01F Baseline</h1>
      <p>
        This local runtime verifies PostgreSQL 18.7 row isolation, organization registration requests,
        scoped memberships, term-bounded officer appointments, authorized fees, member balances,
        exact cash collection, and simulated local QR payment lifecycles using synthetic accounts only.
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
            <Link href="/dues">My dues</Link>: view your own issued charges, allocations, pending
            review counts, and exact PHP balances.
          </li>
          <li>
            <Link href="/fees">Authorized fees</Link>: version approved fees, preview roster
            eligibility, and issue idempotent fee batches (fee officer only).
          </li>
          <li>
            <Link href="/cash">Cash collection</Link>: record exact cash against an assigned
            uncounted drawer and retrieve payment acknowledgments (collector only).
          </li>
          <li>
            <Link href="/reviews">Review queue</Link>: triage conflicting retries, mismatched
            simulated QR evidence, late success after expiry, and duplicate payments (treasurer only).
          </li>
          <li>
            <a href="/api/health">Health check</a>: verify non-owner PostgreSQL runtime status.
          </li>
        </ul>
      </section>
    </AppShell>
  )
}
