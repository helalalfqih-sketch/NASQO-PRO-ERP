# Exact-source native conditional snapshot evidence

Source: `36890916cdbebebe1e8d01f53ca8a55d9cb4e0a2`  
Tree: `915e8f29bb195e33880186459085f4612e221068`  
Run: https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49129026639

All values below are from this exact source and run. No samples are pooled from previous runs. This is implementer artifact verification; owner financial acceptance, installed Android acceptance and PERF001 closure are not granted.

## Six unchanged-refresh scenarios

N is the number of synthetic posted free invoices, with 2N journal lines and N/10 inventory items. The percentage applies to unverified inventory quantities. Linux Flutter 3.29.3 with real SQLite FFI executes baseline and conditional reads in the same process on the same prepared fixture, interleaved. Five timed samples per variant follow the first full read. Timing includes the native handler and UTF-8 encoding; it excludes client parsing, rendering and physical bridge transport. Nearest-rank p95 is the maximum of these five samples.

| Invoices | Unverified | Baseline p50 ms | Conditional p50 ms | Baseline p95 ms | Conditional p95 ms | Baseline encoded bytes | Conditional encoded bytes |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10,000 | 0% | 277.788 | 10.931 | 301.240 | 15.718 | 9,309,566 | 518 |
| 10,000 | 5% | 356.544 | 10.987 | 383.241 | 28.380 | 9,320,166 | 518 |
| 50,000 | 0% | 1247.372 | 9.900 | 1270.988 | 11.496 | 46,661,566 | 518 |
| 50,000 | 5% | 1845.736 | 15.027 | 1861.030 | 25.996 | 46,714,566 | 518 |
| 100,000 | 0% | 2428.346 | 6.512 | 2507.589 | 6.884 | 93,351,569 | 518 |
| 100,000 | 5% | 3673.322 | 12.812 | 3779.162 | 18.971 | 93,457,569 | 518 |

Timed SQL read statements are [81] for baseline and [44] for conditional reads. Full snapshot materializations fall from 1 to 0. Existing workspace readiness still performs queries. All timed writes are zero. Conditional encoded request-plus-response byte totals are [518].

## Initial full reads

Initial and changed data retain the full-snapshot path. The initial conditional read executes 85 read statements versus 81 for the baseline, materializes one full snapshot, and adds 157 encoded bytes. The single observations below use a prepared fixture and are not cold-start benchmarks.

| Invoices / unverified | Initial baseline ms | Initial conditional ms |
|---|---:|---:|
| 10,000 / 0% | 357.953 | 328.941 |
| 10,000 / 5% | 396.031 | 368.469 |
| 50,000 / 0% | 1356.776 | 1322.067 |
| 50,000 / 5% | 2094.200 | 1941.879 |
| 100,000 / 0% | 2576.656 | 2472.233 |
| 100,000 / 5% | 4268.087 | 3641.283 |

## Shared host memory observations

Values are bytes. RSS ranges and logged process lifetime high-water readings include fixture construction, previous samples and the raw oracle. They do not establish attributable Android, WebView or overall memory reductions. The client retains snapshot JSON and reparses it; client heap and parsing are outside the native measurement.

| Invoices / unverified | Baseline RSS range | Conditional RSS range | Recorded process HWM |
|---|---:|---:|---:|
| 10,000 / 0% | 288,608,256–320,913,408 | 236,707,840–364,077,056 | 402,214,912 |
| 10,000 / 5% | 292,241,408–332,677,120 | 247,029,760–368,361,472 | 439,164,928 |
| 50,000 / 0% | 720,269,312–787,017,728 | 558,084,096–1,161,568,256 | 1,254,461,440 |
| 50,000 / 5% | 720,441,344–780,840,960 | 563,212,288–1,055,846,400 | 1,302,499,328 |
| 100,000 / 0% | 1,197,547,520–1,364,017,152 | 937,250,816–1,920,684,032 | 2,102,075,392 |
| 100,000 / 5% | 1,228,976,128–1,353,170,944 | 935,960,576–1,926,365,184 | 2,400,325,632 |

## Preservation and correctness

All 26 SQLite table manifests and the schema match before and after every scenario, with no excluded fields, zero write statements, integrity_check=ok and zero foreign-key errors. IDs, currencies, metadata and duplicate multiplicity are included. Full serialized snapshots match exactly. The synthetic SAR journal debit and credit each independently match N × 901 minor units. These are fixture-preservation checks, not financial owner acceptance. Raw database rows are not archived; external verification checks the emitted manifests and aggregate hashes rather than reconstructing row hashes from absent database bytes.

| Invoices / unverified | Preserved rows | Debit = credit, minor units | Raw aggregate SHA256 |
|---|---:|---:|---|
| 10,000 / 0% | 43,032 | 9,010,000 | `b01b61f96984ca6b8260b449e27fb515a9f97752454b698b96a4b720159f79b4` |
| 10,000 / 5% | 43,082 | 9,010,000 | `04a3c0b85aeb1ec918e5714be300ff884f0e2dbd35ac3e21bd8b67f54f45ce7a` |
| 50,000 / 0% | 215,049 | 45,050,000 | `fd93befc76b621924423d246a3d4f5c883bc569a264b98de745533f7b87e9908` |
| 50,000 / 5% | 215,299 | 45,050,000 | `7443f21c2196f50416d904576d5b5c0e1bd33ab52ec9c782bdb2c7883b3fc786` |
| 100,000 / 0% | 430,070 | 90,100,000 | `a866a88bf51adc79a2166da9b086f7f8e69345b51a3ef1a034c8e1aae7872926` |
| 100,000 / 5% | 430,570 | 90,100,000 | `256bda0255aa55a2b65ec2272b21088b7ec3e59ddd44b3e4737ec3b2c185c113` |

Correctness: client 65/65 passed, native 63 passed, runtime 28 protected files passed. Analyzer diagnostics: {'info': 202}; --no-fatal-infos is used. This is not a clean-analyzer or startup-performance claim.
Discovery gate 31/31 passed separately, including both captured Android socket fixtures and original Home/current recovered PR70 preservation. The SDK reproduction is controlled and does not establish installed acceptance or the historical timeout cause.

## Artifact verification

Verified 7 outer archive hashes/sizes, 34 ZIP entries by CRC, and 27 inner checksums. All source markers match. Raw log/JSON equality, all 72 samples including 60 timed samples, percentiles, byte totals and aggregate hashes were checked.

| Artifact | ID | ZIP bytes | SHA256 |
|---|---:|---:|---|
| correctness | 16682403027 | 13,887 | `d01933a440d14b54e7d1c72332b703547254a5f8109fb41a486ae13d7a0d1dc4` |
| native-10000-0 | 16682507629 | 5,536 | `234b5af1a1b56488f4b883d8711310acd6fa8ae9e3be214da9d15f7d495639ea` |
| native-10000-5 | 16682354058 | 5,541 | `4d210208bbb9ff32767f3859c9d4b1f5fe599c846d16ccf08a494b2bd4d171d2` |
| native-100000-0 | 16682263091 | 5,515 | `77735de71ea5710a501a959315915b8c42bdc8a1bad27214dd760f424c12c26c` |
| native-100000-5 | 16682886138 | 5,661 | `3dabdac07f48be7abe807738bad5c9194c3c30651b0724a518f755aaf9763204` |
| native-50000-0 | 16681874543 | 5,574 | `6fd5e517f1982f34a9b9614a9f0bd19faa1bc28bf1a43132cddae2fbb73cc4a1` |
| native-50000-5 | 16683030396 | 5,661 | `74036c52f438a219cab531ea22c2997c08982310be01157dafbdb3b224215e00` |

Approved quantitative budgets remain null and budget acceptance remains BLOCKED_UNDEFINED. Physical Android Profile, startup, first usable screen, account selection, search, frames and ANR are unmeasured. N scales invoices, not the account list. This evidence does not transfer to a newer source or grant financial closure, full-product acceptance, merge, release, signing or deployment approval.
