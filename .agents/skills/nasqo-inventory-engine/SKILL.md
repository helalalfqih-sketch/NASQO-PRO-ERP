---
name: nasqo-inventory-engine
description: Audit stock identity, warehouse quantities, valuation, units and movement lifecycle.
---
# nasqo-inventory-engine

## Preconditions
Read AGENTS.md and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md; use nasqo-erp-domain-contract and verify latest HEAD, applicable approved contract and exclusive ownership. Separate audit, plan, implementation and independent validation. Use synthetic data only; external references are not authorization.

## Procedure and acceptance
Read local_stock_catalog.dart, stock_invoice_commands.dart, stock_quantity.dart, catalogCosts.ts and INV-001. Map catalog family IDs to warehouse balances without name-based joins. Separate editable purchase/sale defaults from actual stock cost; new card has zero actual quantity/value. Only authorized movements change stock. Preserve weighted-average method and unknown historical opening cost; do not approve unknown cost implicitly. Test purchase, sale, returns linked to original costs, transfers, count adjustments, unit conversions, cumulative returns and retries. Independently reconcile quantity, value, COGS and journals after each event and restart; reject invalid mutations atomically.

## Evidence handoff
Record requirement ID, exact source SHA, platform, fixture, expected and actual effects, commands, raw results, artifact hashes, regressions and independent reviewer. Mark missing evidence BLOCKED or NOT TESTED. No production data, unauthorized merge, signing or publication. Preserve existing accepted behavior.
