# 00C · Process and data boundaries

## Documented process lanes

These lanes reconstruct the dated texts in [the register](sources.md). No campus workflow was observed. Unknown steps need confirmation before any real use.

| Flow | Organization | Reviewer or governing body | Evidence gap |
|---|---|---|---|
| WF-ORG | Applicant supplies revalidation documents | SCOA clearance accompanies financial report in SRC-01 | Current accreditor, term dates and issuance process |
| WF-COLLECT | Accredited and revalidated organization proposes dues | Increase involves plebiscite and USG confirmation, SRC-01a | Charge schedule, collector authority, receipt format |
| WF-CLOSE | Collection and tender records | Treasurer or audit procedure unknown | Drawer count, refund, settlement and reopening procedure |
| WF-ACT | Organization requests facilities use | Adviser and coordinator endorse permit under SRC-01b | Current routing and separate charge permissions |
| WF-REPORT | College body prepares periodic financial report | Committee and legislative review, USG consolidation under SRC-02 | Approved fields, signers, due dates and channel |
| WF-TERM | Outgoing body has semester reporting duties | Incoming acknowledgment unknown | Transfer dates, vacancy handling and retention |

## Proposed synthetic lanes

| Flow | Initiator and evidence | Service transition | Authorized outcome | Denial and recovery |
|---|---|---|---|---|
| WF-ORG | Officer submits request, platform reviewer checks recognition evidence | Requested → approved → term appointment | Authorized administrator assigns members and roles | Duplicate approval reuses organization. Platform reviewer has no financial grant. Recheck expiry on every operation. |
| WF-COLLECT | Authorized fee officer issues a versioned ₱150 charge to A member | Eligible membership + valid authority → obligation. Collector counts cash or service validates digital evidence → posting → allocation | Member sees own acknowledgment once | Unknown rate, increase without evidence, expired appointment or B identity cannot post. Treasurer reviews late competing payments. |
| WF-CLOSE | Bound importer submits tender evidence and operator submits count | Link once → compare each channel → match or open exception | A treasurer sees independent cash and payout differences | Unmapped store held for review. Recover failed sync from last complete window. Correction requires actor, reason and original reference. |
| WF-ACT | Officer submits a version with permit evidence | Assigned reviewer requests revision or approves that version | Approved event can reference a separately authorized fee | Another reviewer cannot open it. Reject stale decision. Resubmit a new version. |
| WF-REPORT | Treasurer selects period and permitted files | Freeze version → deliver to named recipient → acknowledge | CSG reads only addressed version | USG, unrelated B and unassigned staff cannot read. Correction creates a new version and separate delivery. |
| WF-TERM | Outgoing treasurer lists open work | Verify effective appointment → transfer case responsibility → expire old grant | Incoming treasurer acknowledges individual cases | No successor means restricted review. Former officer loses jobs and links. Late items retain original source period. |

## Conceptual ERD

~~~mermaid
erDiagram
  ORGANIZATION ||--o{ MEMBERSHIP : owns
  PERSON ||--o{ MEMBERSHIP : holds
  MEMBERSHIP ||--o{ APPOINTMENT : receives
  TERM ||--o{ APPOINTMENT : bounds
  ORGANIZATION ||--o{ CHARGE_VERSION : authorizes
  CHARGE_VERSION ||--o{ OBLIGATION : defines
  MEMBERSHIP ||--o{ OBLIGATION : owes
  OBLIGATION ||--o{ ATTEMPT : starts
  OBLIGATION ||--o{ ALLOCATION : receives
  POSTING ||--o{ ALLOCATION : funds
  POSTING ||--o| RECEIPT : acknowledges
  ORGANIZATION ||--o{ POSTING : owns
  POS_OBSERVATION ||--o{ TENDER : describes
  TENDER ||--o{ MATCH : supports
  POSTING ||--o{ MATCH : reconciles
  SETTLEMENT o|--o{ MATCH : groups
  ORGANIZATION ||--o{ VERSION : freezes
  VERSION ||--o{ SUBMISSION : delivers
  ORGANIZATION ||--o{ TURNOVER : records
  TURNOVER ||--o{ OPEN_CASE : transfers
~~~

## Field and permission contract

| Fields | Truth and scope | Unknown or conflicting value |
|---|---|---|
| organization, membership, term, appointment | Server-resolved identity and local appointments. Start inclusive, end exclusive for fixtures. | Deny the action, including jobs and downloads |
| charge version, period, membership | Treasury approval evidence and one obligation per authorized combination | Unknown is not zero. No implicit rate change. |
| operation key, event ID, payment ID | Separate retry, delivery and underlying payment keys. Scope to organization and provider account. | Conflicting retry goes to review without second allocation |
| merchant, store, receipt number, revision | POS owns observations, Catalina owns postings. Bind store at occurrence. | Quarantine mismatches, preserve prior revision |
| currency, amount, fees, refunds, actual payout | Integer PHP centavos. Operator owns count, provider owns payout evidence. | Preserve unresolved state and avoid float arithmetic |
| occurred, observed, updated, cutoff | Store UTC instants. Synthetic reporting uses Asia/Manila local midnight, end exclusive. | Late arrivals reopen review, never change a frozen report |
| submission, recipient, version, files | Immutable snapshot with explicit recipient grant | Deny lookup, list, totals, search and file access outside grant |
| case, prior owner, successor, reason | Organization retains evidence, term appointment controls action | Leave vacancy visible to restricted reviewers |

Use the same ownership check for each foreign key. A cross-organization grant ends at the delivered version. Do not let a reviewer navigate from a report total to a private receipt.
