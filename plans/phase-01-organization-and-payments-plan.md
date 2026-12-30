---
artifact: phase-plan
phase: 1
status: ready
preparation_only: true
master: plans/master-implementation-plan.md
previous_handoff: plans/phase-00-handoff.md
---

# Phase 01 · Organization and payments

[Work index](INDEX.md) · [Master §5](master-implementation-plan.md#phase-01) · [Phase 00 handoff](phase-00-handoff.md) · [Casebook](research/acceptance-cases.md) · [Workflow](../docs/engineering-workflow.md)

**First demonstration.** A member sees an authorized ₱150 charge. A collector records exact cash once, loses the response and recovers the same acknowledgment. In a fresh case, a simulated QR attempt remains pending until verified evidence arrives. The member can retrieve the resulting receipt. An officer from the other organization cannot discover either record. At term expiry, privileged access ends even in an open tab.

**State on 30 December 2026.** Prepared against 3f8c7a4 and research revision da99237. No stack selected, worktree provisioned or application behavior verified by this plan. Implement in iterations 01A–G. Reopen a failed dependency and rerun the affected cases before moving forward.

## 1. Scope, decisions and evidence

- Use the [source register](research/sources.md), [workflows](research/workflows.md), [reference review](research/reference-review.md) and [traceability matrix](research/traceability.md). Preserve their original expectations. Add links to implementation evidence separately.
- Satisfy OBJ-01 and lay the groundwork for OBJ-02 and OBJ-04. Acknowledgment, payment confirmation, reconciliation, settlement and reporting remain distinct. Uncounted cash and unsettled digital money are valid Phase 01 outcomes.
- Use synthetic people, terms, merchant accounts, payments and evidence. Test recognition, authorized fees and expiry as explicit fixture decisions. Current university authority, official receipt wording and live payment channels remain open. Use visible test labels. Keep real records, private manuscripts, tokens and raw payloads outside the repository.
- Defer Loyverse ingestion, drawer close, payouts and financial corrections to [Phase 02](master-implementation-plan.md#phase-02). Phase 01 hands over stable source references and unresolved cases. No provider signup, live charge, hosted migration, deployment or inventory change.
- Follow Bintanong's evidence workflow in master §2.2. Recheck the exact source region for a changed rule, preserve unknowns, resolve consequential ambiguity with the owner and retain original results. Follow Binturong's integration practices by tracing callers, enforcing permissions through the service and database and rehearsing the combined build in the browser.

## 2. Orca ADE and CLI operating procedure

### Before activation

Open the Catalina repository in Orca ADE. In its PowerShell terminal confirm the repository root, selected worktree and revision. The following commands assume the Windows Orca CLI. Use the guide from the installed version.

~~~powershell
orca skills get orca-cli
orca repo list --json
orca worktree ps --json
git status --short --branch
git fetch origin dev-branch
git log -1 --oneline origin/dev-branch
git show origin/dev-branch:plans/INDEX.md
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py inspect --repo .
~~~

Confirm that the intended base contains this plan and the complete 00 handoff. Review differences between the local and fetched revisions. If an implementation workspace already exists, resume it by its exact selector. Never recreate it just because an agent or terminal restarted.

### Once implementation is authorized

Use **one** phase workspace. In ADE create it from the verified development revision, or use the CLI equivalent below from the Catalina project. Verify the fetched reference before using this example. Skip setup scripts until inspected.

~~~powershell
orca worktree create --name catalina-p01 --branch phase-01-organization-payments --base-branch origin/dev-branch --no-parent --setup skip --json
orca worktree show --worktree 'branch:phase-01-organization-payments' --json
~~~

Open the returned path in ADE. In that worktree compare `git rev-parse HEAD` with the recorded base. Confirm the correct project before any writes. Use the Orca worktree view for task status and the Git checkpoint for durable evidence. Do not start a second copy from the Phase 00 workspace.

1. Remove `preparation_only`, set this plan to `in_progress`, create `plans/phase-01-checkpoint.md` at sequence 1 and update [INDEX](INDEX.md). Use the [artifact contract](../.agents/skills/catalina-phase-handoff/references/artifact-contract.md). Recheck state before writing application code.
2. In each iteration pick one actor and failure. Define expected rows and screen outcome, observe the failing check, implement the path, then run adjacent regressions. Inspect the diff for hidden access grants, sensitive data and unrelated changes.
3. Keep one owner for shared migrations and posting semantics. If work is divided, isolate independent tasks and agree on the interface first. Integrate against the phase branch in dependency order. Repeat checks on the combined revision. Never treat a passing isolated task as a phase pass.
4. On resume, compare the index, active checkpoint, actual Git state and last verified revision. Keep one current next action. Record blockers and changed assumptions without replacing the master plan. Use PowerShell commands and project-local scripts compatible with Windows.

**First Orca implementation brief**

> Start 01A only. Verify the worktree and Phase 00 handoff. Compare a runnable local stack against the compatibility matrix below. Seed synthetic A and B, prove scoped access and a duplicate-write constraint, then rehearse restart and restore. Record the decision, evidence and next action. Leave providers, production and deployment untouched.

## 3. Pre-phase research and technology decision

Planning checks on 30 December found Orca CLI 1.4.325, Node 22.24.0, npm 10.9.9, Python 3.13 and Python SQLite 3.50.4. Docker CLI 29.10.2 was present but the Linux engine pipe was unavailable. No application manifest or application migrations existed at the baseline. Recheck in the selected Orca workspace. Tool availability alone cannot demonstrate compatibility.

| Candidate or practice | Evidence and expected gain | Cost or risk to test |
|---|---|---|
| One server-rendered application, TypeScript and Next.js as a candidate | [Installation guide](https://nextjs.org/docs/app/getting-started/installation) lists Node 20.9 as the minimum. The installed runtime clears that floor. A single service can share validation and authorization across actions and pages. | Verify the selected stable version, supported runtime, package lock, clean build, session handling and Windows scripts. Compare with any existing supported team stack before adoption. |
| PostgreSQL as first database candidate | [Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html), [row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) and [row locking](https://www.postgresql.org/docs/current/explicit-locking.html) support scoped keys and concurrent posting checks. | A database owner or bypass role can make authorization tests misleading. Exercise an ordinary runtime identity. Measure local setup, reset, backup and restore. |
| SQLite as a disposable comparison if needed | [SQLite isolation](https://www.sqlite.org/isolation.html) describes serialized writes. Useful for small local setup experiments. | A single-writer pass cannot establish PostgreSQL locking or policy behavior. Repeat critical checks on the selected database. Do not maintain two production implementations. |
| Accessible status feedback | [W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) explains how assistive technology can announce feedback without moving focus. | Verify pending, denial, retry and receipt states in the actual interface. Record whether screen-reader output was observed. |

**Recommendation.** Try one modular web app with a local PostgreSQL instance first. Evaluate an existing local installation or approved container runtime. If unavailable, record the dependency and continue independent interface or fixture work. Do not silently substitute a hosted database. Choose a maintained identity/session library supported by the selected stack. Keep synthetic account selection inaccessible outside tests. Record the hosting decision as local-only for 01.

## 4. Shared contracts to establish

### Actors and fixture clock

Use ORG-01, PAY-01 and PAY-02 from the casebook. M belongs to A and B, holds A treasury access only and remains a member after the cutoff. C collects for A, D for B, F issues A fees. N succeeds M. Give B its own fee officer for the reversed test. Add a platform reviewer and an unrelated member as negative controls. A report recipient or activity reviewer has no inherited financial permission.

Use an injectable test clock. Test immediately before, exactly at and after 1 July 2027 00:00 Asia/Manila (30 June 2027 16:00 UTC). Terms include their start and exclude their end. Create a separate expired collector case. Never change the machine clock. Reset between cases and repeat with organization privileges reversed.

### Persistence and service boundaries

| Owner | Inputs and stored facts | Required invariant |
|---|---|---|
| Registration | Request, applicant, organization, authorized reviewer and decision | One approval creates one organization. The applicant receives no automatic treasury grant. |
| Identity | Trusted session, person, membership, appointment, role and term | Resolve the requested action against the record's organization at execution. Treat client organization IDs as selectors. |
| Fees | Approved charge family, immutable version, period, authority evidence and membership | Enforce one issuance for the same obligation. Pin its original rate. A later fee version cannot rebill the same period by accident. |
| Collections | Operation key, drawer or provider account, method, amount, currency, actor, correlation ID | A single underlying payment can produce at most one posting. Repeated operations cannot duplicate allocations or receipts. |
| Digital evidence | Attempt, internal reference, verified source event and underlying payment identity | Scope delivery and payment identities separately by provider and account. Verify organization binding. Resolve conflicts before posting. |
| Member record | Allocation, immutable receipt reference and audit history | A receipt references a committed posting. An unexpected second payment remains traceable without a second allocation. |
| Review | Reason, evidence reference, owner, observed time and status | Preserve disputed amounts. Show enough for authorized triage without exposing unrelated members or raw payloads. |

Use exact PHP centavos. ₱150.00 equals 15,000 centavos. Validate currency and precision at the boundary. Derive outstanding balance from authorized charges and valid allocations. Enforce matching organization keys through database constraints or an equivalent tested mechanism. Never rely on a view filter alone.

### Posting algorithm to test before building checkout

1. Validate session or test-provider evidence. Resolve action, scope and request identity before returning any stored result. Reject unauthorized retries even if the operation key exists.
2. In a transaction, claim the scoped operation or evidence key and serialize competing allocations to the same obligation. Compare the normalized inputs on retry. An identical authorized retry returns the existing outcome. Conflicting inputs go to review.
3. Recheck eligibility and open amount under concurrency control. Phase 01 accepts exact full payment only. Reject invalid proposed cash before accepting it. Preserve separately verified unexpected money for review.
4. Atomically persist posting, allocation, audit and stable receipt identity. A failed write rolls back the financial unit. A lost response after commit must be recoverable by lookup. Keep printing and delivery outside the financial transaction.
5. A late verified payment must survive as unresolved evidence if another payment cleared the balance. Do not invent settlement, negative dues or an automatic refund.

## 5. Iteration backlog and acceptance gates

### 01A · Runnable baseline and recovery

**Depends on** the complete Phase 00 handoff and verified phase workspace. **Owner** is the implementation lead.

- [ ] Record candidate versions, licenses, support status and compatibility from official sources. Compare startup complexity, authorization support, transaction semantics, team familiarity and restore procedure. Document the selected runtime, package manager, database, session approach and local deployment boundary.
- [ ] Create the smallest runnable app, one initial migration, synthetic seed and automated smoke tests. Bind configuration to the local target. Supply example variable names without secrets. Refuse test reset against an unrecognized or non-disposable database.
- [ ] Run a two-organization probe using the runtime database role. Verify one permitted read, one denied foreign read and two competing writes for a single unique operation. Record database errors and observed row counts.
- [ ] From an empty checkout install from the lockfile, migrate, seed, start, restart and read the same records. Back up test data, restore into a separate disposable target, compare counts and identifiers per organization. Record setup time separately from repeat startup.

**Deliver:** decision record, versioned dependencies, startup and recovery instructions, migration, seed and test entry points. Document exact PowerShell commands in the repository after the tools are selected.

**Exit:** a fresh operator reproduces the run from the documented revision. Record OS, runtime, database, fixture digest, commands, durations and failures. Block selection if isolation, persistence or restore cannot be demonstrated.

### 01B · Organization requests, membership and terms

**Depends on** 01A persistence, identity and test reset. **Owner** is the organization workflow implementer.

- [ ] Create request, pending review, approval and rejection views. Retain reviewer identity, timestamp, reason and resulting organization ID. Handle resubmission after a lost response.
- [ ] Create organization-scoped membership and term appointments. Keep platform review, fee authorization, collection and treasury separate. Permit one person to join two organizations without duplicating the person.
- [ ] Validate term order, prevent contradictory appointments for the same exclusive assignment and retain historical attribution. Add an organization switcher driven by trusted memberships.
- [ ] Test duplicate approval and simultaneous approval versus rejection. Preserve a single terminal decision. Show a recoverable stale-state message to the losing request.

**Deliver:** registration and term migrations, role fixtures, request and membership screens, approval audit and transition tests.

**Exit:** pending or rejected applicants cannot operate an organization. Repeated approval returns one organization. M can switch between A and B without carrying the treasury grant. N receives only the effective appointment. Check both sides of the cutoff and the vacancy variant.

### 01C · Authorization and isolation

**Depends on** 01B actor and term resolution. Apply basic checks when introducing each earlier route. **Owner** is the access-control implementer.

- [ ] Write an action-by-role matrix using [WF-ORG and WF-COLLECT](research/workflows.md). Cover member self-service, officer roster, collection, administrative decision, print and review. Define who may act on their own dues.
- [ ] Resolve trusted identity and scope in the service. Enforce persistence constraints and least-privilege access. Verify policies with normal test identities. Never expose a privileged service credential to the browser.
- [ ] Scope lists, totals, search, autocomplete, cache entries and downloads. Recheck eligibility on refresh, direct navigation and deferred execution. Invalidate privileged UI state on organization switch or expiry.
- [ ] Pair every allowed test with a denial holding the record fixed. Change actor, membership, organization, term and requested action one at a time. Test a stale browser tab and direct service access. Repeat for each resource added in 01D–F.

**Deliver:** role matrix, shared enforcement path, authorization regressions and a record of the actual database roles exercised.

**Exit:** ORG-01 passes in both directions. Denials expose no foreign data or counts and change no protected record. Platform approval alone cannot open a ledger. For a surface deferred to later phases, record its future test rather than claiming it passed.

### 01D · Authorized fees and member balances

**Depends on** 01C isolation. **Owner** is the obligations implementer.

- [ ] Represent accreditation, revalidation, fee approval and increase evidence as distinct synthetic facts following SRC-01a. A change to a supported rate needs its own approved version and effective period.
- [ ] Let F issue a ₱150 fee to eligible memberships. Show a roster preview with counts for eligible, already issued, skipped and invalid rows. Use the same eligibility checks when committing.
- [ ] Recheck term and roster changes after preview. Make retries safe after a partial batch. Return durable per-member results and never report a failed row as issued.
- [ ] Display the member's own original charge, allocation total, balance, period and pending review. Validate blank, zero, negative, excess-precision and wrong-currency inputs explicitly. A blank value never becomes a free charge.

**Deliver:** versioned charge and obligation schema, issuance and self-service views, independent expected balance worksheet and batch tests.

**Exit:** a repeated or concurrent issue creates one obligation for the eligible member. Unapproved increases are blocked. A future approved ₱175 version leaves the original ₱150 due unchanged. An inactive member is skipped with a reason. C cannot issue a fee solely by being a collector.

### 01E · Cash collection and acknowledgment

**Depends on** 01D outstanding balances and 01C permissions. **Owner** is the collections implementer.

- [ ] Start PAY-01 with a member owing 15,000 centavos. Allow C to select the obligation, inspect the amount and confirm exact cash against the assigned drawer. Show an unmistakable pending state while the result is unknown.
- [ ] Implement the posting algorithm in §4 with database-enforced uniqueness. Capture the authorized operator, business time, recorded time, method and correlation reference. Avoid including raw private inputs in diagnostics.
- [ ] Provide member and collector access to the same scoped acknowledgment. Reopening or printing the acknowledgment is read-only. Keep the drawer marked uncounted.
- [ ] Exercise double click, competing connections with different keys, a lost response, failure between posting and allocation, and print failure. Distinguish a second proposed cash action from verified extra money already received.

**Deliver:** one transactional posting service, cash screen, receipt view, audit trace, failure-injection tests and a short operator recovery procedure.

**Exit:** prove one posting, one allocation, one stable acknowledgment and ₱0 due after retries. Rollback leaves ₱150 due and no success receipt. D and unrelated members cannot retrieve the acknowledgment. Mark reconciliation pending for 02.

### 01F · Simulated QR payment lifecycle

**Depends on** 01E posting service. **Owner** is the provider integration implementer.

- [ ] Define a small checkout and event boundary. Use a local test double with deterministic IDs, a controllable clock and isolated test credentials. Provide a clearly simulated QR display and an accessible text alternative. No real merchant endpoint or scannable live payment instruction.
- [ ] Create an attempt from the obligation, preserve the internal reference and display pending, failed, expired, cancelled and paid outcomes. A redirect, screenshot or client-supplied status never marks it paid.
- [ ] Validate mock authenticity and correlate merchant account, organization, currency, amount, reference and attempt. Only accepted evidence can call the shared posting service. Retain unknown or contradictory evidence for scoped review.
- [ ] Test invalid evidence, duplicate event, distinct events for the same payment, late success after expiry, and a second confirmed payment after cash. Recheck state when events arrive out of order. A stale failure cannot erase a committed payment.
- [ ] Reproduce PAY-02 by failing the transaction write. Withhold the success receipt, retry after recovery and verify that the member sees one receipt. The DentaStream comparison stays limited to source inspection.

**Deliver:** local provider simulator, event fixtures, checkout and status views, receipt lookup, unresolved-item view and a documented state transition table.

**Exit:** an unverified return leaves ₱150 due. One verified simulated success clears it once. Two valid payments competing for one obligation yield one allocation plus separately visible evidence for review. No mock pass is described as provider verification or settlement.

### 01G · Combined rehearsal and transfer to Phase 02

**Depends on** 01A–F on one verified revision. **Owners** are the integration and evaluation reviewers.

- [ ] Rebuild from a fresh checkout. Run the documented automated suite against the chosen database and test the merged application in Orca's browser. Discover ports with `orca ports --json` and consult `orca skills get orca-cli --reference browser` for the installed workflow.
- [ ] Run the matrix below with fresh fixtures and reversed organization roles. Compare screens, persisted rows, audit links and independent amounts. Record browser build, viewport, keyboard path and focus after errors. Test narrow screens, visible focus, labels, non-color indicators and announced status changes.
- [ ] Repeat backup and restore with actual Phase 01 records. Compare obligations, net allocations, receipt references, membership boundaries and open reviews. Replay the last accepted event after recovery. Verify no additional charge or posting.
- [ ] Give a fresh reviewer the operator guide and no database editing privileges. Have them recover a lost acknowledgment, identify a pending digital attempt and explain why an uncounted drawer remains open.
- [ ] Supply Phase 02 with organization and account bindings, payment and operation identities, channel, amount, currency, drawer, times, receipt links, review reasons and unresolved-state examples. Reuse FIN-01 as a future integration fixture. Do not build a parallel POS posting service.

**Deliver:** reproducible candidate, schema and access documentation, recovery transcript, scenario results, unresolved risks and reviewed interface for the Loyverse importer.

**Exit:** all critical cases pass on the combined revision. A missing required test, leaked record, duplicate effect, false acknowledgment, lost evidence or failed restore blocks closure.

## 6. Mandatory rehearsal matrix

| Case | Stimulus | Independent expected observation |
|---|---|---|
| ORG-01 | M switches A → B and back | B exposes ordinary membership only. A restores treasury privileges only during the term. |
| ORG-01 expiry | Open a privileged tab before cutoff and submit at cutoff | Request denied, no privileged write. M keeps permissible personal access. |
| Fee revision | Issue twice, change future fee, retry old roster | Original period has one ₱150 obligation. The later rate applies only to its own authorized period. |
| PAY-01 cash | Drop reply after commit, refresh and retry | ₱150 cash posted once, ₱0 due, original reference returned, drawer uncounted. |
| PAY-01 rollback | Fail before allocation, then retry | First run leaves no partial posting. Valid retry succeeds once. |
| PAY-02 evidence | Redirect without confirmation, then mismatch account or amount | No successful payment. Preserve mismatch for authorized review. |
| PAY-02 retry | Fail insert, recover and send two event IDs for one payment | No premature receipt. One committed payment, allocation and acknowledgment after recovery. |
| Concurrent channels | Cash clears first, then valid QR evidence arrives | ₱0 due. Additional verified funds remain unallocated and reviewable. No automatic refund. |
| Receipt isolation | Change member, organization or receipt selector | No foreign values, file or existence disclosure. Original member can still retrieve it. |
| Restore | Restore the checked backup and replay the last accepted request | Same scoped counts, amounts, identifiers and open cases as the pre-restore snapshot. |

Measure clean startup, warm restart, operation latency and recovery time separately. Record workload, sample sizes and dates. Preserve raw synthetic observations outside the checkout and include redacted summaries in the evidence record. Do not infer production capacity from a local demonstration.

## 7. Verification, research continuity and handoff

Run these existing checks from the worktree root. Add the actual build, migration, database and browser commands to the checkpoint as soon as 01A establishes them.

~~~powershell
git status --short --branch
git diff --check
python -m unittest discover -s .agents/skills/catalina-phase-handoff/tests
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py inspect --repo .
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py validate --repo .
~~~

At each milestone link the actor, case ID, fixture digest, revision, expected and actual outcomes, failing evidence, fix and rerun. Retain failed runs separately. Update the source register for new decisions, Chapter III for schema and workflow changes and Chapter IV for observed methodology. Keep findings limited to measured results. Do not overwrite the 00F baseline or place private drafts in Git.

**Closure sequence**

1. Review the full diff against the recorded base. Verify tests, rollback, source decisions, permission boundaries and evidence on the actual candidate commit. Keep unresolved limitations explicit.
2. If a required check fails, record the failed case, responsible layer, recovery condition and next action. A blocked handoff cannot authorize Phase 02.
3. After successful review, mark this plan complete and supersede the checkpoint. Create `plans/phase-01-handoff.md` with the verified implementation commit, versions, evidence links, deviations, remaining risks and `next_phase: 2`. Update the index in the same change.
4. Run validation and `python .agents/skills/catalina-phase-handoff/scripts/phase_state.py can-advance --repo .`. Both must succeed. While this plan is prepared, advancement refers to the completed Phase 00 handoff only. Verify the latest handoff by filename before interpreting the result.
5. Keep integration, remote push, real payment verification and deployment as separate decisions.
