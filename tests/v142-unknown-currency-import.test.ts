import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  computeAccountSummary,
  computeCategoryTotals,
  computeStatementRows,
} from "../src/accounting.ts";
import {
  computeBalanceSheet,
  computeIncomeStatement,
  computeTrialBalance,
  computeVatSummary,
} from "../src/erp.ts";
import { getTrialBalanceReport } from "../server/financialReports.ts";
import { mergeLegacyMasterRows, postLegacyEntryRows } from "../server/legacyHttpFinance.ts";
import { importLegacySqliteIntoUnifiedDb } from "../server/legacySqliteImporter.ts";
import { importSmartProSqlDump } from "../server/smartproSqlImporter.ts";
import {
  DEFAULT_WORKSPACE_ID,
  SqliteValidationError,
  closeSqliteDb,
  ensureEmptyWorkspace,
  exportWorkspaceJsonBackup,
  getCashboxesReport,
  getFullWorkspaceBundle,
  getInventoryMovementsReport,
  getSqliteDb,
  importAccountCardsRows,
  importInventoryCatalogRows,
  insertLedgerEntryRow,
  restoreUnifiedJsonBundle,
  upsertAccountRow,
  upsertWarehouseRow,
} from "../server/sqliteDb.ts";
import { captureWorkspaceSnapshot, snapshotFromTables } from "../server/workspaceSnapshot.ts";

function withTempWorkspace(run: (ctx: { dir: string; filePath: string; db: DatabaseSync }) => Promise<void> | void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-v142-"));
  const filePath = path.join(dir, "workspace.sqlite");
  const db = getSqliteDb(filePath);
  const cleanup = () => {
    closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    const res = run({ dir, filePath, db });
    if (res && typeof (res as Promise<void>).then === "function") {
      return (res as Promise<void>).finally(cleanup);
    }
    cleanup();
  } catch (err) {
    cleanup();
    throw err;
  }
}

function buildMixedCurrencySqliteBytes(dir: string, name = "legacy-mixed.back"): Uint8Array {
  const sourcePath = path.join(dir, name);
  const src = new DatabaseSync(":memory:");
  try {
    src.exec(`
      CREATE TABLE currencies (id INTEGER PRIMARY KEY, name TEXT, sympol TEXT, amount REAL, amount2 REAL, name2 TEXT);
      INSERT INTO currencies VALUES (1, 'ريال', 'ر.س', 1, 1, ''), (2, 'دولار', '$', 3.75, 1, '');
      CREATE TABLE boxes (id INTEGER PRIMARY KEY, name TEXT, cur INTEGER, hasbill INTEGER, isemp INTEGER, ord INTEGER);
      INSERT INTO boxes VALUES (1, 'العملاء', 1, 1, 0, 1), (2, 'الموردون', 2, 1, 0, 2), (9, 'ذمم تاريخية بعملة غير معرّفة', 99, 0, 0, 9);
      CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, details TEXT, type INTEGER, box_id INTEGER, phone TEXT, lim REAL, bstate INTEGER);
      INSERT INTO customers VALUES
        (1, 'عميل ريال', '', 1, 1, '', 0, 1),
        (2, 'مورد دولار', '', 3, 2, '', 0, 1),
        (3, 'حساب عملة مجهولة', '', 1, 9, '', 0, 1);
      CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT, details TEXT, state INTEGER);
      INSERT INTO stores VALUES (1, 'المخزن الرئيسي', '', 1);
      CREATE TABLE cboxes (id INTEGER PRIMARY KEY, name TEXT, details TEXT, state INTEGER, cur INTEGER, type INTEGER, ord INTEGER);
      INSERT INTO cboxes VALUES (1, 'صندوق الريال', '', 1, 1, 1, 1), (2, 'صندوق غير معرّف', '', 1, 99, 1, 2);
      CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, barcode TEXT, unit TEXT, price REAL, price2 REAL, cur INTEGER, defunit INTEGER, bstate INTEGER);
      INSERT INTO products VALUES (1, 'صنف رئيسي', 'V142-1', 'حبة', 100, 60, 1, 1, 1);
      CREATE TABLE input_move (
        id INTEGER PRIMARY KEY, per_id INTEGER, dain REAL, madin REAL, cur INTEGER, cur_id INTEGER,
        bill_type INTEGER, year INTEGER, month INTEGER, day INTEGER, curprice REAL, cboxid INTEGER, details TEXT
      );
      INSERT INTO input_move VALUES
        (101, 1, 200, 0, 1, NULL, 2, 2026, 12, 1, 1, 0, 'فاتورة بيع ريال صحيحة'),
        (102, 1, 0, 50, 1, NULL, 1, 2026, 12, 2, 1, 1, 'سند قبض ريال صحيح'),
        (103, 1, 900, 0, 99, NULL, 2, 2026, 12, 3, 1, 1, 'فاتورة بعملة غير معرّفة 99'),
        (104, 1, 0, 450, NULL, NULL, 1, 2026, 12, 4, 1, 1, 'سند بعملة فارغة NULL'),
        (105, 1, 300, 0, 0, NULL, 2, 2026, 12, 5, 1, 0, 'فاتورة بعملة صفر'),
        (106, 2, 0, 80, 2, NULL, 3, 2026, 12, 6, 3.75, 0, 'فاتورة شراء دولار صحيحة'),
        (107, 3, 125, 0, 1, NULL, 1, 2026, 12, 7, 1, 0, 'حركة على حساب عملته الأصلية غير معرّفة');
      CREATE TABLE bill_details (
        id INTEGER PRIMARY KEY, bill_id INTEGER, prod_id INTEGER, store_id INTEGER,
        unit TEXT, unitnum INTEGER, amount REAL, price REAL, total REAL, discount REAL, bonus REAL
      );
      INSERT INTO bill_details VALUES
        (1, 101, 1, 1, 'حبة', 1, 2, 100, 200, 0, 0),
        (2, 103, 1, 1, 'حبة', 1, 9, 100, 900, 0, 0),
        (3, 106, 1, 1, 'حبة', 1, 1, 80, 80, 0, 0);
    `);
    src.prepare("VACUUM INTO ?").run(sourcePath);
  } finally {
    src.close();
  }
  return fs.readFileSync(sourcePath);
}

test("Web replacement SQLite import isolates unknown currencies across all reports while preserving history", () =>
  withTempWorkspace(({ dir, db }) => {
    const bytes = buildMixedCurrencySqliteBytes(dir);
    const result = importLegacySqliteIntoUnifiedDb(db, bytes, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      replaceExisting: true,
      fileName: "legacy-mixed.back",
    });

    assert.equal(result.integrity, "ok");
    assert.deepEqual(result.anomalies.missingCurrencyIds, { "99": 1, missing: 1, "0": 1 });

    const bundle = getFullWorkspaceBundle(db, DEFAULT_WORKSPACE_ID, true);
    assert.equal(bundle.ledger.length, 7);

    const byNum = new Map(bundle.ledger.map((e) => [e.entryNumber, e]));
    assert.equal(byNum.get(101)!.currency, "ريال");
    assert.equal(byNum.get(101)!.postingStatus, "posted");
    assert.equal(byNum.get(102)!.currency, "ريال");
    assert.equal(byNum.get(102)!.postingStatus, "posted");
    assert.equal(byNum.get(103)!.currency, "عملة غير معرّفة (99)");
    assert.equal(byNum.get(103)!.postingStatus, "historical_unposted");
    assert.equal(byNum.get(103)!.rawDain, 900);
    assert.equal(byNum.get(104)!.currency, "عملة غير معرّفة");
    assert.equal(byNum.get(104)!.postingStatus, "historical_unposted");
    assert.equal(byNum.get(104)!.rawMadin, 450);
    assert.equal(byNum.get(105)!.currency, "عملة غير معرّفة (0)");
    assert.equal(byNum.get(105)!.postingStatus, "historical_unposted");
    assert.equal(byNum.get(106)!.currency, "دولار");
    assert.equal(byNum.get(106)!.postingStatus, "posted");
    assert.equal(byNum.get(107)!.postingStatus, "historical_unposted");

    const clientAcc = bundle.accounts.find((a) => a.name === "عميل ريال")!;
    const supplierAcc = bundle.accounts.find((a) => a.name === "مورد دولار")!;
    const unknownAcc = bundle.accounts.find((a) => a.name === "حساب عملة مجهولة")!;
    assert.equal(unknownAcc.currency, "عملة غير معرّفة (99)");

    // Exact expected SAR client summary: 200 debit - 50 credit = 150 net debit (900, 450, 300 excluded)
    const clientSummary = computeAccountSummary(clientAcc, bundle.ledger, "ريال");
    assert.deepEqual(
      { debit: clientSummary.debitTotal, credit: clientSummary.creditTotal, net: clientSummary.netBalance },
      { debit: 200, credit: 50, net: 150 },
    );
    const clientAll = computeAccountSummary(clientAcc, bundle.ledger);
    assert.deepEqual(
      { debit: clientAll.debitTotal, credit: clientAll.creditTotal, net: clientAll.netBalance },
      { debit: 200, credit: 50, net: 150 },
    );

    const supplierUsd = computeAccountSummary(supplierAcc, bundle.ledger, "دولار");
    assert.deepEqual({ debit: supplierUsd.debitTotal, credit: supplierUsd.creditTotal }, { debit: 0, credit: 80 });

    const unknownSum = computeAccountSummary(unknownAcc, bundle.ledger);
    assert.deepEqual({ debit: unknownSum.debitTotal, credit: unknownSum.creditTotal }, { debit: 0, credit: 0 });

    const catSar = computeCategoryTotals(bundle.accounts, bundle.ledger, "ريال");
    assert.equal(catSar.clients.debitTotal, 200);
    assert.equal(catSar.clients.creditTotal, 50);

    const stmtSar = computeStatementRows(clientAcc, bundle.ledger, { currency: "ريال" });
    assert.equal(stmtSar.debitTotal, 200);
    assert.equal(stmtSar.creditTotal, 50);
    assert.equal(stmtSar.netBalance, 150);

    const tbSar = computeTrialBalance(bundle.accounts, bundle.ledger, { currency: "ريال" });
    assert.deepEqual([tbSar.totalDebitTurnover, tbSar.totalCreditTurnover], [200, 50]);
    const tbAll = getTrialBalanceReport(db, DEFAULT_WORKSPACE_ID, { baseCurrency: "ريال" });
    assert.deepEqual([tbAll.totalDebitTurnover, tbAll.totalCreditTurnover], [200, 350]);

    const incomeSar = computeIncomeStatement(bundle.accounts, bundle.ledger, { currency: "ريال" });
    assert.equal(incomeSar.salesRevenue, 200);
    const bsSar = computeBalanceSheet(bundle.accounts, bundle.ledger, bundle.inventory, { currency: "ريال" });
    assert.equal(bsSar.currentPeriodProfit, 200);
    assert.equal(bsSar.accountsReceivable, 150);
    // The server supplies the durable workspace projection. The production
    // balance sheet is calculated by the shared ERP module, not an API export.
    const fromDisk = new DatabaseSync(path.join(dir, "workspace.sqlite"), { readOnly: true });
    try {
      const saved = getFullWorkspaceBundle(fromDisk, DEFAULT_WORKSPACE_ID, true);
      assert.equal(computeBalanceSheet(saved.accounts, saved.ledger, saved.inventory, {
        currency: "ريال", cashboxes: saved.cashboxes, useUnifiedCash: true,
      }).currentPeriodProfit, 200);
    } finally {
      fromDisk.close();
    }

    const vatSar = computeVatSummary(bundle.accounts, bundle.ledger, 0.15, { currency: "ريال" });
    assert.equal(vatSar.taxableSales, 200);

    const cashSar = getCashboxesReport(db, DEFAULT_WORKSPACE_ID, { currency: "ريال" });
    assert.equal(cashSar.reconciliation.totalCashNet, 50);

    const invSar = getInventoryMovementsReport(db, DEFAULT_WORKSPACE_ID, { currency: "ريال" });
    // Line 101 is a recognized sale of two units at 100. Historical sales
    // and approval of current stock are separate (unified-sqlite.test.ts).
    assert.equal(invSar.totals.totalSales, 2 * 100);
    assert.equal(invSar.totals.totalPurchases, 0);
    assert.equal(invSar.itemRows.reduce((sum, row) => sum + row.sellQty, 0), 2);
    assert.equal(bundle.inventory[0].quantityUnverified, true);
    // Isolate 103/104/105. Neither the 900 sale nor any other unresolved
    // transaction may count, even though its original invoice line survives.
    const unresolved = getInventoryMovementsReport(db, DEFAULT_WORKSPACE_ID, {
      currency: "ريال", fromDate: "2026-12-03", toDate: "2026-12-05",
    });
    assert.equal(unresolved.totals.totalSales, 0);
    assert.equal(unresolved.totals.totalPurchases, 0);
    assert.equal(unresolved.itemRows.reduce((sum, row) => sum + row.sellQty, 0), 0);

    // Invoice lines for unknown currency remain preserved in detail query
    const detailCount = db.prepare("SELECT COUNT(*) AS n FROM invoice_lines WHERE entry_id = ?").get(byNum.get(103)!.id) as { n: number };
    assert.equal(detailCount.n, 1);
  }));

test("Web additive SQLite & SmartPro SQL imports preserve existing balances, avoid colliding legacy_id groups, and keep imported unknown currency unposted", () =>
  withTempWorkspace(({ dir, db }) => {
    ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);
    const wh = upsertWarehouseRow(db, DEFAULT_WORKSPACE_ID, { name: "مخزن حي", isDefault: true });
    db.prepare(
      `INSERT INTO account_groups (workspace_id, name, category, currency_code, has_bill, is_employee, sort_order, legacy_id)
       VALUES (?, 'عملاء حيون', 'clients', 'ريال', 1, 0, 1, 1)`,
    ).run(DEFAULT_WORKSPACE_ID);
    const liveAcc = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "عميل حي", category: "clients", currency: "ريال" });
    const liveOffset = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "مقابل حي", category: "shop", currency: "ريال" });
    insertLedgerEntryRow(db, DEFAULT_WORKSPACE_ID, {
      accountId: liveAcc.id,
      accountName: liveAcc.name,
      counterpartAccountId: liveOffset.id,
      counterpartAccountName: liveOffset.name,
      kind: "voucher",
      direction: "debit",
      payment: "balance",
      currency: "ريال",
      amount: 500,
      entryDate: "2026-12-01",
      warehouseId: wh.id,
    });

    const baselineReport = getTrialBalanceReport(db, DEFAULT_WORKSPACE_ID, { currency: "ريال" });
    assert.deepEqual([baselineReport.totalDebitTurnover, baselineReport.totalCreditTurnover], [500, 500]);

    // Additive SQLite archive whose boxes.id=1 collides with existing legacy_id=1 ('ريال'),
    // yet carries cur=99 ('عملة غير معرّفة (99)') plus a new known currency 'يورو'.
    const addPath = path.join(dir, "additive-legacy.back");
    const src = new DatabaseSync(":memory:");
    try {
      src.exec(`
        CREATE TABLE currencies (id INTEGER PRIMARY KEY, name TEXT);
        INSERT INTO currencies VALUES (1, 'ريال'), (3, 'يورو');
        CREATE TABLE boxes (id INTEGER PRIMARY KEY, name TEXT, cur INTEGER);
        INSERT INTO boxes VALUES (1, 'ذمم أرشيف 99', 99), (2, 'عملاء يورو', 3);
        CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, type INTEGER, box_id INTEGER);
        INSERT INTO customers VALUES (1, 'عميل مضاف 99', 1, 1), (2, 'عميل مضاف يورو', 1, 2);
        CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT);
        INSERT INTO stores VALUES (1, 'مخزن مضاف');
        CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, unit TEXT, cur INTEGER);
        INSERT INTO products VALUES (1, 'صنف مضاف', 'حبة', 3);
        CREATE TABLE input_move (id INTEGER PRIMARY KEY, per_id INTEGER, dain REAL, madin REAL, cur INTEGER, bill_type INTEGER, year INTEGER, month INTEGER, day INTEGER);
        INSERT INTO input_move VALUES
          (201, 1, 888, 0, 99, 2, 2026, 12, 10),
          (202, 2, 120, 0, 3, 2, 2026, 12, 11);
      `);
      src.prepare("VACUUM INTO ?").run(addPath);
    } finally {
      src.close();
    }
    const sqliteRes = importLegacySqliteIntoUnifiedDb(db, fs.readFileSync(addPath), {
      workspaceId: DEFAULT_WORKSPACE_ID,
      replaceExisting: false,
      fileName: "additive.back",
    });
    assert.deepEqual(sqliteRes.anomalies.missingCurrencyIds, { "99": 1 });

    // Also run additive SmartPro SQL import into the same occupied workspace
    const addSql = `
CREATE TABLE \`currencies\` (\`id\` int, \`name\` text);
INSERT INTO \`currencies\` VALUES (1,'ريال'),(4,'جنيه استرليني');
CREATE TABLE \`boxes\` (\`id\` int, \`name\` text, \`cur_id\` int);
INSERT INTO \`boxes\` VALUES (1,'عملاء SQL',1),(2,'عملاء SQL مجهول',77);
CREATE TABLE \`stores\` (\`id\` int, \`name\` text, \`details\` text);
INSERT INTO \`stores\` VALUES (1,'مخزن SQL','');
CREATE TABLE \`accounts\` (\`id\` int, \`name\` text, \`box_id\` int, \`lim\` text);
INSERT INTO \`accounts\` VALUES (1,'عميل SQL عادي',1,'0'),(2,'عميل SQL مجهول',2,'0');
CREATE TABLE \`products\` (\`id\` int, \`name\` text, \`unit\` text, \`cur\` int);
INSERT INTO \`products\` VALUES (1,'صنف SQL','حبة',1);
CREATE TABLE \`bounds\` (\`id\` int, \`acc_id\` int, \`cur_id\` int, \`dain\` real, \`madin\` real, \`doc_type\` int, \`date\` text, \`details\` text);
INSERT INTO \`bounds\` VALUES
  (301,1,1,600,0,2,'2026-12-12','فاتورة SQL مضافة'),
  (302,1,77,777,0,2,'2026-12-12','حركة SQL مجهولة العملة'),
  (303,2,1,50,0,1,'2026-12-12','حركة على حساب SQL ذي عملة مجهولة');
`;
    const sqlReport = importSmartProSqlDump(db, addSql, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      sourceName: "additive.sql",
      replaceExisting: false,
    });
    assert.equal(sqlReport.skippedDuplicate, false);
    assert.equal(sqlReport.imported.ledgerEntries, 3);
    assert.deepEqual(sqlReport.anomalies.missingCurrencyIds, { "77": 1 });

    const bundle = getFullWorkspaceBundle(db, DEFAULT_WORKSPACE_ID, true);
    assert.equal(bundle.workspace.companyName, "نسقو برو");
    assert.ok(bundle.currencies.filter((c) => c.name === "ريال").length === 1);
    assert.ok(bundle.currencies.some((c) => c.name === "يورو"));
    assert.ok(bundle.currencies.some((c) => c.name === "جنيه استرليني"));

    const imported99Acc = bundle.accounts.find((a) => a.name === "عميل مضاف 99")!;
    assert.equal(imported99Acc.currency, "عملة غير معرّفة (99)");
    const importedEuroAcc = bundle.accounts.find((a) => a.name === "عميل مضاف يورو")!;
    assert.equal(importedEuroAcc.currency, "يورو");
    const importedSql77Acc = bundle.accounts.find((a) => a.name === "عميل SQL مجهول")!;
    assert.equal(importedSql77Acc.currency, "عملة غير معرّفة (77)");

    const importedEntries = bundle.ledger.filter((e) => e.accountId !== liveAcc.id && e.accountId !== liveOffset.id);
    assert.equal(importedEntries.length, 5);
    assert.ok(importedEntries.every((e) => e.postingStatus === "historical_unposted"));
    assert.equal(importedEntries.find((e) => e.amount === 777)?.currency, "عملة غير معرّفة (77)");
    assert.equal(importedEntries.find((e) => e.amount === 888)?.currency, "عملة غير معرّفة (99)");

    // Live SAR balances & derived reports remain 100% unchanged after both additive imports
    const afterReport = getTrialBalanceReport(db, DEFAULT_WORKSPACE_ID, { currency: "ريال" });
    assert.deepEqual([afterReport.totalDebitTurnover, afterReport.totalCreditTurnover], [500, 500]);
    const income = computeIncomeStatement(bundle.accounts, bundle.ledger, { currency: "ريال" });
    assert.equal(income.salesRevenue, 0);
    const vat = computeVatSummary(bundle.accounts, bundle.ledger, 0.15, { currency: "ريال" });
    assert.equal(vat.taxableSales, 0);
  }));

test("Web HTTP /master /catalog /restore routes reject unknown currencies atomically and preserve unknown historical JSON restores", async () => {
  const { default: express } = await import("express");
  const { mountSqliteApi } = await import("../server/sqliteApi.ts");
  await withTempWorkspace(async ({ dir, db }) => {
    const prevPath = process.env.NASQO_SQLITE_PATH;
    process.env.NASQO_SQLITE_PATH = path.join(dir, "workspace.sqlite");
    const app = express();
    mountSqliteApi(app);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    try {
      const addr = server.address();
      assert(addr && typeof addr !== "string");
      const base = `http://127.0.0.1:${addr.port}/api/db/workspace/${DEFAULT_WORKSPACE_ID}`;

      ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);
      const wh = upsertWarehouseRow(db, DEFAULT_WORKSPACE_ID, { name: "Main", isDefault: true });
      const snapBefore = captureWorkspaceSnapshot(db, DEFAULT_WORKSPACE_ID);

      // 1. Mounted HTTP merge-master rejects unknown/blank currency without mutating DB
      for (const badCur of ["", "   ", "عملة غير معرّفة (9)", "GBP"]) {
        const resp = await fetch(`${base}/legacy/merge-master`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-nasqo-csrf": "1" },
          body: JSON.stringify({
            accounts: [{ id: "acc-ok", codeNumber: 1, name: "OK", category: "clients", currency: badCur }],
          }),
        });
        assert.equal(resp.status, 400);
        assert.deepEqual(captureWorkspaceSnapshot(db, DEFAULT_WORKSPACE_ID), snapBefore);
      }

      // Direct mergeLegacyMasterRows & importInventoryCatalogRows also reject unregistered currencies atomically
      assert.throws(
        () =>
          mergeLegacyMasterRows(db, DEFAULT_WORKSPACE_ID, {
            inventory: [{ id: "i1", warehouseId: wh.id, name: "Bad Item", currencyCode: "عملة غير معرّفة (9)" } as never],
          }),
        SqliteValidationError,
      );
      assert.throws(
        () =>
          importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, [
            { name: "Valid", warehouseId: wh.id, currencyCode: "ريال" },
            { name: "Invalid", warehouseId: wh.id, currencyCode: "عملة غير معرّفة (99)" },
          ]),
        SqliteValidationError,
      );
      assert.throws(
        () =>
          importAccountCardsRows(db, DEFAULT_WORKSPACE_ID, [
            { name: "Card", phone: "", category: "clients", currency: "عملة غير معرّفة (99)", openingBalance: 0, openingDirection: "debit" },
          ]),
        SqliteValidationError,
      );
      assert.deepEqual(captureWorkspaceSnapshot(db, DEFAULT_WORKSPACE_ID), snapBefore);

      // Post valid SAR entry + preserve unknown historical entry in collection-only JSON restore
      const acc = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "Live SAR", category: "clients", currency: "ريال" });
      const accOffset = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "Live Offset", category: "shop", currency: "ريال" });
      insertLedgerEntryRow(db, DEFAULT_WORKSPACE_ID, {
        accountId: acc.id,
        accountName: acc.name,
        counterpartAccountId: accOffset.id,
        counterpartAccountName: accOffset.name,
        kind: "voucher",
        direction: "debit",
        payment: "balance",
        currency: "ريال",
        amount: 75,
        entryDate: "2026-12-01",
      });
      const jsonBackup = exportWorkspaceJsonBackup(db, DEFAULT_WORKSPACE_ID);
      const collectionOnly = {
        ...jsonBackup,
        accounts: [
          ...jsonBackup.accounts,
          { ...acc, id: "hist-unknown-acc", name: "Unknown Acc", currency: "عملة غير معرّفة (9007199254740991)" },
        ],
        ledger: [
          ...jsonBackup.ledger,
          {
            ...jsonBackup.ledger[0],
            id: "hist-null-cur",
            accountId: acc.id,
            currency: "عملة غير معرّفة",
            postingStatus: "posted", // even if caller claimed posted, restore must keep it historical_unposted!
            amount: 555,
            rawDain: 555,
            rawMadin: 0,
            entryNumber: 9,
          },
        ],
      };
      delete (collectionOnly as Record<string, unknown>).sqliteSnapshot;
      restoreUnifiedJsonBundle(db, DEFAULT_WORKSPACE_ID, collectionOnly);

      const restoredBundle = getFullWorkspaceBundle(db, DEFAULT_WORKSPACE_ID, true);
      const nullCur = restoredBundle.ledger.find((e) => e.id === "hist-null-cur")!;
      assert.equal(nullCur.currency, "عملة غير معرّفة");
      assert.equal(nullCur.postingStatus, "historical_unposted");
      assert.equal(restoredBundle.accounts.find((a) => a.id === "hist-unknown-acc")?.currency, "عملة غير معرّفة (9007199254740991)");
      assert.equal(computeAccountSummary(acc, restoredBundle.ledger, "ريال").debitTotal, 75);
      const beforeEmpty = captureWorkspaceSnapshot(db, DEFAULT_WORKSPACE_ID);
      assert.deepEqual(postLegacyEntryRows(db, DEFAULT_WORKSPACE_ID, { entries: [] }),
        { added: 0, skippedDuplicates: 0 });
      // A successful empty batch is audited. Require exactly the receipt and
      // no other row, number reservation or balance to change.
      const afterEmpty = captureWorkspaceSnapshot(db, DEFAULT_WORKSPACE_ID);
      const receipt = afterEmpty.tables.audit_log.at(-1)!;
      assert.equal(receipt.workspace_id, DEFAULT_WORKSPACE_ID);
      assert.equal(receipt.table_name, "legacy_post_entries");
      assert.equal(receipt.action, "post");
      assert.equal(receipt.row_id, "batch");
      assert.deepEqual(JSON.parse(String(receipt.summary_json)), { added: 0, skippedDuplicates: 0 });
      assert.deepEqual(afterEmpty, snapshotFromTables({
        ...beforeEmpty.tables, audit_log: [...beforeEmpty.tables.audit_log, receipt],
      }, beforeEmpty.issuedNumbers));
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      if (prevPath === undefined) delete process.env.NASQO_SQLITE_PATH;
      else process.env.NASQO_SQLITE_PATH = prevPath;
    }
  });
});
