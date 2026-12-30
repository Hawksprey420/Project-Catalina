---
artifact: phase-checkpoint
phase: 1
status: in_progress
sequence: 3
plan: plans/phase-01-organization-and-payments-plan.md
head_commit: 07c2caa2d1506dd4dbac827cd3717125438cd4ed
working_tree: clean
updated_at: 2026-12-31T04:38:00+08:00
---

# Phase 01 · Organization and payments

## Completed Tasks

- Verified Phase 00 handoff (`da99237`) and `catalina-p01` workspace (`b9850f7`). Preserved activation edits and `comparison/` artifacts intact.
- Fixed NTFS ACL on `D:\DockerDesktop\docker_data.vhdx`, started Docker Engine `29.10.2`, pulled `postgres:18.7`, and launched loopback-only `catalina-01a-pg` on `127.0.0.1:15432` (volume `/var/lib/postgresql`).
- Implemented and verified **01A** runnable baseline: `compose.yaml`, `.env.example`, `package.json` + `package-lock.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `db/migrations/0001_init.sql`, `db/seed.sql`, `scripts/db-ops.ts`, `src/lib/{db-guard,db,auth}.ts`, `src/app/{layout,page}.tsx`, `src/app/api/{health,auth/[...all]}/route.ts`, `tests/{01a,scaffold}.test.ts`.
- Updated [01A decision record and runbook](../docs/01a-comparison.md).

## Current Task

**01A committed at `07c2caa`, verified, and independently reproduced.** Ready to start `01B` once Hawksprey confirms `antislop` Mode 1/2 and design direction. No `01B` work started.

## Repository State

Branch `phase-01-organization-payments` with `01A` committed at `07c2caa` (working tree clean after this checkpoint commit).
- Local `.env` remains gitignored with random loopback passwords/secret; zero secrets committed or tracked.

## Verification Evidence

- **RED check first:** `npm test` failed cleanly before `.env` existed (`Missing required environment variable: PGHOST`), proving fail-closed target checks; `tests/scaffold.test.ts` passed `3/3`.
- **Two real defects caught & fixed during implementation:** (1) `obj_description` -> `shobj_description` for PostgreSQL database comments in `scripts/db-ops.ts`; (2) `FORCE ROW LEVEL SECURITY` blocked `catalina_migrator` itself until explicit `FOR ALL TO catalina_migrator` policies were added in `db/migrations/0001_init.sql`.
- **Author GREEN run (`01A` suite):** `npm test` `15/15 PASS` (`2.15s`): pre-flight (`rolsuper=false`, `rolbypassrls=false`, `owned_tables=0`, `unprotected_tables=0`), PG-01..PG-04 (own-org read + zero foreign rows/counts), PG-05..PG-06 (`unknown` & foreign writes -> `42501`), PG-07 (unauthorized retry on existing key -> `42501`, no payload leak), PG-08 (two separate PG connections racing `(A, race)` -> 1 `committed`, 1 `23505`), PG-09 (multi-statement rollback), PG-10 (empty-string ID -> `23514`), PG-11 (post-`COMMIT` pooled client leaks zero rows), PG-13 (`pg_dump`/`psql` into separate `catalina_01a_restore_test`, pre-flight safe, snapshot diff exact, replay `23505`), PG-14 (remote host, non-allowlisted DB, query/fragment override, same-DB restore, 0-byte & non-empty existing file refusal), 4 negative-control tamper proofs on `catalina_01a_tamper_test` (owner pre-flight fail, disabled RLS leak caught, dropped PK duplicate caught, `set_config(..., false)` bleed caught), scaffold/secret/docs-hygiene checks.
- **Build, restart & Better Auth round-trip:** `npm run typecheck` `0 errors`; `npm run build` `9971.75 ms`; cold start `1224.19 ms`, `GET /` `200`, `GET /api/health` `200` (`nonOwnerVerified: true`), `POST /api/auth/sign-up/email` `200`, `GET /api/auth/get-session` returned user + 1 cookie; `docker restart catalina-01a-pg` `2900.93 ms` (`healthy`), warm start `1215.01 ms`, session persisted across full DB+app restart, **direct `DELETE FROM auth.session` revoked session immediately (`null`)**; durable rows `A|A1, A|race, B|B1`.
- **Independent fresh-operator reproduction (`Gemini Helium (High)` subagent, separate clean `%TEMP%\catalina-01a-repro-13342f12` copy, `npm ci`):** `npm ci` `28356 ms`, `db:reset` `228.93 ms` (`1049 ms` wall), `npm test` `15/15 PASS` (`2.07s`), `typecheck` `4320 ms`, `build` `9547 ms`, `db:backup-restore` `backupMs=169.2`, `restoreMs=334.97`, `bytes=18865`, cold start + `/api/health` `200` (`1933 ms`), temp dirs and port `3102` cleaned.

## Versions and Digests

- Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7` (`postgres@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc`), Next.js `16.5.3`, React `19.3.1`, `pg` `8.23.1`, `better-auth` `1.7.32`, TypeScript `5.9.3`, `tsx` `4.23.18`, Vitest `5.1.2`.
- Earlier SQLite `comparison/` files remain untouched at their seq 2 LF SHA-256 prefixes.

## Decisions

- Selected local-only PostgreSQL `18.7` + Next.js `16.5.3` + `pg` (raw SQL + transactional migrator) + `better-auth` (`emailAndPassword` only, isolated `auth` schema).
- Bound Docker Postgres to `127.0.0.1:15432` to avoid Windows excluded TCP range `54267-54566` and Binturong's `55322`.
- Used Antigravity models/subagents only (zero Codex/GPT, zero standalone Claude CLI). Left `AGENTS.md` and `DESIGN.md` untouched pending Hawksprey's `antislop` Mode 1/2 + direction choice before `01B` UI work.

## Known Failures or Blockers

- **No `01A` blockers.**
- Maintenance note: Node.js 22 LTS EOL is `30 April 2027` (upgrade to Node 24 LTS after `01A`).
- `db:backup-restore` leaves the generated `%TEMP%\catalina-01a-pg-*\backup.sql` file on disk by design (safe no-overwrite) and prints its path for operator cleanup.
- Before `01B` UI work: confirm `antislop` Mode 1 (DURING) vs Mode 2 (AFTER) and `DESIGN.md` / `docs/design.md` direction.

## Next Action

Start `01B` (organization requests, memberships, and terms) on `phase-01-organization-payments` once Hawksprey confirms `antislop` Mode 1/2 and `DESIGN.md` / `docs/design.md` direction.

## Do Not Repeat

Preserve Phase 00 baseline, `AGENTS.md` activation edits, and `comparison/` history. Keep `catalina-01a-pg` loopback-only and separate from Binturong/Alienista containers. Do not commit `.env`, start `01B`, or deploy without approval.
