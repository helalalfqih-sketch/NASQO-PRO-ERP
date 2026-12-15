import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { importLegacySqliteIntoUnifiedDb } from "../server/legacySqliteImporter.ts";
import { prepareWorkspaceRestore, readRestoreSafetyBackup, withApprovedRestore } from "../server/restoreSafety.ts";
import { importSmartProSqlDump } from "../server/smartproSqlImporter.ts";
import {
  SqliteValidationError, closeSqliteDb, ensureEmptyWorkspace, getSqliteDb,
  insertLedgerEntryRow, setWorkspaceClosedUntilDate, upsertAccountRow, upsertWarehouseRow,
} from "../server/sqliteDb.ts";
import { defaultBusinessProfile } from "../src/utils/businessSetup.ts";
import { captureWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";

const digest = value => createHash("sha256").update(value).digest("hex");
const example = `
CREATE TABLE "currencies" ("id" int, "name" text);
INSERT INTO "currencies" VALUES (1,'ريال');
CREATE TABLE "boxes" ("id" int, "name" text, "cur" int);
INSERT INTO "boxes" VALUES (1,'العملاء',1),(9,'Pending',77);
CREATE TABLE "cboxes" ("id" int, "name" text, "cur" int);
INSERT INTO "cboxes" VALUES (1,'Imported cashbox',1);
CREATE TABLE "stores" ("id" int, "name" text);
INSERT INTO "stores" VALUES (1,'Imported store');
CREATE TABLE "accounts" ("id" int, "name" text, "box_id" int);
INSERT INTO "accounts" VALUES (1,'Imported party',1);
CREATE TABLE "products" ("id" int, "name" text, "unit" text, "price2" text, "cur" int);
INSERT INTO "products" VALUES (1,'Imported item','حبة','0.123456789',1);
CREATE TABLE "bounds" ("id" text, "acc_id" text, "cur" int, "dain" text, "madin" text, "doc_type" int, "date" text, "cboxid" int, "curprice" text);
INSERT INTO "bounds" VALUES (1,1,1,321,0,2,'2026-12-01',1,'0.00001'),(2,1,77,400,0,2,'2026-12-02',0,'1');
CREATE TABLE "bill_details" ("id" int, "bill_id" int, "prod_id" int, "store_id" int, "price" real, "amount" real, "total" real);
INSERT INTO "bill_details" VALUES (1,1,1,1,107,3,321);
CREATE TABLE "store_trans" ("id" int, "store_id1" int, "store_id2" int, "date" text);
INSERT INTO "store_trans" VALUES (1,0,1,'2026-12-01');
CREATE TABLE "trans_details" ("id" int, "bill_id" int, "prod_id" int, "amount" real);
INSERT INTO "trans_details" VALUES (1,1,1,3);
`.replaceAll('"', '`');

function fixture(t, format) {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-workspaces-"));
  const file = join(dir, "live.sqlite");
  t.after(() => { closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  let db = getSqliteDb(file);
  const snapshot = ws => captureWorkspaceSnapshot(db, ws);
  function source(raw = example) {
    if (format === "SQL") return raw;
    const archive = new DatabaseSync(":memory:");
    const path = join(dir, digest(raw) + ".sqlite");
    try {
      archive.exec(raw.replaceAll("accounts", "customers").replaceAll("bounds", "input_move")
        .replaceAll("acc_id", "per_id").replaceAll("box_id", "type").replaceAll("GROUP_KEY", "box_id"));
      archive.prepare("VACUUM INTO ?").run(path);
      return readFileSync(path);
    } finally { archive.close(); }
  }
  function protect(ws) {
    ensureEmptyWorkspace(db, ws);
    return upsertAccountRow(db, ws, { name: "Protected", category: "clients", currency: "ريال", openingBalance: 987.65 });
  }
  function run(ws, data, replaceExisting) {
    const options = { workspaceId: ws, replaceExisting };
    const apply = () => format === "SQL"
      ? importSmartProSqlDump(db, data, options)
      : importLegacySqliteIntoUnifiedDb(db, data, options);
    if (!replaceExisting) return apply();
    const review = prepareWorkspaceRestore(db, ws);
    const backup = JSON.parse(readRestoreSafetyBackup(ws, review.token).toString());
    assert.equal(backup.sqliteSnapshot.sha256, snapshot(ws).sha256);
    return withApprovedRestore(db, ws, review.token, apply);
  }
  function reopen(...workspaces) {
    const before = workspaces.map(snapshot);
    closeSqliteDb();
    db = getSqliteDb(file);
    assert.deepEqual(workspaces.map(snapshot), before);
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  }
  return { get db() { return db; }, source, protect, snapshot, run, reopen };
}

function checkImport(f, ws, data, replace, amount = 321) {
  const rows = f.snapshot(ws).tables;
  const [account] = rows.accounts.filter(a => a.legacy_id === 1);
  const [item] = rows.inventory_items;
  const [warehouse] = rows.warehouses;
  const [entry, unknown] = rows.ledger_entries;
  const [line] = rows.invoice_lines;
  const [transfer] = rows.stock_transfers;
  const [move] = rows.stock_transfer_lines;
  const [receipt] = rows.legacy_imports;
  assert.equal(receipt.source_sha256, digest(data));
  assert.equal(rows.accounts.length, replace ? 1 : 2);
  assert.equal(rows.ledger_entries.length, 2);
  assert.equal(rows.journal_entries.length, 0);
  assert.equal(rows.invoice_lines.length, 1);
  assert.equal(rows.stock_transfer_lines.length, 1);
  assert.equal(account.group_id, rows.account_groups.find(g => g.legacy_id === 1).id);
  assert.equal(entry.cashbox_id, rows.cashboxes.find(c => c.name === "Imported cashbox").id);
  assert.deepEqual([entry.account_id, entry.warehouse_id, entry.amount, entry.exchange_rate, entry.posting_status],
    [account.id, warehouse.id, amount, 0.00001, replace ? "posted" : "historical_unposted"]);
  assert.deepEqual([unknown.account_id, unknown.amount, unknown.currency, unknown.posting_status],
    [account.id, 400, "عملة غير معرّفة (77)", "historical_unposted"]);
  assert.deepEqual([item.warehouse_id, item.quantity, item.avg_cost, item.quantity_unverified],
    [warehouse.id, 0, 0.123456789, 1]);
  assert.deepEqual([line.entry_id, line.inventory_item_id, line.warehouse_id, line.quantity, line.price, line.total],
    [entry.id, item.id, warehouse.id, 3, 107, 321]);
  assert.deepEqual([transfer.to_warehouse_id, move.transfer_id, move.inventory_item_id], [warehouse.id, transfer.id, item.id]);
  for (const row of [account, item, warehouse, entry, unknown]) assert.equal(row.legacy_ref.slice(0, 12), digest(data).slice(0, 12));
  return [account.id, warehouse.id, item.id, entry.id, unknown.id, receipt.id];
}

for (const format of ["SQL", "SQLite"]) {
  for (const replace of [true, false]) {
    test(`${format} ${replace ? "restore" : "add"} keeps identical source IDs and bytes isolated across businesses`, t => {
      const f = fixture(t, format);
      const data = f.source();
      for (const ws of ["first", "second"]) {
        f.protect(ws);
        f.run(ws, data, replace);
      }
      const first = f.snapshot("first");
      f.reopen("first", "second");
      const a = checkImport(f, "first", data, replace);
      const b = checkImport(f, "second", data, replace);
      assert.ok(a.every(id => !b.includes(id)));
      const saved = f.snapshot("second");
      f.run("second", data, false);
      assert.deepEqual(f.snapshot("second"), saved);
      if (replace) {
        f.run("second", data, true);
        assert.deepEqual(checkImport(f, "second", data, true), b);
      } else {
        assert.equal(saved.tables.accounts.find(row => row.name === "Protected").opening_balance, 987.65);
      }
      f.reopen("first", "second");
      assert.deepEqual(f.snapshot("first"), first);
    });
  }

  for (const replace of [true, false]) {
    test(`${format} ${replace ? "replacement" : "addition"} supports the first real receipt with verified import provenance`, t => {
      const f = fixture(t, format);
      f.protect("first");
      f.run("first", f.source(example.replace("321,0,2", "100,0,2")), replace);
      const original = f.snapshot("first");
      f.protect("second");
      const data = f.source();
      f.run("second", data, replace);
      f.reopen("first", "second");
      const [party, store, product] = checkImport(f, "second", data, replace);
      const purchase = { accountId: party, accountName: "Imported party", kind: "invoice", direction: "credit",
        payment: "credit", invoiceContent: "items", warehouseId: store, amount: 20, currency: "ريال", exchangeRate: 1,
        entryDate: "2026-12-03", idempotencyKey: "first-receipt",
        lines: [{ inventoryItemId: product, itemName: "Imported item", quantity: 2, price: 10, unit: "حبة" }] };
      const id = insertLedgerEntryRow(f.db, "second", purchase).id;
      f.reopen("first", "second");
      assert.equal(insertLedgerEntryRow(f.db, "second", purchase).id, id);
      const stock = f.snapshot("second").tables.inventory_items[0];
      assert.deepEqual([stock.quantity, stock.valuation_minor, stock.catalog_reference_cost, stock.legacy_stock_pending],
        [2, 2000, 0.123456789, 1]);
      const legs = f.snapshot("second").tables.journal_entry_lines;
      assert.deepEqual(legs.map(r => [r.debit_minor, r.credit_minor]).sort(), [[0, 2000], [2000, 0]]);
      assert.equal(legs.find(r => r.credit_minor === 2000).account_id, party);
      assert.deepEqual(f.snapshot("first"), original);
    });
  }

  test(`${format} additive import never borrows an existing account or cashbox by legacy number`, t => {
    const f = fixture(t, format);
    const local = f.protect("live");
    const data = f.source();
    const prefix = (format === "SQL" ? "sp_" : "lg") + digest(data).slice(0, 10);
    const occupied = prefix + "_acc_1";
    f.db.prepare("UPDATE accounts SET id=? WHERE id=?").run(occupied, local.id);
    f.db.prepare("INSERT INTO cashboxes (workspace_id,name,currency_code,legacy_id) VALUES (?,?,?,1)")
      .run("live", "Protected cashbox", "ريال");
    f.run("live", data, false);
    f.reopen("live");
    const [imported] = checkImport(f, "live", data, false);
    assert.notEqual(imported, occupied);
    const rows = f.snapshot("live").tables;
    assert.equal(rows.accounts.find(a => a.id === occupied).opening_balance, 987.65);
    assert.equal(rows.cashboxes.length, 2);
    assert.equal(rows.cashboxes[0].name, "Protected cashbox");
    const saved = f.snapshot("live");
    f.run("live", data, false);
    assert.deepEqual(f.snapshot("live"), saved);
  });

  test(`${format} keeps unequal high-precision register sides open and explicit unknown group currency unposted`, t => {
    const f = fixture(t, format);
    f.protect("live");
    const raw = example.replace("321,0,2", "321.006,321.001,2");
    f.run("live", f.source(raw), true);
    f.reopen("live");
    const entry = f.snapshot("live").tables.ledger_entries[0];
    assert.deepEqual([entry.raw_dain, entry.raw_madin, entry.settled_on_receipt, entry.payment], [321.006, 321.001, 0, "credit"]);
    const party = raw.replace("`box_id` int", "`box_id` int, `GROUP_KEY` int")
      .replace("'Imported party',1", "'Imported party',1,9");
    // Both formats contain a classification type and an explicit group ID.
    const source = format === "SQL" ? party.replace("box_id", "type").replace("GROUP_KEY", "box_id") : party;
    f.run("live", f.source(source), true);
    assert.equal(f.snapshot("live").tables.ledger_entries[0].posting_status, "historical_unposted");
  });

  test(`${format} retains the destination identity, accounting calendar and fiscal cutoff`, t => {
    const f = fixture(t, format);
    f.protect("live");
    const profile = JSON.stringify({ ...defaultBusinessProfile(), timezone: "UTC" });
    f.db.prepare("UPDATE workspaces SET company_name=?, business_profile_json=? WHERE id='live'").run("Business", profile);
    setWorkspaceClosedUntilDate(f.db, "live", "2026-12-01");
    const identity = () => f.db.prepare(
      "SELECT id, owner_id, company_name, created_at, business_profile_json, closed_until_date FROM workspaces WHERE id='live'",
    ).get();
    const before = identity();
    f.run("live", f.source(example.replace("'0.00001'", "'0'")), true);
    f.reopen("live");
    assert.deepEqual(identity(), before);
    const snapshot = f.snapshot("live");
    const [entry] = snapshot.tables.ledger_entries;
    assert.equal(entry.exchange_rate, 0);
    assert.throws(() => insertLedgerEntryRow(f.db, "live", {
      accountId: entry.account_id, kind: "voucher", direction: "debit", amount: 8, payment: "balance",
      currency: "ريال", entryDate: "2026-12-01",
    }), /فترة مالية/);
    assert.deepEqual(f.snapshot("live"), snapshot);
  });

  test(`${format} keeps a catalog without a source warehouse unassigned`, t => {
    const f = fixture(t, format);
    f.protect("live");
    const catalog = example.split("\n").filter(row => /`products`|`currencies`/.test(row)).join("\n");
    f.run("live", f.source(catalog), true);
    f.reopen("live");
    const rows = f.snapshot("live").tables;
    assert.equal(rows.inventory_items.length, 1);
    assert.equal(rows.warehouses.length, 0);
    assert.equal(rows.inventory_items[0].warehouse_id, null);
    assert.equal(rows.inventory_items[0].quantity, 0);
    assert.equal(rows.inventory_items[0].avg_cost, 0.123456789);
  });

  test(`${format} rejects a skipped write even when no child refers to that movement`, t => {
    const f = fixture(t, format);
    f.protect("live");
    const before = f.snapshot("live");
    f.db.exec("CREATE TEMP TRIGGER skip BEFORE INSERT ON ledger_entries WHEN NEW.legacy_id=2 BEGIN SELECT RAISE(IGNORE); END");
    const data = f.source();
    for (const replace of [false, true]) {
      assert.throws(() => f.run("live", data, replace), SqliteValidationError);
      assert.deepEqual(f.snapshot("live"), before);
    }
    f.reopen("live");
  });

  const invalid = {
    "empty archive": example.replace(/^INSERT INTO .*;$/gm, ""),
    "duplicate account": example.replace("'Imported party',1);", "'Imported party',1),(1,'Other',1);"),
    "duplicate movement": example.replace("(2,1,77,400", "(1,1,77,400"),
    "duplicate product": example.replace("'0.123456789',1);", "'0.123456789',1),(1,'Duplicate','u','1',1);"),
    "orphan movement": example.replace("(1,1,1,321", "(1,777,1,321"),
    "orphan invoice line": example.replace("(1,1,1,1,107", "(1,779,1,1,107"),
    "orphan invoice product": example.replace("(1,1,1,1,107", "(1,1,778,1,107"),
    "orphan invoice warehouse": example.replace("(1,1,1,1,107", "(1,1,1,779,107"),
    "orphan transfer line": example.replace("(1,1,1,3);", "(1,779,1,3);"),
    "fractional movement ID": example.replace("(2,1,77,400", "(2.1,1,77,400"),
    "ambiguous account reference": example.replace("(1,1,1,321", "(1,'1 0',1,321"),
    "negative debit": example.replace("321,0,2", "-321,0,2"),
    "negative credit": example.replace("321,0,2", "0,-321,2"),
    "negative catalog cost": example.replace("0.123456789", "-0.123456789"),
    "lossy amount": example.replace("321,0,2", "'90071992547409.91',0,2"),
  };
  if (format === "SQL") invalid["truncated statement"] = example.trimEnd().slice(0, -2);
  for (const [scenario, raw] of Object.entries(invalid)) {
    test(`${format} rejects ${scenario} without replacing or adding any records`, t => {
      const f = fixture(t, format);
      f.protect("live");
      const before = f.snapshot("live");
      const data = f.source(raw);
      for (const replace of [true, false]) {
        assert.throws(() => f.run("live", data, replace), SqliteValidationError);
        f.reopen("live");
        assert.deepEqual(f.snapshot("live"), before);
      }
    });
  }

  test(`${format} rolls back late failures and refuses to cascade into a different workspace`, t => {
    const f = fixture(t, format);
    const data = f.source();
    f.protect("live");
    f.protect("other");
    const store = upsertWarehouseRow(f.db, "live", { name: "Preserved" });
    const original = f.snapshot("live");
    f.db.exec("CREATE TEMP TRIGGER injected BEFORE INSERT ON legacy_imports BEGIN SELECT RAISE(ABORT,'injected'); END");
    for (const replace of [false, true]) {
      assert.throws(() => f.run("live", data, replace), /injected/);
      assert.deepEqual(f.snapshot("live"), original);
    }
    f.reopen("live", "other");
    f.db.prepare("INSERT INTO inventory_items (id, workspace_id, warehouse_id, name, created_at, updated_at) VALUES ('old','other',?,'Historic','a','b')")
      .run(store.id);
    const other = f.snapshot("other");
    assert.throws(() => f.run("live", data, true), SqliteValidationError);
    f.reopen("live", "other");
    assert.deepEqual(f.snapshot("live"), original);
    assert.deepEqual(f.snapshot("other"), other);
  });
}

for (const [fields, values, groupId] of [
  ["type int, box_id int", "1,9", 9],
  ["type int, box_id int", "9,1", 1],
  ["type int, box_id int", "9,NULL", 9],
  ["type int", "9", 9],
  ["box_id int", "1", 1],
  ["", "", null],
]) {
  for (const replace of [true, false]) {
    const mode = replace ? "replacement" : "addition";
    const description = fields ? `(${fields}) = (${values})` : "no group fields";
    test(`SQLite group binding after ${mode} and reopen with ${description}`, t => {
      const f = fixture(t, "SQLite");
      // The fixture maps GROUP_KEY to an explicit box_id alongside the older type column.
      const data = f.source(example
        .replace(", `box_id` int", fields ? ", " + fields.replace("box_id", "GROUP_KEY") : "")
        .replace("'Imported party',1", "'Imported party'" + (values ? "," + values : "")));
      f.protect("live");
      f.run("live", data, replace);
      f.reopen("live");
      const rows = f.snapshot("live").tables;
      const account = rows.accounts.find(a => a.legacy_id === 1);
      const group = rows.account_groups.find(g => g.legacy_id === groupId);
      const entry = rows.ledger_entries.find(e => e.legacy_id === 1);
      assert.equal(account.group_id, groupId === null ? null : group.id);
      assert.equal(account.currency, groupId === 9 ? "عملة غير معرّفة (77)" : "ريال");
      if (group) assert.equal(account.category, group.category);
      assert.equal(entry.account_id, account.id);
      assert.equal(entry.posting_status, replace && groupId !== 9 ? "posted" : "historical_unposted");
      assert.equal(account.note, group ? "المجموعة الأصلية: " + group.name : "");
    });
  }
}
