---
name: nasqo-erp-domain-contract
description: Mandatory contract-first review of NASQO ERP workflows, master data, pricing, stock, posting and historical compatibility; prevent unsupported or duplicate user actions.
---

# NASQO ERP domain contract

Before editing, read root AGENTS.md, docs/erp-completeness-rule.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, applicable bridge and financial contracts, and relevant issues #50–54. Verify latest HEAD and assigned ownership. External ERP documents are references for domain concepts, not authority to import their features, accounting policy or UI.

## Audit and decision
1. Identify the real customer objective and existing entry points, including shortcuts, menus, legacy dialogs and nested actions. Trace each to the authoritative service, data owner and transaction boundary. Determine whether the action is master data, draft, posting, reversal, read-only report, preference or administration. Do not infer a supported capability from a screen.
2. Complete the feature contract template in the governance document. Record approved scope, sources, current behavior, correct expected data effects, invariants, platform applicability and known conflicts. Reject duplicate flows that give different financial meanings to the same user action. If no approved contract exists, classify as proposal or blocker, not production feature.
3. For master data, reuse stable IDs and one logical source of truth. An item card stores editable purchase/sale defaults, units and currency, not an arbitrary stock adjustment. New cards have zero actual balance and value; posted purchase/adjustment/opening workflows determine inventory valuation. A price override in an invoice affects that line, not historical records or master defaults silently. Apply #50 and audit every item-creation entry point.
4. Preserve source-document identity, exact monetary values, fiscal locks, idempotency, rollback and historical cost provenance. No direct undocumented balance mutation. Use approved reversal/correction workflows for posted transactions. Do not invent tax, FX, COGS, warehouse or account mappings; separate applicable platform contracts.
5. Propose minimal compatible changes with fail-before/pass-after assertions. Coordinate with the assigned financial and UI owners; obtain scope approval for genuinely new functionality, not for each already-authorized defect fix. Do not introduce runtime libraries, new posting engines or competing schema migrations without review.

## Implementation and acceptance
Use only authorized source scope. Maintain real Web/SQLite and native Flutter/SQLite behavior separately. Route multiple entry points for the same task to one approved workflow; preserve legitimate independent stock adjustments and reference management. Test exact document lines, balances, quantity, valuation and applicable journal effects with independent synthetic oracles; test rejection/cancel/retry/restart and unchanged history. Deliver a source-bound contract crosswalk, focused PR, raw test evidence and independent review. Mark missing evidence NOT TESTED or BLOCKED. No self-approved release, production data access, signing or publication.
