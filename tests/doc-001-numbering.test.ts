import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import {
  closeSqliteDb, deleteLedgerEntryRow, ensureEmptyWorkspace, getSqliteDb, insertJournalEntryRow,
  exportCleanSqliteSnapshotBytes, exportWorkspaceJsonBackup, restoreUnifiedJsonBundle, postDraftLedgerEntryRow,
  insertLedgerEntryRow, reverseLedgerEntryRow, updateLedgerEntryRow, upsertAccountRow,
  upsertWarehouseRow, insertInventoryItemRow, loadErpDataRows,
} from "../server/sqliteDb.ts";
import { saveErpRecords } from "../server/erpRecords.ts";
import { importLegacySqliteIntoUnifiedDb } from "../server/legacySqliteImporter.ts";
import { captureWorkspaceSnapshot, restoreWorkspaceSnapshot, snapshotFromTables } from "../server/workspaceSnapshot.ts";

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
    // Each of the 45 distinct balance vouchers posts its own journal in
    // addition to the 45 explicit entries. Both share one numbering sequence.
    assert.equal(db.prepare("SELECT COUNT(DISTINCT source_ledger_id) n FROM journal_entries").get()?.n, 45);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM journal_entries WHERE source_ledger_id IS NULL").get()?.n, 45);
    for (const [book, floor, length] of [["ledger", 1000, 45], ["journal", 0, 90]] as const) {
      const rows = db.prepare(`SELECT entry_number FROM ${book}_entries ORDER BY entry_number`).all();
      assert.deepEqual(rows.map(r => r.entry_number), Array.from({ length }, (_, i) => i + floor + 1));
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

test("DOC-001: deleted draft reservations survive JSON + SQLite restore with no ledger records", async t => {
  const { db, entry, file } = fixture(t);
  const draft = insertLedgerEntryRow(db, ws, { ...entry, entryNumber: 7500, postingStatus: "draft" });
  deleteLedgerEntryRow(db, ws, draft.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ledger_entries").get()?.n, 0);
  const json = exportWorkspaceJsonBackup(db, ws);
  const bytes = await exportCleanSqliteSnapshotBytes(db, file + ".copy", ws);
  for (const restore of [
    () => restoreUnifiedJsonBundle(db, ws, json),
    () => importLegacySqliteIntoUnifiedDb(db, bytes, { workspaceId: ws, replaceExisting: true }),
  ]) {
    restore();
    assert.deepEqual(captureWorkspaceSnapshot(db, ws), json.sqliteSnapshot);
    assert.throws(() => insertLedgerEntryRow(db, ws, { ...entry, entryNumber: 7500 }), /محجوز/);
    const first = insertLedgerEntryRow(db, ws, { ...entry, id: "retry" });
    assert.equal(first.entryNumber, 7501);
    assert.equal(insertLedgerEntryRow(db, ws, { ...entry, id: "retry" }).entryNumber, 7501);
  }
});

test("DOC-001: partial-payment replay preserves the two assigned numbers and the source reference", t => {
  const { db, entry } = fixture(t);
  const invoice = insertLedgerEntryRow(db, ws, { ...entry, kind: "invoice", payment: "credit",
    paidAmount: 3, invoiceContent: "free", postingStatus: "draft" });
  postDraftLedgerEntryRow(db, ws, invoice.id);
  postDraftLedgerEntryRow(db, ws, invoice.id);
  const rows = db.prepare("SELECT * FROM ledger_entries ORDER BY entry_number").all();
  assert.deepEqual(rows.map(r => r.entry_number), [1001, 1002]);
  assert.equal(rows[1].document_number, "1001");
});

test("DOC-001: tampered, foreign and duplicate reservations cannot mutate the destination", t => {
  const { db, entry } = fixture(t);
  insertLedgerEntryRow(db, ws, entry);
  const original = captureWorkspaceSnapshot(db, ws);
  const valid = { workspace_id: ws, book: "ledger", number: 1234 };
  const bad = [
    { ...original, issuedNumbers: [valid] },
    ...[{ ...valid, workspace_id: "foreign" }, { ...valid, number: 0 }, { ...valid, number: 1.5 },
      { ...valid, book: "other" }, { ...valid, number: 2147483648 }, { ...valid, extra: true }]
      .map(row => snapshotFromTables(original.tables, [row])),
    // Syntactically valid duplicate pair fails at INSERT after workspace replacement.
    snapshotFromTables(original.tables, [valid, valid]),
  ];
  for (const candidate of bad) {
    assert.throws(() => restoreWorkspaceSnapshot(db, ws, candidate));
    assert.deepEqual(captureWorkspaceSnapshot(db, ws), original);
  }
});

test("snapshot insert reuse handles alternate field order and missing optional legacy columns", t => {
  const { db, entry } = fixture(t);
  const original = captureWorkspaceSnapshot(db, ws).tables;
  const base = { workspace_id: ws, account_id: entry.accountId, account_name: entry.accountName,
    kind: entry.kind, payment: entry.payment, direction: entry.direction, type_label: "test",
    entry_date: entry.entryDate, created_at_ms: 1000 };
  const rows = [
    { ...base, id: "a", entry_number: 42, amount: 50, details: "one" },
    { ...base, id: "b", entry_number: 43, amount: 51, details: "two" },
    { ...base, id: "c", amount: 52, entry_number: 44, details: "three" },
    { ...base, id: "d", entry_number: 45, amount: 53 },
  ];
  restoreWorkspaceSnapshot(db, ws, snapshotFromTables({ ...original, ledger_entries: rows }));
  const persisted = db.prepare("SELECT id, entry_number, amount, details FROM ledger_entries ORDER BY id").all();
  assert.deepEqual(persisted.map(r => [r.id, r.entry_number, r.amount, r.details]),
    [["a", 42, 50, "one"], ["b", 43, 51, "two"], ["c", 44, 52, "three"], ["d", 45, 53, ""]]);
});

test("DOC-001: user-assigned purchase and production order codes have independent uniqueness checks", t => {
  const { db, entry } = fixture(t);
  const samples = JSON.parse(readFileSync(new URL("./fixtures/erp-crud.json", import.meta.url), "utf8"));
  db.prepare("UPDATE accounts SET id='crud-account' WHERE id=?").run(entry.accountId);
  const wh = upsertWarehouseRow(db, ws, { name: "Warehouse", details: "", isDefault: false });
  db.prepare("UPDATE warehouses SET id='crud-wh' WHERE id=?").run(wh.id);
  for (const id of ["crud-raw", "crud-finished"]) {
    const item = insertInventoryItemRow(db, ws, { name: id, unit: "حبة", warehouseId: "crud-wh", quantity: 0, avgCost: 0 });
    db.prepare("UPDATE inventory_items SET id=? WHERE id=?").run(id, item.id);
  }
  const create = (collection: string, fields: Record<string, unknown> = {}) => saveErpRecords(db, ws,
    [{ collection, operation: "create", record: { ...samples[collection], ...fields }, expectedRevision: 0 }]);
  create("boms");
  create("costCenters");
  for (const [collection, key] of [["purchaseOrders", "poNumber"], ["productionOrders", "orderNumber"]]) {
    create(collection, { [key]: "DOC-654" });
    const saved = loadErpDataRows(db, ws);
    assert.throws(() => create(collection, { id: "duplicate", [key]: " doc-654 " }), /مستخدم/);
    assert.deepEqual(loadErpDataRows(db, ws), saved);
  }
});

test("workspace backups after logout omit server revocations without weakening live access controls", async t => {
  const { db, file, entry } = fixture(t);
  const { revokeAuthSessionHash } = await import("../server/sqliteDb.ts");
  const { DatabaseSync } = await import("node:sqlite");
  const token = "test-only-revocation-sentinel";
  revokeAuthSessionHash(db, token, Date.now() + 60_000);
  insertLedgerEntryRow(db, ws, entry);
  for (const scope of [ws, undefined]) {
    const output = file + ".snapshot";
    const bytes = await exportCleanSqliteSnapshotBytes(db, output, scope);
    assert.equal(Buffer.from(bytes).includes(token), false);
    const copy = new DatabaseSync(output, { readOnly: true });
    try {
      assert.equal(copy.prepare("SELECT name FROM sqlite_master WHERE name='auth_revoked_tokens'").get(), undefined);
    } finally {
      copy.close();
    }
    importLegacySqliteIntoUnifiedDb(db, bytes, { workspaceId: ws, replaceExisting: true });
    assert.equal(db.prepare("SELECT token_hash FROM auth_revoked_tokens").get()?.token_hash, token);
    assert.equal(db.prepare("SELECT entry_number FROM ledger_entries").get()?.entry_number, 1001);
  }
  ensureEmptyWorkspace(db, "other");
  const privateName = "synthetic-private-other";
  const party = upsertAccountRow(db, "other", { name: privateName, category: "clients" });
  insertLedgerEntryRow(db, "other", { ...entry, accountId: party.id, accountName: privateName });
  const one = await exportCleanSqliteSnapshotBytes(db, file + ".single", ws);
  assert.equal(Buffer.from(one).includes(privateName), false);
  importLegacySqliteIntoUnifiedDb(db, one, { workspaceId: ws, replaceExisting: true });
  for (const book of ["ledger", "journal"]) {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM issued_document_numbers WHERE book=?").get(book)?.n, 2);
  }
  assert.equal(db.prepare("SELECT name FROM accounts WHERE id=?").get(party.id)?.name, privateName);
  db.exec("CREATE TABLE unexpected_private_data(id INTEGER PRIMARY KEY)");
  await assert.rejects(exportCleanSqliteSnapshotBytes(db, file + ".invalid", ws));
});

test("DOC-001: first delete or renumber after a pre-reservation restore retires the old number", t => {
  const { db, entry } = fixture(t);
  const old = insertLedgerEntryRow(db, ws, { ...entry, postingStatus: "draft" });
  assert.equal(old.entryNumber, 1001);
  const beforeMigration = snapshotFromTables(captureWorkspaceSnapshot(db, ws).tables);
  for (const operation of ["delete", "renumber"]) {
    restoreWorkspaceSnapshot(db, ws, beforeMigration);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM issued_document_numbers").get()?.n, 0);
    if (operation === "delete") {
      deleteLedgerEntryRow(db, ws, old.id);
    } else {
      updateLedgerEntryRow(db, ws, old.id, { ...entry, entryNumber: 91 });
    }
    const after = captureWorkspaceSnapshot(db, ws);
    restoreWorkspaceSnapshot(db, ws, after);
    assert.equal(insertLedgerEntryRow(db, ws, entry).entryNumber, 1002);
    assert.throws(() => insertLedgerEntryRow(db, ws, { ...entry, entryNumber: 1001 }), /محجوز/);
  }
});

test("pre-fix SQLite backup omits recognized revocations on ingest and rejects unexpected server tables", async t => {
  const { db, file, entry } = fixture(t);
  const { backup, DatabaseSync } = await import("node:sqlite");
  const { revokeAuthSessionHash } = await import("../server/sqliteDb.ts");
  const { inspectAndExtractLegacySqlite } = await import("../server/legacySqliteImporter.ts");
  const saved = insertLedgerEntryRow(db, ws, entry);
  const old = file + ".old";
  revokeAuthSessionHash(db, "old-server-only", Date.now() + 60000);
  await backup(db, old);
  db.exec("DELETE FROM auth_revoked_tokens");
  revokeAuthSessionHash(db, "live-only", Date.now() + 60000);
  const bytes = readFileSync(old);
  assert.equal(inspectAndExtractLegacySqlite(bytes).tables.auth_revoked_tokens, undefined);
  importLegacySqliteIntoUnifiedDb(db, bytes, { workspaceId: ws, replaceExisting: true });
  assert.deepEqual(db.prepare("SELECT token_hash FROM auth_revoked_tokens").all().map(r => r.token_hash), ["live-only"]);
  assert.equal(db.prepare("SELECT id FROM ledger_entries").get()?.id, saved.id);
  const before = captureWorkspaceSnapshot(db, ws);
  for (const command of ["CREATE TABLE unknown_server_data (id INTEGER)",
    "DROP TABLE unknown_server_data; ALTER TABLE auth_revoked_tokens ADD COLUMN unknown TEXT"]) {
    const source = new DatabaseSync(old);
    try { source.exec(command); } finally { source.close(); }
    assert.throws(() => importLegacySqliteIntoUnifiedDb(db, readFileSync(old), { workspaceId: ws, replaceExisting: true }));
    assert.deepEqual(captureWorkspaceSnapshot(db, ws), before);
  }
});

test("revocation errors deny access while an unused revocation table remains optional", async t => {
  const { db } = fixture(t);
  const { isAuthSessionHashRevoked } = await import("../server/sqliteDb.ts");
  assert.equal(isAuthSessionHashRevoked(db, "session"), false);
  db.exec("CREATE TABLE auth_revoked_tokens(bad_column TEXT)");
  assert.equal(isAuthSessionHashRevoked(db, "session"), true);
});
