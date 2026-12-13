# Independent review — frozen Web carrying-value recovery

## Decision and scope

**Technical ACCEPT for the exact isolated Web proposal below. Integration remains BLOCKED.** This decision covers the read-only current carrying projection, its exact summary consumer, backup exclusion and the append-only controls. It is not native runtime acceptance, historical valuation proof, full financial contract acceptance or a qualified external accountant's decision. Financial closure remains **0/4**.

The reviewer did not implement or modify product source or original tests. The author is `/root/precision_boundaries`; reviewer `/root/contracts_reconciliation`. Reviewed target: `/workspace/scratch/a268f0e4556b/nasqo-wac-recovery`, uncommitted proposal on remote C1 `5169a46398d977a18ed88e0c238357482873f7ca`. Local C1 `c110e16ec20fb8d8a180c9117fc1ebddd3276796` has identical tree `8218bf80e452f55abebbaadd48ef59a6563d6d0e`.

| Frozen file | Independently recomputed Git blob |
| --- | --- |
| `server/sqliteDb.ts` | `3ac2e38f7be1a86bbef64e5af6e0978fcf3a1f11` |
| `src/accounting.ts` | `a650ca386bea4237c2d6ebea5826afc88c6d1435` |
| `src/types.ts` | `53e0feef58d86453411c67f4494fa26a0b02ab09` |
| `src/hybrid/serviceAdapter.ts` | `b6bc7816560d591704e693361568ef9fc1480a1f` |
| `tests/money-math-boundaries.test.mjs` | `3b80107e084c694139a31775a4524b80ac49e1c0` |

Patch SHA256: `5169d905c21b83813e4499758e53437353b74fe8894e071e4bbe1f503ffd8956`. All five file SHA256 and Git blob values match the frozen manifest after independent execution. The original C1 money test file is an exact 48,469-byte prefix of the reviewed file: existing assertions were not edited.

## Why the correction is sound within this scope

The original C1 summary reconstructed recorded WAC as quantity × floating average. A real opening of10×100 followed by a purchase3×150 leaves13 units and recorded145000minor; the derived average111.53846153846153 cannot reconstruct1450 exactly. The reviewed projection exposes the already stored minor value and uses it for current summary arithmetic. It validates safe integer/nonnegative Web storage and the existing quotient/one-minor consistency policy. It neither manufactures a missing stored value nor certifies dated source evidence.

A present but invalid/inconsistent stored value yields `carryingValueUnavailable:true` and no minor field. Normal bundle/catalog reads return this explicit state; `computeInventorySummary` refuses to replace it with average cost or zero. This resolves the earlier introduced response-after-commit bug without broadening transaction boundaries or rejecting a valid unrelated currency/metadata operation. Existing mutation methods are restored unchanged.

The inventory consumer validates signed safe integers separately. Native deficits are legitimate under the existing native stock policy; their display value may be negative. The nonnegative `exactJournalMinor` function is unchanged. This shared-consumer review does not claim the new native producer is correct or executed.

Existing priorities remain: quantity-unverified items are excluded; pending-cost items use their existing approved value; known zero remains0. If both new fields are absent, the existing precise legacy fallback remains, including0.123456789 and small approved values. Hardcoded two-decimal minor semantics match the existing stored valuation; this patch is not approval for arbitrary currency scaling or mixed-currency summaries.

Both JSON export implementations explicitly remove both read-only fields. The server uses an internal projection opt-out only for raw backup generation, retaining raw snapshot preservation when display validation is unavailable. The HTTP bundle route does not forward request options; a forged query flag cannot suppress the marker. Input/restoration paths keep deriving stored valuation from their original authoritative fields and ignore the display fields.

## Independently executed evidence

| Control | Result | What it establishes |
| --- | --- | --- |
| Original-plus-appended money file | **58/58 PASS**, exit0 | Real WAC/reopen; metadata/import truthful success; invalid storage marker; signed/zero/overflow/legacy/pending cases; HTTP input injection; raw backup and restore; existing money/journal/report controls. |
| Independent reviewer controls | **3/3 PASS**, exit0 | Actual mounted HTTP currency201 and catalog200, exact permitted deltas and unchanged invalid financial fields, marker after real reopen, no read mutation, signed/current/legacy/priority distinctions, Hybrid export omission without cached-state mutation. |
| Frozen source and original-test prefix | **PASS** | Exact five source hashes unchanged; original C1 assertions retained. |

Commands actually executed by the reviewer:

```sh
# cwd: /workspace/scratch/a268f0e4556b/nasqo-wac-recovery
NODE_ENV=test node --import tsx --test --test-reporter=tap tests/money-math-boundaries.test.mjs

# cwd: /workspace/scratch/a268f0e4556b/NASQO-PRO-ERP
NASQO_REVIEW_TARGET=/workspace/scratch/a268f0e4556b/nasqo-wac-recovery node --import tsx --test --test-reporter=tap qa/claude-financial-closure/20261213-a268/independent-review/carrying-marker-independent.test.mjs
```

Raw reviewer TAPs: `carrying-frozen-money.tap`, `carrying-marker-independent.tap`. File hashes and exact commands are in `WEB-CARRYING-REVIEW.json`.

The first reviewer-only fixture run was1/3, with two fixture errors: an omitted catalog SKU/unit invoked unchanged original defaults, and unnamed fake Hybrid records hit the existing name sorter. The corrected request explicitly preserves SKU/unit and provides names; the financial/protected-state assertions remain. The failed fixture source and raw TAP are preserved as `carrying-marker-fixture-attempt.*`; these failures are not attributed to the product patch.

Author-run raw records were inspected: original33-file financial suite **339/339**, related catalog/Hybrid host **32/32**, Web and Hybrid builds exit0. These are author-executed observations; they are not counted as additional independently repeated suites. Earlier rejected throwing-mapper source `602a7a56b363677d09cdd57439689841471ff4a2` and both actual before-failure TAPs are retained. Their old requirement to reject a valid rename is superseded by truthful success plus unavailable financial projection; no original acceptance assertion was weakened.

## Integration constraints

1. Current [PR68](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68) is `8b42701ddabc98d58629f513f4abd4f27f080950`, with actual-report sqliteDb blob `1b95bf39886dab445e4515345a8d739ef4e2f3bd`. AUDIT03 is actively applying the separately reviewed deferred snapshot correction on [PR65](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/65#issuecomment-7675071243). This old-base full file must never overwrite current owner source. Selective owner reconciliation and exact resulting-source validation are required.
2. Hybrid export stripping overlaps the pending [AUDIT05 adapter work](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674863034), whose PR75 adapter blob is `5090af92445094d13dc8317a6adfe5490040c1d1`. Preserve that work and coordinate its owner.
3. Native producer/eligibility remains a separate proposal, NOT_TESTED locally; its current per-item baseline validation remains an unresolved query-count issue and broader shared-file scope is frozen pending coordination.
4. No exact resulting-source complete mandatory CI, installed Android proof, all17-ingress/all10-boundary closure or qualified independent financial acceptance is established. The current report's nullable actual versus legacy estimate consumer contract remains separate.

The live ownership snapshot and direct owner URLs are recorded in `../contracts/OWNERSHIP-SYNC-1834.md`. The shared [mandatory synchronization protocol](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/68#issuecomment-7674938146) does not transfer ownership or waive original acceptance.

