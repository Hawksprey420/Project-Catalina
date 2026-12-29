# 00E · Synthetic acceptance cases

These are expected outcomes. No Catalina application was run. Start each case from a fresh fixture unless explicitly continuing it. Run again swapping A and B, preserving roles. For every denial check both visible output and absence of an unauthorized write.

## Actors and setup

A and B have separate stores, term assignments and records. M belongs to both, is treasurer in A only and an ordinary member in B. C is A's collector, D is B's. F is A's authorized fee officer. R reviews the application, S is unassigned. CSG receives report 1, USG receives nothing. At the synthetic July 1, 2027 local midnight cutoff, M loses treasury access and N succeeds M. An alternate run leaves N unassigned. Keep ordinary membership rights distinct.

| ID and owner | Action or failure | Expected records and visible state | Contrast or recovery |
|---|---|---|---|
| ORG-01 · identity | Switch M from A to B. Repeat approval of A. | One A, B member view only. No treasury controls or balances of others. | Direct export by M as B treasurer denied. Switching back restores authorized A view before expiry. |
| PAY-01 · collections | F issues ₱150 dues. C posts exact cash. Lose response and retry concurrently. | One obligation, one posting, one receipt, ₱0 due and drawer uncounted. | D denied. Reopen stored receipt. A blank rate or unsupported increase cannot create a charge. |
| PAY-02 · collections | Return without confirmation. Inject insert failure on valid event. Retry with two deliveries for the same payment. | Before success the member still owes ₱150 and no success receipt exists. Recovery posts once. | Wrong currency, merchant or reference goes to review. A later distinct payment after cash is visible but unallocated. |
| POS-01 · integration | Interrupt page two, replay page one, receive stale revision and another merchant's A1. | One effective observation per scoped receipt. Incomplete indicator until safe resume. | Reject unbound store. Resume fixed window without crossing tenants. |
| POS-02 · integration | Import existing A1 and split A3. Withhold digital confirmation in a separate run. | No repeat posting. Cash portion counted once. Unverified portion remains expected only. | Verify matching evidence before allocating. Equal amount and time alone cannot identify payer. |
| FIN-01 · treasury | Close the drawer below and replay import. | Same channel totals and one open shortage. Original and approved refund linked. | No automatic adjustment. A verified recount adds a correction and retains the prior close. |
| ACT-01 · activities | Submit application 1 to R. Draft revision 2. | R sees submitted files only. S cannot discover either version. | Reject stale approval after submitting 2. Activity approval alone creates no debt. |
| REP-01 · governance | Deliver report 1 to CSG and amend privately. | CSG reads only delivered bytes and included files. USG and B see nothing. | Check direct retrieval, search, counts, exports and jobs. Explicit second delivery grants only its own version. |
| TERM-01 · governance | Carry FIN-01 over cutoff. Replay former officer session and delayed job. | N inherits the open case and its evidence. M loses privileged access. | Vacancy preserves the case under restricted review. Delayed evidence retains original period. |

## FIN-01 · Hand calculation in PHP

| Observation | Cash | Digital | Interpretation |
|---|---:|---:|---|
| A1 web and POS | 150 | 0 | Same payment |
| A2 QR delivered twice | 0 | 150 | One payment |
| A3 split | 50 | 100 | One sale |
| A4 approved cash refund of A1 | −20 | 0 | One linked adjustment |
| B merchant, same number as A1 | excluded | excluded | Separate ₱150 |
| A net | 180 | 250 | Before fees |

Gross 450 less 20 gives 430. Opening 500 plus net cash 180 gives 680. Count 670 minus 680 gives −10. Verified digital 250 less documented fees 5 gives payout 245. Do not infer whether A4 reopens dues. PAY-01 is a separate run.

Independent review on 29 December 2026 used Gemini Neon High with only synthetic rows and the successor rule, without target totals. It reproduced 450, 180, 250, 430, 680, −10 and 245 and assigned the open case to the incoming treasurer. This is an arithmetic cross-check, not human participation. Counting A1 twice inflates cash by 150. Omitting A4 inflates it by 20. Substituting B's equal-value receipt can preserve totals, so compare merchant and posting identity too.
