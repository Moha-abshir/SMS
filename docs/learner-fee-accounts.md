# Parent payments and learner fee accounts

The school policy clarified on 2 December 2026 supersedes the earlier advance-payment workflow. New payments cannot exceed the learner's unpaid fees through the Head Teacher's current term. Historical receipts and credits are retained; no old payment, charge or bill is erased to impose the new rule.

## Current term and balances

The Head Teacher's configured academic year and explicitly current term are authoritative. Exactly one current term must exist in that school year. Payment entry and learner balances display this period without year/term selectors. A term change while a form is open requires refreshing its balances before a new payment can be accepted. Reporting/history can still inspect archived periods.

Learner Balances defaults to one grade (PP1 when available). Its financial columns are current term fees, payments received this term and **total outstanding**. The separate arrears/advance columns are removed. Total outstanding includes earlier unpaid fees and the current term fee, less recorded payments. Statements explain the opening balance, remaining prior/current fees and the terms each receipt settled.

The Head Teacher’s selected term and saved fee structure make current fees payable automatically. The bursar does not generate bills, and there is no “Bill pending” or “posted balance only” payment restriction. Total outstanding includes the current term’s fees and any unpaid earlier charges. Class-specific rates take precedence over education-level rates; missing rates are not guessed. All active learners in active classes are eligible for the Head Teacher-selected current term, even if their admission date is later than its stored end date. Historical views retain admission cutoffs and account-history limits. Parent counts, student lookup and account views share the same eligibility rule.

Internal term-charge records support statements, payment allocation and audits. They are created automatically at term/year changes, fee saves, active admissions/approvals and application startup; recording a payment also creates any missing selected learners’ current charges in the same transaction. Reads remain read-only. Switching terms preserves the departing term’s unpaid fees and applies the new term once. Repeating a switch or synchronization cannot duplicate fees. No unrecorded historical fees are reconstructed from a learner’s current grade.

Saving a current-term fee change updates active learners’ current charges while retaining their paid amounts and waivers. Previous-term charges stay unchanged. A reduction below an existing waiver or an amount already paid requires a reviewed account correction; it cannot silently manufacture an excess payment or refund. Saving future-term rates does not charge them before that term becomes current. Unselected historical terms do not receive guessed charges for later admissions. The explicitly selected current term follows the active-enrolment rule above.

## Parent-first recording

1. In **Record Fee Payment**, search for the linked parent by name or phone. Alternatively, choose **Search for the student instead** and search by student name or KNEC assessment number. Selecting the student fills their linked parent automatically, opens the same family payment modal and shows the selected student first. Both search modes wait for one second without typing before requesting results, and clearing the input cancels a pending search. Siblings remain available. The refreshed family context must still contain that student before any amount can be entered.
2. Selecting the parent opens a modal containing their related children. Parent identity is read-only and validated against each child's primary guardian in the database.
3. Each child shows previous unpaid fees, current fees remaining and total outstanding. Enter separate amounts only for the children being paid for. The preview shows how each amount will settle prior/current fees.
4. Choose Cash or M-Pesa. One completed M-Pesa transaction code can cover the parent payment; it is shared by the separate child receipts and reserved against duplicate use. This is manual receipt recording, not an STK request.
5. Payment date is mandatory. It defaults to today in Africa/Nairobi and can be edited. The API rejects omitted/invalid dates; all child receipts retain the submitted date. Confirm the combined payment. All child entries commit together or none do. Each paid child receives their own numbered printable receipt. Parent-payment totals are not counted again as cash income: reports sum the child receipts once.

Older positive bill balances are allocated first, in academic year/term order. For example, a child owing KES 3,000 from last term and KES 7,000 this term who pays KES 4,000 receives one receipt showing KES 3,000 for the earlier term and KES 1,000 for this term. Their remaining total is KES 6,000. An amount exceeding the learner's total outstanding debt is rejected; another sibling's debt is not used to absorb an excess allocation.

## Carry-forward permission

Fees are due for clearance. An exception requires a recorded Head Teacher decision. From a learner's balance, **Carry-forward** lists their unpaid posted terms. The bursar can request permission, and the Head Teacher can carry the balance forward directly with an optional reason. The Head Teacher approves or rejects bursar requests in **Carry-forward review**, with an optional decision note. Bursars cannot approve, including with old wildcard permissions. Permission is valid through the term following the Head Teacher’s current term at the time of approval; after that it requires another reviewed decision.

Permission does not waive debt, create another charge, move a receipt or count as a payment. Approved amounts are snapshots of the balance the Head Teacher reviewed. A changed balance must be reviewed again. The balance page distinguishes paid accounts from accounts with approved carry-forward. This finance workflow records clearance/deferral status; it does not modify exam marks or automatically prevent entry of exam results.

## Receipts, corrections and safeguards

- The parent payment, its request keys, child receipts, bill allocations, updated bill totals and audit records commit in one transaction.
- Bill locks, amount caps and guardian checks protect against simultaneous payments, overpayments and cross-parent assignments. Database round trips stay constant as siblings are added to a batch; inserts are batched.
- Retrying an uncertain result uses the original key. Changing parent, term, amounts, method or reference requires reviewing history first. The browser journal stores only a fingerprint/key, not private form data. An unresolved payment from the former entry form also requires review.
- Mismatched/missing receipt data cannot silently confirm a payment. The original server result remains recoverable without creating new receipts.
- A Head Teacher-approved reversal restores all bill portions allocated by that child's receipt. Sibling receipts remain unchanged. Reversed receipts retain their allocation history.
- Internal reconciliation and the read-only audit script include allocation rows, while older receipts without allocation rows retain their original bill link. Actual bank/M-Pesa/cash settlement reconciliation remains separate.
- Existing historical overpayments remain visible as historical credits in statements and reduce the account balance. Historical credits cover the oldest positive bill portions before allocating new cash or requesting carry permission. No new excess payment is accepted, and no fictitious refund/transfer is inserted.

## Schema and deployment

The rerunnable finance initializer adds `parent_fee_payments`, `parent_fee_payment_keys`, `fee_payment_allocations` and `fee_deferrals`, and nullable parent/group links on receipts. The payer-name snapshot is widened to retain linked parents' full names. Historical bills/payments are not repriced or reallocated. The existing startup migration completes before the API listens; automatic current-fee catch-up then adds any missing current charges with audit records. This policy change requires no new database tables.

Back up the intended database and run the read-only finance audit before deployment; rerun it afterward. Review any legacy inconsistencies instead of silently repairing them. Include the new tables in backups. CI provisions a separate parent-payment test database so transaction/concurrency checks do not skip.

## Earlier verification — 2 December 2026 (before automatic term fees)

- Root production build passed; the API build was rerun successfully after the historical-statement correction.
- All 46 API checks passed without skips using five separate disposable local databases. Coverage includes simultaneous payments, exact retries, shared sibling M-Pesa references, separate receipts, cross-parent denial, overpayment rejection, stale periods, audit rollback, allocation-aware reversals, optional approval reasons, expiry and historical credit handling.
- All 64 unique browser scenarios passed across the full run and targeted reruns. The full run passed 62 scenarios; two test issues were corrected (a misplaced fixture and an exact-text assumption about the mobile pending-bill label), then the affected scenarios passed. The corrected malformed-receipt and optional Head Teacher decision checks also passed. Viewports included 390, 768 and 1366 pixels; phone, tablet and desktop screenshots were visually inspected. Browser responses are synthetic; PostgreSQL integration tests exercise real transactions.
- The final read-only audit of the disposable parent-payment database reported zero duplicate groups, unlinked payments, inconsistent bills and invalid allocations.
- The additive initializer was exercised on disposable schema copies. The configured development database was not used for mutation tests. No push or deployment was performed.

Student-search follow-up: the production build passed, all 15 parent-payment API checks passed, and all 14 focused browser checks passed without skips. The new checks cover student/KNEC lookup, automatic parent fill-in, selected-child ordering, sibling availability, payment submission at 390/768/1366 px, and rejection of stale family links. The phone screenshot was visually reviewed. This addition requires no database schema changes.

Debounce follow-up: the web production build and six focused browser checks passed. Controlled-clock checks verify that both search modes send no requests during typing, send one request after a full idle second, and cancel a queued search when the input is cleared.

## Automatic term fees — final verification, 2 December 2026

This revision supersedes the earlier manual billing/preview restriction. The bursar can immediately collect the configured current term fee, plus earlier unpaid amounts, without creating bills manually. The Head Teacher alone can select the school term/year, including when an old bursar token contains wildcard permissions.

The root production build passed, followed by an API rebuild after the final backend changes. The complete API run passed all 54 checks without skips, including automatic charges, read-only account queries, Term 1 → Term 2 arrears-first allocation, current-rate changes, historical amount preservation, new admissions, concurrent repeated term selection, audit rollback and concurrent reversal handling. The complete browser run passed all 73 scenarios without skips, including enabled payment inputs without manual billing at 390/768/1366 px. The phone layout was visually inspected.

Read-only audits of the disposable automatic-fee and parent-payment databases both reported zero duplicate groups, unlinked payments, inconsistent bills and invalid allocations. Test mutations were confined to disposable local databases. Startup catch-up will create missing current-term charge records on deployment; existing prior-term debt is retained, and missing historical charges are not guessed. No push or deployment was performed.

## Required dates and family eligibility — 2 December 2026

An inconsistent admission-date cutoff made parent search count an active learner while the payment/account query excluded them from the Head Teacher-selected current term. A read-only check of the configured development dataset found one affected learner/family among 361 learners. The shared eligibility rule removes that cutoff for the explicitly current term, keeps historical admission/history limits, and excludes future-only inactive accounts. No admission dates or parent links were edited. A second read-only check found matching search/context counts for all 231 families; the reported family returned one learner in both queries, with payable current fees.

Payment dates are required by both API paths and the browser. The date defaults to today in Nairobi, remains editable, and is retained on every child receipt. A missing or different receipt date cannot silently confirm a payment. A genuinely changed family with no eligible accounts offers refresh instead of an empty payment form.

Verification: the root production build passed; all 55 API checks and 25 focused browser checks passed without skips. Coverage includes after-term-end admissions, historical exclusion, inactive future-only records, required/invalid dates, receipt-date verification, stale-family retries, parent/student lookup, and Cash/M-Pesa payments at 390/768/1366 px. The required-date phone layout was visually inspected. Financial test writes were confined to disposable local databases; the configured development database was accessed read-only. No schema migration, push or deployment was performed.
