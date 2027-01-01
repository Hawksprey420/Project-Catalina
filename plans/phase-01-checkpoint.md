---
artifact: phase-checkpoint
phase: 1
status: in_progress
sequence: 8
plan: plans/phase-01-organization-and-payments-plan.md
head_commit: 2771feb1ebcf92a5574da872942e00cf73969654
working_tree: clean
updated_at: 2027-01-01T23:50:00+08:00
---

# Phase 01 · Organization and payments

## Completed Tasks

- **01A committed & pushed** at `07c2caa` / `a82c625` on PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`.
- **01B committed & pushed** at `a0d44ed` / `220746a`.
- **01C committed & pushed** at `81273fe` / `832c867`.
- **01D committed & pushed** to `origin/main` (`220746a..abfcbb3`) at `dd42eaa` / `abfcbb3`.
- **01E committed locally** at `2771feb` (cash collection, exact full-payment acknowledgment, rollback recovery, self-collection ban, and scoped receipts; `PAY-01`, not pushed):
  - `docs/01e-operator-recovery.md` (lost-response retry, double-click/competing keys, conflicting retry review, print failure recovery, uncounted drawer rationale).
  - `db/migrations/0005_cash_collection_and_receipts.sql` (additive): 6 `FORCE ROW LEVEL SECURITY` tables (`cash_drawers`, `postings`, `allocations`, `receipts`, `posting_audit_events`, `collection_review_items`), composite `(id, org_id)` FKs, `UNIQUE (org_id, obligation_id)` on both `allocations` and `receipts`, `enforce_posting_invariants`, `enforce_allocation_invariants` (exact full payment, open assigned drawer, self-collection ban `P0001`), `enforce_receipt_invariants` (incl. `issued_by_person_id = operator_person_id`), immutability triggers (`P0001`), and anti-oracle `SECURITY DEFINER` helpers (`count_open_reviews_for_obligation`, `get_receipt_operator_display_name`, `can_member_view_drawer`).
  - `src/lib/collections.ts` (reusable transactional posting service using `pg_advisory_xact_lock`, auth before key lookup, atomic commit/rollback, idempotent retry incl. `operator_person_id`, conflicting retry committed to `collection_review_items` before `409`, `listCollectorCashConsole`, `getScopedReceipt`, `listOwnReceipts`, `listOrganizationReviewItems`), `src/lib/seed-01e.ts`, `scripts/seed-01e.ts`, `package.json` (`db:seed:01e`).
  - Updated `src/lib/fees.ts` (`getMemberOwnBalances` derives live `allocatedCentavos`, `pendingReviewCount`, `receiptId`, `receiptNumber`), `src/lib/authorization.ts` (`collection:post_cash`, `receipt:view_self`, `receipt:view_org`, `print:receipt` active), and `docs/01c-authorization-matrix.md`.
  - 3 `force-dynamic` API routes with `Cache-Control: no-store, private, max-age=0`, `Vary: Cookie`, and same-origin CSRF/JSON checks: `GET`/`POST /api/organizations/[orgId]/collections/cash`, `GET /api/organizations/[orgId]/receipts`, `GET /api/organizations/[orgId]/receipts/[receiptId]`.
  - UI: `src/app/cash/page.tsx` (pending banner, persistent `operationKey`, post-commit form reset, acknowledgment recovery links), `src/app/receipts/[receiptId]/page.tsx` (read-only print with error fallback, activeOrg-scoped with immediate org-switch invalidation, Retry button), updated `src/app/dues/page.tsx`, `src/components/AppShell.tsx` (`01E` banner, `/cash` link), `src/app/page.tsx`, and `src/app/globals.css` (mobile `overflow-wrap: anywhere`, clean `<dl>` styling).
  - Tests: `tests/01e.test.ts` (`3/3`) + independent `tests/acceptance/01e.test.ts` (`12/12`, authored by `Gemini Helium (High)` subagent).

## Current Task

**01E committed locally at `2771feb`.** Ready to start `01F` (simulated QR payment lifecycle, `PAY-02`, local deterministic mock provider only).

## Repository State

Branch `phase-01-organization-payments` at `2771feb` (`origin/main` at `abfcbb3`, `01E` not pushed):
- Committed in `2771feb` (20 files): `package.json`, `docs/01c-authorization-matrix.md`, `docs/01e-operator-recovery.md`, `db/migrations/0005_cash_collection_and_receipts.sql`, `src/lib/{authorization,collections,fees,seed-01e}.ts`, `scripts/seed-01e.ts`, `src/app/api/organizations/[orgId]/collections/cash/route.ts`, `src/app/api/organizations/[orgId]/receipts/{route,[receiptId]/route}.ts`, `src/app/cash/page.tsx`, `src/app/receipts/[receiptId]/page.tsx`, `src/app/dues/page.tsx`, `src/components/AppShell.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `tests/01e.test.ts`, `tests/acceptance/01e.test.ts`.
- Untouched: `AGENTS.md`, `db/migrations/0001_init.sql`..`0004_authorized_fees_and_balances.sql`, `db/seed.sql`, `src/lib/seed-01b.ts`..`seed-01d.ts`, `comparison/*`.

## Verification Evidence

- **TDD RED check first:** `npx vitest run tests/01e.test.ts` failed before `0005` (`relation "public.cash_drawers" does not exist`).
- **Initial runtime catch:** `SELECT ... FOR UPDATE` on immutable `postings`/`obligations` threw `42501`; replaced with `pg_advisory_xact_lock` on `catalina_post_op` and `catalina_post_obl` while keeping `postings`/`obligations` strictly `SELECT, INSERT`.
- **Acceptance test catch & independent review (`Gemini Carbon (High)`):** `2` blockers (`FOR UPDATE` doc/code; non-collector/non-treasurer receipt retrieval blocked by RLS on joined `postings`, `people`, and `cash_drawers`), `3` important (`operator_person_id` idempotency check + `reviewObligationId` fallback; `enforce_posting_invariants` + `method = 'cash'` policy + `issued_by_person_id` receipt check; `/receipts/[receiptId]` `?orgId=` override across org switch), `3` polish (mobile `overflow-wrap`/`<dl>`, Retry button on receipt page + `/cash` post-commit reset, `UNIQUE (org_id, obligation_id)` on `receipts` + active-org guard in `count_open_reviews_for_obligation` + direct SQL `simulated_qr` denial test). All fixed and re-verified. `antislop` Mode 1 and `antislop-code` passed.
- **Database reset & seed:** `npm run db:reset` (`316.42ms`) and `npm run db:seed:01e` (`2369.82ms`).
- **Combined Vitest suite (`npm test`):** **`81/81 PASS` (`10/10` files, `55.29s`, zero warnings)** — `tests/acceptance/01e.test.ts` (`12/12`), `tests/acceptance/01d.test.ts` (`13/13`), `tests/acceptance/01c.test.ts` (`10/10`), `tests/acceptance/01b.test.ts` (`12/12`), `tests/01e.test.ts` (`3/3`), `tests/01d.test.ts` (`5/5`), `tests/01c.test.ts` (`6/6`), `tests/01b.test.ts` (`5/5`), `tests/01a.test.ts` (`12/12`, incl. `backupAndRestore`), `tests/scaffold.test.ts` (`3/3`).
- **Build & typecheck:** `npm run typecheck` `0 errors`; `npm run build` clean (Next.js `16.5.3` Turbopack, `1122ms` compile).
- **Live HTTP smoke (`scratch/smoke-01e.mjs`):**
  - `LIVE_SMOKE_01E_START=PASS`: all 7 static pages `200` with zero secret leaks; `401` unauth, `403` cross-origin, `400` non-JSON; `no-store, private, max-age=0` + `Vary: Cookie`; self-collection `403`; `_injectFailureBeforeAllocation: true` ignored over HTTP; exact cash post + idempotent `200` retry + conflicting `409` retry; `M` sees `₱0` due, `1` pending review, retrieves receipt; foreign/unauthorized roles uniform `403`; `next start` ignores `x-catalina-test-now`.
  - `LIVE_SMOKE_01E_DEV=PASS` (on fresh reset/seed DB): stale tab for `C` at `2027-06-30T16:00:00.000Z` returns `403` on cash console while `M` retains own dues (`₱0`) and receipt retrieval (`200`). Restored `AGENTS.md` after `next dev` auto-appended the Next.js rules block (Next.js note: `agentRules: false` and `experimental.agentUpgrade: false` in `next.config.ts` can suppress this if desired).
- **Database roles exercised:** `catalina_runtime` (non-owner, `NOSUPERUSER`, `NOBYPASSRLS`, `FORCE ROW LEVEL SECURITY` on all `public` tables) for all runtime, API, and test assertions; `catalina_migrator` for migrations/seed/inspection only; admin role for bootstrap/reset/backup only.

## Versions and Digests

Unchanged from `01A`-`01D`: Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7`, Next.js `16.5.3`, React `19.3.1`, `pg` `8.23.1`, `better-auth` `1.7.32`, TypeScript `5.9.3`, Vitest `5.1.2`.

## Decisions

- Used `pg_advisory_xact_lock` on `catalina_post_op` and `catalina_post_obl` instead of `FOR UPDATE` so `postings` and `obligations` remain strictly `SELECT, INSERT` (immutable) for `catalina_runtime`.
- Scoped `postings_select_scoped`, `can_member_view_drawer`, and `get_receipt_operator_display_name` so ordinary members retrieve their own acknowledgment cleanly (including drawer `uncounted` status and operator display name, never email) without loosening `public.people` or exposing unallocated/peer postings.
- Dropped `?orgId=` from receipt page URLs so `/receipts/[receiptId]` always follows `ctx.activeOrg?.orgId` and invalidates immediately on org switch.
- Kept `postings.method` supporting both `'cash'` and `'simulated_qr'` (while restricting runtime `collector` insert policy to `method = 'cash'`) so `01F` reuses the same posting service without altering `0005`.

## Known Failures or Blockers

- **No `01E` blockers.**
- Deferred surfaces explicitly NOT claimed as passing: `01F` (simulated QR checkout, mock provider verification, `review:triage`, `PAY-02`), `01G` (combined rehearsal, browser checks, restore replay, Phase 01 handoff), and Phases 02-04.
- Still open from `01A`: Node 22 LTS EOL (`30 April 2027`), design direction (`DESIGN.md` / shadcn registry pick).

## Next Action

Implement `01F` (simulated QR payment lifecycle, `PAY-02`) using a 100% local deterministic mock QR provider.

## Do Not Repeat

Preserve Phase 00, `01A`-`01E` migrations/seeds/comparison history, and `AGENTS.md` (restore via `git checkout -- AGENTS.md` if `next dev` modifies it). Do not commit `.env`, force-push, deploy, or integrate live PayMongo/external provider calls.
