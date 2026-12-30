# 01A local compatibility decision · 31 December 2026

**Selected local baseline (Phase 01, local-only):** **Node.js `22.24.0` + npm `10.9.9` + Next.js `16.5.3` + React `19.3.1` + TypeScript `5.9.3` + PostgreSQL `18.7` (Docker, `127.0.0.1:15432`) + `pg` `8.23.1` (raw SQL + minimal transactional migration runner) + `better-auth` `1.7.32` (`emailAndPassword` only, isolated `auth` schema) + Vitest `5.1.2`.** No hosted database, external OAuth, live payment provider, or deployment.

> **Maintenance note:** Node.js 22 LTS reaches EOL on **30 April 2027**. Acceptable for local Phase 01A; track upgrading to Node 24 LTS after 01A.

## Selected stack and license evidence

| Component | Exact version | License | Role and verification |
|---|---|---|---|
| Node.js / npm | `22.24.0` / `10.9.9` | MIT (Node) / Artistic-2.0 (npm) | Installed runtime; clears Next.js `>=20.9` and Vitest `>=22.12` floors. |
| PostgreSQL | `18.7` (`postgres@sha256:6ffe8a1f...`) | PostgreSQL License | Docker `compose.yaml`, loopback `127.0.0.1:15432:5432`, volume at `/var/lib/postgresql`. Separate `catalina_migrator` and non-owner `catalina_runtime` (`NOSUPERUSER NOBYPASSRLS NOINHERIT`). `FORCE ROW LEVEL SECURITY` on all `public` tables. |
| Next.js / React | `16.5.3` / `19.3.1` | MIT | App Router + Turbopack; `serverExternalPackages: ['pg']`. Routes `/`, `/api/health`, `/api/auth/[...all]`. |
| `pg` | `8.23.1` | MIT | Explicit `pool.connect()` + `BEGIN` + `set_config('app.actor_id', $1, true)` / `set_config('app.org_id', $2, true)` + `COMMIT`/`ROLLBACK` + `release()`. |
| `better-auth` | `1.7.32` | MIT | `emailAndPassword` only, zero external OAuth, `pg.Pool` with `-c search_path=auth` isolating `auth.{user,session,account,verification}` from `public` RLS tables. Verified instant DB-backed revocation. |
| TypeScript / tsx / Vitest | `5.9.3` / `4.23.18` / `5.1.2` | Apache-2.0 / MIT / MIT | Pinned dev tooling (`package-lock.json`). Serial DB tests (`fileParallelism: false`). |

## PowerShell runbook (Windows 5.1)

Create a local gitignored `.env` from `.env.example` (set local `PGPASSWORD_ADMIN`, `PGPASSWORD_MIGRATOR`, `PGPASSWORD_RUNTIME`, and `BETTER_AUTH_SECRET`). Keep `PGHOST=127.0.0.1`, `PGPORT=15432`, and `PGDATABASE=catalina_01a_test`. Note: Windows excluded TCP range `54267-54566` prevented using `54332`; port `15432` avoids both Hyper-V exclusions and Binturong's `55322`.

```powershell
docker compose up -d --wait
npm ci --no-audit --no-fund
npm run db:bootstrap
npm run db:migrate
npm run db:seed
npm test
npm run typecheck
npm run build
npm run db:backup-restore
```

Start the production server on loopback with `npm run start` (`127.0.0.1:3101`) and check `GET http://127.0.0.1:3101/api/health`. For `db:backup-restore`, `pg_dump` and `psql` run inside `catalina-01a-pg` via `docker exec` into a brand-new temp file and separate `catalina_01a_restore_test` database. Existing dump files and same-database restores are refused.

## Measured timings (31 December 2026, clean independent copy)

- `npm ci --no-audit --no-fund`: `28356 ms` (102 packages)
- `npm run db:reset` (drop/bootstrap/migrate/seed): `228.93 ms` script (`1049 ms` wall)
- `npm test` (15/15 incl. dual-connection `23505` race, backup/restore, 4 tamper proofs): `2.07 s` (`3168 ms` wall)
- `npm run typecheck`: `4320 ms`
- `npm run build` (Next.js 16.5.3 Turbopack): `9547 ms` (compile `2.2s`, TS `3.8s`)
- `npm run db:backup-restore`: backup `169.2 ms`, restore `334.97 ms` (`18865` bytes)
- Cold start + `GET /api/health` (`200`): `1933 ms` (author run: cold `1224.19 ms`, PG restart `2900.93 ms`, warm restart `1215.01 ms`)

## Earlier SQLite comparison (retained as history)

The disposable SQLite comparison in [comparison/](../comparison/) (CPython `3.13.17`, SQLite `3.50.4`, empty `requirements.lock`) passed `2/2` cleanly on both author and independent reproducer runs, verifying application-level SQL filters, serialized uniqueness, restart, and SQLite backup/restore. It did not satisfy PostgreSQL non-owner role isolation or server contention and is superseded for implementation by the PostgreSQL `18.7` baseline above.
