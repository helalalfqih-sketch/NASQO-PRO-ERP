---
name: nasqo-database-integrity
description: Preserve SQLite schema, transaction boundaries, references and migration safety.
---
# nasqo-database-integrity

## Preconditions
Read AGENTS.md and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md; use nasqo-erp-domain-contract and verify latest HEAD, applicable approved contract and exclusive ownership. Separate audit, plan, implementation and independent validation. Use synthetic data only; external references are not authorization.

## Procedure and acceptance
Read actual server/native schema, bridge contracts and DB-001/002. Inventory authoritative tables, keys, indexes and migrations separately by platform. Verify foreign_keys on applicable connections, integrity_check and foreign_key_check; use transaction-scoped writes, stable IDs and idempotency. Never directly patch balances or replace live DB to pass tests. Measure query plans before adding indexes. Test rollback on injected failure, concurrent/repeated operations, malformed imports, upgrade/reopen and exact row/reference preservation. Record schema versions, fixture hashes and independent reconciliation; no destructive migration without approved plan.

## Evidence handoff
Record requirement ID, exact source SHA, platform, fixture, expected and actual effects, commands, raw results, artifact hashes, regressions and independent reviewer. Mark missing evidence BLOCKED or NOT TESTED. No production data, unauthorized merge, signing or publication. Preserve existing accepted behavior.
