---
name: nasqo-invoice-workflows
description: Implement and test editable purchase/sale defaults, invoice lines, units, drafts, posting, returns and payments without duplicate documents or changes to historical prices.
---

# NASQO invoice workflows

Read root AGENTS.md, docs/erp-governance/FRAMEWORK-360.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, and the nasqo-erp-domain-contract skill. Verify latest remote HEAD, authoritative current contract, approved scope and exclusive writer ownership. Treat external sources as comparative guidance, not authority to alter NASQO accounting policy. Use synthetic workspaces; separate Web/server and Android/Flutter/native acceptance.

## Audit and plan
- Read #50, invoice onboarding contracts, the existing financial and inventory skills, src/utils/invoiceCatalog.ts and current invoice composers. Map each supported document type and its real lifecycle: selection, draft, validation, save/post, settlement, cancel/reverse. Identify where prices are selected, fetched asynchronously, overridden, persisted and restored.
- Specify a price-resolution contract per transaction direction, item, unit and currency. For ordinary #50 flows, the saved purchase/sale default is the prefill; any additional price policy is a separate reviewed contract. Record the distinction between explicitly entered zero, absent price and invalid price. Do not silently use actual avgCost as the purchase default.

## Implementation invariants
- Display editable Arabic purchase/sale price fields and preserve the selected unit/currency. Changing the current invoice line's price changes only that document by default; an explicit reviewed master-price update is a separate action. Never silently overwrite a manual price when delayed search/statistics or workspace refresh returns. Cancel stale responses and retain the actual draft context.
- Selection, creation of a referenced account/item and draft save must not post the document. Posting is authoritative, atomic, idempotent and preserves assigned number, source IDs, exact tax/discount/rounding rules, cash/credit semantics and fiscal lock. Do not manufacture unsupported receipt/bill, tax or approval stages.
- Preserve item and free-form lines, selected warehouse, account, payment context, historical snapshots, and existing draft/recovery behavior. A failure retains input and exposes an actionable error. Reversals and linked returns must use the existing source identity and remaining quantities/costs; no silent historical edit.

## Executable acceptance
- Verify actual browser selection and editable unit price in purchase and sale flows; use synthetic fixtures with different master defaults, last recorded purchase, actual cost and overridden invoice price. Include #50 example (2500/3500 defaults, purchase 100 at 2400, sale 10 at 3200; no tax/discount fixture). Compare exact line, total, balance, stock, COGS and applicable postings independently; prove defaults unchanged after both documents.
- Test every entry point, multi-unit price selection, missing/zero price semantics, currency mismatch, offline draft restart, rapid submit, cancellation, duplicate rejection, partial return and post failure. Reuse tests/invoice-onboarding.spec.ts, tests/invoice-exchange-rate.spec.ts, tests/invoiceCatalog.test.ts, tests/invoice-search.test.ts and native test/stock_invoice_commands_test.dart / test/local_document_lifecycle_test.dart when applicable; discover missing real-device coverage.
- Test Android WebView selection, keyboard, back, viewport and actual native SQLite effects on API 30/36 separately from Web. Reject a UI-only success without persisted verification.

## Evidence and handoff
Deliver the invoice state-transition and price-source matrix, exact assertions, affected document IDs (synthetic only), tests/artifacts and independent acceptance. Do not claim additional business stages are supported just because a screen exists.
