# NASQO PRO ERP — AUDIT-03 / IAIL V4.0 financial permanent closure execution

**Decision: PARTIAL · 0/4 newly CLOSED · NO-GO**. This report is an implementation and independent-review handoff, not an independent approval and not authorization to merge. Project: `NASQO-PRO-ERP`. Agent/model: ChatGPT GPT-6. Conversation title: UNVERIFIED. Role: `AUDIT-03 FINANCIAL_IMPLEMENTATION_OWNER`. Date: 13 December 2026 — Asia/Aden.

## 1. Immutable source and active ownership

- Original registry: `docs/production-readiness-audit:docs/audits/DEFECT-REGISTRY.md`, blob `f575aa4dbc4e4d3917f47f59d6bc2f54c21ea560`; current four master rows ACC-001, ACC-002, INV-001, JOURNAL-001 all **CI_VERIFIED**, not CLOSED. FISC-001 remains CLOSED, protected.
- Preserved Dot PR #59 source baseline: `f5bae7667f943ae6325052f69b1be2c30acaf3f8`; original application source branch `agent/dot-erp-master-360-20261213`. PR #59, PR #30, PR #20 and historical #15/#17 are different SHA/PR sources, not a unified approved release.
- Scope branch and [Draft PR #65](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65): `agent/audit03-financial-closure-20261213-historical`. The exact accepted test source before documenting this report was `5125b1beef8dff4290ed6ce1bbe803a59cae51a8`, [CI 49115455151](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49115455151). All later commit heads must re-run / recheck applicable CI. No in-product integration of the new report has occurred.
- AUDIT-03-owned source: `server/historicalInventoryValuation.ts` (existing read-only source-linked reconstruction, preserved); `server/historicalInventoryReport.ts` (new read-only per-row projection); `src/utils/balanceSheetInventoryEstimate.ts` (existing explicit unavailable guard). Financial tests/QA/workflow only.
- **Not edited or reassigned:** `server/sqliteDb.ts` (original SHA256 `e7bd7db6a0abd3c38b0b06582a1bf6960b743357c1bba9fea588673036d5e2de`), `server/sqliteApi.ts`, `src/Prototype.tsx`, native Flutter/Android, Hybrid transport, migration/backup services, lockfiles, original registry, customer data, signing and deployment. Whole-file shared SQLite owner authorization from AUDIT-06 is still **PENDING**.

## 2. Actual implementation and technical boundaries

1. Reconciled the existing exact historical reader (recorded base-unit quantity and `posted_cost_minor`, source journal and account-role integrity, returns/reversals with document link/currency/warehouse, zero-origin audit trail; no rewrite/migration/posting).
2. Added `projectHistoricalInventoryReport` as a **read-only projection** of an already-generated legacy report, one verified value or explicit `null/unavailable` per item. It rejects a last-purchase-price selection as a substitute for carrying cost, checks a four-decimal quantity match, uses recorded COGS for period profit, preserves original report object and separates every currency. Unproven cost yields a **null scoped aggregate**, not a guessed zero/current WAC/list price. Mixed-currency grand totals remain `null` until an approved conversion policy exists.
3. Reconciled existing `inspectBackupBytes` with its actual raw-token scanner `parseFinancialJsonPortable`; added eight source-bound rejection/positive compatibility tests. No source modification to the backup or restore reader and no claim that a previously reported client ingress vulnerability survives without reproducing it on the current SHA.
4. **Legacy report integration regression:** The older source-locked `SQLITE-REPORT-INTEGRATION.patch` replaces the existing `getInventoryMovementsReport` and fails the current original unified-sqlite case 7 when any historical cost is unavailable, despite passing its narrow cases. This remains **failed and unapproved**, not silently waived.
5. Added `SQLITE-REPORT-OPTIONAL-SAFE.patch`: reversible, additive export `getProvenanceInventoryMovementsReport` in `server/sqliteDb.ts`, leaving **original exported report unchanged**, composing the optional per-row proof with the legacy warehouse/movement metadata. This patch has **never been committed into the shared production source**. It requires AUDIT-06 whole-file ownership and consumer nullability review by AUDIT-02 and AUDIT-04.
6. Corrected TS7 standalone Node typecheck setup with already-installed locked `@types/node` and `--ignoreConfig` for explicit file commands. Kept original tests/functional assertions unchanged. Added owned and old/staged and optional isolated CI modes.

## 3. Actual tests and outcomes (same exact implementation source)

[GitHub Actions 49115455151](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49115455151) — source SHA `5125b1beef8dff4290ed6ce1bbe803a59cae51a8`. **Three jobs SUCCESS, one known FAIL (old staged patch)**:

| Job | Actual results | Decision |
| --- | --- | --- |
| Web owned | 57/57 new+existing selected owned, 145/145 original financial, 54/54 deep accounting/invoice, TypeScript Web and server, runtime 28/28 protected, builds PASS | PASS scoped owned source |
| Web optional reversible patch | Original unified SQLite 8/8 PASS, optional 5/5 PASS, old financial 145/145 PASS, deep 54/54 PASS, TS7 check PASS, exact patched source **restored unchanged** | PASS in temporary CI staging; not integrated |
| Flutter Native host SQLite | 36/36 PASS, including FISC-001 native lock, invalid monetary rejection, journal, inventory, catalogue | PASS on host only; NOT installed Android |
| Web old staged all-or-nothing patch | Old unified-sqlite case 7 FAIL; expected compatibility conflict remains; original product dated-report 3/4 FAIL before integration | FAIL — do not merge old patch |

Evidence: owned ZIP artifact `16677081381`, SHA256 `355fb8a35266d13938e4d754bff318e4009d071e0a9d031da647ecbf6768c1db`; optional `16676329746`, SHA256 `363032e5e813eb7d6dced190729e458cf1235866d8a19233659a0f8acb040755`; Flutter `16676956684`, SHA256 `e754f8dc6c35d1e107fc087ddf34fbb698ba4a4ae8b1ad952417ddb6a5460556`. Their downloaded archives were rehashed and passed ZIP CRC. Separate old failed staging artifact `16676322973` has the non-waived original failure.

Commands come from `qa/audit03-financial-closure/run-validation.py`, `.github/workflows/audit03-financial-closure.yml`: `npm ci --no-audit --no-fund`; `node --experimental-strip-types --test --test-reporter=tap tests/audit03-*.test.mjs ...`; `node_modules/.bin/tsx --test tests/erp-posting-boundaries.test.ts tests/erp-stock-sale-journal.test.ts tests/accounting-audit-25.test.ts ...`; `npm run check:runtime`; `npm run lint`; `npm run build`; `npm run build:hybrid`; `flutter test` on seven native host financial/recovery tests. The previous misconfiguration originally failed TS type discovery and then node resolver; corrected without adding dependencies or changing original assertions.

## 4. Independent deterministic money oracle

Fixture: catalog reference purchase 2,500, sale 3,500, initial stock/value 0, actual purchase 100 @ 2,400, sale 22 @ 3,200. Independent expected values in integer arithmetic:

```
purchase_value = 240000
sale_revenue = 70400
COGS = 52800
closing_quantity = 78
closing_stock_value = 187200
gross_profit = 17600
```

The existing posting tests inspect individual source-linked payable/receivable/inventory/COGS/revenue journal amounts, balanced debits/credits, actual SQLite book value, unchanged master defaults, reopen/restart, `PRAGMA integrity_check=ok` and zero `foreign_key_check` rows. This is a synthetic test for a supported single-cost example, **not** approval of unidentified FX, historic cost, missing private fixtures, or Android installed operation.

## 5. Four identifier decision matrix

| ID | Original closure contract | Corrections evidenced | Status / exact remaining blockers |
| --- | --- | --- | --- |
| ACC-001 | Reject ambiguous/invalid/overflow financial input at every API/import/restore/Hybrid/Android ingress with 0 unauthorized mutations. | Existing parser/SQLite atomic controls preserved; original financial input and more explicit regression paths run. | **PARTIAL, NOT CLOSED** — complete all authoritative ingress paths and installed Android API30/API36 rejection cases; independent current SHA acceptance. |
| ACC-002 | Exact numeric precision/rounding/FX identity across storage, JSON/backup, report and historical numeric formats. | Raw-token backup guard reconciled and tested, per-row nullable exact-value projection and currency separation verified. | **PARTIAL, NOT CLOSED** — live importer/recovery/serializers and all report consumers, native compatibility and independent accepted full matrix. |
| INV-001 | Closing stock in exact minor units, approved costing, historical linked returns, transfers/counts, unknown provenance. | Read-only dated source/journal reconstruction and optional report tests pass without legacy report regression. | **PARTIAL, NOT CLOSED** — optional patch not applied to shared SQLite, mixed source count/transfer provenance and required real Android acceptance; independent finance reviewer. |
| JOURNAL-001 | Every operation balanced with source/document/account identities, realized FX, partial/multiple settlements, reversals/idempotent replay, Web and Native. | Existing exact posting paths preserved; 100/22 oracle and original journal/ERP regressions pass. | **PARTIAL, NOT CLOSED** — exhaustive original matrix and approved FX/allocation rules where undefined, integrated Android, independent reviewer. |

Full machine-readable decisions with exact SHA, original requirements, individual tests and registry references: `qa/audit03-financial-closure/V4-FOUR-IDENTIFIER-DECISION.json`.

**INDEPENDENT_REVIEWER for current PR #65:** NOT ASSIGNED/NOT ACCEPTED. Existing earlier Phase-A independent subset decisions on historical SHAs remain valid for their scope, not full current four-ID closure. Full user-requested 4/4 **not eligible**. Registry remains unchanged; FISC-001 preserved CLOSED. Every untested private historic fixture is BLOCKED rather than asserted PASS.

## 6. Exact AUDIT-06 and owner handoffs

- **AUDIT-06**: choose and freeze one reconciled source (PR20/30/59/65 ancestry); explicitly allocate entire `server/sqliteDb.ts` to a single integration writer; review nullable per-row export contract and authorize applying the **optional** patch only after independent financial acceptance; keep the original throw patch rejected. Run original complete matrix and independent closure review separately for each of the four IDs.
- **AUDIT-04**: review JSON, SQLite, supported legacy/native backup format and nullable report/export semantics; never silently drop an optional purchase-default or historical cost value.
- **AUDIT-02**: verify report/accounting view not showing unknown amount as 0; preserve real Arabic output, actual browser receipts and invoice price UI.
- **AUDIT-05**: installed APK acceptance API30/API36 on same source and separate physical performance gates; host Flutter test ≠ installed Android.
- **Qualified accounting reviewer**: only review/authorize undefined realized FX, partial settlement, allocation and historical-cost policies; do not infer rules from tests or other ERP products.

**No merge to `main`, no shared source overwrite, no signer, no deployment, no Play publication, no production data. Production NO-GO.**

Agent/model: ChatGPT GPT-6 | Conversation: UNVERIFIED | Role: AUDIT-03 Financial Implementation Owner | Project: NASQO-PRO-ERP | Date: 2026-12-13 Asia/Aden.
