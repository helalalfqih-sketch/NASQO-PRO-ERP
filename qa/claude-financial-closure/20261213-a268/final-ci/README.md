# Exact-candidate mandatory CI — FAILURE

[Run49125125956](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956) completed on2026-12-13. Actual final job counts: **9 success,2 failure,1 cancelled (12 total)**. The complete mandatory gate did not pass.

Execution source: **5169a46398d977a18ed88e0c238357482873f7ca**. Its Git tree **8218bf80e452f55abebbaadd48ef59a6563d6d0e** equals the tested local c110e16ec20fb8d8a180c9117fc1ebddd3276796 tree; both immutable Git objects were checked. Every downloaded job log contains the exact remote checkout SHA. Results apply to this source only.

## Complete job crosswalk

| Job | Name | Actual conclusion | Evidence scope |
|---|---|---|---|
| [151115021753](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115021753) | Release gate and Debug schema controls (NO signing) | success | Mocked release/schema gates; no signing |
| [151115022017](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022017) | Remaining browser coverage (erp-invoice) | success | 19 browser cases passed |
| [151115022024](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022024) | V6 exact Hybrid and independent financial oracles (scoped) | success | 33 scoped financial and 50 protocol tests passed |
| [151115022045](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022045) | Flutter/Android debug build and complete tests (NO production signing) | success | 208 host tests passed; Debug APK built |
| [151115022058](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022058) | Independent I18N / ARCH / ACC-001 and accessibility on same SHA | cancelled | 19/21 standalone passed; accessibility interrupted; downstream step skipped |
| [151115022060](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022060) | Original browser checks on integrated candidate (original-1) | failure | 4 passed / 1 failed: OP-17 report |
| [151115022072](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022072) | Web build and financial protected regression | success | Financial continuation331/331;0 skipped |
| [151115022097](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022097) | Remaining browser coverage (legacy-crud) | success | 9 passed / 2 skipped |
| [151115022106](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022106) | Original browser checks on integrated candidate (operational) | failure | 20 passed / 1 failed: OP-17 report |
| [151115022128](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022128) | Remaining browser coverage (hybrid-navigation) | success | 32 browser cases passed |
| [151115022132](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022132) | Original browser checks on integrated candidate (original-3) | success | 11 browser cases passed |
| [151115022139](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/job/151115022139) | Original browser checks on integrated candidate (original-2) | success | 7 browser cases passed |

## Failures and incomplete coverage

### Newly reproduced report regression

Original-browser-1 and operational browser artifacts report4/5 and20/21 passing respectively. Both failed OP-17 while waiting for `/inventory/report` for the selected warehouse. Actual browser traces show the preceding product exception: `summaryNumber` → `computeInventorySummary` → `InventoryReportPage` throws RangeError for a legitimate repeating weighted average. The returned workspace has quantity13, average cost111.53846153846153, and stockRevision encodes145000 carrying minor units after10×100 plus3×150. The exact decimal quantity/average product is1449.99999999999989. No inventory report request was issued before the failure. Raw trace errors, network events, inventory payload, full test logs and structured reports are retained. This is an actual candidate regression requiring correction; financial331/331 does not erase it.

### Inherited standalone failures

The actual remote standalone run completed **21 tests:19 passed,2 failed,0 skipped**. The two failures are `exact source equivalence: extracted function bodies and untouched React shell` and `backup failure retains the dialog and never reports success before a resolved save` (actual1, expected2). Root's clean4ba1 baseline TAP reproduces the same19/2 outcome. Its SHA256 was verified, and all four cited source/test Git blobs were confirmed unchanged between4ba1 and5169. Preserve these required assertions and classify their unresolved ownership separately; no bypass or rerun was performed here.

The historical baseline CI run49122680598 itself was observed pending with no jobs/artifacts. The inherited classification above rests on the actual saved local baseline execution, not on a fabricated completed baseline CI run.

### Accessibility/browser interruption

The combined browser phase scheduled13 cases. Widths **320,360,393,412,427** each explicitly failed after a480000ms timeout. Their saved acceptance JSONs record missing invoice-dialog and Home-preferences-dialog roles, a hidden drawer, timeout waiting for `erp-mod-btn-erp-finance`, and17 low-contrast text samples per light Home scan (first measured ratio3.98 against threshold4.5). These are observed test findings. No executed matching baseline comparison establishes that these accessibility failures are inherited or unrelated to the new report regression.

The768px case started, then the job was cancelled at18:45:31 Asia/Aden, about43m12s after its first runner log. That timing is consistent with the configured43-minute job limit; the API's actual conclusion is **cancelled**. There is no terminal browser pass/fail aggregate, and no final pass total is invented for the earlier seven cases. The separate independent cash-search/inventory-export step was **skipped**. Artifact upload completed and preserved the partial evidence. The `sourceBase` field in accessibility JSON denotes the test's historical reference; checkout/artifact metadata bind actual execution to5169.

## Passing financial and native-host evidence

The exact33-file remote financial continuation completed **331/331 passed,0 fail/cancelled/skipped/todo**, exit0. Its raw TAP SHA256 is `6cc31b2f25e910e3fe8e7c7a6bc90594b3894046cdb059195bfdfb1d7de576c2`. All three internal checksums for source.sha, TAP and exit.txt were verified after independent ZIP download.

Flutter's actual final host line is `00:51 +208: All tests passed!`; no skip markers occur. The analyzer completed with200 informational findings,0 warnings and0 errors. A Debug APK was built; its artifact records SHA256 `cad56d65173588b6f26e6b255d3b478f4454e23a13368762f49f29b2049e802b`. The APK binary itself was not downloaded here. AUDIT04's synthetic host SQLite assertions report26 protected tables,0 protected changes, schema10→11, and preserved reopen/replay state.

This run establishes host/debug-build evidence, not installed financial API30/API36 acceptance. The separate frozen native projection proposal is not included or tested by this run. Later PR74 staged evidence and the parent's refreshed PR66 owner source39cc0abd982e1989b3ef867725f21fdd3533f09e remain separate source-bound evidence; current owner status must come from that refresh, not from the earlier Android-review snapshot. Installed owner acceptance remains pending in that refresh.

## Independently downloaded archives

Each archive below matched the GitHub digest and passed ZIP CRC inspection. Raw ZIP files are retained outside the source checkout at `/workspace/scratch/a268f0e4556b/ci-artifacts/`; relevant text/JSON members, archive inventories, per-member hashes and inspection records are saved under this folder's `artifacts/`. Other run artifacts were inventoried by metadata only.

| Artifact | ID | Verified archive SHA256 |
|---|---|---|
| [final-web-financial-evidence](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/artifacts/16680412397) | 16680412397 | `6041237effe92bbdfc5fd677b65cf4cd71e6299efbf8b8dec729f622e8f1c462` |
| [final-browser-original-1](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/artifacts/16681131037) | 16681131037 | `0b4af8bc13544ceff5df2b749e4e1c907a1a839a8a7c0e91c9e16b47863cfebd` |
| [final-browser-operational](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/artifacts/16680387983) | 16680387983 | `3cc0e057fe67289b22b75bd39a4193e611deba763bf9f6d1812b36e3f88500b4` |
| [final-flutter-debug-evidence-logs](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/artifacts/16681171217) | 16681171217 | `efbb4d9d405aa3d287d90fd9fb21dc27534c95686062b2a98539ffd74ca0de6c` |
| [master-reconciled-focused-oracles](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956/artifacts/16682324327) | 16682324327 | `be5cda9653efe4bfb04545efeab5c88a6e31ce2d6855039e9ed7b593a33d2e90` |

## Evidence files

- `FINAL-OBSERVATION.json`: terminal GitHub job, run and artifact responses.
- `CI-RESULTS.json`: source identities, exact conclusions, artifact/log hashes and scope.
- `independent-acceptance-summary.json`: actual standalone counts, baseline comparison, all five accessibility failure arrays and cancellation limits.
- `remote-financial-verification.json`: source-bound331-pass and internal-checksum verification.
- `flutter-host-verification.json`: host count, analyzer severities, recorded Debug hash and preservation assertions.
- `raw/job-<id>.log`: all12 complete job logs retrieved through the authenticated read-only connector.
- `CI-SHA256SUMS`: final hashes for this evidence set.

No job rerun, source edit, registry action, signing, commit, push, or remote-write workaround was used to obtain these results. Product edits remained frozen during terminal evidence collection.
