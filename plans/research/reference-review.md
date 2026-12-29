# 00D · Reference review

29 December 2026. Read-only local inspection. No predecessor application, hosted migration, payment or test suite ran. Paths below are relative to each repository. All decisions concern behavior and test design. No source code is imported.

## MoneyMo · main b7dda17, clean

- The 2025 paper's Chapter I describes collection and receipt tracking. In the checkout, public/admin/scanner/index.php:54,180 routes the item form to logic/payment.php. That handler reads session identity, looks up the student, reads an inventory count and control prefix, then begins a transaction at line 52. Lines 86–101 insert inventory rows, reduce stock, increment sale counts and commit. Later receipt and email work uses stored items.
- A transaction groups writes. It does not prove that repeating a completed request is harmless. The inspected route did not establish a durable retry identity. No database deployment or concurrent replay was tested.
- public/admin/collection/index.php:968 calls logic/get_receipts.php, which checks a session token and builds a date-filtered query. public/user/index.php:58–92 uses the authenticated user ID and includes receipt_modal.php. The member filter does not establish organization-level isolation.
- **Adapt** the member receipt lookup. **Reimplement** financial posting independently of stock. PAY-01 retries after commit. ORG-01 tests the same member across A and B. Phase 08 must issue stock only once. The local LICENSE says MIT. Review attribution and third-party scope before any later copying.

## Alienista · feat/complete-attendance-sprint, 7f1cc9b plus local changes

- Committed migration 20260822020500_phase3_offline_replay_integrity.sql:3–5 makes a non-null client scan ID unique within an organization. This leaves missing IDs outside that guarantee. The modified app/src/lib/actions/attendance.ts and app/tests/unit/attendance-action.test.ts:90–136 cover duplicate handling and original scan time. These are test definitions, not observed passes.
- The local student-attendance-dialog.tsx calls attendance-admin.ts, which guards the admin role and calls correct_attendance_record. Untracked migration 20261112063211, lines 39–74, locks scoped records, checks the event term, invalidates affected draft assessments and writes correction history. Local attendance-admin.test.ts:26–34 checks RPC arguments. These paths are absent from the base revision or modified locally. SHA-256 prefixes for attendance-admin.ts and attendance.ts are D14D3FC33C6D and 73B729977AB7.
- **Adapt** scoped replay and before/after audit logic. **Reimplement** financial corrections as linked entries rather than deleting original postings. Require payment identity in addition to delivery identity. TERM-01 rechecks appointments on late evidence. PAY-01 tests two different deliveries for one payment. Defer native attendance integration to 07.

## DentaStream · main b8c76b3, clean, behind local tracking reference by one

- Under dentastream/src, PatientBillingPage.tsx:63 calls PaymentService.createPayMongoCheckout. Admin BillingPage.tsx:86–106 inserts a paid transaction, logs an insert error and still calls ReceiptService.issue. ReceiptService.ts:23–26 delegates to pay_invoice. In supabase, 05_payments.sql defines transaction status and role policies. functions/paymongo-webhook/index.ts separately handles a paid event and writes transaction, invoice and receipt state.
- The inspected admin control flow allows a receipt attempt after an insert error. Final database effects depend on the RPC and constraints. No runtime failure is asserted. **Adapt** the service separation and **reimplement** the posting boundary. PAY-02 injects a failed insert, expects no success receipt, then tests recovery and duplicate notifications.

## Loyverse · documented API only

Use SRC-05 list and detail reads. Bind a stable merchant and store to one organization for the occurrence time. Preserve revision time for sync and link refunds to the original. Repeated pages and rotated credentials must not change totals. Unmapped stores, ambiguous free text or conflicting revisions go to review. Defer write-back and live account tests. POS-01 and POS-02 verify replay, overlap and independent digital confirmation.
