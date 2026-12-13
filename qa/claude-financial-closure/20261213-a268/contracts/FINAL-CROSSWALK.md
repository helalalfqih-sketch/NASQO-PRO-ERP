# Current contract and ownership crosswalk — 13 December 2026

**Registry closure remains 9/28 overall and 0/4 financial.** Two scoped technical corrections are accepted: the exact owner report snapshot correction and the isolated Web carrying proposal. Neither establishes integrated or qualified financial acceptance.

This existing crosswalk now reflects the 18:51 Asia/Aden review checkpoint and supersedes its earlier live-source statements. Historical findings remain source-labeled in the companion JSON and original review artifacts. Reviewer `/root/contracts_reconciliation` changed only QA records and independently executed controls in detached source; no product, original test, remote, registry or external discussion was changed by this reviewer.

## Current immutable identities

| Workstream | Observed identity | Current interpretation |
| --- | --- | --- |
| Authoritative registry | Commit `2b3ed1c6c7a8fd685e274e93667f3c8b487dc4b5`; current file blob `f575aa4dbc4e4d3917f47f59d6bc2f54c21ea560` | 9 CLOSED, 4 CI_VERIFIED, 2 IN_PROGRESS, 13 BLOCKED; 28 total. Current branch file independently re-fetched unchanged. |
| Integration PR68 | `8b42701ddabc98d58629f513f4abd4f27f080950` | V6.4 draft; current workflow has 15 required jobs. |
| Integration report source | `1b95bf39886dab445e4515345a8d739ef4e2f3bd` | Prior owner report; latest snapshot adoption is not yet incorporated. |
| Financial owner PR65 | `16b75afa6fbcabb6f34e9cd274534646576f27f4` | Exact primary and optional snapshot correction independently ACCEPTED in scope. |
| Owner report source | `cbd6f8faadee150cedff6888cc7a72c488b07443` | Current correct deferred snapshot implementation; old ecd race is historical. |
| Native owner PR66 | `39cc0abd982e1989b3ef867725f21fdd3533f09e` | Native owner advanced; do not overwrite with old C1-based proposal. |
| Native database / automatic baseline | `a54364cdfbe2c71484a726cbbd347f8da534e102` / `b20513390834f2d5b75a9019f2a30de1230d00f5` | Database differs from C1's63f575; baseline helper unchanged. Source identities verified, native behavior not approved here. |
| Frozen PR79 product | Remote `5169a46398d977a18ed88e0c238357482873f7ca`; local `c110e16ec20fb8d8a180c9117fc1ebddd3276796` | Same verified tree `8218bf80e452f55abebbaadd48ef59a6563d6d0e`; committed C1 remains DO_NOT_INTEGRATE after WAC summary regression. |
| Frozen Web carrying proposal | Patch SHA256 `5169d905c21b83813e4499758e53437353b74fe8894e071e4bbe1f503ffd8956` on5169 | Scoped technical ACCEPT; not a new integrated product SHA. |
| Published carrying evidence | `8398e838d3266b51e431b6b9f138be07da15873e` | QA evidence publication, not product integration or closure. |

Direct references: [registry](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b3ed1c6c7a8fd685e274e93667f3c8b487dc4b5/docs/audits/DEFECT-REGISTRY.md), [PR68](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68), [PR65](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65), [PR66](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/66), [PR79](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/79), [published scoped Web review](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/8398e838d3266b51e431b6b9f138be07da15873e/qa/claude-financial-closure/20261213-a268/independent-review/WEB-CARRYING-REVIEW.md).

## Current decisions and observed execution

| Evidence | Exact scope/source | Result and limit |
| --- | --- | --- |
| Independent owner snapshot adoption | PR65 16b75 / cbd6f8 | **20/20**: original race2, lifecycle5, optional/HTTP/WAL5 and original unified8; separate reviewer mounted HTTP **4/4**. ACCEPT primary+optional snapshots only. |
| Raw current owner CI |16b75, [49129060853](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49129060853) | **3/3 jobs SUCCESS**, all raw logs retrieved/read; original rendered OP17/18+journal3, native host36 and original financial/restore suites pass. No installed native or full-contract approval inferred. |
| Earlier same-product owner CI |9817a0b, [49128719790](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49128719790) |2/2 successful; historical earlier run, not latest exact HEAD. |
| Independent frozen Web carrying review | Five exact blobs in WEB-CARRYING-REVIEW | **58/58** money controls + **3/3** independent actual HTTP/reopen/marker/signed/backup controls; source stable, original test prefix unchanged. Scoped ACCEPT; owner integration still blocked. |
| Author-run carrying recovery | Same frozen proposal | Raw records inspected: **339/339** financial + **32/32** related host, Web/Hybrid builds pass. These are not additional independently repeated suites. |
| Historical local C1 run | c110 / remote5169 same tree | **331/331** PASS; source/log linkage independently verified. Later WAC failure limits acceptance despite that green scoped run. |
| PR79 original full CI |5169, [49125125956](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49125125956) | **Terminal:9 successful,2 failed,1 cancelled**. Original-1 and operational failures remain. No full-CI success. |
| Current integration CI |8b427, [49126024304](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/49126024304) | **14 successful /15 required;1 running** at observation. The running independent job already has a failed original standalone-oracle step. Not a green matrix. |
| Native carrying proposal | C1-based isolated proposal | **BLOCKED / NOT_TESTED**; eligibility/provenance/query-count and expanded ownership/reconciliation remain. No Dart/device execution attributed to reviewer. |

Full commands, raw TAP/log SHA256 values and source preservation are in the existing `OWNER-REPORT-REVIEW.json` and `WEB-CARRYING-REVIEW.json`. Exact original race handoff and lifecycle bytes were preserved. Removing only the newly added optional wrapper from current owner source reconstructs accepted primary blob8fc6be2 exactly.

## Ownership boundaries

| Shared scope | Existing responsible owner | Required next boundary |
| --- | --- | --- |
| Whole `server/sqliteDb.ts` on PR65 | AUDIT03, scoped report assignment | Preserve current cbd6f8. Reconcile carrying projection hunks only after owner agreement; do not replace with old C1 whole file. |
| Whole native `local_database.dart` on PR66 | AUDIT04, scoped native correction | Preserve current a54364 source. New carrying scope and baseline-helper work require coordination; previous assignment is not blanket authority. |
| Hybrid adapter/runtime | AUDIT05 existing PR75 workstream | Current integration adapter6032b6; pending PR75 adapter5090af. Reconcile export exclusion with that owner. |
| Actual/estimate report UI, detail and exports | AUDIT02 with financial/native owners | Adopt nullable actual values and approved estimate labeling without zero substitution or mixed-currency claims. |
| Installed Android/runtime evidence | AUDIT05 with AUDIT04 | Eligible exact source, both API30/API36 and protected-state/restart conditions. |
| PR68 integration and final disposition | AUDIT06 and authorized independent process | Selective source reconciliation, all 15 required jobs, original acceptance and qualified financial review. |

References: [mandatory synchronization](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674938146), [AUDIT03 assignment](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7673642582), [AUDIT04 assignment](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/66#issuecomment-7674280317), [AUDIT05 lease](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674863034), [current owner adoption handoff](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7675219854).

The root published and verified the accepted Web proposal's milestone in existing [PR79](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/79#issuecomment-7675282658), [PR65](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7675286799) and [PR68](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7675287044) channels. This reviewer read the handoff and made no external publication.

## Original acceptance remains binding

| Identifier | Official state | Remaining original conditions |
| --- | --- | --- |
| ACC-001 | CI_VERIFIED | All 17 authoritative ingress paths: positive and negative grammar/identity controls, zero unauthorized financial/protected mutation, restart persistence, applicable Web and installed native execution, independent approval. Mapping is complete; full acceptance **0/17**. |
| ACC-002 | CI_VERIFIED | Selective carrying recovery integration, all 10 precision boundaries, exact supported historical values and safe rejection, report/export consistency, supported ordinary/encrypted backups, native/installed transport. Full boundary acceptance **0/10**. |
| INV-001 | CI_VERIFIED | Current owner snapshot correction is scoped accepted; integration remains pending. Complete dated source proof and quantity/value conservation, opening/count/transfer/return/reversal/currency coverage, actual/estimate consumers, native/installed and qualified approval remain. |
| JOURNAL-001 | CI_VERIFIED | Exact individual account/source identities and full supported sale/purchase/payment/tax/discount/FX/reversal/rollback/retry/reopen matrix across platforms; no invented FX/allocation policy; qualified independent approval. |
| CAT-PRICE-001 | Separate Issue50, outside28 | Separate persisted defaults, manual document overrides, unit/currency identity, zero-stock catalog behavior, master/history preservation, native storage/bridge/backup/migration and real UI/device acceptance. PR73 remains a staged owner handoff. |
| FISC-001 | CLOSED | Preserve original period Create/Edit/Post/Reverse and restore protections. Regression evidence does not reopen or weaken its closure. |

The complete source-bound crosswalk is `../coverage/FINANCIAL-COVERAGE-MATRIX.md/json`:17 mapped ingress rows,15PARTIAL+2BLOCKED;10 mapped precision rows,7PARTIAL+3BLOCKED. No 17/17 or 10/10 completion claim. The 331 TAP records map to33 selected test files plus 2 transitively imported modules; no extra tests or suites are invented.

Original references: [acceptance governance](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/4ba1f28759ff8934e9e8a3f1978ee45360aca1b4/docs/erp-governance/REFERENCE-AND-ACCEPTANCE.md), [completeness contract](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/4ba1f28759ff8934e9e8a3f1978ee45360aca1b4/docs/erp-completeness-acceptance.md), [Issue50](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/issues/50).

## Workflow and historical findings

The earlier static workflow ACCEPT applies only to4ba1→C1: original 7 definitions / 12 expanded jobs, commands, matrices, artifacts, failure propagation, permissions and timeouts were preserved. `WORKFLOW-BINDING-REVIEW.json` remains valid for that historical comparison. It does not describe current PR68 as12 jobs.

Current PR68 workflow blob is `9deaba76233b5616cdc8c65a5851b5ed70f9f6f6`, with 15 required jobs. Its live run is not fully green. Original inherited standalone failures are not waived by baseline evidence or additional tests.

Historical source distinctions are retained:

- Old root report proposal: null-versus800 case7 and BEGIN IMMEDIATE contention failures; superseded experiment, never current-owner proof.
- Old ecd owner: real mixed-snapshot1PASS/1FAIL; now corrected and scoped accepted on16b75.
- Primary-only proposal8fc6be2: accepted in isolation, then adopted exactly and extended by the owner.
- C1 precision: earlier scoped approval reopened after valid WAC failure; committed C1 remains rejected.
- Frozen carrying recovery: current scoped technical ACCEPT, published as QA evidence only; no owner-integrated product SHA.
- PR66 old63f575 database: superseded by current owner a54364; future native work must preserve it.

The machine-readable current state is in `FINAL-CROSSWALK.json` and `LATEST-LIVE-OBSERVATIONS.json`. Historical records are explicitly nested and source-labeled. No part of this review grants new file ownership, official financial closure, main merge, signing or release approval.
