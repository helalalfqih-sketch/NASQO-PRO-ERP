# NASQO ERP Framework 360 — skill router and acceptance protocol

Status: repository-authored engineering instructions; product implementation and independent acceptance are pending. Canonical owner directions: #50 (catalog prices), #51 (ordinary backup and UX simplicity), #52 (freeze), #53 (full QA), #54 (global commercial ERP), #56 (contract-first framework). Base governance: PR55 9ae63bba1d7fda9d603f0fb0ca3b37bbbda815f5.

## Load skills by responsibility

The ten canonical ERP roles below include three existing PR55 skills retained unchanged. Do not introduce duplicate aliases as additional skill directories. Existing React, Flutter, Playwright and design skills are complementary.

| Role | Canonical skill | Use when |
|---|---|---|
| ERP-DOMAIN | `nasqo-erp-domain-contract` | domain-contract; retained existing skill |
| ACCOUNTING | `nasqo-accounting-integrity` | accounting; new focused skill |
| INVENTORY | `nasqo-inventory-engine` | inventory; new focused skill |
| INVOICE | `nasqo-invoice-workflows` | invoice; new focused skill |
| UX | `nasqo-ux-simplicity` | usability; new focused skill |
| DATABASE | `nasqo-database-integrity` | database; new focused skill |
| LEGACY | `nasqo-legacy-compatibility` | compatibility; new focused skill |
| FULL-QA | `nasqo-full-product-acceptance` | independent-qa; retained existing skill |
| RUNTIME | `nasqo-runtime-reliability` | performance; retained existing skill |
| RELEASE | `nasqo-global-release` | release-governance; new focused skill |

Read the domain skill first for any business behavior. Add the focused skill(s), the appropriate React/native quality skill and independent QA as needed. Follow repository permissions; instructions do not grant access, install plugins, or authorize scripts from other projects.

## Required sequence

1. Audit: read AGENTS.md and REFERENCE-AND-ACCEPTANCE.md, verified current HEAD, active owners and applicable contracts; map actual route, caller, service, persisted effects and conflict. Record external source applicability using FRAMEWORK-SOURCES.json and the inherited reference pack.
2. Plan: write the feature contract record from the reference pack; assign one writer per file/scope; establish independent expected outcomes, failure cases and exact acceptance budgets before implementation. Genuinely new policy/features need approval. Already authorized fixes do not require redundant approval.
3. Implement: minimum compatible change, preserve offline/financial/security/data/identity constraints. Remove duplicates only after all callers and legitimate separate actions are traced. Keep Web and Android services and evidence separate.
4. Validate: execute actual real UI, authoritative transaction and persistence checks on synthetic workspaces; demonstrate failing-before/passing-after, affected regressions, exact source and artifacts. Require independent reviewer. No self-approved closure, forced green test, hidden skip or release claim.
5. Integrate: coordinate with PR20/PR30, freeze a single reconciled source and run all original and current acceptance gates. No signing, deployment, publishing or production-data access merely because a skill was loaded.

## Contract seed and evidence

FEATURE-CONTRACT-SEED.json records ten starter contracts, NOT the full #53 inventory. Each remains NOT_TESTED. Existing tests listed are candidate reuse pointers, not proof that the entire contract is covered. Expand the actual route/action coverage matrix through the #53 owner after source/runtime discovery. Report unique route/action and platform-specific denominators separately from the existing 28 registry IDs, original 18 browser cases and 5 signed upgrades. Do not convert any of these into a single readiness percentage.

The pricing fixture intentionally distinguishes master defaults, actual purchase and sale prices, inventory value and COGS. It is an independent expected-value example, not an application test.

## Structural validation (no app execution)

Run `python3 scripts/validate-erp-framework.py` and `python3 -m unittest discover -s tests -p test_erp_framework.py` from repo root. The validator checks canonical skill names/paths/frontmatter, reference files and seed shape, unexecuted evidence state, and exact example arithmetic. Its PASS is package-structure validation only. It is not accounting approval, product test execution, activation in every agent runtime, or a release gate. The dedicated workflow is read-only and does not build/sign/publish the app.
