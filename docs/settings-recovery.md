# Android workspace recovery

Settings remain in the user's SQLite database. Reading a damaged legacy metadata field or an incompatible appearance preference omits that field from the view. The original row is not rewritten on startup. Log events contain only fixed row and field identifiers. Explicit appearance saves can repair appearance state without changing financial data.

A missing workspace row is legitimate on first use. An unreadable row, invalid fiscal date, incompatible business profile, unknown default currency, malformed posting roles or malformed document defaults are different. The application projects valid fields for display, reports a recovery warning in the shared Arabic interface, suppresses automatic setup and refuses financial posting. It never infers an unlocked period from an invalid date. A damaged native restore is rejected inside the destination transaction. A malformed preference alone does not clear an otherwise valid fiscal lock.

Keep the original database and an offline copy on the device. Before replacing the workspace, preserve its exact contents using the safety export. Verify an earlier trusted backup with the correct fiscal lock and balances on a separate installation. Reconcile newer transactions before replacing the workspace. Do not delete the workspace row, edit fiscal dates by hand or clear application storage to bypass recovery. The ordinary restore compare-and-swap checks still apply.

Reproduce with Flutter 3.29.3 in flutter_app using flutter test test/settings_recovery_test.dart. This suite uses only temporary synthetic data.
