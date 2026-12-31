---
artifact: phase-checkpoint
phase: 1
status: in_progress
sequence: 5
plan: plans/phase-01-organization-and-payments-plan.md
head_commit: 81273fe314cac05a4a95e9d23eef3b1be81c00f0
working_tree: clean
updated_at: 2027-01-01T02:47:00+08:00
---

# Phase 01 · Organization and payments

## Completed Tasks

- **01A committed** at `07c2caa` (baseline) and `a82c625` (checkpoint) on `phase-01-organization-payments` using PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. `db/migrations/0001_init.sql` and `db/seed.sql` remain unmodified.
- **01B committed** at `a0d44ed` (implementation) and `220746a` (checkpoint) and pushed to `origin/main` (`3f8c7a4..220746a`). `db/migrations/0002_organizations_memberships_terms.sql` and `src/lib/seed-01b.ts` remain unmodified.
- **01C committed** at `81273fe` (authorization matrix, anti-oracle RLS hardening, scoped roster search/export, private caching headers, and UI state invalidation):
  - `docs/01c-authorization-matrix.md` documenting WF-ORG / WF-COLLECT actions across roles, explicit self-dues rules, database roles exercised, and deferred `01D-01F` surfaces.
  - `db/migrations/0003_authorization_isolation.sql` (additive): binds all 8 `SECURITY DEFINER` helpers to transaction-local session GUCs (`app.person_id`, `app.org_id`, `catalina_now()`), ignores caller-supplied `p_now`, wraps all 7 boolean helpers in `COALESCE(..., false)`, enforces `organizations.status = 'active'`, adds `has_active_org_role`, `has_active_officer_roster_access`, and `get_active_org_treasurer_person_id`, and tightens `people_select_scoped`, `memberships_select_scoped`, and `appointments_select_scoped` to officer roster roles (`org_admin`, `treasurer`, `collector`, `fee_officer`).
  - `src/lib/authorization.ts` (shared policy helpers, `IMPLEMENTED_01C_ORG_ACTIONS`, `resolveOrgAuthInTx`, `requireOrgActionInTx`, `requirePlatformReviewerInTx`), `src/lib/seed-01c.ts`, `scripts/seed-01c.ts`, `package.json` (`db:seed:01c`).
  - Hardened `src/lib/http.ts` (`PRIVATE_NO_STORE_HEADERS`, `jsonPrivate`, `escapeCsvCell` with `=+-@\t\r\n` formula neutralization), `src/lib/organizations.ts` (`viewScope`, `allowedActions`, `totals`, `searchOrganizationMembers` with `LIKE` escaping, `exportOrganizationTreasurySummary`), and `src/lib/session.ts` (`o.status = 'active'`).
  - Hardened all 8 existing API routes with `Cache-Control: no-store, private, max-age=0` + `Vary: Cookie` (`POST /api/session/org` checks `401` before `400`), and added `GET /api/organizations/[orgId]/members/search` and `GET /api/organizations/[orgId]/export`.
  - Updated `src/components/AppShell.tsx` (`refreshSeqRef`, `switchIsError` `role="alert"`, `01C` draft banner), `src/app/organizations/page.tsx` (`orgEpochRef`, `loadSeqRef` re-check after `wsRes.json()`, `clearPrivilegedState`, `allowedActions` gating, roster search and treasury CSV export UI, error retry panel before empty-membership fallback, sanitized download filename, appointment form reset), and `src/app/globals.css` (`min-width: 0` flex shrink polish).
  - Tests: `tests/01c.test.ts` (6/6) + independent `tests/acceptance/01c.test.ts` (10/10, authored by `Gemini Helium (High)` subagent).

## Current Task

**01C committed at `81273fe`.** Ready to start `01D` (authorized fees and member balances). No `01D` work started.

## Repository State

Branch `phase-01-organization-payments` at `81273fe`, clean working tree (checkpoint commit records this state):
- Committed in `81273fe` (24 files): modified `package.json`, `src/lib/{http,organizations,session}.ts`, `src/app/api/session/{context,org}/route.ts`, `src/app/api/requests/route.ts`, `src/app/api/requests/[id]/decision/route.ts`, `src/app/api/organizations/[orgId]/route.ts`, `src/app/api/organizations/[orgId]/{memberships,terms,appointments}/route.ts`, `src/components/AppShell.tsx`, `src/app/organizations/page.tsx`, `src/app/globals.css`; added `docs/01c-authorization-matrix.md`, `db/migrations/0003_authorization_isolation.sql`, `src/lib/authorization.ts`, `src/lib/seed-01c.ts`, `scripts/seed-01c.ts`, `src/app/api/organizations/[orgId]/members/search/route.ts`, `src/app/api/organizations/[orgId]/export/route.ts`, `tests/01c.test.ts`, `tests/acceptance/01c.test.ts`.
- Untouched: `AGENTS.md`, `db/migrations/0001_init.sql`, `db/migrations/0002_organizations_memberships_terms.sql`, `db/seed.sql`, `src/lib/seed-01b.ts`, `comparison/*`.

## Verification Evidence

- **TDD RED check first:** `npx vitest run tests/01c.test.ts` failed against `0002` (`2/3` failed: `is_active_org_member('D', 'B')` returned `true` as oracle; `M` in `B` saw all 7 peer rows).
- **Acceptance test catch:** `tests/acceptance/01c.test.ts` caught SQL three-valued logic returning `NULL` instead of `false` on `is_active_org_member`, `is_platform_reviewer`, and `is_visible_request_person` when `app.person_id` was unset; fixed with `COALESCE(..., false)` across all 7 boolean helpers in `0003`.
- **Independent review (`Gemini Carbon (High)`):** `0` blockers, `3` important (out-of-order fetch races across org switch, `organizations.status = 'active'` check, workspace error fallthrough / `role="alert"` on switch denial), `3` polish (deferred actions withheld from `allowedActions`, `401`-before-`400` on `POST /api/session/org`, narrow flex shrink / CSV filename / appointment reset / leading-LF CSV guard). All 6 fixed and re-verified. `antislop` Mode 1 delivery gate and `antislop-code` passed.
- **Database reset & seed:** `npm run db:reset` (`285.14ms`), `npm run db:seed:01c` (`2427.98ms`).
- **Combined Vitest suite (`npm test`):** **`48/48 PASS` (`6/6` files, `22.38s`)** — `tests/acceptance/01c.test.ts` (`10/10`), `tests/acceptance/01b.test.ts` (`12/12`), `tests/01c.test.ts` (`6/6`), `tests/01b.test.ts` (`5/5`), `tests/01a.test.ts` (`12/12`, incl. `backupAndRestore`), `tests/scaffold.test.ts` (`3/3`).
- **Build & typecheck:** `npm run typecheck` `0 errors`; `npm run build` clean (Next.js `16.5.3` Turbopack, `918ms` compile).
- **Live HTTP smoke (`scratch/smoke-01c.mjs`):**
  - `LIVE_SMOKE_01C_START=PASS`: `/`, `/signin`, `/requests`, `/organizations` `200` with zero secret/credential leaks; unauth `401` before `400`; `Cache-Control: no-store, private, max-age=0` + `Vary: Cookie` verified; `M` `A->B->A` scoped properly; `ACT_REV` `member_self` only; `INACTIVE_A` `403`; `PLATFORM` uniform `403` on `A` vs `ORG_NONEXISTENT`; `next start` ignores client `x-catalina-test-now`.
  - `LIVE_SMOKE_01C_DEV=PASS`: live stale-tab cutoff (`2027-06-30T16:00:00.000Z`) returns `403` on export/search and downgrades workspace to `member_self` with 1 membership row only.
- **Database roles exercised:** `catalina_runtime` (non-owner, `NOSUPERUSER`, `NOBYPASSRLS`, `FORCE ROW LEVEL SECURITY` on all `public` tables) for all runtime, API, and test assertions; `catalina_migrator` for migrations/seed/inspection only; admin role for bootstrap/reset/backup only.

## Versions and Digests

Unchanged from `01A`/`01B`: Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7`, Next.js `16.5.3`, React `19.3.1`, `pg` `8.23.1`, `better-auth` `1.7.32`, TypeScript `5.9.3`, Vitest `5.1.2`.

## Decisions

- Bound every `SECURITY DEFINER` helper to session GUCs (`app.person_id`, `app.org_id`, `catalina_now()`) with `COALESCE(..., false)` strict boolean returns and `organizations.status = 'active'`.
- Preserved `01B` `activeTreasurerPersonId` self-view contract via `public.get_active_org_treasurer_person_id(orgId)` while hiding peer rows, emails, and roster totals from non-roster roles.
- Withheld unimplemented `01D-01F` placeholder actions from live `allowedActions` API payloads (`IMPLEMENTED_01C_ORG_ACTIONS`) so deferred surfaces are never advertised as active.
- Kept 100% inside Antigravity models/subagents (zero Codex/GPT, zero standalone Claude CLI).

## Known Failures or Blockers

- **No `01C` blockers.**
- Deferred surfaces explicitly NOT claimed as passing (documented in `docs/01c-authorization-matrix.md` §5): `fee:issue` / `dues:view_self` (`01D`), `collection:post_cash` incl. self-collection ban / `receipt:view_self` / `receipt:view_org` / `print:receipt` (`01E`), simulated QR / `review:triage` (`01F`), and Phases 02-04 surfaces.
- Still open from `01A`: Node 22 LTS EOL (`30 April 2027`), design direction (`DESIGN.md` / shadcn registry pick).

## Next Action

Start `01D` (authorized fees and member balances).

## Do Not Repeat

Preserve Phase 00, `01A`/`01B` migrations/seeds/comparison history, and `AGENTS.md`. Do not commit `.env`, force-push, deploy, or start `01D` without approval.
