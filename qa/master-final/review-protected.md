# BKP-001 · Android encrypted local backup evidence

**Reviewer** Codex / backup · «قسم ترحيب المستخدم» · NASQO-PRO-ERP · [PR #15](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15) · 12 December 2026, 16:53 Asia/Aden.

**Result** Both emulator jobs succeeded for the protected local export, wrong-key rejection, authenticated operational restore with a safety copy, and process restart. I independently rechecked GitHub metadata and the two evidence ZIPs after the run. I contributed to the implementation and test driver, so independent owner acceptance remains pending. No production release decision is made here.

## Provenance

- Application [c4b0512226efe8364c16c2b06aa5765b61c6bdec](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/c4b0512226efe8364c16c2b06aa5765b61c6bdec) · package `com.indexesstore.nasqo_pro_erp`. The official [flutter-hybrid job](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/job/150652527722) succeeded at that revision. [Debug APK archive 16619611693](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48980670047/artifacts/16619611693) had 91,075,302 bytes and SHA-256 `a55ee6cb8a061d0eeb1a52c30050e23d51aa814ec2208c013ed818f593e30d8d`.
- Extracted universal APK SHA-256 `c9dcae5119cb74ce8e9de5f1c0ad317b88c4931dce7ca288b0cd3b2f22eea5aa`. Both device jobs checked the ZIP digest, extracted APK digest and installed `base.apk` hash. I compared their archived metadata and APK verification results to the official GitHub artifact digest and build log. The attachment limit prevented a second local extraction of the 91 MB build ZIP.
- [Supplemental workflow 48981482291](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291) used QA revision `1b55792bb1ef6a4577004d77d1fc1a6431b9713b`. See the [bridge driver](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/1b55792bb1ef6a4577004d77d1fc1a6431b9713b/qa/pr15/protected-tail.ts), [native picker driver](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/1b55792bb1ef6a4577004d77d1fc1a6431b9713b/qa/pr15/protected_picker.py) and [SQLite snapshot collector](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/1b55792bb1ef6a4577004d77d1fc1a6431b9713b/qa/pr15/db_snapshot.py). Only results for this exact application build are used.

| Android job | WebView | Result | Evidence ZIP | Bytes | Recomputed ZIP SHA-256 |
|---|---|---|---|---:|---|
| [API 30](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/job/150655136483) | 83.0.4103.106 | SUCCESS | [16620206358](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/artifacts/16620206358) | 14769 | `c9afa55fbe2d761c0ff8cc703c1d67ee8ea89ca5fbe4dd235bd8e0125324c7fc` |
| [API 36](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/job/150655136720) | 133.0.6943.137 | SUCCESS | [16620540170](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48981482291/artifacts/16620540170) | 14756 | `88ed8838974ca8235731ebf549c770544971b5fb9f923e08124f9f0a10cc13f7` |

Both locally recomputed evidence hashes and sizes matched GitHub. Each archive contained 16 unique members with valid CRCs and reached stage `accepted`. I inspected the four recorded SQLite manifests per API and compared their actual per-table and per-state digests.

## Tested path

1. A synthetic credit service invoice `bkp-sale` for 12 dated 2024-02-28 and close date 2024-02-29 were seeded on each isolated Debug emulator. A hybrid bridge request used `backupWorkspace` with `local-prompt`. The driver exercised native protection selection, recovery-key entry and system document selection.
2. A separate Node AES-256-GCM reader on the runner authenticated each original and pre-replacement safety export, using the V1 AAD, 12-byte nonce and 16-byte tag. It checked the inner native payload SHA-256, customer and invoice amount. The selected copy of the original had the original hash. An extra account existed only at the destination and in the safety export.
3. Wrong-key input produced the native rejection, a cancelled result and no restore. Comparing the full destination and post-rejection manifests gave exact equality on both SDKs, including **27/27 tables** and all 15 accounts.
4. Correct-key input led to preview, encrypted safety export under a separate key and explicit replacement. After force-stop and relaunch the bridge reported the closed date and invoice amount unchanged. The extra destination account was absent. The source and reopened ledger evidence matched.
5. All eight manifests reported `integrity_check = ok` and zero foreign-key violations. On both SDKs 26 of 27 logical table hashes were identical between source and reopen. The only difference in `erp_state` across eight keys was the save timestamp of `hybridUiPreferences`. Its payload and all business-state values and timestamps matched. Reopened counts included 14 accounts, 1 ledger entry, 1 journal, 2 journal lines, 1 invoice line, 0 stock movements and 3 outbox rows.

| SDK | Recorded original ciphertext SHA-256 | Recorded safety ciphertext SHA-256 |
|---|---|---|
| 30 | `3897b33544ad4aaf3b02471829aa34c6cf777f29d696e20fd247642b242f3cc6` | `0ef78f483242f6893049541c459cb0ffc126c1a97e12a028f7f090c9eb80f3bf` |
| 36 | `0b68ce7331425844f65034630f66c8096f7ab5f06e27d7cd1c76cd84003f1523` | `3d255bd8bba14f9b5ac6c33749c86cf709d067b925a2d0a6aeacf1888ab9d154` |

## Limits

- The runner used ephemeral synthetic keys. Archives carry manifests and recorded file digests. They do not include raw backup files, keys, database files or picker screenshots. This review could compare the archived assertions and digests only. Repeating decryption or rehashing raw ciphertext offline would require a fresh isolated run.
- The safety copy was authenticated and inspected. Only the original was restored. Restart means process termination and relaunch on the same emulator. Device reboot, clean installation, cross-device recovery, Drive, real hardware, manual React menu navigation and corrupted ciphertext on device remain outside this test.
- The fixture exercised a service invoice with zero stock movements. It does not establish inventory recovery, large-database behavior or acceptance of a financial gate. The runner used a 16 MiB capture buffer. The [portable file limit](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/flutter_app/lib/services/backup_encryption.dart) is 128 MiB including 49 bytes of envelope overhead. The [native row limit](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/c4b0512226efe8364c16c2b06aa5765b61c6bdec/flutter_app/lib/services/local_backup_restore.dart) is 100,000 per table. Neither upper bound was exercised on either emulator.
