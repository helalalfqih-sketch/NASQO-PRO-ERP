---
name: nasqo-invoice-workflows
description: Unify invoice selection, editable prices, drafts, posting and reversals.
---
# nasqo-invoice-workflows

## Preconditions
Read AGENTS.md and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md; use nasqo-erp-domain-contract and verify latest HEAD, applicable approved contract and exclusive ownership. Separate audit, plan, implementation and independent validation. Use synthetic data only; external references are not authorization.

## Procedure and acceptance
Read invoiceCatalog.ts, SmartProInvoicesPanel.tsx, stock_invoice_commands.dart and #50. Inventory all entry points and preserve one logical workflow. Prefill configured purchase or sale default for selected unit/currency; allow line override without silently changing master or history. Never overwrite manual price with delayed lookup. Draft selection/edit/cancel must not post. Validate stable item/account/warehouse IDs, exact quantities, currency, discounts and supported taxes. Test cash/credit, partial payment, free lines, returns, draft reopen, duplicate submit and offline restart. Use independent persisted document, stock and journal oracle; test actual Web and Android separately.

## Evidence handoff
Record requirement ID, exact source SHA, platform, fixture, expected and actual effects, commands, raw results, artifact hashes, regressions and independent reviewer. Mark missing evidence BLOCKED or NOT TESTED. No production data, unauthorized merge, signing or publication. Preserve existing accepted behavior.
