# Operational document numbering

| Scope | Identity and allocation |
| --- | --- |
| Web ledger | One positive integer series per workspace covers invoices, returns, payment and receipt vouchers, partial payments, transfers, simple entries, currency exchanges, quotations, sales orders, drafts, openings and reversals. Automatic numbers start at 1001 or above the highest existing or reserved number. |
| Web general journal | A separate series per workspace starts at 1. Standalone journals and journals created by other postings share it. |
| Android local ledger | One series per local workspace database covers supported posting and draft commands. Interactive automatic numbering starts at 1001. Stock opening keeps its historical floor of 1. Both paths share the same high-water mark. Journal rows use the source ID as their primary key. |
| Purchase and manufacturing orders | Editable administrative codes remain separate per workspace and collection. Existing ERP command validation compares trimmed case-insensitive values in the write transaction. |
| External references and imports | Supplier numbers, original invoice references and historical references can repeat. Imported numbers remain intact, including pre-existing duplicates. Stock movement and archive identities keep their own primary keys. |

An omitted entry number requests automatic allocation. An explicit entry number must be an integer from 1 through 2147483647 and must be available in the book. Saturated books reject allocation. The UI uses the committed number for receipts and sharing. Retries must preserve the document ID or idempotency key and original request payload.

The Web write transaction uses SQLite BEGIN IMMEDIATE. Android allocates within the local command transaction. Both perform retry detection before allocating. Reservations use the primary key of issued_document_numbers on Web and namespaced, fixed-width erp_state keys on Android. The primary key, ledger lookup and collision guards protect operational writes. Failure rolls the reservation back along with the document. Renumbering a draft or permanently deleting it keeps the original reservation.

Web snapshots carry optional checksum-covered issuedNumbers metadata alongside the 31 domain tables. SQLite imports validate the same reservations. Native full backups include the keys in erp_state. Both restore the historical ledger before activating reservations. Older backups can seed numbering only from rows still present. No missing allocation history is inferred. An older Web reader that does not recognize the additional checksum input may reject a new backup. Retain a pre-upgrade backup before any rollback.
