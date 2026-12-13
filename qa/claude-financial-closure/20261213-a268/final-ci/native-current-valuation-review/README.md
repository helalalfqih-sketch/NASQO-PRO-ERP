# Native current-valuation projection review — proposal only

Source: local c110e16ec20fb8d8a180c9117fc1ebddd3276796 / remote 5169a46398d977a18ed88e0c238357482873f7ca. Native source files match the frozen local candidate; their individual hashes are in source-and-arithmetic.json. No product files were changed.

## Existing semantics and the narrow option

StockInvoiceCommands.valuation(row) normalizes the row quantity using StockQuantity.balanceTicks/units, requires numeric avgCost, rejects nonzero average cost on zero quantity, and calls StockQuantity.valueMinor. The shared helper multiplies NativeReportDecimal values, rounds to minor units using its existing half-up rule, then checks the signed ±1,000,000,000,000-minor boundary. This is already the current stock posting policy. Reusing it for a read-only snapshot requires no new rounding or average policy.

The browser failure fixture has quantity 13 and average cost 111.53846153846153. Their exact decimal product is 1449.99999999999989; the existing native helper semantics give 145000 minor. This arithmetic is an independent source-derived example, not a newly executed Dart test.

Native inventory_items does not persist a valuation_minor column. A projection using this helper is a **derived current operational valuation**, not a claim that a canonical current minor amount was persisted. Never describe it as historical proof or a valuation-column read. stock_posting_lines stores integer before_value/after_value, but selecting the last row blindly is unsafe after a separate cost approval; that is not the proposed approach.

## Minimal owner-bound proposal

1. models/erp_models.dart: add an optional int current-value projection to InventoryItemRecord. If copyWith changes quantity or average cost, invalidate the projection so a stale amount cannot survive a model edit.
2. services/local_database.dart: populate the optional projection only for verified inventory rows, reusing the exact StockInvoiceCommands.valuation semantics. Read legacy_unverified_stock in the same snapshot transaction; do not derive a whole-stock value for those rows. Reusing StockQuantity.valueMinor directly must preserve the normalization and zero-cost guard from the existing wrapper.
3. hybrid/local_snapshot_adapter.dart: serialize the optional integer only when present. Coordinate the exact field name/meaning with the Web consumer owner. Do not add it to _inventoryToMap or writable catalog fields.

No DB schema change, migration, backfill, balance rewrite, new ledger entry, or new allocation policy is needed for this limited projection. Existing quantity approval and pending-cost behavior remains intact. approvedStockValue is currently a double derived from the known purchase portion for pending legacy stock; it must not be relabeled as a total approved opening value, and the proposed whole-stock field must be absent there.

## Required validation before owner acceptance

Extend the existing snapshot adapter/stock invoice host suites with: repeating weighted average (13 units / 145000 minor), legitimate zero, signed supported balance, quantity normalization, maximum boundary and overflow rejection, pending/unverified absence, unchanged pending known-purchase value, no stale copyWith amount, and wire JSON integer preservation. Compare every typed canonical SQLite table plus sequence/state rows before and after repeated loadSnapshot/readInTransaction calls, reopen, and verify no durable writes or document reservations. Keep current helpers and original tests intact.

A true installed Android run must exercise the resulting Hybrid projection and rendered report on the exact new source/APK. The current 208 passing host tests and Debug build prove neither this unimplemented proposal nor installed financial acceptance.

## Decision

Implementation is **BLOCKED pending owner contract/approval**. This subtask proposes a safe way to reuse the current native valuation semantics; it does not integrate a field, change policy, or approve native closure. Existing installed financial acceptance remains 0/2 on the historical financial evidence, and cannot transfer to this candidate.
