# NASQO-PRO-ERP | Independent server regression review

**Source** [ab37d44c562c5e9c8f894815d753eaf2b95dd314](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/ab37d44c562c5e9c8f894815d753eaf2b95dd314), branch `integration/master-20261212`, verified via the remote ref, detached checkout and CI archive source markers. Original comparison target [1d78e041eec786b449e275a36b1e1bdc8b44d818](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/1d78e041eec786b449e275a36b1e1bdc8b44d818). The source is distinct from the evidence workflow branch. This report applies to the stated source only.

**Reviewer** Codex (GPT-6), /root/audit_server, conversation قسم ترحيب المستخدم. Independent server QA for NASQO-PRO-ERP. Read-only source review, isolated synthetic databases and published test evidence. No authoring on the implementation branch, remote writes, production data access, signing or publishing. No code rollback required for this review.

## Decision at the candidate

| Area | Scoped decision | Direct evidence and limits |
| --- | --- | --- |
| Server ACC-001/002 | PASS for the exercised rate and restore boundaries | Preserved draft FX at 1.234567 and the 0.00001 historical value. Invalid explicit rates and malformed restore data rejected. Legacy record sentinels, linked transfers and reports after restart covered. |
| Server INV-001 and JOURNAL-001 | PASS for the accepted regression scope | 21/21 reconciliation, 13/13 historical, 19/19 independent, 4/4 control observations, 12/12 strengthened boundaries, 15/15 fifth cycle, 47/47 existing cases, 1/1 trial currency and the 3/3 original financial gap cases. All nine pinned test and fixture generator digests matched the accepted archive. |
| Server DOC-001 and TIME-001 | PASS for the tested posting, reservation and date paths | Both numbering books, concurrent writers, old duplicate rows, rollback, partials, deleted drafts, restart, month and leap transitions, implicit-date replay across Aden midnight. No renumbering of old rows in compatibility cases. |
| Server FISC-001 | PASS for exercised boundaries | The formerly reproduced cost-independent cutoff, localized date and batch rollback problems were retested after correction. See below. This verdict has no bearing on native device execution. |
| BKP-001, WEB-SEC-001, SYNC-001 | PARTIAL overall | Verified exact JSON and SQLite round trips, omission of revocations and unrelated workspace data from scoped exports, recognized historical auth metadata, production credential guards and account-card-only sync validation. Private backups, live cloud synchronization, native encrypted backups, deployment-specific permissions and all recovery environments are outside this server review. |
| Server capacity and continuity | PASS for measured correctness only | Synthetic datasets of 10,000, 50,000 and 100,000 rows, 300 operations per dataset, identical original/JSON/SQLite checksums at each scale. No multi-hour, device or end-to-end throughput claim. |

### Independent execution on ab37d44

I retrieved unmodified oracle scripts from their original Git objects, regenerated synthetic historical fixtures and executed them against the candidate on Node 24.22.3. The 53 independent cases plus three historic gap cases all passed. All four journal observations matched the accepted archive, including both earlier reference writers. Separate local project groups passed 55/55, 20/20 and 4/4 with no skips. Overlapping groups should not be counted twice.

- Compared case identities against the [accepted PR15 run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48971411986) and [archive 16615671885](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48971411986/artifacts/16615671885). No missing successful cases in the accepted financial groups. All four historic JSON control objects were equal. The baseline and candidate financial test sources are unchanged.
- The additional frozen gap archive 16571071418 passed its pinned ZIP digest and source digest. An extra, **unfiltered** check of this old file gives **3 passed and 1 failed on both 1d78e04 and ab37d44**. The fourth obsolete case requires silent employee deletion by omission from a snapshot. The accepted guard in `src/hybrid/erpRecordChanges.ts:10` deliberately refuses that operation. The original accepted workflow at `.github/workflows/pr15-fifth-regression.yml:135` selects exactly the three financial cases. Those three pass unchanged, including cross-customer rejection with unchanged stock of 3 units and 3,000 minor units. The current administrative HTTP control verified protection against omissions, stale status 409 and one explicit deletion with 26 survivors from 27 records. A separate posted-purchase control preserved the posting and a 1,000/1,000 minor-unit journal. The old extra failure is recorded and was not counted as a pass.
- All previously reported independent probe results remain corrected. For the two additional legacy boundaries documented in the earlier checkpoint, the corrected method rejects 2026-07-30, its localized form and an omitted date under the 2026-08-31 cutoff, then accepts 2026-09-01. In the same throwaway workspace the actual rollback method removed zero records when the batch was unproven, preserving the adjacent native draft. SQLite integrity was ok and FK checks empty. The four new targeted tests cover exact live lineage, closed-period rejection, later references and conflicting signatures. An automatic comparison of the Web event names, occurrence numbers and outcomes against d30cb97 found exactly those four successful additions and no missing or changed events.

### Raw evidence on ab37d44

The following ZIPs matched GitHub SHA-256, source markers and CRCs. All recorded exit-code files contained zero. I inspected the test records rather than inferring their counts from workflow status.

| Workflow and archive | Direct result | SHA-256 |
| --- | --- | --- |
| [Web job 150647535262](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155249/job/150647535262) / [16618279305](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155249/artifacts/16618279305) | 84 files, 480 passed, 0 failed, 6 private skips out of 486. The extra eight suite summaries are excluded. Both TypeScript checks, 28-file runtime guard and administrative controls succeeded. Python reported 45 tests, with a PepkExport class skip due to the absent optional pinned JAR. | `bece02869b89cb7c56bcf75c83e8bf05c5ddab37328cfcd8ba49981517ebb7d7` |
| [Flutter job 150647534933](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155249/job/150647534933) / [16619071987](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155249/artifacts/16619071987) | Raw event identities matched the named results and all 74 discovered files. 192 passed and 2 private skips out of 194. Analyzer had 198 informational diagnostics. This is a raw results cross-check only. | `4068777f0e7cc8bd4d0f2d06ea837cd07a6300e71b6ace1899b5b00090026b1f` |
| [Server capacity job 150647535069](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155251/job/150647535069) / [16619216263](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979155251/artifacts/16619216263) | All 3 measured scales had expected row totals and matching restore hashes. 100,000 rows measured 1,602.604 ms for JSON restore and 2,554.68 ms for SQLite restore. Single-run figures, not percentile guarantees. | `f60ca2f0d5e042db527f1f01cd04bed8dc7bae9af3240c9de8fd09c35b433b68` |

Web skips are the one original legacy integration test and five exact SQLite fixture tests requiring NASQO_PRIVATE_E2E_SOURCE. Flutter skips are legacy_actual_file_acceptance_test.dart and legacy_existing_file_fidelity_test.dart. No customer files were used. Browser and Android device gating belong to separate reviews. Production decision remains **NO-GO** from this review. The integration lead owns follow-up. Timestamp 2026-12-12, 16:24 Asia/Aden.

## Earlier checkpoint and issue trail

**Scope** The accepted comparison point is `1d78e041eec786b449e275a36b1e1bdc8b44d818`. I checked the original integration `85da02f6de2ab52c588719d45659e44b5ce9ab2d` and the corrected checkpoint `d30cb978543c1771a5c6f57e4cb874acb5771f08` against the remote branch `integration/master-20261212` at review time. My own tests used detached worktrees and Node 24.22.3. The evidence workflow's commit is a separate runner commit. I checked its resolved source SHA in the job logs. Results below apply to the specified revisions only.

## Checkpoint d30cb97

| Independent check | Actual outcome |
| --- | --- |
| Existing reconciliation from `1bb3d5ee96f7dd4046c215722e62cef8106600f3` | 21 passed, 0 failed, 0 skipped |
| Existing historical compatibility from the same pinned commit | 13 passed, 0 failed, 0 skipped |
| Independent financial review, source reversal and authority from `950d654b4df39008e7ac07d45a13243661366b4d` | 16/16, 1/1 and 2/2. File digests matched all three pinned SHA-256 values in the original workflow. |
| Historical journal controls from `1bb3d5e` | Four observations. Produced JSON identical on 85da02f and d30cb97. A legitimate return increased 4 to 5 units and booked 5,000 minor units of closing stock. Its four journal legs totalled 3,500 per side. A previously consumed return was rejected with 4 units and 4,000 minor units unchanged, no new ledger entry and no journal. All four observations reported SQLite integrity ok and zero foreign key errors. |
| Project regression group | 55 passed, 0 failed, 0 skipped. Covers document numbering, simultaneous SQLite writers, replay, rollback, workspace separation, fiscal boundaries, calendar, access configuration, backups, sync page validation, journal integrity, inventory valuation, legacy drafts, inventory reports and restore rates. |
| Additional existing financial regressions | 20 passed, 0 failed, 0 skipped. Covers multi-item evidence, partial allocations, rejection of inconsistent journal and reversal records, cross-customer history, trial currencies and alternate payment paths. |

The 21, 13, 16, 1 and 2 case suites also passed on 85da02f. The original narrower project group on 85da02f passed 22/22 despite the issues found by separate probes. These are parallel views of overlapping requirements. Do not add them to the broad CI count.

The historical oracles built separate existing, JSON and SQLite cases using writers `0336af94f47885fbe9b0d9f676ee2832c88f1207` and `b7bb03f97202d7ff1c4a650b72ca338648daaf9e`. The six seed/format combinations each preserved the original 31 tables across three initializations, retained 1.234567 and the old sale reference, and reported SQLite integrity ok and zero FK errors. The journal controls measure each writer separately.

## Independent reproductions and corrections

| Reproduction | 1d78e04 and 85da02f | d30cb97 |
| --- | --- | --- |
| Restore legacy collection carrying 2026-12-01 cutoff, post 2026-11-07 | Lost cutoff and accepted posting | Retained cutoff, rejected posting |
| Recomputed full snapshot containing impossible 2026-02-30 cutoff | Restore succeeded | Restore rejected, original destination remained writable under its original settings |
| Retry an implicit-date voucher from 20:59:59Z to 21:00:01Z | Baseline retry succeeded for these timestamps. New business calendar initially rejected the same key on 85da02f. | Returned original 1001 and date, no second entry. Explicitly changed payload still rejected in regression case. |
| Export and restore a workspace after one synthetic session revocation | Included one server revocation, exact reimport failed | No revocation table in export, successful restore, dedicated byte-level test also verified no marker and intact live token state |
| Edit draft without sending FX | Rate 1.234567 silently changed to 1 | Precision retained, including the separate 0.00001 case |
| Delete a draft restored without reservations | First number was reused | Old 1001 retired, allocated 1002 |

Corrections tested include reservation retention, recognized historical auth metadata exclusion, fail-closed revocation reads, business cutoff validation and rate/date replay. These changes preserve the already-tested journal and historical return behavior for the cases above.

## Workflow observations

- Earlier [integration 48977980728](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48977980728) tested 85da02f and failed. The Web suite expected English text in the visible validation message and the Flutter results summarizer raised a type error. The updated Hybrid assertion verifies the original diagnostic in a typed error's cause, the specific validation code, localized displayed text and non-disclosure in serialized output. The change is consistent with the user-facing error contract.
- Corrected [integration 48978651116](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116), checked out d30cb97. [Web job 150645926404](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116/job/150645926404) succeeded, with 476 passed, 6 exact-private SQLite skips and 0 failed of 482. Runtime integrity checked 28 files. Both TypeScript checks, posted and administrative commands returned 0. Python ran 45 cases with 1 skip and no failures. [Web archive 16619025902](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116/artifacts/16619025902).
- [Flutter job 150645926750](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116/job/150645926750) completed successfully. Logs report 188 passed and 2 private-fixture skips. [Flutter archive 16619040528](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48978651116/artifacts/16619040528). The workflow conclusions, resolved source and logged statistics were checked here. Raw archived events were subsequently cross-checked. Native execution belongs to separate reviews.
- The private Web tests still contain their exact assertions when the private source is available. Their new synthetic counterparts exercise the mechanism but cannot prove real-file fidelity. The former managed-host startup assumption of anonymous local access conflicts with production credential requirements. Its revised test now requires startup rejection before opening SQLite, alongside separate session and origin tests. The original financial oracles listed above are unchanged.

## Pre-existing limitations on d30cb97, resolved in ab37d44

A separate synthetic probe reproduced two pre-existing concerns on both 1d78e04 and d30cb97. At `server/legacyHttpFinance.ts` in postLegacyEntryRows the direct string comparison rejects the ISO date 2026-07-30 under a 2026-08-31 cutoff, yet accepts the equivalent localized date and an omitted date. At `server/sqliteApi.ts` in the legacy rollback route, a read-only SELECT using the same batch filter matched a native draft from a different batch. No deletion was attempted. The recommended guard is validated calendar comparison for legacy postings and verified, exact batch ownership with fiscal protection before rollback. These are separate from tested snapshot and native posting paths.

The scope supports the corrected server cases above. It does not attest to production readiness, live synchronization, real customer databases, deployment credentials, signed upgrades, native device behavior or a complete browser matrix. No automatic merge decision follows. The independent server decision at this checkpoint was **PARTIAL**, pending the subsequently completed historical corrections listed above. Production remains **NO-GO**.

## Reproduction files

Run from a clean detached source worktree with its sibling review scripts. Use a fresh output directory per commit. `review-server-tests.sh` and `review-server-history.sh` run the project groups. `server-matrices.sh` checks out pinned oracles and fixtures using git show and git archive. `qa-d30cb97-matrices/` contains detailed outputs. `review-server-probe.mjs` and `review-server-risk.mjs` use throwaway data. Raw local logs include `review-server-base.log`, `review-server-before.log` and the `review-server-d30cb97*.log` series. The two `review-server-ci-*.json` files contain selected job-log lines, without workspace secrets or private data.

Reviewed 2026-12-12, Asia/Aden. Integration lead owns subsequent corrections and release decisions remain with the project owner.

For ab37d44 use the corresponding qa-ab37d44-matrices and review-server-ab37d44 logs, review-server-risk-resolved.mjs, review-server-verify-zip.py and review-server-compare.py. Review logs and scripts are local evidence outside the candidate branch.
