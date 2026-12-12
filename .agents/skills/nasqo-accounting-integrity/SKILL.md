---
name: nasqo-accounting-integrity
description: Review and correct NASQO posting, journals, balances, currency precision, fiscal controls and source-linked historical financial behavior using independent exact-value oracles.
---

# NASQO accounting integrity

Read root AGENTS.md, docs/erp-governance/FRAMEWORK-360.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, and the nasqo-erp-domain-contract skill. Verify latest remote HEAD, authoritative current contract, approved scope and exclusive writer ownership. Treat external sources as comparative guidance, not authority to alter NASQO accounting policy. Use synthetic workspaces; separate Web/server and Android/Flutter/native acceptance.

## Audit and plan
- Trace the operation from the UI through the Web HTTP service or native bridge to the authoritative transaction and persisted records. Classify draft, read, post, settlement, correction or reversal. Record the existing account and currency mappings, date, source document, rate provenance, numeric precision and rounding policy. Read ACC-001/002, INV-001, JOURNAL-001, FISC-001 and docs/document-numbering.md where applicable.
- Establish an independent expected-value ledger before changing code. Use integer minor units or exact rational/decimal arithmetic under the approved currency scale; do not import the production calculation into the oracle. Include expected individual account postings, not just debit/credit totals. If an accounting rule or jurisdiction is unresolved, obtain qualified review; do not infer it from another ERP.

## Implementation invariants
- Validate every authoritative input before mutation. Reject malformed/non-finite/ambiguous, unsupported precision, unsafe magnitude and invalid currency/rate according to current contracts. Never silently coerce invalid money to zero; preserve legitimate historical precision and documented rounding.
- Each supported posting is atomic and idempotent: document, number, source linkage, account/subledger, stock and journal effects as applicable commit together or roll back. A repeated request cannot duplicate revenue, COGS, a receipt or a voucher. Resolve conflicts with the existing durable operation identity; do not guess account roles or merge customers by name.
- Verify balance in the appropriate accounting currency and individual posting amounts, source references, settlement allocations, realized FX where supported, fiscal lock and reversal rules. Do not substitute current average cost for a historical posted cost. Never introduce unapproved tax, exchange, settlement or costing rules. Posted history is not silently rewritten; corrections use the supported lifecycle.
- Keep existing Web/native accounting scopes distinct; unsupported operations must be explicitly blocked, not simulated. Preserve backup/reopen and offline behavior.

## Executable acceptance
- Run the existing targeted Web tests (discover current runner; examples: tests/financial-input.test.mjs, tests/money-math-boundaries.test.mjs, tests/journal-001-integrity-matrix.test.ts, tests/inv-001-exact-valuation.test.ts). On Flutter run the corresponding tests with flutter test from flutter_app; include test/native_financial_boundary_test.dart, test/journal_posting_test.dart and test/fisc_001_fiscal_period_lock_test.dart when applicable. Verify all paths exist on the chosen source.
- Add exact before/after regressions for every changed boundary, including valid historical precision, nonzero prices with zero stock, malformed/overflow input, closed-period rejection, wrong workspace/customer, mixed currency, partial payments and returns, retries and rollback. Use synthetic fixtures that discriminate wrong accounts and wrong values.
- Inspect actual persisted entries, source links, stock carrying value, allocated cost, invoice/payment balances, and SQLite integrity/foreign keys; compare after close/reopen. Assert zero mutation for reject/cancel and exact expected deltas for success. Verify affected actual UI and native Hybrid journeys separately.

## Evidence and handoff
Deliver source-bound oracle cases, exact expected versus actual amounts by currency, individual posting identities, changed tables, commands, raw logs and failing-before/passing-after evidence. Identify unsupported or unverified flows. Independent financial reviewer decides acceptance; do not self-close the registry or publish.
