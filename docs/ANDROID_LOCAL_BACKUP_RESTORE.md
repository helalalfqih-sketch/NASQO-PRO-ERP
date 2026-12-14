# Android local backup and restore

> **CR-BKP-001 (2026-12-14):** Manual local Android backup creation is simplified to a single ordinary unencrypted export (`target: "local"`). The user-facing encrypted manual export option (`local-prompt` / `promptExportBackup`) has been removed and rejected fail-closed. Full legacy encrypted restoration (`NASQO-DRIVE-BACKUP-V1`, AES-256-GCM, recovery-key entry, wrong-key and tamper rejection), mandatory pre-replace safety copies, and cloud encryption remain fully preserved. See [CR-BKP-001.md](./change-requests/CR-BKP-001.md).


## Create a portable backup

1. In the Android backup menu, choose the ordinary local save action (**حفظ**). Manual local exports are unencrypted; anyone possessing the file can read its contents. Use trusted storage and restrict access.
2. Choose a destination in the Android document picker for the suggested `.back` file. Wait for the explicit save confirmation and read-back verification. Cancellation does not complete the save.
3. Keep an earlier verified copy until recovery has been tested. No recovery-key creation or entry is required for manual local export.
4. Encrypted safety copies before replacement and cloud encryption remain separate protected flows. Keep historical encrypted files and their original recovery keys securely and separately; manual local export does not create new encrypted files.

## Recover a backup

1. Choose local restore and select the file. For encrypted backup files only, supply the original recovery key in the native prompt; ordinary unencrypted JSON and SQLite restores do not require a recovery key. The protected format is recognized by its binary header, even under a different filename. Files ending in `.encrypted.back` must have the protected header. Plain legacy imports require a trusted source. Never rename an untrusted file to bypass rejection.
2. Check the preview, expected file and record counts. Cancellation leaves the workspace intact. Authentication failure can indicate a wrong key or damaged file. Try a separately verified key and a retained backup instead of editing the file. A successful authentication alone cannot establish that this is the most recent snapshot.
3. For an occupied local workspace, save and verify the safety copy, then explicitly confirm replacement. If current data changed since export, save a new safety copy and repeat. Existing sync enrollment and acknowledged remote history restrictions still apply.
4. Reopen the app and compare accounts, balances, closed period, stock and document totals against the source. If needed, repeat recovery with the verified safety copy. Retain that file and its key together with the recovery instructions, in separate secure locations.

## Format and compatibility

- Local encrypted files reuse the existing `NASQO-DRIVE-BACKUP-V1` envelope from `BackupEncryption`. AES-256-GCM authenticates the header as additional data and protects the exact original bytes. Layout is ASCII header, fresh 12-byte nonce, 16-byte tag and ciphertext. A 32-byte random key is represented as canonical padded base64url. The local document limit is 128 MiB including the 49-byte envelope. Drive retains its separate 32 MiB plaintext limit.
- Android handles file content locally. Manual export requests `backupWorkspace` with `target: "local"` and receives the save result. The removed `local-prompt` target is rejected. Native key prompts remain applicable to legacy encrypted restoration and protected safety-copy flows. The platform reopens the saved document and checks a SHA-256 digest of the actual output. That digest and the inner JSON checksum are integrity checks only. They provide no authenticity for unencrypted files.
- Android native JSON `nasqo-android-backup-v1` supports schema versions 7 through the installed database version. Legacy operational archive tables became mandatory in version 8 and stock openings in version 9. Native SQLite imports require compatible tables and columns. Existing structural, financial, foreign-key and journal checks still apply. The application revalidates the preview bytes and guards replacement with the digest of the live plaintext snapshot inside a SQLite transaction.
- Recognized Web JSON, unified SQLite and legacy exports retain their existing review and activation rules. Only a single bounded gzip layer is opened on the original import path. ZIP and unknown schemas are rejected. Imported SQL is parsed only for the supported legacy subset. The app never executes imported SQL. When exporting from archive review, the original reviewed bytes are protected instead of a working database snapshot.
- Encryption protects the portable file. It does not encrypt the working SQLite database, hide filenames, revoke existing copies or recover missing keys. The app may stage authenticated bytes in private temporary files for SQLite inspection and restore. To roll back to a prior client, first keep a compatible, verified export and test it on an isolated workspace. Older clients may also reject newer database schemas.

## Synthetic verification

From `flutter_app/`, run `flutter test test/portable_backup_test.dart test/backup_encryption_test.dart test/local_backup_restore_test.dart test/fisc_001_json_restore_lock_test.dart`. These service and FFI tests do not replace Android picker tests. On disposable Android API30 and API36 devices, verify ordinary local export and cancellation, absence of the manual encrypted-export option, rejection of `local-prompt`, durable read-back, ordinary and historical encrypted restoration using immutable synthetic fixtures, wrong-key and tamper rejection, verified mandatory safety copies, replacement, restart, and exact protected-table and financial equality. Retain historical test results under their original contract.
