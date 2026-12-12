# Independent PR #15 server acceptance and retained contract verification

**Reviewer** Codex GPT-6, read-only independent QA subagent audit_server. **Conversation** قسم ترحيب المستخدم. **Project** NASQO-PRO-ERP. **Date** 12 December 2026, Asia/Aden. **Branch** fix/financial-production-gates-20261211. [PR #15](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15), main base `0336af94f47885fbe9b0d9f676ee2832c88f1207`.

## Review targets

- [8b6c838285496a55fcb6b21918bec4b70865155c](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/8b6c838285496a55fcb6b21918bec4b70865155c) **FAIL for integration**. Remote head at first inspection. [Web](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982337466/job/150657868201), [Hybrid](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982337411/job/150657868465) and [financial](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982337420/artifacts/16619763127) failed. See the SHA directory for independently captured statuses, job excerpts and tests.
- [b1a0ee49db25993a79b18cfcde04da79216b1d27](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/b1a0ee49db25993a79b18cfcde04da79216b1d27) **PASS within the server operations and historical compatibility scope below**. The replacement head was checked independently against the GitHub PR metadata. I examined the complete [three-file correction](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/compare/8b6c838285496a55fcb6b21918bec4b70865155c...b1a0ee49db25993a79b18cfcde04da79216b1d27) and the eleven-file delta from the previously reviewed c4b0512. I examined the CSS and preference bridge changes only for effects on the stated data contracts.

No implementation edits, GitHub writes, merging, production data, signing, deployment or release authorization by this reviewer. The integration lead remains responsible for outstanding platform and release gates. No source rollback needed for this review. The evidence directory is separate from the project.

## Defect causes and dispositions

1. The financial run on 8b6c838 retained only 7/13 original historical cases. All six source-mode combinations comparing old tables failed. I reproduced this with fresh synthetic fixtures using the unchanged GitHub-pinned scripts from `1bb3d5ee96f7dd4046c215722e62cef8106600f3`. In both the local and CI failure diffs, every one of 15 reported historical row pairs differed only in the new null peer field. This was a serialization regression with no monetary change observed. The b1a0ee4 fix omits only null journal peer fields from portable manifests before computing the checksum. Non-null values, native SQLite column, source journal rows and field validation remain intact. The unmodified 13/13 now pass locally and in CI. The new independent mixed-journal test detects this exact regression on 8b6c838 and passes on b1a0ee4. It alternates unlinked journals with linked transfers and paired reversals. Both backup formats reproduce the database and book reservations through restart. The replay returns the same documents.
2. The single existing-finance failure on 8b6c838 was shared by both mandatory app jobs. The synthetic ERP CRUD test posted a purchase of two units at 4.00, then manually increased raw stock to ten units at 4.00 while retaining its ledger value of 800 minor units. The new production guard refused to carry that inconsistent value. The corrected fixture retains the inconsistent state as a negative assertion with full snapshot equality, explicitly sets 4,000 minor units for the simulated replenishment, and verifies raw and finished amounts of 2,400 and 1,600. All prior assertions remain. The fixture is a valuation test and the simulated replenishment is not a separately booked purchase. The independent operations harness below uses an actual purchase receipt and checks ledger balances after restart.
3. The original c4b0512 synthetic operations file observed three failures in eight scenarios. Reusing its exact harness SHA-256 `a1210a0943db1a77464bd2e87e749f28a353195eff64fcd8d1f65fd8594ec0a6`, both subsequent heads passed 8/8. Manufacturing now checks the inclusive business-date cutoff inside the write transaction. Costs move in whole minor units from each component to finished stock. Duplicate, missing, inactive, wrong-currency and unverified rows fail closed. No offsetting income or expense is created by a pure reclassification of inventory.
4. The prior register-to-bank operation created only cash movements. Reports and journal roles diverged. The new paired posting debits clearing and credits source cash, then debits destination cash and credits clearing. Reversing either linked document reverses both documents and both GL journals atomically. During independent pre-commit checks of the cash writer I reported five originally accepted invalid restore states and two same-box failures. Initial logs second.log and compat-second.log concern the uncommitted development stage only. All seven are now rejected. The old writer and other historical documents with no proven pairing are not silently rebooked.

## Independent runs at b1a0ee49db25993a79b18cfcde04da79216b1d27

| Test set | Outcome | Assertions and limitations |
| --- | --- | --- |
| business-ops.mjs | 8/8 | A 100.00 opening plus 28.75 transfer leaves register 71.25 and bank 28.75, both matching GL. A purchase of 12 units at 4.25 and production of three units leaves 6 raw worth 25.50 and 3 finished worth 25.50. Closed production stayed planned with unchanged hash. Interruption, duplicate and restart checks passed. Credit sale, pack costs, settlement, payroll and imported historical warehouse totals are also covered. SmartPro checks are pure request validation only. |
| audit.mjs + compat.mjs | 29/29 | Both reversal entry points, same-currency and 100.25 × 3.75 = 375.94 FX, precise currency-level journals and zero trial variance, duplicate and conflicting retries, actual old SQLite migration, closed posting and reversal, mid-write failure on either direction, full JSON and SQLite replacement, malformed checksummed snapshots, sparse cashbox mapping and account-only use. |
| mixed.mjs | 1/1 | Sparse mixed transfer and unrelated journal rows. Both backup formats restore and reopen with unchanged full snapshot and journal counts. |
| Repository test files | 8/8 | Six manufacturing assertions and two transfer assertions. Includes partial-cent residual allocation, final consumption, high-precision historical averages and rollback. Also counted in the Web suite. |
| Original historical-links | 13/13 | Existing DB, JSON, native SQLite, three opens per historical preservation case, duplicate returns, unlinked rejection. Historical journal controls also match the previous four deterministic results byte for byte. |
| Registry checks | 20/20 + 7/7 in each of four zones | Original access, sync, concurrent document numbers, business dates and draft replay checks. Per-zone reruns are repeated assertions. |

The operation data are synthetic. Every local run uses an isolated Git archive of the given commit. No customer backups were opened. The measurements and test counts remain separate to avoid double counting.

## Source-bound GitHub evidence

- [Financial evidence 48982630435, archive 16620596907](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982630435/artifacts/16620596907). The original reconciliation, history, authority, peer and fifth-cycle cases passed 21, 13, 2, 17 and 15 respectively. Existing finance 47/47, strengthened history 12/12, accepted source-return filter 3/3, trial currency 1/1, explicit administrative protection 1/1. Compared names and multiplicities to the [previous c4b0512 archive](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670003/artifacts/16619635485). All pinned script digests and historical journal objects matched. Expected negative-control exits are preserved.
- [Full Web evidence 48982642842, archive 16620805778](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642842/artifacts/16620805778). 488 passed and 6 private-fixture skips. All 486 prior event identities, occurrence counts and statuses persisted. Eight new cases passed. Runtime integrity 28 protected files, both typechecks exit zero, Python reported 45 tests and one separate skipped PepkExport class. compare.log identifies each skipped Web assertion.
- [Server capacity 48982642832, archive 16620082959](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642832/artifacts/16620082959). Verified 10,000, 50,000 and 100,000 rows, 300 operations per scale, identical checksums after JSON and SQLite round trips. At 100,000 rows, restore took 2,013.328 and 3,509.988 ms respectively. These are individual service-level measurements. No device frame-time, bridge or long-run stability claims.

- [Flutter integration 48982642842, archive 16620331784](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642842/artifacts/16620331784). Matched all raw visible events against the named results and the c4b0512 archive. 74 files produced 192 successful cases and two old private-data skips. The existing business setup case gained SQLite preference read-back, invalid cashbox reference rejection and forced-corruption rollback. I inspected the raw business date, numbering, limited sync and setup case outcomes. These FFI tests did not run on a physical phone. Analyzer reported 198 informational issues.
- [Official Web job 150658818774](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982630474/job/150658818774) succeeded. The Docker job log and scripts/verify-sqlite-container.mjs verify anonymous refusal, authenticated access, tenant isolation, forbidden cross-origin writes and reset, invalid payload rejection, one synthetic creation, logout and replay rejection on an isolated SQLite volume. The exact success timestamp was 14:03:25 UTC. The scoped Docker excerpts are in the target SHA directory.

- [Official Hybrid build job 150658818850](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982630478/job/150658818850) succeeded. At the 17:08 Asia/Aden review capture, the API 30 and 36 Home jobs were still running. They are outside the server verdict. No production signing or signed-upgrade validation is claimed.

## Four previously accepted registry contracts

The original acceptance column and previous source-bound decisions are reproduced in prior-contract-findings-c4.md. The following recommendations cover only those four explicit boundaries.

- **WEB-SEC-001 — PASS for fail-closed SQLite credentials and access.** No production access, startup or Docker policy code changed. Six direct negative and positive checks passed, including missing/invalid production credentials, untrusted origin and anonymous production access. The Web CI event set retains managed-host startup, storage path, external HTTP and logout revocation controls. Production servers, ingress, TLS and customer configuration are outside the evidence.
- **SYNC-001 — PASS for the disclosed account-only contract.** Both server checks passed. The changed preference-only Hybrid response confirms local SQLite settings. It does not create a synchronization channel, change queue ownership or expand financial sync. Prior account-card sync behavior, protocol and disclosures remain in place. Live multi-device financial replication and deployment-level identity are outside the contract.
- **TIME-001 — PASS for the accounting calendar contract.** Seven tests passed in each of Asia/Aden, UTC, Pacific/Kiritimati and Pacific/Honolulu. Manufacturing uses the existing workspace business date. Paired reversals use one shared date. The preference path changes no company timezone. No claims about all OS calendars or device timezone switching.
- **DOC-001 — PASS for operational numbering.** The numbering and ancillary backup/revocation file passed 12/12. Concurrent SQLite writers, retained retired numbers, retries, collisions, historical duplicates, independent documents and journal books remain covered. Transfers assign each document and journal inside one transaction. Forced failures leave no extra reservations. The new sparse mixed case independently verifies retention after restore. Unsupported custom series and distributed multi-primary numbering are excluded.

## Supplementary browser verification

I checked the downloaded browser archives only. The reviewer did not rerun the browser tests. Applications use the marker in each archive's source file. Playwright CI metadata refers to the enclosing evidence commit instead. The two browser workflows differ only in the application SHA and descriptive naming, as shown in workflow-comparison.diff. I compared each original spec title, path, project, outcome, attempt status and first failure or skip reason. Digests, sizes, run IDs and artifact IDs are in browser-artifacts.json.

**Modern routes — 4/4 PASS.** [Modern archive 16620635892](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642851/artifacts/16620635892) and [previous archive 16618514011](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688840/artifacts/16618514011) used identical supplementary spec bytes, SHA-256 d2d3a28ae753c02f97b6875619c3fc864b247c2047e69b8509b812293d3dc262. Both ran Chrome 158.0.8127.88 with Node v24.12.0. No skips, retries or flaky results. I reviewed the assertions and raw touch/click logs. The checks establish these limited outcomes on isolated Web SQLite.

- Dashboard width at 393 and 412 px, four KPI and eight module buttons, then drawer warehouse creation with exactly one row after reopening.
- Currency isolation between USD and local supplier records, no silent conversion, nine search modes, details search for a 75.00 invoice and zero running cash balance, clear restoring both rows.
- Correct selected invoice, quantity three and total 75.00, actual size pan and fit zoom retaining totals.
- Swapped journal account selection and Arabic zero rejection with unchanged ledger response.

These checks are supplementary. They do not replace the broad suite or establish physical keyboard behavior, all viewport widths, unexecuted historical assertions, release readiness or external sharing.

**Broad Playwright — FAIL, zero changed outcomes.** The [new full browser run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642840) and [previous c4b0512 run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688790) have the same 83 case identities across 24 specs. All 83 outcomes, first reported blockers and skip reasons matched. Each run had 63 passes, 4 assertion failures, 14 timeouts and 2 private-data skips. There were no flaky results or retries. This comparison found zero introduced failures and zero repaired failures. Later assertions after the first failed step remain untested.

| Count | First blocked assertion or action |
| --- | --- |
| 6 | Archived purchase shortcut using .metric-card |
| 4 | Drawer tap intercepted by the setup dialog |
| 3 | Old exact controls for add, new invoice or simple journal |
| 1 | Archived .quick-action selector |
| 1 | Fixed 393 px expected, 1400 observed |
| 2 | Simulated keyboard dock |
| 1 | Device picker |

The new broad partitions are [0](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642840/artifacts/16620394145), [1](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642840/artifacts/16619724325) and [2](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48982642840/artifacts/16620672832). The comparison is reproducible from the eight bundled Playwright archives by running browsers.py. A browser-suite pass cannot be inferred from stability relative to c4b0512. **Overall release decision remains NO-GO.**

## Reproduction

Use Node v24.22.3 and Python 3.10+ in this directory. The first argument is a local repository with the historical Git objects. The sibling ../qa-server must be a clean checkout at c4b0512226efe8364c16c2b06aa5765b61c6bdec to seed the pre-upgrade SQLite file. The second argument is the exact target SHA. Running these scripts replaces only the local harness results for the chosen SHA.

```bash
target=b1a0ee49db25993a79b18cfcde04da79216b1d27
bash run.sh ../master "$target"
bash historic.sh ../master "$target"
bash mixed.sh ../master "$target"
python3 compare.py
python3 browsers.py
```

For the earlier failing source substitute 8b6c838285496a55fcb6b21918bec4b70865155c. Its historic.sh and mixed.sh are expected to exit with failure. All downloaded ZIPs were checked against the GitHub SHA-256 digest. The offline comparison also checks CRCs and embedded source identities.
