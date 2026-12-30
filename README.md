# Project Catalina

**Student organization operations and financial reporting at Palawan State University**

[First demonstration](#first-demonstration) · [Proposed scope](#proposed-scope) · [Developer setup](#developer-setup) · [Engineering workflow](docs/engineering-workflow.md)

Project Catalina is a proposed platform for PalSU student organizations to manage activities, track collections and merchandise, submit reports, and hand over unfinished work when officers change.

> **Project status** — Proposal and engineering setup. This branch contains contributor guidance and tested handoff tools. A [disposable SQLite comparison](docs/01a-comparison.md) runs locally. The application stack remains undecided and there is no live payment integration. The planned demonstration uses synthetic records only.

## Who can see what?

The University Student Government (USG), college student governments (CSGs), university-wide organizations and college-based organizations would each manage their own records. An officer’s access would depend on their organization, role and term.

For example, if a college-based organization submits a financial report to its CSG, the CSG can read **the version it received**. The organization keeps control of the underlying receipts, student balances and later drafts. The same rule applies when USG receives a report.

## First demonstration

The proposed demo follows two separate cases across simulated organizations.

1. **An activity application.** An officer prepares the application and submits it to a named reviewer. Verify that the reviewer can open the submission while another organization cannot.
2. **A ₱150 collection.** An officer records a payment against a student’s balance. The treasurer matches it to a cash count or provider settlement, records a correction without erasing the original entry, and hands any unresolved discrepancy to the next treasurer.

The ₱150 amount is an example. A live pilot would require separate confirmation of collection authority, account arrangements and provider terms.

## Proposed scope

| Area | What officers would do |
| --- | --- |
| Membership and activities | Assign roles by term, file activity applications and record attendance. |
| Collections and clearance | Track authorized charges, payments, outstanding balances and organization-level clearance. |
| Merchandise and property | Track sales, stock, unclaimed items and custody of durable assets. |
| Digital services | Record subscriptions, renewal dates and responsible officers. |
| Reporting and turnover | Reconcile collections, submit specific report versions and transfer open items with their history. |

### Checkout and reconciliation

Officers would use Catalina’s web checkout or **Loyverse** mobile point of sale at booths. Both would link each sale to the correct organization. Proposed payment channels include cash, merchant QR Ph and cards.

A student can pay for a shirt before claiming it, and the provider can settle the payment later. Catalina would track **payment, settlement and pickup separately** so the treasurer and merchandise officer can each see what remains open.

### Future integrations

A planned read-only Model Context Protocol (MCP) interface would let Bintanong and Binturungan query records within the requesting user’s permissions. This work depends on access-control tests for the underlying services. Core workflows must remain usable when an assistant is offline.

## Developer setup

Use Git and Python 3.10 or newer. The handoff tools use the Python standard library. From a fresh checkout, run the following commands.

```sh
git clone --branch dev-branch https://github.com/Hawksprey420/Project-Catalina.git
cd Project-Catalina
python -m unittest discover -s .agents/skills/catalina-phase-handoff/tests
python .agents/skills/catalina-phase-handoff/scripts/phase_state.py validate --repo .
```

These checks cover the development handoff process. A valid repository can have no active phase. See the [work index](plans/INDEX.md) for the current state.

| Contributor guide | When to use it |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Check project boundaries, data handling and access rules before editing. |
| [Engineering workflow](docs/engineering-workflow.md) | Plan changes, test failure cases, review a diff or prepare a commit. |
| [Local skills](docs/agents/skills.md) | Find guidance for UI, accessibility, database work and handoffs. |

Use synthetic fixtures in tests and screenshots. Keep student records, real receipts, provider exports and credentials out of the repository and public issues.
