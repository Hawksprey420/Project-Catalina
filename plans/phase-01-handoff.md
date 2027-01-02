---
artifact: phase-handoff
phase: 1
status: complete
plan: plans/phase-01-organization-and-payments-plan.md
final_commit: 15c7a44d4b1a6d4a781dcce36ee8c2b81b4f8276
next_phase: 2
completed_at: 2027-01-02T18:55:00+08:00
---

# Phase 01: Organization and Payments Handoff

**Scope closed:** local synthetic Phase 01 implementation (`01A` through `01G`) on branch `phase-01-organization-payments`. `final_commit` points at the committed `01G` implementation revision (`15c7a44`). This handoff and plan closure commit finalize Phase 01 with a clean working tree.

## Exit-Gate Summary (`01A` to `01G`)

| Gate | Commit(s) | Outcome and Evidence |
|---|---|---|
| 01A | `07c2caa` / `a82c625` | Runnable baseline on PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. Non-owner `catalina_runtime`, `FORCE ROW LEVEL SECURITY`, backup/restore verified. [Decision record](../docs/01a-comparison.md). |
| 01B | `a0d44ed` / `220746a` | Organization requests, memberships, terms, exclusive appointments, org switcher, approval contention (`STALE_DECISION` `409`). `32/32` tests incl. independent `acceptance/01b`. |
| 01C | `81273fe` / `832c867` | Action-by-role matrix, anti-oracle `SECURITY DEFINER` helpers, scoped search/export, exact Manila midnight cutoff `[starts_at, ends_at)`, `ORG-01` both directions. `48/48` tests incl. `acceptance/01c`. [Matrix](../docs/01c-authorization-matrix.md). |
| 01D | `dd42eaa` / `abfcbb3` | SRC-01a authority facts, versioned charge families (`₱150` pinned vs future `₱175`), idempotent issuance batches, exact PHP centavos member balances. `66/66` tests incl. `acceptance/01d`. [Worksheet](../docs/01d-expected-balance-worksheet.md). |
| 01E | `2771feb` / `2290364` | Cash collection (`PAY-01`), uncounted drawers, exact full-payment allocation, immutable synthetic acknowledgment receipts, rollback recovery, self-collection ban (`P0001`), scoped receipts. `81/81` tests incl. `acceptance/01e`. [Operator recovery](../docs/01e-operator-recovery.md). |
| 01F | `b8ab647` / `094fc17` | Simulated QR payment lifecycle (`PAY-02`) with 100% local deterministic mock provider (`catalina_mock_qr`, isolated HMAC keys, non-login `SYSTEM_QR_MOCK`), monotonic attempt guards, non-PHP currency preservation, treasurer-scoped `review:triage`, 9/9 Carbon review fixes. `102/102` tests incl. `acceptance/01f`. [QR lifecycle](../docs/01f-simulated-qr-lifecycle.md). |
| 01G | `15c7a44` | All 10 §6 mandatory rehearsal cases + backup/restore replay (`tests/01g-rehearsal.test.ts`), Orca embedded browser desktop/mobile/focus/console checks (caught & fixed `busyAction`/`busyId` bug), Phase 02 transfer doc, and read-only fresh-operator walkthrough (`Gemini Helium (High)`). **`103/103` Vitest (`13/13` files)**. [Rehearsal & Phase 02 interface](../docs/01g-rehearsal-and-phase-02-interface.md). |

## Verification Evidence (Combined Revision)

- `npm run typecheck`: `0` errors.
- `npm test`: **`103/103 PASS` across `13/13` files** (`74.03s`, zero warnings).
- `npm run build`: clean (Next.js `16.5.3` Turbopack, `889ms` compile, 10 static pages + dynamic API routes).
- Live Orca embedded browser (`Chrome/156.0.8078.159 Electron/45.8.2`, port `3101` owned by `catalina-p01`): desktop `1254x892` full workflow (`A -> B -> A`, `/dues` -> `/pay/qr/[attemptId]`, unverified return no-op, mismatch + paid webhooks, **Refresh status**, `/receipts/[receiptId]`, `/reviews` blank-note `role="alert"` + resolve, `/cash` `403` `role="alert"`), visible `3px` `#1d4ed8` focus ring, non-color text status labels, `0` console errors, and `0` horizontal overflow at `390x844` across `/dues`, `/pay/qr/[attemptId]`, `/reviews`, and `/receipts/[receiptId]`.
- Backup/restore replay (`tests/01g-rehearsal.test.ts`): `pg_dump` (`252.56ms`, `238007` bytes), `psql` restore into `catalina_01a_restore_test` (`1207.04ms`), identical pre-backup/post-restore/post-replay snapshots (`obligations: 13`, `postings: 3`, `allocations: 3`, `receipts: 3`, `reviews: 2`), cash and QR replays returned `idempotent: true` with zero duplicate writes.
- Fresh-operator recovery walkthrough (read-only `Gemini Helium (High)`, no DB edit rights): confirmed lost cash acknowledgment recovery, pending QR handling, and open/uncounted drawer rationale from written docs alone; zero code blockers.
- Immutable files untouched: `AGENTS.md`, `db/migrations/0001_init.sql`..`0006_simulated_qr_lifecycle.sql`, `db/seed.sql`, `src/lib/seed-01b.ts`..`seed-01f.ts`, `comparison/*`.

## Versions and Measurements

- Windows `10.0.26300`, Node `v22.24.0`, npm `10.9.9`, Docker `29.10.2`, PostgreSQL `18.7`, Next.js `16.5.3`, React `19.3.1`, TypeScript `5.9.3`, `pg` `8.23.1`, `better-auth` `1.7.32`, `tsx` `4.23.18`, Vitest `5.1.2`.
- Local timings (do not infer production capacity): reset+`seed01F` `2451.5ms`, warm `next start` `348ms`, fee revision pair `214.39ms`, cash post+retry `73.93ms`, QR verified post `24.53ms`, backup `252.56ms`, restore `1207.04ms`.

## Deviations and Rulings

- **Vanilla PostgreSQL `18.7` + `pg` + `better-auth`** retained instead of Supabase local (stronger explicit non-owner `FORCE RLS` proof).
- **100% local deterministic mock QR provider** (`catalina_mock_qr`) used in `01F` because live PayMongo credentials were downgraded to test keys. Zero external network calls or live payment instructions exist.
- **`pg_advisory_xact_lock`** used for serialization across cash, QR, and attempt transitions instead of `SELECT ... FOR UPDATE`, preserving strict `SELECT, INSERT` immutability on `postings` and `obligations` for `catalina_runtime`.
- **`01G` browser-rehearsal fix:** cleared `busyAction`/`busyId` right before reload calls in `src/app/pay/qr/[attemptId]/page.tsx` and `src/app/reviews/page.tsx` so `loadSeqRef` increments cannot leave buttons stuck disabled.
- **Fresh checkout rebuild:** `01G` built and tested inside the existing `catalina-p01` worktree rather than provisioning a second checkout.

## Unresolved Risks and Open Decisions

- **Node 22 LTS EOL (`30 April 2027`):** plan upgrade to Node 24 LTS before any pilot deployment.
- **UI design direction:** `DESIGN.md` and shadcn registry choice (recommended free MIT picks: shadcn/ui Base UI default or Dice UI) remain open; UI is labeled *"draft without direction"* (`ENERGY 1 / RHYTHM 1 / MOTION 1`). Minor cosmetic: `src/app/layout.tsx` `<title>` still reads `Project Catalina: Local 01B Prototype`.
- **External / institutional unknowns:** current university fee-collection authority, official receipt wording, live payment provider verification/settlement, and real campus participant studies remain open (carried forward from Phase 00).
- **No screen-reader audio capture:** ARIA roles and focus styles were verified via Orca's accessibility tree and DOM styles, not live screen-reader speech output.
- **`next dev` mutates `AGENTS.md`:** restore via `git checkout -- AGENTS.md` after dev-server runs (or opt out via `next.config.ts` in Phase 02).

## Phase 02 Prerequisites

- Phase 01 is committed through `15c7a44` plus this closure commit and ready for Phase 02 planning.
- Reuse `src/lib/collections.ts`, `0005`/`0006` ledger tables, shared advisory lock conventions, and `FIN-01` (`₱430` net, `₱680` expected drawer, `-₱10` variance, `₱245` expected payout) as documented in [docs/01g-rehearsal-and-phase-02-interface.md](../docs/01g-rehearsal-and-phase-02-interface.md).
- Do not build a parallel POS posting service. Extend channels via additive migration (`0007_*`) covering `postings.method`, `receipts.method`, `posting_audit_events.event_type`, and `collection_review_items.source_channel`.
