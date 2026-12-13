# NASQO-PRO-ERP: 04:00 Asia/Aden checkpoint
Timestamp and evidence hashes:
```
2026-12-13T04:07:00+03:00
v24.24.0
5491540d32cf115f965f04f797b730322be350a239e2f465788ed439d99afc2b  report-outcome-before.tap
9a98a5c923a9ee25a7d6ad1c675fd9b9ea3091425c5e1b9914d725c0de5160da  report-outcome-after.tap
98f1444d93ac397211c55e0c06fa91f31f7964a38f453399f1302e0399e819c2  report-outcome-regression.tap
7658457bfae235c06c681326223a1d695ff99809c221b7e77c7edadb93c4a129  report-outcome-web.log
cabdeb6cb607ffc5cf63cc3d85525056e5e02df910cb3dd9a4a33fe2aa2914ef  report-outcome-hybrid.log
91878773284bd202b0a66a641b366d97ebd8b7ac336c9ea66f060afde674a6a9  historical-cutoff-probe.mjs
e29c5a744285d72e05c5bca5e716dc9158c3af6f8edecb5ad5b8ab3f2391cfb0  historical-cutoff.tap
```
- Draft PR #59, branch agent/dot-erp-master-360-20261213, verified remote head `d8496f29c926cbfc3699fe8520be916b2f1ee72f` (exact local/remote tree `45471977e6ceed45ac3f0223fc6570c97aa71186`). Main unchanged at `0336af94f47885fbe9b0d9f676ee2832c88f1207`. No merge, deploy, data access, signing, or CI dispatch. GitHub exact push and pull_request runs returned none when checked.
- Scoped output correction: simulated popup returns null with noopener, browser-download dispatch cannot prove saved file, native confirmations keep same transport. PDF preview now requested not opened/printed; Excel/CSV downloads requested until confirmed native saved; share delivery not claimed; PNG cancellation stops remaining pages. Separate supplier row pagination and browser popup detection not fixed. Not browser, Android or physical printing acceptance.
- Same 6 focused assertions in disposable source pair: baseline `467904e836c89a009257c7231ce1a656bc33fcb6` 0/6 exit 1; candidate 6/6 exit 0; separate source/Node reviewer reran 6/6, no skips. Combined scoped regression 62/62 (overlaps focused pack, not additive); Web and Hybrid builds exit 0. The earlier wider 84/84 belongs only to the previous head.
- Focused command: node --test tests/report-output-outcome.test.mjs. Combined command: node --import tsx --test --test-reporter=tap tests/report-output-outcome.test.mjs tests/qa-report-serialization.test.ts tests/balance-sheet-inventory-estimate.test.mjs tests/balance-sheet-inventory-currency.test.ts tests/local-backup-default-policy.test.mjs tests/unified-sqlite-download-result.test.mjs tests/reference-account-manager-paging.test.mjs tests/catalog-sale-prefill-policy.test.mjs tests/fiscal-restore-boundaries.test.mjs tests/erp-financial-read.test.ts tests/erp-crud.test.ts tests/restore/web-restore-fx.test.mjs tests/inv-001-exact-valuation.test.ts. Builds: npm run build; npm run build:hybrid.
- New historical **Web/Server blocker**, not posting mutation. Run `env -u NASQO_SQLITE_PATH NODE_ENV=test node --experimental-strip-types --test --test-reporter=tap historical-cutoff-probe.mjs` with an exact candidate checkout in ./repo. Synthetic in-memory SQLite, Node 24.24.0. Independently reproduced and reran 0/2 exit 1: Nov purchase 1×10, then Dec buy 1×30, optionally Dec sell one. November GL stayed 1,000 minor and report qty stayed 1; November inventory value shows 20 for cost/avg and 30 for last in both cases. Snapshot verified not changed by reading. If present qty equals historical qty, current valuation_minor also contaminates book-cost report. Source server/sqliteDb.ts 4659–4675 and 4827–4856. First harness error captured separately (incorrect GL join); corrected proof fails on values, not harness. Do not guess an authoritative historical valuation or reopen previously accepted IDs without mapping.
- Catalog audit exact prior code still applicable to unchanged functions: SQLite 0/2 and source-function probe 1/3; sale default 3500 persists, distinct purchase price 2500 not persisted, zero quantity allows Web avgCost=2500 (not journal corruption), changing to unit pack 12 replaces manually entered 3200 with 42000. #50 remains OPEN; document rule for unit conversion/override, preserve opening and use dedicated nullable purchase-default fields and backward compatibility. Governance comment #7661059108 does not appoint a writer. No changes to catalog this checkpoint.
## Ten workstreams
| # | Verified change / remaining next action |
|---|---|
|1 Integration | PR59 fast-forward; no final reconciled candidate, PR20/30 divergence and #57/#58 overlap still open. |
|2 Catalog | Two isolated probe families identify purchase default, Web zero-unit cost and manual override gaps; separate versioned storage and unit contract next. |
|3 Accounting | Historical cutoff mismatch proved on real synthetic Web SQLite on two paths; next reconstruct by authoritative dated valuation events and verify reversals, warehouses/currencies before fix. |
|4 UI/UX | Account-manager host paging remains prior evidence; real WebView/IME/Back and freeze root cause still unverified. |
|5 Home/Perf | No device timeout repro, physical Profile unavailable; existing runtime evidence unchanged. |
|6 Backup/DB | Relevant regression pack included; native backup/restore not independently accepted. |
|7 ERP/CRUD | Scoped existing Node/SQLite checks passed in combined pack; full journey inventory unknown. |
|8 Reports/global | Document feedback corrected and scoped independent QA 6/6; supplier pagination/physical printer and international acceptance open. |
|9 QA | 62/62 scoped Node/SQLite; actual Browser/device/candidate CI not established. |
|10 Release | No signed work authorized; exact signed candidate/deployment blocked, previous non-signing checks not counted as approval. |
Per-workstream task denominators NOT_MEASURED. No verified live worker remains after checkpoint; scheduled resume every two hours 04, 06, 08, 10, 12, 14, 16 Asia/Aden.
## Progress A–E
A: Registry 9/28 recorded; current final candidate I18N/ARCH 0/2, financial 0/4, PERF 0/1, release IDs 0/12, original browser 0/18, signed 0/5. No new gate closure.
B: #57 skills present 10/10 and structurally verified 10/10; working application and independent review closure NOT_MEASURED; PR20 CI 10/10, PR30 10/11; PR59 exact CI not run; reconciled final CI not established. Android financial 0/2, true Hybrid 0/2, performance parity 0/6 and speed 0/6, exact upgrade preflight 0/5, physical Profile NOT_MEASURED.
C: #50 #51 #52 #53 #54 #56 each 0/1 independent closure; total 0/6, Home Flutter timeout separately 0/1.
D: Routes/screens/buttons/actions/business operations/modules/accounting/CRUD/UI/security and total defect counts not measured; scoped regression 62/62 on exact tree, 0 skips, plus 0/2 historical report probes. Commit contains one scoped correction independently verified in source/Node only; no product acceptance.
E: Campaign merges 0, reconciled exact candidate not established, main unchanged, production/Play/main merge NO-GO, overall weighted readiness NOT_CALCULATED.
Next: establish authoritative historical item/warehouse valuation sources and legacy fallback limits before altering cost logic. Continue non-overlapping catalog unit/default contract or safe reproducible CI work if blocked.
