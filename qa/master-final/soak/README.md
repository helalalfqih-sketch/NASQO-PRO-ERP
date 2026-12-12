# Web/Server workflow and sustained posting evidence

Codex, conversation «قسم ترحيب المستخدم», server workflow QA, 2026-12-12. Scoped technical result **PASS** on `ab37d44c562c5e9c8f894815d753eaf2b95dd314`. This exercise confers no independent gate acceptance or release approval.

## Reproduce

Run from this evidence directory. Set QA_TARGET to a local Git repository containing the source commit. Node v24.22.3 with native TypeScript stripping, Git and tar are required. The runner extracts only server, src and package.json from that immutable revision. It creates disposable local SQLite files in an isolated temporary directory and removes those files when finished. It contacts no service. A failure exits nonzero and records the first mismatch.

```sh
QA_TARGET=/path/to/repository QA_SOURCE=ab37d44c562c5e9c8f894815d753eaf2b95dd314 QA_DAYS=720 \
  node --experimental-strip-types erp-session.mjs > rerun.json
```

[Harness](erp-session.mjs) SHA-256 `28b4ff69708baba91d0539227eac372075c4b9dc2d7c13c1365d0e83ee480ab3`
[Run data](erp-session.json) SHA-256 `8c9b65609ebfab41ceacd43858df6e0b863944312260583270a692eb82d9259f`

The output contains runtime and platform data, each measured duration in milliseconds, nearest-rank quantiles, per-checkpoint memory and reconciliation results. Timestamps, generated identities, current payroll month and snapshot hash vary between runs. Equality is checked within each run. The payroll month must follow the final simulated fiscal cutoff, 2025-12-20.

## Exercise and results

One Node process executed server commands for a synthetic company over **720 simulated business dates** from 2024-01-01. The actual process exercise lasted **70.690 s**, including source extraction, checks and recovery. A final employee/payroll action used the workspace's current month.

- Set up a company, warehouse, cashbox and bank, five customers, three suppliers and three stock items. Posted opening capital against the configured register and 24 separate dollar journals at 3.75. The model tracks the register and the standard automatic cash account separately.
- Posted 720 purchases and 720 sales, each split into 180 cash and 540 credit. Of the sales, 103 went through draft then posting and 240 included tax plus discount. Verified 360 partial-settlement vouchers. Purchasing item A in packs of three and selling individual units exercised unit conversion.
- Verified 240 source-linked partial sales returns, 72 supplier returns, 72 complete depletions of item C, 24 expense vouchers, eight reversals, and one payroll posting. The oracle computed inventory and COGS independently in integer minor units using proportional rounding from tracked quantities and carrying values, including released cost from the actual source sale.
- Checked 3,576 invoice lines and 2,145 linked documents against amounts and expected journal legs. Including 25 standalone journals, all 2,170 journals balanced. Verified 1,882 stock states, 27 complete reconciliations, 54 trial balances and 27 inventory reports. At each reconciliation, document numbers were unique, no draft remained, SQLite integrity was OK and foreign key checks were empty.
- Verified 1,802 retries plus eight after closing a period and reopening SQLite. All 33 rejected operations preserved workspace contents and issued numbers. These comprised one injected journal-line failure via a disposable temporary trigger, eight duplicate reversals, eight insufficient-stock commands with a valid first line, eight conflicting retries and eight writes within a closed period.
- Exported 10,013,039 JSON bytes, restored into a separate database, reopened, reconciled and compared all 31 portable tables plus issued document numbers. Original and restored SHA-256 matched at `c7f07a320e16010fe3b41b57ec7e8e6696b433080e4e559962d6cca973f1b858`.

### Final checks in minor units

| Measure | Result |
| --- | ---: |
| A, 960 units | 881,956 |
| B, 960 units | 1,156,369 |
| C, zero units | 0 |
| Inventory GL and inventory report | 2,038,325 |
| Inventory variance | 0 |
| COGS net | 5,485,111 |
| Customer receivables | 7,155,000 |
| Supplier payables | 5,405,358 |
| Rial trial balance turnover, each side | 31,729,647 |
| Dollar trial balance turnover, each side | 192,840 |

Currency totals remain separate. Customer and supplier amounts come from expected posting legs matched against the actual per-account trial balances. This does not verify a separate aging report.

## Timing and limits

Linux x64, AMD EPYC 7763, four available logical CPUs, SQLite 3.54.1 in WAL mode. P95 trial balance was 241.691 ms, inventory report 25.094 ms and retry 1.722 ms. Single observations for JSON export and restore were 469.372 and 1,340.407 ms. Process peak RSS reached 422,996 KiB. The test retains timing arrays, model data and serialized backup data. No forced GC, controlled memory isolation or leak attribution was attempted. Reconciliation duration includes QA-only aggregate joins and SQLite checks. The final checkpoint took 4,180.882 ms, including an inventory report of 17.794 ms. Do not interpret this total as application report latency.

This is a serial, file-backed command exercise under a compressed business calendar. It does not establish multi-hour stability, cross-process crash recovery, simultaneous clients, real browser or transport behavior, native Android or Hybrid performance, frame rates, synchronization, physical stock counts, stock transfers or inventory adjustments. Bank transfers and cross-currency conversions remain outside this run. It complements separate volume measurements and device checks.
