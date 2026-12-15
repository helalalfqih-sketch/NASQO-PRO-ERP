# Android synchronization contract

The optional HTTPS sync service exchanges account cards only. Google sign-in
and Google Drive backups are separate operations. Signing in neither enrolls
a workspace nor starts replication.

| Operation | Supported fields |
| --- | --- |
| `account.create` | One canonical account card with zero opening balance |
| `account.update` | Matching account ID and full before/after cards. Only name, phone, note and credit limit may change |

Deleting accounts, bulk catalog imports, invoices, receipts, journals, cashboxes,
stock, opening balances and history are outside this contract. A completed
cycle does not imply a cloud backup or financial reconciliation with another
device. Local financial commands remain in the durable queue and never receive
an acknowledgement from an account-only cycle. Keep a separate verified backup.

## Boundaries and recovery

The runtime requires a configured HTTPS endpoint, the same verified Firebase
user and explicit enrollment of one eligible workspace. Historical review,
imported workspaces and account deletions require separate migration. The
server verifies membership on pull and additionally requires write permission
on push. Enrollment and session checks run again before transmission and in
the SQLite transaction that acknowledges a push or applies a page.

Each cycle processes at most ten batches of 100 pushes and ten pages of 100
pulls. A retry uses the same workspace and operation ID. The server compares
the full command before reusing a revision. Concurrent edits must match the
previous canonical record. A rejected or interrupted push leaves its local
command pending. A valid acknowledgement can survive an interrupted pull.
A subsequent pull must match the recorded type, payload and revision before
accepting the echo without applying it twice.

Pages require contiguous canonical decimal revisions and exact cursor
advancement. A foreign workspace, unsupported operation, duplicate ID or
stale edit stops the page. SQLite commits received records, inbox rows and
the cursor together. Retry connectivity failures after restoring the same
session. For a persistent conflict, preserve both copies for review and
reconcile their account history before retrying. Never clear the queue,
skip a revision or switch the local workspace to resolve a conflict.

## Verification scope

`tests/sync-contract.test.mjs` checks server command and page validation.
`flutter_app/test/account_sync_contract_test.dart` checks the native
boundary, offline database reopening, account-only delivery, interruption,
revision conflicts and financial-table preservation with synthetic SQLite
data and a simulated transport. The existing two-instance, recovery, remote
store and page tests cover retries and pagination. These tests do not use
live Firebase credentials, PostgreSQL or a deployed service.
