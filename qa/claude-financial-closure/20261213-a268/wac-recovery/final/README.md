# Frozen WAC report recovery proposal

Status: **local validation passed; uncommitted proposal, pending owner coordination and independent acceptance**. Product edits are frozen. This directory is evidence and review material, not an integration into PR68 or the canonical accounting owner's branch.

## Exact source

The disposable worktree is `/workspace/scratch/a268f0e4556b/nasqo-wac-recovery`, based on remote commit `5169a46398d977a18ed88e0c238357482873f7ca`. Its base tree is `8218bf80e452f55abebbaadd48ef59a6563d6d0e`, identical to the earlier local commit `c110e16ec20fb8d8a180c9117fc1ebddd3276796`. Those are different commits; only their source trees are equivalent.

The tested proposal is the base **plus** `final-proposal.patch`, SHA256 `5169d905c21b83813e4499758e53437353b74fe8894e071e4bbe1f503ffd8956`. There is no new proposal commit or remote CI result in this evidence.

| Changed file | Frozen Git blob |
| --- | --- |
| `server/sqliteDb.ts` | `3ac2e38f7be1a86bbef64e5af6e0978fcf3a1f11` |
| `src/accounting.ts` | `a650ca386bea4237c2d6ebea5826afc88c6d1435` |
| `src/types.ts` | `53e0feef58d86453411c67f4494fa26a0b02ab09` |
| `src/hybrid/serviceAdapter.ts` | `b6bc7816560d591704e693361568ef9fc1480a1f` |
| `tests/money-math-boundaries.test.mjs` | `3b80107e084c694139a31775a4524b80ac49e1c0` |

`FROZEN-SOURCE.json` also contains SHA256 and byte size for every changed file. `review-files/` contains the complete frozen files. Source hashes were checked before and after the final validation runs. The original test-file prefix and the entire original catalog update/import mutation methods were verified byte-for-byte against the base. `DIFF-STATUS.txt` records the five changed files; no native database, schema, signing, package, workflow, or shared UI file is changed by this proposal.

## Reproduced defect and independent expected result

The existing original-browser fixture in `tests/reference-current-contracts.ts`, `verifyOP17`, creates QA East stock with an opening quantity of 10 at cost 100, then posts a purchase of 3 at price 150. The independent result is quantity **13**, carrying value **1,450**, and stored `valuation_minor` **145000**.

The existing writer stores the derived average cost as `111.53846153846153`. Treating that displayed decimal quotient as an exact source and multiplying by 13 produces `1449.99999999999989`; the strict numeric summary rejects it. The CI trace failed while opening the inventory movement report, before its expected HTTP request.

The new regression performs those actual stock and invoice operations, checks the persisted row, then calls the summary using the real workspace bundle. On the unmodified product tree it fails with the same `RangeError`. The original local reproduction is retained in `../before.tap` (50 pass, one new failure, no skips). The broader initial proposal baseline is `../proposal-before.tap` (50 pass, four new failures, no skips). These have different added-test denominators and are not combined.

## Proposed behavior

The optional read-only `carryingValueMinor` projects an approved carrying amount using the existing two-decimal minor-unit contract. On Web, the source is the existing stored `valuation_minor`; the mapper does not parse the opaque `stockRevision`, reconstruct an amount for reporting, or round the saved average cost.

A non-null stored value must be a nonnegative safe integer and agree with the existing supported quantity/cost basis. Consistency recognizes the existing writer quotient or the existing valuation helper's minor-unit tolerance. The helper is used only to check agreement: its fallback is never returned as the authoritative carrying amount.

An invalid or inconsistent existing value yields `carryingValueUnavailable: true` with **no** numeric carrying field. A missing stored value yields neither annotation, retaining the precise historical fallback. This distinction prevents a corrupt known value from being silently replaced by average cost or zero.

The generic mapper does not throw for this new annotation. That matters because existing metadata and currency operations can map a response after committing. Their original success behavior and transaction boundaries are preserved. The financial summary explicitly rejects the unavailable annotation instead. Quantity-unverified exclusion and the existing cost-pending `approvedStockValue` branch retain their precedence.

The shared inventory consumer accepts signed safe minor units because the separately documented native historical contract supports deficits. It uses an inventory-specific helper; the journal helper's nonnegative validation is unchanged. The Web mapper still refuses to project a negative stored Web valuation as approved.

Both Web and Hybrid JSON exports exclude the two read-only annotations. Raw snapshots, backup format, restore validation, schema, and source values retain their existing contracts. The Web exporter uses an internal projection opt-out; a normal HTTP query cannot request that opt-out. The actual safety-backup route preserves an inconsistent source snapshot without approving or changing it.

## Executed validation

| Run | Actual result | Evidence |
| --- | --- | --- |
| Original explicit 33-file financial command, including eight appended tests | **339 pass / 0 fail / 0 skip** | `financial-command.json`, `financial-continuation.tap` |
| Four affected catalog/Hybrid host files | **32 pass / 0 fail / 0 skip**, seven suites | `affected-command.json`, `affected-regression.tap` |
| TypeScript | Exit 0 | `typescript.log` |
| Web build, including existing runtime and public-backup guards | Exit 0 | `web-build.log` |
| Hybrid asset build | Exit 0; 70 files; zero security/offline violations | `hybrid-build.log` |

The focused money suite's 58 passing tests are included in the 339 financial total. They are not additional acceptance cases. The 33 original paths remain explicit and unique in the command record; no missing-test skip or assertion suppression was added. The affected command separately exercises `tests/catalog-without-warehouse.test.ts`, `tests/catalogCosts.test.ts`, `tests/invoiceCatalog.test.ts`, and `tests/hybrid.test.ts`.

The final TAP SHA256 values are:

- Financial: `0e9b83e5fdc43713f15f7d827c853ab9095b68d6e937fd0a7bffd93b45a54a19`.
- Affected catalog/Hybrid host: `eff0612095aa93999aa207d29c6d69cfc4317e4b48abbc8504df2ccb2682efd7`.

### Appended executable evidence

All eight tests are appended to `tests/money-math-boundaries.test.mjs`.

| Exact test name | Evidence and limits |
| --- | --- |
| `inventory summary preserves posted WAC carrying value after database reopen` | Actual opening and purchase persist quantity 13, quotient 111.53846153846153, and 145000 minor units; summary 1450; warehouse isolation; complete snapshot unchanged by reads; integrity/FK checks and reopen. |
| `inventory summary validates recorded carrying units while preserving zero, pending and legacy costs` | Exact totals, legitimate zero, signed native-reference deficit of -999000000000 minor units → -9990000000, unsafe/fractional/nonfinite rejection, unavailable rejection, high-precision historical fallback, pending-cost and unverified precedence. This is a shared-consumer test, not Android execution. |
| `inventory carrying projection marks corrupt stored value unavailable without mutation after reopen` | Invalid types, negative/fractional stored Web minor units, nonzero value at zero quantity, and inconsistent positive value receive the unavailable annotation; summary rejects; raw backups and all tables remain unchanged through reopen. Existing zero, historical precision, minor tolerance, and large quotient controls remain supported. Synthetic stored-basis controls do not constitute new journal evidence. |
| `mounted inventory HTTP transports recorded carrying value and ignores injected read-only inputs after reopen` | Real mounted Express/SQLite routes transport 145000; create/count/catalog/import inputs cannot override either read-only annotation; inventory report returns 1450; GET cannot disable unavailable annotation; a valid currency POST truthfully succeeds with exactly one currency and one audit addition; safety backup and reopen preserve all other data. |
| `inventory carrying projection stays outside backups and cannot authorize exact or legacy restore value` | Neither annotation enters exported metadata; a forged annotation cannot override exact snapshot authority or create a valuation in a legacy collection restore; cost 0.123456789 survives; schema and canonical rows remain unchanged through reopen. |
| `unavailable carrying projection preserves truthful catalog update success and exact intended changes` | Existing metadata operation succeeds with its intended name/timestamp/audit delta, returns unavailable status, and preserves stock, cost, stored value, journal, numbering, and other tables through reopen. |
| `unavailable carrying projection preserves truthful catalog import success and exact intended changes` | Existing import reports one update and one new zero-stock/zero-cost card; financial values and unrelated tables stay unchanged; unavailable status does not turn a committed operation into a false rejection. |
| `Hybrid JSON export strips carrying projections without changing cached or legacy values` | Executes the real TypeScript adapter with a synthetic cached snapshot; strips both annotations from export while preserving the cache and precise old cost. No native transport, native database, or installed device is claimed. |

## Review-driven corrections retained as evidence

The initial strict mapper proposal was superseded. Its new projection could reject a raw backup of an inconsistent record and could throw after unrelated metadata/currency commits. The final design annotates unavailability and keeps the original mutation methods intact. No original test was weakened to accommodate that design.

The independent review's exact prior SQLite source blob, `602a7a56b363677d09cdd57439689841471ff4a2`, is preserved in `reviewed-before-602a7a56/server/sqliteDb.ts`. It was reconstructed from the archived patch against the exact base and verified by its Git blob hash; SHA256 is `6ceef677e9ca92534a759761d06e93ee1bf4397a2d0b0623ef9fd98fa1bdd08b`. `REVIEWED-BEFORE-PROVENANCE.json` records that recovery.

Intermediate raw logs and source patches remain in the parent directory. `../marker-before.tap` contains the six failures against the new annotation/serialization expectations; `../marker-after.tap` has 58 pass and zero failures/skips. An intermediate safety-JSON comparison initially compared SQLite null-prototype records with ordinary parsed JSON objects; it was corrected to exact serialized JSON comparison, preserving every value. That harness failure is retained separately and is not presented as a product defect.

## Remaining acceptance boundaries

This proposal has not been committed, pushed, dispatched, merged, or applied to the frozen failed CI candidate. Shared canonical `server/sqliteDb.ts` remains with its assigned accounting owner. Source-bound independent review and explicit ownership coordination are pending.

The rendered original-browser scenario has not been re-executed on this proposal. The earlier local Chromium installation was blocked; it was not retried. Browser evidence for the earlier candidate remains separate in the main checkout's `browser-review/RESULTS.json`. No trace binaries or generated build assets are included in this source patch.

Native projection eligibility and its signed historical policy are a separate proposal and validation stream. This shared-consumer compatibility test and Hybrid asset build do not establish native host, installed Android, API30/API36, or signed upgrade acceptance. No complete financial ingress coverage, registry closure, release readiness, or production authorization follows from these local results.
