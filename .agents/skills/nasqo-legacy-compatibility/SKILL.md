---
name: nasqo-legacy-compatibility
description: Validate legacy imports, ordinary and encrypted backups, non-destructive schema upgrades and signed in-place Android migration while preserving historical data.
---

# NASQO legacy compatibility

Read root AGENTS.md, docs/erp-governance/FRAMEWORK-360.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, and the nasqo-erp-domain-contract skill. Verify latest remote HEAD, authoritative current contract, approved scope and exclusive writer ownership. Treat external sources as comparative guidance, not authority to alter NASQO accounting policy. Use synthetic workspaces; separate Web/server and Android/Flutter/native acceptance.

## Audit and plan
- Read #51's owner-confirmed ordinary-backup default, BKP-001, UPG-001–003, DATA-001/DATA-02/DATA-03, GATE-01–06, current restore and signed-upgrade contracts and HYBRID_BRIDGE_COMPATIBILITY.md. Identify file format and version from real metadata, exact supported fields, source hashes, encryption requirement, schema/version and original record identity. Do not use or upload a private backup.
- Establish canonical synthetic baseline including old precision, currency, source-linked invoice/return cost, document IDs, account/warehouse mappings, opening balances and fiscal locks. Read the existing upgrade harness before execution; verify whether it replaces SQLite. A database copy over an installed baseline is not a valid no-replacement acceptance method.

## Implementation invariants
- Ordinary backup is default without mandatory encryption or key prompts. Preserve optional protected backup and decrypt only with correct authorized key where required; never substitute a key, silently downgrade encryption, log secrets or upload ordinary backups by default. Validate size/format/integrity and restore effect before mutation.
- Preserve original source bytes, compatibility and data ownership. Empty-workspace restore needs no redundant replacement prompt. Existing-workspace replacement requires explicit confirmation and verified safety backup. Restore atomically or retain the previous state; genuine validation failure must not appear as success.
- Initialize supported operational defaults after restore without re-posting old documents, double-counting opening quantities, altering historical value, guessing source IDs or inventing cost/rate. Keep valid existing mappings and historical precision.
- For signed upgrade, require separately approved immutable source, one common approved signed APK, verified version progression, original package/signer identity and authorized isolated test devices. Use supported in-app/native fixture setup without replacing installed SQLite. No uninstall, clear data, downgrade, signing or publication under this skill's documentation alone.

## Executable acceptance
- Test ordinary backup/restore with zero key prompts; encrypted correct/wrong/missing key, legacy formats, corrupt/truncated input, cancellation, empty/occupied workspace, safety-backup failure, rollback, restart, exact values and source identity. Reuse tests/import-restore-safety.test.ts and native test/local_backup_restore_test.dart, test/backup_encryption_test.dart, test/portable_backup_test.dart, test/legacy_operational_restore_test.dart, test/restore/historical_register_restore_test.dart where applicable.
- On the authorized final candidate execute actual signed in-place upgrade from 1138, 1141, 1170, 1187, 1199. Verify baseline APK identity and common candidate SHA256; preserve UID, signer, package, workspace and existing database identity. Validate SQLite integrity/foreign keys, exact historical rows, first startup, actual new financial operation, offline/restart and backup compatibility.
- Keep historical signed matrix, Debug migration, prerequisite/negative control tests and current signed execution separate. No claimed current upgrade PASS from successful preflight or artifact availability.

## Evidence and handoff
Deliver compatibility matrix by format/schema/baseline and candidate, source/artifact hashes, canonical before/after records, actual upgrade logs, tests, and independent decision. Missing authorized device, candidate, signing or non-replacing harness is BLOCKED; do not bypass it.
