# Learner balances and statements

Implemented 2 December 2026 using the approved carry-forward rule. No schema migration or financial data rewrite is required.

## What the bursar sees

Learner Balances and Outstanding Fees share one filter panel: academic year, configured term, one grade, learner/guardian search and optional outstanding-amount range. PP1 is selected when available, otherwise the first configured grade. Desktop uses a compact table; phones and tablets use learner cards. The redundant export/print/refresh toolbar and onscreen school letterhead are removed.

The statement uses the same account calculation, with a compact learner header, financial breakdown, chronological ledger and expandable explanation of earlier balances. School branding is retained only when printing the statement.

## Account calculation

| Column | Meaning |
| --- | --- |
| Expected term fee | Saved bill net amount. For an eligible unbilled learner in the configured current academic year, the saved applicable rate is a clearly labelled **Bill pending** preview. |
| Arrears brought forward | Earlier posted charges exceeding earlier unreversed receipts. |
| Advance brought forward | Earlier unreversed receipts exceeding earlier posted charges. |
| Paid this term | Actual unreversed receipts recorded against the selected academic year/term. Carry-forward is excluded. |
| Outstanding | Positive remainder of opening balance + expected fee − this term’s cash receipts. |
| Advance for next term | Surplus after earlier arrears and the selected fee have been covered. |

For example, a learner billed KES 6,000 in Term 1 who paid KES 8,000 starts Term 2 with a KES 2,000 advance. A Term 2 bill of KES 6,000 and new cash of KES 1,000 leave KES 3,000 outstanding. Term 2 cash collections remain KES 1,000.

A learner with KES 5,500 arrears who pays KES 6,000 against a KES 7,500 new-term fee has KES 500 applied to that fee and KES 7,000 outstanding. The original receipt remains linked to its recorded bill; account allocation does not rewrite invoice snapshots.

## Posting and corrections

- Generate formal term bills through **Financial Management → Term billing** before closing a term. A rate preview is not a posted charge and does not become historical arrears. Missing historical charges require a reviewed import; today's rates and class placement cannot establish yesterday's fees.
- A saved bill always retains its original net fee. A later saved fee change applies only to subsequently generated bills and unbilled previews.
- A class-specific fee takes precedence over a level rate. Unknown expected fees are shown as a dash with an explanation, rather than zero.
- Carry-forward is derived from original bills and unreversed receipts, across terms and academic years. Repeated reads create no transfers or payments. Approved reversals recalculate later balances automatically.
- Dashboard/report outstanding and advances use posted account positions only, excluding previews. Do not add outstanding figures from successive terms: each is a closing account position, not a new charge.
- Stored bill totals are checked against receipt totals. Inconsistency produces a reconciliation warning; it is not silently repaired. This is internal ledger checking, not bank, M-Pesa or physical-cash reconciliation.

Balance queries aggregate charges and receipts separately before joining learners, avoiding receipt/bill multiplication and per-learner query loops. A paginated balance request uses a fixed three database queries including configured-term validation.

## Verification

Dedicated PostgreSQL tests cover advance and arrears allocation, cash-only totals, unchanged saved bills after fee changes, class overrides, legacy rates without approval metadata and missing rates, reversals, repeat reads, grade filters and carry-forward across academic years. Browser checks cover light/dark layouts at 390, 768 and 1366 pixels, one-grade defaults, distinct filters and responsive statements. Tests use disposable databases and synthetic browser responses; they do not certify external settlement or physical-device behavior.

Local verification passed the production build, all 31 API checks without skips, and the 54-test browser suite. Finance provisioning was also repeated using the same `db:push` approach as CI: all 16 bursar/account checks passed on fresh separate databases. CI now provisions `BURSAR_TEST_DATABASE_URL` and `FEE_ACCOUNT_TEST_DATABASE_URL`, so those tests no longer depend on optional local setup.

After the final phone filter adjustment, the production build passed again and all 8 focused browser scenarios passed, including the explicit pending-fee warning and period-preserving billing link. Phone and desktop screenshots were visually inspected in light/dark themes.

## Review order

1. `bc5178f`: account calculations, statement API, report totals and PostgreSQL regression coverage.
2. `e21a0a8`: separate finance databases in CI, verified with schema initialization and integration tests.
3. `d02b32d`: shared responsive statement content and selected-period billing navigation.
4. `2298ef1`: consolidated learner balance filters, grade views and browser regressions.
5. The documentation commit containing this file explains the workflow and boundaries.

No push or deployment was performed for these changes.

Fee-rate approval was removed on 2 December 2026: only the Head Teacher can save rates, and saving makes them effective for new bills and unbilled previews. Existing saved rates also work without the old approval metadata. Missing rates still block billing. Payment-reversal approval remains unchanged.

The removal of separate fee approval passed the production build, all 31 API tests without skips, and 10 focused browser scenarios. The role checks cover Head Teacher saves and bursar read-only views at 390, 768 and 1366 pixels. Existing bill snapshots and legacy rates without approval metadata are covered by database tests. No configured school database records were changed, and no push was performed.

## Recording fee payments

The sidebar and Overview shortcut open `/fee-payments`, a dedicated payment page for the bursar and Head Teacher. Search by learner name or KNEC number, select a configured academic year/term, review the account balance and record Cash or M-Pesa. M-Pesa requires the completed transaction code; this page records a received payment and does not initiate an STK request.

A posted bill and a valid account response are required before submitting. Unbilled previews link back to term billing. The confirmed receipt can be printed or saved as PDF. Payment history links preserve the chosen academic period. The former payment tab is removed from Financial Management, which retains billing, history, statements and reversal review.

The existing request-key and reference protections remain active. Uncertain outcomes retain the request fingerprint/key for a safe retry; changing details requires reviewing history first. This journal stores no payer or payment details. Invalid or mismatched receipt responses keep the attempt unresolved. New fee payments accept only Cash/M-Pesa on the server; older bank, cheque or other receipts retain their original records.

Payment-page verification passed the production build and all 31 API checks without skips. The full 62-test browser suite passed, followed by 14 final targeted checks after receipt polish. Coverage includes both methods at 390/768/1366 pixels, required M-Pesa references, one-receipt network retries, selected-period preservation, unposted/mismatched accounts, Head Teacher access, teacher denial, and long references/large receipt amounts on phones. Phone and desktop screenshots were reviewed. All financial mutation tests used disposable databases; nothing was pushed.
