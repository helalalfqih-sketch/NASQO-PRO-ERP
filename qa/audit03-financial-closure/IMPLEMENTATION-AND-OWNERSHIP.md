# AUDIT-03 financial correction — implementation and acceptance boundary

Authorization: user's IAIL V2.1 financial execution. Product baseline PR59 f5bae7667f943ae6325052f69b1be2c30acaf3f8, preserving Dot. This is an isolated provisional engineering baseline, NOT an AUDIT-06 approved integrated release. Source-parent/evidence merge 07cbb8cd34fa610e37ec07fa61d017cdc6e85587 remains untouched. PR20/canonical instructions c3ff7bc71eadd335ff47048745d1e2c2b4549046 are separate. PR60 proposed contracts are NOT policy approval.

## Scope and sequence
1. Preserve accepted posting/currency/price controls. Reproduce dated failures and unavailable-summary errors against the unchanged source. Create independent integer oracle before correction.
2. Implement read-only historical proof using dated original recorded base units, item allocations and source-linked individual inventory/COGS journal legs. Return unavailable rather than invent missing evidence. No posting or schema changes.
3. Correct existing summary helper so an explicit unavailable marker cannot resurrect a stale estimate. Preserve legitimate zero and currency scope.
4. Run own tests and original financial regressions. Evaluate the shared report connection ONLY in reversible staging with exact source hash; restore the file regardless of results. Review original historical compatibility, not only new tests.
5. Submit draft and exact source-bound evidence to AUDIT-06; never self-close registry or publish.

Exclusive new source: server/historicalInventoryValuation.ts. Finance-only existing helper: src/utils/balanceSheetInventoryEstimate.ts. New tests: tests/audit03-*. Own QA directory/workflow only. Shared server/sqliteDb.ts is byte-unchanged. Prototype, Flutter, migrations/backup, Hybrid, signing/runtime locks and registry unchanged. Whole-file writer and integrated baseline confirmation requested in Issue56, NOT received.

## Actual local evidence (Node 22.16.0, synthetic SQLite)
- Initial red: 3 historical scenarios and 2 unavailable-summary assertions failed; 1 unrelated zero/currency control passed. These scenarios are reconstructed from Dot's written handoff, not claimed to be byte-identical original private fixtures.
- Summary corrected: new3 + original4 = 7/7 PASS.
- Service/oracle suite extended to 34 tests (30 historical provenance/COGS, 3 summary, 1 independent financial oracle).
- Reversible shared integration focused run: 45/45 PASS (includes 7 preserved tests), no skips.
- Current source broader financial regressions: 145/145 PASS.
- Experimental connection broader regressions: 144/145, 1 FAIL: original unified-sqlite.test.ts case 7 (period opening-balance report), because whole-report rejection prevents a legitimate historical report. Original assertion preserved. Patch NOT APPLIED and NOT INTEGRATION READY. A nullable/unavailable per-row consumer/export contract and broader source reconstruction need owner-coordinated implementation before activation. Do not restore the fabricated current-cost fallback merely to turn this test green.
- On the actual unpatched product route, the 3 historical report defects remain reproducible. The new helper is not a claim of integrated repair.
- Exact 100@2400 purchase / 22@3200 sale oracle: purchase240000, revenue70400, COGS52800, quantity78, inventory187200, grossprofit17600. Individual source-linked postings, unchanged2500/3500 catalog defaults, integrity, foreign keys and database reopen verified. This validates existing posting behavior; do not claim the new reader fixed a previously failing posting engine.

## Remaining implementation and acceptance
ACC-001/ACC-002/INV-001/JOURNAL-001 all remain NOT CLOSED; no independent reviewer has accepted this work. Unknown historical opening/count/transfer/legacy evidence returns unavailable and is preserved, not reconstructed speculatively. Full application summaries/exports and mixed ownership report integration are unfinished. Native independent purchase-default storage/projection/restart remains unimplemented here; populated Web purchase-default restore guards MUST remain intact pending AUDIT-04 compatibility. Installed Android and Hybrid journeys belong to AUDIT-05; no device or signed-upgrade proof is implied by host tests. Unsupported FX/allocation/manufacturing policies require qualified approval, not removing guards.

The CI workflow reports owned Web implementation, current/staged report failures, and native host regressions separately. The staged gate intentionally keeps real unresolved failures visible; its failure is not waived. Read actual run artifacts for exact Node24/Flutter results; the local counts above are not claimed as remote results.

Agent: ChatGPT GPT-6 Astra Pro | Conversation: UNVERIFIED | Role: AUDIT-03 financial implementation | 2026-12-13 Asia/Aden | Production NO-GO.
