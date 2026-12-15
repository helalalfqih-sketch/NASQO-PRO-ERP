import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { computeAccountSummary } from "../src/accounting.ts";
import { getTrialBalanceReport } from "../server/financialReports.ts";
import { importLegacySqliteIntoUnifiedDb } from "../server/legacySqliteImporter.ts";
import { importSmartProSqlDump } from "../server/smartproSqlImporter.ts";
import { captureWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";
import {
  DEFAULT_WORKSPACE_ID as workspaceId, SqliteValidationError, closeSqliteDb,
  ensureEmptyWorkspace, exportWorkspaceJsonBackup, getFullWorkspaceBundle, getSqliteDb,
  insertJournalEntryRow, restoreUnifiedJsonBundle, upsertAccountRow,
} from "../server/sqliteDb.ts";

// The same references pass through both real parsers, including nullable
// aliases from older exports and a source ID also present at the destination.
function fixture(t, format, movements, currencies = "(1,'ريال'),(2,'ريال سعودي')") {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-currency-"));
  const file = join(dir, "live.db");
  t.after(() => { closeSqliteDb(); rmSync(dir, {recursive: true, force: true}); });
  const sql = format === "SQL";
  const table = sql ? "bounds" : "input_move";
  const party = sql ? "accounts" : "customers";
  const dump = `CREATE TABLE \`currencies\` (\`id\` INTEGER, \`name\` TEXT);
${currencies ? `INSERT INTO \`currencies\` VALUES ${currencies};` : ""}
CREATE TABLE \`boxes\` (\`id\` INTEGER, \`name\` TEXT, \`cur_id\` INTEGER);
INSERT INTO \`boxes\` VALUES (1,'العملاء',1);
CREATE TABLE \`${party}\` (\`id\` INTEGER, \`name\` TEXT, \`${sql ? "box_id" : "type"}\` INTEGER);
INSERT INTO \`${party}\` VALUES (1,'Source',1);
CREATE TABLE \`${table}\` (\`id\` INTEGER, \`${sql ? "acc_id" : "per_id"}\` INTEGER, \`cur\` TEXT, \`cur_id\` TEXT, \`dain\` INTEGER, \`madin\` INTEGER, \`date\` TEXT);
INSERT INTO \`${table}\` VALUES ${movements};`;
  let source;
  if (!sql) {
    const archive = new DatabaseSync(":memory:");
    try {
      archive.exec(dump);
      archive.prepare("VACUUM INTO ?").run(join(dir, "legacy.db"));
      source = readFileSync(join(dir, "legacy.db"));
    } finally { archive.close(); }
  }
  const db = getSqliteDb(file);
  ensureEmptyWorkspace(db, workspaceId);
  upsertAccountRow(db, workspaceId, {name: "Destination", category: "clients"});
  db.prepare("INSERT INTO currencies(workspace_id,code,name,legacy_id) VALUES(?,?,?,?)")
    .run(workspaceId, "USD", "دولار", 9);
  const restore = (replaceExisting = true) => {
    const options = {workspaceId, replaceExisting};
    return sql ? importSmartProSqlDump(db, dump, options) : importLegacySqliteIntoUnifiedDb(db, source, options);
  };
  const reopen = () => { closeSqliteDb(); return getSqliteDb(file); };
  return {db, restore, reopen};
}

for (const format of ["SQL", "SQLite"]) {
  test(`${format}: amounts, currency IDs and journal integrity survive replacement and restart`, t => {
    const f = fixture(t, format, `(1,1,'1',NULL,20,0,'2026-01-01'),(2,1,NULL,'01',0,20,'2026-01-01'),
(3,1,'٩',NULL,37,0,'2026-01-02'),(4,1,'0',NULL,38,0,'2026-01-02'),
(5,1,NULL,NULL,39,0,'2026-01-02'),(6,1,'  ',NULL,40,0,'2026-01-02'),
(7,1,'2','۲',12,0,'2026-01-03'),(8,1,NULL,'2',0,12,'2026-01-03')`.replaceAll("\n", ""));
    const result = f.restore();
    assert.deepEqual(result.anomalies.missingCurrencyIds, {"9":1, "0":1, missing:2});
    const stored = f.db.prepare("SELECT notes_json FROM legacy_imports").get();
    assert.deepEqual(JSON.parse(stored.notes_json).anomalies.missingCurrencyIds, result.anomalies.missingCurrencyIds);
    const {ledger, accounts, currencies} = getFullWorkspaceBundle(f.db, workspaceId, true);
    assert.equal(ledger.length, 8);
    assert.deepEqual(currencies.map(c => c.code).sort(), ["ريال", "ريال سعودي"].sort());
    const pending = ledger.filter(e => e.postingStatus === "historical_unposted").sort((a,b) => a.amount - b.amount);
    assert.deepEqual(pending.map(e => [e.currency, e.rawDain]), [
      ["عملة غير معرّفة (9)", 37], ["عملة غير معرّفة (0)", 38],
      ["عملة غير معرّفة", 39], ["عملة غير معرّفة", 40],
    ]);
    for (const [currency, expected] of [["ريال",20], ["ريال سعودي",12]]) {
      const summary = computeAccountSummary(accounts[0], ledger, currency);
      assert.deepEqual([summary.debitTotal, summary.creditTotal], [expected, expected]);
    }
    const other = upsertAccountRow(f.db, workspaceId, {name: "Offset", category: "shop", currency: "ريال"});
    const journal = {entryDate:"2026-02-01", currency:"ريال", idempotencyKey:"currency-after-restore",
      lines:[{accountId:accounts[0].id, debit: 13.25}, {accountId:other.id, credit:13.25}]};
    const posted = insertJournalEntryRow(f.db, workspaceId, journal);
    const db = f.reopen();
    assert.equal(insertJournalEntryRow(db, workspaceId, journal).id, posted.id);
    const entry = db.prepare("SELECT SUM(debit_minor) d, SUM(credit_minor) c, COUNT(*) n FROM journal_entry_lines").get();
    assert.deepEqual([entry.d,entry.c,entry.n], [1325,1325,2]);
    const trial = getTrialBalanceReport(db, workspaceId, {currency:"ريال"});
    assert.deepEqual([trial.totalDebitTurnover, trial.totalCreditTurnover, trial.netDifference], [33.25,33.25,0]);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  });

  test(`${format}: an empty source catalog cannot borrow a default currency or a matching local ID`, t => {
    const f = fixture(t, format, "(1,1,1,NULL,20,0,'2026-02-01'),(2,1,9,NULL,37,0,'2026-02-01')", "");
    const result = f.restore();
    const db = f.reopen();
    const {ledger} = getFullWorkspaceBundle(db, workspaceId, true);
    assert.equal(ledger.length, 2);
    assert.ok(ledger.every(e => e.postingStatus === "historical_unposted"));
    assert.deepEqual(ledger.map(e => e.currency).sort(), ["عملة غير معرّفة (1)", "عملة غير معرّفة (9)"]);
    assert.deepEqual(result.anomalies.missingCurrencyIds, {"1": 1, "9": 1});
    assert.equal(getTrialBalanceReport(db, workspaceId).totalDebitTurnover, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get().n, 0);
  });

  test(`${format}: long unknown IDs remain identifiable after collection-only JSON restore`, t => {
    const f = fixture(t, format, "(1,1,'9007199254740991',NULL,22,0,'2026-01-01')");
    f.restore();
    const {sqliteSnapshot, ...collections} = exportWorkspaceJsonBackup(f.db, workspaceId);
    restoreUnifiedJsonBundle(f.db, workspaceId, collections);
    const [restored] = getFullWorkspaceBundle(f.reopen(), workspaceId, true).ledger;
    assert.equal(restored.postingStatus, "historical_unposted");
    assert.equal(restored.currency, "عملة غير معرّفة (9007199254740991)");
    assert.equal(restored.rawDain, 22);
  });

  for (const [reason, refs, definitions] of [
    ["conflicting currency aliases", "1,2"],
    ["fractional currency ID", "'1.5',NULL"],
    ["malformed currency ID", "'abc',NULL"],
    ["unsafe currency ID", "'9007199254740992',NULL"],
    ["oversized numeric text", `'${"0".repeat(300)}1',NULL`],
    ["blank currency name", "1,NULL", "(1,' ')"],
    ["reserved currency marker", "1,NULL", "(1,'عملة غير معرّفة (2)')"],
    ["duplicate currency ID", "1,NULL", "(1,'ريال'),(1,'دولار')"],
  ]) test(`${format}: reject ${reason} without changing destination`, t => {
    const f = fixture(t, format, `(1,1,1,NULL,20,0,'2026-02-01'),(2,1,${refs},37,0,'2026-02-01')`, definitions);
    const initial = captureWorkspaceSnapshot(f.db, workspaceId);
    assert.throws(() => f.restore(), e => e instanceof SqliteValidationError && /العملة/.test(e.message));
    assert.deepEqual(captureWorkspaceSnapshot(f.reopen(), workspaceId), initial);
  });
}

test("SQLite merge keeps known and unknown history unposted despite overlapping local currency IDs", t => {
  const f = fixture(t, "SQLite", "(1,1,1,NULL,20,0,'2026-02-01'),(2,1,9,NULL,37,0,'2026-02-01')");
  f.restore(false);
  const db = f.reopen();
  const ledger = getFullWorkspaceBundle(db, workspaceId, true).ledger;
  assert.equal(ledger.length, 2);
  assert.ok(ledger.every(e => e.postingStatus === "historical_unposted"));
  assert.equal(ledger.find(e => e.amount === 37).currency, "عملة غير معرّفة (9)");
  assert.equal(getTrialBalanceReport(db, workspaceId).totalDebitTurnover, 0);
});
