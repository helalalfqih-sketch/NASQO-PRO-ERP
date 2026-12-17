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

## Performance support

The four pinned references in `FRAMEWORK-SOURCES.json` supplement the ten roles. The activation matrix routes local guidance by owner and platform. AUDIT-02 owns UI, AUDIT-03 financial oracles, AUDIT-04 data safety, AUDIT-05 measurement, and AUDIT-06 independent reconciliation. No downloaded code, executable, installation hook or skill directory is required. Review the exact upstream file and license again before updating a pin.

Run `python3 scripts/activate-erp-skills.py --agent AUDIT-05 --task accounting-posting --task database --format text` for the journal pilot, plus AUDIT-02 with `--platform web` and `--platform android` separately. Read the emitted instructions. Preserve the receipt and show application through ordered financial digests, query plans, repeatable device and browser evidence and independent review. A receipt alone cannot demonstrate compliance.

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


## Explicit activation and agent handoff (13 December 2026)

The repository's ten SKILL.md files are canonical *instructions*, not executable plugins. The agent running the work must obtain the complete text, verify its path/source SHA and follow the instructions. A plain list of installed skill names, JSON receipt, or successful framework structure validator alone is not activation.

Use `docs/erp-governance/SKILL-ACTIVATION-MATRIX.json` to select primary roles and supporting skills, and `scripts/activate-erp-skills.py` to read and emit full instructions. Examples, run from the repository root:

```bash
python3 scripts/activate-erp-skills.py --agent AUDIT-01 --format text
python3 scripts/activate-erp-skills.py --agent AUDIT-02 --platform web --format text
python3 scripts/activate-erp-skills.py --agent AUDIT-02 --platform android --format text
python3 scripts/activate-erp-skills.py --agent AUDIT-03 --format text
python3 scripts/activate-erp-skills.py --agent AUDIT-04 --format text
python3 scripts/activate-erp-skills.py --agent AUDIT-05 --format text
python3 scripts/activate-erp-skills.py --agent AUDIT-06 --format text
python3 scripts/activate-erp-skills.py --task invoice-price --task inventory-valuation --format text
python3 scripts/activate-erp-skills.py --verify-all --format json
```

The first eight commands deliver the complete instructions for the selected roles into the caller's output. The last command **only audits loadability and prints hashes**; it does not activate any task or certify compliance. If the environment has no verified automatic skill discovery and the CLI is unavailable, open each `.agents/skills/<canonical-name>/SKILL.md` explicitly in the agent's supported file reader and record its source hash.

| Assigned audit agent | Primary canonical roles | Supporting requirement |
| --- | --- | --- |
| AUDIT-01 | ERP-DOMAIN + UX | Trace every duplicate business entry point and approved product contract. |
| AUDIT-02 | UX | Load verified React/UI/React Bits skills for Web, Flutter Native quality for Android; report each platform separately. |
| AUDIT-03 | ACCOUNTING + INVENTORY + INVOICE | Load ERP-DOMAIN dependency; independent exact-value journal/stock/price oracles. |
| AUDIT-04 | DATABASE + LEGACY | Load ERP-DOMAIN dependency; original data, backup and upgrade compatibility. |
| AUDIT-05 | RUNTIME + FULL-QA | Load ERP-DOMAIN dependency; actual installed Android Profile evidence remains separate. |
| AUDIT-06 | RELEASE + ERP-DOMAIN + FULL-QA | Load RUNTIME prerequisite, reconcile all source-bound evidence and preserve NO-GO gates. |

The routing supports cross-domain additions and never grants exclusive ownership from skill names alone. A given role's presence is not its execution; executing a task-specific synthetic regression is not proof that a live agent automatically follows its content; no independent acceptance can be attributed to the same author of a proposed product fix.

## Practical representative gates (limited scope)

Run `python3 -m unittest discover -s tests -p test_erp_skill_activation.py -v`, the original structural validator, and the read-only CI workflow `.github/workflows/gpt-erp-skill-activation.yml`. The workflow checks explicit selection and negative guards, then executes actual existing finance/inventory/invoice/database/legacy/release tests on isolated synthetic data. Keep result types distinct: (1) structure, (2) source path loadability and full-text emission, (3) scoped project regression PASS/FAIL, (4) actual autonomous agent compliance, and (5) independent full-product acceptance.

Do not treat a successful package/test workflow as real Android acceptance, physical Profile, signed upgrade 5/5, or authorization for production deployment. The baseline source in the activation matrix is pinned to the accepted PR #55/#57 integration HEAD; subsequent changes require a fresh exact SHA comparison and regression run.
