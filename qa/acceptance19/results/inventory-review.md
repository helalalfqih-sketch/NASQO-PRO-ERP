# Final independent verification: operational inventory and snapshot preservation

**Target:** `3727d71418b2f46f00cc2498c766344c19a8489f`
**Date:** 2026-12-12
**Verdict:** **PASS for the three previously reported reproductions and the compatibility cases listed below.** No remaining failure was observed within this explicitly bounded scope.

Product source was read from an isolated `git archive` of the exact SHA. No repository, remote, workflow or production writes were performed. Every database and amount in this archive is synthetic.

## Closed findings and executed outcomes

| Previously reported finding | Final independent result |
| --- | --- |
| Unposted nonzero card creation on `bc7a7af` | Fixed at the operational boundary. HTTP source routes creation to `createInventoryItemRow`. Creating 5 units at 10 produces matching stock valuation and inventory GL of 5,000 minor units. A purchase of 2 at 20 produces 9,000/9,000; reversal returns both to 5,000. |
| Opening-backed snapshot verification downgrade on `53b9cd10` | Rejected before mutation. Changing verification, removing valuation, or fabricating the historical-pending flag preserves the entire captured workspace. The report remains opening quantity 5, available quantity 7, remaining value 90, GL 9,000. |
| Purchase-only snapshot downgrade on `096221bc` | Rejected before mutation. An empty card followed by a normal purchase is protected without an opening-count event. Independent mutations to verification, valuation presence/value, quantity and average cost all reject. Valid subsequent purchase reaches quantity 4/value 8,000/GL 8,000; reversing it restores quantity 2/value 4,000/GL 4,000. |

The remaining fields of the first two reproductions were kept unchanged. The last acceptance script changes the expected result of the previously accepted corrupted snapshot to rejection, then confirms that valid trading still works.

## Compatibility and atomicity

- 20 invalid/conflicting live-create or edit attempts were rejected with captured data and issued numbering unchanged: numeric validity/precision, fiscal cutoff, reference/status checks, historical flags, duplicate SKU, opening journal reversal and verification downgrade.
- Current valid export/restore is exact at the serialized snapshot level.
- The valid archived opening-plus-purchase snapshot from `53b9cd10` restores with identical serialized data and checksum.
- The valid archived purchase-only snapshot from `096221bc` restores with identical serialized data and checksum.
- Trusted historical estimated stock remains unchanged through the storage/import path and snapshot round trip. No automatic journal is created. Estimated-stock flags cannot be submitted through operational creation.
- Existing focused regression suites: **58 passed, 0 failed, 0 skipped** (`inventory-reconciliation.test.mjs` and `settlement-boundaries.test.mjs`).

## Evidence index

| Evidence | Purpose |
| --- | --- |
| `operational-create.mjs`, `operational-create.log` | Live creation, arithmetic, rejection atomicity, snapshot rejection and purchase reversal |
| `snapshot-downgrade.mjs`, `snapshot-downgrade.log` | Exact previous opening-backed report reproduction, now rejected with unchanged output |
| `purchase-only-downgrade.mjs`, `purchase-only-downgrade.log`, `purchase-only-result.json` | Final purchase-only acceptance; five corrupted variants reject before mutation and valid follow-up trading succeeds |
| `valid-old-snapshot.mjs`, `.log` | Preserved `53b9cd10` valid snapshot |
| `valid-prior-purchase.mjs`, `.log` | Preserved `096221bc` valid purchase-only snapshot |
| `estimate-compatibility.mjs`, `.log` | Historical estimate preservation without automatic posting |
| `regression.log` | Complete named results for the 58 focused tests |
| `*-before.json`, `*-after*.json`, `purchase-only-final.json` | Separate synthetic before/after records; the rejected-snapshot comparison is unchanged |
| `prior/` | Immutable earlier synthetic comparators and their historical outcomes; the older open verdict is superseded by this target-specific review |
| `source-identity.txt`, `SOURCE-SHA256.txt`, `runtime.json`, `SHA256SUMS` | Exact source identity, source file hashes, execution versions and packaged evidence hashes |

## Limitations

This acceptance closes only the reviewed live-create discrepancy and the two snapshot-downgrade reproductions. It does not certify all INV-001, ACC-001/002 or JOURNAL-001 requirements, production readiness, or unrelated features. HTTP routing was inspected in source; no actual HTTP request, browser, Android device, signed upgrade or deployment was executed in this re-review. Private customer backups were not used. No additional feature audit was performed.

SQLite returns null-prototype row objects, while JSON decoding yields ordinary objects. Compatibility compares the complete serialized data and checksum, not JavaScript object prototypes; no financial values are relaxed or normalized by the comparison.

`run.sh <local-repository>` replays these exact checks in a fresh directory from the pinned SHA and leaves the new evidence there. Current scripts and prior comparator files remain unchanged.
