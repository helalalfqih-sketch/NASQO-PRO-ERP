# Historical report read-snapshot recovery — owner handoff

This is a source-bound proposal for AUDIT-03. It is not integrated into PR65, PR68, PR79, main, or the official defect registry.

- Owner source: `ecd29b13e84595a21c62178cef2307c9777d2db5`.
- Original `server/sqliteDb.ts` blob: `1b95bf39886dab445e4515345a8d739ef4e2f3bd`.
- Proposed blob: `8fc6be2716b837828cde4c3d81be2a485f6514d7`.
- Source SHA-256: `5aa256ac91ec354ddddbc8a3c5fdd07acef5ac50ffe6b3e50aca20013a3d27b1`.
- Patch SHA-256: `e1df0358eafcb5f465b783e58c30adc44c84c026646ada943aca337b47e1fa73`.
- Agent: ChatGPT GPT-6 Astra Pro; ChatGPT terminal, not Claude Code.

## Failure and correction

The current owner's report reads legacy quantities/revenue and historical cost proof in separate SQLite snapshots. A real second connection can post purchase/sale records between those reads. The reproduced report labels `[remainingValue, profit, sales] = [20, -20, 0]` as verified, although the only atomic states are `[10, 0, 0]` or `[20, 20, 40]`.

The patch adds an optional transaction mode to the existing helper. Its default remains `IMMEDIATE` for all existing callers. Only the actual `getInventoryMovementsReport` path requests a deferred read transaction around all of its reads. If the caller already owns a transaction, the helper preserves that transaction and its pending writes. It does not request a write reservation for a report.

## Executed evidence

- Unchanged independent race/control: before 1 PASS / 1 FAIL; proposal 2/2 PASS.
- Independent actual mounted HTTP: 4/4 PASS.
- Independent nested/owned transaction lifetime and error controls: 5/5 PASS.
- Existing writer contention: PASS; database integrity `ok`, zero foreign-key errors.
- Original unified SQLite, historical modules and pricing oracles: 51/51 PASS, zero skips.
- TypeScript: exit 0.

Raw commands, exits and hashes are in `EXECUTION.json` and the adjacent logs. The independent review is in `../independent-review/SNAPSHOT-RECOVERY-REVIEW.md` and its JSON record. The independent regression can be added using `../independent-review/OWNER-READ-SNAPSHOT-TEST-ONLY.patch`; original tests were not changed.

## Review and application

Verify the latest owner source and file blob before applying either patch. Run `git apply --check` first. Reconcile any intervening owner work without overwriting it. Apply and execute the standalone test-only patch plus this source patch on the authorized owner branch, then run all original required gates for that resulting SHA.

The review accepts this focused transaction correction only. Actual-versus-estimate UI/export adoption remains blocked. The optional exported provenance reader performs another proof read outside this wrapper and is outside this acceptance. No full INV-001 closure, installed Android acceptance, or qualified accounting approval is claimed.
