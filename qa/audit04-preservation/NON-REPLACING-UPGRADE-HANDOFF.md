# AUDIT-04 V5.4 non-replacing preparation gate — unsigned prerequisite

The shared upgrade harness `scripts/verify-android-release-upgrade.sh` has Git blob `6bc6ebe5cbe17bc03da4111311cb72dbeec5af3a` on PR66 and V5. Its current seed block deletes records in a host copy and pushes/copies that database over the installed database. This is not compliant with the owner's non-replacement requirement. Do not run that path for DATA-001/02/03 acceptance.

The new `prepare_existing_upgrade.py` is an executable replacement for the *preparation validation stage*, not an app fixture creator. It reads the approved five-baseline manifest, verifies the actual APK bytes, records the original installed database identity before fixture operations, verifies source-bound operation evidence hashes, reuses the existing read-only collector, and executes the unchanged original 26-table/financial verifier on captured bytes. The independent expected fixture is seeded ONLY in a newly created temporary host database. The helper does not install, push, root, overwrite or modify the installed SQLite database, alter signed artifact permissions, or waive any historical assertion. It emits the original manifest and evidence filenames locally after successful validation. Raw receipt hashes do not independently establish that a claimed supported application operation really occurred.

## Owner integration boundary (AUDIT-05)

The shared script is NOT modified by AUDIT-04. After the owner installs the approved historical APK and the application creates its own database, run:
```sh
python3 qa/audit04-preservation/prepare_existing_upgrade.py record-initial --serial "$SERIAL" --baseline-tag "$PREVIOUS_RELEASE_TAG" --apk previous-release/NASQO-PRO-ERP.apk --output initial-identity.json --confirm-synthetic-emulator
```
Then execute the approved actual in-app synthetic history creation, using the historical app's supported operations/restore mechanism and independently review the operation receipts. No copying a SQLite file over the app database, clearing data, or bypassing device permissions. The receipt must bind the initial identity SHA256, exact baseline tag and each operation's persisted table/key/ID plus relative raw evidence file and SHA256; it must explicitly state synthetic=true, database_replaced=false, method=supported-app-operations. Actual 26-table fixture creation is not implemented or assumed by the adapter. The native portable export covers only 22 working tables; the four backup-review tables in the original 26-table oracle must not be silently dropped. The existing fixed historical oracle may reject app-generated IDs or records; an approved equivalent independent contract or real supported creation of the exact fixture is required.

After the actual supported operations:
```sh
python3 qa/audit04-preservation/prepare_existing_upgrade.py prepare --serial "$SERIAL" --baseline-tag "$PREVIOUS_RELEASE_TAG" --apk previous-release/NASQO-PRO-ERP.apk --initial initial-identity.json --receipt fixture-receipt.json --output prepared-upgrade-evidence --confirm-synthetic-emulator
```
Integrate this stage *instead of* the original seed/push/copy/chown/chmod/restorecon block, only after the fixture creator and original identity are verified. Wire the existing post-upgrade verifier, strict typed snapshot comparison and same-database operational purchase/restart checks; keep all original signed artifact/certificate/version/UID checks. Do not claim the current shared harness is fixed, or run any signed upgrade without explicit separate authorization. No registry update is authorized here.

The new unit suite exercises actual original host fixture/oracle and typed SQLite comparison with fake ADB, including changed financial values, mismatched baseline, changed DB inode, altered receipt evidence, unauthorized device and output overwrite. It does not establish installed Android or signed upgrade acceptance.
