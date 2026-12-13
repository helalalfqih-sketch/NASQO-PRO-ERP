# AUDIT-01 → AUDIT-02 / AUDIT-06 — Item creation and ARCH-001 handoff
Status: PARTIAL IMPLEMENTATION. Shared helper and source-bound regressions committed; UI patch prepared but NOT APPLIED. Product acceptance pending.

## Exact source and ownership
- Frozen PR59 application SHA: `f5bae7667f943ae6325052f69b1be2c30acaf3f8`.
- `src/Prototype.tsx` Git blob: `a5d4b5a9a7c0e12c87bd7c1dfc12ebfdf199e482` — AUDIT-02 exclusive writer. Never apply the patch without rechecking this blob and owner.
- PR30 upstream SHA `4001cbcae9700e0a0445cdefca27bcb046de5f18`; PR20 governance SHA `c3ff7bc71eadd335ff47048745d1e2c2b4549046`. Source/CI claims are SHA-specific.
- Applied skills: `nasqo-erp-domain-contract` blob `b67878ff5c4bbd36b9f4d314b8942bceee6d5a10`, `nasqo-ux-simplicity` blob `33497060d46306adeff914f5e12ea8898e642703`, `nasqo-full-product-acceptance` blob `82bf3a7e40ab77c4daa30953df5fd4505590b05f`.
- Owner issues: #50 catalog price/default/stock separation; #51 UX simplicity; #52 account freeze; #53 real full QA; #56 canonical domain governance.

## Implementation actually committed
1. `src/utils/catalogEntryContract.ts` is a pure domain-neutral helper STAGED for AUDIT-02 integration. Ordinary Add item resolves to `items-catalog`, while opening stock/count/adjustment remain separate. Master-only candidate rejects nonzero or nonfinite actual quantity/cost and smuggled posting fields. Explicit default buy/sell prices are not changed, including zero/null; no database write occurs.
2. `tests/audit01-catalog-arch-closure.test.ts`: independent source extraction continuity and tamper controls, helper tests and a source-level witness of the unresolved legacy modal.
3. `DOMAIN-ROUTING-AND-OWNER-MATRIX.json`: source-linked entrypoints and explicit current PENDING classifications. Not a complete #53 inventory.
4. `AUDIT-02-ITEM-ROUTING-PROPOSAL.patch`: exact-source patch for the EXCLUSIVE UI owner; NEVER applied by AUDIT-01. It routes three ordinary Add shortcuts to the canonical catalog editor and stages the master-only guard. It deliberately retains the legacy modal/edit flow until every caller is reconciled.

## Reproduced ARCH-001 failure
- GitHub run [49103209549](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49103209549), job `151046350146`, exact PR59 SHA: historical ARCH oracle fails at `tests/arch-presentation-extraction.test.ts:56` with `No unrelated React/financial/UI changes permitted`.
- The original PR29 test reconstructed ALL of `src/Prototype.tsx` from `7bbc553...`; subsequent draft PR59 source differences invalidate this whole-shell equality even though three extracted helper blobs remain unchanged. This is a brittle historical assertion, not proof of a changed helper.
- **Original test remains untouched and failing**. No waiver; the contract owner must approve replacement with equal-or-stronger helper-body equivalence, unique import/caller checks, rendered nonposting behavior, and Web/Android regression after reviewing whether PR59 changes are accepted.
- The same job independently fails a backup/I18N outcome test (`1 !== 2`). This belongs to the backup/I18N/UI owners. AUDIT-01 has not modified it.

## Before AUDIT-02 may integrate the patch
1. Verify latest owning branch and file blob; `git apply --check` must succeed exactly. Never force-apply.
2. Open all four discovered ordinary entrypoints (catalog, drawer Add, dashboard Add, analytics Add). Same master CREATE semantics, a usable directly opened form, preserved preexisting draft, Back/IME/RTL and focus, no overlay intercept.
3. Create item with no warehouse, buy default 2500 and sale default 3500, actual quantity/cost/value 0. Verify real SQLite persisted master plus zero movement/journal and reopen.
4. Reject nonzero actual creation cost/quantity without silently rewriting user input. Keep manual reference prices and existing valid history.
5. Post actual purchase 100 @2400 and sale 22 @3200 on a synthetic one-cost fixture. Verify quantity 78, stock value 187200, revenue 70400, COGS 52800, gross profit 17600 and independently correct journals; default prices unchanged. Source of posting belongs to financial owners.
6. Verify legitimate stock opening/count/adjustment, returns and native/local backup/restore remain operational. Do not delete legacy InventoryItemModal until its edit and every other caller has an accepted replacement or explicit retirement.
7. Execute Browser E2E and authorized installed Android API30/API36 with native SQLite evidence and independent acceptance. A compiled owner patch alone is not product closure.

## ARCH/issue dispositions
- Original ARCH source oracle: UNRESOLVED, contract owner review required.
- Master item shortcut integration: NOT_APPLIED_TO_PROTOTYPE; AUDIT-02 owner owns actual fix.
- Source stage helper: IMPLEMENTED_AND_UNIT_TESTED if CI passes, but not runtime wired.
- Finance/DB/Hybrid/release: UNCHANGED. No new duplicate claim and no global permanent closure change.
- AUDIT-06 needs to reconcile PR20/30/59 SHAs before product signoff; production NO-GO.

Agent ChatGPT GPT-6; conversation UNVERIFIED; role AUDIT-01; Asia/Aden 2026-12-13. No merge, signing, deployment or publication.
