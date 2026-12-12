import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import {
  closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, insertJournalEntryRow,
  insertLedgerEntryRow, reverseLedgerEntryRow, updateLedgerEntryRow, upsertAccountRow,
} from "../server/sqliteDb.ts";
import { captureWorkspaceSnapshot, restoreWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";

const ws = "doc-numbering";
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-doc-001-"));
  t.after(() => { closeSqliteDb(); rmSync(dir, { force: true, recursive: true }); });
  const file = join(dir, "db.sqlite");
  const db = getSqliteDb(file);
  ensureEmptyWorkspace(db, ws);
  const account = upsertAccountRow(db, ws, { name: "Test", category: "clients" });
  const other = upsertAccountRow(db, ws, { name: "Other", category: "sales" });
  const entry = {
    accountId: account.id, accountName: account.name, kind: "voucher", payment: "balance",
    direction: "debit", amount: 8, entryDate: "2026-12-01",
  } as const;
  return { file, db, entry, journal: { entryDate: entry.entryDate,
    lines: [{ accountId: account.id, debit: 8 }, { accountId: other.id, credit: 8 }] } };
}

test("DOC-001: concurrent connections allocate both books once per request and survive restart", async t => {
  const { db, file, entry, journal } = fixture(t);
  const source = new URL("../server/sqliteDb.ts", import.meta.url).href;
  const script = new URL("data:text/javascript," + encodeURIComponent(`
    import { parentPort, workerData } from 'node:worker_threads';
    import { getSqliteDb, insertLedgerEntryRow, insertJournalEntryRow, closeSqliteDb } from '${source}';
    const { file, ws, entry, journal, worker } = workerData;
    const db = getSqliteDb(file);
    parentPort.once('message', () => {
      const results = [];
      for (let i = 0; i < 12; i++) {
        const idempotencyKey = i === 0 ? 'shared' : 'doc-' + worker + '-' + i;
        const a = insertLedgerEntryRow(db, ws, { ...entry, idempotencyKey });
        const b = insertJournalEntryRow(db, ws, { ...journal, idempotencyKey });
        results.push([a.id, a.entryNumber, b.id, b.entryNumber]);
      }
      closeSqliteDb();
      parentPort.postMessage(results);
    });
    parentPort.postMessage('ready');
  `));
  const workers = Array.from({ length: 4 }, (_, worker) =>
    new Worker(script, { workerData: { file, ws, worker, entry, journal } }));
  try {
    await Promise.all(workers.map(w => once(w, "message")));
    const results = await Promise.all(workers.map(w => {
      const result = once(w, "message");
      w.postMessage("go");
      return result;
    }));
    const shared = results[0][0][0];
    for (const [entries] of results) assert.deepEqual(entries[0], shared);
    for (const [book, floor] of [["ledger", 1000], ["journal", 0]] as const) {
      const rows = db.prepare(`SELECT entry_number FROM ${book}_entries ORDER BY entry_number`).all();
      assert.deepEqual(rows.map(r => r.entry_number), Array.from({ length: 45 }, (_, i) => i + floor + 1));
    }
    closeSqliteDb();
    const reopened = getSqliteDb(file);
    const a = insertLedgerEntryRow(reopened, ws, { ...entry, idempotencyKey: "shared" });
    const b = insertJournalEntryRow(reopened, ws, { ...journal, idempotencyKey: "shared" });
    assert.deepEqual([a.id, a.entryNumber, b.id, b.entryNumber], shared);
    assert.throws(() => insertLedgerEntryRow(reopened, ws, { ...entry, amount: 9, idempotencyKey: "shared" }));
    assert.equal(insertLedgerEntryRow(reopened, ws, entry).entryNumber, 1046);
    assert.equal(reopened.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    assert.deepEqual(reopened.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    await Promise.all(workers.map(w => w.terminate()));
  }
});

test("DOC-001: conflict guards, rollback after allocation, independent scopes and draft edits", t => {
  const { db, entry, journal } = fixture(t);
  const a = insertLedgerEntryRow(db, ws, { ...entry, entryNumber: 1020, postingStatus: "draft" });
  for (const entryNumber of [0, -1, 1.25, 2147483648, 1020]) {
    assert.throws(() => insertLedgerEntryRow(db, ws, { ...entry, entryNumber }), /رقم المستند/);
  }
  assert.equal(insertJournalEntryRow(db, ws, { ...journal, entryNumber: 1020 }).entryNumber, 1020);
  assert.throws(() => insertJournalEntryRow(db, ws, { ...journal, entryNumber: 1020 }), /رقم المستند/);
  db.exec("CREATE TRIGGER simulate_failure AFTER INSERT ON ledger_entries BEGIN SELECT RAISE(ABORT, 'failed after reservation'); END;");
  assert.throws(() => insertLedgerEntryRow(db, ws, entry), /failed after reservation/);
  db.exec("DROP TRIGGER simulate_failure");
  const b = insertLedgerEntryRow(db, ws, entry);
  assert.equal(b.entryNumber, 1021);
  assert.throws(() => db.prepare("UPDATE ledger_entries SET entry_number=? WHERE id=?").run(a.entryNumber, b.id), /Duplicate/);
  assert.throws(() => updateLedgerEntryRow(db, ws, a.id, { ...entry, entryNumber: b.entryNumber }), /رقم المستند/);
  assert.equal(updateLedgerEntryRow(db, ws, a.id, { ...entry, amount: 12 }).entryNumber, a.entryNumber);
  const other = "second-workspace";
  ensureEmptyWorkspace(db, other);
  const party = upsertAccountRow(db, other, { name: "Other", category: "clients" });
  assert.equal(insertLedgerEntryRow(db, other, { ...entry, accountId: party.id, entryNumber: 1020 }).entryNumber, 1020);
  assert.equal(reverseLedgerEntryRow(db, ws, b.id, { reversalDate: "2026-12-02" }).reversal.entryNumber, 1022);
});

test("DOC-001: pre-migration duplicate numbers survive restore and reinitialization, block new reuse", t => {
  const { db, file, entry } = fixture(t);
  for (const id of ["legacy-a", "legacy-b"]) {
    db.prepare(`INSERT INTO ledger_entries(id, workspace_id, account_id, account_name, kind, type_label,
      payment, direction, amount, entry_number, entry_date, created_at_ms)
      VALUES (?,?,?,?, 'voucher','historic','balance','debit', 8, 4210, ?,1)`)
      .run(id, ws, entry.accountId, entry.accountName, entry.entryDate);
  }
  const original = captureWorkspaceSnapshot(db, ws);
  assert.equal(insertLedgerEntryRow(db, ws, entry).entryNumber, 4211);
  restoreWorkspaceSnapshot(db, ws, original);
  closeSqliteDb();
  const reopened = getSqliteDb(file);
  assert.deepEqual(captureWorkspaceSnapshot(reopened, ws).tables.ledger_entries, original.tables.ledger_entries);
  assert.throws(() => insertLedgerEntryRow(reopened, ws, { ...entry, entryNumber: 4210 }), /رقم المستند/);
  assert.equal(insertLedgerEntryRow(reopened, ws, entry).entryNumber, 4211);
});
