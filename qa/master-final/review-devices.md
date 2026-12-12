# Android runtime evidence review

**Independent reviewer** Codex / audit_native · «قسم ترحيب المستخدم» · NASQO-PRO-ERP · 12 December 2026, Asia/Aden.

Read-only review of [ab37d44c562c5e9c8f894815d753eaf2b95dd314](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/ab37d44c562c5e9c8f894815d753eaf2b95dd314) on [PR 15](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15). The review did not edit application code, dispatch jobs, sign, deploy, merge or publish. The execution environment is isolated Android Debug emulators. All records are synthetic.

## Build identity

- The [official build job](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427/job/150647532782) checked out the exact application SHA and reported the universal debug APK digest `2f47348f03dd98e7ad42e2bc18eb4796cc9d58ff1b0cdbc620afe227032a9c8c`. [Build artifact 16619495836](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427/artifacts/16619495836) was a 91,075,288-byte ZIP with GitHub digest `ac0ed306120d6928540aa7c3bd43e3d7e9b9d3537db0599ef1576eab7a41a48d`. Both Home download logs report this same ZIP digest. The instrumented jobs recorded the archive ID and compared their downloaded bytes and extracted APK against the official digests.
- I downloaded the smaller runtime ZIP archives below, recomputed SHA-256 against GitHub artifact metadata and checked the ZIP CRCs. I matched the instrumented artifacts' recorded source, build job, official artifact ID, APK and archive hashes. The 91 MB APK ZIP itself exceeded the available 32 MiB local transfer limit. The universal APK identity is corroborated by build and runner evidence, without a second local extraction of that APK. No ARM64 split artifact was substituted.
- The [device harness](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/tree/bef5fe3a7b20f165847f6a18532194b2717b8503/qa/pr15) ran separate tests on the original application APK. API 30 used WebView 83.0.4103.106 and API 36 used 133.0.6943.137. SQLite checks below use the archived logical snapshots, row hashes, and query output from these synthetic emulators. They do not assert access to raw physical database files.

## Scoped findings

**Home workflows and offline restart** — PASS on both APIs for the tested interactions, with a separate visual-evidence limitation. [Official run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427) completed successfully. Both result files record two retained ledger entries, offline operation and the expected WebView. The driver asserts four KPIs, eight modules, sales 320, purchases 120, receivables 320, the selected low-stock row, invoice and voucher modal modes, journal navigation and persistent dark theme, ledger and inventory across force-stop/restart.

**Home visual acceptance** — BLOCKED by the original capture method. The API 30 320-width screenshot visibly clips the right KPI and repeats the header. I compared SHA-256 of the decoded pixel rows at all four widths (320/360/412/768). In all four API 30 images the first 750 rows repeat byte-for-byte at zero-based row 2066. In all four API 36 images the first 676 repeat at row 2140. The width loop in [the driver](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/ab37d44c562c5e9c8f894815d753eaf2b95dd314/scripts/verify-android-home.ts#L134-L139) calls page.setViewportSize and checks only dashboard scrollWidth versus clientWidth. Verify actual Android display and WebView CSS dimensions, visible card bounds and native screencaps for visual acceptance. These images cannot diagnose the underlying application layout by themselves.

**Currency isolation** — PASS on both APIs for the test's rate-one, same-currency entries. I verified four posted SQLite legs against the two rendered trial-balance results. SAR debit and credit are 1,000 minor units each, USD debit and credit are 200 each. The displayed totals and row sides match each currency separately. The harness checks absence of the other currency's rows and identical journal output on returning. API 30's SAR screenshot shows 10 against 10. No cross-currency conversion or FX gain/loss claim follows.

**Trading** — PASS for the tested local, SAR transactions on both APIs. I compared before/after restart data and recomputed all eight documents (1001–1008), six stock transitions, per-entry debit-credit equality, inventory and net account balances from the archived legs. The original sale return cost is 900 minor units even after a purchase raised the average to 1,100. The inventory ends at three units, 3,300 minor, matching the inventory account. Debit and credit turnover are 31,130 each. Closing balances are 11,070 per side, matching the rendered trial balance. Signed balances in minor units are supplier −4,450, customer +3,420, cash +100, inventory +3,300, input tax +450, cost +3,800, output tax −420 and revenue −6,200. Two retries retained the original numbers. The driver checked rejection of conflicting tokens, insufficient stock, duplicate numbers and cumulative excess. Trading compares all 27 table hashes with only the autosaved UI preference row excluded. The evidence does not exercise every posting type, currency or historical import.

**Administration** — PASS for the API 36 employees scenario. The 27-record pre/post comparison shows only qa-employee-26 changing via explicit soft deletion. All 26 unrelated employees survive. Omitted lists of lengths 0/1/25, a stale revision and cancellation were guarded. The ten populated protected tables and the sample purchase retain quantity 2 at 500 minor per unit, inventory 1,000 and debit = credit = 1,000. No API 30 administration evidence is inferred.

**Performance** — The first reporting block in the currency gfxinfo files shows 104/238 janky frames on API 30 and 185/371 on API 36. The emulators use software graphics. No smoothness or physical-device certification follows.

**Protected backup initial attempt** — [Run 48979815340](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815340) failed on both emulators. Both archives stop at export with a source snapshot but no acceptance JSON. Both sanitized logs identify the 32-byte input assertion in [protected_picker.py line 142](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/cdade556549782b03ac014c4759397b538806def/qa/pr15/protected_picker.py#L142). The subsequent harness reads its input before helper processes access stdin and consumes fixed-size blocks from memory. No key material is included in this review.

**Fiscal lock on Android** — PASS for both direct emulator cases on the pinned APK. [Run 48979640632](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632) also covers trading, currency and one administration variant. The fiscal records were inspected separately from Home.

- Both devices returned VALIDATION_ERROR on the invalid calendar date, the prior day, the inclusive leap-day boundary and the attempted closed-period metadata edit. Each rejected snapshot retained matching hashes and row counts for 27 tables, including android_metadata. The allowed 2024-03-01 free-text credit sale followed the inclusive 2024-02-29 cutoff.
- A synthetic JSON operational restore closed through 2026-12-12. The post-restart rejection again reported VALIDATION_ERROR and preserved all 27 table digests, as did the deliberately corrupt native backup. No opening or readiness marker was recorded prematurely. Integrity was OK with no FK violations.
- I read the actual synthetic native .back files. Both had schema v11 and valid payload checksums. On API 30 the file SHA-256 was `f7a698efcf383cad7df033371a50977b8ad0c653586575fb0c027fdaf9efa6d0`. On API 36 it was `2a663f85a977290440b135b036b26be4810ec9071c54bfed409270d022deef63`. For every one of the 22 portable tables I independently sorted serialized rows and recomputed the SHA-256 and record count, matching the SQLite snapshots after JSON restart, before and after the bad native restore, and after closing and reopening the good native restore. Both invalid files retained the source payload with the header checksum deliberately replaced by zeros.
- After moving the cutoff to 2026-12-11, both emulators recorded exactly one permitted 2026-12-12 opening. The original archived purchase of 10 remained single and the two units at 5 each reconciled with the 1,000 minor-unit valuation, inventory debit and offset credit. After another initialization, all 27 table digests and row counts were stable. This addresses the named synthetic cases without extending acceptance to untested imports or every production database.

**Protected backup follow-up** — [Run 48980341124](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980341124) uses harness bcee4d6 with the original ab37d44 APK. API 36 passed its defined assertions. Wrong-key rejection left all 27 destination table hashes and counts unchanged. Successful replacement restored all seven protected tables after restart, with the selected sale amount 12 and cutoff 2024-02-29. I compared every available table digest. Only erp_state differed after successful replacement, with an unchanged count of eight rows. The precise differing row is not represented by the aggregate hash. API 30 passed initial export but stopped during file selection before the wrong-key attempt. The [driver traceback](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980341124/job/150651470090) reports a timeout waiting for 'reject'. The imported picker parsed the mode as the filename because the wrapper and its dependency expected arguments in different orders. No successful API 30 recovery is inferred from this attempt.

## Delta review for c4b0512226efe8364c16c2b06aa5765b61c6bdec

[Revision c4b0512](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/c4b0512226efe8364c16c2b06aa5765b61c6bdec) was confirmed against PR 15 and local tree `59700b4fc30db3e6676e526796d9525e16d3c873`. Its only parent is ab37d44. Changed files were `src/hybrid/mobileAdapter.tsx` and `tests/hybrid-back-resume.spec.ts`. The React change immediately removes outgoing screens from pointer, focus and accessibility handling, including a visibility fallback for WebView 83. Both Flutter source trees are exactly `f7a545bcf36314046ffc84c40cb968b324549ee5`. The bundled web assets change, so device evidence above stays specific to the earlier APK.

**Host equivalence PASS.** I recomputed ZIP checksums and CRCs, checked source and exit markers, and re-parsed [Flutter 16619616050](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688823/artifacts/16619616050), SHA-256 `11f8c6ed957c683638484262ac242a68100e974f078d1208c6be131b8ee6e75a`. All 74 versioned test files loaded. Results were 192 successes, two private archive skips and 198 analyzer information diagnostics. Every test file/name/result tuple matches the ab37d44 run, including all 50 selected native controls in review-native.md. The resolved pubspec.lock bytes match. I also reviewed [capacity 16619234288](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980688813/artifacts/16619234288), SHA-256 `b22869ee99be34833bcac02b707b8bb7fe79a4d54b5a18f58bccc9b907d27b01`. The source and destination checks, row sets by count, 100 session rounds, backup lengths and every backup/re-export hash match the earlier application revision at 10k, 50k and 100k total rows. Independent inventory totals remain 3,867,749 / 19,348,171 / 38,697,470 minor units, with zero reported FK or journal variances.


## Current Android build and device matrix

[Build run 48980670047](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/job/150652527722) checked out c4b0512226efe8364c16c2b06aa5765b61c6bdec and printed exactly one universal Debug APK digest `c9dcae5119cb74ce8e9de5f1c0ad317b88c4931dce7ca288b0cd3b2f22eea5aa`. GitHub lists [artifact 16619611693](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/artifacts/16619611693) as a 91,075,302-byte ZIP, SHA-256 `a55ee6cb8a061d0eeb1a52c30050e23d51aa814ec2208c013ed818f593e30d8d`. This is the application build. The [direct device checks](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338) and [protected backup checks](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291) use [driver 1b55792](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/tree/1b55792bb1ef6a4577004d77d1fc1a6431b9713b/qa/pr15) to download this existing build and verify its provenance before each install. Signed-upgrade and publication steps do not contribute to these results.

Both official Home logs confirm the downloaded ZIP digest and ID above. I independently checked the runtime archives, entry CRCs, and each direct driver's build references. The same APK transfer limitation as the prior review applies.

- **Official Home Android API 36 PASS and API 30 FAIL.** API 36 retains two ledger entries and a dark theme after the offline restart. API 30 [job 150655045811](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/job/150655045811) failed at verify-android-home.ts:145. After the user selected dark mode, the save dialog remained visible for the entire 20-second assertion. The archived failure.html shows the Flutter acknowledgement timeout alert and light/system document mode. There is no result.json, and page-errors.json is empty. Choreographer reported 192 skipped frames at 13:48:46.199 UTC. An adjacent OpenGLRenderer event recorded a 3,244 ms frame. The settings action has a 15-second bridge timeout. The native code saves preferences, then runs readiness and full business snapshot reconstruction before responding. Whether SQLite committed is unproven in this artifact. Do not turn timeouts into successful saves. Read back the committed preference field and avoid unrelated full-workspace work for personal settings only. Check the same submission and restart on both APIs.
- **Real window geometry FAIL on both APIs.** I analyzed 16 native PNGs and their top/bottom geometry at 320 × 720, 360 × 800, 412 × 915 and 768 × 1024 CSS px with 2× density. Native images were 640 × 1440, 720 × 1600, 824 × 1830 and 1536 × 2048. The display was restored. The previous screenshot tiling did not recur. Both reports have 104 violations each. All five action controls and eight module controls were exactly 36 px high at all four widths, top and bottom. The 44 px minimum failed. The original 78/76 px action/module design targets also exceed the measured heights. KPI heights were at least 108, navigation buttons at least 58. The checks for RTL, viewport geometry, scrolling, horizontal bounds, card overlap and fixed bars passed. Restore adequate targets while retaining the approved card appearance.
- **Trading and currency PASS on both APIs.** I independently recomputed every stock transition and journal leg in the current revision archives. Both APIs retained eight documents, six stock postings, original sale-return cost 900, closing inventory 3 units at 3,300 minor total, turnover 31,130 per side, closing 11,070 per side and the same eight per-account balances detailed above. Before and after restart output matched. Both currency cases rendered 1,000 SAR minor and 200 USD minor separately, with matching posted debits and credits. These results cover only the specified transactions.
- **Administration PASS for API 36.** The changed employee was qa-employee-26. The other 26 employees, ten protected tables and a two-unit 1,000-minor purchase remained intact. The 0/1/25 omissions, stale revision and cancellation controls passed.
- **Authenticated portable backup PASS for the defined API 30 and 36 scenarios.** Both jobs reported verifying the export and the safety copy. I verified 27 identical table hashes and counts around wrong-key rejection on each device. After correct-key replacement and restart, 26 table digests matched the source and all eight erp_state payload hashes matched. The sole difference was the timestamp for hybridUiPreferences. Both retained the historical amount 12 and 2024-02-29 cutoff. Both integrity checks returned OK and no FK violations. Plaintext files and keys are absent from the evidence, so cryptographic decryption itself is attested by the inspected driver and its results. I did not re-decrypt the protected files. This covers local synthetic recovery on the candidate APK, without release or cloud acceptance.

| API | Protected export SHA-256 | Safety copy SHA-256 |
| --- | --- | --- |
| 30 | `3897b33544ad4aaf3b02471829aa34c6cf777f29d696e20fd247642b242f3cc6` | `0ef78f483242f6893049541c459cb0ffc126c1a97e12a028f7f090c9eb80f3bf` |
| 36 | `0b68ce7331425844f65034630f66c8096f7ab5f06e27d7cd1c76cd84003f1523` | `3d255bd8bba14f9b5ac6c33749c86cf709d067b925a2d0a6aeacf1888ab9d154` |

## Individual recommendations on c4b0512226efe8364c16c2b06aa5765b61c6bdec

I applied the permanent defect requirements in [the registry](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/docs/production-readiness-audit/docs/audits/DEFECT-REGISTRY.md) and the owner's master directive §6. Registry closure is a separate decision from release readiness.

### DB-001 · INDEPENDENTLY_ACCEPTED for v7 through v11 controls, full historical closure pending

[Migration](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/flutter_app/lib/services/local_schema_integrity.dart) and [tests](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/flutter_app/test/local_schema_v11_test.dart). The original ledger account and warehouse identifiers could be orphans. v11 checks child links before replacement, preserves rowids, aborts unknown layouts, and rebuilds the ledger and invoice lines with mandatory-account and nullable-item FKs. The historical empty-string warehouse and optional counterpart contract requires separate INSERT/UPDATE child checks and DELETE/id-change parent checks at database level. An unconditional warehouse REFERENCES would reject legitimate catalog-only rows. The separate catalog guard checks stock and legacy history through paginated reads, including row 257. Those optional checks are outside PRAGMA foreign_key_check. Server equivalents in server/sqliteSchema.ts use account REFERENCES and nullable inventory warehouse REFERENCES. The server and Android layouts remain separate.

All 12 host controls passed. v7–9 synthetic layouts retain the historical rows, v10 retains the canonical content of 26 application tables with 962,500 balanced minor, and the reopened post/retry control reaches 1,212,500 per side without duplication. Unresolved links reject with the affected relation and row identifier. Rollback cases retain the old version, schema and implicated rows. Integrity and FK checks also passed on all 10k–100k accepted capacity datasets and their cold restores. **Remaining** — LocalDatabase.onUpgrade still handles v1–6. The v7–10 fixtures do not execute those earlier upgrade ladders. The native portable reader at local_backup_restore.dart:432 rejects versions below 7. This establishes the portable archive floor, without defining the oldest supported installed database. Verify supported earlier schemas with populated examples or establish the minimum supported version from project evidence. This review cannot certify all pre-v7 schemas or every signed release upgrade.

### DB-002 · INDEPENDENTLY_ACCEPTED for the documented indexing requirements

The seven named secondary indexes are additive CREATE INDEX IF NOT EXISTS statements. All had distinct column sets and supported indexed search. The same source's document-numbering index is separate. In the 100,000-row FFI archive the medians in microseconds across 10 baseline and 100 candidate samples were account/date 551 → 184, document 569.5 → 162, warehouse with SKU 744 → 451, invoice by ledger 406 → 116.5 and movements 392.5 → 110. A 50-row warehouse page was nearly flat at this size (187.5 → 185.5) and slightly slower at 50k (135 → 143). The SQL plans changed from SCAN to SEARCH USING INDEX for all five named lookups. The account plan also removed its temporary sort.

I independently measured index cost on SQLite 3.53.1 in isolated in-memory databases. Both arms held foreign keys, modeled insertion guards, the original posting-item index and the entry-number index constant. I parsed FULL_V10_SCHEMA from the pinned upgrade oracle and substituted the two v11 DDL definitions. The index arm applied the seven definitions twice. Each arm inserted 100,000 synthetic rows in one transaction, including 10,000 purchases, 20,000 journal lines and 17,990 item rows. To isolate index cost, posting JSON fields were empty objects. Seven paired executions alternated the arms. Median insert time rose from 323.069 to 442.850 ms, or about 1.20 additional microseconds per row and 37.1% relative increase. Logical storage grew from 6,397,952 to 7,610,368 bytes (+19.0%). Added index pages total 1,212,416 bytes. No extra duplicate appeared on repeated installation. Both arms retained debit = credit = 38,697,470. First-pair row images, ordered by rowid in each table, produced matching SHA-256 `0ee9b75861223e5addc20ad1ec4e632624825f10a4f9b3643ee6b7b7e377efc1`, SQLite integrity OK and empty FK checks.

The independent no-match account dependency check used both account indexes (943.22 → 1.60 µs median of 51 reads), and the first-purchase warehouse duplicate guard used inventory_warehouse (1,194.90 → 536.78 µs). Each of the four remaining indexes met a distinct lookup. The bounded extra cost is justified for the documented read paths. These timings measure host SQLite, without evidence of physical flash wear, device latency or any production throughput target.


### SET-001 · INDEPENDENTLY_ACCEPTED for startup and host restore, combined migration recovery pending

[Projection](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/flutter_app/lib/services/settings_projection.dart), [recovery instructions](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/docs/settings-recovery.md) and [tests](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/flutter_app/test/settings_recovery_test.dart). Direct JSON casts previously made workspace startup dependent on every stored field being readable. Corrupt appearance and legacy metadata are now isolated at the display boundary. Unsafe business values preserve valid peers, suppress fresh setup and posting, and surface recovery status to the shared UI. Diagnostics contain stable key/field identifiers. Fixture assertions use byte-equal native exports before and after rejection. Six tests in the recovery file passed, including five settings-specific controls and one unrelated sync-enrollment safeguard. Invalid restore preservation and successful reopen with an intact lock are covered. **Remaining** — A populated pre-v11 database carrying independently damaged preference and financial fields through migration, reopen, attempted posting and verified recovery remains untested. The isolated startup, migration and restore results do not establish this combined scenario.

### FISC-001 · INDEPENDENTLY_ACCEPTED for financial regression on both Android APIs, original user-interface acceptance pending

The original missing lock has working local settings persistence, strict calendar validation, and checks within financial transactions. Seven fiscal host controls passed. The six-write rejection control exercises voucher, stock invoice, reversal, journal, metadata edit and direct database sale. Its snapshot covers 11 tables. The additional controls exercise JSON, SQLite and native restore, resolver provisioning, legacy reset and restart. A separate quantity cutover control also passed. I checked [API 30 archive 16620405559](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620405559) and [API 36 archive 16620231263](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620231263) for the new c4b0512 build. Both fiscal jobs passed, despite two unrelated failing geometry jobs in their parent run. All 27 hashes and counts remained unchanged after each invalid-calendar, prior-day, boundary, metadata, restored-period and bad-native rejection. An open 2024-03-01 sale followed the inclusive 2024-02-29 cutoff. The restored cutoff through 2026-12-12 delayed stock opening. Releasing it through 2026-12-11 allowed exactly one 2026-12-12 opening of two units, inventory debit = offset credit = 1,000 minor. A second initialization retained all 27 table digests. I computed the SHA-256 of the native .back files as `253fbbc7bf9682fbc5f9ff18f03ded5407749e313d20a7ec171079ac1a60f9c1` (API 30) and `a84a4e6503ee3765891d5f3193e6a6dec63e67de292ff454fe191cbcccda8440` (API 36). I also rechecked each payload checksum, all 22 portable logical-table digests against the four persisted snapshots described in the earlier review and the intentionally corrupted copy. No FK or integrity defects surfaced.

Nonposting quotes and order drafts are outside these financial-write assertions. The [instrumented Android driver](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/1b55792bb1ef6a4577004d77d1fc1a6431b9713b/qa/pr15/device-tail.ts) performs fiscal writes via the Hybrid Bridge. The React source names closedUntilDate in src/types.ts. The driver does not tap through a React date-setting and rejection flow. Full closure of the original UI requirement needs a user-driven closed-period submission demonstrating the correct rendered failure and no mutation. This distinction leaves the pre-existing financial enforcement intact.

## Verified runtime archive registry

| Run | Job | Runtime ZIP | SHA-256 |
| --- | --- | --- | --- |
| 48979154427 | [Home Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427/job/150650229796) | [16619561258](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427/artifacts/16619561258) | `cdf134f42613bde02d20396020db495792ac672fb57b0ec20fe6e0aea9f11dbe` |
| 48979154427 | [Home Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427/job/150650229736) | [16619238291](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979154427/artifacts/16619238291) | `ed68da2ac8ec89a67bc1bb476145462b8f0e3a924d400fe0ab6d6a19664a3a80` |
| 48979640632 | [admin Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200945) | [16618478662](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16618478662) | `75a2a8e3f7f27e1354248e0f0798d52c9bcae87b4836f4ad87daf80202025ab6` |
| 48979640632 | [currency Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200482) | [16618709328](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16618709328) | `009eec750a5dd6526d9682769579b710338ada011e2ba71c8f5a6e93f7dd3b3e` |
| 48979640632 | [currency Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200702) | [16619278057](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16619278057) | `978d8e6d348679e5eaf4d4a0b4120c66d5ef5831ee321adfdc4e514bb6625877` |
| 48979640632 | [fiscal Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200864) | [16618603662](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16618603662) | `3fbd666241cbcb14de7751010327ea3e2c90b8e44cbe4683334df93055deae54` |
| 48979640632 | [fiscal Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200913) | [16619179108](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16619179108) | `d4abda1722badf17a8cfc15d3ddad9da68c16ba04d619b994429b827db1ca130` |
| 48979640632 | [trading Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200799) | [16618633087](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16618633087) | `adbc448d1478ea8ed586d5cba6cbb193800a93bbf3bd030fa81a52407096a58f` |
| 48979640632 | [trading Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/job/150649200778) | [16619407333](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979640632/artifacts/16619407333) | `9d65447252c08e13b4f624f4b29a7c228625ddea116eecd6d7c30477f16b5008` |
| 48979815340 | [protected Android API 30 failure](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815340/job/150649781873) | [16618768731](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815340/artifacts/16618768731) | `83f6ae3c4ec2a01c782841711628a474e80afe04889a4f0ce8f537aa075d1eb0` |
| 48979815340 | [protected Android API 36 failure](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815340/job/150649781672) | [16618584719](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48979815340/artifacts/16618584719) | `bb44140159b02e9b58a503f02b597290bf207efb4b2e55011716b2fc1630dcf3` |
| 48980341124 | [protected Android API 30 failure](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980341124/job/150651470090) | [16618414710](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980341124/artifacts/16618414710) | `0d07d97f76012697b034534133d9816dce700d047509a2c4696402be00d2a204` |
| 48980341124 | [protected Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980341124/job/150651469771) | [16619730014](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980341124/artifacts/16619730014) | `8379908ae15ed743d7576dfb2383624b8a67f0033cad8234073f73c496a8a9ff` |
| 48980670047 | [Home Android API 30 failure](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/job/150655045811) | [16619955829](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/artifacts/16619955829) | `8f5ae83af6332e013c85032ecb76039b02db57b97f9ef85dc9a1a97b4deaa2b0` |
| 48980670047 | [Home Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/job/150655045802) | [16620081162](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/artifacts/16620081162) | `fef9805e07c6dde58f453c130da843fd6bf11a42abd0195e1bb22d1a9672298f` |
| 48981482291 | [protected Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/job/150655136483) | [16620206358](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/artifacts/16620206358) | `c9afa55fbe2d761c0ff8cc703c1d67ee8ea89ca5fbe4dd235bd8e0125324c7fc` |
| 48981482291 | [protected Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/job/150655136720) | [16620540170](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/artifacts/16620540170) | `88ed8838974ca8235731ebf549c770544971b5fb9f923e08124f9f0a10cc13f7` |
| 48981482338 | [admin Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137117) | [16620470328](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620470328) | `18848122ace5db9761a581f1984f2a33b406573035389b946d31bd9b8731308a` |
| 48981482338 | [currency Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137226) | [16620530214](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620530214) | `6a3fa9e9addcbd6c3bad2fe91516f12f9d4061c7db7a2cbc9bc397d016da8cf3` |
| 48981482338 | [currency Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137193) | [16618954743](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16618954743) | `53e5ead941b300379258c24ff39ff622a75fa787ddca2bad566aeb14770b11a2` |
| 48981482338 | [dimensions Android API 30 failure](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137096) | [16619164693](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16619164693) | `9e8a6d94eca17780a3f89afa6755b74f9749986996dcd7ea7071b18406f105eb` |
| 48981482338 | [dimensions Android API 36 failure](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137429) | [16620435161](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620435161) | `6d892cf4a1d2b5ceb785ed7cad04773937f019f89de2524132f9daf31e474d35` |
| 48981482338 | [fiscal Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137140) | [16620405559](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620405559) | `0ece6d6508b49adce1c2e179398f5a1cec40254da69b8c0275b611cdeb8863fa` |
| 48981482338 | [fiscal Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655136942) | [16620231263](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620231263) | `e09d8c4b2cec4aea291cb46e5dc57d8f0762420eb69a5ce3edaf85aca6596d75` |
| 48981482338 | [trading Android API 30 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137257) | [16619094554](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16619094554) | `ab7229ba47f0199820eb2c45321bfd4d21eb47604a00c0e5cc040089e32c5848` |
| 48981482338 | [trading Android API 36 success](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/job/150655137166) | [16620206229](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482338/artifacts/16620206229) | `960ba71b17cd3edcf97390d04be968014d02cf128a7018b1ad97289f5d157500` |

## Limits and decision

These are scoped QA results. Production signing, clean-device upgrades from historical release APKs, a Play rollout, physical-device timing and unrestricted end-to-end synchronization are outside this verification. No financial self-approval or merge is implied.

<details>
<summary>Reproducible DB-002 local read and write check</summary>

Run from any clean checkout that contains the pinned Git objects with Python and the SQLite dbstat virtual table. This routine reads the historical fixture and live DDL directly from Git, creates only disposable in-memory databases, and does not read user data. Measurements are host-dependent.

```python
import pathlib,subprocess,sqlite3,ast,re,statistics,time,hashlib
def git(path):return subprocess.check_output(['git','show','c4b0512226efe8364c16c2b06aa5765b61c6bdec:'+path],text=True)
model=ast.parse(git('scripts/verify-android-upgrade-data.py'))
ddl=next(ast.literal_eval(a.value) for a in model.body if isinstance(a,ast.Assign) and a.targets[0].id=='FULL_V10_SCHEMA')
li=git('flutter_app/lib/services/local_schema_integrity.dart')
num=git('flutter_app/lib/services/document_numbering.dart')
for table,dart in [('ledger_entries','ledger'),('invoice_lines','invoiceLines')]:
    stmt=li.split('static const '+dart+" = '''")[1].split("'''")[0]
    ddl,n=re.subn('CREATE TABLE IF NOT EXISTS '+table+' [^;]+;','CREATE TABLE '+table+' '+stmt+';',ddl); assert n==1
ddl+="\n"+re.search('CREATE INDEX IF NOT EXISTS idx_local_ledger_number [^\']+',num)[0]+';'
ddl+="\nCREATE INDEX stock_posting_item ON stock_posting_lines(item_id);"
idx=re.findall("'([a-z_]+)': '([^']+)'",li.split("const indexes = {")[1].split('};')[0]);assert len(idx)==7
idxsql=''.join('\nCREATE INDEX IF NOT EXISTS '+a+' ON '+b+';' for a,b in idx)
# Model both insert-time conditional-reference checks, held invariant in both arms.
for table,field,parent in [('inventory_items','warehouseId','warehouses'),('ledger_entries','counterpartAccountId','accounts')]:
    invalid="OR (NEW.warehouseId = '' AND (NEW.quantity <> 0 OR NEW.avgCost <> 0))" if parent=='warehouses' else ''
    ddl+=f"""
        CREATE TRIGGER IF NOT EXISTS {table}_{field}_insert
        BEFORE INSERT ON {table}
        WHEN (NEW.{field} <> '' AND NOT EXISTS
          (SELECT 1 FROM {parent} WHERE id = NEW.{field})) {invalid}
        BEGIN SELECT RAISE(ABORT, 'Unresolved {table}.{field}'); END;
    """
ddl+="""
CREATE TRIGGER IF NOT EXISTS guard_local_number_INSERT
BEFORE INSERT ON ledger_entries
WHEN EXISTS (SELECT 1 FROM erp_state WHERE stateKey GLOB 'issued-ledger:*')
 AND EXISTS (SELECT 1 FROM ledger_entries WHERE entryNumber = NEW.entryNumber)
BEGIN SELECT RAISE(ABORT, 'Duplicate document number'); END;
"""
rows={'accounts':[(f'a{i}','vendor'+str(i),'shop','',50000,'sar',0,'',0,'credit',i+1) for i in range(2000)],
'warehouses':[(f'wh{i}',f'w{i}','',int(i==0)) for i in range(10)],
'inventory_items':[(f'i{i}',f'item{i}','unit',i%5+1 if i<10000 else 0,(1250+i%81)/100 if i<10000 else 0,f'wh{i%10}',1,f'SKU-{i}')for i in range(17990)]}
for i in range(10000):
    q=i%5+1;p=1250+i%81;amt=q*p;doc=f'p{i}';item=f'i{i}';line=f'l{i}';vendor='a'+str(1+i%1999)
    def add(tbl,*data):rows.setdefault(tbl,[]).append(data)
    add('ledger_entries',doc,vendor,'vendor'+vendor[1:],'invoice','purchase','credit','credit',amt/100,'sar',1,'',f'PO-{i}',f'wh{i%10}',f'w{i%10}','',1001+i,0,f'2026-11-{1+i%20:02d}','a0','inventory','items','posted')
    add('journal_entries',doc,'sar','2026-11-20T12:00:00Z')
    add('journal_lines',doc+':d',doc,'a0',amt,0);add('journal_lines',doc+':c',doc,vendor,0,amt)
    add('invoice_lines',line,doc,item,q,p);add('stock_movements','m'+str(i),item,q,doc)
    add('stock_posting_documents',doc,None,'{}',None)
    add('stock_posting_lines',line,doc,item,q,0,q,0,amt,'{}')
assert sum(map(len,rows.values()))==100000
qs=["SELECT id FROM ledger_entries WHERE accountId='none' OR counterpartAccountId='none' LIMIT 1",
"SELECT id FROM inventory_items WHERE warehouseId='wh8' AND id<>'new' AND (name='unknown' OR (sku<>'' AND sku='unknown')) LIMIT 1",
"SELECT * FROM invoice_lines WHERE item_id='i9988'",
"SELECT * FROM ledger_entries WHERE documentNumber='PO-999'",
"SELECT * FROM invoice_lines WHERE ledger_id='p999'",
"SELECT * FROM stock_movements WHERE item_id='i999'"]
def verify(x):
    assert not x.execute('pragma foreign_key_check').fetchall()
    assert x.execute('pragma integrity_check').fetchall()==[('ok',)]
    assert x.execute('select sum(debit_minor),sum(credit_minor) from journal_lines').fetchall()==[(38697470,38697470)]
    return hashlib.sha256(repr([x.execute('select * from '+t+' order by rowid').fetchall() for t in rows]).encode()).hexdigest()
results=[[],[]];sizes=[[],[]];digests=set()
for i in range(7):
    for on in [i%2,1-i%2]:
        x=sqlite3.connect(':memory:'); x.executescript('PRAGMA foreign_keys=ON;'+ddl+(2*idxsql if on else ''))
        assert x.execute('pragma foreign_keys').fetchone()==(1,)
        t=time.perf_counter_ns()
        with x:
            for k,v in rows.items():
                x.executemany('insert into '+k+' values ('+','.join('?' for _ in v[0])+')',v)
        elapsed=round((time.perf_counter_ns()-t)/1e6,3)
        results[on].append(elapsed)
        sizes[on].append(x.execute('PRAGMA page_count').fetchone()[0]*x.execute('PRAGMA page_size').fetchone()[0])
        if i==0:
            digests.add(verify(x))
            print('arms: indexed' if on else 'arms: control')
            for q in qs:
                plan=[r[-1]for r in x.execute('explain query plan '+q)]
                assert any('SEARCH ' in j for j in plan)==bool(on)
                times=[]
                for _ in range(51):
                    t=time.perf_counter_ns(); list(x.execute(q));times.append((time.perf_counter_ns()-t)/1e3)
                print(plan,round(statistics.median(times),2))
            if on:
                for table in rows:
                    cols=[tuple(r[2] for r in x.execute('PRAGMA index_info('+row[1]+')'))for row in x.execute('pragma index_list('+table+')')]
                    assert len(cols)==len(set(cols))
                print([(a,x.execute('select sum(pgsize) from dbstat where name=?',(a,)).fetchone()[0])for a,b in idx])
        else:
            assert x.execute('select sum(debit_minor),sum(credit_minor) from journal_lines').fetchall()==[(38697470,38697470)]
        x.close()
assert len(digests)==1
print(sqlite3.sqlite_version,results,sizes,digests)
for l in [results,sizes]:
    a,b=map(statistics.median,l); print(a,b,round(100*(b/a-1),1))
```

Captured independent output

```text
arms: control
['SCAN ledger_entries'] 943.22
['SCAN inventory_items'] 1194.9
['SCAN invoice_lines'] 513.71
['SCAN ledger_entries'] 623.96
['SCAN invoice_lines'] 457.91
['SCAN stock_movements'] 448.67
arms: indexed
['MULTI-INDEX OR', 'INDEX 1', 'SEARCH ledger_entries USING INDEX ledger_account_date (accountId=?)', 'INDEX 2', 'SEARCH ledger_entries USING INDEX ledger_counterpart (counterpartAccountId=?)'] 1.6
['SEARCH inventory_items USING INDEX inventory_warehouse (warehouseId=?)'] 536.78
['SEARCH invoice_lines USING INDEX invoice_item (item_id=?)'] 2.67
['SEARCH ledger_entries USING INDEX ledger_document (documentNumber=?)'] 6.17
['SEARCH invoice_lines USING INDEX invoice_ledger (ledger_id=?)'] 2.67
['SEARCH stock_movements USING INDEX movements_item (item_id=?)'] 2.54
[('ledger_account_date', 258048), ('ledger_counterpart', 118784), ('ledger_document', 167936), ('inventory_warehouse', 225280), ('invoice_ledger', 147456), ('invoice_item', 147456), ('movements_item', 147456)]
3.53.1 [[343.633, 296.077, 303.097, 323.069, 320.627, 388.297, 473.456], [442.85, 410.604, 383.782, 506.717, 431.485, 475.372, 558.689]] [[6397952, 6397952, 6397952, 6397952, 6397952, 6397952, 6397952], [7610368, 7610368, 7610368, 7610368, 7610368, 7610368, 7610368]] {'0ee9b75861223e5addc20ad1ec4e632624825f10a4f9b3643ee6b7b7e377efc1'}
323.069 442.85 37.1
6397952 7610368 19.0
```
</details>
