# Financial contract and ownership reconciliation

Status: **read-only reconciliation; no financial closure or implementation approval**.

Agent: ChatGPT GPT-6 Astra Pro, `/root/contracts_reconciliation`. Environment: ChatGPT tools and local terminal, not Claude Code. Documentation is confined to this contracts directory. The source references below were fetched through live GitHub tools on 13 December 2026. See `CROSSWALK.json` for exact structured requirements and `REVIEW-INSTRUCTIONS.json` for loaded skill hashes.

## Source and registry

| Source | Immutable reference | Evidence class |
|---|---|---|
| PR68 integration | `4ba1f28759ff8934e9e8a3f1978ee45360aca1b4` | Direct GitHub metadata observation |
| PR65 financial owner | `cd351d59e1d62ad388deb3d5d438dfc645dd7c4a` | Direct GitHub metadata observation |
| Dot PR59 | `f5bae7667f943ae6325052f69b1be2c30acaf3f8` | Direct GitHub metadata observation |
| Registry branch | `2b3ed1c6c7a8fd685e274e93667f3c8b487dc4b5` | Direct Git refs API observation |
| Registry file | blob `f575aa4dbc4e4d3917f47f59d6bc2f54c21ea560` | Direct full file read |

The authoritative latest table has **9 CLOSED, 4 CI_VERIFIED, 2 IN_PROGRESS, 13 BLOCKED, total 28**. All four target financial IDs remain CI_VERIFIED. Financial official closure is **0/4**, new closures **0**, and FISC-001 remains CLOSED. Older Phase A PASS rows are explicitly scoped to invoice FX and restore, not full broader financial acceptance. Formal GitHub review submissions returned empty arrays for PR65 and PR68; scoped comment/artifact reviews may exist, but no full financial closure approval was located.

[Authoritative immutable registry](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b3ed1c6c7a8fd685e274e93667f3c8b487dc4b5/docs/audits/DEFECT-REGISTRY.md) · [current PR68](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68) · [current PR65](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65).

## Original contract crosswalk

| Identifier | Original required result | Remaining full-contract acceptance |
|---|---|---|
| ACC-001 | Strict grammar/no invalid-to-zero at every authoritative financial service, API, import, restore and bridge boundary; client/server parity; distinct native verification. | Exhaustive source-bound ingress inventory; valid/invalid exact controls; unchanged protected SQLite after rejection and restart; API30/API36 installed acceptance on eligible immutable candidate; independent decision. |
| ACC-002 | Exact supported values or explicit rejection across writes, reports, imports, JSON/API, backup/restore and native bridge; no silent precision loss. | Complete precision/report/serialization matrix; exact historical cost and small positive rate compatibility; supported ordinary/encrypted/legacy backups; native transport and independent acceptance. |
| INV-001 | Exact opening + receipts - issues = closing carrying value with zero unit-currency drift on Web and Android. | Actual supported report activation; approved row-level unavailable/completeness/UI/export semantics; original legacy case7 preserved; quantity/value, return/reversal/count/transfer/cutoff and native matrix; independent acceptance. |
| JOURNAL-001 | Full cash/credit purchase/sale, discount/tax, partial payment, FX, void/reversal matrix on both platforms; exact journal balance. | Individual correct account/source identities; invoice-linked allocation and outstanding balances; approved supported FX policy; complete platform matrix and independent signoff. |
| CAT-PRICE-001 | Separate editable purchase/sale defaults, invoice-only overrides, exact units/currency, zero stock/journal effects on ordinary card save, reopen/backup/device support. | Coordinated native representation/serialization/restore; multi-location rules, actual UI prefill and API30/API36. Separate coordination ID, not an addition to the 28 denominator. |
| FISC-001 | Closed-period protection at DB/service/bridge/UI, historical and restore safeguards. | Preserve CLOSED status and all existing regressions. |

[Complete-contract coordinator decision](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7673510839) and [owner-approved CAT-PRICE-001](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/50) bind this crosswalk. Correct totals alone do not prove correct accounts, invoice-linked settlement, or historical cost provenance.

## Exclusive shared ownership

[Coordinator assignment](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7673642582) designates **AUDIT-03** the whole-file writer for historical-report activation in `server/sqliteDb.ts` **only on the existing PR65 branch**. AUDIT-06 retains PR68 integration. Other agents must hand off overlapping changes. This does not authorize broad policy, schema, posting-engine or release changes and does not transfer ownership to the root executor.

The assignment authorizes the actual supported report path to preserve legitimate rows with explicit unavailable historical cost and currency separation. It requires coordination of nullable actual values, separate estimates, completeness-aware aggregates and exports with AUDIT-02 and native/restore compatibility with AUDIT-04/05. The all-or-nothing rejection experiment remains rejected. Keep the original case7 assertion or obtain approved equivalent/stronger executable coverage.

[Latest financial-owner handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7673981903) states `server/sqliteDb.ts` remains byte-unchanged at Git blob `28af21e830de86e2c09845570f0ee24574f7b8c7`. The reader/projection corrections are source-tested, but operational activation is still blocked by unresolved consumer semantics and approval. Its historical result counts are **owner-reported**, not independently reexecuted in this contracts subtask.

Older `IMPLEMENTATION-AND-OWNERSHIP.md` and `V4-FOUR-IDENTIFIER-DECISION.json` say ownership unconfirmed. The later assignment supersedes that narrow ownership statement; it does not supersede the unresolved consumer contract or authorize permanent closure.

## Existing proposals and integration changes to preserve

### PR74 — native unchanged-preference replay

QA head `a78ab299f20fb7ba3a608fa9df7dad2c0e2bc29f` already proposes a transaction-local byte-identical replay guard. Original `local_database.dart` blob `63f5757d42a9af7a5f623c386458e8f6d33606f0`; proposed `29f78a3301a8551d771b0f6122b8975c61e721a5`. Owner/independent approval remains pending.

[Latest PR74 handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/74#issuecomment-7674269968) reports **2/3 before, 3/3 after, 51/51 original native regressions** in run 49122680862. These are **owner-reported comment counts**, not binary artifact verification by this agent. Do not duplicate the correction or weaken the full `erp_state` comparator. Current integrated source retains the original blob.

### PR73 — native catalog default

QA head `30f29ce9ed2de5381b94727d959b115b064ad94c`, proposed blob `5287ed0b72f6eab86c21e6454182b63bc61478b5`, reuses `inventory_unit_settings` and existing exact money validation. The proposal expressly excludes completed backup validation, cross-platform restore, multi-location authority, UI prefills and installed acceptance. [Existing handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674145849). No owner approval comment was present when read.

### PR68 — current integrated denominator

[Latest reconciliation](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674280834) describes `74093ee401619da6bb3d164f41dfae336bb867b9` integrating corrected PR63, followed by `4ba1f28` selecting the financial unavailable-summary guard plus four tests/fixture. It excludes historical report activation and the rejected patch. The coordinator reports **12 required jobs**, preserving the original eleven plus a scoped extra gate; run 49122680598. This report is not a current CI PASS claim.

## Accounting and review limits

[Reference and acceptance pack](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/4ba1f28759ff8934e9e8a3f1978ee45360aca1b4/docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md) allows already-authorized defect corrections without redundant approval but requires reviewed contracts for genuinely new operations. [Completeness acceptance](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/4ba1f28759ff8934e9e8a3f1978ee45360aca1b4/docs/erp-completeness-acceptance.md) retains unresolved currency2 identity/precision. The financial owner reports full realized-FX/settlement policy unresolved. Do not invent financial mappings or remove guards.

This agent may perform an independent **technical** review of the root's later proposal because it has not implemented product source. That review is not a qualified external accounting-policy approval, owner integration approval, or authorization to close the registry. No source, registry, remote ref, customer data, signing material or external discussion was changed by this reconciliation.

