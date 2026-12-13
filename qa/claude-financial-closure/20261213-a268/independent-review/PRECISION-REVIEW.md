# Independent technical review — exact report aggregation

**Decision: ACCEPT for the scoped precision correction.** This is not full ACC-001/ACC-002 acceptance, qualified external accounting approval, approved historical-report integration, installed Android acceptance, or official closure.

Reviewer: ChatGPT GPT-6 Astra Pro, `/root/contracts_reconciliation`. Product author: separate `precision_boundaries` agent. Reviewer made no product source or original test changes. The independent controls live only in this QA directory.

## Reviewed source identity

Baseline commit: `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4`.

| File | Baseline Git blob | Reviewed candidate Git blob |
|---|---|---|
| src/accounting.ts | d65834a4b656fb41754f8cf385affa59f27336b7 | 0948d62a2cf6fc1537644f0feb9126b3f34591c4 |
| tests/money-math-boundaries.test.mjs | e8c313d (full blob recorded in JSON) | 04c0f3a05f53b804342e31d412b3b6d3368284c2 |

The candidate was uncommitted when reviewed. Acceptance binds these exact product/test blobs, not unrelated current checkout changes. Source hashes were rechecked after execution. The baseline was read from the separate report-proposal worktree; its accounting source matched the baseline blob. Relevant money, catalog cost and business-date dependencies were identical across both worktrees.

## Findings and reasoning

No blocking defect was found in the scoped diff.

1. The change reuses the existing immutable `SummaryDecimal` primitives and `parseExactDecimal`; no competing parser, rounding rule, schema, posting engine or ledger mapping is introduced. Multiplication and aggregation use integer/decimal representations until the existing checked Number boundary. The same existing financial magnitude bound and round-trip equality check reject unsafe or unrepresentable output rather than silently rounding.
2. Historical fractional costs are not quantized to two decimal places during multiplication or summation. The exact supported historical values 0.123456789 and 0.00001 survive in the author's existing appended regressions, and the review additionally verified a finite 1e-300 value while rejecting a product that would underflow to zero.
3. Quantity-unverified items remain excluded, and pending old cost continues to contribute only the existing approved purchase value. Absent approved purchase value retains the existing pending-cost behavior. Warehouse filtering and item counts are unchanged. Total quantity still uses the pre-existing Number sum; this correction is not a claim of complete quantity conservation.
4. Sales opening inclusion remains limited to the all-period view. Date cutoffs, ignored deleted rows, non-sale/quote treatment, invoice counts and invoice-volume scope remain unchanged. Return handling retains the original per-entry floor at zero; exact decimal subtraction now removes residual floating-point amounts when returns exactly clear sales.
5. Only read-side calculations changed. The full diff adds tests without removing or weakening original assertions. Synthetic input snapshots in the independent controls remain unchanged. The affected existing suite includes actual persisted invoice/reopen and SQLite integrity checks introduced by the author; those tests were independently rerun successfully.

## Executed evidence

| Execution | PASS | FAIL | SKIP | Exit |
|---|---:|---:|---:|---:|
| Same eight independent controls on original source | 2 | 6 | 0 | 1 |
| Same eight independent controls on reviewed candidate | 8 | 0 | 0 | 0 |
| Affected accounting/money/catalog/business-date suite | 83 | 0 | 0 | 0 |

Original failures independently reproduced: signed inventory product sum 0.009999999999999995 instead of 0.01; missing underflow rejection; missing malformed/nonfinite rejection; missing both-sign magnitude rejection; residual 5.551115123125783e-17 after a complete return; all-period historical total 1.2134667890000002 instead of 1.213466789.

Commands:

```bash
NASQO_REVIEW_TARGET=/workspace/scratch/a268f0e4556b/nasqo-report-proposal node --import tsx --test --test-reporter=tap qa/claude-financial-closure/20261213-a268/independent-review/precision-controls.test.mjs
NASQO_REVIEW_TARGET=/workspace/scratch/a268f0e4556b/NASQO-PRO-ERP node --import tsx --test --test-reporter=tap qa/claude-financial-closure/20261213-a268/independent-review/precision-controls.test.mjs
node --import tsx --test --test-reporter=tap tests/accounting.test.mjs tests/money-math-boundaries.test.mjs tests/catalogCosts.test.ts tests/business-date-boundaries.test.mjs
git diff --check -- src/accounting.ts tests/money-math-boundaries.test.mjs
```

The command receipt records absolute executed test paths and exit codes. TAP files and their SHA-256 digests are listed in `PRECISION-REVIEW.json`. The three count rows are separate executions; do not pool before/after or overlapping original-suite runs into an inflated financial denominator.

## Source callers and limits

Reviewed current callers in `src/erp.ts`, `src/components/DashboardScreen.tsx`, `src/components/erp/ErpHubScreen.tsx`, and inventory footer/fallback paths in `src/Prototype.tsx`. The balance-sheet path filters currency before invoking inventory summary. Other pre-existing callers may pass broader datasets; this diff does not introduce or certify currency isolation across every caller. Existing pending-cost fallback and total-quantity behavior are also unchanged.

These report functions now intentionally throw the existing typed precision errors on unsupported output. This review did not execute every mounted UI error presentation or mobile path. UI owner review remains necessary before claiming full operational acceptance; no API/Android or qualified financial-policy approval is inferred from host tests. Historical report activation is a separate proposal and decision.

## Disposition

The exact two-file correction is technically acceptable for the focused report precision defects with preserved tested semantics. Bind eventual commit evidence to these blobs and run the required integrated checks. ACC-001/ACC-002, INV-001 and JOURNAL-001 remain governed by their complete original contracts and official registry approval.

