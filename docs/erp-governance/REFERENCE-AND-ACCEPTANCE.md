# NASQO ERP reference and acceptance pack

Status: proposed repository governance for existing owner directions #50–54. Added in documentation-only PR #55. Runtime implementation and independent product acceptance are separate. This pack does not certify international standards, Play compliance or profitability.

## Authority and use

Apply current explicit owner decisions, applicable accounting/security requirements and reviewed NASQO contracts before using external implementation examples. Record conflicts rather than guessing. Established ERP products inform workflow semantics; do not copy their proprietary assets, import every feature, or equate an example with an authorization. Existing docs/erp-completeness-rule.md is a roadmap/requirement, not proof of implementation. Verify applicable versions, local requirements and licenses before adoption. Keep Web/server and Android/Flutter separate. No external scripts, automatic hooks, new dependencies or new infrastructure are installed by this pack.

## Reference map

Public official documentation reviewed for this pack; live pages may change, so record the relevant version and reviewed section with each concrete decision.

| ID | Reference | Applicable design/QA decision |
|---|---|---|
| ERP-PRICE | [ERPNext Item Price](https://docs.frappe.io/erpnext/item-price) | Distinct buying/selling prices tied to units and currency; transaction defaults. NASQO's explicit editable-default rule is #50. |
| ERP-ITEM | [ERPNext Item](https://docs.frappe.io/erpnext/item) | Item definition, pricing and separate stock actions; no mandate to copy the UI. |
| ERP-STOCK | [ERPNext Stock Reconciliation](https://docs.frappe.io/erpnext/stock-reconciliation) and [Opening Stock](https://docs.frappe.io/erpnext/opening-stock) | Explicit opening-stock/physical-count process with warehouse, quantity and valuation. |
| ERP-STOCK-CHECK | [Microsoft Business Central inventory adjustments](https://learn.microsoft.com/en-us/dynamics365/business-central/inventory-how-count-adjust-reclassify) and [Odoo 18 inventory adjustments](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/inventory/warehouses_storage/inventory_management/count_products.html) | Separate adjustment semantics even if accessible from an item card. Preserve documented posting and record identities. |
| ACCOUNT-VALUATION | [IFRS IAS 2 inventory overview](https://www.ifrs.org/issued-standards/list-of-standards/ias-2-inventories/) | Reference for inventory cost and expense recognition. Not a claim of NASQO compliance or authority to change the existing costing method. Qualified review and market-specific requirements remain necessary. |
| ANDROID-QUALITY | [Android core app quality](https://developer.android.com/docs/quality-guidelines/core-app-quality) and [Android vitals](https://developer.android.com/google/play/vitals) | Actual stability, responsiveness, device compatibility and monitoring; distinguish observed freezes from confirmed ANR. |
| FLUTTER-PERF | [Flutter profiling](https://docs.flutter.dev/perf/ui-performance) and [integration tests](https://docs.flutter.dev/testing/integration-tests) | Physical Profile performance and real-device/app integration evidence, not just widget tests. |
| WEB-QA | [Playwright best practices](https://playwright.dev/docs/best-practices) | User-visible behavior, isolated tests and resilient locators; add persisted-data oracles for ERP. |
| A11Y | [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Applicable accessibility requirements, not an automatic conformance claim. |
| SECURITY | [OWASP ASVS](https://asvs.owasp.org/) and [OWASP MASVS](https://mas.owasp.org/MASVS/03-Using_the_MASVS/) | Risk-based Web and mobile security review; separate scope, actual evidence and documented exceptions. |

## Mandatory feature contract record

Complete this record before introducing or changing a business operation. Existing approved corrections may proceed without requesting redundant approval, but still require a contract and evidence.

- Stable requirement ID and owner decision:
- Customer objective and why an existing workflow is insufficient:
- Official references and applicable local/NASQO contract:
- Actual entry points, shared operation, duplicate/obsolete alternatives:
- Classification: master data / draft / posting / reversal / report / preference / administration:
- Platform and authoritative service/transaction boundary:
- Inputs, defaults, validation, role/permissions, currency/unit/warehouse context:
- State transition and expected persisted changes; exact independent oracle; forbidden side effects:
- Failure, cancellation, idempotency, retry, historical compatibility, backup/restart:
- UX acceptance and performance scenario/budget:
- Exclusive implementation owner, independent reviewer, exact source:
- Executable positive/negative tests, raw evidence, decision PASS/FAIL/BLOCKED/NOT TESTED:
- Any genuinely unsupported or proposed capability and approval needed:

## First mandatory correction — item creation consistency (#50)

Observed at PR20 b94cceb: src/Prototype.tsx contains ItemsCatalogPage and a separate inventory-item-modal ("إضافة صنف مخزني"), which submits quantity and avgCost directly to createInventoryItem and resets quantity to 1. The native catalog creation contract rejects nonzero initial stock/cost. This is a verified source-level conflict; exact behavior of the installed APK has not been reproduced.

Target derived from #50/#51: one logical catalog-create flow with editable purchase/sale defaults, reachable through every ordinary Add item shortcut and invoice selector. Remove or reroute the obsolete duplicate stock-item creation dialog after enumerating its callers; do not remove a valid explicit opening-stock/adjustment operation. Show actual inventory cost as a distinct calculated value; no manual zero entry or mandatory warehouse to define a new item. No unintended stock or journal effects from creating/editing the card. Separate existing approved stock posting and opening-stock workflows.

Acceptance: prove each creation entry point calls the same approved contract; run the #50 exact pricing/purchase/sale scenario; assert zero stock/journal mutation on card save, correct invoice defaults and override behavior, actual valuation and exact postings after purchase/sale, historical preservation, unit/currency compatibility, cancellation/restart, Web and real Android separately. Add regression for the reported legacy dialog. Do not simply hide its button while leaving a callable alternate mutation path. Independent QA must verify before closure.

## Full existing-app correction sequence

1. Inventory every actual route, action and shared service per #53. Classify supported/current, obsolete/duplicate, unsupported or proposed. Compare behavior to an approved domain contract, not visual similarity to another ERP.
2. Prioritize #50 item/pricing and alternate entry points; #52 freeze and shared modal/list lifecycle; #51 ordinary backup/restore and unnecessary friction. Fix verified defects, then sweep other workflows for the same structural failures. Preserve valid controls; do not delete feature scope arbitrarily.
3. For each financial flow reconcile item/account identity, currency, units, stock/value, journal and transaction lifecycle against independent oracles. Review every UI action's actual persisted effect, including selection, edit, cancellation and retry. Audit reports and exports against real contents.
4. Run distinct Web, native Android, Hybrid, compatibility, security and responsiveness acceptance; reuse existing source-bound evidence, execute gaps. Require real physical Profile for PERF-001 and the authorized exact signed upgrade matrix; do not pass unavailable environments. Verify current applicable official Play requirements at submission, not from an old checklist.
5. Integrate reviewed corrections through a single owner, freeze one candidate, rerun full applicable acceptance, resolve known unaccepted defects and record independent GO/NO-GO. Do not declare complete because this document or a skill exists.

## Skill routing

- Domain decisions: .agents/skills/nasqo-erp-domain-contract/SKILL.md
- Responsiveness and performance: .agents/skills/nasqo-runtime-reliability/SKILL.md
- Final coverage and QA: .agents/skills/nasqo-full-product-acceptance/SKILL.md
- Use existing nasqo-react-ui-quality, nasqo-flutter-native-quality, playwright-cli and other reviewed design references as appropriate. See docs/ui-ux/source-lock.json for the existing inventory and installation boundaries. Skill files are repository instructions, not an automatic plugin installation, certification or proof of executed tests.
