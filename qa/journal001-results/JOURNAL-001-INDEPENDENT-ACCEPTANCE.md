# JOURNAL-001 — Independent posting and settlement acceptance
Application source: 7bbc553463d089e9a20841448ead077b9b8c2f5a
Executed QA source: 2069f97f22aa592e09d7da49df6480b816dbed57
Evidence branch: evidence/gpt-journal001-final-20261212-2139
PR #20 head at final check: 7bbc553463d089e9a20841448ead077b9b8c2f5a
Original registry contract: docs/audits/DEFECT-REGISTRY.md; complete cross-platform cash/credit sale/purchase, discount, tax, partial payment, multi-currency FX, void/reversal, zero posting variance. Status CI_VERIFIED, not CLOSED.
Final run: https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49012056452
First focused run 49011776940 (3 web + 2 native) was extended by two new diagnostics; do not sum overlapping runs.
Final executed result: Web/Server SQLite 4/4 PASS; Flutter FFI/native protocol 3/3 PASS; zero failures in final workflow. Native protocol handler uses actual repository services, but test wiring is not installed Android WebView.
Raw row records: 23; repeated checks after reopen are not distinct journals. All expected vs actual tuples equal: true. Raw outputs include account identity, system posting role where applicable, debit/credit integer amounts, currency, source document and journal identity.
Artifacts: [{"id":16633171537,"name":"journal-native-exact-raw","digest":"sha256:05214a6be0b33248019a8f0e4d12bc9c60554f7cf950a3c4cf902b3eb5286dfb","expired":false},{"id":16632722627,"name":"journal-web-exact-raw","digest":"sha256:c00b52d48abd858a389466a774d401e4b391367ce72fa9cc57df2aee1e3948c4","expired":false}]
Independent evidence: synthetic data only, no production file changes. Existing accepted tests not modified. Commands: node --experimental-strip-types --test qa/journal001/exact-postings.test.mjs; flutter test test/independent_journal001_exact_test.dart --reporter expanded.
## Required unresolved gaps
1. Realized FX: invoice 100 USD @ 3.75 and later receipt 100 USD @ 4.00, conditional base-currency difference 2500 minor units. Actual Web service explicitly rejects originalInvoiceId on a voucher (server/sqliteDb.ts:2973–2976), independent receipt succeeds but original_invoice_id=null. Transfer conversion is not realized FX. No new accounting policy authorized.
2. Native LocalInvoiceRoles.resolve and LocalDocumentCommands.post explicitly reject exchangeRate != 1 or nonzero paidAmount; open fiscal period diagnostic proves rejection separately from fiscal lock, valid USD invoice at rate 1 is positive control. Rejection does not fulfill positive settlement requirement. Independent vouchers are not proof of invoice-specific allocation.
3. Multiple payments to same invoice: current tested Web embedded partial voucher covers distinct invoices, Native receipts are separate. Need agreed contract for later allocations, FX provenance, linked reversals, overpayment and idempotency.
4. Installed Android Hybrid accounting E2E remains unverified in this assignment. Existing run 49007844825 was an Android Home test, application-identical QA-only descendant; both API 30 and 36 jobs failed during evidence collection because /bin/sh did not expand emulator-apk/{SHA256SUMS,source.sha}. Do not classify this as JOURNAL product failure or as journal acceptance. Coordinate existing Android owner; do not duplicate active emulator work.
5. Native/Web tests cover specified scenarios partially, not all original operations. No independent closure proposal until every required original condition passes on eligible source. Previous FISC-001 controls unchanged.
## Decision
JOURNAL-001 = PARTIAL / NOT CLOSED. Current scoped independent QA passes; original realized FX and invoice allocation requirements remain not accepted. Production NO-GO. No merge/signing/deployment or registry modification.
## Handoff
Financial implementation owner: reconcile the exact reproduction fixture in qa/journal001/exact-postings.test.mjs and native open-period diagnostic, determine original authorized contract; implement only approved missing functionality with failing-before and passing-after evidence. Do not remove explicit rejection or weaken financial invariants merely to pass tests. Independently revalidate returned correction on the exact integrated SHA. Android QA owner: complete actual installed Hybrid matrix on eligible source.
Agent: ChatGPT GPT-6.2 | Conversation: UNVERIFIED | Role: JOURNAL independent QA | Project: NASQO-PRO-ERP | 2026-12-12 Asia/Aden.
