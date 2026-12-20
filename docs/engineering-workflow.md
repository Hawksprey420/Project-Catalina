# Engineering workflow

## Scope and isolation

Start with `git status --short --branch`, `git log -1 --oneline` and relevant diffs. Trace the affected caller, service, persistence and output. Identify the actor, organization, data source, expected result and recovery path. Record unresolved assumptions where they change the outcome.

Use a task branch for implementation. Isolate concurrent changes in separate worktrees. Review each diff against its base before combining work. For multi-branch integration, use a clean integration worktree and rerun the affected checks on the combined revision. Never reset someone else's changes to make a check pass.

## Contracts and recovery

- Document request and response fields, units, nullability, error behavior, callers and compatibility before changing a contract. For PHP amounts use integer centavos or an exact decimal representation with an explicit rounding rule. Keep gross, fees, refunds and net amounts separate.
- Distinguish a payment attempt from a confirmed posting. Validate provider evidence using the selected provider's documented method. Match merchant, organization, currency, amount and reference before posting. An ambiguous timeout stays unresolved until reconciled.
- Scope deduplication to the provider account and event, and enforce one posting per underlying payment even across different events. Use constraints and atomic writes for related records. Return the recorded outcome for an identical retry. Quarantine conflicting evidence for review.
- Preserve the original entry and link authorized reversals or adjustments to it. Record actor, organization, time, reason and correlation ID without copying sensitive payloads. Bind a submission to its recipient and exact report version.
- For migrations, check existing rows and consumers, expand before removing fields, rehearse backfill and recovery against synthetic data, then compare counts and totals per organization. Document the last reversible step. Restoring a database cannot undo an external payment.

## Review and proof

Start with a failing case and inspect the reason. Fix the responsible layer and run the focused test, adjacent regressions and available project checks. Use actual manifests and lockfiles. Do not invent npm commands or install a framework for a documentation change.

| Scenario | Required observation |
| --- | --- |
| Officer changes the organization or receipt ID | No foreign data, aggregate or file is returned |
| A report is submitted and later edited | The named recipient sees only the submitted version |
| Two callbacks race or a job retries after a crash | One posting, consistent balance and a recoverable outcome |
| Cash entry is reversed | Original and correction remain traceable and totals reconcile |
| Source amount is blank or references disagree | No implied zero, automatic confirmation or silent correction |
| A future agent requests an export | The same user, organization and action checks apply |

For imports, preserve the original outside the repository. Compare extracted values with the source version and field. Record ambiguous cases separately and seek a focused ruling. Passing a schema check proves only structure.

For UI changes, test keyboard flow, visible focus, narrow screens, readable amounts and pending, denied, empty and error states. Check duplicate submission after refresh. Capture synthetic evidence outside the checkout.

For the handoff tooling, run from the repository root:

```sh
python -m unittest discover -s .agents/skills/catalina-phase-handoff/tests
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py validate --repo .
```

Review the final diff for correctness, access control, failure recovery, test coverage and stale documentation. Record what ran, what was skipped and why. For high-impact changes, seek independent review of the evidence before integration.

## Commits

Inspect `git diff --cached --stat`, `git diff --cached` and `git diff --cached --check`. Follow [Conventional Commits](../.agents/skills/conventional-commits/SKILL.md). Separate unrelated work. Use a short imperative subject such as `test(reports): deny access to unsubmitted revisions`. Explain the failure mode, fix and checks when they matter.

Before an authorized push, verify the destination, base and outgoing commits. Stop on unexpected divergence. Verify the remote revision afterward. Keep merge, release and deployment decisions separate.

## Continuity

Update [the index](../plans/INDEX.md) and the active note after material progress. Keep the latest result and one next action. Link earlier evidence by revision. Distinguish proposed, implemented, locally verified and externally approved behavior.
