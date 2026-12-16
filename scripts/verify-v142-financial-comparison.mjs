import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const headRoot = process.cwd();
const baselineRoot = process.env.BASELINE_DIR ? path.resolve(process.env.BASELINE_DIR) : "";
const outFile = process.env.V142_WEB_EVIDENCE_OUT ? path.resolve(process.env.V142_WEB_EVIDENCE_OUT) : "";

function buildFixtureSqlite(dir) {
  const filePath = path.join(dir, "synthetic-v142-comparison.back");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE currencies (id INTEGER PRIMARY KEY, name TEXT);
      INSERT INTO currencies VALUES (1, 'ريال'), (2, 'دولار');
      CREATE TABLE boxes (id INTEGER PRIMARY KEY, name TEXT, cur INTEGER);
      INSERT INTO boxes VALUES (1, 'العملاء', 1);
      CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, type INTEGER);
      INSERT INTO customers VALUES (1, 'عميل المقارنة', 1);
      CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT);
      INSERT INTO stores VALUES (1, 'مخزن المقارنة');
      CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, unit TEXT, cur INTEGER);
      INSERT INTO products VALUES (1, 'صنف المقارنة', 'حبة', 1);
      CREATE TABLE input_move (id INTEGER PRIMARY KEY, per_id INTEGER, dain REAL, madin REAL, cur INTEGER, bill_type INTEGER, year INTEGER, month INTEGER, day INTEGER, curprice REAL);
      INSERT INTO input_move VALUES
        (1, 1, 200, 0, 1, 2, 2026, 12, 1, 1),
        (2, 1, 900, 0, 99, 2, 2026, 12, 2, 1),
        (3, 1, 0, 50, 1, 1, 2026, 12, 3, 1);
    `);
    db.prepare("VACUUM INTO ?").run(filePath);
  } finally {
    db.close();
  }
  return fs.readFileSync(filePath);
}

const additiveSql = `
CREATE TABLE \`currencies\` (\`id\` int, \`name\` text);
INSERT INTO \`currencies\` VALUES (1,'ريال');
CREATE TABLE \`boxes\` (\`id\` int, \`name\` text, \`cur_id\` int);
INSERT INTO \`boxes\` VALUES (1,'عملاء',1);
CREATE TABLE \`stores\` (\`id\` int, \`name\` text, \`details\` text);
INSERT INTO \`stores\` VALUES (1,'مخزن','');
CREATE TABLE \`accounts\` (\`id\` int, \`name\` text, \`box_id\` int, \`lim\` text);
INSERT INTO \`accounts\` VALUES (1,'عميل إضافي',1,'0');
CREATE TABLE \`bounds\` (\`id\` int, \`acc_id\` int, \`cur_id\` int, \`dain\` real, \`madin\` real, \`doc_type\` int, \`date\` text, \`details\` text);
INSERT INTO \`bounds\` VALUES (1,1,1,100,0,2,'2026-12-05','حركة ريال'),(2,1,77,400,0,2,'2026-12-05','حركة مجهولة 77');
`;

async function measureVersion(repoRoot, { sharedFile = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-cmp-"));
  const dbPath = path.join(dir, "live.sqlite");
  const sqlMod = await import(pathToFileURL(path.join(repoRoot, "server/sqliteDb.ts")).href);
  const sqliteImporterMod = await import(pathToFileURL(path.join(repoRoot, "server/legacySqliteImporter.ts")).href);
  const sqlImporterMod = await import(pathToFileURL(path.join(repoRoot, "server/smartproSqlImporter.ts")).href);
  const accountingMod = await import(pathToFileURL(path.join(repoRoot, "src/accounting.ts")).href);
  const erpMod = await import(pathToFileURL(path.join(repoRoot, "src/erp.ts")).href);
  try {
    const replacementDb = sqlMod.getSqliteDb(dbPath);
    const bytes = buildFixtureSqlite(dir);
    const rep = sqliteImporterMod.importLegacySqliteIntoUnifiedDb(replacementDb, bytes, {
      workspaceId: sqlMod.DEFAULT_WORKSPACE_ID,
      replaceExisting: true,
      fileName: "cmp.back",
    });
    const bundle = sqlMod.getFullWorkspaceBundle(replacementDb, sqlMod.DEFAULT_WORKSPACE_ID, true);
    const acc = bundle.accounts[0];
    const summary = accountingMod.computeAccountSummary(acc, bundle.ledger, "ريال");
    const income = erpMod.computeIncomeStatement(bundle.accounts, bundle.ledger, { currency: "ريال" });
    const unknownEntry = bundle.ledger.find((e) => e.entryNumber === 2);

    // V14.1 imported global legacy IDs. Give each currency experiment its
    // own database on both revisions. Also check the shared file on HEAD.
    const additivePath = sharedFile ? dbPath : path.join(dir, "additive.sqlite");
    const db = sqlMod.getSqliteDb(additivePath);
    sqlMod.ensureEmptyWorkspace(db, "add_ws");
    const addAcc = sqlMod.upsertAccountRow(db, "add_ws", { name: "Live Account", category: "clients", currency: "ريال" });
    const addOffset = sqlMod.upsertAccountRow(db, "add_ws", { name: "Live Offset", category: "shop", currency: "ريال" });
    sqlMod.insertLedgerEntryRow(db, "add_ws", {
      accountId: addAcc.id,
      accountName: addAcc.name,
      counterpartAccountId: addOffset.id,
      counterpartAccountName: addOffset.name,
      kind: "voucher",
      direction: "debit",
      payment: "balance",
      currency: "ريال",
      amount: 500,
      entryDate: "2026-12-01",
    });
    const addReport = sqlImporterMod.importSmartProSqlDump(db, additiveSql, {
      workspaceId: "add_ws",
      sourceName: "add.sql",
      replaceExisting: false,
    });
    const addBundle = sqlMod.getFullWorkspaceBundle(db, "add_ws", true);
    const addUnknown = addBundle.ledger.find((e) => e.amount === 400);
    const addKnown = addBundle.ledger.find((e) => e.amount === 100);
    const addLiveSummary = accountingMod.computeAccountSummary(addAcc, addBundle.ledger, "ريال");

    sqlMod.closeSqliteDb();
    const reopened = sqlMod.getSqliteDb(additivePath);
    assert.deepEqual(sqlMod.getFullWorkspaceBundle(reopened, "add_ws", true).ledger, addBundle.ledger);
    assert.equal(reopened.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(reopened.prepare("PRAGMA foreign_key_check").all(), []);
    const restored = sqlMod.getSqliteDb(dbPath);
    const after = sqlMod.getFullWorkspaceBundle(restored, sqlMod.DEFAULT_WORKSPACE_ID, true);
    // A WAL checkpoint changes file size and each stats query stamps its read time.
    for (const key of Object.keys(bundle)) {
      if (key !== "stats") assert.deepEqual(after[key], bundle[key], key);
    }
    assert.deepEqual(after.stats.imports, bundle.stats.imports);
    assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);

    return {
      replacement: {
        clientDebitRiyal: summary.debitTotal,
        clientCreditRiyal: summary.creditTotal,
        clientNetRiyal: summary.netBalance,
        incomeSalesRiyal: income.salesRevenue,
        unknownCurrencyStored: unknownEntry?.currency ?? null,
        unknownPostingStatus: unknownEntry?.postingStatus ?? null,
        missingCurrencyIds: rep.anomalies?.missingCurrencyIds ?? {},
      },
      additiveSql: {
        liveDebitRiyal: addLiveSummary.debitTotal,
        importedKnownPostingStatus: addKnown?.postingStatus ?? null,
        importedUnknownCurrency: addUnknown?.currency ?? null,
        importedUnknownPostingStatus: addUnknown?.postingStatus ?? null,
        companyNamePreserved: addBundle.workspace.companyName,
        missingCurrencyIds: addReport.anomalies?.missingCurrencyIds ?? {},
      },
    };
  } finally {
    sqlMod.closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const headMetrics = await measureVersion(headRoot);
assert.deepEqual(await measureVersion(headRoot, { sharedFile: true }), headMetrics);
assert.deepEqual(headMetrics.replacement, {
  clientDebitRiyal: 200,
  clientCreditRiyal: 50,
  clientNetRiyal: 150,
  incomeSalesRiyal: 200,
  unknownCurrencyStored: "عملة غير معرّفة (99)",
  unknownPostingStatus: "historical_unposted",
  missingCurrencyIds: { "99": 1 },
});
assert.deepEqual(headMetrics.additiveSql, {
  liveDebitRiyal: 500,
  importedKnownPostingStatus: "historical_unposted",
  importedUnknownCurrency: "عملة غير معرّفة (77)",
  importedUnknownPostingStatus: "historical_unposted",
  companyNamePreserved: "نسقو برو",
  missingCurrencyIds: { "77": 1 },
});

let baselineMetrics = null;
if (baselineRoot) {
  baselineMetrics = await measureVersion(baselineRoot);
  // Confirm V14.1 baseline exhibited the exact silent substitution / posting defect:
  assert.equal(baselineMetrics.replacement.clientDebitRiyal, 1100);
  assert.equal(baselineMetrics.replacement.incomeSalesRiyal, 1100);
  assert.equal(baselineMetrics.replacement.unknownCurrencyStored, "ريال");
  assert.equal(baselineMetrics.replacement.unknownPostingStatus, "posted");
  assert.equal(baselineMetrics.additiveSql.importedUnknownCurrency, "ريال");
  assert.equal(baselineMetrics.additiveSql.importedUnknownPostingStatus, "posted");
}

const payload = {
  generatedAt: new Date().toISOString(),
  baselineCommit: baselineRoot ? process.env.BASELINE_SHA || "65a58f1a3eca5431491f1ba8c9cc868cd081ba68" : null,
  headRoot,
  baseline: baselineMetrics,
  head: headMetrics,
};

if (outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const encoded = JSON.stringify(payload, null, 2) + "\n";
  fs.writeFileSync(outFile, encoded, "utf8");
  const digest = crypto.createHash("sha256").update(encoded, "utf8").digest("hex");
  fs.writeFileSync(`${outFile}.sha256`, `${digest}  ${path.basename(outFile)}\n`, "utf8");
}

console.log(JSON.stringify(payload, null, 2));
