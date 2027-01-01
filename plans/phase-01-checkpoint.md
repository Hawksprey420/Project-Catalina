---
artifact: phase-checkpoint
phase: 1
status: in_progress
sequence: 6
plan: plans/phase-01-organization-and-payments-plan.md
head_commit: dd42eaa66825ff896140627f0717ead9698afbad
working_tree: clean
updated_at: 2027-01-01T22:57:00+08:00
---

# Phase 01 · Organization and payments

## Completed Tasks

- **01A committed** at `07c2caa` (baseline) and `a82c625` (checkpoint) on `phase-01-organization-payments` using PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. `db/migrations/0001_init.sql` and `db/seed.sql` remain unmodified.
- **01B committed** at `a0d44ed` (implementation) and `220746a` (checkpoint) and pushed to `origin/main` (`3f8c7a4..220746a`). `db/migrations/0002_organizations_memberships_terms.sql` and `src/lib/seed-01b.ts` remain unmodified.
- **01C committed locally** at `81273fe` (implementation) and `832c867` (checkpoint) on `phase-01-organization-payments` (not pushed). `db/migrations/0003_authorization_isolation.sql` and `src/lib/seed-01c.ts` remain unmodified.
- **01D committed locally** at `dd42eaa` (SRC-01a authority facts, versioned authorized fees, immutable obligations, partial-batch retry recovery, and member self-service balances):
  - `docs/01d-expected-balance-worksheet.md` (independent PHP centavo worksheet for Org A `15,000` / `105,000` total, approved `17,500` `v2` / `32,500` combined for `M`, reversed Org B `15,000` / `90,000` total, and `01E`/`01F` derivation seam).
  - `db/migrations/0004_authorized_fees_and_balances.sql` (additive): `has_active_financial_officer_access`, 6 `FORCE ROW LEVEL SECURITY` tables (`organization_authority_facts`, `charge_families`, `charge_versions`, `obligations`, `fee_issuance_batches`, `fee_issuance_batch_items`), chronological SRC-01a authority/increase trigger (blocks both out-of-order lower-term backfill and decrease-then-increase), immutability triggers (`P0001`), rate-pinning + active-membership trigger (`P0001`), and read-only `organization_authority_facts` for `catalina_runtime`.
  - `src/lib/money.ts` (strict string-only major-unit `amount` / safe-integer `amountCentavos` PHP parser using `BigInt`, rejects blank/zero/negative/excess-precision/symbols/scientific notation/wrong currency, `formatPhpCentavos`, `deriveObligationBalance`).
  - `src/lib/fees.ts` (shared preview/commit eligibility evaluator, serialized `listOrganizationFeeSetup` queries, advisory-locked `next_version` in `createChargeVersion`, per-row `SAVEPOINT` + `ON CONFLICT DO NOTHING` in `commitFeeIssuance` with `partial` retry recovery and `target_fingerprint` conflict checks, `getMemberOwnBalances`).
  - `src/lib/seed-01d.ts`, `scripts/seed-01d.ts`, `package.json` (`db:seed:01d`), updated `src/lib/authorization.ts` (`IMPLEMENTED_ORG_ACTIONS` adds `fee:issue` and `dues:view_self`), and updated `docs/01c-authorization-matrix.md`.
  - 5 `force-dynamic` API routes with `jsonPrivate` (`Cache-Control: no-store, private, max-age=0`, `Vary: Cookie`) and `readSameOriginJson` on POST: `GET /api/organizations/[orgId]/fees`, `POST .../fees/versions`, `POST .../fees/preview`, `POST .../fees/issue`, `GET .../dues/me`.
  - UI: `src/app/dues/page.tsx`, `src/app/fees/page.tsx` (`loadSeqRef`, `orgEpochRef`, `contextLoaded` Retry separation, per-button `activeAction` state, persistent `operationKey` across network error / partial batch), updated `src/components/AppShell.tsx` (`01D` banner, `/dues` and `/fees` links), `src/app/page.tsx`, and `src/app/globals.css` (`minmax(0, 1fr)` / `min-width: 0`).
  - Tests: `tests/01d.test.ts` (`5/5`) + independent `tests/acceptance/01d.test.ts` (`13/13`, authored by `Gemini Helium (High)` subagent).

## Current Task

**01D committed locally at `dd42eaa`.** Ready to start `01E` (cash collection and acknowledgment, `PAY-01`) or push to remote when authorized. No `01E` work started.

## Repository State

Branch `phase-01-organization-payments` at `dd42eaa` (`origin/main` remains at `220746a`), clean working tree (checkpoint commit records this state):
- Committed in `dd42eaa` (21 files): modified `package.json`, `docs/01c-authorization-matrix.md`, `src/lib/authorization.ts`, `src/components/AppShell.tsx`, `src/app/page.tsx`, `src/app/globals.css`; added `docs/01d-expected-balance-worksheet.md`, `db/migrations/0004_authorized_fees_and_balances.sql`, `src/lib/{money,fees,seed-01d}.ts`, `scripts/seed-01d.ts`, `src/app/api/organizations/[orgId]/fees/{route,versions/route,preview/route,issue/route}.ts`, `src/app/api/organizations/[orgId]/dues/me/route.ts`, `src/app/{dues,fees}/page.tsx`, `tests/01d.test.ts`, `tests/acceptance/01d.test.ts`.
- Untouched: `AGENTS.md`, `db/migrations/0001_init.sql`, `db/migrations/0002_organizations_memberships_terms.sql`, `db/migrations/0003_authorization_isolation.sql`, `db/seed.sql`, `src/lib/seed-01b.ts`, `src/lib/seed-01c.ts`, `comparison/*`.

## Verification Evidence

- **TDD RED check first:** `npx vitest run tests/01d.test.ts` failed before `0004` (`relation "public.organization_authority_facts" does not exist`).
- **Independent review (`Gemini Carbon (High)`):** `2` blockers (`R-02` literal em dash in worksheet; SRC-01a fee-increase trigger bypass via out-of-order term backfill or decrease-then-increase), `4` important (numeric `amount` float bypass in `money.ts`; `version_number` race before advisory lock in `createChargeVersion`; unreachable Retry / false denial on `/fees` when `/api/session/context` fails; expanded paired denials + authority-fact tamper + HTTP boundary tests), `3` polish (`.form-grid`/`.field` mobile min-width, stale `authorization.ts` comment, per-button `activeAction` + generic DB error fallback). Also serialized `listOrganizationFeeSetup` queries to remove `pg` `Promise.all` deprecation warning. All fixed and re-verified.
- **Database reset & seed:** `npm run db:reset` (`319.7ms` before suite; `1444.43ms` before smoke) and `npm run db:seed:01d` (`2159.66ms` / `2381.75ms`).
- **Combined Vitest suite (`npm test`):** **`66/66 PASS` (`8/8` files, `37.17s`, zero `pg` deprecation warnings)** — `tests/acceptance/01d.test.ts` (`13/13`), `tests/acceptance/01c.test.ts` (`10/10`), `tests/acceptance/01b.test.ts` (`12/12`), `tests/01d.test.ts` (`5/5`), `tests/01c.test.ts` (`6/6`), `tests/01b.test.ts` (`5/5`), `tests/01a.test.ts` (`12/12`, incl. `backupAndRestore`), `tests/scaffold.test.ts` (`3/3`).
- **Build & typecheck:** `npm run typecheck` `0 errors`; `npm run build` clean (Next.js `16.5.3` Turbopack, `842ms` compile).
- **Live HTTP smoke (`scratch/smoke-01d.mjs`):**
  - `LIVE_SMOKE_01D_START=PASS`: all 6 pages (`/`, `/signin`, `/requests`, `/organizations`, `/dues`, `/fees`) `200` with zero secret leaks; `401` unauth, `403` cross-origin / missing `Origin`, `400` non-JSON `Content-Type`; `no-store, private, max-age=0` + `Vary: Cookie` verified; unapproved increase & blank/zero/negative/excess-precision/USD `400`; preview/issue/retry idempotent; `M` sees `15,000` in A and `0` in B; denied roles `403`; `next start` ignores client `x-catalina-test-now`.
  - `LIVE_SMOKE_01D_DEV=PASS`: live stale-tab cutoff (`2027-06-30T16:00:00.000Z`) returns `403` on fee preview for `F` while retaining `dues:view_self` (`200`, `15,000`). Restored `AGENTS.md` after `next dev` auto-appended the Next.js rules block.
- **Database roles exercised:** `catalina_runtime` (non-owner, `NOSUPERUSER`, `NOBYPASSRLS`, `FORCE ROW LEVEL SECURITY` on all `public` tables) for all runtime, API, and test assertions; `catalina_migrator` for migrations/seed/inspection only; admin role for bootstrap/reset/backup only.

## Versions and Digests

Unchanged from `01A`-`01C`: Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7`, Next.js `16.5.3`, React `19.3.1`, `pg` `8.23.1`, `better-auth` `1.7.32`, TypeScript `5.9.3`, Vitest `5.1.2`.

## Decisions

- Enforced `SRC-01a` increase governance chronologically in `0004` (`enforce_charge_version_authority()` checks both preceding term rate and blocks lower-rate earlier-term backfill beneath an unapproved higher future version).
- Required string-only major-unit `amount` in `src/lib/money.ts` (numeric callers must supply safe-integer `amountCentavos`) to eliminate IEEE-754 float/scientific-notation/trailing-zero rounding.
- Kept `organization_authority_facts` read-only (`SELECT`) for `catalina_runtime` so `fee_officer` cannot self-attest governance approvals.
- Used `SAVEPOINT`/`ROLLBACK TO SAVEPOINT` per target row and `ON CONFLICT DO NOTHING` in `commitFeeIssuance` so partial failures never roll back unrelated issued rows and never report a failed row as issued.

## Known Failures or Blockers

- **No `01D` blockers.**
- Deferred surfaces explicitly NOT claimed as passing: `collection:post_cash` incl. self-collection ban / `receipt:view_self` / `receipt:view_org` / `print:receipt` (`01E`), simulated QR / `review:triage` (`01F`), combined rehearsal (`01G`), and Phases 02-04.
- Still open from `01A`: Node 22 LTS EOL (`30 April 2027`), design direction (`DESIGN.md` / shadcn registry pick).

## Next Action

Start `01E` (cash collection and acknowledgment, `PAY-01`) in this session or Codex, and push to remote when Hawksprey authorizes.

## Do Not Repeat

Preserve Phase 00, `01A`-`01C` migrations/seeds/comparison history, and `AGENTS.md` (restore via `git checkout -- AGENTS.md` if `next dev` modifies it). Do not commit `.env`, force-push, deploy, or start `01E` without approval.
