# Blocked-13 / PERF-001 — Independent evidence handoff (2026-12-12)
Source candidate: `ed46262fafe3c8ce3a9fc8e9d27740cc26609b10` (PR #15 Draft). This evidence branch does not change production source.
Prior benchmark implementation: `dac4a0e829ed722cccc9d38ec20fc45234785bcf`; benchmark data: `f3d893d47fec589db1d7e95777c5816ca0a0ed5c`.

## Verified source evidence
- `qa/perf/results/{baseline,opt1}-unverified{0,5}.json` cover 10,000 / 50,000 / 100,000 synthetic records each on Node v22.23.5.
- For all six dataset/scenario pairs, `inventoryRows.resultSha256` and `movementsReport.resultSha256` match before/after; `fullBundle.resultSha256` does NOT match in any pair. Equal payload byte counts do not prove financial equivalence.
- At 5% unverified, inventoryRows warm median 98.2 -> 78.5ms (10k), 615.8 -> 429.7ms (50k), 1250.8 -> 918.0ms (100k). This improvement applies only to this host benchmark.
- The 100k fullBundle payload is 59,762,230 bytes (5%) / 59,738,030 bytes (0%) and remains a separate transfer/memory bottleneck.
- Existing benchmark hash computation globally substitutes a random account ID and strips `dbName` and `lastSyncedAt` fields. This is *not* full exact equivalence; do not infer correctness from those hashes.
- CI on `ed46262f`: Financial evidence run 48995853749 success; Web build run 48995853817 success; Flutter's base job succeeded in run 48995853805. Android jobs were still in progress at inspection, while signing jobs were skipped.
- Debug migration run 48994665222: API 36 v10->v11 operational migration PASS on application `1bbf6b4...`, integrity=ok, foreign key errors=0; post-migration purchase journal balanced at 1,087,500 minor units; quantity 8 -> 9; one invoice persisted after restart. Debug evidence does not establish current signed upgrade acceptance.

## New executable diagnostic
`node qa/perf/test-fullbundle-equivalence.mjs` — 5/5 self-tests PASS in isolated local Node 22.16.0. Exit 0.
`node qa/perf/verify-fullbundle-equivalence.mjs baseline-fullBundle.json optimized-fullBundle.json`
- Exit 0: exact structural and value equality.
- Exit 1: differences (first 100 JSON pointers emitted).
- Exit 2: usage/input error.
- No implicit exclusions, even for timestamps. Run the committed benchmark with `PERF_DUMP` on baseline and optimized candidates with deterministic IDs and timestamps, and compare actual FullBundle JSON. If metadata differs, prove it individually and retain an explicit, reviewed policy outside this strict tool. Never normalize financial fields.

## Status and ownership
PERF-001: PARTIAL, NOT CLOSED. FullBundle output parity unresolved; 100k transfer payload persists; physical-device Profile remains unavailable in current evidence.
UPG-001..003, DATA-001..003, GATE-01..06: no permanent closure claimed. Verify actual baseline artifact hashes and candidate-specific signed upgrade separately; production signing/publication unauthorized.
Owner for implementation/integration: Codex. Independent QA: separate reviewer. Next action: attach baseline-vs-optimized raw FullBundle outputs, classify all mismatched pointers, add deterministic regression, rerun same-candidate CI. Do not directly modify PR #15 branch or merge to main.

Evidence scope: GitHub source files, CI job logs and metadata, synthetic benchmark measurements. Local 5/5 tests validate the comparator, **not** the project financial runtime.
Production decision: NO-GO.
