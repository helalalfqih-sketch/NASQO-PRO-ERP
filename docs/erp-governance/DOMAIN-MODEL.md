# NASQO domain model — scoped governance contract v1.0
Status: SOURCE-BOUND PROPOSAL. New or changed accounting policy requires explicit owner and qualified review.
Authority: AGENTS.md; issues #50–56; docs/erp-governance/FRAMEWORK-360.md and REFERENCE-AND-ACCEPTANCE.md. Source at c3ff7bc71eadd335ff47048745d1e2c2b4549046. PR #30 and #59 are not implicitly integrated.

## Canonical entities
- Item master: stable item ID, barcode, units, currency and independently editable future purchase/sale price defaults. Creating or editing a card must not create stock or financial postings.
- Stock position: actual item and warehouse, approved quantity and carrying value; a historical reference price is NOT authoritative stock cost.
- Account: stable identity and classification, currency and legitimate posting role; rename must not rewrite history.
- Document: draft, posted document, source-linked reversal/return, or preserved archive. Selection/preview is not posting.
- Workspace: explicit local SQLite boundary. User appearance preferences are not accounting policy or authorization.
- Currency: prices, costs and reports preserve currency identity and approved conversion provenance.
- Imported archive: retains original source identity, record status, history and unsupported ambiguities without silent normalization.

## Core operation model
ITEM-001 create item: MASTER_DATA_ONLY; zero stock movements/journals; warehouse optional.
ITEM-002 edit default prices: FUTURE_DOCUMENT_SUGGESTIONS_ONLY; no historical revaluation.
PURCHASE-001 post purchase: validated stock + balanced journal, using actual document amounts.
SALES-001 post sale: actual selling price + approved original inventory cost; never a fabricated cost.
STOCK-001 opening/adjustment: explicit document, approved basis and permission; must not happen on item save.
ACCOUNT-001 select reference: draft selection only, no financial mutation.
BACKUP-001 and RESTORE-001: ordinary backup is default; restore needs format validation, conditional replacement confirmation and exact data preservation.
FINANCE-001 journal: balanced and correct account/currency IDs, fiscal checks and idempotency.
UPGRADE-001: preserve database, package and source identity through separately approved signed upgrade.

The ten IDs above reuse FEATURE-CONTRACT-SEED.json. A proposed STOCK-002 split for physical count is NOT an approved feature ID; reconcile STOCK-001 semantics with the owner before introducing it.

## Change-control workflow
AUDIT: locate every entry point, handler, service, API/bridge, SQLite write and applicable historical contract.
PLAN: identify the canonical operation and its independent exact oracle; document competing routes, required permissions and failures.
IMPLEMENT: assign one writer, make minimal authorized changes and preserve Web/Android separation.
VALIDATE: execute real Web SQLite/Playwright and Android native/Hybrid tests independently on synthetic data; compare authoritative records after rejection, restart and retry.
RELEASE: keep independent review, current SHA, original defect IDs and signed-upgrade gates separate. Unknown, skipped and unexecuted never mean PASS.

Legacy duplicate creation modal must not be removed until all callers and legitimate opening-stock flows are mapped. PR #58 remains an alternative skills draft, not an additional role set.
