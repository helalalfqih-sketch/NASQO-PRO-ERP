---
name: nasqo-inventory-engine
description: Design and verify catalog identity, warehouse balances, units, valuation, stock movements and returns without confusing default prices with actual inventory cost.
---

# NASQO inventory engine

Read root AGENTS.md, docs/erp-governance/FRAMEWORK-360.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, and the nasqo-erp-domain-contract skill. Verify latest remote HEAD, authoritative current contract, approved scope and exclusive writer ownership. Treat external sources as comparative guidance, not authority to alter NASQO accounting policy. Use synthetic workspaces; separate Web/server and Android/Flutter/native acceptance.

## Audit and plan
- Read #50, the existing valuation contract, docs/erp-completeness-rule.md and relevant source, including local_stock_catalog.dart, inventory_locations.dart, stock_invoice_commands.dart and src/utils/invoiceCatalog.ts. Map item family IDs, warehouse balance IDs, unit factors, actual quantities, carrying value, cost provenance and historical links. A catalog reference is not stock evidence.
- Enumerate every Add item entry point, including Home, inventory, invoice picker and legacy modal. At the inspected baseline InventoryItemModal sends quantity/avgCost directly and defaults quantity to 1; verify current behavior before correction. Separate ordinary item definition from explicit opening stock, purchase, count, adjustment and transfer workflows. Do not remove a valid independent stock operation.

## Implementation invariants
- Preserve one logical item identity and its master defaults. Ordinary catalog creation/editing must accept valid default purchase/sale prices with zero actual opening stock/value and no stock movement or financial posting. Do not require warehouse assignment for catalog definition where the approved contract permits an unassigned item. Route equivalent creation shortcuts through the same contract.
- A warehouse balance is identified by explicit stable linkage, not name/SKU alone. Convert only using the selected unit's approved factor; reject unsupported fractions, invalid factors, ambiguous units or conflicting currency identity.
- Retain the approved valuation method and precise carrying-value allocation. Purchases, authorized opening stock and adjustments affect actual quantity/cost through the existing transaction path. Returns use source-linked actual costs, not a price-list default or current cost guess. Preserve original movement order, posted costs, valuation provenance and documented unverified opening-stock states.
- Maintain quantity/value conservation for transfers and reversals under their actual supported contract. Prevent double-counting, negative/overflow values beyond policy, unintended cross-warehouse stock selection and direct undocumented balance writes. Never hide a valuation discrepancy with rounding or implicit approval.

## Executable acceptance
- Web: run relevant tests/catalog-without-warehouse.test.ts, tests/catalogCosts.test.ts, tests/invoiceCatalog.test.ts and tests/inv-001-exact-valuation.test.ts, using verified runner. Native: run test/stock_catalog_validation_test.dart, test/local_catalog_parity_test.dart, test/unassigned_catalog_test.dart and test/inv_001_and_journal_001_acceptance_test.dart. Extend rather than duplicate existing coverage.
- Prove all ordinary creation callers persist the same catalog contract and do not post stock/ledger. Use a multi-warehouse, multi-unit fixture and #50 pricing case. Execute purchases, sales, linked returns, stock counts, transfers and zero-stock clearing as applicable. Assert exact quantities and carrying value, cost of sales, warehouse isolation, persisted identities and retry safety.
- Include uneven weighted-average allocation, historical high-precision cost, repeated returns/counts, incompatible unit selection, invalid source link and restart. Compare Web and native only against the documented applicable semantics.

## Evidence and handoff
Submit entry-point crosswalk, inventory ledger/value reconciliation, source-linked cost proof and regression artifacts. Record evidence for all current affected paths. Unverified historical cost is a blocker or explicitly supported pending state, never an invented value.
