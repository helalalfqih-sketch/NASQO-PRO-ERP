# Exact-source conditional snapshot host evidence

Source: `e9ec5072a18e9608224368eb4b7618734c133fd0`
Tree: `5cfeee48c76e522320ce087635c0f6d07da54634`
Run: https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49123757734

This is implementer verification of freshly executed host evidence. Financial owner acceptance, installed Android acceptance and PERF001 closure are separate and remain unclaimed. All values below come exclusively from this run; historical source 3a9fc results are not pooled.

## Measurements

Linux Flutter 3.29.3 + actual production SQLite FFI/protocol; Node 24.12.0; same fixture and process for interleaved baseline/candidate reads. N means synthetic posted free invoices, with 2N journal legs and N/10 inventory items. The percentage applies to inventory rows whose quantity remains unverified. Each variant has five timed unchanged-refresh samples after one initial full read. Timing is native handler plus UTF-8 encoding; client parsing, rendering and physical bridge transport are excluded. With five samples, nearest-rank p95 is the maximum sample.

| Invoices | Unverified inventory | Baseline p50 ms | Conditional p50 ms | Baseline p95 ms | Conditional p95 ms | Baseline request+response bytes | Conditional request+response bytes |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10,000 | 0% | 296.299 | 8.557 | 332.249 | 16.134 | 9,309,566 | 518 |
| 10,000 | 5% | 405.143 | 19.469 | 436.115 | 21.016 | 9,320,166 | 518 |
| 50,000 | 0% | 1906.396 | 20.077 | 1940.817 | 20.926 | 46,661,566 | 518 |
| 50,000 | 5% | 1382.651 | 9.095 | 1404.904 | 13.492 | 46,714,566 | 518 |
| 100,000 | 0% | 3689.109 | 13.545 | 3765.747 | 22.502 | 93,351,569 | 518 |
| 100,000 | 5% | 3338.069 | 9.694 | 3454.471 | 16.797 | 93,457,569 | 518 |

Every timed row has 81 to 44 SQL read statements, 1 to 0 full snapshot materializations, and zero write statements. The 44 reads include the existing workspace-readiness work. Conditional request and reply are 259 bytes each. These are encoded envelope sizes, not a physical bridge timing result.

## Initial full-read limitation

Both variants still materialize the complete snapshot on their initial read. The conditional initial read executes 85 SQL read statements against 81 for the baseline and adds 157 encoded bytes. These are single sequential prepared-fixture observations, not cold-start measurements. Changed database revisions also retain the full-snapshot path.

| Invoices | Unverified | Initial baseline ms | Initial conditional ms |
|---:|---:|---:|---:|
| 10,000 | 0% | 357.903 | 303.845 |
| 10,000 | 5% | 466.950 | 395.119 |
| 50,000 | 0% | 2136.280 | 1964.129 |
| 50,000 | 5% | 1568.706 | 1429.992 |
| 100,000 | 0% | 4230.435 | 3746.070 |
| 100,000 | 5% | 3758.167 | 3463.908 |

## Memory observations

All values are bytes. RSS is sampled in the shared process; HWM is the maximum logged process lifetime high-water reading. Fixture construction, previous samples and the full-table oracle contribute to this process. No attributable Android, WebView or total-memory improvement is established. The client additionally retains snapshot JSON and reparses unchanged replies; neither client parse time nor heap is in the native timing.

| Invoices / unverified | Baseline RSS range | Conditional RSS range | Recorded process HWM |
|---|---:|---:|---:|
| 10,000 / 0% | 289,439,744–295,407,616 | 237,559,808–375,152,640 | 393,326,592 |
| 10,000 / 5% | 286,359,552–318,545,920 | 250,462,208–360,501,248 | 419,651,584 |
| 50,000 / 0% | 719,495,168–778,870,784 | 564,879,360–1,055,940,608 | 1,318,338,560 |
| 50,000 / 5% | 726,441,984–787,689,472 | 558,948,352–1,056,931,840 | 1,146,060,800 |
| 100,000 / 0% | 1,238,806,528–1,362,132,992 | 937,418,752–1,925,894,144 | 2,112,221,184 |
| 100,000 / 5% | 1,203,933,184–1,374,507,008 | 938,893,312–1,928,593,408 | 2,357,301,248 |

## Data preservation and correctness

All six scenarios have matching before/after schema and all-table manifests across all 26 SQLite tables, with no excluded fields, zero timed write statements, integrity_check=ok, and no foreign-key errors. IDs, currencies, metadata and duplicate row multiplicity are included in the canonical manifests. The full serialized snapshot is equal for every baseline and conditional read. Journal debit and credit independently match N × 901 minor units in the synthetic SAR fixture. This establishes read preservation for this fixture, not universal financial correctness.

Raw row contents and database files are not included in the artifacts. Verification checks source-bound executed assertions, full manifest equality, recomputed aggregate hashes and raw log/JSON equality; it cannot reconstruct row hashes from absent database bytes.

| Invoices / unverified | Preserved raw rows | Journal debit = credit, minor units | Raw aggregate SHA256 |
|---|---:|---:|---|
| 10,000 / 0% | 43,032 | 9,010,000 | `1e6ce4d17da71abf8af946744efc114a1c7e1215fd4ed9ac063d189184fa1188` |
| 10,000 / 5% | 43,082 | 9,010,000 | `693e1f057045a8d4fa9e251a6eecb472268003c48d8528b483f766f21389a97a` |
| 50,000 / 0% | 215,049 | 45,050,000 | `9a8a8cf56f32274810e7ba2de391b26e9a162f938db01ab5ec622a99e7f87162` |
| 50,000 / 5% | 215,299 | 45,050,000 | `048b410483b1105fd76cc0a86d01393a127dcf2409463722dc3a2678e6b6971b` |
| 100,000 / 0% | 430,070 | 90,100,000 | `f0621fd9899b7177a82248d49215fa61287612ac9d77bdb17921f4a82452582b` |
| 100,000 / 5% | 430,570 | 90,100,000 | `a188d645ca3f39b9d421ae2b96400acc43b0eb82ca2ed540d2ce9d75a8cd550e` |

Correctness: client 65/65, native 63/63 (revision10, protocol12, financial boundary28, local commands1, schema12), runtime28 protected files, TypeScript success, hybrid bundle70files/zero security-offline violations. Flutter analyzer succeeded with --no-fatal-infos and 202 info diagnostics, zero warnings and zero errors. Build warnings remain and are not a startup-performance acceptance.

## Artifact verification

Seven published archives were checked against GitHub SHA256 and size, all 32 ZIP entries passed CRC, and all 25 inner hashes passed. All source markers bind to the exact source above. Raw JSON/log equality and all 72 samples (60 timed) were checked; percentiles and byte totals were recomputed.

| Artifact | ID | ZIP bytes | ZIP SHA256 |
|---|---:|---:|---|
| correctness | 16680570504 | 11,510 | `9af477326890236c28684aa2c51a90c29f689a8a47bc1a585cbf1739e15dfd7e` |
| native-10000-0 | 16680092257 | 5,551 | `ec383806d6bc1521a4c4f8bc5b0be9aab4623058f0fdcaa00e5e0f86e88612a3` |
| native-10000-5 | 16679997622 | 5,629 | `73258fa6b630f00ae7a529f6d84a7064f8aadc4349901e729df21d18955adb68` |
| native-100000-0 | 16680183286 | 5,542 | `f50dd2ebe57ff1ac05ba4822d6bb4df3f29597f75ece1f45365fcb7207a5f53c` |
| native-100000-5 | 16680601104 | 5,601 | `9eb65ab488f4645ff6e1d7b6540905af7077c29c9bb19da7911f423effd2605c` |
| native-50000-0 | 16680690266 | 5,551 | `35d538e3990ce31ce1650aeab44ecfc014d8b120e41c6c54de65e3a4e6edeb43` |
| native-50000-5 | 16680004036 | 5,632 | `d5e61b62475c0ddf36c258c0d5a8f22365b312479329a8200ac86a798c545bc7` |

## Unresolved acceptance

Approved quantitative budgets are null; budget acceptance remains BLOCKED_UNDEFINED. Android cold/warm startup, first usable screen, account selection, search, frame timing, ANR and physical Profile are not measured. N scales invoices, not the account list. The initial/changed snapshot remains full, and shared-process memory is not attributable to the candidate. This evidence provides no financial closure, owner sign-off, merge, release, signing or deployment approval.
