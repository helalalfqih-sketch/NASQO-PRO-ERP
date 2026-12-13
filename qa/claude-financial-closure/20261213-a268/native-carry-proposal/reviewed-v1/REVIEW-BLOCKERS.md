# Initial proposal review blockers

The first isolated proposal emitted a rounded current minor value for every row without legacy_unverified_stock, including unbooked high-precision historical values. The reviewer required an existing booked/approved provenance gate. The shared consumer also needed an inventory-specific signed-safe field contract because the original native deficit-variance suite permits signed carrying balances. These are source-review findings, not fabricated test failures. No native tests were executed for this version.

A separate export-scope observation established that Hybrid JSON export forwards activeBundle.inventory, so unchanged raw native .back serialization does not establish unchanged Hybrid JSON export shape. That requires an explicit consumer-side read-only-field boundary.
