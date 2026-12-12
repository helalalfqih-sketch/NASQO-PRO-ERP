# Native independent technical review

**Attribution** Codex · audit_native · «قسم ترحيب المستخدم» · NASQO-PRO-ERP · 2026-12-12 Asia/Aden.

Read-only source and CI review against `1d78e041eec786b449e275a36b1e1bdc8b44d818`. Primary source was `85da02f6de2ab52c588719d45659e44b5ce9ab2d`. The reviewer did not modify source, publish, dispatch a workflow, sign, or merge. Only isolated synthetic SQLite data was exercised.

## Independent technical verdict on ab37d44, 12 December 2026

[PR 15](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15) returned [ab37d44c562c5e9c8f894815d753eaf2b95dd314](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/ab37d44c562c5e9c8f894815d753eaf2b95dd314) on `fix/financial-production-gates-20261211`, tree `d1a567ef7c3bc636579c480d35dae00e0f8830f9` matching local git. PR base main was `0336af94f47885fbe9b0d9f676ee2832c88f1207`. The review range starts at the integration reference specified above.

**PASS for the scoped host and SQLite FFI controls below. Overall mobile and production acceptance remains PARTIAL.** No device, release or financial-gate approval is inferred.

[Integration run 48979155249](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155249/job/150647534933) succeeded. I checked the downloaded [Flutter ZIP 16619071987](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155249/artifacts/16619071987) against the GitHub digest `4068777f0e7cc8bd4d0f2d06ea837cd07a6300e71b6ace1899b5b00090026b1f`, checked member CRCs, source SHA and zero exit codes. I mapped raw Flutter JSON testStart and visible testDone events to suite paths and compared the discovered set to the pinned git tree. All 74 test files loaded on Flutter 3.29.3. There were 192 passes and two skips in 194 cases. Both skips were the private archive cases listed below. Analyzer output contained 198 information diagnostics and no warnings or errors.

| Selected native controls | Result | Observed scope |
| --- | --- | --- |
| DB migration | PASS 12/12 | v7–v10 synthetic migration, replay after upgrade, rollback on unresolved links, catalog guards, index plans, reopening |
| FISC-001 | PASS 7/7 host | Fiscal rejection and permitted next day, cold reopen, JSON, server SQLite and native restore, unsafe snapshot/clear rejection and setup guard |
| Legacy quantity approval | PASS 1/1 | Cutoff is checked inside the posting transaction. Rejection preserved the serialized native data. |
| SET-001 | PASS 6/6 | Corrupt markers and explicit invalid posting bindings no longer trigger provisioning. Binding import is blocked even with an empty destination. |
| TIME-001 | PASS 2/2 | Calendar transitions, timezone override and journal cutoff with UTC audit timestamp |
| DOC-001 | PASS 2/2 | Local concurrent issue/retry, historical draft retirement, restored Web ledger reservations and oversized safety copy rejection |
| BKP-001 | PASS 13/13 host | Portable and Drive protection, tampering, invalid inputs, stale lease and cold JSON/SQLite restore, historical FX and report preservation |
| SYNC-001 | PASS 7/7 restricted | Account-only contract, duplicate and invalid pages, replay/retry, interrupted work and isolated SQLite state |

The 50 selected results are a subset of the 192 passes. The additional edits at 2dd8c3f and ab37d44 address the earlier resolver, quantity and projection findings. A missing role triggers a fiscal check before provisioning in the resolver transaction. Existing complete bindings remain read-only for replay. The quantity approval check runs after matching the current review hash and before stock writes. A hashed Web manifest's explicit calendar and cutoff must agree with the outer projection, including the distinction between absent historical columns and explicit SQL NULL.

[Capacity run 48979155251](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155251/job/150647535229) succeeded. I downloaded the [native measurements ZIP 16618646696](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155251/artifacts/16618646696), checked SHA-256 `dd35a39e7db55c03e6c0eb7853880b9c8b27d9235ee5c1b05f1671527f5b3258`, CRCs, the exact source file, all exit codes and each stored measurement. The JSON commit field is the harness GITHUB_SHA `5c0d7eb0f6138f0e49dedd6db61ff32a8658ed7b`. The source file and checkout REF identify the application as ab37d44. I recomputed each expected value as the sum of `(1250 + i % 81) * (1 + i % 5)` for zero-based document indexes. Source and cold-restored counts and checks matched exactly, including schema v11, integrity OK, zero FK violations and zero unbalanced journals.

| Total synthetic rows | Documents | Inventory minor units | Matching backup and re-export SHA-256 |
| ---: | ---: | ---: | --- |
| 10,000 | 1,000 | 3,867,749 | `fb513d813fefb1bf86d2887158701557822135f8bb707633281c3c41b76cb75b` |
| 50,000 | 5,000 | 19,348,171 | `c054ad3ae33cec76104709212b5ebab5874084965616d2c586f0591bd33a2e84` |
| 100,000 | 10,000 | 38,697,470 | `e5aa50f11076dcfe5ff7f40c32241fd02cc9856e2eda4645624aeb66ce0d5641` |

### Limits on acceptance

- Direct Android API 30 and 36 fiscal rejection, 27-table comparison, Android picker roundtrip and physical-device behavior remain unverified by these archives. The original six-rejection host dump compares 11 tables. The newer portable snapshot compares 22. The synthetic migration fixture covers 26 application tables. The injected bridge test and the real role resolver test run separately.
- Native local recovery scope is an unbound workspace. Archives do not authorize sync enrollment. Live Firebase/PostgreSQL exchange, re-enrollment of an existing bound archive, and full financial sync were not certified. The independent Web journal book is preserved in original source bytes. The Web→native projection does not constitute full GL migration.
- This conclusion covers the named revision only. The migration DDL and fixture-generator blobs are unchanged from the independent SQL probe below. The earlier evidence history is retained for provenance.

## Evidence on 85da02f6d

- [Raw archive verifier](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978380411/job/150645066222) reports Flutter and analysis exit code 0, 185 tests successful, two private-data tests skipped (`legacy_existing_file_fidelity_test.dart`, `legacy_actual_file_acceptance_test.dart`). [Source artifact 16618705379](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48977980728/artifacts/16618705379) has verifier-reported SHA-256 `43fa1acfd2eb602667ad8ea19295dc6c9cf260f1fd7c9fe654b541fc02cfa962`. The integrated Flutter job itself failed in the results collector. The archive verification was reviewed via job logs. No independent download or binary hash is claimed.
- [Native capacity job](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48977980624/job/150643786455) passed synthetic migration, workspace and roundtrip runs at 10k, 50k, and 100k rows. [Measurements artifact 16617424726](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48977980624/artifacts/16617424726). This evidence covers host FFI, with no physical device conclusion.
- Local SQLite 3.53.1 probe used exact candidate `LocalSchemaIntegrity.ledger` and `.invoiceLines` DDL and index list, explicit rowid and column copy within a transaction, FK and integrity checks. Temporary baselines were generated by the pinned `scripts/verify-android-upgrade-data.py` and `scripts/upgrade_preservation.py`. All rows including rowids compared equal before and after. The independent SQL-level probe excludes Dart callbacks, marker validation, optional-link triggers and device runtime, which need separate coverage.
- Three v10→v11 canonical-verifier scenarios each retained balanced journals of 962500 minor units. A fourth fixture with a broken journal account link rolled back schema to v10 and retained identical rows. A fifth preserved sparse ledger rowids and exact FX 0.00001 on migration to v11.

| Synthetic scenario | Canonical SHA-256 after SQL copy |
| --- | --- |
| operational | `3e96ca0cdb283e47e9b3f7ea0e0b91463f9a03f20e31b0c5cf5bbce0262c3ee8` |
| backup-review | `f5dce2f89e752809d2fd2561aaec9f2a3078c2581b60d5b827262b56b6c23973` |
| local-crud | `7f11b99dd281a211442df24b5492b9778ca9b9ca99cb5d90c7a6747318a6ed89` |

## Source scope checked

- Database upgrade rebuilds the affected tables in the sqflite version transaction. The mandatory account and nullable invoice-item references use FKs. Optional blank counterpart and catalog-only warehouse references use two-way guards. The upgrade checks links, unfamiliar custom columns/indexes/triggers, catalog markers, FK and integrity results. The open hook restores and checks FK enforcement. The v7–9 fixtures in `local_schema_v11_test.dart` derive previous layouts from synthetic data. The v10 test compares canonical domains and plans across reopen, then separate posting/replay controls exercise migrated data.
- Business dates are converted from instants using the configured timezone. The historical document day and UTC audit values remain separate. A workspace with no profile has an Asia/Aden default. Invalid explicit settings must block financial writes. The legacy auto-opening path defers an opening on a closed business date. Prior acceptance of the fiscal lock does not substitute for a direct API 30/36 test on an affected revision.
- Native backup protection reuses the authenticated AES-256-GCM V1 envelope with a generated key kept outside React and the backup, a fresh nonce and bounded sizes. Optional plaintext local export remains supported. Restoration validates the selected bytes again, compares the replacement lease within the transaction, inserts in dependency order and rejects inconsistent FK, journal and financial state. The FFI tests exercise wrong keys, tampering, JSON and SQLite, stale leases, and cold reopening. Android picker/readback and interrupted delivery need direct evidence.
- Production account synchronization is scoped to account.create (zero opening balance) and account.update (limited mutable metadata). The transport, enrollment and session checks, contiguous revisions, acknowledged payload matching, stale cursor rejection, account before-image comparison and transactional inbox/cursor update were reviewed. Financial events remain outside this transport. Mock/FFI coverage cannot certify a live Firebase and PostgreSQL deployment.

## Follow-up review through d30cb978543c1771a5c6f57e4cb874acb5771f08

Initial source findings were sent to the implementation owner. The new code checks existing posting-role account references and readiness marker payloads, maps the server SQLite fiscal cutoff and business profile into the legacy activation transaction, protects the legacy full-snapshot rewrite, and retains prior draft numbers on changes or deletion. The fiscal JSON test now uses the business day. These deltas require their own tests and CI.

Open items reported for verification on the next revision:

1. `LocalDatabase.clearAll` should enforce the same unreadable/closed workspace guard as `saveSnapshot` before destructive legacy reset.
2. `LocalBackupRestore._encodeNative` can emit a safety export above the 100,000 rows-per-table inspection cap but below the byte cap. Enforce matching limits before offering replacement.
3. Review enrollment isolation on fresh destinations. The imported binding check was conditioned on a non-null replacement lease, even though a fresh installation can have no lease.
4. Native→native reservation history is stored in `erp_state`. Web→Android conversion currently projects ledger rows and archives original bytes. It must not imply full activation of independent GL tables or deleted-number history from `sqliteSnapshot.issuedNumbers` or SQLite `issued_document_numbers` without mapping and verification. Projected ledger numbers alone cannot recover numbers from permanently removed drafts.

**Interim decision at d30cb97** PARTIAL. See the dated final-scope section above for the superseding technical verdict.

## Follow-up test and source review

- [Integration 48978651116](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116) completed successfully against d30cb978543c1771a5c6f57e4cb874acb5771f08. [Flutter job 150645926750](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116/job/150645926750) recorded 188 successes and the same two private-file skips. [Artifact 16619040528](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116/artifacts/16619040528). These results cannot be attributed to subsequent code changes.
- Follow-up source a1a821b addresses items 1 and 3 above. Both destructive legacy APIs now call the same replacement guard in the transaction. Restoring an archive with a sync binding is rejected even without a replacement lease.
- Two additional fiscal boundary checks were referred to the implementing owner. The Hybrid voucher/invoice resolver runs provisioning before the command transaction on missing bindings. The legacy quantity-only cutover uses a business date and writes stock even without valuation. Closed-period rejection must leave no newly created roles or affected stock rows. Verify both cases using an unchanged snapshot and retain idempotent retries.
- Follow-up b48d8c9 addresses items 2 and the reservation part of 4. Native export and safety copies now count rows within their transaction. The cross-platform loader checks the Web manifest hash, identity, series, bounds and uniqueness, and installs retained ledger reservations only after historical rows. Original separate journal-book data is archived. Active native ledger numbering remains independent of Web journal numbering.
- Potential conflicting projection was referred for correction. The outer unified workspace lock can disagree with the checked snapshot's workspace cutoff. Fiscal fields in the outer projection require a consistency check against the authoritative workspace columns.
- Local restore evidence concerns unbound data. Bound archives are not delegated enrollment authority. Export of a bound workspace alone cannot establish that a separate authenticated recovery path exists for it.
