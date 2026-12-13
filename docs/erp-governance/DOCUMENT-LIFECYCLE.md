# NASQO document lifecycle — scoped contract v1.0
Status: EXISTING BEHAVIOR PRESERVATION; NOT AN IMPLEMENTATION OR RELEASE APPROVAL.
Authority: AGENTS.md, #50–56, docs/document-numbering.md, original transaction and financial safeguards.

## Valid states and effects
NEW: construct a document with stable workspace and source context. No database financial posting.
DRAFT: save/edit/reopen item/free rows, customer/supplier, quantity, price, unit, dates and currency; no posting to inventory or journal.
VALIDATING: check account/item identity, currency, rates, fiscal locks, source references, permissions and idempotency before any side effect.
POSTED: durable atomic document, proper unique number, applicable inventory movement/value and verified balanced correct journal.
REVERSED or LINKED RETURN: separately authorized document with verified original source/posted cost and cumulative returned amount; preserve historic posted rows.
ARCHIVED/VOID: permissible state for draft or historical projection; never erase financial provenance or reactivate deleted posted amounts by browsing.

## Retry and error semantics
A record-creating request needs a unique idempotency identity. If the reply is lost after a possible commit, show UNCERTAIN and reconcile existing authoritative record before retry; do not double-post.
Cancel, preview, account selection, PDF/XLSX export and master-data price edit must leave posted SQLite unchanged.
A line price is associated with its chosen item, unit and currency. Changing currency with incompatible selected/parked rows may not relabel values without approved explicit conversion.
Closing an account manager preserves originating invoice draft and focus context; failure to save must retain entered fields and show an accurate error.

## Source and acceptance
Web path: React src/Prototype.tsx → server/sqliteApi.ts → server/sqliteDb.ts and documentNumbering.ts.
Android path: React src/hybrid/bridge.ts + contracts.ts → Kotlin OfflineHybridView → Flutter HybridReadOnlyProtocol → local_document_lifecycle.dart / stock_invoice_commands.dart → native SQLite.
Do not infer that every Web admin posting operation is available in Android; test each supported operation.
Required independent Web and Android tests: positive posting, currency/unit/identity invalid rejection, duplicate/retry, rollback, draft reload, related return, exact stock/journal/numbering after restart, cancellation with zero changes.
Signed in-place upgrade and physical-device Profile require their own approved artifacts and independent gates. No signing, installation on user device, deployment or publication is authorized by this document.
