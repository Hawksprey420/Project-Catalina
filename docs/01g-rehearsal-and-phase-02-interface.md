# Phase 01G: Combined Rehearsal and Phase 02 Transfer Interface

Synthetic local-only rehearsal and handoff interface record for Phase 01 (`phase-01-organization-payments`), produced on top of local commits `b8ab647` (`01F`) and `094fc17` (checkpoint) plus the `01G` browser-rehearsal fix in `src/app/pay/qr/[attemptId]/page.tsx` and `src/app/reviews/page.tsx`.

> **Measurement scope disclaimer:** All timings below were measured on a single local Windows development machine against a synthetic local PostgreSQL `18.7` container. They verify functional correctness, idempotency, and recovery only. They do **not** infer production capacity, university network performance, or live payment provider verification/settlement.

## 1. Environment and Versions

- OS: Windows `10.0.26300`
- Runtime: Node `v22.24.0` (LTS EOL `30 April 2027`, upgrade scheduled before Phase 02 production pilot), npm `10.9.9`
- Database: Docker `29.10.2`, PostgreSQL `18.7` (`catalina-01a-pg`, `127.0.0.1:15432`), non-owner `catalina_runtime` (`FORCE ROW LEVEL SECURITY` on all `public` tables)
- App: Next.js `16.5.3` (Turbopack), React `19.3.1`, TypeScript `5.9.3`, `pg` `8.23.1`, `better-auth` `1.7.32`, Vitest `5.1.2`
- Orca embedded browser: `Chrome/156.0.8078.159 Electron/45.8.2`, desktop viewport `1254x892`, mobile viewport `390x844` (`scale: 3`, touch enabled)

## 2. Measured Local Timings (`tests/01g-rehearsal.test.ts` and `next start`)

| Operation | Measured (ms) | Notes |
|---|---:|---|
| Clean reset + `seed01F` (`catalina_01a_test`) | `3329.74` | Includes `0001`-`0006` migrations, synthetic Auth users, Org A/B accounts |
| Warm production startup (`next start`) | `348` | Ready on `http://127.0.0.1:3101` |
| Fee issuance + future `₱175` revision pair (Org A + B) | `307.25` | 2 organizations, repeated issuance idempotency verified |
| Cash post + identical lost-response retry | `79.38` | `postCashCollection` on `drawer_a_c` (`uncounted`) |
| Verified mock QR post (`processed`) | `21.83` | Atomic `postVerifiedSimulatedQrInTx` + attempt/evidence/event commit |
| `pg_dump` backup (`catalina_01a_test`) | `251` | `238007` bytes |
| `psql` restore (`catalina_01a_restore_test`) | `1189.57` | Includes disposable DB drop/recreate + bootstrap |

Rehearsal snapshot counts (identical pre-backup, post-restore, and post-replay): `obligations: 13`, `postings: 3`, `allocations: 3`, `receipts: 3`, `reviews: 2`.

Combined automated verification on the existing `catalina-p01` worktree (fresh checkout rebuild not repeated during `01G`; note as minor limit for Phase 02):
- `npm run typecheck`: `0` errors
- `npm test`: **`103/103 PASS` across `13/13` files** (`74.03s`, zero warnings)
- `npm run build`: clean (`889ms` Turbopack compile, 10 static pages + dynamic API routes)
- `orca ports --json`: confirmed port `3101` owned by `catalina-p01` (`node.exe`, `127.0.0.1:3101`)

## 3. Mandatory Rehearsal Matrix Results (Plan §6)

| Case | Stimulus | Expected | Observed | Evidence |
|---|---|---|---|---|
| ORG-01 | `M` switches `A -> B -> A` | `B` is member-only; `A` restores treasury | Confirmed `A -> B` in `tests/01g-rehearsal.test.ts` and full `A -> B -> A` round trip in Orca browser (`/organizations` switched `officer_roster -> member_self -> officer_roster`) | `tests/01g-rehearsal.test.ts`, Orca browser run |
| ORG-01 expiry | Submit privileged action at `2027-06-30T16:00:00.000Z` | Denied (`403`); `M` keeps own dues/receipt; `N` gains treasury | `exportOrganizationTreasurySummary` and `listOrganizationReviewItems` return `403` for `M` at cutoff; `M` retains `dues:view_self`; `N` accesses Org A reviews | `tests/01g-rehearsal.test.ts`, `tests/acceptance/01c.test.ts`, `tests/acceptance/01f.test.ts` |
| Fee revision | Issue twice, add future `₱175` version | 1 AY 2026-2027 `₱150` obligation pinned; `₱175` applies only to AY 2027-2028 | Confirmed symmetrically for Org A (`F`) and Org B (`FB`) (issued twice before creating `₱175` AY 2027-2028 version; post-version old-roster retry covered in `tests/acceptance/01d.test.ts`) | `tests/01g-rehearsal.test.ts`, `tests/acceptance/01d.test.ts` |
| PAY-01 cash | Drop reply after commit, refresh and retry | `₱150` posted once, `₱0` due, same receipt ref, drawer `uncounted` | Identical retry returns `idempotent: true` and original receipt ID; `drawer_a_c.count_status === 'uncounted'` | `tests/01g-rehearsal.test.ts`, `tests/acceptance/01e.test.ts` |
| PAY-01 rollback | Fail before allocation, then retry | No partial posting; retry succeeds once | Rollback leaves `15000` centavos due; valid retry commits once | `tests/01g-rehearsal.test.ts` |
| PAY-02 evidence | Unverified return, then USD/amount mismatch | No success; mismatch preserved for review | Return leaves `pending` + `₱150` due; `USD` mismatch logged as `review_mismatch` preserving `currency = 'USD'` | `tests/01g-rehearsal.test.ts`, Orca browser run |
| PAY-02 retry | Fail insert, recover, send two event IDs for one payment | No premature receipt; 1 committed posting/allocation/receipt | Rollback leaves `pending`; retry commits once; second `event_id` returns `duplicate_payment` with original receipt ID; stale `failed` ignored | `tests/01g-rehearsal.test.ts` |
| Concurrent channels | Cash clears first (Org B), then valid QR arrives | `₱0` due; extra funds unallocated and reviewable; no auto-refund | `review_duplicate` (`duplicate_payment_after_settled`) created, `postingId: null`, visible to `B_TREAS` (cross-org review isolation against Org A treasurer `M` verified in `tests/acceptance/01f.test.ts`) | `tests/01g-rehearsal.test.ts`, `tests/acceptance/01f.test.ts` |
| Receipt isolation | Cross-member, cross-org, or selector change | Uniform `403`; zero existence leak; owner retrieves receipt | `D`, `C` (on B), and `UNRELATED` receive `403`; `M` retrieves Org A QR receipt and Org B cash receipt | `tests/01g-rehearsal.test.ts` |
| Restore | Restore backup and replay last accepted cash + QR | Same scoped counts, amounts, IDs, open reviews; zero duplicates | Pre-backup, post-restore, and post-replay snapshots equal (`13/3/3/3/2`); both replays return `idempotent: true`; `N` resolves restored USD review | `tests/01g-rehearsal.test.ts` |

## 4. Orca Embedded Browser Rehearsal Findings

- **Desktop (`1254x892`):** Signed in as `m@synthetic.test` via `--value-stdin`. Verified `A -> B -> A` org switch status announcement (`role="status"`), `/dues` -> **Pay (simulated QR)** -> `/pay/qr/[attemptId]` non-scannable `<pre role="img">` + accessible text, **Simulate unverified return**, mismatched (`14500`) + valid (`15000`) signed mock webhooks, **Refresh status** (`paid`, `₱0.00`, `1` open review), `/receipts/[receiptId]` read-only acknowledgment (`ACK-A-8096236DCF`, `SYSTEM_QR_MOCK`, `pending_phase_02`), `/reviews` blank-note `role="alert"` + valid **Mark resolved** `role="status"`, and `/cash` `403` `role="alert"` for non-collector `M`.
- **Keyboard, non-color status & accessibility:** `focus` on header link `My dues` confirmed visible `3px` `rgb(29, 78, 216)` (`#1d4ed8`) focus ring. Statuses (`open`, `settled`, `pending`, `paid`, `resolved`, `mismatched_evidence`) render as explicit text labels (`.tag` and headings), not color alone. On blank-note submit error at `/reviews`, focus remained on `BODY`/control with `role="alert"` announcing the required note (no programmatic focus jump to textarea; acceptable with `role="alert"` live region). No screen-reader audio output was captured; ARIA roles (`status`, `alert`, `note`, `img`, `<dl>`) were verified directly via Orca's accessibility tree.
- **Mobile (`390x844`, `scale: 3`):** Zero horizontal overflow (`scrollWidth: 390, innerW: 390, overflow: false`) on `/dues`, `/pay/qr/[attemptId]`, `/reviews`, and `/receipts/[receiptId]`.
- **Console errors:** `0` (`No console entries`).
- **Real defect caught and fixed in `01G`:** After clicking **Simulate unverified return** on `/pay/qr/[attemptId]`, `await loadAttempt()` bumped `loadSeqRef.current` before `finally`, so `if (seq === loadSeqRef.current) setBusyAction(null)` skipped clearing `busyAction`, leaving buttons permanently disabled. Same pattern existed in `src/app/reviews/page.tsx` (`handleResolve`). Fixed by clearing `busyAction` / `busyId` immediately before `await loadAttempt()` / `await loadReviews()` and resetting them inside `handleOrgChanged`. Rebuilt (`next build`) and re-verified all buttons re-enable after action completion.
- **Minor cosmetic note (deferred):** HTML `<title>` in `src/app/layout.tsx` still reads `Project Catalina: Local 01B Prototype`. Update when `DESIGN.md` / branding work lands.

## 5. Phase 02 Transfer Interface (Loyverse POS and Reconciliation)

Phase 02 **must reuse** `src/lib/collections.ts` and existing `0005`/`0006` ledger tables rather than creating a parallel POS posting service.

| Boundary Item | Phase 01 Contract | Phase 02 Integration Rule |
|---|---|---|
| Organization & account bindings | `public.organizations(id)` (`A`, `B`); `public.cash_drawers(id, org_id, assigned_collector_person_id)`; `public.mock_provider_accounts(id, org_id, provider, provider_account_ref, status)` | Add POS store/merchant binding table scoped by `(org_id, provider, store_ref)` with composite FKs matching `0005`/`0006`. Do not accept client `org_id` as authority. |
| Operation & payment identities | `postings`: `UNIQUE (org_id, operation_key)`. `provider_events`: `UNIQUE (provider, provider_account_ref, event_id)`. `verified_provider_payments`: `UNIQUE (provider, provider_account_ref, provider_payment_id)`. | Keep POS delivery IDs and underlying POS payment/receipt IDs scoped separately by `(provider, store_ref)`. |
| Channel / method | `postings.method` and `receipts.method IN ('cash', 'simulated_qr')`; `posting_audit_events.event_type IN ('cash_posted', 'simulated_qr_posted')`; `collection_review_items.source_channel IN ('cash', 'simulated_qr')` | Extend via additive migration (`0007_*`) when adding POS channels; never weaken `0005` drawer vs provider `CHECK` invariants. |
| Currency & amount | Exact integer PHP centavos (`amount_centavos INT > 0 AND <= 100000000`). `PHP` required for posted rows; non-PHP retained verbatim on `review_mismatch` evidence/review rows. | Reject floats/blank/zero/negative inputs at boundary; preserve exact foreign currencies on mismatch review records. |
| Timestamps | `business_at` (when payment occurred) vs `recorded_at` / `issued_at` (when persisted), UTC ISO-8601; half-open terms `[starts_at, ends_at)` (`2027-06-30T16:00:00.000Z` = Manila midnight cutoff). | Never use client clocks for term or authorization checks. |
| Receipt links | Immutable `public.receipts` (`UNIQUE (org_id, obligation_id)`, `UNIQUE (org_id, posting_id)`, `acknowledgment_label` explicitly synthetic/non-official). | Official receipt wording and BIR/university compliance remain open owner decisions; do not alter committed Phase 01 receipt rows. |
| Review reason codes | `conflicting_retry`, `unexpected_verified_funds`, `mismatched_evidence`, `duplicate_payment_after_settled`, `late_success_after_expiry`. | Reuse `collection_review_items` for Phase 02 POS variances, unlinked payments, and payout discrepancies; `review:triage` remains active `treasurer` only. |
| Unresolved Phase 01 states handed over | `cash_drawers.count_status = 'uncounted'`, `cash_drawers.status = 'open'`, `postings.reconciliation_status = 'pending_phase_02'`, open `collection_review_items`. | Phase 02 drawer close computes expected drawer (`FIN-01`: `₱430` net, `₱680` expected drawer, `-₱10` variance, `₱245` expected payout) and marks `reconciled` only via separate reconciliation records. |
| Concurrency serialization | Shared advisory locks: `catalina_post_op:<org>:<opKey>`, `catalina_post_obl:<org>:<oblId>`, `catalina_qr_attempt:<org>:<attemptId>`, `catalina_mock_ev:<provider>:<acct>:<eventId>`, `catalina_mock_pay:<provider>:<acct>:<paymentId>`. | Reuse `catalina_post_obl` for any POS channel competing with cash or QR and mirror the separate delivery/payment lock pattern; do not use `SELECT ... FOR UPDATE` on immutable runtime tables. |

`FIN-01` fixture handoff: preserve `plans/research/acceptance-cases.md` `FIN-01` untouched as the Phase 02 integration fixture baseline.

## 6. Fresh-Reviewer Operator Recovery Walkthrough

Completed by read-only reviewer `Gemini Helium (High)` (no DB editing privileges, docs-only walkthrough from `docs/01e-operator-recovery.md`, `docs/01f-simulated-qr-lifecycle.md`, and `docs/01g-rehearsal-and-phase-02-interface.md`; `Gemini Carbon (High)` hit a `429` quota limit earlier):

1. **Recovering a lost cash acknowledgment without duplicates:** Keep the generated operation key visible until an `ACK-...` number appears. If a timeout or disconnect occurs while pending, never generate a new key or ask the member to pay twice. Retry with the exact same operation key (returns the original receipt with `idempotent: true` if already committed, or posts once if rolled back) or reload `/cash` and check the **Acknowledgments** table. Never reuse an operation key for a different obligation, drawer, amount, or currency (`409` + `conflicting_retry` review item). Printing `/receipts/[receiptId]` is read-only and always safe to retry.
2. **Handling a pending simulated QR attempt without marking it paid:** New attempts stay `pending` with `PHP 150.00` still due, zero posting/allocation/receipt, and a non-scannable pattern + text alternative. Redirects, unverified return calls (`POST .../return`), screenshots, or client-supplied statuses never mark it paid. Wait for verified HMAC-signed server evidence (`x-catalina-mock-signature`) matching the bound account, org, exact amount (`15000`), `PHP`, and internal ref before `expires_at`, then click **Refresh status** on `/pay/qr/[attemptId]`. Cancel abandoned pending attempts via `DELETE .../attempts/[attemptId]`. Route mismatched, late, or duplicate-after-settlement evidence to active treasurer triage at `/reviews` (never force-post or auto-refund).
3. **Why uncounted cash drawers stay open:** Recording cash in Phase 01 acknowledges receipt from the member only; it is not a physical drawer count or bank deposit. Drawers remain `status: open`, `count_status: uncounted`, and postings remain `reconciliation_status: pending_phase_02` until Phase 02 executes physical drawer counts, close/variance checks (`FIN-01`), refunds, payouts, and reconciliation records.

**Audit verdict:** Zero code blockers found. Verified `busyAction` (`src/app/pay/qr/[attemptId]/page.tsx`) and `busyId` (`src/app/reviews/page.tsx`) fixes are safe against double-click and stale org-switch state; zero em dashes across `01e`/`01f`/`01g` docs; package versions, commits, and `FIN-01` figures match repository truth. Minor doc/evidence notes raised by the reviewer were incorporated into sections 3 to 5 above and `docs/01f-simulated-qr-lifecycle.md`.
