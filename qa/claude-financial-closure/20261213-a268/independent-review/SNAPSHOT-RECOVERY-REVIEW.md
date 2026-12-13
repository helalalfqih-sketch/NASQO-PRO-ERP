# Independent review — deferred report snapshot recovery proposal

**Decision: ACCEPT for the focused technical correction in the actual `getInventoryMovementsReport` path.** The patch remains a proposal for the assigned owner; this decision does not authorize integration, approve the estimate/display contract, close INV-001, or constitute qualified accounting acceptance.

## Exact scope

Base: `ecd29b13e84595a21c62178cef2307c9777d2db5`.
Base sqliteDb blob: `1b95bf39886dab445e4515345a8d739ef4e2f3bd`.
Reviewed proposed blob: **`8fc6be2716b837828cde4c3d81be2a485f6514d7`**.
Source SHA-256: `5aa256ac91ec354ddddbc8a3c5fdd07acef5ac50ffe6b3e50aca20013a3d27b1`.

The proposal is in the isolated `nasqo-owner-report-recovery` worktree. This reviewer did not implement or modify it. Main, PR65 and PR68 product source were not edited by this review.

The change adds an optional transaction mode to the existing helper, preserving IMMEDIATE as the default for every existing caller. Only the actual inventory report requests DEFERRED. The complete legacy read, historical proof and projection run inside that read transaction. The existing already-open-transaction guard remains; the helper commits or rolls back only a transaction it starts. No accounting arithmetic, source provenance, row status, compatibility estimate, consumer, schema or posting policy was changed.

## Independently executed checks

| Check | Result | What it establishes |
|---|---|---|
| Unchanged deterministic snapshot regression plus deferred caller control | **2/2 PASS**, exit0 | The previous verified [20,-20,0] mixed snapshot is prevented; both return the consistent [10,0,0] state |
| Real mounted HTTP schema diagnostics | **4/4 PASS**, exit0 | Verified/zero/unavailable states, dated later-purchase and sold-out profit behavior still hold before/after reopen |
| Real other connection already holds BEGIN IMMEDIATE | **PASS** | Report still reads a committed snapshot without acquiring a competing write reservation; integrity ok, no FK errors |
| Owned successful read transaction | **PASS** | Ends after success; canonical snapshot unchanged |
| Owned invalid-date read failure | **PASS** | Rolls back and leaves connection usable for a subsequent real posting/report |
| Caller transaction with pending valid writes, successful report | **PASS** | Caller transaction remains open; its later rollback removes pending writes |
| Caller transaction with pending valid writes, report failure | **PASS** | Caller transaction and unrelated pending writes remain intact until caller rollback |
| Existing default write helper under another writer | **PASS** | Default behavior still uses the IMMEDIATE reservation and does not invoke the callback on acquisition failure |
| `git diff --check` | **PASS** | Patch has no whitespace errors |

The last five functional cases are recorded in `snapshot-transaction-lifetime.test.mjs` and `snapshot-transaction-lifetime.tap` (**5/5**, zero skip). The snapshot and mounted suites are exactly the previously authored independent tests; only `NASQO_REVIEW_TARGET` changes to the isolated proposal. Tests use disposable synthetic SQLite databases and actual source/HTTP APIs.

Raw outputs: `snapshot-recovery-independent.tap`, `snapshot-recovery-http-independent.tap`, `snapshot-recovery-contention-independent.log`, `snapshot-transaction-lifetime.tap`. The JSON records complete commands, exits and artifact hashes.

The implementer's separate `EXECUTION.json` and raw logs were also inspected: original unified plus historical source/projection/oracle suites **51/51**, and lint exit0. Those are author-executed results; this review does not relabel them as independent reexecution.

## Remaining conditions and scope limits

RPT-OWNER-01 is technically resolved **in this exact isolated proposal for the actual report path**. It remains a live defect in unmodified PR65 ecd29 until AUDIT-03 reviews and integrates an approved change. AUDIT-06 must reconcile the actual source and repeat eligible same-source acceptance; passing this worktree is not remote CI evidence.

RPT-OWNER-02 remains open: existing UI/detail/summary/export consumers have not adopted the authoritative nullable actual contract, and passing legacy numeric assertions does not authorize treating estimates as historical carrying values. Full opening/transfer/count/return/reversal and installed-native acceptance also remains.

The separately exported optional `getProvenanceInventoryMovementsReport` still performs another historical proof read after the protected actual report returns. Static caller search found tests, not a supported active application caller. This scoped acceptance covers the actual report and does not certify that optional reader's complete multi-read snapshot. Its behavior requires a separate source-bound review before it is relied upon as an authoritative operational path.

No registry closure, owner handback, accounting-policy approval, release, signing or deployment is implied. The current owner review and final crosswalk retain their broader NO-GO disposition until all original conditions are satisfied.

