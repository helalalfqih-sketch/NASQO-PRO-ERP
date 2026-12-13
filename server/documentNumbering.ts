import type { DatabaseSync } from "node:sqlite";
import { SqliteValidationError } from "./sqliteDb.ts";

// Entry numbers are shared by all ledger kinds in one workspace. GL journals
// have their own book. document_number is an external reference (e.g. the
// original bill for a partial payment), not a key.
type Book = "ledger" | "journal";
const limit = 2147483647;

export function prepareDocumentNumbering(db: DatabaseSync): void {
  // The PK is an append-only transactional sequence. Do not rewrite, mark or
  // deduplicate imported rows. Workspace replacement cascades reservations;
  // the indexed high-water lookup includes all restored rows, even tombstones.
  db.exec(`
    CREATE TABLE IF NOT EXISTS issued_document_numbers (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      book TEXT NOT NULL CHECK(book IN ('ledger','journal')),
      number INTEGER NOT NULL CHECK(typeof(number)='integer' AND number BETWEEN 1 AND 2147483647),
      PRIMARY KEY(workspace_id, book, number)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_journal_entry_num ON journal_entries(workspace_id, entry_number);
  `);
  for (const book of ["ledger", "journal"] as const) {
    // A backup can contain duplicate historical numbers. Protect operational
    // writes once the first reservation has activated this workspace's book.
    for (const action of ["INSERT", "UPDATE"] as const) {
      const update = action === "UPDATE";
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS guard_${book}_number_${action}
        BEFORE ${update ? "UPDATE OF workspace_id, entry_number" : "INSERT"} ON ${book}_entries
        WHEN ${update ? "(OLD.entry_number <> NEW.entry_number OR OLD.workspace_id <> NEW.workspace_id) AND" : ""}
          ${book === "ledger" ? "NEW.source_origin = 'native' AND" : ""}
          EXISTS (SELECT 1 FROM issued_document_numbers WHERE workspace_id = NEW.workspace_id AND book = '${book}')
          AND EXISTS (SELECT 1 FROM ${book}_entries WHERE workspace_id = NEW.workspace_id AND entry_number = NEW.entry_number)
        BEGIN SELECT RAISE(ABORT, 'Duplicate document number'); END;
      `);
    }
  }
}

export function requestedDocumentNumber(value: unknown): number | undefined {
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > limit) {
    throw new SqliteValidationError("رقم المستند يجب أن يكون عددًا صحيحًا موجبًا لا يتجاوز 2147483647.");
  }
  return value;
}

/** Called after retry detection inside the document's BEGIN IMMEDIATE. */
export function reserveDocumentNumber(db: DatabaseSync, workspaceId: string, book: Book, requested?: number): number {
  if (!db.isTransaction) throw new Error("Document numbering requires a write transaction");
  let number = requestedDocumentNumber(requested);
  if (number === undefined) {
    const { high } = db.prepare(`
      SELECT MAX(?, COALESCE((SELECT MAX(entry_number) FROM ${book}_entries WHERE workspace_id=?), 0),
        COALESCE((SELECT MAX(number) FROM issued_document_numbers WHERE workspace_id=? AND book=?), 0)) AS high
    `).get(book === "ledger" ? 1000 : 0, workspaceId, workspaceId, book) as { high: number };
    number = high + 1;
    requestedDocumentNumber(number);
  } else if (db.prepare(`SELECT 1 FROM ${book}_entries WHERE workspace_id=? AND entry_number=?`).get(workspaceId, number)) {
    throw new SqliteValidationError("رقم المستند مستخدم. اترك الرقم فارغًا للترقيم التلقائي.", 409);
  }
  const result = db.prepare(`INSERT INTO issued_document_numbers(workspace_id, book, number)
    VALUES (?, ?, ?) ON CONFLICT DO NOTHING`).run(workspaceId, book, number);
  if (!result.changes) throw new SqliteValidationError("رقم المستند محجوز بالفعل.", 409);
  return number;
}

/** Older snapshots contain the issued number only on the draft itself. Retire
 * it before the last reference disappears, in the same write transaction. */
export function retainLedgerNumber(db: DatabaseSync, workspaceId: string, entryId: string): void {
  if (!db.isTransaction) throw new Error("Retiring a number requires a write transaction");
  db.prepare(`INSERT INTO issued_document_numbers(workspace_id, book, number)
    SELECT workspace_id, 'ledger', entry_number FROM ledger_entries
    WHERE workspace_id=? AND id=? AND typeof(entry_number)='integer' AND entry_number BETWEEN 1 AND 2147483647
    ON CONFLICT DO NOTHING`).run(workspaceId, entryId);
}
