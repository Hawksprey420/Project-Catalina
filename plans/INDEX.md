# Catalina work index

[Master implementation plan](master-implementation-plan.md) · [Project boundaries](../AGENTS.md) · [Engineering workflow](../docs/engineering-workflow.md) · [Phase contract](../.agents/skills/catalina-phase-handoff/references/artifact-contract.md)

## Current state

- Phase 00 research baseline complete at da99237. [Evidence and open questions](research/baseline.md) · [Latest final handoff](phase-00-handoff.md)
- Active phase 01 · [Organization and payments](phase-01-organization-and-payments-plan.md) · [Checkpoint](phase-01-checkpoint.md) (seq 10). Phase 02 requires a completed 01 handoff.
- `01A` committed at `07c2caa` / `a82c625` on PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. [Decision record and runbook](../docs/01a-comparison.md).
- `01B` committed at `a0d44ed` / `220746a`, `01C` at `81273fe` / `832c867`, `01D` at `dd42eaa` / `abfcbb3` (pushed to `origin/main`). [Matrix](../docs/01c-authorization-matrix.md) · [Worksheet](../docs/01d-expected-balance-worksheet.md).
- `01E` (cash collection, exact acknowledgment, rollback recovery, self-collection ban, scoped receipts; `PAY-01`) **committed locally at `2771feb` / `2290364`** (not pushed). [Recovery guide](../docs/01e-operator-recovery.md).
- `01F` (simulated QR payment lifecycle, local deterministic mock provider, `review:triage`; `PAY-02`) **committed locally at `b8ab647`** (`102/102` Vitest tests, live prod/dev HTTP smoke, independent acceptance + security/antislop review fixes; not pushed). [Lifecycle guide](../docs/01f-simulated-qr-lifecycle.md).
- Next action: Execute `01G` (combined rehearsal, Orca browser checks, restore replay, Phase 02 transfer doc, and Phase 01 handoff).
- Source gathering and manuscript review continue. Loyverse integration remains in 02. DentaStream remains code review only.

## Phase ledger

| Phase | Plan | State | Checkpoint | Final handoff |
|---|---|---|---|---|
| 00 | [Research and documentation](phase-00-research-and-documentation-plan.md) | Complete | [Superseded](phase-00-checkpoint.md) | [00F](phase-00-handoff.md) |
| 01 | [Organization and payments](phase-01-organization-and-payments-plan.md) | In progress | [01F committed](phase-01-checkpoint.md) | None |
