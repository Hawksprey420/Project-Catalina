# Phase 01F: Simulated QR Payment Lifecycle (PAY-02)

Synthetic local-only specification for Phase 01F (`phase-01-organization-payments`), derived from `plans/research/workflows.md` (WF-COLLECT), `plans/research/acceptance-cases.md` (PAY-02), and `plans/phase-01-organization-and-payments-plan.md` §5 `01F`.

## Local-Only Disclaimer

- This milestone uses a **100% local deterministic mock QR provider** (`catalina_mock_qr`).
- No live PayMongo credentials, no external network calls, no real merchant endpoints, and no scannable live payment instructions exist in this codebase.
- The rendered QR panel is a clearly labeled non-scannable synthetic pattern paired with an accessible text alternative.
- A passing mock verification proves only local event-boundary, correlation, idempotency, rollback, and review-queue behavior. It is **never** real provider verification, bank clearing, or settlement.

## Trust Boundary

1. **Client checkout actions** (`POST /api/organizations/[orgId]/payments/qr/attempts`, `POST .../return`, `DELETE ...`) run under the authenticated member's session and `catalina_runtime`. A redirect, return call, screenshot, or client-supplied status **never** marks an attempt `paid`, never creates a posting, and never issues an acknowledgment.
2. **Mock provider webhook boundary** (`POST /api/providers/mock-qr/events`) authenticates solely via HMAC-SHA256 header `x-catalina-mock-signature` computed with the isolated per-account mock secret mapped to `providerAccountRef`, verified with `crypto.timingSafeEqual` before any database organization lookup. Browser `Origin` and session cookies are not used.
3. **Database boundary** (`db/migrations/0006_simulated_qr_lifecycle.sql`): `withProviderEventTx` sets transaction-local `app.org_id`, `app.provider_account_ref`, `app.person_id = ''`, and `app.now`. Only an active `mock_provider_accounts` binding for the matching active organization can set `payment_attempts.status = 'paid'` or invoke the shared `postVerifiedSimulatedQrInTx` path using the non-login `SYSTEM_QR_MOCK` actor.

## Attempt State Transition Table

| Current State | Trigger / Event | Validated Outcome | Next State | Posting / Allocation / Receipt | Review Item |
|---|---|---|---|---|---|
| (none) | Member creates QR attempt on own open obligation | Exact amount matches obligation (`15000` centavos PHP) | `pending` | None | None |
| `pending` | Unverified return / redirect (`POST .../return`) | No-op for financial state | `pending` | None (`₱150` still due) | None |
| `pending` | Member cancels (`DELETE .../attempts/[attemptId]`) | Cancelled before verified evidence | `cancelled` | None | None |
| `pending` | Verified mock `failed` event | Matches attempt, org, account, amount, currency | `failed` | None | None |
| `pending` | Verified mock `expired` event (or past `expires_at` on `paid`) | Matches attempt, org, account, amount, currency | `expired` | None | None |
| `pending` | Verified mock `paid` event (before `expires_at`, obligation open) | Atomic `postVerifiedSimulatedQrInTx` commits | `paid` | 1 posting (`simulated_qr`), 1 allocation, 1 receipt | None |
| `pending` | Verified mock `paid` event (failure injected before allocation) | Full DB transaction rollback (no event row, no posting, no receipt) | `pending` | None (`₱150` still due); retry succeeds once | None |
| `pending` | Verified mock `paid` event after `expires_at` (or on `expired` / `cancelled` / `failed` attempt) | Evidence retained, no allocation | `expired` (if `pending` past `expires_at`); otherwise unchanged (`expired` / `cancelled` / `failed`) | None | `late_success_after_expiry` (if not settled) or `duplicate_payment_after_settled` (if already settled) |
| `pending` / `paid` | Verified mock `paid` event where org, account, amount, currency, or internalRef mismatches | Evidence retained, rejected for auto-posting | unchanged | None | `mismatched_evidence` |
| `pending` | Verified mock `paid` event when obligation already settled (e.g., by cash or prior QR) | Evidence retained, no second allocation, no negative dues, no auto-refund | unchanged | None (remains 1 allocation total) | `duplicate_payment_after_settled` |
| `paid` | Stale `failed` or `expired` event arrives out of order | Ignored (monotonic terminal guard in service + DB trigger) | `paid` | Unchanged | None |
| Any | Duplicate delivery with identical `(provider, provider_account_ref, event_id)` and same payload | Idempotent return of recorded event result | unchanged | Unchanged | None |
| Any | Conflicting payload reusing same `(provider, provider_account_ref, event_id)` | Rejected (`409`), original event immutable | unchanged | Unchanged | `mismatched_evidence` |
| `paid` | Distinct `event_id` referencing same `(provider, provider_account_ref, provider_payment_id)` | Duplicate payment identity linked to committed posting | `paid` | Unchanged (1 posting, 1 allocation, 1 receipt) | None (returned as `duplicate_payment`) |

## Recovery and Triage

- **Rollback / lost response (`PAY-02`):** A failed write rolls back `provider_events`, `verified_provider_payments`, `payment_attempts` update, `postings`, `allocations`, `receipts`, and `posting_audit_events` together. Replaying the verified event after recovery posts exactly once and yields one acknowledgment.
- **Triage (`review:triage`):** Only an active `treasurer` for the owning organization can list (`GET /api/organizations/[orgId]/reviews`) or resolve (`POST /api/organizations/[orgId]/reviews`) open review items. Resolution records `resolved_by_person_id`, `resolved_at`, and `resolution_note` without altering immutable postings, allocations, receipts, or provider evidence. Access ends immediately at the term cutoff (`2027-07-01 00:00 Asia/Manila` = `2027-06-30T16:00:00.000Z`).
- **Pending reconciliation:** All simulated QR postings remain `reconciliation_status = 'pending_phase_02'` until Phase 02.
- **Operator UI steps:** Open `/pay/qr/[attemptId]` and click **Refresh status** after verified mock evidence arrives (do not treat a redirect or screenshot as payment). Active treasurers inspect and resolve exception items at `/reviews` with a required resolution note.
