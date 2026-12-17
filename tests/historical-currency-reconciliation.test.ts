import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import * as XLSX from "xlsx";
import {
  collectUnresolvedCurrencyTotals,
  computeAccountSummary,
  computeAccountSummaryByCurrency,
  computeCategoryTotals,
  computeCategoryTotalsByCurrency,
  computeDashboardSummary,
  computeStatementRows,
  computeTrialBalanceByCurrency,
  computeTrialBalanceReport,
} from "../src/accounting.ts";
import { buildHomeSnapshot, resolveHomeScope } from "../src/dashboard/model.ts";
import { buildStatementReport, reportXlsxBytes } from "../src/utils/reportDocument.ts";
import {
  DEFAULT_WORKSPACE_ID,
  closeSqliteDb,
  ensureEmptyWorkspace,
  exportWorkspaceJsonBackup,
  getCashboxesReport,
  getFullWorkspaceBundle,
  getSqliteDb,
  restoreUnifiedJsonBundle,
} from "../server/sqliteDb.ts";
import { importLegacySqliteIntoUnifiedDb } from "../server/legacySqliteImporter.ts";

function build9723LegacySqliteBytes(): Uint8Array {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-legacy-9723-"));
  const srcPath = path.join(dir, "legacy-9723.sqlite");
  try {
    const db = new DatabaseSync(srcPath);
    db.exec(`
      CREATE TABLE currencies (id INTEGER PRIMARY KEY, name TEXT, sympol TEXT, amount REAL, amount2 REAL, name2 TEXT);
      CREATE TABLE boxes (id INTEGER PRIMARY KEY, name TEXT, cur INTEGER);
      CREATE TABLE customers (
        id INTEGER PRIMARY KEY, name TEXT, details TEXT, type INTEGER, phone TEXT,
        lim REAL, phon TEXT, msg INTEGER, msgway INTEGER, cur INTEGER
      );
      CREATE TABLE stores (id INTEGER PRIMARY KEY, name TEXT, details TEXT, state INTEGER);
      CREATE TABLE cboxes (id INTEGER PRIMARY KEY, name TEXT, details TEXT, cur INTEGER, state INTEGER);
      CREATE TABLE products (
        id INTEGER PRIMARY KEY, name TEXT, unit TEXT, cost REAL, price REAL, price2 REAL,
        barcode TEXT, bstate INTEGER, cur_id INTEGER, defunit INTEGER
      );
      CREATE TABLE input_move (
        id INTEGER PRIMARY KEY, per_id INTEGER, bill_type INTEGER, dain REAL, madin REAL,
        cur INTEGER, curprice REAL, details TEXT, bill TEXT, date TEXT, cboxid INTEGER,
        bstate INTEGER, sender TEXT, recever TEXT, comp TEXT, discount REAL, bonus REAL
      );
      CREATE TABLE bill_details (
        id INTEGER PRIMARY KEY, bill_id INTEGER, prod_id INTEGER, store_id INTEGER,
        amount REAL, price REAL, total REAL, unit TEXT, unitnum INTEGER, bstate INTEGER
      );
      CREATE TABLE users (id INTEGER PRIMARY KEY, uname TEXT, pass TEXT);
    `);

    // Registered currencies: 1=YER (local), 4=SAR (140), 5=USD (530), 6=AED (unverified rate=1)
    // Undefined currency IDs 2 and 3 are intentionally missing from `currencies`.
    const insCur = db.prepare("INSERT INTO currencies VALUES (?, ?, ?, ?, ?, ?)");
    insCur.run(1, "ريال", "YER", 1, 1, "YER");
    insCur.run(4, "سعودي", "SAR", 140, 140, "SAR");
    insCur.run(5, "دولار", "USD", 530, 530, "USD");
    insCur.run(6, "درهم", "AED", 1, 1, "AED");

    db.prepare("INSERT INTO boxes VALUES (1, 'المبيعات', 1)").run();
    db.prepare("INSERT INTO boxes VALUES (2, 'الموردون', 1)").run();
    db.prepare("INSERT INTO boxes VALUES (3, 'العملاء', 1)").run();

    const insPerson = db.prepare("INSERT INTO customers VALUES (?, ?, '', ?, ?, 0, ?, 0, 0, ?)");
    insPerson.run(101, "مورد تاريخي متعدد العملات", 2, "777000101", "777000101", 1);
    insPerson.run(102, "مشتريات نقدية تاريخية", 2, "777000102", "777000102", 1);
    insPerson.run(103, "مبيعات الصالة الرئيسية", 1, "777000103", "777000103", 1);
    insPerson.run(104, "عميل دولي", 3, "777000104", "777000104", 4);

    db.prepare("INSERT INTO stores VALUES (1, 'المخزن الرئيسي', '', 1)").run();
    db.prepare("INSERT INTO cboxes VALUES (1, 'الصندوق الرئيسي', '', 1, 1)").run();
    db.prepare("INSERT INTO cboxes VALUES (2, 'صندوق الدولار', '', 5, 1)").run();
    db.prepare("INSERT INTO users VALUES (1, 'admin', '1')").run();

    const insMove = db.prepare(
      "INSERT INTO input_move VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '', '', '', 0, 0)",
    );
    db.exec("BEGIN");
    let moveId = 1;
    const addMoves = (
      count: number,
      perId: number,
      billType: number,
      dain: number,
      madin: number,
      curId: number,
      curprice: number,
      cboxId: number,
      prefix: string,
    ) => {
      for (let i = 0; i < count; i += 1) {
        const day = String((moveId % 28) + 1).padStart(2, "0");
        insMove.run(
          moveId,
          perId,
          billType,
          dain,
          madin,
          curId,
          curprice,
          `${prefix} #${moveId}`,
          `DOC-${moveId}`,
          `2026-10-${day}`,
          cboxId,
        );
        moveId += 1;
      }
    };

    // Breakdown summing to EXACTLY 9,723 movements:
    // - 9,000 YER (cur=1): 4,500 sales invoices (103, madin=0, dain=100) + 4,500 purchase invoices (101, dain=0, madin=50)
    addMoves(4500, 103, 2, 100, 0, 1, 1, 0, "مبيعات ريال");
    addMoves(4500, 101, 3, 0, 50, 1, 1, 0, "مشتريات ريال");

    // - 500 SAR (cur=4): 250 with explicit curprice=142 + 250 with curprice=0 (catalog 140) on supplier 101
    addMoves(250, 101, 3, 0, 10, 4, 142, 0, "مشتريات سعودي بسعر مستند");
    addMoves(250, 101, 3, 0, 10, 4, 0, 0, "مشتريات سعودي بسعر الدليل");

    // - 200 USD (cur=5): 100 sales (104, dain=5) + 100 cash purchases (102, dain=2, madin=2)
    addMoves(100, 104, 2, 5, 0, 5, 535, 0, "مبيعات دولار");
    addMoves(100, 102, 3, 2, 2, 5, 535, 1, "مشتريات نقدية دولار");

    // - 16 AED (cur=6): unverified rate (curprice=0, catalog ratePrimary=1) on supplier 101
    addMoves(16, 101, 3, 0, 20, 6, 0, 0, "مشتريات درهم دون سعر صرف");

    // - 7 UNDEFINED CURRENCIES (missing from curs): 4 with ID=2 + 3 with ID=3
    addMoves(4, 101, 3, 0, 250, 2, 0, 0, "حركة تاريخية عملة غير معرفة 2");
    addMoves(3, 102, 3, 100, 0, 3, 0, 0, "حركة نقدية عملة غير معرفة 3");

    assert.equal(moveId - 1, 9723, "Test fixture must contain exactly 9,723 historical movements");
    db.exec("COMMIT");
    db.close();
    return new Uint8Array(fs.readFileSync(srcPath));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("9,723 historical movements with 7 undefined currency IDs (2 & 3) across all 3 modes and exports", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-reconcile-9723-"));
  const dbPath = path.join(dir, "workspace.sqlite");
  const legacyBytes = build9723LegacySqliteBytes();

  try {
    const db = getSqliteDb(dbPath);
    ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);

    const imported = await importLegacySqliteIntoUnifiedDb(db, legacyBytes, {
      workspaceId: DEFAULT_WORKSPACE_ID,
      replaceExisting: true,
      groupCategories: { "1": "sales", "2": "purchases", "3": "clients" },
    });
    assert.equal(imported.added.ledger, 9723);
    assert.deepEqual(imported.anomalies.missingCurrencyIds, { "2": 4, "3": 3 });

    const bundle = getFullWorkspaceBundle(db, DEFAULT_WORKSPACE_ID, true);
    assert.equal(bundle.ledger.length, 9723);

    // Verify undefined IDs 2 and 3 are preserved verbatim and NEVER classified as YER ("ريال")
    const id2Rows = bundle.ledger.filter((e) => e.legacyCurrencyId === 2);
    const id3Rows = bundle.ledger.filter((e) => e.legacyCurrencyId === 3);
    assert.equal(id2Rows.length, 4);
    assert.equal(id3Rows.length, 3);
    assert.ok(id2Rows.every((e) => e.currency === "عملة غير معرّفة (2)" && e.currency !== "ريال"));
    assert.ok(id3Rows.every((e) => e.currency === "عملة غير معرّفة (3)" && e.currency !== "ريال"));

    // Verify JSON backup snapshot preserves all 9,723 rows including undefined IDs 2 & 3 and raw sourceExchangeRate
    const backup = exportWorkspaceJsonBackup(db, DEFAULT_WORKSPACE_ID);
    assert.equal(backup.sqliteSnapshot?.tables.ledger_entries.length, 9723);
    closeSqliteDb();
    const db2Path = path.join(dir, "restored.sqlite");
    const db2 = getSqliteDb(db2Path);
    ensureEmptyWorkspace(db2, DEFAULT_WORKSPACE_ID);
    restoreUnifiedJsonBundle(db2, DEFAULT_WORKSPACE_ID, backup);
    const restoredBundle = getFullWorkspaceBundle(db2, DEFAULT_WORKSPACE_ID, true);
    assert.equal(restoredBundle.ledger.length, 9723);
    assert.equal(restoredBundle.ledger.filter((e) => e.legacyCurrencyId === 2).length, 4);
    assert.equal(restoredBundle.ledger.filter((e) => e.legacyCurrencyId === 3).length, 3);

    const unresolvedTotals = collectUnresolvedCurrencyTotals(restoredBundle.ledger);
    assert.equal(unresolvedTotals.length, 2);
    assert.deepEqual(
      unresolvedTotals.map((u) => ({ id: u.legacyCurrencyId, count: u.count, d: u.rawDebit, c: u.rawCredit })),
      [
        { id: 2, count: 4, d: 0, c: 1000 },
        { id: 3, count: 3, d: 300, c: 0 },
      ],
    );

    const supplier = restoredBundle.accounts.find((a) => a.name.includes("متعدد العملات"))!;
    const cashSupplier = restoredBundle.accounts.find((a) => a.name.includes("مشتريات نقدية"))!;
    assert.ok(supplier && cashSupplier);

    // 1) Statement Mode: Specific Currency
    const stmtYer = computeStatementRows(supplier, restoredBundle.ledger, {
      currency: "ريال",
      currencies: restoredBundle.currencies,
    });
    assert.equal(stmtYer.rows.length, 4500);
    assert.equal(stmtYer.creditTotal, 225000); // 4500 * 50

    const stmtId2 = computeStatementRows(supplier, restoredBundle.ledger, {
      currency: "عملة غير معرّفة (2)",
      currencies: restoredBundle.currencies,
    });
    assert.equal(stmtId2.rows.length, 4);
    assert.equal(stmtId2.creditTotal, 0); // never mixed into posted totals
    assert.equal(stmtId2.unresolvedCurrencyTotals?.[0]?.rawCredit, 1000);

    // 2) Statement Mode: All Currencies (grouped separately without cross-currency summing)
    const stmtAll = computeStatementRows(supplier, restoredBundle.ledger, {
      currency: "جميع العملات بدون مصارفة",
      currencies: restoredBundle.currencies,
    });
    assert.equal(stmtAll.rows.length, 4500 + 500 + 16 + 4);
    assert.equal(stmtAll.debitTotal, 0);
    assert.equal(stmtAll.creditTotal, 0);
    assert.equal(stmtAll.currencyTotals?.find((t) => t.currency === "ريال")?.credit, 225000);
    assert.equal(stmtAll.currencyTotals?.find((t) => t.currency === "سعودي")?.credit, 5000);
    assert.equal(stmtAll.currencyTotals?.find((t) => t.currency === "درهم")?.credit, 320);
    assert.equal(stmtAll.currencyTotals?.find((t) => t.currency === "عملة غير معرّفة (2)")?.isUnresolved, true);
    assert.equal(stmtAll.unresolvedCurrencyTotals?.[0]?.count, 4);

    // Check Account Summary by Currency grouping
    const accGrouped = computeAccountSummaryByCurrency(supplier, restoredBundle.ledger);
    assert.equal(accGrouped.find((g) => g.currency === "سعودي")?.summary.creditTotal, 5000);
    assert.equal(accGrouped.find((g) => g.currency === "عملة غير معرّفة (2)")?.isUnresolvedCurrency, true);

    // 3) Statement Mode: Local-Currency Reconciliation (verified rates only!)
    const stmtReconciled = computeStatementRows(supplier, restoredBundle.ledger, {
      currency: "مصارفة الكل بعملة ريال",
      currencies: restoredBundle.currencies,
      localCurrency: "ريال",
    });
    // Expected YER reconciled credit:
    // YER: 4500 * 50 = 225,000
    // SAR doc rate (250 * 10 * 142) = 355,000 + SAR catalog rate (250 * 10 * 140) = 350,000
    // Total = 930,000 YER!
    // AED (16 * 20 = 320) MUST NOT guess 1:1 -> isolated into unconvertedTotals!
    // ID=2 (4 rows = 1000) MUST NOT become YER -> isolated into unresolvedCurrencyTotals!
    assert.equal(stmtReconciled.creditTotal, 930000);
    assert.equal(stmtReconciled.unconvertedTotals?.find((u) => u.currency === "درهم")?.credit, 320);
    assert.equal(stmtReconciled.unresolvedCurrencyTotals?.[0]?.count, 4);

    // Verify Cash statement also activates reconciliation + exposes ID=3 without coercing to YER
    const cashReconciled = computeStatementRows(cashSupplier, restoredBundle.ledger, {
      currency: "مصارفة الكل بعملة ريال",
      currencies: restoredBundle.currencies,
      localCurrency: "ريال",
    });
    // USD 100 cash rows * 2 * 535 = 107,000 YER washed, plus 3 ID=3 unresolved rows
    assert.equal(cashReconciled.debitTotal, 107000);
    assert.equal(cashReconciled.creditTotal, 107000);
    assert.equal(cashReconciled.unresolvedCurrencyTotals?.[0]?.legacyCurrencyId, 3);
    assert.equal(cashReconciled.unresolvedCurrencyTotals?.[0]?.count, 3);

    // Purchases & Sales category totals across all 3 modes
    const catByCurr = computeCategoryTotalsByCurrency(restoredBundle.accounts, restoredBundle.ledger, ["ريال", "سعودي", "دولار", "درهم"]);
    assert.equal(catByCurr.find((c) => c.currency === "سعودي")?.totals.purchases.creditTotal, 5000);
    const catReconciled = computeCategoryTotals(restoredBundle.accounts, restoredBundle.ledger, "مصارفة الكل بعملة ريال", undefined, {
      currencies: restoredBundle.currencies,
      localCurrency: "ريال",
    });
    // Purchases credit = 930,000 (supplier) + 107,000 (cashSupplier washed) = 1,037,000
    assert.equal(catReconciled.purchases.creditTotal, 1037000);
    // Sales category account (103): 4500 * 100 = 450,000 YER; Client USD account (104): 100 * 5 * 535 = 267,500 YER
    assert.equal(catReconciled.sales.debitTotal, 450000);
    assert.equal(catReconciled.clients.debitTotal, 267500);

    // Dashboard & Home Snapshot across all 3 modes
    const dashAll = computeDashboardSummary(restoredBundle.accounts, restoredBundle.ledger, restoredBundle.warehouses, restoredBundle.inventory, {
      currencyFilter: "جميع العملات بدون مصارفة",
      currencies: restoredBundle.currencies,
    });
    assert.equal(dashAll.totalSales, 0); // NEVER sums incompatible currencies!
    assert.equal(dashAll.unresolvedCurrencyTotals?.length, 2);

    const dashReconcile = computeDashboardSummary(restoredBundle.accounts, restoredBundle.ledger, restoredBundle.warehouses, restoredBundle.inventory, {
      currencyFilter: "مصارفة الكل بعملة ريال",
      currencies: restoredBundle.currencies,
      localCurrency: "ريال",
    });
    assert.equal(dashReconcile.totalSales, 717500);

    const homeInput = {
      workspace: restoredBundle.workspace,
      accounts: restoredBundle.accounts,
      ledger: restoredBundle.ledger,
      inventory: restoredBundle.inventory,
      warehouses: restoredBundle.warehouses,
      currencies: restoredBundle.currencies,
      cashboxes: restoredBundle.cashboxes,
    };
    const cashReport = getCashboxesReport(db2, DEFAULT_WORKSPACE_ID, { toDate: "2026-11-30" });
    const homeReconcileScope = resolveHomeScope(homeInput, {
      currency: "مصارفة الكل بعملة ريال",
      fromDate: "2026-01-01",
      toDate: "2026-10-28",
    }, new Date("2026-10-28T12:00:00Z"));
    const homeSnap = await buildHomeSnapshot(homeInput, homeReconcileScope, cashReport, {
      id: `${DEFAULT_WORKSPACE_ID}:owner`,
      workspaceId: DEFAULT_WORKSPACE_ID,
      role: "manager",
    }, new Date("2026-10-28T12:00:00Z"));
    assert.equal(homeSnap.unresolvedCurrencies?.length, 2);
    assert.ok(homeSnap.alerts.some((a) => a.id === "unresolved-currencies"));

    // Trial Balance across modes
    const tbByCurr = computeTrialBalanceByCurrency(restoredBundle.accounts, restoredBundle.ledger, restoredBundle.inventory, restoredBundle.cashboxes);
    assert.equal(tbByCurr.find((t) => t.currency === "سعودي")?.purchasesTotal, 5000);
    const tbReconciled = computeTrialBalanceReport(restoredBundle.accounts, restoredBundle.ledger, restoredBundle.inventory, restoredBundle.cashboxes, {
      currency: "مصارفة الكل بعملة ريال",
      currencies: restoredBundle.currencies,
      localCurrency: "ريال",
    });
    assert.equal(tbReconciled.purchasesTotal, 1037000);
    assert.equal(tbReconciled.unresolvedCurrencyTotals?.length, 2);

    // Excel export (`reportXlsxBytes`) in All + Reconciled modes
    const xlsxDoc = buildStatementReport(supplier, restoredBundle.ledger, {
      currency: "مصارفة الكل بعملة ريال",
      currencies: restoredBundle.currencies,
      localCurrency: "ريال",
      allowReconciliation: true,
    });
    const xlsxBytes = await reportXlsxBytes(xlsxDoc);
    const book = XLSX.read(xlsxBytes, { type: "array" });
    const balSheetRows = XLSX.utils.sheet_to_json(book.Sheets["الأرصدة"], { header: 1 }) as unknown[][];
    const flatText = balSheetRows.flat().map(String).join(" | ");
    assert.match(flatText, /930000/);
    assert.match(flatText, /درهم/);
    assert.match(flatText, /عملة غير معرّفة \(2\)/);
  } finally {
    closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
