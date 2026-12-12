---
name: nasqo-legacy-compatibility
description: Validate historical import, backup, restore and signed in-place upgrades.
---
# nasqo-legacy-compatibility

## Preconditions
Read AGENTS.md and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md; use nasqo-erp-domain-contract and verify latest HEAD, applicable approved contract and exclusive ownership. Separate audit, plan, implementation and independent validation. Use synthetic data only; external references are not authorization.

## Procedure and acceptance
Read BKP/UPG/DATA contracts, #51 and existing release evidence. Identify format/version and original file hash; preserve original bytes, historical prices/costs and references. Ordinary backup needs no key; protected backup requires authorized correct key. Never invent missing values, replay posted history, uninstall or replace installed DB for upgrade. Test synthetic historical fixtures, wrong key/corruption, cancel, atomic restore, safety backup, restart and post-restore operations. For signed matrix 1138/1141/1170/1187/1199 require separately authorized common APK, verified signer/package/version/hash and UID/data preservation. Debug and historical passes are not current signed acceptance.

## Evidence handoff
Record requirement ID, exact source SHA, platform, fixture, expected and actual effects, commands, raw results, artifact hashes, regressions and independent reviewer. Mark missing evidence BLOCKED or NOT TESTED. No production data, unauthorized merge, signing or publication. Preserve existing accepted behavior.
