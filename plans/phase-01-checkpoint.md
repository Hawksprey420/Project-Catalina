---
artifact: phase-checkpoint
phase: 1
status: in_progress
sequence: 4
plan: plans/phase-01-organization-and-payments-plan.md
head_commit: a0d44edd43246ba745bbf7ebb11992b83fb80be8
working_tree: clean
updated_at: 2027-01-01T01:48:00+08:00
---

# Phase 01 · Organization and payments

## Completed Tasks

- **01A committed** at `07c2caa` (baseline) and `a82c625` (checkpoint) on `phase-01-organization-payments` using PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. `db/migrations/0001_init.sql` and `db/seed.sql` remain unmodified.
- **01B committed** at `a0d44ed` (organization requests, memberships, terms, and term-bounded appointments):
  - `db/migrations/0002_organizations_memberships_terms.sql` (additive `organizations` cols, `people`, `organization_requests`, `organization_request_audit`, `memberships`, `terms`, `appointments`, `FORCE ROW LEVEL SECURITY` on all 6 new tables, non-recursive `SECURITY DEFINER` helpers with pinned `search_path`, terminal-immutability trigger `P0001`, overlapping-treasurer exclusion trigger `23P01`, self-approval ban `reviewer_person_id <> applicant_person_id`, historical inactive-member attribution).
  - `src/lib/{clock,organizations,session,seed-01b,http}.ts`, `scripts/seed-01b.ts`, additive pool helpers + idle `error` listeners in `src/lib/db.ts`.
  - 8 API routes under `src/app/api/{session,requests,organizations}/**` with `readSameOriginJson` CSRF/Origin + `Content-Type: application/json` enforcement and `DELETE /api/session/org` cookie cleanup.
  - Minimal `antislop` Mode 1 UI screens (`/`, `/signin`, `/requests`, `/organizations`, `src/components/AppShell.tsx`, `src/app/globals.css`), honestly labeled `draft without direction (ENERGY 1 / RHYTHM 1 / MOTION 1)`.
  - Tests: `tests/01b.test.ts` (5/5) + independent `tests/acceptance/01b.test.ts` (12/12, authored by `Gemini Helium (High)` subagent).

## Current Task

**01B committed at `a0d44ed`.** Ready to start `01C` (authorization matrix and isolation hardening). No `01C` work started.

## Repository State

Branch `phase-01-organization-payments` at `a0d44ed`, clean working tree (checkpoint commit records this state):
- Committed in `a0d44ed` (26 files): modified `package.json`, `src/lib/db.ts`, `src/app/layout.tsx`, `src/app/page.tsx`; added `db/migrations/0002_organizations_memberships_terms.sql`, `scripts/seed-01b.ts`, `src/lib/{clock,http,organizations,seed-01b,session}.ts`, `src/components/AppShell.tsx`, `src/app/globals.css`, `src/app/{signin,requests,organizations}/page.tsx`, `src/app/api/{session/context,session/org,requests,requests/[id]/decision,organizations/[orgId],organizations/[orgId]/memberships,organizations/[orgId]/terms,organizations/[orgId]/appointments}/route.ts`, `tests/01b.test.ts`, `tests/acceptance/01b.test.ts`.
- Untouched: `AGENTS.md`, `db/migrations/0001_init.sql`, `db/seed.sql`, `comparison/*`.

## Verification Evidence

- **RED check first:** `npx vitest run tests/01b.test.ts` failed before applying `0002` (`relation "public.people" does not exist`).
- **Independent review (`Gemini Carbon (High)`):** caught missing CSRF/Origin + `Content-Type` checks on custom `POST` routes, stale `catalina_active_org` cookie / dead single-option `Switch` button, platform-reviewer self-approval gap, malformed-JSON `500` error leak, missing `/organizations` loading/empty/error/stale-admin states, `decided_at` omission, `NODE_ENV` test-clock guard, and non-deterministic `tests/01b.test.ts` setup. All fixed and re-verified. Also fixed RLS `FOR UPDATE` interaction so self-approval returns `403 FORBIDDEN` cleanly while preserving the strict `USING` policy.
- **Combined Vitest suite (`npm test`):** **`32/32 PASS` (`11.48s`)** — `tests/01b.test.ts` (`5/5`), `tests/acceptance/01b.test.ts` (`12/12`, incl. concurrent `23P01` treasurer race, bidirectional `FOR UPDATE` contention, reversed B/A symmetry, 1ms Manila midnight cutoff `15:59:59.999Z`/`16:00:00.000Z`/`16:00:00.001Z`, vacancy variant), `tests/01a.test.ts` (`12/12`), `tests/scaffold.test.ts` (`3/3`).
- **Build & typecheck:** `npm run typecheck` `0 errors`; `npm run build` clean (`711ms` compile after final `sign-out` fix).
- **Live HTTP smoke (`127.0.0.1:3101`):** all 5 pages/health `200`; unauth `/api/session/context` `401`; cross-origin `403`; missing `Origin` `403`; wrong `Content-Type` `400`; malformed JSON `400`; forged org switch `403`; `M -> A` (`["member","treasurer"]`), `M -> B` (`["member"]`), `DELETE /api/session/org` `200`, `POST /api/auth/sign-out` with JSON `{}` `200` (fixed earlier `415`), subsequent `A_ADMIN` login cleanly resolved `activeOrg: "A"`, `requestedOrgDenied: false`.
- **`antislop` Mode 1 Delivery Gate:** PASS on `R-02` (zero em dashes), `R-03` (44px targets, wrapping, responsive inputs, scrollable tables), `R-23`/`R-38` (explicit synthetic labels), `R-24` (no dead nav links), `R-25` (all contrast pairs `>= 5.01:1` UI / `>= 8.31:1` text), `R-26` (fixed after Carbon review), `R-27` (fixed after Carbon review), `R-32` (`:focus-visible`, labels, live regions), `R-37` (`draft without direction`, `ENERGY 1 / RHYTHM 1 / MOTION 1`), and `antislop-code`.

## Versions and Digests

Unchanged from `01A` (`a82c625`): Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7`, Next.js `16.5.3`, React `19.3.1`, `pg` `8.23.1`, `better-auth` `1.7.32`, TypeScript `5.9.3`, Vitest `5.1.2`.

## Decisions

- Used non-recursive `SECURITY DEFINER` RLS helpers with pinned `SET search_path = public, pg_temp` under `FORCE ROW LEVEL SECURITY`.
- Applied `antislop` Mode 1 (`draft without direction`, `ENERGY 1 / RHYTHM 1 / MOTION 1`) without silently modifying `AGENTS.md` or creating `DESIGN.md`.
- Kept 100% inside Antigravity models/subagents (zero Codex/GPT, zero standalone Claude CLI).

## Known Failures or Blockers

- **No `01B` blockers.**
- Deferred to `01C` (per plan §5 `01C`): member self-service vs. officer roster scoping on `GET /api/organizations/[orgId]`, binding `app.person_id` inside `SECURITY DEFINER` helper bodies to eliminate raw-SQL boolean oracle, and extending denial matrices across `01D-01F`.
- Still open from `01A`: Node 22 LTS EOL (`30 April 2027`), design direction (`DESIGN.md` / shadcn registry pick).

## Next Action

Start `01C` (authorization matrix and isolation hardening) and confirm UI component registry / `DESIGN.md` choice if desired.

## Do Not Repeat

Preserve Phase 00, `01A` migration/seed/comparison history, and `AGENTS.md`. Do not commit `.env`, force-push, deploy, or start `01C` without approval.
