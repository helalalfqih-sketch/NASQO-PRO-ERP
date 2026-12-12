---
name: nasqo-global-release
description: Assess commercial release, international compatibility, security and Play readiness.
---
# nasqo-global-release

## Preconditions
Read AGENTS.md and docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md; use nasqo-erp-domain-contract and verify latest HEAD, applicable approved contract and exclusive ownership. Separate audit, plan, implementation and independent validation. Use synthetic data only; external references are not authorization.

## Procedure and acceptance
Read #53–54, AGENTS.md and release contracts. Inventory verified markets/locales/currencies/time zones/units and applicable tax rules; obtain qualified review before compliance claims. Verify current official Google Play policies at submission, package/signer/version, AAB, permissions, privacy/Data safety, testing and billing applicability. Use OWASP ASVS/MASVS risk-based checks, dependency/license review and privacy-safe diagnostics. Require immutable candidate, all applicable QA gates, signed upgrade evidence and rollback/support plan. Revenue/pricing proposals require owner approval; no invented profits, forced paywalls or automatic signing/publication. Report GO/NO-GO with blockers.

## Evidence handoff
Record requirement ID, exact source SHA, platform, fixture, expected and actual effects, commands, raw results, artifact hashes, regressions and independent reviewer. Mark missing evidence BLOCKED or NOT TESTED. No production data, unauthorized merge, signing or publication. Preserve existing accepted behavior.
