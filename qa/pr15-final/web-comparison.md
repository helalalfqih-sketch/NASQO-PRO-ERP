# PR 15 independent Web failure comparison

Candidate `90ea4ce4037eae0f155065643e4ae58021c02e58`, previous `b7bb03f97202d7ff1c4a650b72ca338648daaf9e`, main `0336af94f47885fbe9b0d9f676ee2832c88f1207`.

The original report of 44 did not retain a command or log. One explicitly identified configuration independently reproduced 44 on all three inputs. The historical run itself cannot be identified from its count. Every tracked `tests/*.test.ts` and `tests/*.test.mjs` entry was passed to Node (the Git pathspec includes nested files); Playwright specs, Flutter and Python have separate results. All profiles used Node 24.12.0, three concurrent test files and isolated checkouts. A failed suite summary is counted only through its failing children. A file recorded at startup by Node represents a file load failure, not execution of each contained case.

| Profile | main pass / fail | Previous pass / fail | Candidate pass / fail | New vs main / previous | Changed causes |
|---|---:|---:|---:|---:|---:|
| Bare Node native TS stripping before npm ci, without build outputs. | 167 / 45 | 175 / 45 | 179 / 45 | 0 / 0 | 0 |
| Node native TS stripping with generated Web and Hybrid assets, in a clean Git archive with no node_modules. | 168 / 44 | 176 / 44 | 180 / 44 | 0 / 0 | 0 |
| Bare Node native TS stripping after npm ci, before builds. | 212 / 37 | 220 / 37 | 224 / 37 | 0 / 0 | 0 |
| Bare Node native TS stripping after npm ci and both builds. | 213 / 36 | 221 / 36 | 225 / 36 | 0 / 0 | 0 |
| Project tsx loader after npm ci, before builds. | 384 / 10 | 392 / 10 | 396 / 10 | 0 / 0 | 0 |
| Project tsx loader after the Web build, before the Hybrid build. | 385 / 9 | 393 / 9 | 397 / 9 | 0 / 0 | 0 |
| Project tsx loader after npm ci, Web build, and Hybrid build. | 386 / 8 | 394 / 8 | 398 / 8 | 0 / 0 | 0 |

All seven profiles reported zero skipped, cancelled and todo tests. Test discovery changes with module resolution. The candidate adds 12 passing cases against main in the fully provisioned configuration. Failures identified in the separate historical migration tests are outside this comparison.

## All 44 reproduced failures

Every row below failed on main, previous and candidate with the displayed cause. Numbering is lexical by path and test title. Normalization retains module specifiers, the importer and failed assertion, and removes machine paths and temporary-directory suffixes.

| # | Test file | Test name | Failure cause on all three revisions |
|---:|---|---|---|
| 1 | `tests/accountCombobox.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/accountCombobox (imported by tests/accountCombobox.test.ts). |
| 2 | `tests/accounting-audit-25.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package express (imported by tests/accounting-audit-25.test.ts). |
| 3 | `tests/android-camera-policy.test.mjs` | Android scaffold declares optional camera only, remains idempotent, and adds no microphone permission | ERR_MODULE_NOT_FOUND: the camera scaffold copies setup-android-hybrid.mjs into a temporary project without its imported sibling scripts/configure-android-brand.mjs. |
| 4 | `tests/audit-repair-reports.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package xlsx (imported by tests/audit-repair-reports.test.ts). |
| 5 | `tests/backupFormat.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/backupFormat (imported by tests/backupFormat.test.ts). |
| 6 | `tests/catalogCosts.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/catalogCosts (imported by tests/catalogCosts.test.ts). |
| 7 | `tests/dateUtils.test.ts` | SQLite getInventoryMovementsReport filters itemId movements by fromDate and toDate | ERR_MODULE_NOT_FOUND: module server/sqliteDb (imported by tests/dateUtils.test.ts). |
| 8 | `tests/erp-crud.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package express (imported by tests/erp-crud.test.ts). |
| 9 | `tests/erp-financial-read.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package express (imported by tests/erp-financial-read.test.ts). |
| 10 | `tests/flutter-export.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/flutterExport (imported by tests/flutter-export.test.ts). |
| 11 | `tests/google-drive.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/services/googleDriveHelpers (imported by tests/google-drive.test.ts). |
| 12 | `tests/home-dashboard.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package express (imported by tests/home-dashboard.test.ts). |
| 13 | `tests/homeAppearanceSettings.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/appSettings (imported by tests/homeAppearanceSettings.test.ts). |
| 14 | `tests/hybrid-message-limits.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/hybrid/bridge (imported by tests/hybrid-message-limits.test.ts). |
| 15 | `tests/hybrid-pending-submission.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/hybrid/bridge (imported by tests/hybrid-pending-submission.test.ts). |
| 16 | `tests/hybrid-resume-state.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/hybrid/resumeState (imported by tests/hybrid-resume-state.test.ts). |
| 17 | `tests/hybrid.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/businessSetup (imported by tests/hybrid.test.ts). |
| 18 | `tests/import-restore-safety.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package express (imported by tests/import-restore-safety.test.ts). |
| 19 | `tests/invoice-pdf.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/exportPdf (imported by tests/invoice-pdf.test.ts). |
| 20 | `tests/invoice-search.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/accounting (imported by src/utils/invoiceSearch.ts). |
| 21 | `tests/invoiceCatalog.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/invoiceCatalog (imported by tests/invoiceCatalog.test.ts). |
| 22 | `tests/invoiceGridUtils.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/invoiceGridUtils (imported by tests/invoiceGridUtils.test.ts). |
| 23 | `tests/itemMovementSummary.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/itemMovementSummary (imported by tests/itemMovementSummary.test.ts). |
| 24 | `tests/legacy-details-fidelity.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/legacy/unifiedView (imported by tests/legacy-details-fidelity.test.ts). |
| 25 | `tests/legacy-financial-staging.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/legacyFinancialStaging (imported by tests/legacy-financial-staging.test.ts). |
| 26 | `tests/legacy-integration.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package fake-indexeddb (imported by tests/legacy-integration.test.ts). |
| 27 | `tests/legacy-invoice-preview.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/legacy/analysis (imported by tests/legacy-invoice-preview.test.ts). |
| 28 | `tests/legacy-live-safety.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/legacy/liveSafety (imported by tests/legacy-live-safety.test.ts). |
| 29 | `tests/legacy-record-draft.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/legacyRecordDraft (imported by tests/legacy-record-draft.test.ts). |
| 30 | `tests/legacy-search-binding.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package fake-indexeddb (imported by tests/legacy-search-binding.test.ts). |
| 31 | `tests/legacy-source-scope.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/legacyRecordDraft (imported by tests/legacy-source-scope.test.ts). |
| 32 | `tests/local-database.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/localDatabase (imported by tests/local-database.test.ts). |
| 33 | `tests/native-drive-connect.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/hybrid/bridge (imported by tests). |
| 34 | `tests/qa-report-serialization.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package xlsx (imported by tests/qa-report-serialization.test.ts). |
| 35 | `tests/qr-camera.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/qrCamera (imported by tests/qr-camera.test.ts). |
| 36 | `tests/quantityFormat.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/quantityFormat (imported by tests/quantityFormat.test.ts). |
| 37 | `tests/searchFocusState.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/searchFocusState (imported by tests/searchFocusState.test.ts). |
| 38 | `tests/sqlite-full-import.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: module src/utils/sqliteEngine (imported by tests/sqlite-full-import.test.ts). |
| 39 | `tests/sqlite-local-production.test.mjs` | Cloud Run managed production boots without NASQO_SQLITE_* env vars and enforces Origin checks | ERR_MODULE_NOT_FOUND: package express (imported by server/syncApi.ts). |
| 40 | `tests/sqlite-local-production.test.mjs` | HTTP API preserves invoice lines on JSON export/restore, rejects {}, honors replaceExisting: false, and enforces stock/invoice integrity | ERR_MODULE_NOT_FOUND: package express (imported by server/syncApi.ts). |
| 41 | `tests/sqlite-local-production.test.mjs` | one empty SQLite database persists master data across restarts; backup is verified; remote API requires login | ERR_MODULE_NOT_FOUND: package express (imported by server/syncApi.ts). |
| 42 | `tests/sqlite-local-production.test.mjs` | production refuses ephemeral SQLite without a persistent volume | ERR_MODULE_NOT_FOUND: package express (imported by server/syncApi.ts). |
| 43 | `tests/tabular-import.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package xlsx (imported by tests/tabular-import.test.ts). |
| 44 | `tests/workspace-isolation.test.ts` | (Node file-load event; title equals file path) | ERR_MODULE_NOT_FOUND: package fake-indexeddb (imported by tests/workspace-isolation.test.ts). |

## All eight remaining failures with both builds and project loader

Each row failed on all three revisions. Six need the same historical input. The camera scaffold and the ERP deletion expectation also fail when all dependencies and build outputs are present.

| # | File | Test name | Failure cause |
|---:|---|---|---|
| 1 | `tests/android-camera-policy.test.mjs` | Android scaffold declares optional camera only, remains idempotent, and adds no microphone permission | ERR_MODULE_NOT_FOUND: the camera scaffold copies setup-android-hybrid.mjs into a temporary project without its imported sibling scripts/configure-android-brand.mjs. |
| 2 | `tests/audit-repair-reports.test.ts` | ERP diff sends only changed records, preserves revision, rejects whole-store deletion/financial markers | ERR_ASSERTION at tests/audit-repair-reports.test.ts:26:9: an employee removal returned a delete operation instead of throwing /حذف/. |
| 3 | `tests/legacy-integration.test.ts` | Section 11: Full SQLite integration, multi-line invoices, balanced posting guard, IndexedDB persistence, backup & SHA-256 verification | ENOENT: required private input backup_2026.11.08_03.49.26.back is absent. |
| 4 | `tests/sqlite-full-import.test.ts` | 1. rejects non-sqlite files and correctly detects SQLite format 3 signature | ENOENT: required private input backup_2026.11.08_03.49.26.back is absent. |
| 5 | `tests/sqlite-full-import.test.ts` | 2. opens SQLite database in WebAssembly, checks integrity, and counts 22 tables and 26,001 rows | ENOENT: required private input backup_2026.11.08_03.49.26.back is absent. |
| 6 | `tests/sqlite-full-import.test.ts` | 3. maps SQLite tables to NASQO Pro ERP records preserving original identifiers | ENOENT: required private input backup_2026.11.08_03.49.26.back is absent. |
| 7 | `tests/sqlite-full-import.test.ts` | 4. generates compliant staging payload with relations and financial warnings | ENOENT: required private input backup_2026.11.08_03.49.26.back is absent. |
| 8 | `tests/sqlite-full-import.test.ts` | 5. verifies exact byte preservation and SHA-256 replica integrity | ENOENT: required private input backup_2026.11.08_03.49.26.back is absent. |

## Reproduction and raw evidence

- [Clean, installed, and Web-only profiles](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48847854306) and [fully built profiles](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48849547128). Both are red because they assert success of the actual broad suite after saving all events.
- [Raw profile commands](run-broad.sh) and [fully built commands](run-built.sh). Each artifact contains the source SHA, exact file manifest, exit codes and individual Node events with the underlying diagnostics.
- [Complete normalized failures and per-revision diagnoses for every profile](web-comparison.json).

- [pr15-final-broad-main](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48847854306/artifacts/16555638679) — `sha256:966424f7d13dd1c8ee14aa16ac20ffde04e76368fadde3517244dc1ad56b37ce`.
- [pr15-final-broad-candidate](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48847854306/artifacts/16555574044) — `sha256:f1c1f5daf66e1947fd005b457ade615cb23e408f4835e446ccae05d6b4c7424d`.
- [pr15-final-broad-previous](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48847854306/artifacts/16555219294) — `sha256:7baaf11942cc072882fe559f177ad2c31e7fc5048022b289f930cfadfec1386f`.
- [pr15-final-built-candidate](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48849547128/artifacts/16557394988) — `sha256:25edc9325831d01f441fdb0f8fb73d4a98d4e3634c5bab5b802ba67cb1b09aba`.
- [pr15-final-built-previous](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48849547128/artifacts/16557379961) — `sha256:52bb1ae36d76f111c35c8a7db44dacdf45e2c69d7759a2a3838ec4bf9555c678`.
- [pr15-final-built-main](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48849547128/artifacts/16556708748) — `sha256:8861c5bd967999966c15d7b083d294cc91c9404e34444c30fc297171d04e69d7`.
