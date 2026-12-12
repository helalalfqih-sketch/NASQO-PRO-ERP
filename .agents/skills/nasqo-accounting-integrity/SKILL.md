---
name: nasqo-accounting-integrity
description: Validate exact accounting, journals, settlements, currency and fiscal boundaries.
---
# nasqo-accounting-integrity

## Preconditions
Read AGENTS.md and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md; use nasqo-erp-domain-contract and verify latest HEAD, applicable approved contract and exclusive ownership. Separate audit, plan, implementation and independent validation. Use synthetic data only; external references are not authorization.

## Procedure and acceptance
Read accounting_engine.dart, journal_posting.dart, moneyMath.ts and applicable ACC/JOURNAL/FISC contracts. Trace UI to authoritative posting and persisted records. Establish independent decimal/minor-unit oracle by currency; verify balanced entries, AR/AP and cash reconciliation, source IDs, partial settlements, FX and reversal semantics. Never infer accounts from names, replace historical cost with current cost, or silently round invalid inputs. Test positive, malformed, overflow, duplicate, canceled, locked-period and interrupted transactions; compare before/after protected tables and restart. Require exact Web and native results, independent review and no unexplained discrepancy.

## Evidence handoff
Record requirement ID, exact source SHA, platform, fixture, expected and actual effects, commands, raw results, artifact hashes, regressions and independent reviewer. Mark missing evidence BLOCKED or NOT TESTED. No production data, unauthorized merge, signing or publication. Preserve existing accepted behavior.
