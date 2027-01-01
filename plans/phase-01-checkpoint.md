---
artifact: phase-checkpoint
phase: 1
status: in_progress
sequence: 10
plan: plans/phase-01-organization-and-payments-plan.md
head_commit: b8ab6470a9b02fd08cea4c5ab7b5fb7681bef918
working_tree: clean
updated_at: 2027-01-02T00:12:00+08:00
---

# Phase 01 · Organization and payments

## Completed Tasks

- **01A committed & pushed** at `07c2caa` / `a82c625` on PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`.
- **01B committed & pushed** at `a0d44ed` / `220746a`.
- **01C committed & pushed** at `81273fe` / `832c867`.
- **01D committed & pushed** to `origin/main` (`220746a..abfcbb3`) at `dd42eaa` / `abfcbb3`.
- **01E committed locally** at `2771feb` / checkpoint `2290364` (cash collection, exact full-payment acknowledgment, rollback recovery, self-collection ban, and scoped receipts; `PAY-01`, not pushed).
- **01F committed locally** at `b8ab647` (simulated QR payment lifecycle, local deterministic mock provider, immutable evidence/events, monotonic attempt state transitions, and treasurer-scoped `review:triage`; `PAY-02`, not pushed):
  - `docs/01f-simulated-qr-lifecycle.md` (local-only mock disclaimer, zero live PayMongo or external calls, full state transition table) and updated `docs/01c-authorization-matrix.md`.
  - `src/lib/qr-provider.ts` (`MOCK_QR_PROVIDER = 'catalina_mock_qr'`, isolated HMAC-SHA256 signing keys per `providerAccountRef`, `canonicalizeMockEvent`, `signMockProviderEvent`, timing-safe `verifyMockProviderEventSignature`, non-scannable `buildSimulatedQrDisplay`).
  - `db/migrations/0006_simulated_qr_lifecycle.sql` (additive): extends `collection_review_items` (`late_success_after_expiry`, resolution columns/CHECK, relaxed currency CHECK for mismatched non-PHP evidence, `INSERT` must start `open`, active `treasurer` `UPDATE` policy + immutability trigger); creates 4 `FORCE ROW LEVEL SECURITY` tables (`mock_provider_accounts`, `payment_attempts`, `verified_provider_payments`, `provider_events`), anti-oracle `SECURITY DEFINER` helpers (`is_active_provider_context`, `has_active_provider_context_for_org`), monotonic/immutability triggers (incl. active provider account check and immutable `paid` receipt links), and additive provider RLS policies on `memberships`, `obligations`, `postings`, `allocations`, `receipts`, `posting_audit_events`, and `collection_review_items`.
  - `src/lib/db.ts` (`withProviderEventTx`), `src/lib/authorization.ts` (`review:triage` active), `src/lib/collections.ts` (`postVerifiedSimulatedQrInTx`, `resolveOrganizationReviewItem`), `src/lib/qr-payments.ts` (attempt advisory lock, cross-attempt payment reuse guard, non-PHP currency preservation, idempotent replay hydration, rollback recovery), `src/lib/seed-01f.ts`, `scripts/seed-01f.ts`, `package.json` (`db:seed:01f`).
  - 5 `force-dynamic` API routes with `Cache-Control: no-store, private, max-age=0` and `Vary: Cookie`: `POST /api/organizations/[orgId]/payments/qr/attempts`, `GET`/`DELETE /api/organizations/[orgId]/payments/qr/attempts/[attemptId]`, `POST .../return`, `POST /api/providers/mock-qr/events` (HMAC-only, no Origin/session cookie), and `GET`/`POST /api/organizations/[orgId]/reviews`.
  - UI: `src/app/pay/qr/[attemptId]/page.tsx`, `src/app/reviews/page.tsx`, updated `src/app/dues/page.tsx` (`"Pay (simulated QR)"`), `src/components/AppShell.tsx` (`01F` banner, `/reviews` link), `src/app/page.tsx`, and `src/app/globals.css` (`.qr-pattern`, `td .field` mobile `min-width`).
  - Tests: `tests/01f.test.ts` (`4/4` incl. Carbon regression tests) + independent `tests/acceptance/01f.test.ts` (`17/17`, authored by `Gemini Helium (High)` subagent).

## Current Task

**01F committed locally at `b8ab647`.** Ready to execute `01G` (combined rehearsal, Orca browser checks, backup/restore replay, fresh-reviewer operator walkthrough, Phase 02 interface, and Phase 01 handoff).

## Repository State

Branch `phase-01-organization-payments` at `b8ab647` (`origin/main` at `abfcbb3`; `01E` at `2771feb` / `2290364`, `01F` at `b8ab647`, not pushed):
- Committed in `b8ab647` (24 files): `package.json`, `docs/01c-authorization-matrix.md`, `docs/01f-simulated-qr-lifecycle.md`, `db/migrations/0006_simulated_qr_lifecycle.sql`, `src/lib/{authorization,collections,db,qr-provider,qr-payments,seed-01f}.ts`, `scripts/seed-01f.ts`, `src/app/api/organizations/[orgId]/payments/qr/attempts/{route,[attemptId]/route,[attemptId]/return/route}.ts`, `src/app/api/providers/mock-qr/events/route.ts`, `src/app/api/organizations/[orgId]/reviews/route.ts`, `src/app/pay/qr/[attemptId]/page.tsx`, `src/app/reviews/page.tsx`, `src/app/dues/page.tsx`, `src/components/AppShell.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `tests/01f.test.ts`, `tests/acceptance/01f.test.ts`.
- Untouched: `AGENTS.md`, `db/migrations/0001_init.sql`..`0005_cash_collection_and_receipts.sql`, `db/seed.sql`, `src/lib/seed-01b.ts`..`seed-01e.ts`, `comparison/*`.

## Verification Evidence

- **TDD RED check first:** `npx vitest run tests/01f.test.ts` failed before `0006` (`relation "public.mock_provider_accounts" does not exist`).
- **Independent review (`Gemini Carbon (High)`):** `1` blocker (attempt advisory lock + unchecked `UPDATE` `rowCount`), `4` important (cross-attempt `provider_payment_id` reuse check; non-PHP currency preserved instead of coerced to `'PHP'`; direct-SQL `INSERT` of pre-`resolved` review items blocked; exact duplicate `event_id` replay hydrates committed IDs), `4` polish (active account & immutable `paid` receipt-link checks in `enforce_payment_attempt_invariants()`; mutation stale-response `seq` guards; mobile `td .field` `min-width: 12rem`; doc table + comment trim). All 9 fixed with regression tests in `tests/01f.test.ts`. `antislop` Mode 1 and `antislop-code` passed.
- **Database reset & seed:** `npm run db:reset` (`510.58ms`) and `npm run db:seed:01f` (`2202.15ms`).
- **Combined Vitest suite (`npm test`):** **`102/102 PASS` (`12/12` files, `62.16s`, zero warnings)** — `tests/acceptance/01f.test.ts` (`17/17`), `tests/acceptance/01e.test.ts` (`12/12`), `tests/acceptance/01d.test.ts` (`13/13`), `tests/acceptance/01c.test.ts` (`10/10`), `tests/acceptance/01b.test.ts` (`12/12`), `tests/01f.test.ts` (`4/4`), `tests/01e.test.ts` (`3/3`), `tests/01d.test.ts` (`5/5`), `tests/01c.test.ts` (`6/6`), `tests/01b.test.ts` (`5/5`), `tests/01a.test.ts` (`12/12`, incl. `backupAndRestore`), `tests/scaffold.test.ts` (`3/3`).
- **Build & typecheck:** `npm run typecheck` `0 errors`; `npm run build` clean (Next.js `16.5.3` Turbopack, `1176ms` compile, 10 static pages + dynamic routes).
- **Live HTTP smoke (`scratch/smoke-01f.mjs`):** `LIVE_SMOKE_01F_START=PASS` and `LIVE_SMOKE_01F_DEV=PASS` (re-verified post-Carbon fixes; `dev` run with `CATALINA_ALLOW_TEST_CLOCK=1`, `AGENTS.md` restored after `next dev`). Covers all 8 static pages + `/pay/qr/[attemptId]`, unauth `401`, fee issue, dues `no-store`, non-scannable QR attempt, unverified return no-op, bad HMAC `403`, mismatch review, valid paid webhook, distinct `event_id` dedupe, stale failure ignored, receipt retrieval + foreign `403`, and `review:triage` cutoff `403`.
- **Database roles exercised:** `catalina_runtime` (non-owner, `NOSUPERUSER`, `NOBYPASSRLS`, `FORCE ROW LEVEL SECURITY` on all `public` tables) for all runtime, API, and test assertions; `catalina_migrator` for migrations/seed/inspection only; admin role for bootstrap/reset/backup only.

## Versions and Digests

Unchanged from `01A`-`01D`: Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7`, Next.js `16.5.3`, React `19.3.1`, `pg` `8.23.1`, `better-auth` `1.7.32`, TypeScript `5.9.3`, Vitest `5.1.2`.

## Decisions

- Used `pg_advisory_xact_lock` on `catalina_post_op` and `catalina_post_obl` instead of `FOR UPDATE` so `postings` and `obligations` remain strictly `SELECT, INSERT` (immutable) for `catalina_runtime`.
- Scoped `postings_select_scoped`, `can_member_view_drawer`, and `get_receipt_operator_display_name` so ordinary members retrieve their own acknowledgment cleanly (including drawer `uncounted` status and operator display name, never email) without loosening `public.people` or exposing unallocated/peer postings.
- Dropped `?orgId=` from receipt page URLs so `/receipts/[receiptId]` always follows `ctx.activeOrg?.orgId` and invalidates immediately on org switch.
- Kept `postings.method` supporting both `'cash'` and `'simulated_qr'` (while restricting runtime `collector` insert policy to `method = 'cash'`) so `01F` reuses the same posting service without altering `0005`.

- Used a local deterministic HMAC-SHA256 mock QR provider (`catalina_mock_qr`) with isolated per-account keys and non-login `SYSTEM_QR_MOCK` (`auth_user_id: NULL`) instead of live PayMongo credentials or external calls.
- Kept `collection_review_items` and `verified_provider_payments` currency unconstrained for non-posted mismatch rows (with `CHECK (disposition <> 'posted' OR currency = 'PHP')`) so mismatched foreign-currency evidence (e.g. `USD`) is preserved accurately rather than falsified to `PHP`.
- Serialized QR attempt mutations via `pg_advisory_xact_lock` on `catalina_qr_attempt` (and `catalina_post_obl` shared with cash collection) instead of `SELECT ... FOR UPDATE`.

## Known Failures or Blockers

- **No `01F` blockers.**
- Deferred surfaces explicitly NOT claimed as passing: `01G` (combined rehearsal, browser checks, restore replay, Phase 01 handoff) and Phases 02-04.
- Still open from `01A`: Node 22 LTS EOL (`30 April 2027`), design direction (`DESIGN.md` / shadcn registry pick).

## Next Action

Execute `01G` (combined rehearsal, Orca embedded browser checks, backup/restore replay, fresh-reviewer operator walkthrough, Phase 02 interface, and Phase 01 handoff).

## Do Not Repeat

Preserve Phase 00, `01A`-`01E` migrations/seeds/comparison history, and `AGENTS.md` (restore via `git checkout -- AGENTS.md` if `next dev` modifies it). Do not commit `.env`, force-push, deploy, or integrate live PayMongo/external provider calls.
