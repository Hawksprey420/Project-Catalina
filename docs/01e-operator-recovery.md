# Phase 01E · Cash Collection Operator Recovery Procedure (PAY-01)

Synthetic local-only procedure for Phase 01E cash collection and payment acknowledgment. All receipts issued here are labeled **Synthetic Payment Acknowledgment (Non-Official Receipt)**.

## 1. Before Collecting Cash

- Confirm you are signed into the correct active organization and assigned an open cash drawer.
- Select the member's open obligation and verify the exact PHP amount due (Phase 01 accepts exact full payment only).
- **Self-collection ban:** A collector cannot post cash against their own dues. Ask another active collector in the same organization to collect it.
- Keep the generated **Operation key** visible until a confirmed acknowledgment number (`ACK-...`) appears.

## 2. Recovery Scenarios

### Lost response or timeout after clicking "Record exact cash"
1. While the request is in flight, the screen shows a pending status banner. Do not generate a new operation key or ask the member to pay twice.
2. If the browser disconnects or times out, **retry with the exact same operation key**.
   - If the original transaction committed, the server returns the original posting, allocation, and acknowledgment (`idempotent: true`) with zero duplicate posting and the member's balance at `₱0.00`.
   - If the original transaction rolled back before commit, the retry posts the payment once.
3. Alternatively, reload `/cash` and check the **Acknowledgments** table to retrieve the committed receipt link.

### Double click or competing collector attempt
- Clicking twice with the same operation key returns the single original acknowledgment.
- Two collectors submitting different operation keys against the same obligation are serialized at the database boundary (`pg_advisory_xact_lock` + `UNIQUE (org_id, obligation_id)`). Exactly one succeeds; the second receives `409 CONFLICT` because the obligation is already settled, with zero duplicate allocation or receipt.

### Conflicting retry with a reused operation key
- Reusing an existing operation key with a different obligation, drawer, amount, or currency is rejected with `409 CONFLICT` and recorded in `collection_review_items` (`reason_code: conflicting_retry`) for active treasurer review. The original posting and receipt remain untouched.

### Failure before allocation (database error / rollback)
- Posting, allocation, acknowledgment, and audit event commit atomically in one transaction. A failure between posting and allocation rolls back the entire unit, leaving `₱150.00` due and zero receipt. After the fault clears, retrying succeeds once.

### Print failure
- Opening or printing `/receipts/[receiptId]` is strictly read-only and never modifies postings, allocations, balances, or receipt numbers.
- If the browser printer fails or printing is canceled, show the error notice and reopen `/receipts/[receiptId]` from `/cash` or `/dues` to print again safely.

## 3. Why Drawers Stay `uncounted` in Phase 01E

- Every recorded cash payment acknowledges receipt from the member, not a verified drawer count or bank/treasury deposit.
- Drawers stay `count_status: uncounted` and postings stay `reconciliation_status: pending_phase_02`.
- Drawer count, shortage/overage handling, refunds, and settlement are deferred to Phase 02.
