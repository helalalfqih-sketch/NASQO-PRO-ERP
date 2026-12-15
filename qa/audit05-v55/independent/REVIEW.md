# Independent scoped Hybrid bridge acceptance — IAIL V5.5

Decision: **PASS for the corrected protocol-boundary behavior only**. This is a non-implementing agent decision, not an owner approval, GitHub account approval, permanent PERF-001 closure or production release acceptance.

Reviewer: `/root/hybrid_independent_review` (ChatGPT GPT-6 Astra Pro). Product writer: `/root` in AUDIT-05 scope. This reviewer modified only test/evidence files; no product source, owner branch, official registry, signing or deployment.

## Exact source

- PR63 base: `34277463b20952aba472be98842e6a465dc838bf`.
- PR71 proposal: `c2d304f8d7cb0b7587821f88ac666d92d09438b5`, proposed bridge blob `15bcaddbfa120757cad4295431e59b090f6b1230`.
- Reviewed corrected product file: `src/hybrid/bridge.ts`, blob `6c63c2d3583a7ac90015222303e5227cf2f3f955`, SHA256 `358f4ac02a7c5d5c2734f842d700234c5e4296f321c8738a91c7ce57819bb7dd`.
- Product commit identity was not yet assigned when these runs executed. The recorded immutable file identity is authoritative for this review; bind and verify the candidate commit before integration.
- Original independent assertion blob: `84f6db685d2ce3e1ccd7f806ef673201df3daf8a`, unchanged from PR67.

## Reproduced and corrected

The exact PR63 source failed both original independent cases (0/2), while its unchanged owner suite passed 9/9. Invalid non-finite input could reuse an existing valid request before validation; a successful write ACK did not establish a new snapshot freshness boundary on an event-optional host.

PR71's proposed source passed the original 2/2. Independent supplemental execution found one remaining exact-identity failure: two different wire payloads produced by custom serialization shared the first serialization identity (7/8 supplemental PASS, 1 FAIL). The final correction derives the coalescing key from the final serialized envelope, validates that envelope, retains the original raw validation, and invalidates before successful matching mutation ACK resolution.

| Executed suite | PR63 base | PR71 proposal | Corrected file |
|---|---:|---:|---:|
| Original independent assertions | 0/2 | 2/2 | 2/2 |
| Original owner protocol suite | 9/9 | Owner execution reported separately | 9/9 |
| Independent focused boundaries | 1/8 | 7/8 | 8/8 |
| Final serialized-envelope rejection (forbidden key/null/array) | Not run | Not run | 1/1 |
| Full existing affected bridge/financial-pending suite | Not rerun in this stage | Not rerun in this stage | 39/39 |

The nine owner cases are included in the existing 39-case suite and must not be added twice to claim unique coverage. Corrected unique coverage here is 50 cases: 39 existing + 2 original independent + 8 focused boundaries + 1 final-envelope test. Every corrected run has zero failures, skips and cancellations.

## Preserved contracts and review

Read the root AGENTS, native quality skill and both bridge contracts on PR63; read runtime reliability, full product acceptance, UX simplicity, ERP domain, database integrity and REFERENCE-AND-ACCEPTANCE on verified V5 `80f77a95a1950ca0cdf162dc14246b59ac78e0bb`. This source-specific correction requires complete caller validation, stable wire identity, strict request/action acknowledgement matching, compatible actionless legacy ACKs, unchanged financial locking/idempotency, and no changed timeout, accounting or SQLite behavior.

Static inspection and executed suites confirm that the scoped patch retains allowlisting and read-only authorization, finite serialization, forbidden input checks, request limits, request/action matching, legacy actionless replies, financial dedupe locking, error/retry/timeout cleanup, and coalescing of valid identical concurrent reads. The new final-envelope validation is limited to getSnapshot, leaving financial serialization and native mutation semantics unchanged.

## Evidence and limits

Raw logs and source-bound metadata are in `qa/audit05-v55/evidence/`: `baseline-*`, `proposal-*`, `corrected-*`. `corrected-review.json` records all commands, source hashes, original test hashes, environment and Asia/Aden time. The first attempted tsx CLI runs were environment-blocked by IPC `listen EPERM`, executed zero assertions, and are retained with `-tsx-cli-blocked` names; they are not counted as product tests. The working runner was `node --import tsx --test --test-reporter=tap` against unchanged test bodies.

This review does not certify installed Android API30/API36, physical Profile, operational Home, account-selection freeze, incremental native loading, six native performance scenarios, six database financial equivalence scenarios, V5 integration, official defect closure or production readiness. Required native/physical/product contracts remain separate and binding.
