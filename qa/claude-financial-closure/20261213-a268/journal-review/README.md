# JOURNAL-001 — independent exact-account validation extension

Reviewer/test author: `/root/android_evidence` (ChatGPT).
Assigned scope: `tests/journal-001-integrity-matrix.test.ts` and this QA subtree.
Baseline: `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4`.
No product implementation, accounting policy, schema, remote branch or registry was changed by this reviewer.

## Actual result

- Original matrix before extension: **2 PASS, 0 FAIL, 0 SKIP**.
- Extended final matrix: **12 PASS, 0 FAIL, 0 SKIP, 0 cancelled**.
- **10 new tests**, original two test bodies verified byte-for-byte unchanged.
- `npm run lint`: exit **0**.
- `git diff --check -- tests/journal-001-integrity-matrix.test.ts`: exit **0**.
- Test SHA256:
  `956454f395ea22080f17af535d036a3254e42d15e8858d2d97d1dff88fd31afa`.
- Raw logs and exact command/source hashes: `execution.json`, `extended-matrix.tap`,
  `typescript.log`; loaded full instruction paths/hashes: `source-manifest.json`.

Command:

```bash
node --import tsx --test --test-reporter=tap tests/journal-001-integrity-matrix.test.ts
```

This is actual **Web/server SQLite service execution** on isolated temporary files.
It is not mounted HTTP, rendered browser, Flutter host, installed Android, qualified
accountant approval, full-contract acceptance, or official closure. The parent must
rerun the exact finalized candidate through its complete required matrix.

## Independent oracles and coverage

Expected monetary postings are explicit integer minor units, summed with BigInt.
No production monetary or costing function supplies expected results.
Roles are resolved by exact workspace/currency/system-posting-role identity, while
customer, supplier and selected cash-account IDs come from the explicit synthetic
fixture. Same-named decoy accounts discriminate accidental name-based selection.
The oracle deliberately rejects a balanced wrong-account journal inside a rolled-back
savepoint, proving debit/credit equality alone is insufficient.

| New scenario | Independent exact posting/account proof | Persistence/control result |
| --- | --- | --- |
| Cash purchase: 4 × 25 | Inventory debit 10000; selected mapped cash account credit 10000; supplier excluded | PASS, exact source lines, stock4/value10000, retry and reopen |
| Credit purchase: 4 × 25 | Inventory debit10000; selected supplier credit10000 | PASS, cash excluded, retry and reopen |
| Cash sale: 2 × 40 after receipt4 × 25 | Selected cash debit8000; revenue credit8000; COGS debit5000; inventory credit5000 | PASS, stock2/value5000, retry and reopen |
| Credit sale: same fixture | Selected customer debit8000; revenue credit8000; COGS debit5000; inventory credit5000 | PASS, balanced wrong-account negative control, retry and reopen |
| Discounted/taxed purchase + partial payment | Gross100, explicit discount10, explicit tax5: inventory debit9000; tax debit500; supplier credit9500. Linked voucher supplier debit1250 / mapped cash credit1250. Outstanding supplier credit8250 | PASS; durable original_invoice_id; separate document number; second-leg reversal fault rolls everything back; exact reversal/reopen |
| Discounted/taxed sale + partial payment | Gross120, explicit discount15, explicit tax6: customer debit11100; revenue credit10500; tax credit600; COGS debit7500; inventory credit7500. Linked voucher cash debit1000 / customer credit1000. Outstanding customer debit10100 | PASS; exact linkage, reversal pointers, immutable original lines, repeated reversal rejection, reopen |
| Source-linked partial/repeated sales returns after later price60 receipt | Original sale3 × 40 cost7500; returns1 then2 restore2500 then5000, despite changed current average. Each revenue/customer/inventory/COGS leg checked separately | PASS; closingqty5/value16000; excessive quantity, wrong customer and wrong source atomically rejected; originals unchanged |
| Source-linked partial/repeated purchase returns after later price60 receipt | Original4 × 25; later2 × 60; return1 then3 removes2500 then7500 from inventory, credits inventory/debits original supplier, no fabricated variance | PASS; closingqty2/value12000; excessive return rejected; originals unchanged; reopen |
| Late interrupted purchase | Fault injected at ledger audit insertion, after stock/journal work; every typed durable row and number reservation must match before | PASS; pristine null valuation preserved; retry posts exact10000 ledger with number1001 |
| Fiscal-period rejection | Closed period prevents new sale and source reversal; open-period reversal uses exact original supplier/inventory accounts | PASS; zero typed mutation on rejection, expected successful reversal and reopen |

All stock cases retain catalog purchase default30 and sale default50 unchanged; actual
transaction prices25/40/60 remain document prices. Each persisted item line verifies
item, warehouse, unit, quantity, price, gross total, posted base units and exact posted
carrying cost. The current Web schema uses invoice/source lines for these movements;
no fictitious `stock_movements` or `settlement_allocations` table was assumed.

Canonical state verification independently enumerates every user table plus
`sqlite_sequence`, captures each column's SQLite storage class and value, and compares
sorted complete records. It checks rejected/replayed operations and close/reopen.
SQLite integrity and foreign-key checks pass after each reopened scenario.

## First run: new-test fixture assumption corrected transparently

The first extended run produced **11 PASS / 1 FAIL**. The new rollback test expected
`valuation_minor=0` for a pristine unposted catalog card; the actual supported
representation is `NULL`. The all-table rollback assertion had already passed.
Only that new expected storage value was corrected to NULL; no product change,
original assertion removal, comparator exclusion, or test skip occurred.
The original failure is retained as `fixture-assumption-first-run.tap/json`.
This is a test-fixture correction, not evidence of a product fail-before/pass-after fix.

## Remaining blocked original conditions

- **Multiple separately allocated invoice payments:** current public Web posting
  boundary rejects manually supplied voucher `originalInvoiceId`; a single
  invoice-generated `ppv:` settlement is supported and tested. No approved
  additional-allocation service/policy was established by this scoped validation.
  Owner: AUDIT-03 / authorized accounting contract reviewer.
- **Realized FX on invoice settlement:** explicit exchange/transfer operations do
  not establish an approved realized gain/loss allocation contract. No such
  accounting policy was invented or marked passing. Owner: AUDIT-03 / qualified
  accounting reviewer.
- **Full platform acceptance and final accounting review:** this test extension
  does not certify Android financial flows or all original JOURNAL-001 conditions.
  Owners: AUDIT-05 for installed execution, AUDIT-06 for candidate reconciliation
  and a non-implementing qualified reviewer.

The final result is strengthened executable Web accounting evidence, not an official
JOURNAL-001 closure decision.

## Required 17-scenario crosswalk — existing execution evidence only

The scenario identifiers and order below exactly match `REQUIRED_MATRIX` in the
attached mission's `08::COMPLETE_JOURNAL_001` section. This appendix was assembled
from existing source and execution evidence; no tests were rerun for this mapping.

**Dashboard counts: 15/17 scenario names have passing scoped Web controls; 2/17
remain policy-blocked. Full original-contract acceptance is 0/17.** These are
scenario-coverage counts, not 17 independent executed test cases. Each scoped pass
remains **PARTIAL against the complete contract**: it proves only the operation and
assertions described below, on the tested Web/server SQLite service. It does not
establish every applicable currency, rendered flow, installed Android execution,
qualified accounting approval, or cross-platform acceptance. No condition is
silently marked not applicable.

### Exact executed test-name references

All J01–J12 names below belong to
`tests/journal-001-integrity-matrix.test.ts`. The local ordinal is the passing
`ok` entry in `extended-matrix.tap` (12 passed, no failures or skips). The remote
ordinal is the passing `ok` entry in
`../final-ci/artifacts/16680412397/financial-continuation/financial-continuation.tap`
(331 passed, no failures or skips), executed on
`5169a46398d977a18ed88e0c238357482873f7ca` in run `49125125956`.
The exact test-file SHA256 remains
`956454f395ea22080f17af535d036a3254e42d15e8858d2d97d1dff88fd31afa`.
The original focused execution used baseline `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4`
plus this test extension, as recorded in `execution.json`; the later remote run
binds these same test bodies to the candidate. Neither result applies to an
unexecuted later proposal.

| Ref | Exact executed test name | Origin | Local / remote TAP ordinal |
| --- | --- | --- | --- |
| J01 | `JOURNAL-001: standalone multi-line, multi-currency, reversal, and idempotent retry matrix` | Retained original | 1 / 199 |
| J02 | `JOURNAL-001: exact cash purchase account identities, source costs, retry and reopen` | New | 2 / 200 |
| J03 | `JOURNAL-001: exact credit purchase account identities, source costs, retry and reopen` | New | 3 / 201 |
| J04 | `JOURNAL-001: exact cash sale account identities, source costs, retry and reopen` | New | 4 / 202 |
| J05 | `JOURNAL-001: exact credit sale account identities, source costs, retry and reopen` | New | 5 / 203 |
| J06 | `JOURNAL-001: explicit purchase discount/tax and linked partial payment reverse atomically` | New | 6 / 204 |
| J07 | `JOURNAL-001: explicit sale discount/tax and linked partial payment reverse atomically` | New | 7 / 205 |
| J08 | `JOURNAL-001: partial and repeated sales returns retain original COGS after a later higher-cost purchase` | New | 8 / 206 |
| J09 | `JOURNAL-001: source-linked purchase returns remove original cost without a current-average variance` | New | 9 / 207 |
| J10 | `JOURNAL-001: late posting interruption rolls back exact rows and numbering before a successful retry` | New | 10 / 208 |
| J11 | `JOURNAL-001: fiscal lock rejects posting and source reversal with exact unchanged state` | New | 11 / 209 |
| J12 | `JOURNAL-001: stock sale, draft posting, reversal, and SQLite close/reopen persistence` | Retained original | 12 / 210 |

In the crosswalk, **SCOPED_WEB_PASS** means the mapped assertion actually passed;
it is not a full-scenario acceptance status. Amounts are integer minor units unless
explicitly described as units, dates, or document numbers. J02–J11 use the exact
individual-account oracle and typed complete-database comparator described above;
J01 and J12 remain supporting original controls and are not promoted into proofs
of assertions they do not contain.

| # | Required scenario name | Actual executed test references | Scoped result and precise limit |
| --- | --- | --- | --- |
| 1 | `cash_purchase` | J02 | **SCOPED_WEB_PASS.** Purchase 4 units at 25: inventory debit 10000 / selected cash-account credit 10000, correct source line, stock/value, document number 1001, identical-request retry and SQLite reopen. One item, warehouse and fixture currency; not all cash-purchase variants. |
| 2 | `credit_purchase` | J03 | **SCOPED_WEB_PASS.** Same receipt: inventory debit 10000 / selected supplier credit 10000; no cash leg. Exact source, quantity/value, numbering, retry and reopen. One item, warehouse and fixture currency. |
| 3 | `cash_sale` | J04 | **SCOPED_WEB_PASS.** Sale 2 units at 40 after receipt at 25: selected cash debit 8000 / revenue credit 8000; COGS debit 5000 / inventory credit 5000. Source cost, closing stock/value, numbering, retry and reopen checked. |
| 4 | `credit_sale` | J05; supporting original J12 | **SCOPED_WEB_PASS.** Customer debit 8000 / revenue credit 8000; COGS debit 5000 / inventory credit 5000, with exact customer/system-role identities. A balanced wrong-account mutation is detected by the oracle. J12 additionally executes draft posting, repeat draft posting and reversal/reopen; its balance checks alone are not an independent account-selection proof. |
| 5 | `approved_discounts` | J06, J07 | **SCOPED_WEB_PASS.** Current explicit header-discount behavior: purchase gross 100 less 10 yields inventory 9000; sale gross 120 less 15 yields revenue 10500. Exact party/tax/cost legs, source lines and unchanged catalog defaults are checked. This does not approve a new discount allocation policy or certify all line/header combinations. |
| 6 | `approved_taxes` | J06, J07 | **SCOPED_WEB_PASS.** Current explicit tax amounts: purchase tax-account debit 500 and supplier credit 9500; sale tax-account credit 600 and customer debit 11100. Exact account roles are checked. Tax-rate calculation, tax-law applicability and other tax policies are unestablished by these tests. |
| 7 | `partial_payment` | J06, J07 | **SCOPED_WEB_PASS.** One invoice-generated payment per invoice: supplier debit 1250 / mapped cash credit 1250, leaving supplier credit 8250; mapped cash debit 1000 / customer credit 1000, leaving customer debit 10100. These outstanding amounts are independently summed from the invoice and linked voucher journal legs, not taken from an allocation report. |
| 8 | `multiple_payments` | No qualifying executed test. J06/J07 are single generated-payment controls only. | **BLOCKED_POLICY.** No approved additional-allocation service/policy was established. Replaying one invoice or its `ppv:` voucher is not a second independently allocated payment; unrelated standalone receipts do not prove invoice settlement. Requires the authorized accounting owner/reviewer contract before implementation or acceptance. |
| 9 | `invoice_linked_settlement` | J06, J07 | **SCOPED_WEB_PASS.** Generated voucher ID `ppv:<invoice-id>`, persisted `original_invoice_id`, exact party, amount, cashbox and consecutive document number are asserted together with the 8250/10100 outstanding ledger balances. Retry preserves typed state; invoice reversal reverses its linked payment atomically and survives reopen. No separate allocation table or general multiple-payment contract is claimed. |
| 10 | `applicable_realized_FX` | No qualifying executed test. J01 is an explicit-rate multi-currency journal control only. | **BLOCKED_POLICY.** A USD journal with exchange rate 3.75 proves neither invoice-settlement rate differences nor realized gain/loss account allocation. Applicable cases, valuation dates, gain/loss identities and approved allocation/rounding rules remain unresolved; currency conversion evidence is not counted as realized-FX acceptance. |
| 11 | `sales_return` | J08 | **SCOPED_WEB_PASS.** Source-linked credit-sale returns of 1 then 2 units restore original COGS 2500 then 5000 despite a later receipt at 60. Exact revenue/customer/inventory/COGS legs, both persisted invoice links, immutable original lines, retry, excess/wrong-party/wrong-source rejection, closing quantity 5/value 16000 and reopen are checked. Discounted/taxed or cross-currency return allocation is not established by this fixture. |
| 12 | `purchase_return` | J09 | **SCOPED_WEB_PASS.** Linked supplier returns of 1 then 3 units use original costs 2500 then 7500, with exact supplier-debit/inventory-credit legs despite a later receipt at 60. Source-linked requests, persisted item costs, immutable original lines, retry, excess rejection, closing quantity 2/value 12000 and reopen are checked. This test does not separately assert the stored return-header `original_invoice_id`; discounted/taxed or cross-currency variants are unestablished here. |
| 13 | `source_linked_reversal` | J06, J07, J11; supporting originals J01, J12 | **SCOPED_WEB_PASS.** Invoice and generated-payment reversals swap exact original account legs, retain `reversed_journal_id`, locate the payment through `reversed_entry_id`, preserve original invoice lines and restore stock. Independent payment reversal and repeat invoice reversal reject without typed mutations. J11 proves a later open-period purchase reversal. Scope is these specific source lifecycles. |
| 14 | `fiscal_period_rejection` | J11 | **SCOPED_WEB_PASS.** Cutoff 2026-12-05 rejects a sale and source reversal on that date with exact unchanged typed database state. Reopen retains stock, and reversal on 2026-12-06 succeeds with exact supplier/inventory legs. Other document types, dates and native fiscal paths are not established by this row. |
| 15 | `repeated_request` | J02–J09; supporting originals J01, J12 | **SCOPED_WEB_PASS.** Identical posting requests preserve document identity and typed durable state; J02–J05 repeat after reopen with the same document number. Return replays are also checked. J01 covers standalone journal retry and J12 repeat draft posting. This row does not claim concurrent-request or process-level crash-replay testing. |
| 16 | `interrupted_transaction` | J10; second-leg failure controls in J06, J07 | **SCOPED_WEB_PASS, partial interruption coverage.** A late audit-log trigger raises an SQL error during posting; the complete typed database and numbering remain unchanged, followed by reopen and successful document number 1001. This is an injected in-process transaction failure. OS termination, power loss, network interruption and installed-app restart recovery are **unestablished** by this control. |
| 17 | `atomic_rollback` | J10, J06, J07, J11; supporting original J01 | **SCOPED_WEB_PASS.** Late posting failure and second-leg settlement-reversal failure retain all typed rows, SQLite storage classes and number reservations; pristine catalog valuation remains NULL. Closed-period rejection also preserves exact state. Successful retry/reversal and reopen are verified afterward. J01 separately retains its unbalanced-journal rejection control. This covers injected/rejected service transactions, not every failure boundary. |

The 15 scoped mappings above therefore support further review, while the original
17-scenario cross-platform contract remains unaccepted. The blocked conditions and
each stated limitation must remain visible in the mission dashboard. The full
12-job remote run also finished with 9 successful jobs, 2 failed jobs and 1 cancelled
job; a passing financial TAP does not override those remaining gates. See
`../final-ci/CI-RESULTS.json` and `../final-ci/README.md` for that separate result.

