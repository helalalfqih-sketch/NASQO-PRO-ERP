# CR-BKP-001 — Manual Local Android Backup Simplification

- **Change Request ID:** `CR-BKP-001`
- **Directive:** `IAIL::V11.0 — NASQO LOCAL BACKUP SIMPLIFICATION`
- **Date:** 2026-12-14 (Asia/Aden)
- **Status:** `PROPOSED_FOR_INDEPENDENT_ACCEPTANCE` (user-approved requirement change; preserves historical `BKP-001` evidence and awaits explicit revised independent acceptance decision)
- **Base Integration Candidate:** `eb4e42fbbd73d61c01711719f906b02111706646` (PR #68)

## 1. Approved Requirement Change

Remove the user-facing option to create new **encrypted manual local Android backups** while retaining:

1. **Single ordinary manual local Android backup action** (`target: "local"`):
   - Native Android document-provider (`ACTION_CREATE_DOCUMENT`) selection.
   - Durable save acknowledgment (`requireNativeBackupSaved`) and read-back SHA-256 verification.
   - Explicit Arabic notice identifying the exported file as unencrypted (`النسخة غير مشفرة`).
   - Safe cancellation, error handling, duplicate-export prevention, and zero false success notifications.
   - Zero unintended reachable manual encrypted-export path (`local-prompt` and `promptExportBackup` removed and rejected fail-closed with `VALIDATION_ERROR`).
2. **Full historical restoration compatibility (unchanged):**
   - Recognition of encrypted `NASQO-DRIVE-BACKUP-V1` files by binary header and `.encrypted.back` suffix.
   - Native recovery-key entry during restoration, AES-256-GCM authentication, wrong-key rejection, and tampered-file rejection.
   - Ordinary JSON (`nasqo-android-backup-v1`), unified SQLite, and legacy SQLite/SQL/XLS compatibility.
   - Mandatory safety copy (`_protectExistingData`) before occupied workspace replacement.
   - Transactional restoration, rollback, financial precision, and historical balances.
   - Never automatically decrypts, rewrites, deletes, or migrates existing user backups.
3. **Preserved non-manual protections (unchanged):**
   - Cloud backup encryption (`BackupEncryption`, `CloudBackupProtection`, `NativeCloudSession`).
   - Web backup download semantics (`requested`, not `saved`).

## 2. Historical `BKP-001` Preservation Rule

Historical `BKP-001` evidence and prior failed/partial QA logs on PR #69 are **preserved verbatim** and are NOT deleted or silently rewritten. The official permanent defect registry (`docs/audits/DEFECT-REGISTRY.md`) is NOT modified by this commit without explicit revised acceptance and registry authorization.
