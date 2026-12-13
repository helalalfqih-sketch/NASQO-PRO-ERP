# Independent technical review — historical report activation proposal

**Decision: REQUEST_CHANGES. Integration disposition: NO-GO.**

This decision concerns a staged proposal only. It does not approve source integration, the original INV-001 contract, financial policy, installed Android acceptance or permanent registry closure. Reviewer: ChatGPT GPT-6 Astra Pro, `/root/contracts_reconciliation`, with no implementation role in this report patch.

## Reviewed identity and preservation

Baseline integration SHA: `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4`.
Preserved financial-owner SHA: `cd351d59e1d62ad388deb3d5d438dfc645dd7c4a`.

| Object | Reviewed identity |
|---|---|
| Original/main-checkout server/sqliteDb.ts | Git blob `28af21e830de86e2c09845570f0ee24574f7b8c7` |
| Staged server/sqliteDb.ts | Git blob `55a6c9db52433e63b7fd62842bacb9fcb853c4d6` |
| Reused historicalInventoryValuation.ts | Git blob `7a21f8225c8859de1ec327da0b8fbc399c7492b2` |
| Reused historicalInventoryReport.ts | Git blob `b29f1ad61ab445e79cbf7aba206accbbc96edc41` |
| Activation patch SHA-256 | `a6b63b461556ca224c953e615e4127e673fad59a5ea042644311f77561f512f1` |

The patch and every source/test entry in SOURCE-LOCK.json were independently hashed against the disposable worktree. All matched. Main-checkout `server/sqliteDb.ts` remained the original `28af21e` blob after review. The two historical modules and preserved tests are exact existing owner contributions, not newly authored competing helpers.

## Blocking findings

### RPT-REVIEW-01 — P0: existing consumers convert unavailable cost back to zero/current cost

The staged API correctly emits `unitCost`, `remainingValue` and `profit` as null when proof is unavailable, and adds completeness metadata. Current consumers do not understand that contract:

- `src/Prototype.tsx` inventory export converts monetary cells using Number; Number(null) is 0.
- Its `scopedCurrencyTotals` reduction adds `row.profit` and `row.remainingValue` directly, discarding the server's incomplete totals. A known value 10 plus an unavailable row becomes the apparently complete total 10.
- The normal row renderer calls `formatAmount(row.remainingValue)` and `formatAmount(row.profit)` without checking `costAvailability`. The actual formatter returns the string 0 for null.
- `src/components/StockItemMovementDetail.tsx` uses `Number(liveItemRow.unitCost ?? liveItemRow.avgCost ?? 0)`; a historical unavailable unit cost is replaced by the current average cost. Its remaining value uses `Number(liveItemRow.remainingValue ?? 0)`.
- `src/firebase.ts` and `src/hybrid/serviceAdapter.ts` still declare these fields and aggregates as nonnullable numbers and do not declare the availability/completeness contract.

An independently executed exact-expression diagnostic confirmed display 0, export 0, complete-looking aggregate 10, and unit-cost fallback 30 for an unavailable synthetic row. This is **source/helper execution, not a rendered-browser test**, and is recorded honestly in `report-null-consumer-observation.json`.

Required correction: coordinated owner-approved nullable/availability types, explicit unavailable display, no null-to-zero/current-cost fallback, completeness-aware scoped aggregates, and identical export semantics. Cover every caller, including report detail and exports. Prove actual rendered Web and applicable Android behavior with mixed verified/zero/unavailable rows. Do not make a local source cast to suppress nullability.

### RPT-REVIEW-02 — P0: original period-opening compatibility still fails

The original unchanged `tests/unified-sqlite.test.ts` case 7 requires remaining value **800** for the supported period-opening fixture, but the staged report returns **null**. The reader deliberately supports proven zero-origin catalog stock and marks unsupported/nonzero-opening, count, transfer or missing-provenance cases unavailable.

The supplied combined compatibility log is 13 PASS / 1 FAIL. I independently reran the original unified suite: **7 PASS / 1 FAIL / 0 SKIP**, exit 1, reproducing the same null-versus-800 assertion. Later assertions in that case are consequently not established, including legacy pre-period purchase/transfer unit cost and profit.

Required resolution: preserve the complete original acceptance with actual supported source-linked opening/legacy evidence where available, or obtain the explicit owner/qualified compatibility approval for a separately represented recorded estimate/unavailable actual value and equivalent or stronger original behavioral acceptance. Do not weaken the assertion, invent missing posted cost, use current average as historical evidence, or treat the helper's 41 green tests as the original report contract.

### RPT-REVIEW-03 — P1: report read now acquires a write reservation and fails under a valid concurrent writer

The patch wraps the entire report, including modes that do not use historical proof, in existing `withTransaction`. That helper executes **BEGIN IMMEDIATE**, which reserves the writer slot.

Independent isolated SQLite diagnostic:

| Same synthetic scenario | Original report | Staged report |
|---|---|---|
| Second connection holds BEGIN IMMEDIATE; report reads committed data | PASS, empty report returned | FAIL, `database is locked` |
| Integrity / foreign keys after releasing writer | ok / zero errors | ok / zero errors |

Both report connections used `PRAGMA busy_timeout=0` to make lock behavior deterministic, not to alter product defaults. No production data was involved. The command process records diagnostic observations and exits 0; the proposal's read result is explicitly FAIL in the JSON/log. It must not be counted as a passing report test.

Required correction: use a read-snapshot transaction with appropriate existing nested-transaction handling and preserve the exact same-snapshot proof, without unnecessarily acquiring a write reservation. Add a concurrency regression showing that another writer does not prevent supported committed-snapshot reads, and preserve rollback/reuse behavior. This is a measured regression, not an inferred performance claim.

## Safe contribution to retain

- The proposal uses actual mounted HTTP report execution; it no longer relies exclusively on an optional test-only reader.
- Proven dated costs come from stored source quantities/costs and individual inventory/COGS journal legs, not later catalog prices.
- Verified rows remain available when another row lacks proof. Legitimate proven zero remains distinguishable from null.
- Currency aggregates become incomplete when relevant cost is unavailable, and mixed currency consolidation is refused.
- The four mounted acceptance cases check persisted source legs, typed row snapshots, SQLite integrity/foreign keys and reopen. I independently reran those four against the staged exact source: **4/4 PASS**, exit 0.
- Preserve the exact 30 historical-source tests and 11 projection tests, the unchanged original compatibility failure and all raw evidence. Their success is useful scoped evidence and does not authorize activation.

The initial author logs show mounted-before **1 PASS / 3 FAIL**, staged mounted-plus-owner tests **45 PASS / 0 FAIL**, and original combined compatibility **13 PASS / 1 FAIL**. I inspected these raw TAP logs and independently reran the 4 mounted cases plus the 8 original unified tests; I did not claim a new independent run of all 45 owner cases.

## Additional scope limits

Activation runs only when `toDate` is present and the basis is cost/avg. All-time/no-cutoff and last-price behavior remains outside this correction. The reader's zero-origin evidence model explicitly leaves historical opening/count/transfer cases unresolved. Actual mounted consumer/export compatibility, complete conservation matrix, full native behavior and installed Android are still required by the original contract.

The ownership crosswalk remains controlling: AUDIT-03 owns the whole shared file on PR65, AUDIT-02 owns affected presentation, AUDIT-04/05 own native/restore/runtime scopes, and AUDIT-06 reconciles PR68. This review grants none of those authorities.

## Evidence

Commands and exact exits: `report-review-commands.json`.
Independent raw results: `report-http-independent.tap`, `report-original-case7-independent.tap`, `report-contention-baseline.log`, `report-contention-proposal.log`.
The standalone contention diagnostic is `report-read-contention.mjs`. The review JSON contains source and artifact SHA-256 identities.

No source or original test was edited by the reviewer. Do not integrate this exact proposal until the findings are resolved, original compatibility and consumer contracts are independently accepted, and the authorized owner performs reconciliation.

