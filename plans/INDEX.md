# Catalina work index

[Master implementation plan](master-implementation-plan.md) · [Project boundaries](../AGENTS.md) · [Engineering workflow](../docs/engineering-workflow.md) · [Phase contract](../.agents/skills/catalina-phase-handoff/references/artifact-contract.md)

## Current state

- Phase 00 research baseline complete at da99237. [Evidence and open questions](research/baseline.md) · [Latest final handoff](phase-00-handoff.md)
- Active phase 01 · [Organization and payments](phase-01-organization-and-payments-plan.md) · [Checkpoint](phase-01-checkpoint.md) (seq 6). Phase 02 requires a completed 01 handoff.
- `01A` committed at `07c2caa` / `a82c625` on PostgreSQL `18.7` (`127.0.0.1:15432`) + Next.js `16.5.3` + `pg` + `better-auth`. [Decision record and runbook](../docs/01a-comparison.md).
- `01B` (organization requests, memberships, terms) committed at `a0d44ed` / `220746a` and pushed to `origin/main` (`3f8c7a4..220746a`).
- `01C` (authorization matrix, anti-oracle RLS hardening, scoped roster search/export, UI state invalidation) committed locally at `81273fe` / `832c867`. [Matrix](../docs/01c-authorization-matrix.md).
- `01D` (SRC-01a authority facts, versioned authorized fees, immutable obligations, partial batch retry, member balances) committed locally at `dd42eaa` (`66/66` Vitest tests, live prod/dev HTTP smoke, independent acceptance + security/antislop review fixes). [Worksheet](../docs/01d-expected-balance-worksheet.md).
- Next action: Start `01E` (cash collection and acknowledgment, `PAY-01`) or push to remote when authorized.
- Source gathering and manuscript review continue. Loyverse integration remains in 02. DentaStream remains code review only.

## Phase ledger

| Phase | Plan | State | Checkpoint | Final handoff |
|---|---|---|---|---|
| 00 | [Research and documentation](phase-00-research-and-documentation-plan.md) | Complete | [Superseded](phase-00-checkpoint.md) | [00F](phase-00-handoff.md) |
| 01 | [Organization and payments](phase-01-organization-and-payments-plan.md) | In progress | [01D committed](phase-01-checkpoint.md) | None |
