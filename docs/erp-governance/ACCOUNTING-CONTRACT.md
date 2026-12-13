# NASQO accounting integrity — scoped contract v1.0
Status: EXISTING REQUIREMENTS RECONCILED, NOT A NEW POLICY OR IFRS CERTIFICATION.
Owner sources: AGENTS.md, #50, #53, #56, approved historical ACC-001/002, INV-001, JOURNAL-001, FISC-001 and source-linked returns.

## Mandatory invariants
- Each committed journal: exact debit minor units = exact credit minor units, AND the correct account IDs, currency, posting date, document/source links and accounting meaning.
- All applicable postings are atomic across document, journal and inventory value/movement; failed/unauthorized/duplicate requests change no authoritative record.
- Keep catalog purchase/sale default prices distinct from actual purchase price, inventory carrying value, historical cost and sale COGS. Editing a card cannot revalue posted history.
- Return cost and quantity are tied to the authentic original sale/purchase and cumulative return consumption; reject unresolved ambiguity, never use current average as an invented historic cost.
- Preserve original financial currency, exact numerical values and approved exchange-rate provenance. No mixed-currency sum or hidden conversion.
- Closed fiscal periods reject unauthorized mutation at Web, Native, import and restore boundaries. Backup and migration retain source financial identities and valid precision.
- Draft invoice, item/account selection, preview, report export and user preferences never post accounting or stock.
- Do not invent balancing rows, a margin percentage, cost rates, settlement matches or prices.

## Independent example oracle
Illustrative one-cost-lot synthetic purchase/sale, no tax/discount/freight, and a sample currency scale of two decimal digits only for this fixture:
Catalog default buy = 2500; default sell = 3500.
Buy 100 at actual 2400 => purchase value 240000.
Sell 22 at actual 3200 => revenue 70400; source-based COGS 52800.
Remaining quantity 78; remaining book value 187200; gross profit 17600.
The catalog defaults remain 2500 and 3500 after postings; initial card save created no stock, ledger or valuation.
Use the existing authorized account mapping to verify debit/credit lines rather than inventing account IDs.

## Acceptance and evidence
For Web: server/sqliteDb.ts, server/moneyMath.ts, server/postingIdentity.ts and existing exact financial tests. For Android: flutter_app/lib/services/accounting_engine.dart, stock_invoice_commands.dart, local_database.dart and corresponding Flutter tests. Require actual isolated SQLite records, exact line amounts/identities, PRAGMA checks, restore/restart parity and fail-before/pass-after regression.
Test invalid/negative/overflow amount, incompatible currency/unit, duplicate idempotency, source conflict, over-return, fiscal lock, failed commit and restored historical precision.
Record raw source SHA and individual platform results. A successful host test is not installed Android acceptance, a balanced total alone is not accounting correctness, and this document gives no posting authority.
