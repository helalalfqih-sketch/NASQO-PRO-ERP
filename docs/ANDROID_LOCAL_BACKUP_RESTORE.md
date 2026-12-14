# Android local backup and restore

> **CR-BKP-001 (2026-12-14):** Manual local Android backup creation is simplified to a single ordinary unencrypted export (`target: "local"`). The user-facing encrypted manual export option (`local-prompt` / `promptExportBackup`) has been removed and rejected fail-closed. Full legacy encrypted restoration (`NASQO-DRIVE-BACKUP-V1`, AES-256-GCM, recovery-key entry, wrong-key and tamper rejection), mandatory pre-replace safety copies, and cloud encryption remain fully preserved. See [CR-BKP-001.md](./change-requests/CR-BKP-001.md).


## Create a portable backup

1. In the Android backup menu, choose a local export. For business data choose **حفظ نسخة مشفّرة**. The same protection is available for the safety copy required before replacing an occupied workspace.
2. Enter an existing NASQO recovery key or choose **إنشاء مفتاح**. Store the entire 44-character key, including its final padding, in a secure location separate from the backup. Confirm that it is saved. The key cannot be reset or recovered from the file. A newly generated key only unlocks files encrypted with that key.
3. Use the Android document picker to save the suggested `.encrypted.back` file. Wait for read-back verification. Keep an earlier verified copy until you have tested recovery. Cancelling key entry, generation or saving stops the operation.
4. For compatibility, **حفظ دون تشفير** and the legacy **حفظ نسخة الأمان** option produce a readable, unencrypted file. Anyone with that file can read or replace it. Use only trusted storage. Earlier clients may require this format. Keep the original when migrating a legacy file and create a new encrypted export from the verified restored data.

## Recover a backup

1. Choose local restore, select the file and supply the original key in the native prompt. The protected format is recognized by its binary header, even under a different filename. Files ending in `.encrypted.back` must have the protected header. Plain legacy imports require a trusted source. Never rename an untrusted file to bypass rejection.
2. Check the preview, expected file and record counts. Cancellation leaves the workspace intact. Authentication failure can indicate a wrong key or damaged file. Try a separately verified key and a retained backup instead of editing the file. A successful authentication alone cannot establish that this is the most recent snapshot.
3. For an occupied local workspace, save and verify the safety copy, then explicitly confirm replacement. If current data changed since export, save a new safety copy and repeat. Existing sync enrollment and acknowledged remote history restrictions still apply.
4. Reopen the app and compare accounts, balances, closed period, stock and document totals against the source. If needed, repeat recovery with the verified safety copy. Retain that file and its key together with the recovery instructions, in separate secure locations.

## Format and compatibility

- Local encrypted files reuse the existing `NASQO-DRIVE-BACKUP-V1` envelope from `BackupEncryption`. AES-256-GCM authenticates the header as additional data and protects the exact original bytes. Layout is ASCII header, fresh 12-byte nonce, 16-byte tag and ciphertext. A 32-byte random key is represented as canonical padded base64url. The local document limit is 128 MiB including the 49-byte envelope. Drive retains its separate 32 MiB plaintext limit.
- Android handles the key prompt and file content locally. React requests `backupWorkspace` with `local-prompt` and receives only the save result. An older host rejects the new target. The existing `local` target retains legacy export behavior. The platform reopens the saved document and checks a SHA-256 digest of the actual output. That digest and the inner JSON checksum are integrity checks only. They provide no authenticity for unencrypted files.
- Android native JSON `nasqo-android-backup-v1` supports schema versions 7 through the installed database version. Legacy operational archive tables became mandatory in version 8 and stock openings in version 9. Native SQLite imports require compatible tables and columns. Existing structural, financial, foreign-key and journal checks still apply. The application revalidates the preview bytes and guards replacement with the digest of the live plaintext snapshot inside a SQLite transaction.
- Recognized Web JSON, unified SQLite and legacy exports retain their existing review and activation rules. Only a single bounded gzip layer is opened on the original import path. ZIP and unknown schemas are rejected. Imported SQL is parsed only for the supported legacy subset. The app never executes imported SQL. When exporting from archive review, the original reviewed bytes are protected instead of a working database snapshot.
- Encryption protects the portable file. It does not encrypt the working SQLite database, hide filenames, revoke existing copies or recover missing keys. The app may stage authenticated bytes in private temporary files for SQLite inspection and restore. To roll back to a prior client, first keep a compatible, verified export and test it on an isolated workspace. Older clients may also reject newer database schemas.

## Synthetic verification

From `flutter_app/`, run `flutter test test/portable_backup_test.dart test/backup_encryption_test.dart test/local_backup_restore_test.dart test/fisc_001_json_restore_lock_test.dart`. These service and FFI tests do not replace Android picker tests. On a disposable device, repeat both local export modes, wrong-key rejection, cancellation, verified safety copy, replacement and process restart.
