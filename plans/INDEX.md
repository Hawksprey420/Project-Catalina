# Catalina work index

[Master implementation plan](master-implementation-plan.md) · [Project boundaries](../AGENTS.md) · [Engineering workflow](../docs/engineering-workflow.md) · [Phase contract](../.agents/skills/catalina-phase-handoff/references/artifact-contract.md)

## Current state

- Phase 00 research baseline complete at da99237. [Evidence and open questions](research/baseline.md) · [Latest final handoff](phase-00-handoff.md)
- Active phase: None (Phase 01 complete at [01G handoff](phase-01-handoff.md), implementation commit `15c7a44`). Next permitted phase: `02`.
- `01A` committed at `07c2caa` / `a82c625` on PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. [Decision record and runbook](../docs/01a-comparison.md).
- `01B` committed at `a0d44ed` / `220746a`, `01C` at `81273fe` / `832c867`, `01D` at `dd42eaa` / `abfcbb3` (pushed to `origin/main`). [Matrix](../docs/01c-authorization-matrix.md) · [Worksheet](../docs/01d-expected-balance-worksheet.md).
- `01E` committed at `2771feb` / `2290364`. [Recovery guide](../docs/01e-operator-recovery.md).
- `01F` committed at `b8ab647` / `094fc17`. [Lifecycle guide](../docs/01f-simulated-qr-lifecycle.md).
- `01G` (combined rehearsal, Orca browser checks, backup/restore replay, fresh-operator walkthrough, Phase 02 transfer doc, Phase 01 handoff) **committed at `15c7a44`** (`103/103` Vitest tests, `typecheck`, `next build`, Orca browser desktop/mobile/focus/console checks). [Rehearsal & Phase 02 interface](../docs/01g-rehearsal-and-phase-02-interface.md).
- Next action: Begin Phase 02 planning (Loyverse POS integration and reconciliation) reusing `src/lib/collections.ts` and `FIN-01`.
- Source gathering and manuscript review continue. Loyverse integration remains in 02. DentaStream remains code review only.

## Phase ledger

| Phase | Plan | State | Checkpoint | Final handoff |
|---|---|---|---|---|
| 00 | [Research and documentation](phase-00-research-and-documentation-plan.md) | Complete | [Superseded](phase-00-checkpoint.md) | [00F](phase-00-handoff.md) |
| 01 | [Organization and payments](phase-01-organization-and-payments-plan.md) | Complete | [Superseded](phase-01-checkpoint.md) | [01G](phase-01-handoff.md) |
