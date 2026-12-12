# Independent financial acceptance of PR 15

**PASS for `1d78e041eec786b449e275a36b1e1bdc8b44d818`.** The remote pull request head matched this commit before and after review. The isolated copy matched the server Git blob `820783474425e2dbbc03713712856301060180f6` and the shared report Git blob `d62d686ecc3e3341b9add96516c52d5772511e8a`.

| Independent local execution on the accepted commit | Result |
| --- | --- |
| Three frozen peer oracles | 19/19 passed |
| Original financial reconciliation and historical compatibility suites | 21/21 and 13/13 passed |
| Historical journal controls using two actual earlier writers | 4/4 scenarios satisfied the oracle |
| Committed historical boundary and trial-currency tests | 12/12 and 1/1 passed |
| Additional dated trial-balance control | Passed |
| Six financial suites run directly with Node 24.22.3 | 28/28 passed |

A legitimate first return on the historical sale left five units valued at 5000 minor units. It created one document and one balanced journal, including inventory debit and COGS credit of 1000 each. A further return against a previously exhausted sale left four units valued at 4000 and created zero documents or journals. Database integrity and foreign-key checks passed across the four scenarios.

The authentic pre-column sale reversal restored 247 minor units to stock and credited 247 to COGS. After reopening the database the item had four units valued at 494. The independent scenarios also exercised native first-line allocations, genuinely ambiguous versus uniquely zero residuals, identity and lifecycle checks, partial quantities, recorded prior-writer WAC, contradictory reciprocal amounts and item costs, and preservation of historical rows through restart and JSON restoration. The selected-currency trial balance retained genuine prior-period opening amounts and in-period cross-currency turnover while excluding foreign-only, out-of-period, draft and deleted activity in the control.

The exact-head GitHub financial job verified the hashes of all three independent oracles. Its candidate passed the 19 frozen cases, 12 strengthened boundaries, the trial-currency gate, the original 13, 21 and 3 case suites, the 15 fifth-cycle tests, the complete 47-test financial matrix, and the explicit ERP control. The frontend and server type checks passed. The comparison jobs reproduced the required failures on older revisions. The local dependency registry returned HTTP 403, so the full dependency-based matrix and type-check evidence comes from GitHub Actions. [Financial job](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48971411986/job/150622880895)

Evidence artifact `16615671885` has SHA-256 `a7442bc5e4dd52d65eafe62cc52a3471d46a69df9ee31de5b96e5698aafd8b1b`. [Download evidence](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48971411986/artifacts/16615671885)

| Frozen oracle | SHA-256 |
| --- | --- |
| financial-review.test.mjs | 7900f2b14636367f109936149772169e3d931262987faf75a25454b239cba05b |
| source-reversal.test.mjs | 26e2bdc379701e1250cf0edf652705ebb67be5cfff6295ef6e227c2ee290e4d1 |
| financial-authority.test.mjs | b31470eb6e49f801b12a6e1091f693cb0774a6ebdb2dbb0796170c295357bc2c |

All independent fixtures contained synthetic transactions. This acceptance covers the documented financial behavior at the identified SHA. Device and release acceptance belong to their respective owners.

Independent GPT technical financial reviewer
