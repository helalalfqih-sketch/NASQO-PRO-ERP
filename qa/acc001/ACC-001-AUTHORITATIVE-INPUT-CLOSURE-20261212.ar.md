# NASQO-PRO-ERP — ACC-001 authoritative input residual acceptance

**Reviewer / execution agent:** ChatGPT GPT-6  
**Conversation:** UNVERIFIED  
**Assigned role:** ACC-001 residual validation owner (QA-only writer on isolated branch)  
**Integration application candidate SHA:** `7bbc553463d089e9a20841448ead077b9b8c2f5a` (PR #20)  
**Prior independent financial review:** `c6f563747692cca3a1ed430f8f2c528c0c0981b2`  
**Isolated QA branch:** `agent/gpt-acc001-boundaries-20261212-2133`  
**Production source edits:** NONE.

## Original acceptance and ownership

The authoritative ACC-001 registry requires strict numeric grammar with no malformed financial input silently mapped to zero throughout server/API/import/restore/snapshot/bridge/native operations, consistent client/server boundaries, and separately verified native Android behavior. Legitimate historical amounts, precise costs, and exchange rates below the new-interactive-quote floor must remain valid in their supported legacy/backup contexts.

Read `AGENTS.md`, authoritative registry `docs/production-readiness-audit/docs/audits/DEFECT-REGISTRY.md`, prior independent finance report, current test sources, PR #15/#17/#20 and the existing finance QA handoff. Exclusive ownership was limited to **new tests, their CI workflow, and evidence files on this branch**. Existing financial application-source ownership was not reassigned; no production code corrections were made.

## Existing acceptance work reconciled rather than repeated

[Independent financial review run 49009880056](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49009880056): **171 Web/Server PASS**, **51 Flutter Native SQLite FFI PASS**, on a QA descendant with no application-source differences from the fixed integration SHA. These 222 existing results were **reused as source-bound evidence**, not rerun by this author.

Existing test suites include mounted `express` HTTP input/restore, raw JSON financial precision, legacy merge/entry import, parser parity, native backup and bridge validation. This review adds a **specific missing assertion** for durable SQLite state after rejection and after explicitly closing/reopening the database.

## New independently executed regressions

Committed `tests/acc001-residual-boundaries.test.ts`, against the real mounted `mountSqliteApi` and real synthetic SQLite file:

1. Valid localized HTTP amount `١٢٫٥٠` stored as 12.5. Eight malformed/unsafe raw money tokens and three malformed/zero/negative currency-rate samples return HTTP 400, with exact full workspace snapshot equality **after each rejected request**; `PRAGMA integrity_check = ok`, zero foreign-key errors, and unchanged valid entry after SQLite close/reopen.
2. Checksum-consistent backup containing malformed `opening_balance: "1,23"` rejects restore without mutation; after closing and reopening the same database, the original historical `12.3456` remains unchanged.
3. Client byte-level backup inspection rejects three lossy/underflow numeric tokens and retains a valid archived `1e-5` exchange rate.
4. React financial input helpers distinguish explicit zero, empty values, ambiguous formats, scientific input, unsafe amounts, and the current interactive new-FX floor; valid localized controls pass.
5. Hybrid Bridge rejects `NaN`, `Infinity` and `-Infinity` before any transport call; inbound raw lossy tokens reject; historical rate `1e-5` remains acceptable.

**Actual execution:** [GitHub Actions 49011160229](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011160229), QA test source commit `4886588cff59c174c0d534440d1fddc222b3d005`.

- `npm ci --no-audit --no-fund`: SUCCESS.
- `npm run check:runtime`: SUCCESS (28 protected runtime files).
- `npx tsx --test tests/acc001-residual-boundaries.test.ts`: **5 PASS / 0 FAIL / 0 SKIP**.
- Exact integration-source ancestry and production code allowlist: PASS.
- Artifact ID `16632486614`; GitHub-reported ZIP digest `sha256:d515e4de8b80fb49e4a2da321f49dd34cd1644a85fa130733012c8a118c953fa`.
- The GitHub artifact checksum was **read from GitHub metadata**, not independently recomputed over downloaded artifact bytes.

## Failure classification and test-only repair

- First QA workflow run `49010975788`: test command exit 1 but runner aborted before printing the test log; failure not classified as product defect.
- Second run `49011063703`: 3 PASS, 2 FAIL in **test helper only**. The SQLite `PRAGMA integrity_check` rows use a null-prototype object; the initial assertion compared the row object to a plain JavaScript literal, despite both containing `integrity_check: 'ok'`. The underlying integrity check returned `ok` and was not a product failure.
- Minimal test-only correction: compare the **exact scalar integrity values and count of foreign-key violations**, retaining the same integrity invariant. No production source touched, no assertions weakened.
- Third run `49011160229`: **5/5 PASS** on the corrected, otherwise unchanged tests and frozen production candidate.

No reproducible production defect was established by these new tests; therefore no competing financial-source patch was attempted.

## Seven-boundary acceptance matrix

Machine-readable coverage: `qa/acc001/BOUNDARY-COVERAGE-MATRIX-20261212.json`. Synthetic test cases: `qa/acc001/SYNTHETIC-FIXTURES-20261212.json`.

| Boundary | New execution | Existing relevant CI | Remaining condition |
|---|---|---|---|
| Web HTTP API | PASS, real mounted service + SQLite reopen | 49009880056 PASS | All authoritative routes not exhaustively mapped |
| React forms | PASS pure numeric input helpers | Previous source-bound UI tests | Actual rendered forms + failed-save/focus/restart matrix |
| Legacy import | Not newly executed; preserved source evidence | 49009880056 PASS | All formats/real historical fixture boundaries and per-format restart |
| Backup/restore | PASS current synthetic JSON/SQLite case | 49009880056 PASS | Unavailable private historical archives and full format matrix |
| Snapshot deserialization | PASS selected raw numeric-token checks | 49009880056 PASS | All inbound object fields/call sites; exact native WebView deserialization |
| Hybrid Bridge | PASS host-level rejection before dispatch | 49009880056 PASS | Real installed native bridge/SQLite write and restart |
| Flutter native SQLite | Not newly executed; prior Native FFI PASS | 51/51 on 49009880056 | Android API30/API36 installed-app rejection and restart evidence |

## Final decision and handoff

**ACC-001: PARTIAL / NOT PERMANENTLY CLOSED**. New scoped source-bound validation passed, but full cross-platform authoritative input coverage and real installed Android/WebView acceptance are not yet independently established. The previous financial reviewer also held ACC-001 at PARTIAL. No private fixtures were used, and no historical input rule was silently changed.

**Next responsible owner:** Financial implementation owner for any uncovered production-source corrections, Android/native QA owner for installed WebView+SQLite evidence, then a **separate independent ACC-001 acceptance reviewer** and the authorized defect-registry owner.

**Production GO/NO-GO:** NO-GO. No merge, release signing, publication, deployment, or production-data operation.

**Report date:** 2026-12-12, Asia/Aden.

## Update: New real Flutter Native SQLite FFI rejection/reopen proof

After the original five Web/React/Hybrid checks passed, an additional isolated native test was implemented in `flutter_app/test/acc001_rejected_input_reopen_test.dart`. It creates a real temporary sqflite_common_ffi database using existing `LocalDatabase` and `LocalAccountCommands`, persists two accounts and a historical small-rate currency using `LocalMasterCatalog`, and then rejects eight invalid credit limits and two invalid or unauthorized new-account opening balances. Each rejected write is checked against unmodified account rows and the original native backup bytes. The test closes the actual SQLite connection, reopens it, checks all account and currency values and exact native backup bytes, and confirms `PRAGMA integrity_check = ok` with zero foreign-key errors.

- **Final new code/test source:** `90f79f57924a91459fe5987035f94d88cde85c39` (isolated QA branch descendant of application SHA `7bbc553463d089e9a20841448ead077b9b8c2f5a`).
- **[Joint execution 49011798236](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011798236): SUCCESS 2/2 jobs**; Web `5/5 PASS`, Native Flutter FFI `1/1 PASS`, all zero failures/skips. No source or runtime code changes.
- Web archive `16633000945`; GitHub-reported SHA-256 `3c0f763b393ff045c3f9d61338e9f0cf92027df5270c0c4ad26ef9a7e284ba77`.
- Native archive `16632921415`; GitHub-reported SHA-256 `251c9649099a67fd0c73518c816c2e8e7fc0305471e86426f171e314b14bf492`.
- An initial new Native run [49011614279](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011614279) and next [49011719743](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011719743) failed because the **test harness** incorrectly attempted to query nonexistent `currencies` physical table. The authoritative currency master is exposed through `LocalMasterCatalog.read(db, 'currencies')`. After correcting both before/after queries in the QA test only, exact assertions passed on [49011798236](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49011798236). These failures are not proof of a product defect.
- This is **native host/FFI** proof, **not** installed emulator API30/36, Android UI/WebView bridge, OS process-kill/restart, physical-device or private historical data proof. Local `database.close()/reopen` is not the same as operating-system process restart.

### Revised decision

ACC-001 remains **PARTIAL / NOT CLOSED**; successful independently executed tests in this task are now **six tests across two jobs** (five Web/React/bridge checks, one native FFI SQLite regression). The separately executed 171 Web + 51 Flutter tests on [49009880056](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49009880056) are previous evidence and not added to the new test total. Full authoritative call-site audit, actual rendered React / installed Android WebView failure/restart test, and separate independent ACC-001 acceptance remain necessary. No permanent registry update or production change was made.
