# PR 15 | Final independent server and rapid Back reconciliation

Reviewer **Codex GPT-6**, read-only server QA (audit_server), conversation قسم ترحيب المستخدم. NASQO-PRO-ERP. Verified [PR #15](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15) head `fix/financial-production-gates-20261211` at [c4b0512226efe8364c16c2b06aa5765b61c6bdec](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/c4b0512226efe8364c16c2b06aa5765b61c6bdec). Base `0336af94f47885fbe9b0d9f676ee2832c88f1207`. This review inspected Git objects, previous independent findings, workflow definitions, execution records and downloaded result archives. No implementation edits, PR writes, signing, production data, deployment or release actions by this reviewer.

## Scoped decisions

- **PASS for accepted server accounting behavior.** Every accepted financial test case name was present with a successful outcome in the exact-head financial run. All previous control expectations were preserved.
- **PASS for prior server regression scope carried by unchanged code and rerun Web tests.** The direct parent is `ab37d44c562c5e9c8f894815d753eaf2b95dd314`. The [two-file diff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/compare/ab37d44c562c5e9c8f894815d753eaf2b95dd314...c4b0512226efe8364c16c2b06aa5765b61c6bdec) only modifies `src/hybrid/mobileAdapter.tsx` and appends a regression to `tests/hybrid-back-resume.spec.ts`. Both tips have identical Git objects for server (`6d900dbf9be08bdc553608118a9fa97683deb9db`), Flutter source (`f7a545bcf36314046ffc84c40cb968b324549ee5`), workflows (`07dc593e675f306167414c176a49e8363164bef8`) and package lock. The shipped Hybrid JavaScript changes, so previous physical or emulator evidence cannot automatically carry over to the new application.
- **PASS for the original repeated rapid Back regression on Chrome 158.0.8127.88.** This decision covers the original assertion without extra synchronization. It does not extrapolate to WebView 83, native accessibility or Android devices.

## Financial evidence

The [PR financial run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670003/job/150652527244) succeeded. I downloaded [archive 16619635485](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670003/artifacts/16619635485), checked ZIP CRC, verified SHA-256 `81dadde1509ad2bf878f306c0e153dea339984af1b55aa25f850e2c2f937fa41` against GitHub, and verified heads.txt targets the full candidate SHA. I compared normalized test names, occurrence counts and exit codes against the [accepted 1d78e04 archive](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48971411986/artifacts/16615671885). The nine pinned script digests and all four historical journal control objects were byte-identical to the accepted record. Historical journal values also matched the independent ab37d44 local observations. The expected failing historical negative controls retained the same exit codes.

| Verification | Successful results |
| --- | --- |
| Reconciliation and historical compatibility | 21/21 and 13/13 |
| Peer and financial-authority checks | 17/17 and 2/2 |
| Historical journal comparisons and strengthened boundaries | 4/4 and 12/12 |
| Fifth cycle and existing finance | 15/15 and 47/47 |
| Source-return financial gaps, currency rows, explicit administrative protection | 3/3, 1/1 and 1/1 |
| Frontend and server TypeScript | Both exit 0 |

The 3 original gap assertions are the accepted financial filter. The unfiltered historical test also includes an obsolete demand for deletion by omission. The preceding independent review reproduced its conflict with the accepted deletion guard on both old sources. The guarded deletion control remains successful. No claim of four passing gap assertions.

## Broader source-pinned CI

[Integration 48980688823](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688823) succeeded. I checked source markers, GitHub file hashes, CRCs, exit files and raw test identities.

| Result | Verification |
| --- | --- |
| [Web archive 16619552118](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688823/artifacts/16619552118) | 480 passed, 6 private skips, 0 failed. Every test file, name, occurrence number and outcome matched ab37d44. The 28-file runtime guard passed. Python reports 45 tests and the separate PepkExport class skip due to its missing pinned JAR. |
| [Flutter archive 16619616050](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688823/artifacts/16619616050) | 74 files. Raw visible results agreed with named results, 192 passed and 2 private skips. Analyzer reported 198 informational diagnostics. This checks file identities and outcomes only. |

## Rapid Back reproduction

All three repetitions ran in Google Chrome 158.0.8127.88 on isolated workspaces. For each archive I matched the embedded source and spec hash to git show, verified the service-provided archive digest and CRC, read both raw Playwright result files and counted attempts. No retries or skipped cases occurred. The original rapid test block is byte-identical across all three revisions (SHA-256 `346fa83c2817b9903b22a0fa0dc7ee47f6719ba2e325d7a42aa7548d015fa55b`).

| Source and archive | Original rapid test | Extra synchronized checks |
| --- | --- | --- |
| [1d78e04, 16619253177](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980403228/artifacts/16619253177) | 8/8 | 8/8 |
| [ab37d44, 16619168017](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980177417/artifacts/16619168017) | 3/8 | 8/8 |
| [c4b0512, 16618504111](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688857/artifacts/16618504111) | 8/8 | 8/8 |

The five parent failures all report two current headings, Screen 2 and Screen 3. During exit animation the old scene kept its previous top flag. The corrected component gates current, input, focus and accessibility state on both active and motion presence, using a visibility fallback when inert is unavailable. The synchronized copy adds heading checks before and after the two presses. Its result alone would have missed the defect.

Production approval is outside this review. **NO-GO** pending other required gates, including applicable browser and Android evidence. No changes to roll back from this review. Integration lead owns follow-up. Review time 2026-12-12, 16:40 Asia/Aden.

## Registry closure addendum | 2026-12-12, 16:46 Asia/Aden

I reviewed the four permanent-ID rows in docs/audits/DEFECT-REGISTRY.md, including field 8 after splitting on the pipe delimiter, against sections 6, 7 and 16 of the owner directive. For this addendum I ran the affected checks directly from a clean detached checkout of c4b0512226efe8364c16c2b06aa5765b61c6bdec. The numbering, access and sync contract files passed 20/20 combined with no skips. Business-date and replay checks passed 7/7 in each of Asia/Aden, UTC, Pacific/Kiritimati and Pacific/Honolulu. I also cross-checked the new Web and Flutter raw evidence and the production-mode Docker CI log. These are scoped defect closure recommendations, independent of any release authorization.

### WEB-SEC-001 | Independently accepted for production SQLite access control

**Original condition.** Managed or production startup must fail closed without explicit credentials. Unauthenticated external access must be covered by negative tests.

- Inspected server/sqliteRuntimeSupport.ts, server/sqliteAccess.ts and server/sqliteApi.ts. Managed hosting counts as production even under a development environment flag. Local bypass requires development, loopback peer and loopback Host. Credential and origin validation precede production startup. Managed hosting requires HTTPS configuration. The published single-admin SQLite client restricts production workspace paths and status queries to its designated workspace.
- Direct tests in tests/sqlite-production-access.test.mjs passed 6/6. They assert 503 on missing configuration for external and loopback request objects, denied access on invalid configuration, 401 with valid configuration and no session, and 403 for disallowed write origins. tests/sqlite-local-production.test.mjs passed all four cases in the raw Web archive. They include actual HTTP requests with an untrusted Host, refusal to start before listening or creating SQLite without managed credentials, refusal of ephemeral production storage and denial of replay after logout and restart.
- Reviewed scripts/verify-sqlite-container.mjs and the [official Docker job](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980669967/job/150652527070). The log includes the invocation and authenticated smoke completion at 13:42:39 UTC. Its assertions cover 401 for anonymous read/reset, authenticated 200, 403 on foreign tenant paths and query, blocked reset and foreign-origin writes, 400 invalid payload, 201 valid account and 401 after logout. The targeted suite also verifies revocation read failures deny access and exported workspaces omit session data.
- Limits. The untrusted Host HTTP tests use local sockets and external-peer middleware fixtures. This is isolated negative coverage, not a probe of an internet-facing deployment. Deployment secrets, ingress, TLS termination and actual operators' roles remain deployment responsibilities.

### SYNC-001 | Independently accepted for the expressly limited account-card contract

**Original condition.** Enforce and disclose an account-only scope or implement complete financial operation replication. The product takes the first option.

- Both src/components/HybridCloudAccount.tsx and flutter_app/lib/screens/cloud_identity_screen.dart explicitly disclose that invoices, journals, balances, stock and cashboxes remain local. docs/ANDROID_SYNC_PAGINATION.md documents supported fields and recovery procedure. server/syncContract.ts allows a zero-opening account creation and updates limited to name, phone, note and credit limit. server/syncApi.ts validates membership, write permission, full-command retry equality and the previous canonical account before advancing a locked workspace revision. Its transaction rolls back conflicts.
- The two server contract tests passed directly, including rejection of unsupported operations, changed immutable fields, malformed cursors, duplicates, out-of-order revisions and foreign pages. The raw Flutter archive includes successful account_sync_contract, sync_recovery_integration, sync_page_validation and sync_two_instances checks. The tests cover a lost acknowledgement, repeated accepted echo, stale edit, interrupted session and queue recovery on a second open. Two independent SQLite instances converge on a single copy. A malformed second record rolls back the page and cursor. In the offline-sale case the sale remains pending and all six financial-table snapshots are identical after the account-only cycle, with integrity ok and no FK errors.
- Limits. Transport was simulated for the SQLite tests. The optional live HTTPS, Firebase and PostgreSQL deployment has not been certified. The recommendation excludes a financial replication service, production enrollment and live network reliability. The original registry explicitly permits the documented restricted alternative.

### TIME-001 | Independently accepted for the accounting calendar

**Original condition.** Centralize the accounting timezone on Asia/Aden and test local 23:00 to 02:59. The owner also requests fiscal, leap-date, device-zone and historical preservation controls.

- The date helper in src/utils/businessDate.ts formats instants in Asia/Aden by default and honors an explicitly selected valid workspace zone. I checked the listed invoice, POS, transfer, finance, Prototype, ERP action, SmartPro and SQLite call sites. Stored calendar dates stay calendar dates. Remaining UTC string slicing at the inspected paths performs validation, date arithmetic or export naming.
- Web cases explicitly test 20:00, 20:59:59.999, 21:00, 22:00, 23:59:59.999 and 00:00 UTC, spanning the requested Aden boundary. Four host zones produced identical passing outcomes. Fiscal writes, reversals, implicit-date replay, leap date, invalid zone and prior dated edits are covered. Both Flutter business_date_test.dart tests passed on the exact reviewed source. The journal test verifies the UTC timestamp, rejection before opening and a single accepted posting at midnight despite a device-local retry. The financial oracles additionally retain prior source dates.
- Limits. Device-level timezone switching under every OS locale and arbitrary IANA histories are not attested. No prior financial date was rewritten as a condition of passing these cases.

### DOC-001 | Independently accepted for operational numbering

**Original condition.** Enforce a transactional database-level sequence and uniqueness with idempotent concurrent retries while preserving issued history.

- docs/document-numbering.md defines distinct workspace ledger and journal books and separates editable order codes and external references. server/documentNumbering.ts uses a primary key on workspace, book and number plus collision guards. This enforces reservation uniqueness without a blanket unique index that would invalidate legitimate old duplicate document rows. Allocation and retention occur inside the write transaction after retry checking. The Hybrid form defers automatic numbers to the database.
- In tests/doc-001-numbering.test.ts, four concurrent SQLite connections each submitted twelve requests per book, including one shared request key across the four workers. Both books retained exactly 45 consecutive rows, identical replayed IDs and numbers after restart, and no FK errors. Different content under the same key failed. Other cases cover rollback after assignment, manual conflicts, reversals, deleted drafts from old snapshots, restore reservations, historical duplicates and independent order-code scopes. The 12 tests in this file, including ancillary export and session checks, passed directly and in the raw Web archive.
- The Flutter FFI case doc_001_numbering_test.dart issued 20 requests for 12 unique documents and checked 1001 through 1012, the matching outbox, manual collision rejection, rollback, independent reopen and backup restore. portable_numbering_test.dart verifies imported retired numbers through JSON, SQLite and native backup. Both passed on the reviewed source.
- Limits. Nothing can reconstruct numbers already absent from historical pre-reservation data. Imported references deliberately retain old duplicates. Manual external references, unsupported customer-specific numbering series and distributed multi-primary sequencing are outside the documented operational contract.

No release approval is granted. The findings apply only to the reviewed SHA and the four documented defect boundaries.

## Browser transition follow-up

The [parent full-spec partition](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155261/artifacts/16619167616) shows 7 passed and 1 failed in hybrid-back-resume.spec.ts. The [c4b0512 partition](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688790/artifacts/16619044363) shows 9 passed, 0 failed, 0 skipped and 0 flaky. Both the original rapid case and the added single-interactive-scene observation passed. The candidate archive's hybrid-back-resume.exit is 0. The [entire browser workflow](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688790) failed on other specs. No general browser acceptance follows from the nine passing cases. Remote PR head reconfirmed at 16:47 Asia/Aden.
