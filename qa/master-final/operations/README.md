# Extended Web/Server operations audit

Codex, conversation «قسم ترحيب المستخدم», 2026-12-12. Tested source `c4b0512226efe8364c16c2b06aa5765b61c6bdec`. Result **FAIL**, five scoped checks passed and three failed. No release or acceptance decision is granted.

[Runner](business-ops.mjs) · [Raw assertions and balances](business-ops.json)

```sh
QA_TARGET=/path/to/repository QA_SOURCE=c4b0512226efe8364c16c2b06aa5765b61c6bdec \
  node --experimental-strip-types business-ops.mjs > rerun.json
```

Exit code 1 on this revision is intentional evidence of failing assertions. Each case used an isolated workspace in a new temporary file, Node v24.22.3 and SQLite 3.54.1. The harness reads a local Git archive, writes no source or remote data, opens no network connection and removes the temporary directory. It checks the workspace snapshot hash across SQLite close/open, integrity, foreign keys, per-journal totals and trial balance. In the raw file, each trial balance tuple is account name, closing debit and credit in major units, and net persisted journal debit in minor units. Calendar-sensitive cases use the business date of the executing workspace.

## Observed failures

1. **Register to bank**. With a 100.00 debit opening journal for the configured register, transferring 28.75 created two documents. The cashbox report correctly showed movements of −28.75 and +28.75. An exact retry was stable. A bad destination and conflicting retry rolled back. After reopening, only the opening journal existed. The register carried 100.00 in journals and no bank leg existed. The trial balance instead showed register debit 128.75 and bank credit 28.75. Expected net debits are 71.25 and 28.75. The transfer command at `server/sqliteDb.ts:3880` emits outgoing debit and incoming credit. The journal handler at line 2578 excludes transfers and `server/financialReports.ts:32–39` includes unlinked documents. Reconcile both reports against an atomic, balanced transfer journal without double counting either document.
2. **Manufacturing valuation**. Receipt of 12 units at 4.25 posted 5,100 minor units to inventory. Production consumed six raw units for three finished units. After reopening, the raw item retained 5,100 instead of 2,550 and finished valuation was null instead of 2,550. Quantities 6 and 3 and averages 4.25 and 8.50 alone conceal this discrepancy. `server/erpActions.ts:41–48` updates quantities and average cost without moving exact valuation. Preserve total carrying value and allocate component costs in minor units.
3. **Manufacturing lock**. Closing through the current business date still allowed that same production completion. The order became completed, the workspace digest changed and the altered quantities persisted after reopening. Enforce the authoritative fiscal check inside the transaction before the stock mutation. In both manufacturing cases an injected interruption before the order update did roll back and a repeated completed action did not duplicate work.

## Scoped passes

- **Order, pack sale and settlement**. Received an approved order once despite a retry, sold two packs of three on credit for 40.00, then collected 16.00 and 24.00 and paid the supplier twice at 25.50. All six documents matched six journals. Both counterparties closed at zero, stock and COGS each equalled 25.50. A closed-period payment was rejected unchanged.
- **Open payroll**. Two active employees with allowances and deductions and one inactive employee produced one 2,320.50 payment. A forced interruption rolled back. Replays before and after reopening were stable.
- **Closed payroll**. Payment was rejected with unchanged workspace state and no documents or journals.
- **Historical warehouse transfer**. A synthetic legacy JSON import with twelve opening units and a two-pack transfer persisted one transfer. Reports before and after reopening showed six units and 25.50 at each warehouse and twelve units and 51.00 combined. No historical journals were generated. This verifies restoration and quantity reporting only.
- **SmartPro request validation only**. The pure validator accepted a legitimate fractional transfer and rejected identical stores, a duplicate item and excess precision.

## Untested and unavailable

The SmartPro route in `server/smartpro.ts:324` depends on an external MySQL environment and authorization flags. Actual remote posting was not attempted. No standalone native Web SQLite posting command for interwarehouse transfer, physical count or stock adjustment was found in the inspected route and command set. Manufacturing is a distinct operation. HTTP, UI, Android, Hybrid, cross-currency transfer and device testing are outside this artifact.
