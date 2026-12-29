---
artifact: phase-plan
phase: 0
status: ready
preparation_only: true
master: plans/master-implementation-plan.md
previous_handoff: null
---

# Phase 00 · Research, manuscript and source governance

[Work index](INDEX.md) · [Master plan §4](master-implementation-plan.md#phase-00) · [Engineering workflow](../docs/engineering-workflow.md) · [Artifact contract](../.agents/skills/catalina-phase-handoff/references/artifact-contract.md)

## Goal and scope

Give Phase 01 a reviewed description of who may issue a charge, who can acknowledge payment, which evidence changes a balance and what another organization may see. Leave enough evidence for another contributor to reproduce the expected results without consulting the original author.

**Planned status.** No source clearance, stakeholder agreement, application test or merchant connection is claimed here. The numbered phase ends at the first reproducible research baseline. Paper writing, source gathering and correction continue throughout 01–10.

**Dependencies.** No prior handoff. Start with the repository baseline at `efd7125`, available versions of the paper and predecessor repositories, and the owner's sequencing decisions. Record missing sources and their impact. Independent synthetic work can proceed while institutional questions are open.

**Boundaries.** Use synthetic examples in Git. Keep private manuscripts, student information, contact details, real receipts, interviews, provider exports and credentials outside Git and shared logs. Do not contact stakeholders, buy a subscription, connect a merchant, migrate production data or deploy under this plan. Actual application setup belongs to 01A.

## Start and resume

1. Read the index, master §§1–4 and 17, [project instructions](../AGENTS.md) and the phase contract. Compare Git state and inspector output with the index. Preserve unrelated changes.
2. On authorization to start, use a dedicated Phase 00 branch and worktree based on the verified planning revision. Remove `preparation_only`, set `status: in_progress`, create `plans/phase-00-checkpoint.md` with sequence 1 and update the active pointers in the index. Keep this plan stable thereafter.
3. Record the revision, local changes, versions, available evidence and one next action. After each batch replace stale checkpoint state, increment its sequence and link the evidence. Resume from that checkpoint and the actual tree.
4. Run the inspector and validator again. If another phase is active or a source version differs, resolve the state or document the change before relying on it.

## Pre-phase engineering review

| Evidence | Recommendation | Benefit and limitation |
|---|---|---|
| [Catalina skill history](../docs/agents/skills.md) and phase contract | Reuse the imported Bintanong inspector and one checkpoint. | Tracks sequence without another progress system. Manual review still determines content quality. |
| Bintanong source review and evaluation practices in master §2.2 | Check exact source regions, retain unknown values, freeze independent expected outcomes and separate evaluation evidence. | Prevents silent changes to policy meaning. A correct transcription still needs authority and date checks. |
| Binturong review practices and Catalina access rules | Model reviewer and recipient permissions before drafting screens. Test permitted and denied actions on the same resource. | Exposes unintended access through totals, search and files early. Runtime enforcement comes later. |
| [Loyverse API contract](https://developer.loyverse.com/docs/api) and master §6 | Study the receipt boundary in 00D and implement the read-only connector in 02. Compare an imported sale with independent settlement evidence. | Prevents duplicate collection assumptions. Merchant scope and field availability need separate verification. |

Before each new workstream, check current primary sources and existing code for the precise question. Record version, date, competing approaches, evidence, likely gain, cost and recommendation. Reuse still-valid findings. Escalate only a decision that changes meaning, authorization or material scope.

## Planned outputs and interfaces

Create these records during execution under `plans/research/`. Reuse an existing equivalent if one appears before work starts. The paths below describe future deliverables.

| Record | Producer | Required fields or contents | Consumers |
|---|---|---|---|
| `baseline.md` | 00A, 00F | Scope, source versions, decisions, conflicts, rationale, next review, baseline revision and evidence index | All phases, Chapters I and IV |
| `sources.md` | 00B | Stable SRC ID, title, issuer, version, effective period, exact locator, use permission, review status, limitations and affected requirements | Rule review, Chapters II–III |
| `workflows.md` | 00C | Actors, current and proposed swimlanes, alternate paths, field dictionary, access matrix and conceptual ERD | 01–04 implementation, Chapter III |
| `reference-review.md` | 00D | Project and revision, caller, authorization, service, stored effect, failure behavior, test evidence, reuse decision | 01A, 02A, 07A and 08A |
| `acceptance-cases.md` | 00E | Synthetic identities, independent worksheet, expected states, permitted and denied reads, test IDs and metrics | 01–05 and later regression checks |
| `traceability.md` | 00E–F | Objective → requirement → source or explicit assumption → workflow → case → phase → evidence or open issue → manuscript section | Research review and evaluation |

Use stable IDs across revisions. An assumption must be recognizable without opening the manuscript. An example chain is `OBJ-01 → REQ-PAY-01 → synthetic full-payment rule → WF-COLLECT → PAY-01 → 01E → pending → Chapter IV`. Replace the evidence field only after a real check. Do not put sensitive file locations in the public register.

## Iteration sequence

Start with 00A. Research 00B and source-code review 00D can proceed independently after the scope is recorded. Draft 00C as each relevant source batch is reviewed. Combine the three outputs in 00E. Close 00F only after independent verification. Each review uses the smallest batch that answers one operational question.

### 00A · Recover decisions and establish the paper baseline

**Dependency:** initial Git and artifact inspection. **Lead:** research lead.

- [ ] Inventory the August proposal and white paper, September architecture blueprint and manuscript variants, current README, project rules and master plan. Compare versions and digests privately before treating duplicate copies as distinct evidence.
- [ ] Separate historical proposals, current owner decisions, institutional rules, unverified claims and implementation observations. Attach an owner and decision point to each unresolved conflict.
- [ ] Record the adopted sequence. Phase 01 combines organizations with payments. Phase 02 includes Loyverse. Phase 08 consumes existing POS evidence. Carry the earlier report-sharing suggestion into the casebook.
- [ ] Draft Chapter I's problem, objectives, scope, non-goals and operational definitions in the controlled manuscript. Identify which claims need stakeholder or documentary evidence.

**Deliverable and gate:** a reviewer can use the baseline to explain the three sequencing decisions, identify which manuscript version is being revised and name the unanswered questions without relying on file modification dates.

### 00B · Gather and adjudicate sources

**Dependency:** 00A scope. **Lead:** source reviewer.

- [ ] Prioritize recognition and officer terms, charge authorization, collection acknowledgment, corrections, reconciliation, reporting recipients, retention and turnover. Inventory approved policies, blank forms, process descriptions and provider contracts.
- [ ] For each claim record the exact page, table, row, section or versioned API field. Check dates, issuer, intended organization and applicable period. Split a multi-rule passage into individually reviewable claims.
- [ ] Compare the original region with the extraction. Keep blanks, missing pages, unreadable entries, conflicting amounts and unknown effective dates explicit. Never fill one organization's gap from another's rule.
- [ ] For a material ambiguity, record the affected clause and interpretations, show the permitted region privately to the decision owner and capture the ruling and impact. Stop repeating failed extraction attempts without new evidence.
- [ ] Draft the Chapter II comparison and citation register. Resolve the MoneyMo citation-year discrepancy against primary evidence or leave the year unresolved.

**Review states:** unreviewed, verified for stated use, ambiguous, superseded or unavailable. Record transcription accuracy separately from institutional authority.

**Deliverable and gate:** every Phase 01 rule points to a reviewed source or a visibly limited synthetic assumption. A reviewer can locate its evidence. A blank charge is unknown, never an inferred zero. Missing authority blocks the real action.

### 00C · Model workflows, data boundaries and roles

**Dependency:** 00B evidence for each process. **Lead:** process reviewer.

- [ ] Draw separate current and proposed flows. Label an undocumented current step as unknown. Mark the actor, evidence, state change, alternate path, recovery owner and visible result at each decision.
- [ ] Define the conceptual relationships among organization, term, membership, appointment, obligation, attempt, posting, allocation, receipt, POS observation, settlement, submission and turnover. Mark organization ownership and any explicit cross-organization grant.
- [ ] Define identifiers, money units, event time versus observation time, period cutoff, source system and unknown-value handling. Distinguish a receipt from a provider confirmation and an issued report from its source data.
- [ ] Review the following cases against master §§3.2–3.4. Draft the Chapter III diagrams and use cases.

| Workflow | Primary path | Exception to model |
|---|---|---|
| WF-ORG | Request → approve → appoint → expire | Duplicate approval, dual membership and stale session |
| WF-COLLECT | Authorize → issue → collect → acknowledge | Concurrent retry, late digital evidence after cash and unverified redirect |
| WF-CLOSE | Import → link → count → settle → review | Unmapped store, stale sync, shortage, partial refund and late cancellation |
| WF-ACT | Draft → submit → review → approve → charge | Revision while under review and unauthorized fee |
| WF-REPORT | Freeze → address → deliver → amend | Recipient tries to read source receipts or later drafts |
| WF-TERM | Inventory → transfer → acknowledge → revoke | Vacancy or late-arriving discrepancy |

**Deliverable and gate:** trace a member payment and a submitted report through the diagrams. For each transition identify the actor, permitted record, denied actor, evidence and recovery path. No rank alone grants source access.

### 00D · Review predecessor code and integration constraints

**Dependency:** 00A and readable source revisions. **Lead:** engineering reviewer.

- [ ] For each reference record branch, commit, relevant dirty paths and test setup. Verify the entry points below still exist. Follow actual callers through authorization and database writes to the user-visible result.
- [ ] Inspect migrations, uniqueness constraints, correction paths, retries and associated tests. Record static observations separately from executed tests. Use disposable synthetic records only.
- [ ] Record the decision for each candidate component as reuse, adapt, reimplement or defer. Check permission and compatibility before copying code. Record access gaps explicitly.
- [ ] Compare provider documentation with the evidence needed for an organization-scoped receipt match. Record the authoritative writer and the boundary between local simulation and merchant verification.

| Reference | Inspection starting point | Question to answer |
|---|---|---|
| Alienista | Student and event migrations, offline replay, term changes and attendance corrections | Which assumptions rely on one organization, and how is correction history preserved? |
| MoneyMo | `public/admin/scanner/logic/payment.php`, collection receipt queries and user receipt modal | Can a retry duplicate a receipt or stock effect? Which checks protect another user's records? |
| DentaStream | Billing screens, `PaymentService.ts`, `ReceiptService.ts` and payments migration | What proof changes payment status, who issues a receipt and what survives a lost response? |
| Loyverse | Receipt list, detail, tender, store, revision, cancellation and refund definitions | Can the evidence establish ownership and avoid double counting without relying on amount and time alone? |

**Deliverable and gate:** each recommendation names a concrete source location, observed behavior or explicit unknown, a tradeoff and a Catalina regression case. No connector or production credentials are necessary to complete this review.

### 00E · Build the synthetic casebook and evaluation protocol

**Dependencies:** 00B–D outputs. **Lead:** evaluation reviewer.

- [ ] Define organizations A and B, a dual member, a collector, two treasurers across terms, an expired officer, named reviewer R, unassigned reviewer S and separate CSG and USG recipients. Specify initial appointments and resource ownership.
- [ ] For each case write preconditions, action, expected records, expected screen, denied actor, failure, recovery and check owner. Reuse the master §15 IDs. Reverse A and B and re-evaluate expected outcomes.
- [ ] Compute the worksheet below independently of implementation. Have another reviewer reconstruct it from the rows and compare by organization, channel and period. Record any unresolved difference.
- [ ] Define Chapter IV's iteration protocol, sample and recruitment constraints, task scripts, accessibility checks, measurement methods, exclusions and failure reporting. Record proposed targets before the corresponding evaluation. Leave participant outcomes and Chapters V–VI findings pending.

| Case | Synthetic action | Expected result before implementation |
|---|---|---|
| ORG-01 | Switch the same person from A treasurer to B member | B member permissions only, no A totals or receipt files |
| PAY-01 | Retry one ₱150 cash collection after a lost response | One posting, one acknowledgment, ₱0 due, cash still uncounted |
| PAY-02 | Return from checkout without confirmation | Obligation stays open. Missing amount does not become zero. |
| POS-01 / POS-02 | Replay a window with A1 already paid on the web and B1 sharing its receipt number under a different account | Link A1 once. B1 remains separate. No guessed student identity. |
| FIN-01 | Reconcile the example below, then repeat the import | Same totals and one unresolved shortage, with traceable adjustments |
| ACT-01 / REP-01 | Send application 1 to R and report 1 to CSG. Edit later drafts. | R and CSG each see their own submission only. S, USG and B gain no access through search, counts, export or files. |
| TERM-01 | Transfer an open ₱10 shortage as the outgoing appointment expires | Incoming treasurer sees the original history. Expired authority cannot export or amend. |

#### Independent worksheet for FIN-01

| Organization A evidence | Cash | Digital |
|---|---:|---:|
| A1 · existing web cash payment observed again in POS | ₱150 | ₱0 |
| A2 · verified QR sale | ₱0 | ₱150 |
| A3 · mixed tender sale | ₱50 | ₱100 |
| A4 · approved cash refund against A1 | −₱20 | ₱0 |
| Net before provider fees | ₱180 | ₱250 |

- Gross sales are ₱450. A single ₱20 refund leaves ₱430. Exclude B1's separate ₱150 sale.
- Opening float of ₱500 plus ₱180 net cash gives ₱680 expected. Counting ₱670 produces a variance of −₱10. Keep the shortage open.
- Digital gross of ₱250 less ₱5 documented fees gives ₱245 expected payout. If confirmation is missing, separate observed tender from verified money.
- Keep the basic PAY-01 case separate from the refund case. Record the policy question of whether a refund reopens dues. Do not infer that rule from the drawer arithmetic.

**Deliverable and gate:** the casebook and traceability matrix distinguish expected from actual results. Every objective maps to at least one measurable task. A reviewer can detect a double-counted A1, missing refund and foreign B1 even if offsetting errors leave an aggregate unchanged.

### 00F · Freeze the baseline and hand off

**Dependencies:** 00A–E evidence. **Lead:** phase owner.

- [ ] Review each requirement against the source register, workflows, reference decisions and casebook. Resolve broken references and distinguish real constraints from synthetic defaults.
- [ ] Record versions and digests of approved synthetic fixtures, diagram revisions, reviewed evidence, verification results, dissent and known gaps. Keep private originals out of the repository.
- [ ] Rehearse Phase 01A from the index. A new contributor must be able to locate the charge rule, identify the denied actor, reproduce FIN-01 and explain what still needs institutional confirmation.
- [ ] Record the first Phase 01 decision, the compatibility experiment and the source assumptions it must preserve. Leave framework and provider selection open until their gates.
- [ ] Complete the closure procedure below only when the required work is evidenced.

**Deliverable and gate:** an indexed, reproducible baseline and a verified handoff. Each remaining gap has an affected action, owner, resolution condition and review phase.

## Verification and exit gate

Run from the Catalina root. Inspect Git status before and after checks. The Python commands verify repository state and handoff tooling only.

~~~powershell
git status --short --branch
git log -1 --oneline
git diff --check
python -m unittest discover -s .agents/skills/catalina-phase-handoff/tests
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py inspect --repo .
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py validate --repo .
~~~

| Verification | Pass condition | If it fails |
|---|---|---|
| Source audit | Follow each material rule to its exact evidence or stated synthetic restriction | Mark unknown and stop the dependent real-world claim |
| Process review | All six flows identify an actor, record, failure and recovery owner | Return the affected flow to 00C |
| Independent worksheet | Reviewer reconstructs ₱430, −₱10 and ₱245 and keeps B separate | Reconcile inputs before approving the casebook |
| Traceability | No orphan objective or unsupported implementation claim | Correct the matrix or narrow the claim |
| Privacy and diff review | Only permitted references and synthetic content appear in tracked files | Exclude sensitive inputs before staging and repeat review |
| Handoff rehearsal | A fresh reader identifies the revision, evidence and one next task | Repair pointers and repeat inspection |

**Closure procedure.** Keep the plan prepared until execution. During work, a missing required output prevents completion. For a blocking dependency record the recovery condition without authorizing Phase 01. At successful closure, mark the plan complete, supersede the checkpoint, write `plans/phase-00-handoff.md` with the verified implementation revision and `next_phase: 1`, and update the index. Run validation and then:

~~~powershell
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py can-advance --repo .
~~~

Both checks must succeed before advancement. A refusal while this document is still preparation-only is expected.

## Continuing obligation after Phase 00

At each later handoff, review changed sources, affected requirements, new rulings, workflow diagrams, regression cases and manuscript sections. Preserve prior results and link revised findings to their replacement evidence. Record one next research action in the active checkpoint. Keep the Phase 00 baseline intact so a later reader can distinguish what was known then from what was verified later.
