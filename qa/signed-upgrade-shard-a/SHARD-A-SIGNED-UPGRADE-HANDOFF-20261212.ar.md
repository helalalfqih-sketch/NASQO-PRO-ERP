# NASQO-PRO-ERP — Shard A signed upgrade readiness (1138, 1141)

**Date:** 12 December 2026 — Asia/Aden  
**Executor/reviewer:** ChatGPT GPT-6 · SIGNED_UPGRADE_SHARD_A_EXECUTOR  
**Conversation title:** UNVERIFIED  
**Project:** NASQO-PRO-ERP  
**Branch:** `evidence/gpt-signed-upgrade-1138-1141-20261212-2230`  
**Inspected unapproved integration source:** `7bbc553463d089e9a20841448ead077b9b8c2f5a` (PR #20, Draft)  
**Additional unapproved candidate:** PR #30 `a2c9a7d43b9ad9ad25207ec991d8ebc324734f97` (Draft)  
**Official result:** **BLOCKED — 0/2 signed upgrades executed or independently accepted.**

## Verified historical inputs

| Baseline | Published tag | Asset ID | APK size (bytes) | Published and audited APK SHA-256 |
| --- | --- | ---: | ---: | --- |
| 1138 | `android-v1138` | 793520080 | 59,580,601 | `24b199bff5bb065f5f4296d06dd4958a69b51e81ed1994fa07948617ad667350` |
| 1141 | `android-v1141` | 795987491 | 59,664,817 | `79450f26a2e08424fbf109f6a4087756c1f4ec7419eafa701b4fcb8ebe33a361` |

GitHub Releases metadata was retrieved directly. The immutable [historical APK audit run 49000133317](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000133317) succeeded, with SHA-256, `apksigner`, `aapt`, package identity and public signer verified on the actual previous APK bytes. Original artifact: [16627651583](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49000133317/artifacts/16627651583). This was **historical baseline validation**, not a signed current-candidate upgrade.

Expected package: `com.indexesstore.nasqo_pro_erp`. Historical signer certificate SHA-256: `649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197`. Never derive a new signing key.

## Execution blockers, verified from current repository

1. **Immutable source approval missing.** The user supplied `[approved immutable source SHA]`, not a concrete SHA. PR #20 and PR #30 are Draft and cannot be silently elevated to approved final candidate.
2. **Common signed APK absent.** User supplied `[verified common signed artifact hash]`, not a hash. GitHub's named `nasqo-signed-preview` artifacts are from earlier sources only; newest listed run `48642289825` was built from `b915daee8c60847024c6c44fae27d9bffce4d733`, not current PR #20/PR #30.
3. **Explicit current execution approval missing.** No owner-approved linkage of the specific final source, single signed APK hash, and Shard A baselines was demonstrated. Prior ownership transfer is **not** permission to sign, install or publish.
4. **Actual candidate APK properties unverified.** Current APK bytes, `versionCode`, hash, certificate and provenance are absent, hence in-place upgrade assertions cannot be run.
5. **Existing historical CI data-fixture method requires owner reconciliation.** The reviewed `scripts/verify-android-release-upgrade.sh` seeds an isolated synthetic DB then executes `adb shell cp /data/local/tmp/nasqo-pre-upgrade.db "$DB_PATH"` before the update. The present Shard A mission forbids replacement of the existing database; **do not execute this harness unmodified**. The designated owner must approve a supported in-app synthetic workspace setup that preserves the baseline-installed database and its identity throughout the upgrade.

## Actual checks executed

- Read `AGENTS.md`, the release upgrade shell contract, preservation script, matrix resolver and source-bound signed-upgrade workflow.
- Verified the two current GitHub Release metadata entries and the successful historical five-APK identity run and certificate assertion.
- Created an isolated evidence branch from the exact inspected source, adding only metadata, Python fail-closed tests and non-signing CI. Neither production source nor the protected signed workflow was changed.
- [Read-only CI run 49014579894](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49014579894): **10/10 negative/prerequisite unit tests PASS**, full job SUCCESS. `verify_preflight.py` returned **BLOCKED**, rejecting missing approval, unsigned source bindings, database replacement and unsafe actions.
- Raw log and JSON evidence artifact [16633856592](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49014579894/artifacts/16633856592); GitHub artifact ZIP SHA-256 `74eb995bfb6d2a88c18eb6974b97a2cbe5493cfb6febbcd3425498fc874d9270`.

The tests establish **correct refusal to perform an unsafe/unapproved upgrade**. They do not prove Android runtime acceptance, signed candidate validity, or 2/2 upgrade success.

## Per-baseline result

| Requirement | 1138 | 1141 |
| --- | --- | --- |
| Published baseline identity and historical signer proof | VERIFIED (prior run) | VERIFIED (prior run) |
| Owner-approved common signed candidate | MISSING | MISSING |
| In-place installation `adb install -r` | NOT EXECUTED | NOT EXECUTED |
| UID/package/signature continuity | NOT TESTED on current candidate | NOT TESTED on current candidate |
| Same database and 26-table/financial-state preservation | NOT TESTED | NOT TESTED |
| First startup and balanced financial transaction | NOT TESTED | NOT TESTED |
| Backup/restore, offline restart and persistence | NOT TESTED | NOT TESTED |
| Signed matrix acceptance | **0/1** | **0/1** |

## Owner handoff — non-destructive execution prerequisites

**Designated owner:** release/integration owner must provide a single approved immutable source SHA and one explicitly authorized signed APK artifact and SHA-256, with complete build provenance and matching public signer. The authorized signed-upgrade owner must separately confirm the 1138/1141 test permission, publication disabled, and supported in-app synthetic fixture initialization without replacing the database.

Only after verifying the *actual common signed APK bytes* (hash, signer, package, version progression) and provisioning two isolated authorized Android emulators may the designated executor perform baseline installation, capture before-state and UID, `adb install -r` with no uninstall/clear-data, verify same database/workspace and 26-table financial history, execute one balanced transaction on the migrated DB, verify backup, restart and persistence, and archive per-baseline raw evidence. A second reviewer must accept both results before increasing 0/2.

**Security controls:** no signing key access, no production workspace, no database replacement, no data clearing, no uninstall, no release publication, and no auto-merge. Old `b915dae` signed 5/5 evidence cannot be transferred to a new source.

**Decision:** Shard A readiness completed within available authorization; **2/2 signed execution remains BLOCKED; production NO-GO**.
