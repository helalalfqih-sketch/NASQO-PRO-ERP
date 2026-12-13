# Financial ingress and precision coverage — source-bound C1 assessment

## Defensible dashboard

**The 331/331 local pass result is real scoped evidence. It does not establish 17/17 ingress completion or 10/10 precision completion.** Every required item is mapped below; none meets the complete original cross-platform acceptance contract.

| Measure | Observed or assessed numerator / denominator | Meaning |
| --- | --- | --- |
| Local C1 test execution | **331/331 PASS**, 0 fail, 0 skip | 33 test files selected by CLI, plus 2 imported test modules; one run, not 35 separately invoked suites. |
| Required ingress mapping | **17/17 mapped** |Coverage inventory only. |
| Complete ingress acceptance | **0/17 FULL** | 15 PARTIAL; 2 BLOCKED. |
| Required precision mapping | **10/10 mapped** |Boundary inventory only. |
| Complete precision acceptance | **0/10 FULL** | 7 PARTIAL; 3 BLOCKED. |
| Financial registry closure | **0/4 CLOSED** |ACC-001,ACC-002,INV-001,JOURNAL-001 remain short of original closure. |
| Last independently verified authoritative registry | **9/28 CLOSED** | 4 CI_VERIFIED, 2 IN_PROGRESS, 13 BLOCKED. Mapping and new test counts do not change it. |

`PARTIAL` means positive/negative scoped evidence exists but the complete path/platform/restart/independent conditions remain incomplete. `BLOCKED` means a known source defect or missing required native/consumer execution prevents acceptance, even where related tests pass. `FULL` requires all original applicable conditions independently established on the exact integrated source. No row qualifies.

This matrix is a read-only assessment. No new tests were added or run **for this matrix**. Separate reviewer carrying controls have their own source lock and report.

## Source and evidence binding

- Executed C1: `c110e16ec20fb8d8a180c9117fc1ebddd3276796`.
- Published same-tree alias: [`5169a46398d977a18ed88e0c238357482873f7ca`](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/5169a46398d977a18ed88e0c238357482873f7ca).
- Independently verified common tree: `8218bf80e452f55abebbaadd48ef59a6563d6d0e`. Native source URLs use the published alias, not the unpublished local commit.
- Command/environment/source hashes: `../final-candidate/financial-execution.json`; actual execution18:00:56–18:01:15 Asia/Aden,13December2026.
- Raw TAP: `../final-candidate/financial-continuation.tap`; SHA256 `08c93b0a716b1256a1ce97b01e000cd59ab24d931629536b7014f523900aa453`.
- All 33 selected test-file SHA256 values independently match immutable C1. Its `import-restore-safety.test.ts` also imports `tests/restore/web-restore-fx.test.mjs` and `tests/restore/web-legacy-collection.test.mjs`. These2 source blobs are pinned separately; they are not additional CLI suites or tests beyond331.
- `C1-TAP-SOURCE-INDEX.json` contains all 331 actual TAP titles, ordinals/lines, source declarations, blobs and native URLs, with no unmatched/ambiguous case. T001–T331 below identify those observed PASS records. They repeat across rows and must not be added as distinct tests.
- Original requirement input: attached `Pasted text(20261213-143614).txt`, sections05/06. Exact17 ingress,10 precision and10 input-family names are preserved in the structured companion.

Original acceptance requires valid-input acceptance **and** invalid-input rejection **and** zero unauthorized financial/protected mutation **and** durable rejection after restart **and** applicable Web/installed Android behavior **and** independent approval. A parser unit, same-process snapshot or mocked bridge proves only the part it exercises.

## Seventeen financial ingress paths

Restart references identify explicit reopen/restore-persistence controls. They do not mean every case in the row was repeated after restart. “Not established” describes the mapped evidence, not necessarily a product failure.

| Ingress / assessment | Exact C1 positive and negative evidence | Reopen evidence | Remaining original conditions |
| --- | --- | --- | --- |
| `account_opening` — **PARTIAL** | Positive: T216, T241, T301, T302. Negative: T002, T241, T242, T303, T306. Direct master opening12.5, historical opening12.3456 and two-sided opening voucher controls; exact invalid checksum-consistent opening restore is rejected before replacement and remains unchanged after reopen. | Valid persistence: T002, T301, T302. Rejected persistence: T002, T303, T306. | No complete original grammar × direct/edit/import/restore × installed-native matrix; opening master and opening voucher are distinct paths. |
| `credit_limits` — **PARTIAL** | Positive: T216. Negative: T215, T241, T242. Legacy master accepts Arabic creditLimit1234.56; master and collection restore reject malformed/unsafe limits with atomic snapshots. | Valid persistence: Not established. Rejected persistence: Not established. | Dedicated positive live credit-limit update and per-limit rejection persistence after restart are not established by cited cases; no same-source native acceptance. |
| `journal_amounts` — **PARTIAL** | Positive: T006, T199, T239, T257. Negative: T007, T228, T239, T280–T284. Balanced exact account-specific journal legs; localized amount; nonnegative journal minor contract; invalid rows, both sides, foreign identities, malformed text and unsafe projection reject. | Valid persistence: T199–T203, T210. Rejected persistence: T156, T209. | Strong scoped posting evidence is not complete all-caller grammar and installed Android proof or qualified JOURNAL-001 acceptance. |
| `invoice_lines` — **PARTIAL** | Positive: T008, T009, T011, T013, T130, T240, T289–T294. Negative: T106–T109, T188, T190, T240, T308–T312. Create/draft/edit/post, quantities/prices/bonus/discount/tax, warehouse and currency identities, manual input preservation, linked returns, exact persisted legs and summary. | Valid persistence: T200–T203, T210, T268, T330. Rejected persistence: T209. | Negative cases mostly compare current SQLite state; no one-to-one reopen proof for every field/grammar and no current native command counterpart. |
| `payment_amounts` — **PARTIAL** | Positive: T010, T015, T016, T269, T271, T273. Negative: T240, T270, T276, T278, T286, T311. Partial settlement, receipt/payment register and journal identities; omit versus explicit zero; malformed/unsupported paidAmount and forged linkage; atomic second-leg failure and restore. | Valid persistence: T275, T288. Rejected persistence: T275, T288. | Restart proof covers selected settlements, not all payment paths and numeric families on both runtimes. |
| `transfers` — **PARTIAL** | Positive: T017, T018, T153, T186, T240, T295, T296. Negative: T240, T279, T303, T304, T307, T314. Cash/FX remittance and stock transfer contexts; exact paired legs, retry, reversal, explicit rate, underflow/overflow and source conflicts. | Valid persistence: T153, T295, T296. Rejected persistence: T303, T304. | Cash, stock and currency transfer semantics cannot be collapsed into one completed route; installed counterparts and full identity/grammar combinations remain unproved. |
| `exchange_rates` — **PARTIAL** | Positive: T152, T161, T216, T218, T244, T246, T247, T260, T262. Negative: T001, T129, T239, T240, T249–T251, T260, T262, T279. New interactive floor distinguished from historical0.00001/subfloor; valid historical zero sentinel only for recognized sources; negative/zero/malformed/exponent/unsafe new values reject. | Valid persistence: T152, T153, T247. Rejected persistence: T001, T156–T158. | Policy-sensitive sentinel support is not universal zero-rate acceptance. All native ingress/reopen and all currencies' supported precision remain incomplete. |
| `stock_quantities` — **PARTIAL** | Positive: T178, T179, T186, T289, T291, T316. Negative: T106–T108, T180, T181, T240, T241, T285. Direct/bulk counts, approved quantity, packs/fractional quantities, zero, warehouse isolation, journal fault rollback and preserving posted provenance. | Valid persistence: T178, T179, T182, T186, T316, T317. Rejected persistence: T181, T317. | Negative Web stock policy differs from legitimate signed native stock. Same-SHA installed commands and all numerical field families are not complete. |
| `carrying_costs` — **BLOCKED** | Positive: T055, T056, T094, T172–T174, T182, T264. Negative: T180, T241, T252–T256, T267, T317. Original exact301minor and sell-out controls, high-precision historical cost, pending-cost preservation and unsafe arithmetic rejection passed on C1. | Valid persistence: T055, T056, T094, T174, T178, T179. Rejected persistence: T317. | C1 later reproduced valid13-unit WAC summary rejection despite331PASS. Frozen Web recovery is separately reviewed, not integrated; native producer still not executed/bounded. Current valuation is not dated historical evidence. |
| `catalog_prices` — **PARTIAL** | Positive: T187, T189, T195–T197, T326–T331. Negative: T188, T190, T241, T328. Purchase default differs from carrying cost and sale price; omit/zero/clear, manual price and same-currency rules, Web raw JSON/SQLite compatibility and no unexpected journal. | Valid persistence: T326–T328, T330. Rejected persistence: T328. | CAT-PRICE-001/Issue50 has separate native persistence/bridge/export/import/upgrade/UI owner contract; PR73 staged host evidence is not product integration. |
| `unit_conversion_factors` — **PARTIAL** | Positive: T186, T198, T323, T326, T330. Negative: T108, T193, T241. Existing second-unit pack conversion and fractional transfer/purchase control; count2 hexadecimal/malformed import rejects; undefined/inactive unit and currency relabeling guard. | Valid persistence: T186, T330. Rejected persistence: Not established. | All count2/count3 combinations, malformed/zero/negative/exponent/overflow and negative persistence after reopen are not established separately; no current native parity claim. |
| `imports` — **PARTIAL** | Positive: T165–T167, T216, T218, T244, T246, T319, T320. Negative: T167, T171, T215, T217, T241, T243, T245. Master-only cards, batch rollback, legacy posting services and real SQL/SQLite import; original approved costs and card stock remain protected. | Valid persistence: T162, T182, T323, T329. Rejected persistence: T002. | Some reopened evidence belongs to restore/quantity approval, not each standalone import API. All source formats/identities and native command imports remain incomplete. |
| `legacy_SQL` — **PARTIAL** | Positive: T081, T082, T246, T319. Negative: T211, T213, T245, T250. Production SQL importer exercises valid archival decimal/exponent/high-precision cost/small rate and malformed consumed fields; byte-preserving SQL/gzip preflight; calendar/rollback protects related records. | Valid persistence: Not established. Rejected persistence: Not established. | A dedicated SQL-path post-rejection restart assertion for every field is not established by cited cases; no installed legacy import acceptance. |
| `raw_JSON` — **PARTIAL** | Positive: T062–T064, T148–T150. Negative: T057–T061, T147, T150, T151, T170, T259. Original raw token is checked before ordinary decode;90071992547409.91 is explicitly rejected, not rounded. Exact zero,1.25,1e-3 and accepted historical micro-rate retained. | Valid persistence: T001, T068, T069. Rejected persistence: T001, T002. | Loopback/custom service, actual mounted HTTP and backup decode are distinct. End-to-end native raw bytes/encrypted formats and every consuming ingress remain incomplete. |
| `backup_restore` — **PARTIAL** | Positive: T068–T070, T152, T154, T155, T159, T160, T162, T164, T329. Negative: T071–T077, T132, T133, T156–T158, T163, T164, T242, T251. Ordinary/gzip JSON, real SQLite, exact snapshots, checksums/relations, current confirmation+safety backup, historical FX and preserved FISC locks; whole populated table checks in selected restore cases. | Valid persistence: T068, T069, T131, T152, T162. Rejected persistence: T002, T132, T133, T156–T158. | ZIP recognition is not encrypted backup decryption/restoration. Supported encrypted formats, native restoration/migration and installed exact-source full parity remain not established. |
| `Hybrid_requests` — **PARTIAL** | Positive: T005, T148, T149. Negative: T005, T147. JavaScript bridge blocks nonfinite nested request before postMessage and validates inbound raw tokens; historical1e-5 response accepted. | Valid persistence: Not established. Rejected persistence: Not established. | This is JS bridge contract execution with test transport; no actual Dart command invocation, installed WebView, protected SQLite changes or restart proven by these cases. |
| `native_commands` — **BLOCKED** | Positive: Not established. Negative: Not established. No Dart/Flutter or installed command execution in the C1 331-test run. 'native' in several Web test names denotes data format or original record, not an Android execution. | Valid persistence: Not established. Rejected persistence: Not established. | PR74 staged API30/36 evidence and host suites are separately source-bound and cannot be pooled into C1. Need owner-integrated source, exact all-command negative/positive protected-state and restart evidence. |

All 17 rows retain the common missing conditions: applicable same-resulting-source installed Android execution, complete per-path family/control inventory, protected-state persistence for every required rejection path, and qualified independent financial acceptance. No evidence justifies omitting `erp_state` or weakening an original assertion.

## Ten precision boundaries

| Boundary / assessment | Exact C1 positive and negative evidence | Explicit reopen evidence | Remaining original conditions |
| --- | --- | --- | --- |
| `money_math` — **PARTIAL** | Positive: T219, T222, T223, T226, T231, T235, T237, T253, T255. Negative: T220, T221, T224, T225, T227, T229, T230, T232–T234, T236. Both sign limits, invalid operands, zero denominator, safe minor limits, lossy major rejection and parser parity; deterministic1728 strings compare parsers. | Not established | Utility parity does not certify every production call, arbitrary currency scale or current native producer. |
| `monetary_aggregation` — **BLOCKED** | Positive: T048–T054, T257, T261, T263–T266, T268. Negative: T227, T267. Exact opening/journal addition, cancellation, subcent conversion then display rounding; supplier, expense, inventory, dashboard and trend totals. | T268 | C1 valid WAC summary later fails. Frozen Web recovery passes independently58+3, but is not current integrated source/native accepted producer. |
| `report_projection` — **BLOCKED** | Positive: T026, T028–T030, T098–T104, T127, T257, T260, T262. Negative: T065–T067, T103, T258, T260, T262, T267. Original trial/statement/balance/currency/draft/reversal and unavailable estimate controls; monetary conversion rejects unsupported representation. | T055, T056, T094, T268 | C1 does not activate new historical owner report. Current PR65 owner snapshot recovery and nullable-actual UI/export adoption are separate; original full report/consumer contract remains incomplete. |
| `JSON_serialization` — **PARTIAL** | Positive: T148, T149, T247. Negative: T005, T147, T258, T259. Accepted exact values retain numeric/string identity on roundtrip; unsupported monetary projection is rejected without rewriting original row. | T247 | Not every report/export serialization route or current native producer verified on same resulting source. |
| `raw_financial_JSON_tokens` — **PARTIAL** | Positive: T062–T064, T148, T149. Negative: T057–T061, T147, T150, T151, T170. Large raw decimal, expanded imprecise decimals,1e309 and1e-400 rejected before silent Number normalization; exact ordinary tokens accepted. | T001 | Same raw token guarantees still require all native bytes/command and encrypted restore routes. |
| `HTTP_transport` — **PARTIAL** | Positive: T001, T068, T069, T150, T171. Negative: T001, T071, T072, T169–T171. Actual mounted Express and actual loopback requests; atomic invalid payloads and explicit durable before/after evidence for selected requests. | T001, T068, T069 | Not all 17 financial ingress routes ×10 input families × positive/negative × reopen combinations; no rendered browser inference from form units. |
| `native_bridge_transport` — **BLOCKED** | Positive: T005, T148. Negative: T005, T147. C1 tests execute the JavaScript bridge protocol and inbound parser only. | Not established | No actual Flutter bridge/SQLite command or installed Android execution in this suite; independently source-bind native host/device evidence after producer and ownership completion. |
| `SQLite_persistence` — **PARTIAL** | Positive: T055, T056, T094, T162, T174, T199–T203, T210, T268, T330. Negative: T001, T002, T132, T133, T156–T158, T209. Actual file close/reopen and PRAGMA checks for specific valid postings, exact snapshots and selected rejected operations. | T001, T002, T055, T056, T094, T132, T152, T162, T174, T199–T203, T210, T268, T330 | Do not extend selected equality proofs to unexecuted formats, native commands or all input families; Web uses31-table snapshots in a specific restore case, staged native comparator has a distinct schema. |
| `backup_inspection` — **PARTIAL** | Positive: T003, T062–T064, T070, T079–T084, T097. Negative: T003, T057–T061, T071, T086–T093, T151, T259. Raw tokens, ordinary/gzip bytes, real SQLite header/preflight, malformed/truncated/checksum/size limits and ZIP recognition. | Not established | ZIP recognition does not prove encrypted archive/password/contents compatibility; inspection alone is not restoration or persistent integrity. |
| `backup_restoration` — **PARTIAL** | Positive: T068, T069, T152, T154, T155, T159, T160, T162, T164, T325, T329. Negative: T002, T071, T072, T132, T133, T156–T158, T163, T164, T242, T251. Authoritative snapshot and collection restores retain approved legacy precision, source-specific FX sentinel and fiscal lock; rollback and safety backup controls. | T002, T068, T069, T131–T133, T152, T156–T158, T162 | Encrypted formats, native migrations, installed restores, and all report/export consumers after restore need same-source evidence and owner acceptance. |

The example `90071992547409.91` is a **successful explicit rejection** control under the supported representation, not a successful exact numeric roundtrip. Ordinary zero,1.25,1e-3 and historical0.00001 have separate positive controls. Rejection is never counted as “value preserved.”

## Required input families

These are observed controls across the cited scopes, not a 170-cell proof that every family was tested at every ingress. No 170/170 completion is claimed.

| Required family | Actual C1 evidence | Interpretation |
| --- | --- | --- |
| `malformed_grouping` | T001, T128, T215, T229, T233, T237–T241 | Examples1,23 and١٬٢٣ reject; valid grouped1234.56 accepts. Not a complete family-by-ingress grid. |
| `Arabic_and_Persian_numeric_input` | T031, T105, T128, T130, T216, T218, T231, T235, T238–T240 | Arabic and Persian forms tested at parsers and selected actual writes; no current installed all-command proof. |
| `ambiguous_decimal_separators` | T128, T229, T233, T238–T240 | Mixed separators and internal spaces reject; valid Arabic decimal and grouping retained. |
| `invalid_exponent_values` | T001, T060, T061, T129, T217, T229, T233, T248 | New financial text exponent policy differs from archived numeric exponent support. Historical1e-5 remains supported where authorized. |
| `overflow` | T001, T057, T219, T220, T223, T224, T227, T240, T267, T279 | Safe-minor and unrepresentable-major boundaries reject before mutation in selected routes. |
| `underflow` | T001, T060, T129, T147, T279 | Raw1e-400 and FX zero-result underflow reject; this is not every stock/unit-factor lower-bound control. |
| `invalid_exchange_rates` | T001, T129, T156–T158, T161, T239, T249–T251, T260, T262 | Explicit invalid modern rates rejected; recognized legacy zero sentinel preserved only by its existing contract. |
| `legitimate_zero` | T062, T067, T128, T178, T179, T197, T253, T255, T266, T269, T328 | Known zero is preserved where allowed; required nonzero financial posting remains rejected. No universal zero rule. |
| `valid_historical_precision` | T002, T152, T174, T216, T218, T244, T246, T247, T264, T266 | 0.123456789 costs,12.3456 opening/archives and0.00001 rates retained in scoped tests; native projection must not round unbooked legacy rows. |
| `missing_required_values` | T001, T107, T108, T128, T129, T230, T234, T239, T240, T280 | Empty required amount, missing/foreign reference, invalid null rows and missing new FX rate reject in selected calls. |

## Later recovery evidence remains separate

### Carrying-value recovery

After331-pass C1, a real opening10×100 plus purchase3×150 reproduced a valid13-unit WAC summary rejection: C1 rebuilt1450 from derived average111.53846153846153. The old green run and earlier scoped precision ACCEPT therefore do not close this boundary.

The isolated Web proposal is frozen by patch SHA256 `5169d905c21b83813e4499758e53437353b74fe8894e071e4bbe1f503ffd8956`. The reviewer independently executed58/58 money controls plus3/3 additional HTTP/reopen/marker/backup controls, verified all five exact source blobs and unchanged original test prefix, and issued scoped technical ACCEPT in `../independent-review/WEB-CARRYING-REVIEW.md`. The author-run33-file selection reports339/339; related host32/32; builds succeed. These are separate-source results, never appended to331 or used to mark C1 complete.

The native proposal remains frozen and NOT_TESTED, with per-item baseline query cost and expanded shared-file ownership unresolved. Native eligibility must preserve signed booked values, known zero, pending/unverified priority and unbooked precise legacy costs. A current carrying field is not dated historical valuation proof.

### Historical report owner

The earlier root disposable report experiment is superseded by actual PR65 source. Its old null-versus800 and BEGIN IMMEDIATE failures are not attributed to the current owner.

The newer owner adoption has now been independently reviewed on exact HEAD `16b75afa6fbcabb6f34e9cd274534646576f27f4`, sqliteDb `cbd6f8faadee150cedff6888cc7a72c488b07443`: original snapshot/lifecycle plus optional/HTTP/WAL and unchanged unified suite **20/20**, separate reviewer mounted HTTP **4/4**, no skips. The original test handoff and lifecycle bytes are unchanged. Current raw [CI 49129060853](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49129060853) logs were retrieved and read: **3/3 jobs SUCCESS**. The existing `OWNER-REPORT-REVIEW.md/json` records **ACCEPT for primary and optional snapshots only**. The old ecd mixed-snapshot failure is historical and corrected on this owner source.

This later result does not change the C1 matrix. Integration into the current 15-job PR68 source, nullable actual UI/export adoption and full INV-001 acceptance remain pending.

### External staged Android evidence

The [PR65 owner handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7674721373) reports PR74 staged API30/36 rejection20/20 per API,27-table equality/restart and a distinct native blob/APK. It is not all 17-ingress acceptance, C1-native execution or proof of actual AUDIT04 source integration. It is not pooled into the local result.

## Protected and related contracts

- FISC-001 keeps its existing CLOSED status. T131–T134,T181,T209 and fiscal posting/reversal controls are regression evidence; no new FISC closure or reopening.
- JOURNAL-001 T199–T210 cover exact account identities, cash/credit purchases/sales, discounts/tax/partial payments, original-source returns, retries, reversal, rollback, fiscal rejection and reopen. This remains scoped technical evidence without external qualified acceptance.
- INV-001 current301minor conservation and current carrying correctness do not prove all historical cutoffs, source linkage, snapshot, unavailable-consumer and currency contracts.
- CAT-PRICE-001 / Issue50 sits outside the28 registry denominator. Web T326–T331 and manual/currency controls do not settle native storage, bridge, export/import, migration or UI owner acceptance.
- Earlier12-job static workflow preservation and inherited19PASS/2FAIL standalone diagnosis remain separate evidence. This matrix neither approves the newer larger integrated workflow nor waives inherited failures.

## Reproducibility

Run `python qa/claude-financial-closure/20261213-a268/coverage/index-c1-evidence.py` from the main checkout to verify C1 log/source linkage without executing product tests. It reads immutable Git source and writes only this QA subtree. The complete structured matrix and source index are retained alongside this document.

For the next integrated candidate, add a separate exact resulting-SHA execution and independent decision. Preserve C1 as historical evidence. Update closure denominators only when the original conditions and authorized independent acceptance are actually satisfied.

