# Phase A operation-specific FX contract — review proposal, not approval
Pinned source: 14a244c3cde055d6b385237d67deacc230451025. Preserve all 143 Flutter tests and five integrated export tests. Do not change or expand posting functionality.

| Operation | Contract | Evidence on pinned source |
|---|---|---|
| Interactive Web financial text | Reject scientific notation and malformed/ambiguous/lossy values | tests/money-math-boundaries.test.mjs, mandatory Web CI 48422446171 |
| New Web ledger/free invoice and cash transfer | Explicit rate below 0.0001 rejected rather than clamped; 0.0001 accepted by ledger; cross-currency transfer requires explicit rate | server/sqliteDb.ts (blob cfd99a8e1b5749cdd4a08ab6401da8f76b89805f), existing tests and prior scoped synthetic invoice probe |
| Web journal | Positive validated rate; small positive rates are not subject to the new ledger/transfer floor | same server source and existing journal projection/legacy tests |
| Web historical import/backup/report | Preserve valid original positive decimal rates including 0.00001 and 0.000001; reject invalid rates at applicable report boundaries; no silent replacement | tests/legacy-http-finance.test.mjs, tests/money-math-boundaries.test.mjs, exact-head CI |
| Web statement conversion | Reject all-currency conversion in export without an approved rate source; preserve separated currency totals | src/utils/reportDocument.ts and evidence commit 4b7eaf3 |
| Native supported new document / stock posting | Rate 1 explicitly or omitted; new non-1 rates unsupported. Stock requires local currency | LocalDocumentCommands and StockInvoiceCommands; real API30/36 rejection evidence 48422806256 |
| Native currency master | Finite positive rates within existing maximum 1e9; rate 0.00001 retained | LocalMasterCatalog.saveCurrency; native_financial_boundary_test.dart |
| Native historical report/restore | Finite positive rate and exact report decimals, retain 0.00001 and historical precision; explicit zero/negative/nonfinite invalid | native_financial_boundary_test.dart, native_report_replacement_evidence_test.dart, native_exact_report_output_test.dart; Flutter 143/143 at 14a244c |

Interpretation: different operations and platforms intentionally have different supported posting scopes. Existing restrictions do not define a universal minimum exchange rate. Historical values and local-currency posting remain distinct. No production data change, no new multi-currency Android functionality, no policy change. Cross-platform contractual acceptance requires independent QA and authorized owner confirmation. This document does not itself close ACC-001 or ACC-002. Device acceptance of document output is separate.
