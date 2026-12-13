# Current owner report review — 13 December 2026

## Decision

**ACCEPT the primary and optional deferred read-snapshot correction on exact PR65 source `16b75afa6fbcabb6f34e9cd274534646576f27f4`.** This is scoped technical acceptance. Full INV-001, financial closure and integrated release acceptance remain blocked by their original conditions.

The earlier mixed-snapshot defect was reproduced on `ecd29b13e84595a21c62178cef2307c9777d2db5`; it is corrected on the owner source reviewed here. Do not describe that old failure, the earlier root experiment's null-versus800 failure, or its BEGIN IMMEDIATE contention regression as current PR65 defects.

Reviewer: `/root/contracts_reconciliation`, non-implementing technical reviewer. Product and original tests were read unchanged in a separate detached worktree. This reviewer has no qualified external accounting approval or official closure authority.

## Exact source and preservation

| Path | Reviewed Git blob |
| --- | --- |
| `server/sqliteDb.ts` | `cbd6f8faadee150cedff6888cc7a72c488b07443` |
| `tests/audit03-report-read-snapshot.test.mjs` | `d6c2af0764cc3e2019abfe1caedd612a0bd046f4` |
| `tests/audit03-report-snapshot-lifecycle.test.mjs` | `170432b5cafbdf51681762601f5829aa5b010408` |
| `tests/audit03-report-snapshot-http.test.mjs` | `9b6c25213b79880dac6248e0cc97b1d05bcfe7f1` |

The source was independently fetched through GitHub and checked out at the exact immutable commit in `/workspace/scratch/a268f0e4556b/nasqo-owner-report-adopted-review`. All tracked files remained unchanged through execution. The source SHA256 is `2eebacd0aa0ab229a3032023331f692109c3230f58c1aa8d8e9a4837a7c8c8ff`.

Removing only the optional reader's added wrapper in memory reconstructs the previously reviewed primary proposal byte-for-byte: Git blob `8fc6be2716b837828cde4c3d81be2a485f6514d7`. The original two-case race handoff and five-case reviewer lifecycle file are byte-identical to the adopted files. The original unified test remains unchanged. The delta from ecd contains only the shared report source, three snapshot test files and the owned workflow.

## Technical findings

The primary report's legacy reads and source-linked proof reads now share one deferred transaction. The optional exported provenance reader opens the same type of outer transaction before invoking the primary reader, then retains that snapshot for its second proof read. This closes the additional optional-reader race that was outside the earlier primary-only acceptance.

The unchanged deterministic original control now returns the valid before state `[10,0,0]` when a separate connection posts a real purchase and sale during the report. A subsequent read returns the valid after state `[20,20,40]`. The earlier impossible verified tuple `[20,-20,0]` is historical evidence on the old source.

The common helper retains IMMEDIATE as its default for existing writes. Only the two report readers explicitly choose DEFERRED. A caller-owned transaction stays open after report success or error, and its pending writes remain for the caller to commit or roll back. A report-owned transaction is closed on success and rolled back on error. A separate WAL writer remains compatible with report reads.

The new owner tests also verify workspace isolation, repeated reads without leaked transactions or added records, exact restart results, actual mounted HTTP scheduling, known zero and explicit unavailable null, integrity and foreign keys. Small-fixture timings in those diagnostics are not a production performance benchmark.

## Independently executed checks

| Execution | Result | Scope |
| --- | --- | --- |
| Adopted original snapshot controls | 2/2 PASS | Original race and caller-held deferred control; unchanged assertions. |
| Original reviewer lifecycle controls | 5/5 PASS | Owned success/error, nested success/error and unchanged write default. |
| Owner optional/HTTP/WAL/workspace/repeat controls | 5/5 PASS | Optional second-proof snapshot, real writer, mounted HTTP, isolation and restart. |
| Original unified suite | 8/8 PASS | Includes the original case7 and archive/reversal/restore behavior. |
| Reviewer mounted actual-schema controls | 4/4 PASS | Current actual versus compatibility fields, unavailable aggregate, historical cutoff and sold-out source costs/reopen. |

The first four rows were one **20/20** invocation; the last was a separate **4/4** invocation. Both exit0, no skipped tests. Raw TAPs are `owner-16b75-snapshot-original.tap` and `owner-16b75-independent-http.tap`; hashes are in the accompanying JSON.

Actual reviewer commands:

```sh
# cwd: /workspace/scratch/a268f0e4556b/nasqo-owner-report-adopted-review
NODE_ENV=test NASQO_REVIEW_TARGET=/workspace/scratch/a268f0e4556b/nasqo-owner-report-adopted-review node --import tsx --test --test-reporter=tap tests/audit03-report-read-snapshot.test.mjs tests/audit03-report-snapshot-lifecycle.test.mjs tests/audit03-report-snapshot-http.test.mjs tests/unified-sqlite.test.ts

# cwd: /workspace/scratch/a268f0e4556b/NASQO-PRO-ERP
NODE_ENV=test NASQO_REVIEW_TARGET=/workspace/scratch/a268f0e4556b/nasqo-owner-report-adopted-review node --import tsx --test --test-reporter=tap qa/claude-financial-closure/20261213-a268/independent-review/owner-pr65-http-contract.test.mjs
```

## Current CI: raw observations, not inferred device acceptance

Exact-head [run49129060853](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49129060853) has **3/3 successful jobs**. This reviewer retrieved and read all three raw job logs, saved as `owner-16b75-web-ci.log`, `owner-16b75-native-host-ci.log` and `owner-16b75-browser-ci.log`.

The logs bind HEAD16b75 and confirm snapshot2, lifecycle5, optional/HTTP/WAL5, restore20, active operational9, owned61, optional5, original financial145, deep54, native host36 and three original rendered browser cases. They also retain the original red diagnostics before correction, runtime28 and passing typechecks/builds. The rendered OP17 warehouse WAC/report/Excel, OP18 backup and journal cases pass on this owner's source.

The earlier [run49128719790](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49128719790) has two successful jobs on9817a0b, the same product source before the final workflow-only commit. It is not mislabeled as the latest exact-head run. Artifact ZIP/CRC/internal-hash claims in owner comments remain owner-reported unless separately verified; this review verified raw logs, local source and local executions. Native host tests are not installed Android evidence.

## Remaining integration and financial conditions

Current PR68 remains `8b42701ddabc98d58629f513f4abd4f27f080950`, with prior report blob `1b95bf39886dab445e4515345a8d739ef4e2f3bd` and **15 required jobs**. This owner correction still requires AUDIT06's selective reconciliation and exact combined-source validation. Do not import an old entire branch or overwrite another owner's file.

Nullable `actualUnitCost`, `actualRemainingValue`, `actualProfit` and completeness-aware aggregates remain distinct from legacy numeric compatibility estimates. The four HTTP controls verify that distinction; they do not approve displaying estimates as verified actual values. AUDIT02's actual/estimate UI, detail and export contract remains open.

The separately reviewed Web carrying proposal does not change PR79 product source. Its scoped ACCEPT and339/339 author-run recovery cannot be attributed to this owner report. Conversely, the owner's three passing browser cases do not fix PR79's rejected C1 summary implementation.

Full historical scenario coverage, native/installed source eligibility, qualified financial review and authorized registry disposition remain outstanding. Financial closure remains **0/4**, overall registry **9/28**.

Sources: [owner adoption handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7675219854), [latest owner CI handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7675264578), [exact source](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/16b75afa6fbcabb6f34e9cd274534646576f27f4/server/sqliteDb.ts), [mandatory coordination](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674938146).

## Historical record

The previous ecd review, including its original REQUEST_CHANGES decision and raw mixed-snapshot failure, is preserved under `historical_review` in `OWNER-REPORT-REVIEW.json` and in its original source-bound TAP/log files. The primary-only proposal review remains in `SNAPSHOT-RECOVERY-REVIEW.*`. These explain the correction's provenance and must not be represented as current defects.

