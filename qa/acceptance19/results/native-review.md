# Independent native journal and inventory evidence · PR #15

**Scope** Codex audit_native · «قسم ترحيب المستخدم» · NASQO-PRO-ERP · 12 December 2026, Asia/Aden. I wrote only the isolated acceptance oracle. I did not implement the underlying application changes or operate the CI workflows. No live databases, signing, release or production actions were used.

## Fixed observer and before run

The [QA-only source](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/851d5667e384e1f724cb027e767480106685731a/qa/acceptance19/native_independent_19_test.dart) is pinned at SHA-256 `3ea251b3ad118c1d4341492e61a91f939e05de93624473eeb8475c73caee9cbc`. Each test uses a new temporary directory and the production LocalDatabase singleton wired to SQLite FFI. Rejections must fail with the documented validation errors and leave all 26 application tables unchanged. A matching retry returns successfully with the same preservation requirement. Reopen checks compare complete row contents, enforce foreign keys, inspect SQLite integrity and reject nonpositive or unbalanced journals. The tests use the native commands directly. Existing Android Debug UI and Bridge coverage remains separate.

[Application baseline b1a0ee49db25993a79b18cfcde04da79216b1d27](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/b1a0ee49db25993a79b18cfcde04da79216b1d27) · [workflow 48987021988, job 150672739682](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48987021988/job/150672739682) · [archive 16621294985](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48987021988/artifacts/16621294985) · ZIP SHA-256 `c39945c043621c420e1c888e20fdd2d3b655959fbeb33495ce9755b835cb23e4`.

I verified the GitHub run, job, ZIP digest and CRCs, application source marker, observer hash, Flutter version 3.29.3, exit 1 and raw test identities. All 13 visible cases executed. Five passed, seven failed assertions, one raised an unexpected error, none skipped. The failures reproduce on synthetic inputs.

| Boundary | Before | Verified cause or observation |
| --- | --- | --- |
| Linked return carrying a different account, currency, zero exchange rate or a paid amount | 4 failures | Each returned the new document ID. [Native return dispatch](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/b1a0ee49db25993a79b18cfcde04da79216b1d27/flutter_app/lib/services/stock_invoice_commands.dart#L79-L103) forwarded the source ID and quantities before validating the conflicting fields. React usually supplies the matching account, so these probe direct command input integrity. |
| Unsupported amount precision | 1 failure | 1.000000001 was accepted by [the minor-unit tolerance](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/b1a0ee49db25993a79b18cfcde04da79216b1d27/flutter_app/lib/services/local_document_commands.dart#L15-L26). |
| Unsupported quantity precision | 1 failure | 1.000000001 units was rounded into a valid stock tick [before posting](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/b1a0ee49db25993a79b18cfcde04da79216b1d27/flutter_app/lib/services/stock_quantity.dart#L8-L15). |
| Historical half cent | 1 failure | The last unit at 1.005 had before_value 100, expected 101. [Binary multiplication before rounding](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/b1a0ee49db25993a79b18cfcde04da79216b1d27/flutter_app/lib/services/stock_invoice_commands.dart#L37-L46) lost one minor unit. |
| Historical deficit | 1 error | The purchase threw Invalid stock balance [at line 200](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/b1a0ee49db25993a79b18cfcde04da79216b1d27/flutter_app/lib/services/stock_invoice_commands.dart#L192-L200). A deficit of 10,000,000 at 999 plus a receipt of 0.125 at 100 has exact target −998,999,987,512.5 minor. Independent decimal half-away rounding yields −998,999,987,513. The intermediate product 9,989,999,875,125,000,000,000 exceeds signed 64-bit range. Simulated wrapping yields a positive target of 813,541,283 minor for negative stock. |
| Valid common sequence | PASS | All six journals persisted, linked returns were idempotent and excessive cumulative returns failed atomically. |
| Purchase return after repricing | PASS on Android | 1 × 10 and 1 × 20 then return the first unit. The remaining asset, book quantity and average are 2,000 minor, one and 20.00. The separate Web baseline retained only 1,500 minor while its GL retained 2,000. |
| Currencies and unsupported fields | PASS for safe rejection | USD 201 minor debit and credit, zero SAR postings. Unsupported exchange rates, mismatched account currency, embedded paid amount and unsupported free reversal metadata were rejected. |
| One-time physical opening | PASS | The app validated the imported source identity, rolled back a bad second batch row and replayed a valid batch without change. The count superseded the historical 97, posting 2.5 units worth 301 minor plus a zero-count line. A one-unit sale left 181 minor. The final 1.5-unit sale reduced stock to zero with COGS 301, no duplicated movements and unchanged historical rows. |
| Numeric upper bound | PASS | Nonfinite and invalid amounts, oversized quantity and monetary product, and a journal total one above 2^53−1 were rejected with no persisted difference. |

## Common SAR reconciliation

The Web reviewer and I agreed this independent sequence before execution. I checked the Android raw COMMON-SAR event and summed each side independently.

| Document | Debit = credit, minor | Closing inventory, minor |
| --- | ---: | ---: |
| Buy 3 at 10 on credit | 3,000 | 3,000 |
| Sell 3 at 20 on credit, including COGS | 9,000 | 0 |
| Receive 17.25 by separate voucher | 1,725 | 0 |
| Pay vendor 8.75 by separate voucher | 875 | 0 |
| Return 1 sold unit at historical cost 10 | 3,000 | 1,000 |
| Return 1 purchased unit at 10 | 1,000 | 0 |

Total debit and credit were 18,600 minor each. Net debit and credit were 5,125 each. The final account vector in both observers was customer +2,275, vendor −1,125, cash +850, COGS +2,000, inventory 0 and sales −4,000. Both quantity and average cost returned to zero. These vouchers settle the customer and vendor balances separately. The native contract does not allocate a partial paidAmount on the invoice.

## Scope limits

The native contract supports same-currency posting at rate one, linked stock returns and one-time legacy opening counts. Rejection of unsupported input does not prove realized FX accounting, credit allocation to an individual document, general journal voids or a recurring count/adjustment engine. This probe does not certify the separate experimental LocalDatabase.createSaleAtomic method, which has no production call sites in b1a0ee4. It does not grant overall production or merge approval.
