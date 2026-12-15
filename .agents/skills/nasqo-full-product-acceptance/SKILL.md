---
name: nasqo-full-product-acceptance
description: Execute evidence-based complete NASQO release acceptance, discover every supported route and control, reconcile business contracts, and prevent unverified release claims.
---

# NASQO full product acceptance

Use the ERP domain and runtime reliability skills, the relevant existing React/native quality and Playwright skills, AGENTS.md, docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md, QA-FULL-001 (#53), PRODUCT-GLOBAL-001 (#54), and the original defect registry. Audit before implementation; independence is mandatory.

1. Verify latest eligible source, assigned scope and existing evidence. Build the actual route/action inventory from code plus running app. Include each alternate entry point, form, button, menu, modal, supported module, positive/negative case, offline/error/loading/empty state, permission and documented contract. Identify obsolete or duplicate UI, dead ends, inconsistent semantics and unsupported placeholders. Do not treat plans or screenshots as implementation.
2. For each action, link its contract, expected data effects, platform, fixture, executable test and evidence. Reconcile reference changes with explicit approval. Existing PASS is reusable only when source/contract applicability is demonstrated; execute missing cases. Keep untested/skipped/blocked distinct.
3. Exercise real React + server SQLite and actual Android WebView/native SQLite separately. Use isolated synthetic workspaces; test keyboard, touch, Back, modal closing, drafts, restart, duplicate submissions, ordinary backup/restore, protected compatibility, exact exports, performance and all relevant supported financial operations. Use independently calculated exact results, not UI success strings alone. Check actual data, rollback, references and integrity. Do not reduce coverage or weaken assertions to obtain green CI.
4. Record every reproduced product defect with source, expected/actual, severity, reproduction, owner and raw evidence. Route fixes to exclusive writers. Require failing-before/passing-after and affected regressions plus independent acceptance. Keep customer data, credentials and private backups out of evidence.
5. Freeze one reconciled candidate. Verify all required platform tests, current signed upgrade baselines and applicable Play release requirements with the existing separate authorization and safety gates. Zero known unresolved unaccepted product defects and zero observed critical failures in mandatory runs are targets, not guarantees of future perfection.
6. Report route coverage, case PASS/FAIL/BLOCKED/SKIP, defect closure, registry IDs, browser original contracts, device/performance evidence and signed upgrade counts separately. Never pool different SHAs or denominators. Final GO requires all applicable approved gates, not a green workflow title. No automatic production merge, signing or publication.
