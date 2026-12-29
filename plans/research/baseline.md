# Research baseline · 29 December 2026

[Phase plan](../phase-00-research-and-documentation-plan.md) · [Sources](sources.md) · [Workflows](workflows.md) · [Code review](reference-review.md) · [Casebook](acceptance-cases.md) · [Traceability](traceability.md)

## 00A · Version decision

The starting plan is 65da323, following engineering baseline efd7125. The controlled manuscript revision 00A accompanies the September MoneyMo-structure manuscript outside Git. The three September copies match byte for byte. Use the unsuffixed copy as the reference, retaining all originals. The dates below identify local versions, not publication or effective dates. SHA-256 prefixes distinguish files without publishing their locations.

| Source | Version and fingerprint | Decision |
|---|---|---|
| August concept | Aug 5 · 9C3FF9E0F2FE | Historical payments-only starting point |
| White paper outline | Aug 16 · C87CD2D7A02F | Historical QR proposal, no pilot authorization |
| Living architecture blueprint | Sep 3 · EE13A814F898 | Retain organization ownership and event-to-payment flow. Treat provider choices as candidates. |
| MoneyMo-structure manuscript | Sep 3 · 6B03265894CF · three copies | Revise the five-chapter manuscript via the separate 00A supplement. Use the six-part working map in the master. Adviser to confirm final formatting before submission. |

## Rulings and conflicts

- D1 · Owner sequence in master §1. Start with organization and payments together in 01 because a collection needs an authorized owner. Replaces payments-only sequencing.
- D2 · Owner moved Loyverse to 02. Match booth receipts during reconciliation. Phase 08 reuses imported lines for stock and pickup.
- D3 · Deliver report sharing in 04. Design its denial cases now. Reporting obligations do not establish blanket access to another organization's records.
- D4 · Cite the inspected MoneyMo paper as 2025. The 2026 year in the older proposal is unsupported for this edition. See SRC-04.
- D5 · This study uses synthetic policies and role assignments. Check the applicability of institutional texts with the responsible office before using them for actual decisions. No pilot or software result follows from this baseline.

## Review schedule

At each handoff check source versions, affected actors and requirements, open decisions, test outcomes and chapter changes. Preserve old evidence and attach corrections by revision. Research lead owns source maintenance. Treasury and activity owners must resolve operational uncertainties listed in the register before the corresponding real action.

## 00F · Rehearsal and next decision

Gemini Neon High reviewed a synthetic handoff summary separately from the blind calculation. It identified the active collector, denied actors, cash difference, disclosure boundary, successor and missing authorities. The reviewer received no private source or repository access. The ₱245 is an expected payout only, with actual settlement pending independent evidence.

For 01A compare a minimal web application and transactional database using the available supported runtimes. Pin candidate versions, measure fresh setup and restart, seed A and B, test duplicate prevention and role isolation, restore a disposable database and compare scoped counts. Record cost and compatibility before choosing. Start only after the verified handoff and authorization.
