# Phase 01D · Independent Expected Balance Worksheet (PHP Centavos)

All amounts are synthetic exact integers in PHP centavos (`100` centavos = `₱1.00`).
This worksheet establishes expected outcomes independently of application code for `01D` (authorized fees and member balances), following `SRC-01a`, `PAY-01`, and `plans/phase-01-organization-and-payments-plan.md` §4-§6.

## 1. Org A · `AY 2026-2027` (`term_a_2627`, `fam_a_dues`, `cv_a_dues_2627_v1`)

Approved rate: **`15,000` centavos (`₱150.00`)**.
Verified authority facts: `fact_a_acc_2627` (`accreditation`), `fact_a_rev_2627` (`revalidation`), `fact_a_fee_2627` (`fee_approval`).

| Target member | Membership status | Expected outcome | Original charge (centavos) | Allocated (centavos) | Outstanding balance (centavos) | Pending review |
|---|---|---|---:|---:|---:|---:|
| `M` | active | issued | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `N` | active | issued | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `C` | active | issued | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `F` (self-dues) | active | issued (uniform batch) | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `A_ADMIN` | active | issued | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `EXP_COL` | active | issued (member dues independent of expired officer role) | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `ACT_REV` | active | issued | 15,000 | 0 | 15,000 (`₱150.00`) | 0 |
| `INACTIVE_A` | inactive | `skipped_inactive` | 0 (no obligation) | 0 | 0 | 0 |

- Active eligible count: **`7`** (`7 × 15,000 = 105,000` centavos = `₱1,050.00` total org A issued).
- Skipped inactive count: **`1`** (`INACTIVE_A`).
- Repeat batch (same `operationKey`) or fresh batch targeting same `(org_id, family_id, term_id)`: **`0`** new obligations, **`7`** `already_issued`, total remains **`105,000` centavos (`₱1,050.00`)**.

## 2. Fee Revision · Org A `AY 2027-2028` (`term_a_2728`, `cv_a_dues_2728_v2`)

Attempt 1 (unapproved increase): `17,500` centavos (`₱175.00`) without verified `fee_increase_plebiscite` + `fee_increase_usg_confirmation` (or using `fact_a_inc_pleb_2728_pending`) -> **REJECTED** (`0` charge version created, `0` obligations created).

Attempt 2 (approved increase): `17,500` centavos (`₱175.00`) with verified `fact_a_acc_2728`, `fact_a_rev_2728`, `fact_a_fee_2728`, `fact_a_inc_pleb_2728`, `fact_a_inc_usg_2728`.

| Period | Version | Rate (centavos) | Eligible member `M` original | `M` balance |
|---|---|---:|---:|---:|
| `AY 2026-2027` (`term_a_2627`) | `v1` | 15,000 | 15,000 (`₱150.00`, pinned) | 15,000 (`₱150.00`) |
| `AY 2027-2028` (`term_a_2728`) | `v2` | 17,500 | 17,500 (`₱175.00`) | 17,500 (`₱175.00`) |
| **Combined `M` in Org A** | 2 periods | v1 + v2 | **32,500 (`₱325.00`)** | **32,500 (`₱325.00`)** |

Retrying the old `AY 2026-2027` roster after `v2` exists still yields `0` new obligations and leaves `AY 2026-2027` pinned at `15,000` centavos.

## 3. Reversed Symmetry · Org B `AY 2026-2027` (`term_b_2627`, `fam_b_dues`, `cv_b_dues_2627_v1`)

Issued by `FB` at **`15,000` centavos (`₱150.00`)** across Org B active memberships (`M`, `D`, `FB`, `B_ADMIN`, `B_TREAS`, `B_ACT_REV` = `6` active = **`90,000` centavos = `₱900.00`**; `INACTIVE_B` = `1` `skipped_inactive`).

Cross-org isolation:
- `M`'s Org A `GET /api/organizations/A/dues/me` returns only Org A obligation(s) (`15,000` centavos in `2627`).
- `M`'s Org B `GET /api/organizations/B/dues/me` returns `0` before `FB` issues, and only Org B obligation(s) (`15,000` centavos in `2627`) after `FB` issues.

## 4. `01E` / `01F` Allocation & Review Derivation Seam

In `01D`, no payment posting, allocation, or review tables exist yet:
- `allocatedCentavos` is strictly `0` for every issued obligation.
- `pendingReviewCount` is strictly `0`.
- `balanceCentavos = originalAmountCentavos - allocatedCentavos`.
- In `01E` (exact cash) and `01F` (simulated QR), committed allocations reduce `balanceCentavos` from `15,000` to `0` (`status: 'settled'`), while unverified returns or late competing payments increment `pendingReviewCount` without creating negative balances.
