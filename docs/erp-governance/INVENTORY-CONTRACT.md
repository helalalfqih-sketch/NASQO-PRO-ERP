# NASQO item and stock semantics — scoped contract v1.0
Status: OWNER-APPROVED DIRECTION RECORDED; Web/Android runtime proof pending.
Authority: #50 and #56, AGENTS.md, existing INV-001 safeguards. ERPNext/Odoo/Business Central are comparative references only.

## Data boundaries
- Master card: item ID, barcode, unit conversions, price-currency and independent default purchase/sale price. Must exist before warehouse assignment, with actual quantity=0, avg cost=0, carrying value=0.
- Actual purchases: document and authorized stock transaction set quantity, cost and journal; default purchase price is only a future suggestion.
- Sales: actual editable invoice selling price produces revenue; existing approved stock cost evidence determines COGS and closing value.
- Opening stock and stock count: separate documented operations; no hidden movement from item creation, metadata edit or draft.
- Returns: preserve original item, warehouse, currency, quantity and historical posted cost; no repeated consumption or invented rate.
- Legacy unverified costs: keep old unknown opening value separate from confirmed new purchases; never average unknown cost as zero or silently approve historical stock.
- Reports: reconcile carried minor-unit values to on-screen and exported totals with explicit warehouse/currency; never add unlike currencies.

## Authoritative acceptance example
Create item without a warehouse; editable defaults buy=2500, sell=3500; zero stock/journal after card save/reopen.
Purchase 100 at edited 2400 => quantity 100, carrying value 240000.
Sale 22 at edited 3200 => quantity 78, carrying value 187200, revenue 70400, COGS 52800, gross profit 17600 in the single-cost synthetic scenario.
Reopen/backup/restore: master defaults unchanged; exact quantity/cost/document/journal records preserved.
Validate unsupported units, old source identity, currency mismatch, empty and zero optional defaults, negative or invalid prices, duplicate requests, cancellation, returns and fiscal period.

## Platform separation and duplicate entry points
Web: src/Prototype.tsx, server/sqliteDb.ts and server/sqliteSchema.ts. Android: flutter_app/lib/services/local_stock_catalog.dart and stock_invoice_commands.dart via the verified Hybrid bridge. These represent different execution paths with shared semantics.
Issue #56 identifies alternate item-creation routes. Only the existing #50 source owner may implement the unified flow after tracing every caller; do not delete a valid separate opening/adjustment feature. Preserve all existing valuation and financial regression tests.
