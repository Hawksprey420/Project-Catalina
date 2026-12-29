# Project Catalina | Master implementation plan

**Palawan State University · Student organization operations, collections and reporting**

29 December 2026 · [Work index](INDEX.md) · [Detailed Phase 00 plan](phase-00-research-and-documentation-plan.md)
**First application milestone:** a member can see a charge and an authorized officer can collect it once.
**First integrated milestone:** a treasurer can account for a booth sale from Loyverse alongside web collections and explain every difference.
**First complete prototype:** two organizations rehearse an activity submission and a term-end financial handover without sharing private records.

## 1. Decisions, authority and boundaries

This plan expands the original Catalina roadmap. The owner selected iterative development, continuous paper and source work in Phase 00, organization and payments together in Phase 01, and **Loyverse POS integration in Phase 02**. That moves the POS connection forward from the original Phase 08. Phase 08 consumes the existing connection for merchandise. The remaining sequence, implementation details and example thresholds are proposals.

Use the [Catalina baseline at efd7125](https://github.com/Hawksprey420/Project-Catalina/tree/efd71253d2c33b57ed0363c4a402d5e78e656519) for the first demonstration, [access boundaries](https://github.com/Hawksprey420/Project-Catalina/blob/efd71253d2c33b57ed0363c4a402d5e78e656519/AGENTS.md) and [engineering workflow](https://github.com/Hawksprey420/Project-Catalina/blob/efd71253d2c33b57ed0363c4a402d5e78e656519/docs/engineering-workflow.md). It contains engineering tooling. No application, live integration, pilot approval or completed phase is implied. The earlier suggestion to implement report sharing first becomes a Phase 00 test design and Phase 04 delivery.

### 1.1 Source register and conflict resolution

| Source | Use | Limit or decision |
|---|---|---|
| August Catalina notes and white paper | Original QR Ph pilot rationale and collection problem | Preserve as project history. Organization work now starts in 01. |
| September living architecture blueprint, §§2–7, 10, 13–16, 20–22 | Organization ownership, approved registration, integrated event charge, deployment options | Provider names are candidates. Exercise two organizations immediately. |
| September MoneyMo-structure manuscript | Chapter outline, process models and technical documentation | Verify citations, document dates and current institutional requirements before relying on them. |
| Current university and organization records | Charge authority, officer terms, permissible disclosures, corrections, turnover | Obtain authorized versions. Record conflicts and responsible decision makers. Examples cannot establish policy. |
| Predecessor applications and their tests | Workflow and implementation evidence | Verify source rights, current revision and failure behavior before reuse. |
| Provider documentation and authorized observations | Contract, identifiers, access, retry and correction behavior | Record retrieval date and version. Distinguish documented behavior, simulated behavior and merchant observations. |

When sources disagree, record the requirement, competing versions, operational consequence, decision owner and affected tests. Hold the contested real-world action open. Continue on labeled synthetic cases. Preserve dated paper versions, past results and the reason for any correction.

### 1.2 Scope

Recognized student organizations, councils, CSGs and USG use the same organization model. Organization type selects supported settings. A platform administrator can approve registration without acquiring access to every collection. A receiving body gets the exact submitted version addressed to it. A student who belongs to two organizations has independent memberships.

The core covers obligations, collections, reconciliation, applications, reporting and turnover. Exclude general accounting, payroll, a programmable workflow builder and automatic institutional clearance. Future payment rails, public publication, real merchant operations and deployment require separate decisions. A single-organization installation may use the same model without removing organization checks.

## 2. Delivery sequence and iteration rules

| Phase | Depends on | Handoff product | Decision on completion |
|---|---|---|---|
| [00](#phase-00) | Owner direction and accessible source material | Research baseline, expected records, open decisions | Begin 01 while keeping research current |
| [01](#phase-01) | 00 baseline | Working organization, obligation, cash and simulated QR flow | Admit new collection sources |
| [02](#phase-02) | 01 posting, account and receipt contracts | Loyverse connector, reconciliation, discrepancies and corrections | Use tested collections for activities |
| [03](#phase-03) | 02 plus agreed review authority | Versioned application and event charge | Include activity results in reporting |
| [04](#phase-04) | 03 plus report and term rules | Submitted reports and officer handover | Freeze the first complete prototype |
| [05](#phase-05) | 04 plus evaluation protocol | Reproducible evidence and manuscript results | Assess pilot readiness |
| [06](#phase-06) | 05 and decision owners | Pilot decision and recovery evidence | Hold, revise or request a separately approved rollout |
| [07](#phase-07) | 06 decision recorded, 01–04 workflows | Attendance and scoped clearance | Extend operational coverage |
| [08](#phase-08) | 07 handoff, 02 receipt lines and 04 controls | Merchandise, stock and claims | Validate physical custody |
| [09](#phase-09) | 08 handoff and term transfer | Asset and subscription custody | Review external read access |
| [10](#phase-10) | 09 handoff and proven service permissions | Restricted assistant queries | Decide whether to support each integration |

The table gives the proposed numbering for the repository's sequential handoff tool. Functional dependencies are narrower. Attendance does not technically require a live pilot, and merchandise does not depend on attendance logic. If priorities change, revise the unstarted sequence and index before opening a different phase. A documented pilot hold can complete a decision task. An unresolved engineering gate leaves that phase blocked.

### 2.1 Iterative and incremental SDLC

1. Choose one actor, task, expected outcome and failure case. Identify the requirement and the evidence needed to judge it.
2. Write the acceptance scenario and expected records first. For corrections, reproduce the failure and retain a regression.
3. Build the smallest complete workflow through screen, authorization, service, persistence and visible outcome. Use a task branch. Isolate concurrent changes and test the combined revision.
4. Demonstrate with synthetic records. Compare the screen, stored records, totals and audit history to independently prepared expectations. Include a denied actor and a retry.
5. Record feedback, unresolved decisions, changed requirements and paper implications. Reprioritize the next iteration. A phase may take several iterations. No fixed calendar or team capacity is assumed.

Each numbered subphase below has a prerequisite, a concrete output and a test for acceptance. Unless stated otherwise, use the previous subphase's accepted output. The accountable role coordinates evidence. A role can be assigned to a team member once staffing is known.

### 2.2 Practices carried forward

Use [Bintanong's engineering guidance](https://github.com/bintanong420/Bintanong/blob/b03820f7ca2f08e0a1cb16864ead05aecdbb6cc6/AGENTS.md) for the following phase practices, adapted to Catalina's [workflow](../docs/engineering-workflow.md) and [phase contract](../.agents/skills/catalina-phase-handoff/references/artifact-contract.md).

1. **Resume from evidence.** Inspect the phase state, branch, revision and dirty paths. Read the index, current plan, checkpoint and preceding handoff. Check fresh behavior before relying on old test results. Open older records only to resolve a dependency or conflict.
2. **Research before planning a phase.** Check existing modules and evidence first. Compare relevant primary sources, compatible versions, alternatives, expected benefits, cost and risks. Record the recommendation and open decisions in the plan or a linked dated research note. Recheck changed assumptions before coding. A research recommendation grants no authority to adopt a provider.
3. **Review sources in small batches.** Keep field values linked to the exact source version and region. Preserve unknowns and distinctions between the original, extraction and interpretation. For an ambiguity that changes meaning, isolate the affected rule, show the relevant permitted excerpt privately and record the ruling once. Continue independent work.
4. **Isolate and integrate.** Use a dedicated task branch and worktree for each implementation phase. Preserve unrelated edits. Compare the diff with its base, rehearse migration and recovery where relevant, and rerun affected checks on the combined revision. Keep the research evaluation build separate from development fixes.
5. **Measure and preserve evidence.** Write independent expected outcomes first. Record clean-start and repeat-run conditions, versions, data digests, workload, observed failures and limits. Preserve the original evidence when rerunning a corrected implementation. Keep private material outside Git.
6. **Maintain one current state.** Keep plans in this repository. Use the index and active checkpoint as compact current progress with one next action. Keep substantive decisions and evidence linked by revision. Require a verified handoff and both state checks before advancing.

Apply [Binturong's engineering practices](https://github.com/PalSU-USG/Binturong/blob/main/AGENTS.md) alongside these rules. Trace callers and stored effects, identify trust boundaries, reproduce defects before fixing them, protect drafts and submitted versions, and review permissions on the integrated build. Test an officer's actual browser task as soon as the capability exists.

## 3. Technical baseline and ownership

Start with one modular web application, a transactional relational database and a server-side import command that can later run on a schedule. Use the same services for web actions and job processing. Keep provider credentials on the server. Start with local synthetic fixtures and an HTTP test double. Select framework, database, identity service and hosting in 01A using a working compatibility test. Installed guides alone do not establish the stack.

### 3.1 Domain boundaries

| Owner | Records it writes | Public operation and invariant |
|---|---|---|
| Organization | Request, organization, term, membership, appointment | Resolve current actor and organization. Reject expired or mismatched authority. |
| Collections | Charge definition, obligation, payment attempt, confirmed posting, allocation, receipt | Issue a charge, record cash, verify a payment, allocate once. One underlying payment has one posting. |
| POS integration | Connection, store binding, import run, receipt revision, tender, line and link | Import and classify evidence. Only Collections can change a member balance. |
| Treasury | Count, settlement batch, match, exception, adjustment request | Explain expected versus observed money. Retain the original and every linked correction. |
| Activities | Application, version, reviewer assignment, decision and event | Approve a specific version. Refer to a charge definition without copying payment logic. |
| Reporting and continuity | Snapshot, delivery, recipient grant, turnover manifest and acceptance | Deliver only the selected version and reassign outstanding work within the organization. |
| Extensions | Attendance, eligibility explanation, order, stock movement, custody and subscription | Refer to core identifiers. Do not duplicate identity, payment or POS records. |

Every organization-owned relationship must agree on organization at the persistence boundary. Prefer composite foreign keys or equivalent constraints. A cross-organization submission is an explicit relationship between a frozen version and a recipient. A grant cannot be followed to source records. Resolve file and export access again at retrieval time.

### 3.2 Permissions to prove

| Actor | Expected access | Required denial |
|---|---|---|
| Member | Own obligations and receipts in the active organization | Another member's balance or a different membership context |
| Collector | Authorized charges and collection actions for assigned scope | Changing old postings, approving own exceptional adjustment without authority |
| Treasurer | Reconciliation, permitted corrections, report preparation | Other organizations' source receipts |
| Activity reviewer | Assigned application version and allowed attachments | Unsent edits, unrelated applications and treasury data |
| CSG or USG recipient | Delivered version and explicitly included files | Drill-down, drafts, private totals and unrelated files |
| Platform administrator | Registration and platform configuration | Financial access solely by platform rank |
| Import worker | Bound account and store records for its job | Picking an arbitrary organization or publishing reports |
| Former officer | Any remaining ordinary member permissions | Prior officer actions, stale links and queued privileged exports |

### 3.3 Money and lifecycle contracts

- Store PHP as integer centavos or a database exact decimal with an explicit conversion rule. Parse provider amounts without binary floating-point arithmetic. Missing amounts stay unknown. Reject currency conflicts and unsupported precision.
- Separate the obligation, attempt, payment, allocation, settlement and receipt. Keep the original amount, provider reference, source time, observation time, actor or job, organization, correlation ID and correction links. Use UTC instants and record the chosen local reporting cutoff.
- **Outstanding** = authorized charge plus approved charge changes minus net valid allocations. For the first increment, accept exact full payments. Route partial, excess and competing payments to review until policy is decided. A real extra payment must remain visible for disposition.
- **Expected cash** = opening float + cash sales − cash refunds + documented cash in − documented cash out. **Variance** = counted cash − expected cash. Keep opening float out of revenue. Compare only the same drawer and period.
- **Expected payout** = matched gross digital collections − refunds included in that settlement − fees + signed provider adjustments. **Settlement variance** = actual payout − expected payout. Record cutoff and batch membership. Never classify a timing difference as a fee without evidence.
- Payment attempts may expire or fail. Late confirmation triggers verification and a balance check. A POS sale, acknowledgment, confirmed payment, settlement, pickup and submitted report each have separate states. No transition in one automatically proves the others.
- Enforce unique operation keys, provider account plus event identity, and provider account plus underlying payment identity. Commit posting, allocation and audit atomically. A retry with identical content returns the recorded result. Conflicting content opens review. Reissuing a receipt must reuse the original reference.
- Preserve source revisions and link adjustments to originals. Keep sensitive originals in controlled storage outside Git. Keep only the minimum normalized data and permitted evidence references. Never place credentials, student identifiers, private manuscripts or raw provider payloads in shared logs or fixtures.

### 3.4 Proposed interface contracts

| Operation | Inputs beyond authenticated context | Return or failure |
|---|---|---|
| Issue obligation | Membership, charge version, period, operation key | Stable obligation or explicit duplicate, inactive or unauthorized outcome |
| Record cash | Obligation, amount, currency, drawer, key | Posting and acknowledgment, or pending review with no silent balance change |
| Apply provider evidence | Verified account, event, payment, amount, currency and internal reference | Confirmed, already processed, unresolved or rejected with reason |
| Import POS window | Authorized connection, approved stores, time bounds, previous progress | Run identifier, coverage, counts, problems and last safe progress |
| Reconcile | Organization, period, source lines, count or settlement, actor | Matched amounts and remaining differences with responsible owner |
| Submit version | Exact version, named recipient, included files, key | Stable delivery record or rejection without partial access |
| Transfer term | Outgoing and incoming appointments, effective time, manifest version | Accepted responsibilities, unassigned exceptions and audit record |

Use stable machine-readable failure reasons and accessible explanations. Do not reveal whether an inaccessible foreign record exists. Refresh permissions at execution for deferred tasks. A failed notification must not reapply the underlying operation.

<a id="phase-00"></a>
## 4. Phase 00 — Paper, source governance and research design

**Entry:** owner direction and existing manuscripts. **Lead:** research lead. **Deliverable:** a versioned research baseline that permits Phase 01 to start and continues through every later review.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 00A · Recover baseline | Prior notes and repository | Inventory manuscript versions, distinguish historical decisions and current scope, assign requirement IDs | Each contradiction has a recorded resolution or an owner and a decision point. Retain the earlier POS sequence as history. |
| 00B · Gather sources | 00A | Register policy, blank forms, collection procedures, approval chains, receipts, provider references and interviews | Each material claim has source, version, location, permitted use and status. Unverified claims are labeled. |
| 00C · Map current work | 00B | Draw current and proposed swimlanes for a collection, booth close, activity submission and term change | A reader can identify who authorizes, enters, checks and receives each record, including failures. |
| 00D · Analyze predecessor code | 00A and repository access | Produce workflow traces and reuse decisions in §4.1 | Each proposed reuse has a revision, caller, persistence path, observed limit and test. Unavailable evidence is recorded. |
| 00E · Define research and checks | 00B–D | Prepare objectives, use cases, ERD draft, synthetic truth tables, role matrix and evaluation protocol | Trace each objective to at least one workflow, expected result and measure. Calculate the money cases before coding. |
| 00F · Baseline and continue | 00E | Publish an internal baseline index and change log. Maintain chapter and diagram deltas at each handoff. | Phase 01 can identify its fixtures, assumptions, prohibited actions and unresolved decisions without relying on chat history. |

### 4.1 Source-code study

| Reference | Trace from input to stored outcome | Decision required |
|---|---|---|
| Alienista | Student and event migrations, term changes, offline replay, administrative correction and attendance history | Determine which identity, term and replay assumptions fail when membership spans organizations. |
| MoneyMo | Scanner payment action, collection receipt lookup, member receipt view, inventory effects | Separate collection acknowledgment from stock movement. Inspect retries and receipt ownership. |
| DentaStream | Billing pages, PaymentService, ReceiptService, printable receipt and payments migration | Trace who confirms checkout and when the receipt appears. Retain lessons without importing patient-specific assumptions. |
| Loyverse | Official receipt contract, payment types, account and store identifiers, refund linkage, cancellation and updates | Identify what can be matched automatically and what requires a treasurer. Check current account access separately. |

For each source, record **reuse as written**, **adapt**, **reimplement** or **defer**, with rationale and permission to reuse. Review the actual database constraints and service callers before choosing. Avoid copying production data.

### 4.2 Continuous paper work

| Manuscript area | First baseline | Refresh trigger |
|---|---|---|
| I · Problem, objectives, scope | 00A–C | New stakeholder, changed objective or excluded capability |
| II · Related literature and systems | 00B–D | Newly verified source, corrected citation or revised comparison |
| III · Technical background | 00C–E | Selected stack, revised ERD, state transitions or provider contract |
| IV · Methodology | 00E | Iteration decisions, sampling, instruments and actual test conditions |
| V · Results and discussion | Empty measures in 00E | Verified results, failures, reruns and limits in 01–05 |
| VI · Conclusions and recommendations | Questions in 00E | Conclusions supported by 05 evidence and 06 decision |

**Exit:** freeze the initial source register, proposed workflows, synthetic casebook, objective matrix and open questions. Close only the numbered baseline in the handoff tool. Keep ongoing source and manuscript updates inside every subsequent phase. No paper section should present proposed behavior as observed.

<a id="phase-01"></a>
## 5. Phase 01 — Organization and payments

**Entry:** Phase 00 baseline. **Lead:** application lead with a treasury reviewer. **Deliverable:** a usable local application in which two organizations can collect independently through the same code.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 01A · Runnable baseline | 00F | Choose stack, pin versions, create migrations, local start instructions, synthetic reset and automated checks | Start from a fresh checkout, seed two organizations, restart and retrieve records. Rehearse recovery on a disposable database. |
| 01B · Registration and terms | 01A | Request, approve or reject organization creation. Add memberships, term dates and appointments. | A request grants no operational access before approval. Duplicate approval creates one organization. Switching organizations recomputes privileges. |
| 01C · Authorization | 01B | Enforce action, membership, record and term at the service and storage boundaries. Add role-aware navigation. | Test altered IDs, direct file access, list counts and a term expiring during an open session. No private data crosses organizations. |
| 01D · Charges | 01C | Create authorized fee definitions and issue versioned obligations. Show the member's balance and collector's roster. | Issue ₱150 once. Retry the roster operation and change a future rate. Existing dues remain ₱150. |
| 01E · Cash collection | 01D | Record drawer, amount and operator, then post atomically and render a stable acknowledgment | Concurrent duplicate submissions yield one ₱150 posting, one acknowledgment and ₱0 due. Drawer status stays uncounted. |
| 01F · QR workflow | 01D–E | Add a provider boundary, mock checkout, verified-event handler, pending view and receipt lookup | A QR image, browser return and screenshot leave the balance open. A valid synthetic confirmation clears it once. Expiry and mismatched evidence remain explainable. |
| 01G · Integrated rehearsal | 01E–F | Supply keyboard-usable collector and member flows, recovery guide, schema and Phase 02 contracts | Complete both methods in separate cases. Refresh during submission, lose the response and retry. Stored totals and the visible receipt agree. |

### 5.1 Required failure and recovery tests

- Force a failure after preparing the posting but before inserting the allocation. Verify rollback and a safe retry. Lose the response after commit and verify retrieval of the original result.
- Submit two distinct provider event IDs for one underlying payment. Verify one posting. Then submit a different confirmed payment for the same obligation. Preserve the second payment for investigation without allocating it twice.
- Receive a late confirmation after cash cleared the obligation. The treasurer must see both pieces of evidence. Show no negative member balance and create no automatic refund.
- Exercise a member of both organizations with identical names and equal charges. Match by authorized identifiers. Search, print and direct receipt retrieval must follow the active organization.
- Simulate a print failure. Reopen the acknowledgment using the stored reference. Verify that printing cannot create a payment.

**Exit:** preserve a clean-start transcript, version and schema record, two-organization access matrix, transaction assertions, browser walkthrough and unresolved payment decisions. The proposed provider candidates include PayMongo for QR Ph and GCash for Business for later channels. A mock pass cannot establish merchant acceptance.

<a id="phase-02"></a>
## 6. Phase 02 — Loyverse POS integration, reconciliation and corrections

**Entry:** Phase 01 receipt, payment identity, authorization and allocation checks pass. **Lead:** integration lead with a treasurer independently checking totals. **Deliverable:** a working read-only Loyverse receipt importer tied to Catalina's collection and reconciliation screens, with replayable evidence and explicit unresolved cases.

The officer records a booth sale in Loyverse. Catalina retrieves the receipt, associates it with the correct organization, identifies the source of each tender and matches it to an existing collection or a reviewable candidate. A treasurer can finish a shift without entering every sale twice. Phase 02 includes actual connector code against an HTTP test double. A manually typed receipt list alone cannot close this phase.

### 6.1 Subphases

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 02A · Connection and scope | 01G | Record merchant connection, authorized stores, effective dates, currency, timezone, payment-type mapping and importer privileges | A known store resolves to exactly one authorized organization for the sale time. Missing, conflicting or expired mappings cannot post. |
| 02B · Receipt client | 02A | Implement authenticated server-side list and detail reads, pagination, bounded retries, error classification and synthetic HTTP responses | A two-page run retrieves all expected receipts. Invalid access stops cleanly. A rate limit delays retry. No token appears in logs or the browser. |
| 02C · Durable import | 02B | Store run bounds, source revisions, items, tenders, cancellation and refund links. Add resume, overlap and manual backfill. | Interrupt page two, replay page one and rerun the window. Each receipt has one effective revision and the cursor never skips a failed page. |
| 02D · Link and classify | 02C and 01 payment service | Implement exact-reference matching, unmatched queue, duplicate detection, reviewed cash posting and digital evidence linking | One sale observed by web, POS and provider creates one collection. Same amount and minute alone cannot identify a student. |
| 02E · Cash close | 02D | Introduce session opening float, count, drawer movements, expected cash, variance and signed review | A ₱150 cash sale and ₱140 count with no float yield a ₱10 shortage. A split tender adds only the cash part. |
| 02F · Digital settlement | 02D | Match verified digital payments to settlement lines, fees, refunds, timing and batch totals | ₱150 gross less ₱3 fee matches ₱147 paid out. A missing settlement remains pending. A ₱145 payout yields a ₱2 shortage. |
| 02G · Corrections | 02E–F | Link refunds, cancellations, reversals and discrepancies to original evidence. Require authorized review, reason and resulting balance policy. | Duplicate refund does not subtract twice. A cancellation after close creates an exception. History remains available and closed evidence is preserved. |
| 02H · Operator rehearsal | 02G | Provide sync status, last successful coverage, review queue, close sheet, audit trail and troubleshooting guide | A second operator can recover the interrupted run, explain every test difference, and reproduce totals without database edits. |

### 6.2 Connector contract

Use the [official Loyverse API reference](https://developer.loyverse.com/docs/api) and [receipt definitions](https://developer.loyverse.com/docs/) as the contract source. Recheck the current schema, permissions, account entitlement, location coverage and rate limits at implementation. The following are Catalina design choices.

| Source | Capture or verify | Catalina treatment |
|---|---|---|
| GET /v1.0/receipts | Bounded update window where supported, pagination cursor and receipt collection | Read changes server-side. Test overlapping boundaries and repeated pages. |
| GET /v1.0/receipts/{receipt_number} | Current individual record | Recheck disputed or changed receipts under the same connection and scope. |
| Account identity, store_id, receipt_number | Stable merchant scope and source identifier | Key by stable account plus receipt number. Validate store binding separately. Rotating a token must not duplicate history. |
| receipt_type, refund_for, cancelled_at | Sale, original receipt link and cancellation evidence | Keep the event history. Resolve against the correct merchant and organization before adjusting. |
| receipt_date, created_at, updated_at | Business occurrence, source creation and revision | Assign period by documented business time. Synchronize by update time. Preserve late arrivals. |
| payments and line_items | Payment types, tender amounts, item references, quantities, discounts and totals as available | Keep tender and line records distinct. Compare tender sum with the source receipt total under verified rounding rules. |
| Internal cross-reference | Verified Catalina order or payment reference when available | Never assume that free text, item description, amount or student name is a trusted link. |

Do not assume a Loyverse account supplies a Catalina member ID, processor settlement reference or one store per organization. For the first pilot, propose a dedicated mapped store or another independently verifiable partition. A shared booth with ambiguous ownership stays in restricted review. Confirm whether the account can expose unrelated stores before connecting it.

### 6.3 Import and recovery procedure

1. Resolve the connection server-side. Record the authorized store set, mapping version, run ID, previous successful boundary and fixed upper time bound. Allow only one advancing run per connection.
2. Fetch from the previous safe time with overlap. Follow the returned cursor within the same query. Bound page count and detect repeated cursors. Stop and surface incomplete coverage on malformed responses.
3. Validate receipt ownership, identifiers, times, amounts and payment classification. Ignore unneeded personal fields. Separate structurally invalid evidence from a valid receipt awaiting a business match.
4. Commit a page's revisions, import results and safe progress together. A repeated identical revision changes no balance. Preserve older arrivals without replacing a newer revision. Flag conflicting content with the same revision time.
5. Complete the window only after every page is durably accounted for. If a cursor expires, restart the fixed window and deduplicate. Quarantined rows must be visible and recoverable before advancing. A run with unresolved rows cannot display an all-clear financial status.
6. On lost access, stop and retain the last successful boundary. On temporary failure use bounded backoff. Show stale coverage to the treasurer. After service returns, backfill and compare source counts, amounts and known late changes by store and period.
7. Recheck recently closed periods for changes according to the agreed review window. A new version after close opens an exception referencing that close. Never rewrite an issued report or rerun a provider charge to repair an import.

### 6.4 Posting rules

| Observation | Allowed outcome | Prohibited shortcut |
|---|---|---|
| Exact reference to existing posting | Link POS evidence after validating organization, amount, currency and method | Creating another payment |
| Unposted cash sale with validated obligation and authority | Authorized operator accepts through the Phase 01 service using a stable source key | Trusting an unbound store or bypassing the service |
| Digital tender recorded in Loyverse | Record expected digital collection and seek independent confirmation | Marking the obligation paid solely from the POS payment label |
| Anonymous sale | Retain organization-level sale evidence for reconciliation under approved rules | Assigning a student by amount or name |
| Mixed cash and digital tender | Track each portion and reconcile separately. Hold member allocation until the whole amount is proven under the Phase 01 rule. | Counting the entire sale in both channels |
| Refund before original, excess refund or unknown sign | Hold for matching and review. Normalize the sign once using verified fixtures. | Applying an unbounded negative posting |
| Cancellation plus refund on the same sale | Check the remaining reversible value and prior effects | Subtracting the original sale twice |

### 6.5 Rehearsal dataset and independent arithmetic

Use separate test runs for each scenario. In the combined drawer case, prepare the following figures by hand before running the importer.

| Row | Cash | Digital | Expected interpretation |
|---|---:|---:|---|
| A1, cash dues already recorded on the web | ₱150 | ₱0 | Link the POS receipt to the existing payment |
| A2, verified QR sale | ₱0 | ₱150 | One confirmed payment even with two provider deliveries |
| A3, mixed tender | ₱50 | ₱100 | Two distinct parts of one sale |
| A4, approved partial cash refund against A1 | −₱20 | ₱0 | One linked adjustment, original retained |
| **Organization A net** | **₱180** | **₱250** | **₱430 after refund, before fees** |
| B1, different merchant with the same receipt number as A1 | ₱150 | ₱0 | Exclude entirely from A totals |

With ₱500 opening float and no other movements, expect ₱680 in A's drawer. A count of ₱670 gives **−₱10**. If the digital batch includes both digital parts and ₱5 in fees, expect **₱245** deposited. Repeat the import, reorder the pages and rotate the test credential. All amounts must remain identical. Test a second run with the digital confirmation missing. Show expected digital tender separately from verified collections and settled money.

### 6.6 Acceptance levels

**Phase 02 engineering exit:** run the actual client against controlled HTTP fixtures, including a failed second page, overlapping updates, ambiguous store, split payment, refund before sale, revoked access and a closed-period change. Demonstrate the UI and compare postings, ledger totals, exceptions and access denials with §6.5. Preserve redacted run evidence and source-contract revision.

**Merchant verification:** when separately authorized, use a designated test arrangement with known receipts. Compare receipts, payment methods, refunds and totals with the merchant's own report. Document account limitations and discrepancies. Without this check, mark the connector **implemented and locally tested only** once those local tests pass. No live POS claim, write-back, production sync or purchase of an integration subscription follows from this plan.

<a id="phase-03"></a>
## 7. Phase 03 — Activities, review and event-linked charges

**Entry:** Phase 02 handoff, synthetic reviewer assignments and activity rules. **Lead:** activities lead. **Deliverable:** the first complete organization → activity → approved charge → payment → reconciliation workflow.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 03A · Application | 02H and 00 workflow | Draft an activity with accountable organization, dates, proposed charges, supporting files and intended reviewer | Save and resume a draft. Reject an invalid period or unauthorized file access. No draft appears to the recipient. |
| 03B · Version and submit | 03A | Freeze fields and attachment versions, bind a named reviewer and create a delivery acknowledgment | Double submission creates one delivery. Reviewer sees version 1, another reviewer cannot, and a replacement attachment remains private. |
| 03C · Decision and revision | 03B | Support request for changes, revised submission, approval and rejection with reasons and history | A decision on superseded version 1 cannot approve version 2. An expired reviewer cannot submit a decision from an old tab. |
| 03D · Event and obligation | 03C and 01D | Materialize an approved activity once. Bind an authorized fee and eligible roster. | A free event creates no debt. Reprocessing a paid event creates one obligation per eligible membership and fee version. An unapproved fee cannot be collected. |
| 03E · Conduct and cancel | 03D and 02G | Collect through web or matched POS, reconcile and rehearse cancellation after collection | Event totals equal underlying allocations. Cancellation stops new charges and routes paid items to a recorded decision. No silent refund or deletion occurs. |

**Review focus:** separate activity approval from authority to collect. If a real policy requires different signatories, represent each decision explicitly. Reuse the immutable version and recipient checks for Phase 04, while keeping the two permissions independent.

**Exit:** save the application history, access matrix, event-to-receipt trace and cancellation evidence. Repeat with the organization roles reversed. Update the paper's activity process and boundary diagrams.

<a id="phase-04"></a>
## 8. Phase 04 — Reporting, submission and officer turnover

**Entry:** accepted Phase 03 flows, reporting cutoff, approved synthetic report template and term dates. **Lead:** treasury and governance reviewers. **Deliverable:** the first complete prototype with version-specific disclosure and a testable handover.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 04A · Period report | 03E and 02 close sheet | Build an internal report by organization, period, activity and channel. Show gross, refund, fee, paid, pending and unresolved totals separately. | The §6.5 case shows ₱450 gross, ₱20 refund, ₱430 net before fees, ₱245 payout and ₱10 shortage. No float or B sale enters revenue. |
| 04B · Freeze and disclose | 04A and 03B | Select approved fields and files, render an accessible snapshot, record source cutoff, version and recipient | The delivered file and screen agree. Internal student rows and source links are excluded unless explicitly authorized for that version. |
| 04C · Submission and amendment | 04B | Create recipient inbox, delivery record, acknowledgment and linked amendment | CSG receives version 1. Editing version 2 changes nothing visible to CSG. USG receives nothing unless separately addressed. |
| 04D · Term transfer | 04A–C and 01B | Prepare manifest of discrepancies, unsettled items, pending applications and report obligations. Record outgoing and incoming appointments. | The ₱10 shortage carries forward with original evidence, age and owner. A vacancy routes it to authorized review. No password or personal credential changes hands. |
| 04E · Cutover | 04D | Apply effective dates, recheck active sessions, pending jobs, downloads and incoming acknowledgment | Old officer cannot export or approve after expiry. New treasurer can resolve the assigned discrepancy. A previous officer's audit attribution remains intact. |
| 04F · End-to-end demonstration | 04E | Run both cases below on a resettable build and record exact revision, fixtures, actors and outcomes | A second operator reproduces each case without privileged database edits. The printed report and stored values match. |

### 8.1 Demonstration script

**Case A — application confidentiality.** Organization A drafts a proposal and submits version 1 to reviewer R. R opens it. Reviewer S and organization B cannot discover it through search, counts, guessed file references or direct retrieval. A drafts version 2. R still sees only the submitted content. Submit the revision, approve it and trace the resulting event charge.

**Case B — collection continuity.** Issue ₱150 to a synthetic member. Record the web payment and match the Loyverse evidence once. Reproduce the independent drawer example from §6.5. Record the authorized ₱20 adjustment with its source. Preserve the separate ₱10 shortage. Submit report 1 to the CSG. Transfer the open case to the incoming treasurer. A later supported recount may resolve the shortage in a new revision. The recipient's prior version remains unchanged.

**Exit:** freeze a reproducible candidate with both organization directions, all named denials, correction links and turnover evidence. A recipient seeing private totals, a duplicate collection or a lost discrepancy blocks the candidate. Archive the demonstration script and report definitions for evaluation.

<a id="phase-05"></a>
## 9. Phase 05 — Evaluation and manuscript evidence

**Entry:** Phase 04 candidate, research objectives and authorized evaluation protocol. **Lead:** evaluation lead with an independent reviewer. **Deliverable:** reproducible results for a named build, including failure details and limits.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 05A · Freeze protocol | 04F and 00E | Record build, schema, fixture digests, environment, task definitions, sampling, exclusions and thresholds before the run | Another reviewer can identify expected answers and calculate metrics without reading the application implementation. |
| 05B · Correctness | 05A | Run access, retry, concurrency, late-event, adjustment and recovery cases. Compare to independent worksheets. | Every required case has expected and actual records, difference, severity and disposition. No missing test is counted as a pass. |
| 05C · Task usability | 05A and appropriate participant authorization | Rehearse member lookup, booth close, activity review, report receipt and turnover. Record assistance, errors and completion time. | Separate assisted from independent attempts. Check keyboard, focus, narrow screens, labels, status announcements and recoverable errors. |
| 05D · Capacity and resilience | 05A | Define realistic booth size and network conditions. Measure response times, import duration, backlog age and recovery after interruption. | Report workload, repetitions, hardware, p50 and p95 where meaningful. Verify totals again after load. Explain any threshold miss. |
| 05E · Triage and rerun | 05B–D | Classify failures, preserve original output, fix on a separate revision and repeat affected and adjacent cases | Link old and new build identifiers. Show what still fails and whether the candidate changed. Never merge results across builds silently. |
| 05F · Write-up | 05E | Complete results tables, limitations, objective-to-evidence matrix, appendices and recommendation | Every material claim points to evidence, sample and conditions. Explicitly separate mock results, merchant verification and institutional approval. |

### 9.1 Measurement contract

| Question | Measure | Proposed interpretation |
|---|---|---|
| Are collections correct? | Absolute discrepancy per organization and channel against known truth, duplicate postings, unassigned evidence | Require exact agreement with expected records, including the intentionally unresolved shortage. Do not let offsetting errors cancel. |
| Is access scoped? | Unauthorized disclosures and writes per attempted action, plus successful permitted actions | Zero observed leaks in the defined suite and all expected grants functioning. Report suite coverage. |
| Can officers finish? | Independent completions divided by valid attempts, task time, errors and requests for help | Set acceptance targets with the research adviser before running. Report counts and distributions by role. |
| Does import recover? | Missing or repeated receipts, last complete window and time to catch up | Zero lost or duplicate financial effects in the interruption suite. Flag incomplete coverage. |
| Are records recoverable? | Time to restore, known records lost, per-organization differences after recovery | Compare against agreed recovery objectives and original independent counts. |

If human participation is unavailable, report the technical rehearsal separately. Do not substitute developer walkthroughs for participant findings. A required missing study stays open unless its scope is formally revised.

**Exit:** deliver the evaluation packet, named failures, evidence-backed manuscript and pilot recommendation. Evaluation can establish a negative result. A candidate with unresolved financial integrity or confidentiality defects cannot be recommended for live use.

<a id="phase-06"></a>
## 10. Phase 06 — Pilot readiness and release decision

**Entry:** Phase 05 report and identified decision owners. **Lead:** project owner with institutional, treasury and technical reviewers. **Deliverable:** an explicit decision and rehearsed recovery procedure.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 06A · Authority | 05F | Document proposed organization, collection purpose, account custodian, reporting duties, permitted data, retention and support contacts | Every live responsibility has confirmed evidence or a named gap. Missing authority produces a hold for the affected activity. |
| 06B · External verification | 06A and specific access authorization | Verify selected provider, Loyverse store scope and fees using the permitted test arrangement. Compare with independent source reports. | Record what ran, which channels were checked, and all differences. Unavailable merchant checks stay explicitly unverified. |
| 06C · Recovery rehearsal | 05E and release candidate | Dry-run migration, backup, restore, access revocation, sync pause and catch-up on a disposable environment | Compare pre/post counts and totals per organization. Reconcile events that occurred after the backup. Demonstrate that replay causes no new charge. |
| 06D · Operations | 06A–C | Prepare collector and treasurer instructions, incident contacts, outage procedure, training tasks and stop conditions | A second operator can suspend an affected channel, preserve evidence, reconcile manual work and resume without duplicate posting. |
| 06E · Decision record | 06D | Record hold, revise or recommend a limited pilot with scope, owner, conditions, review date and rollback triggers | Every blocker has an owner and resolution condition. A recommendation grants no permission to deploy, sign up or collect money. |

**Stop conditions for a future pilot:** unexplained duplicate posting, cross-organization disclosure, incorrect merchant routing, lost audit history or inability to establish current coverage. Suspend the affected action, preserve identifiers, reconcile against independent records and obtain a recorded restart decision.

**Exit:** archive the decision and recovery results. If a pilot is held, subsequent synthetic extension work may continue under the approved plan. A blocked recovery rehearsal remains an engineering issue. Keep publication, production migration and actual payment authorization separate.

<a id="phase-07"></a>
## 11. Phase 07 — Attendance and organization clearance

**Entry:** Phase 06 decision recorded, term-aware membership, approved events and balance service. **Lead:** membership lead. **Deliverable:** explainable organization-level status derived from attendance and authorized obligations.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 07A · Alienista boundary | 06E and 00D | Compare direct integration, import and native implementation. Map event, membership, term, source reference and correction ownership. | Choose one authoritative writer per record type. Unmapped identities stay under review. Document migration and rollback. |
| 07B · Attendance | 07A and 03D | Check registration, record attendance, support duplicate and delayed capture, and show operator feedback | Duplicate scans and replayed offline rows produce one valid attendance outcome. Wrong organization, event and term are rejected. |
| 07C · Corrections | 07B | Record reasoned amendments, reviewer authority and disputed attendance | Correct one member without changing another. Preserve the original observation and replay the status calculation. |
| 07D · Clearance | 07C and 01D | Evaluate versioned organization rules against participation and balances. Show evidence, pending reviews and appeal route. | A corrected attendance changes only the affected requirement. A disputed payment stays pending. No university-wide status is issued. |

**Exit:** reconcile event rosters with accepted attendance, show before/after reasons for each affected member, and record remaining policy questions. Recheck the Phase 04 turnover manifest for open appeals.

<a id="phase-08"></a>
## 12. Phase 08 — Merchandise, inventory and pickup

**Entry:** Phase 07 handoff and the Phase 02 Loyverse receipt and tender interfaces. **Lead:** merchandise lead. **Deliverable:** orders and inventory that remain consistent when payment, payout and physical pickup occur at different times.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 08A · Catalog | 07D and 02C | Map organization products, variants and effective prices to existing POS line references. Choose one stock authority per item. | Two sizes map separately. An unmapped variant appears for review without losing the financial record or guessing a product. |
| 08B · Reservation | 08A | Add orders, reservations, expiry and stock movements. Define on-hand and available quantities. | Two concurrent buyers request the last shirt. Only one reservation succeeds. Expiry releases it once. |
| 08C · Match sale | 08B and 02D | Link order lines to imported sales or web payments. Use the existing source keys and payment service. | Reimporting a receipt produces no extra order, posting or stock movement. A paid order can be unclaimed and unsettled. |
| 08D · Claim and return | 08C | Record authorized pickup, partial claim, return condition and separate refund request | Repeated pickup cannot issue a second item. A refund does not imply stock was returned. A damaged return stays unavailable. |
| 08E · Physical count | 08D and 04D | Reconcile opening stock, receipts, issues, returns and approved adjustments. Transfer unclaimed items. | Starting with 10 shirts, reserving 2 leaves 10 on hand and 8 available. Claiming 1 leaves 9 on hand, 1 reserved and 8 available. |

**Exit:** show the order, payment, settlement, stock and pickup histories side by side for one sale and one return. Compare to an independent count. Keep one Loyverse importer. Catalog or stock write-back requires a separate design and authorization.

<a id="phase-09"></a>
## 13. Phase 09 — Property, subscriptions and custody

**Entry:** Phase 08 handoff, organization ownership and term transfer. **Lead:** property custodian. **Deliverable:** auditable responsibility for durable assets and digital services.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 09A · Asset register | 08E | Separate durable property from sale stock. Register tag, owning organization, condition, location and evidence reference. | Duplicate tags within the organization are rejected. Assigning property does not change merchandise quantity. |
| 09B · Custody | 09A | Check out, return, transfer and report damage or loss with actor and date | Two officers cannot hold the same exclusive assignment. A rejected handover leaves the last valid custodian visible. |
| 09C · Digital services | 09A | Register service, responsible role, renewal date, approved cost metadata and escalation contact | Show upcoming, overdue and unassigned renewals. Store no passwords, card details or access tokens. No automatic purchase occurs. |
| 09D · Continuity | 09B–C and 04D | Extend the manifest with outstanding loans, missing items and service responsibilities | On term change the incoming officer sees outstanding work. Lost assets remain unresolved. Former access is removed and history stays attributable. |

**Exit:** reconcile the register against an independent synthetic inventory, transfer a loan and a renewal, and preserve exceptions with named owners. Update turnover guidance.

<a id="phase-10"></a>
## 14. Phase 10 — Optional read-only ecosystem integrations

**Entry:** Phase 09 handoff, service authorization tests and a documented consumer need. **Lead:** integration lead. **Deliverable:** a narrowly scoped read-only interface for approved Bintanong or Binturungan use cases.

| Step | Needs | Work and deliverable | Acceptance evidence |
|---|---|---|---|
| 10A · Consumer contract | 09D | Identify allowed questions, fields, freshness, identity propagation and consent for each consumer | Map each query to an existing authorized operation. Exclude raw ledgers, arbitrary SQL and mutation tools. |
| 10B · Read service | 10A | Expose minimal current status or submitted-version summaries through a read-only MCP interface | The same user receives no additional record or field through the assistant. Unknown identity and expired authority deny access. |
| 10C · Isolation and failure | 10B | Verify organization switching, cache separation, revoked grants, timeouts and unavailable sources | A prior user's answer cannot appear for another. Stale data is identified. An outage cannot interrupt checkout, reporting or turnover. |
| 10D · Consumer rehearsal | 10C | Run separate synthetic scenarios for each selected client, including attempts to change a balance or expose an underlying receipt | No record changes. The recipient sees only its submitted version. Capture allowed fields, denied cases and observed limits per client. |

**Exit:** record a separate adoption decision per consumer, preserve direct-service comparison tests and document how to disable each connector independently. If no justified use exists, record a deferral without claiming an implemented integration.

## 15. Cross-phase verification and recovery

### 15.1 Regression matrix

| ID | Scenario | First coverage | Rerun when |
|---|---|---|---|
| ORG-01 | Same person belongs to A and B with different roles | 01C | New view, export, job or consumer |
| PAY-01 | Timeout after commit, repeated confirmation and simultaneous submit | 01E–F | Payment, receipt or retry change |
| PAY-02 | Unknown amount, mismatched currency, account or reference | 01F | Provider contract or normalization change |
| POS-01 | Interrupted page, overlap, stale update, identical number in another merchant | 02C | Import, mapping or credential change |
| POS-02 | Web and POS observe the same mixed-channel collection | 02D | Matching, order or payment change |
| FIN-01 | Independent ₱430 collection, ₱10 shortage and ₱245 payout | 02H | Reconciliation, report, refund or migration |
| ACT-01 | Reviewer receives the submitted version only | 03B | Review, attachment or permission change |
| REP-01 | CSG sees delivered version, no underlying source or private counts | 04C | Report, file, search or assistant change |
| TERM-01 | Late sync and unresolved item arrive across a term boundary | 04E | Appointment, transfer or job change |
| REC-01 | Restore a backup and replay subsequent evidence exactly once | 06C | Schema, queue or release change |
| EXT-01 | Attendance correction, final stock reservation, loan transfer and assistant denial | 07–10 as added | Corresponding extension or shared service change |

For each run save the case ID, fixture revision, preconditions, actor, operation, expected records, actual records, user-visible outcome, duration where relevant, pass or fail and evidence location. Include positive controls for denials. A system that denies everything cannot pass.

### 15.2 Migration, interruption and rollback

1. Inventory affected tables, callers, views, reports, jobs and downstream consumers. Capture per-organization counts, outstanding amounts, net allocations and unresolved cases.
2. Expand the schema before changing consumers. Rehearse backfill on a disposable copy with duplicate, missing and legacy rows. Keep unknown values explicit.
3. Compare pre/post totals and record lineage. Pause rollout on unexplained changes. Document the last reversible step and the compatible application revision.
4. On recovery, suspend affected writers, restore the verified state and replay later evidence through the same idempotent services. Compare against external records before reopening. Database restoration cannot reverse an external payment.
5. Verify earlier snapshots, actor history and access after recovery. Preserve failed-run evidence and document any manual reconciliation remaining.

### 15.3 Screen acceptance

For every user-facing increment, test keyboard-only completion, visible focus, labeled controls, pending and error announcements, readable currency and dates, narrow screens and a recoverable empty state. Test slow responses, repeated clicks, back navigation and refresh. Confirm that unauthorized data is absent from responses and downloads. Capture screenshots only with synthetic data.

## 16. Decisions to close at implementation time

| By | Question and decision owner | Safe work while unresolved |
|---|---|---|
| 00E | Research lead and adviser confirm objectives, source permissions, instruments and study boundaries | Draft synthetic workflows and clearly label assumptions |
| 01A | Engineering lead selects supported stack, identity model, deployment topology and restore process | Run local compatibility comparison before committing to hosting |
| 01D | Treasury owner defines charge approval, partial payments, overpayments, refunds and receipt terminology | Use exact full payments, review exceptional amounts and label test acknowledgments |
| 02A | Merchant owner confirms Loyverse account entitlement, store partition, tender mapping and permitted data | Run HTTP fixtures against the documented contract |
| 02E | Treasurer defines drawer responsibility, reporting cutoff, opening float, refund basis and fee treatment | Use independently calculated examples with explicit assumptions |
| 03B | Activities authority identifies reviewers, delegations and required attachments | Use synthetic role assignments and version-specific grants |
| 04A | Report owner identifies permitted fields, submission recipients, term cutover and retention | Use minimal snapshots and test explicit denials |
| 05A | Evaluation reviewer agrees sample, workload, targets and exclusions | Dry-run the protocol without claiming study outcomes |
| 06A | Institution and merchant decide authority, custody, support and permitted pilot size | Produce a hold record where evidence is missing |
| 07–10 | Respective owners confirm attendance rules, stock authority, asset policy and assistant access | Keep each extension isolated until its own review |

## 17. Phase records and definition of done

Use the repository's [phase artifact contract](https://github.com/Hawksprey420/Project-Catalina/blob/efd71253d2c33b57ed0363c4a402d5e78e656519/.agents/skills/catalina-phase-handoff/references/artifact-contract.md) for each numbered phase. The master document describes intent. It does not activate a phase.

| Record | Content and timing |
|---|---|
| plans/INDEX.md | Master link, active plan and checkpoint, last final handoff, next permitted number and ledger |
| `plans/phase-NN-<slug>-plan.md` | Before work, copy only that phase's goal, dependencies, interfaces, constraints, checks and exit gate using required frontmatter |
| plans/phase-NN-checkpoint.md | During work, increment sequence and record repository state, evidence, selected versions, risks, decisions, next action and what to avoid repeating |
| plans/phase-NN-handoff.md | At close, identify verified revision, exit evidence, unresolved risk, deviations and next prerequisite. A blocked handoff gives a recovery condition. |

Use the actual artifact filenames with a two-digit number and descriptive slug. Preserve prior records. A later prepared plan cannot bypass an unfinished handoff. If a later discovery changes an earlier contract, retain the old record and link the correction, regression and revised evidence.

Run the existing repository checks from its root in PowerShell.

~~~powershell
python -m unittest discover -s .agents/skills/catalina-phase-handoff/tests
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py validate --repo .
~~~

These checks validate handoff tooling and state. Select application commands from the eventual project manifests. Keep tooling checks, automated application tests, browser evidence, merchant observations and release approval distinct.

### Definition of done for each phase

- All required subphase outputs exist and have traceable evidence. Document deferred optional items and their impact.
- Demonstrate the intended use, a denied actor, a relevant failure and the recovery path. Compare material totals and sensitive decisions with an independent reference.
- Check the integrated revision and update affected contracts, diagrams, manuscript sections and guidance. Preserve failed cases alongside reruns.
- Name the state accurately, such as proposed, implemented, locally verified, externally verified, approved or deployed. Do not imply advancement when a required gate is blocked.
- Leave one next action, an owner and a recovery condition for any blocker. The final handoff and index must agree.

## 18. First research iteration

Start 00A with the August outline, September blueprint, manuscript drafts, current repository instructions and this plan. Create the decision register and record the owner-directed Phase 02 change. Then prepare the two-organization fixtures and §6.5 worksheet before selecting a stack. The first review should be able to answer three questions.

1. Who is allowed to create, acknowledge, correct and receive each record?
2. Which source distinguishes a booth sale from a confirmed payment and a later settlement?
3. Can an independent reader reconstruct the ₱10 shortage and identify who inherits it?

If any answer depends on an unverified policy, name the decision owner and retain a synthetic example. Begin Phase 01 only after the numbered Phase 00 baseline handoff.
