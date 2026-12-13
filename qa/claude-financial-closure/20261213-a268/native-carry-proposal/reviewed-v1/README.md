# Native carrying-value projection — isolated proposal

Base: 5169a46398d977a18ed88e0c238357482873f7ca, tree 8218bf80e452f55abebbaadd48ef59a6563d6d0e. Worktree: /workspace/scratch/a268f0e4556b/nasqo-native-carry-proposal. No commits or remote writes. No edits to shared owner branches or the main working checkout.

## Scope and provenance

InventoryItemRecord receives an optional int carryingValueMinor. LocalDatabase.loadSnapshot populates it only when the item is absent from legacy_unverified_stock, by calling the existing StockInvoiceCommands.valuation(row). The Hybrid serializer conditionally exposes that integer. copyWith invalidates the projection when quantity or average cost is supplied.

This is a **derived CURRENT native operational carrying value under the existing posting policy**. Native inventory_items has no persisted valuation_minor column. The proposal does not claim a persisted authority or historical proof. No new rounding or average-cost policy was introduced: StockInvoiceCommands.valuation normalizes quantity and delegates to existing NativeReportDecimal multiplication and half-up minor conversion through StockQuantity.valueMinor.

Quantity-unverified or cost-unverified/pending rows omit the new whole-stock field. Existing approvedStockValue behavior is preserved. Pure Hybrid _item historically omits that old field; the actual pending-import read path supplies it in LegacyOperationalRestore.merge. This proposal leaves that path unchanged and adds a control for its known purchase portion.

## Backups and writes

_inventoryToMap is unchanged. The new property is not a DB column or a writable inventory payload. LocalBackupRestore exports/validates raw SQLite table records, and its format, table list, schema version, and restore code are unchanged. No backfill, migration, inventory rewrite, new posting, or preference write is part of this proposal. The read-only test asserts that the property is absent from the native export and schema, and compares all typed table contents including sequence/state rows before/after repeated snapshot reads and reopening.

## Appended validation controls

The original native_financial_boundary_test.dart bodies remain unchanged. Nine tests are appended: real 10×100 then 3×150 receipts yield 13 units / 145000 minor through repeated snapshot, JSON wire, backup-byte and reopen checks; real 2×1.00 plus 1×1.01 receipts yield 3 units / 301 minor; legitimate zero and stale-model invalidation; unverified whole-stock omission; real pending-cost purchase of 2×5 retains only 1000 known minor / approvedStockValue 10 while omitting whole-stock value; and four invalid current-state controls for quantity bound, value bound, negative cost, and nonzero cost on zero stock. The test fixtures and expected values are synthetic and independent; no default price or production record is modified.

## Validation status and exact command

**NOT_TESTED:** Flutter and Dart are absent locally. `git diff --check` passes, but that is not compilation, native execution, or acceptance. Run from the worktree's flutter_app directory:

```sh
flutter test test/native_financial_boundary_test.dart --reporter expanded
```

Then run the complete native suite with `flutter test --reporter expanded` on the staged exact source, and build/test the same APK on the actual required Android runtimes. Preserve the original tests, strict protected-table comparison, and full CI gate.

## Owner handoff

Review the native persistence/snapshot change and the current-value provenance with its designated owners; review the optional wire field with the Hybrid/Web consumer owner. Only an approved staged integration plus actual execution can change test status. This isolated patch is not an integration approval, a shared-owner modification, or an installed financial closure. The existing 208-pass host run predates this proposal and cannot validate these edits.
