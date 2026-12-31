# Phase 01C · Authorization and Isolation Matrix

Synthetic local-only specification for Phase 01C (`phase-01-organization-payments`), derived from `plans/research/workflows.md` (WF-ORG, WF-COLLECT), `plans/research/acceptance-cases.md` (ORG-01), and `plans/phase-01-organization-and-payments-plan.md` §5 `01C`.

**Trust boundary:** Client-supplied organization IDs (`orgId` path param, body field, or `catalina_active_org` cookie) are selectors only. Every protected read and write resolves the authenticated session, person record, active organization membership, term-bounded appointment at server-resolved `now`, and requested action inside PostgreSQL under the non-owner `catalina_runtime` role with `FORCE ROW LEVEL SECURITY`.

**No inherited financial permissions:** `platform_reviewer`, `activity_reviewer`, and future `report_recipient` roles carry zero automatic membership, officer roster, collection, fee, export, or treasury permissions.

**Term boundary:** Synthetic terms are half-open intervals `[starts_at, ends_at)` evaluated against UTC instants (`2027-07-01 00:00 Asia/Manila` = `2027-06-30T16:00:00.000Z`). An `inactive` membership nullifies even an unexpired appointment row.

---

## 1. Action-by-Role Matrix (WF-ORG and WF-COLLECT)

Legend: **ALLOW** (within own active org and term only), **OWN** (own record only), **DENY** (HTTP `403`, zero foreign rows/counts/mutations, uniform message), **AUTH** (HTTP `401`), **DEFERRED** (implemented and tested in `01D-01F` or later phases).

| Action | Surface | unauthenticated | platform_reviewer | member | org_admin | treasurer | collector | fee_officer | activity_reviewer | inactive_member | expired_officer | report_recipient (future) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `request:submit` | WF-ORG | AUTH | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW |
| `request:list` | WF-ORG | AUTH | ALLOW (all) | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN |
| `request:decide` | WF-ORG | AUTH | ALLOW (no self-decision) | DENY | DENY | DENY | DENY | DENY | DENY | DENY | DENY | DENY |
| `session:context` | Self-service | AUTH | OWN | OWN | OWN | OWN | OWN | OWN | OWN | OWN (no org) | OWN (member only) | OWN |
| `session:switch_org` | Self-service | AUTH | DENY (no membership) | ALLOW (active orgs) | ALLOW (active orgs) | ALLOW (active orgs) | ALLOW (active orgs) | ALLOW (active orgs) | ALLOW (active orgs) | DENY | ALLOW (active orgs) | DENY (no membership) |
| `org:view_self` | Member self-service | AUTH | DENY | OWN | OWN+ | OWN+ | OWN+ | OWN+ | OWN | DENY | OWN (member only) | DENY |
| `org:view_roster` | Officer roster | AUTH | DENY | DENY | ALLOW | ALLOW | ALLOW | ALLOW | DENY | DENY | DENY | DENY |
| `org:search_roster` | Search / autocomplete | AUTH | DENY | DENY | ALLOW | ALLOW | ALLOW | ALLOW | DENY | DENY | DENY | DENY |
| `org:manage_memberships` | Admin decision | AUTH | DENY | DENY | ALLOW | DENY | DENY | DENY | DENY | DENY | DENY | DENY |
| `org:manage_terms` | Admin decision | AUTH | DENY | DENY | ALLOW | DENY | DENY | DENY | DENY | DENY | DENY | DENY |
| `org:manage_appointments` | Admin decision | AUTH | DENY | DENY | ALLOW | DENY | DENY | DENY | DENY | DENY | DENY | DENY |
| `org:export_treasury` | Download (ORG-01) | AUTH | DENY | DENY | DENY | ALLOW | DENY | DENY | DENY | DENY | DENY | DENY |
| `fee:issue` | WF-COLLECT (01D) | AUTH | DENY | DENY | DENY | DENY | DENY | DEFERRED | DENY | DENY | DENY | DENY |
| `dues:view_self` | Member self-service (01D) | AUTH | DENY | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DENY | DEFERRED (OWN) | DENY |
| `collection:post_cash` | WF-COLLECT (01E) | AUTH | DENY | DENY | DENY | DENY | DEFERRED (no self-collect) | DENY | DENY | DENY | DENY | DENY |
| `receipt:view_self` | Member self-service (01E) | AUTH | DENY | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (OWN) | DENY | DEFERRED (OWN) | DENY |
| `receipt:view_org` | Collections (01E) | AUTH | DENY | DENY | DENY | DEFERRED | DEFERRED | DENY | DENY | DENY | DENY | DENY |
| `print:receipt` | Print (01E) | AUTH | DENY | DEFERRED (OWN) | DEFERRED (OWN) | DEFERRED (org) | DEFERRED (org) | DEFERRED (OWN) | DEFERRED (OWN) | DENY | DEFERRED (OWN) | DENY |
| `review:triage` | Review / exceptions (01E-F) | AUTH | DENY | DENY | DENY | DEFERRED | DENY | DENY | DENY | DENY | DENY | DENY |

Notes on `org:view_self`:
- Returns the organization header (`id`, `name`, `status`, `approved_request_id`, `created_at`), `effectiveRoles`, `allowedActions`, `viewScope: 'member_self'`, current `treasurerStatus` (`assigned` / `vacant`) and `activeTreasurerPersonId` via `public.get_active_org_treasurer_person_id(orgId)`, `terms`, and ONLY the viewer's own membership row and own appointments. Peer emails, peer roster rows, and aggregate roster totals (`totals: null`) are withheld.
- Officers holding an active `org_admin`, `treasurer`, `collector`, or `fee_officer` appointment receive `viewScope: 'officer_roster'`, full scoped org roster, scoped member counts (`totals`), and `org:search_roster`.

---

## 2. Self-Dues Policy

- **Ordinary member on own dues:** Read-only self-service only (view own obligation, allocations, balance, period, pending review in `01D`; initiate simulated QR checkout in `01F`; retrieve/print own receipt in `01E`). May never waive, modify approved rates, self-post cash, or read another member's dues.
- **`collector` on own dues:** **DENIED** self-collection (`collector_person_id <> obligor_person_id` enforced in `01E`) to prevent self-receipting fraud. Must have another active collector record the payment.
- **`fee_officer` on own dues:** Receives own dues strictly through the same uniform org-wide authorized fee batch (`01D`). May never exempt themselves or alter an approved rate version.
- **`treasurer` on own dues:** May not self-approve refunds, waivers, or write-offs against their own obligation without separate authority (Phase 02).

---

## 3. Caching, Downloads, and Print Policy

- All authenticated, session, organization, search, and export JSON/CSV endpoints set:
  - `Cache-Control: no-store, private, max-age=0`
  - `Vary: Cookie`
- CSV exports neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) and quote fields per RFC 4180.
- Print views (introduced in `01E`) are read-only and enforce the exact same authorization scope as the underlying receipt record.
- On organization switch or `401`/`403` denial (for example, term expiry in an open tab), client UI clears privileged form drafts, search results, errors, and cached workspace state immediately, drops stale out-of-order fetch responses, re-fetches `/api/session/context`, and announces the denial via `role="alert"`.

---

## 4. Database Roles Exercised

| PostgreSQL Role | Attributes | Used By | Purpose |
|---|---|---|---|
| `catalina_runtime` | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT`; owns `0` tables in `public` | Next.js runtime, API routes, `tests/01a.test.ts`, `tests/01b.test.ts`, `tests/01c.test.ts`, `tests/acceptance/*.test.ts` | All application queries and authorization enforcement under `FORCE ROW LEVEL SECURITY` with transaction-local `set_config(..., true)`. |
| `catalina_migrator` | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT`; owns schema objects | `scripts/db-ops.ts`, `scripts/seed-01b.ts`, `scripts/seed-01c.ts`, test fixture setup/inspection only | Schema migrations, disposable seed inserts, and independent post-test row verification. Never used by the Next.js server. |
| `PGUSER_ADMIN` (`postgres` / admin) | Superuser / bootstrap role | `scripts/db-ops.ts` (`bootstrap`, `reset`, `backup-restore`) | Disposable DB creation/drop and `pg_dump`/`psql` rehearsal only. Never exposed to runtime or browser. |

**Oracle hardening (`0003_authorization_isolation.sql`):** Every `SECURITY DEFINER` RLS helper pins `SET search_path = public, pg_temp` and binds caller/scope arguments to transaction-local session GUCs (`app.person_id`, `app.org_id`, `app.now`). Under `catalina_runtime`, probing another actor's membership, admin status, or platform reviewer flag returns `false` or `NULL`.

---

## 5. Deferred Surfaces and Future Tests (Not Yet Implemented)

None of the deferred surfaces below are claimed as passing in `01C`. Each will receive dedicated paired allow/deny tests in its own iteration.

| Surface / Action | Target Iteration | Planned Future Tests |
|---|---|---|
| `fee:issue`, `dues:view_self` | `01D` | Authorized fee officer vs collector/member/foreign officer issuance; blank/zero/negative/excess-precision/wrong-currency rejections; uniform self-dues batch rule; member self-only obligation read. |
| `collection:post_cash`, `receipt:view_self`, `receipt:view_org`, `print:receipt` | `01E` | Exact cash posting by active collector; self-collection ban (`collector_person_id <> obligor_person_id`); foreign collector D and unrelated member receipt denial; read-only print scope; `no-store` receipt headers. |
| Simulated QR checkout, evidence ingestion, `review:triage` | `01F` | Unverified return leaves ₱150 due; mismatched org/merchant/amount/currency goes to scoped review; late/duplicate event triage restricted to active treasurer; vacancy restricted review. |
| POS ingestion, drawer close, refunds, corrections | Phase 02 | Scoped store binding, FIN-01 isolation, no cross-merchant receipt substitution, no self-approved treasurer refund. |
| Activity applications (`ACT-01`) | Phase 03 | Assigned `activity_reviewer` vs unassigned reviewer `S`; zero financial permission bleed from `activity_reviewer`. |
| Report delivery (`REP-01`) and term turnover (`TERM-01`) | Phase 04 | CSG vs USG/B isolation; report recipient cannot navigate from totals to private receipts; former officer denied delayed jobs after cutoff. |
