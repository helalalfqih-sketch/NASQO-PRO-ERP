# Independent technical review — current owner historical report

**Decision: REQUEST_CHANGES. Integration and full INV-001 acceptance: NO-GO.**
This is a non-implementing technical review, not qualified external accounting approval or registry closure.

## Exact reviewed source and the superseded proposal

The current owner source reviewed and executed is PR65 commit `ecd29b13e84595a21c62178cef2307c9777d2db5`, following actual implementation `b4e68417b4844ba3bc50866b5c5e7b85ab88ee63` and tested head `de541309a487524719047cc6ec2700b36a40a0d8`. Source identities are recorded in `owner-ecd-source-blobs.json`.

| Object | Current reviewed Git blob |
|---|---|
| server/sqliteDb.ts | `1b95bf39886dab445e4515345a8d739ef4e2f3bd` |
| server/historicalInventoryValuation.ts | `7a21f8225c8859de1ec327da0b8fbc399c7492b2` |
| server/historicalInventoryReport.ts | `0f3655d0e8280580a600d2a43be321f7ba43c54f` |
| Original tests/unified-sqlite.test.ts | `dadd3292f3b77c8b7d8a8656bd9b664d634868c1` |
| Owner V71/V72 operational tests | `9406837e600b8b7df5895e581e8390e6f62c9ef5` |

Source: [PR65 exact report](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/ecd29b13e84595a21c62178cef2307c9777d2db5/server/sqliteDb.ts), [exact projection](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/ecd29b13e84595a21c62178cef2307c9777d2db5/server/historicalInventoryReport.ts).

The earlier `REPORT-PROPOSAL-REVIEW.md/json` concerns a different, unintegrated root proposal with sqliteDb blob `55a6c9db52433e63b7fd62842bacb9fcb853c4d6`. Preserve that record as historical. Its null-versus-800 case7 failure and BEGIN IMMEDIATE lock regression are **not current-owner failures**. This review supersedes those findings only for the newly reviewed owner source. Root's frozen PR79 candidate still retains original sqliteDb `28af21e830de86e2c09845570f0ee24574f7b8c7`; neither report source was imported into it.

## RPT-OWNER-01 — P0: a mixed database snapshot can be certified as verified

The current report performs legacy quantity/revenue queries and then several historical source/cost queries without a transaction covering the entire read. A deterministic independent test schedules real, valid postings on a second SQLite connection between those phases. It does not mock query results or change product source.

The initial posted purchase is one unit at 10. Between the legacy and proof reads, the second connection posts a purchase of one unit at 30 and a sale of one unit at 40, all within the requested reporting period. Current quantity returns to one unit, so the existing quantity equality guard cannot detect the inconsistent snapshot.

| State | Actual remaining value | Actual profit | Sales total |
|---|---:|---:|---:|
| Before the second connection commits | 10 | 0 | 0 |
| After both valid postings commit | 20 | 20 | 40 |
| Current report result, marked verified | 20 | **-20** | **0** |
| Same source under a caller-held deferred transaction | 10 | 0 | 0 |

The current result matches neither committed state. On **both** de541 and latest ecd29 the regression file reports **1 PASS / 1 FAIL**, exit **1**: the unprotected report fails, while the caller-held deferred read control passes. It is not a stress benchmark; it is a controlled reproducible interleaving demonstrating the actual race.

Required correction by AUDIT-03: a single read snapshot must cover legacy rows/revenue, all historical proof queries and projection. It must preserve an existing caller transaction, end only the transaction it owns, and clean up after exceptions. It must not reserve the write slot through BEGIN IMMEDIATE. Keep the successful read-under-another-writer control and the original compatibility tests.

Test-only handoff: `OWNER-READ-SNAPSHOT-TEST-ONLY.patch` adds only `tests/audit03-report-read-snapshot.test.mjs`. It was derived from the independently executed regression with only the import path changed to the existing owner fixture. `git apply --check` succeeds against ecd29. It contains no product implementation and grants no file ownership or accounting approval. SHA-256: `0c3e881154c399a14b64afb338ea185d5577a81ce080e394616b7461a5389fa7`.

Raw current result: `owner-ecd-snapshot-consistency.tap`; executable diagnostic: `owner-pr65-snapshot-consistency.test.mjs`.

## RPT-OWNER-02 — P0: current consumers still present compatibility numbers without the new authoritative contract

The new API separates `actualUnitCost`, `actualRemainingValue` and `actualProfit` from compatibility numbers. Missing proof yields null actual values, a reason and `valuationBasis: legacy_estimate`; `historicalValuation` contains incomplete nullable actual aggregates. This is a useful and truthful API distinction.

However, existing screens, detail rows and exports do not consume any of those new fields or status flags. A source search of current `src` and `flutter_app/lib` found no use of `actualRemainingValue`, `actualUnitCost`, `actualProfit`, `historicalValuation`, `legacyNumericFieldsAreEstimates` or `valuationBasis`. The consumers remain unchanged from the earlier baseline.

- `src/Prototype.tsx` exports legacy `remainingValue` and `profit`, recomputes totals from them, and uses its older `costUnverified` / `estimatedRemainingValue` flags for presentation. The new proof status is not mapped to these older flags.
- `src/components/StockItemMovementDetail.tsx` uses the legacy cost/value numbers and retains current-average fallback.
- `src/firebase.ts` and `src/hybrid/serviceAdapter.ts` declare only the legacy numeric monetary contract.

The independently mounted HTTP test demonstrates the distinction: a valid source-linked row has actual value 10, a legitimate zero row has actual zero, and an unsupported synthetic history row has **actual null** while its old numeric estimate is **30**. The authoritative aggregate is null, while the old top-level total is **40**. This result is useful schema evidence. It does **not** demonstrate that a rendered screen or exported document correctly distinguishes those values.

Do not describe the new API actual fields themselves as fabricated costs; they are explicitly unavailable. The unresolved behavior is that supported consumers still select compatibility numbers and omit the new distinction. Passing old numeric assertions alone is not approval to treat an estimate as a dated carrying value.

Required resolution: AUDIT-02/04/05 must agree the actual-versus-estimate contract and adopt it across types, summaries, scoped currency totals, detail views and every export. Missing actual value must stay explicit, legitimate zero must stay zero, and displayed estimates must be separately labeled. Produce real rendered Web and applicable native/installed evidence. The [single-writer assignment](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7673642582) explicitly requires that coordination. The [owner handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7674555906) itself records consumer approval and integration as pending.

## Current independent and CI evidence

| Evidence | Exact source | Observed result |
|---|---|---|
| Independent mounted HTTP schema diagnostics, verified/zero/unavailable/later-purchase/sold-out/reopen | ecd29 | 4/4 PASS, exit 0 |
| Unchanged original unified SQLite suite, including case7 | ecd29 | 8/8 PASS, exit 0 |
| Real second connection already holds a write reservation; report reads committed data | ecd29 | PASS; integrity ok, no FK errors |
| Deterministic whole-report snapshot regression and deferred caller control | ecd29 | 1 PASS / 1 FAIL, exit 1 |
| Owner exact-head CI | ecd29 | 2/2 jobs SUCCESS, raw logs independently retrieved |
| Owner operational function tests | ecd29 CI | baseline 1 PASS / 8 FAIL; candidate 9/9 PASS |
| Currency conflict diagnostic on immediately preceding de541 projector | ecd29 CI before control | 0 PASS / 1 FAIL; candidate case included in 9/9 |
| Owned historical/source suites | ecd29 CI | 61/61 PASS |
| Optional report tests | ecd29 CI | 5/5 PASS |
| Original financial regressions, including unchanged legacy report | ecd29 CI | 145/145 PASS |
| Deep posting tests | ecd29 CI | 54/54 PASS |
| Native SQLite host tests | ecd29 CI | 36/36 PASS; no installed Android claim |
| TypeScript client/server, runtime 28, Web/Hybrid build | ecd29 CI | Successful commands and job results |

Current CI: [run 49125673945](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125673945), [Web job 151116753016](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125673945/job/151116753016), [native host job 151116753224](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125673945/job/151116753224). Artifacts: [16681007485](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125673945/artifacts/16681007485), [16681091510](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125673945/artifacts/16681091510). We inspected decoded raw job logs, not downloaded binary artifact contents. Saved logs are `owner-ecd-web-ci.log` and `owner-ecd-native-host-ci.log`.

The owner's nine operational tests invoke the active report function; our separate four diagnostics exercise the real mounted HTTP route. These are distinct evidence classes. The earlier de541 run49124406876 remains historical, with its own saved logs; do not use it as exact-head evidence for ecd29.

## Safe reuse and original-contract limits

Retain source-linked dated valuation, nullable actual fields and reasons, legitimate zero handling, separate currency completeness, unchanged original assertions, the new selected-currency conflict protection, and the real-source COGS cases. The latest owner code fixes the old all-or-nothing compatibility failure without weakening the original test. It also avoids the root proposal's writer-lock regression.

These useful changes do not yet cover all original historical openings, transfers, counts, return/reversal combinations, report consumers or installed Android behavior. Dated cost/avg are the implemented activation scope; no-cutoff and comparative last-price behavior are distinct. The item-specific missing last-purchase check does not establish every last-price consumer contract. Qualified policy questions and full ACC/JOURNAL matrices remain separate.

Current formal PR65 review API returned no submitted reviews at observation; comments and artifacts can still contain scoped reviews. No full external accounting approval or permanent closure authorization was found. The authorized writer remains AUDIT-03 on isolated PR65; only AUDIT-06 reconciles PR68. This reviewer changed no product source or original tests, performed no remote write, and used only disposable synthetic databases.

