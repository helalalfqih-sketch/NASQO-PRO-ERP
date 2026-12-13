---
name: nasqo-database-integrity
description: Protect SQLite schema, transactions, foreign keys, workspace isolation, migrations, idempotency and indexed data access in NASQO Web and native services.
---

# NASQO database integrity

Read root AGENTS.md, docs/erp-governance/FRAMEWORK-360.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, and the nasqo-erp-domain-contract skill. Verify latest remote HEAD, authoritative current contract, approved scope and exclusive writer ownership. Treat external sources as comparative guidance, not authority to alter NASQO accounting policy. Use synthetic workspaces; separate Web/server and Android/Flutter/native acceptance.

## Audit and plan
- Read HYBRID_BRIDGE_CONTRACT.md, HYBRID_BRIDGE_COMPATIBILITY.md, relevant registry contracts DB-001/002, ACC-001/002, SYNC-001 and existing migration/restore tests. Map authoritative database path, schema version, tables, stable keys, workspace scope, operation log, transaction boundary and connection settings separately for server SQLite and Flutter local SQLite. Identify actual affected queries and migrations.
- Use an isolated temporary database and exact synthetic fixtures. Capture schema, row counts, selected canonical row hashes, integrity/foreign key state and query plan before changes. Establish existing historical support and classify any orphan/conflict as evidence requiring reviewed handling. Do not assume one schema is identical to the other.

## Implementation invariants
- Enforce identity, authorization, workspace scope, validated parameters and reference constraints at authoritative boundaries. Verify foreign-key enforcement on applicable connections; do not disable it to obtain green migration tests. Use existing transaction and idempotency infrastructure for multi-table writes. Roll back on partial failure and preserve durable operation state.
- Migrations are versioned, non-destructive, deterministic and restart-safe. Preserve unknown supported fields, stable identities, exact historical values and source archives; do not delete orphaned rows, merge by name, silently reset schema, truncate precision or overwrite an existing database during upgrade. If a migration cannot safely resolve a legacy ambiguity, report it and keep original data.
- Keep separate master prices, posted financial amounts, stock quantities and carrying values in compatible representations. Do not add duplicate sources of truth or write directly around accounting services. Preserve bridge allowlists, request identity and compatibility; do not broaden permissions.
- Use measured indexed/paginated queries, bounded transactions and consistent snapshot semantics. Inspect EXPLAIN QUERY PLAN for hot paths and measured write/lock cost before introducing indexes or optimizing. Avoid unbounded data materialization and speculative dependency/schema replacement.

## Executable acceptance
- Run relevant Web SQLite/API/migration tests (tests/catalog-without-warehouse.test.ts, tests/import-restore-safety.test.ts, tests/fiscal-restore-boundaries.test.mjs when applicable) and Flutter test/local_schema_v11_test.dart, test/native_financial_boundary_test.dart and test/local_hybrid_commands_test.dart. Verify current files and actual runners first.
- Exercise valid migration, repeated migration, injected failure/rollback, incompatible references, duplicate idempotency keys, cross-workspace rejection, concurrent reads/writes, close/reopen and backup restore. Assert exact stable identities and financial values; query PRAGMA integrity_check and foreign_key_check on isolated test DB after success and failure. Compare canonical rows, not only counts.
- Document expected schema deltas, compatibility of old valid records and query plans before/after. Preserve source provenance and existing runtime-lock tests; independent review must validate migrations and invariants.

## Evidence and handoff
Deliver schema/transaction crosswalk, non-destructive migration evidence, exact row/state diffs, query plans, test commands and raw outputs. Missing historical fixtures or unsupported compatibility remain explicit blockers; no production database access.
