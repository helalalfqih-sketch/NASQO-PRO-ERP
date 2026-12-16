import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  computeAccountSummary,
  computeExpenseTrendsByCategory,
  computeSupplierPerformance,
  computeWorkspaceNotifications,
} from "../src/accounting.ts";
import {
  computeBalanceSheet,
  computeCashReconciliation,
  computeCostCenterMetrics,
  computeIncomeStatement,
  computeTrialBalance,
  computeVatSummary,
} from "../src/erp.ts";
import { getTrialBalanceReport, readJournalProjections } from "../server/financialReports.ts";
import {
  DEFAULT_WORKSPACE_ID,
  closeSqliteDb,
  ensureEmptyWorkspace,
  exportWorkspaceJsonBackup,
  getCashboxesReport,
  getFullWorkspaceBundle,
  getInventoryMovementsReport,
  getProductPriceStats,
  getSqliteDb,
  insertInventoryItemRow,
  insertJournalEntryRow,
  insertLedgerEntryRow,
  restoreUnifiedJsonBundle,
  reverseJournalEntryRow,
  upsertAccountRow,
  upsertCurrencyRow,
  upsertWarehouseRow,
} from "../server/sqliteDb.ts";

function withTempWorkspace(run: (ctx: { dir: string; filePath: string; db: DatabaseSync }) => Promise<void> | void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-v143-"));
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

test("historical_unposted (25 SAR), draft, reversed, deleted, unknown-currency, and legitimate second-currency isolation across Web and SQLite readers", () =>
  withTempWorkspace(({ db }) => {
    ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);
    const wh = upsertWarehouseRow(db, DEFAULT_WORKSPACE_ID, { name: "المخزن الرئيسي", isDefault: true });
    upsertCurrencyRow(db, DEFAULT_WORKSPACE_ID, {
      name: "عملة 2",
      symbol: "ع2",
      ratePrimary: 2.5,
      rateSecondary: 2.5,
    });
    upsertCurrencyRow(db, DEFAULT_WORKSPACE_ID, {
      name: "دولار",
      symbol: "$",
      ratePrimary: 3.75,
      rateSecondary: 3.75,
    });

    const cashboxSarId = Number(
      db
        .prepare("INSERT INTO cashboxes (workspace_id, name, currency_code, state, sort_order) VALUES (?, 'صندوق الريال', 'ريال', 1, 1)")
        .run(DEFAULT_WORKSPACE_ID).lastInsertRowid,
    );
    const cashboxC2Id = Number(
      db
        .prepare("INSERT INTO cashboxes (workspace_id, name, currency_code, state, sort_order) VALUES (?, 'صندوق عملة 2', 'عملة 2', 1, 2)")
        .run(DEFAULT_WORKSPACE_ID).lastInsertRowid,
    );

    const salesSar = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "مبيعات ريال", category: "sales", currency: "ريال" });
    const clientSar = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "عميل ريال", category: "clients", currency: "ريال" });
    const supplierSar = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "مورد ريال", category: "purchases", currency: "ريال" });
    const expenseSar = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "مصروفات ريال", category: "shop", currency: "ريال" });
    const cashSar = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "صندوق نقد ريال", category: "transfers", currency: "ريال", isCashAccount: true });

    const clientC2 = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "عميل عملة 2", category: "clients", currency: "عملة 2" });
    const salesC2 = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "مبيعات عملة 2", category: "sales", currency: "عملة 2" });
    const cashC2 = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "نقد عملة 2", category: "transfers", currency: "عملة 2", isCashAccount: true });

    const clientUsd = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "عميل دولار", category: "clients", currency: "دولار" });
    const salesUsd = upsertAccountRow(db, DEFAULT_WORKSPACE_ID, { name: "مبيعات دولار", category: "sales", currency: "دولار" });

    const item = insertInventoryItemRow(db, DEFAULT_WORKSPACE_ID, {
      name: "صنف اختبار العزل",
      unit: "حبة",
      quantity: 10,
      avgCost: 40,
      warehouseId: wh.id,
      currencyCode: "ريال",
    });

    // 1. Seed known-currency SAR historical_unposted transactions (25 SAR) + Unknown-currency historical (700)
    //    via collection-only JSON restore FIRST (since live posting rightly rejects historical_unposted/unknown currencies),
    //    preserving SQLite history cleanly before posting live operational entries.
    const histUnpostedSar = {
      id: "v143-hist-unposted-25",
      accountId: supplierSar.id,
      accountName: supplierSar.name,
      counterpartAccountId: clientSar.id,
      counterpartAccountName: clientSar.name,
      kind: "invoice" as const,
      typeLabel: "فاتورة شراء تاريخية",
      direction: "credit" as const,
      payment: "credit" as const,
      cashboxId: cashboxSarId,
      currency: "ريال",
      exchangeRate: 1,
      amount: 25,
      entryNumber: 901,
      entryDate: "2026-01-01",
      dueDate: "2026-01-10",
      expenseCategory: "مشتريات بضائع",
      details: "فاتورة تاريخية غير مرحلة 25 ريال",
      postingStatus: "historical_unposted" as const,
      invoiceContent: "items" as const,
      deleted: false,
      lines: [
        {
          lineKind: "item" as const,
          inventoryItemId: item.id,
          warehouseId: wh.id,
          itemName: item.name,
          quantity: 1,
          price: 25,
          total: 25,
          unit: "حبة",
          unitNum: 1,
        },
      ],
    };
    const histExpense25 = {
      id: "v143-hist-unposted-client-25",
      accountId: clientSar.id,
      accountName: clientSar.name,
      counterpartAccountId: expenseSar.id,
      counterpartAccountName: expenseSar.name,
      kind: "voucher" as const,
      typeLabel: "سند مصروف تاريخي",
      direction: "debit" as const,
      payment: "cash" as const,
      settledOnReceipt: true,
      cashboxId: cashboxSarId,
      currency: "ريال",
      exchangeRate: 1,
      amount: 25,
      entryNumber: 902,
      entryDate: "2026-12-09",
      expenseCategory: "مصروفات تشغيلية",
      details: "مصروف تاريخي غير مرحل 25 ريال",
      postingStatus: "historical_unposted" as const,
      invoiceContent: "none" as const,
      deleted: false,
    };
    const histUnknownCur = {
      id: "v143-hist-unknown-cur",
      accountId: clientSar.id,
      accountName: clientSar.name,
      kind: "invoice" as const,
      typeLabel: "فاتورة عملة مجهولة",
      direction: "debit" as const,
      payment: "credit" as const,
      currency: "عملة غير معرّفة (9)",
      exchangeRate: 1,
      amount: 700,
      entryNumber: 903,
      entryDate: "2026-12-08",
      postingStatus: "historical_unposted" as const,
      invoiceContent: "none" as const,
      deleted: false,
    };

    const deletedSar = {
      id: "v143-deleted-30",
      accountId: clientSar.id,
      accountName: clientSar.name,
      counterpartAccountId: expenseSar.id,
      counterpartAccountName: expenseSar.name,
      kind: "voucher" as const,
      typeLabel: "سند مصروف محذوف",
      direction: "debit" as const,
      payment: "balance" as const,
      currency: "ريال",
      exchangeRate: 1,
      amount: 30,
      entryNumber: 904,
      entryDate: "2026-12-10",
      postingStatus: "posted" as const,
      invoiceContent: "none" as const,
      deleted: true,
    };

    const seedBackup = exportWorkspaceJsonBackup(db, DEFAULT_WORKSPACE_ID);
    const collectionOnlySeed: any = {
      ...seedBackup,
      ledger: [histUnpostedSar, histExpense25, histUnknownCur, deletedSar],
    };
    delete collectionOnlySeed.sqliteSnapshot;
    restoreUnifiedJsonBundle(db, DEFAULT_WORKSPACE_ID, collectionOnlySeed);
    const activeCashboxSarId =
      (
        db
          .prepare("SELECT id FROM cashboxes WHERE workspace_id = ? AND currency_code = 'ريال' LIMIT 1")
          .get(DEFAULT_WORKSPACE_ID) as { id: number } | undefined
      )?.id ?? cashboxSarId;
    const activeCashboxC2Id =
      (
        db
          .prepare("SELECT id FROM cashboxes WHERE workspace_id = ? AND currency_code = 'عملة 2' LIMIT 1")
          .get(DEFAULT_WORKSPACE_ID) as { id: number } | undefined
      )?.id ?? cashboxC2Id;

    // 2. Valid posted SAR transaction: 100 SAR
    const postedSar = insertLedgerEntryRow(db, DEFAULT_WORKSPACE_ID, {
      id: "v143-posted-100",
      accountId: clientSar.id,
      accountName: clientSar.name,
      counterpartAccountId: salesSar.id,
      counterpartAccountName: salesSar.name,
      kind: "invoice",
      direction: "debit",
      payment: "cash",
      settledOnReceipt: true,
      cashboxId: activeCashboxSarId,
      currency: "ريال",
      exchangeRate: 1,
      amount: 100,
      entryDate: "2026-12-10",
      dueDate: "2026-12-10",
      postingStatus: "posted",
      invoiceContent: "items",
      lines: [
        {
          lineKind: "item",
          inventoryItemId: item.id,
          warehouseId: wh.id,
          itemName: item.name,
          quantity: 1,
          price: 100,
          total: 100,
          unit: "حبة",
          unitNum: 1,
        },
      ],
    });
    assert.equal(postedSar.amount, 100);

    // 4. Draft entries (deleted entry already seeded in collectionOnlySeed above; must not enter totals or price stats)
    insertLedgerEntryRow(db, DEFAULT_WORKSPACE_ID, {
      id: "v143-draft-50",
      accountId: clientSar.id,
      accountName: clientSar.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      exchangeRate: 1,
      amount: 50,
      entryDate: "2026-12-10",
      dueDate: "2026-01-01",
      postingStatus: "draft",
      invoiceContent: "items",
      lines: [
        {
          lineKind: "item",
          inventoryItemId: item.id,
          warehouseId: wh.id,
          itemName: item.name,
          quantity: 1,
          price: 50,
          total: 50,
          unit: "حبة",
          unitNum: 1,
        },
      ],
    });
    // 5. Reversed journal entry (must net cleanly to 0 closing balance)
    const revJournal = insertJournalEntryRow(db, DEFAULT_WORKSPACE_ID, {
      entryDate: "2026-12-10",
      currency: "ريال",
      description: "قيد عكسي اختباري",
      lines: [
        { accountId: expenseSar.id, debit: 15 },
        { accountId: cashSar.id, credit: 15 },
      ],
    });
    reverseJournalEntryRow(db, DEFAULT_WORKSPACE_ID, revJournal.id, { reversalDate: "2026-12-10" });

    // 6. Draft journal entry & journal linked to historical_unposted (must be excluded from readJournalProjections)
    insertJournalEntryRow(db, DEFAULT_WORKSPACE_ID, {
      entryDate: "2026-12-10",
      currency: "ريال",
      description: "قيد مسودة",
      postingStatus: "draft",
      lines: [
        { accountId: expenseSar.id, debit: 90 },
        { accountId: cashSar.id, credit: 90 },
      ],
    });

    // 7. Legitimate second-currency entries ('عملة 2' & 'دولار' with explicit exchange rates)
    insertLedgerEntryRow(db, DEFAULT_WORKSPACE_ID, {
      id: "v143-currency2-posted",
      accountId: clientC2.id,
      accountName: clientC2.name,
      counterpartAccountId: salesC2.id,
      counterpartAccountName: salesC2.name,
      kind: "invoice",
      direction: "debit",
      payment: "cash",
      settledOnReceipt: true,
      cashboxId: activeCashboxC2Id,
      currency: "عملة 2",
      exchangeRate: 2.5,
      amount: 40,
      entryDate: "2026-12-10",
      postingStatus: "posted",
    });
    insertLedgerEntryRow(db, DEFAULT_WORKSPACE_ID, {
      id: "v143-usd-posted",
      accountId: clientUsd.id,
      accountName: clientUsd.name,
      counterpartAccountId: salesUsd.id,
      counterpartAccountName: salesUsd.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "دولار",
      exchangeRate: 3.75,
      amount: 20,
      entryDate: "2026-12-10",
      postingStatus: "posted",
    });

    const verifyBundle = () => {
      const bundle = getFullWorkspaceBundle(db, DEFAULT_WORKSPACE_ID, true);

      // Historical 25 SAR entry MUST remain stored verbatim in SQLite/bundle
      const stored25 = bundle.ledger.find((e) => e.id === histUnpostedSar.id);
      if (!stored25) throw new Error("historical_unposted 25 SAR entry must remain stored");
      assert.equal(stored25.amount, 25);
      assert.equal(stored25.currency, "ريال");
      assert.equal(stored25.postingStatus, "historical_unposted");

      // Operational account summary for clientSar stays 100 SAR (not 125 SAR!);
      // because v143-posted-100 is settled in cash, both debit and immediate cash settlement credit equal 100.
      const clientSarSummary = computeAccountSummary(clientSar, bundle.ledger);
      assert.equal(clientSarSummary.debitTotal, 100);
      assert.equal(clientSarSummary.creditTotal, 100);
      assert.equal(clientSarSummary.netBalance, 0);

      // Supplier summary in SAR stays 0 (only 25 SAR historical_unposted exists)
      const supplierSarSummary = computeAccountSummary(supplierSar, bundle.ledger);
      assert.equal(supplierSarSummary.creditTotal, 0);

      // Legitimate second-currency 'عملة 2' & 'دولار' accounts keep independent totals (do not disappear!)
      assert.equal(computeAccountSummary(clientC2, bundle.ledger).debitTotal, 40);
      assert.equal(computeAccountSummary(clientUsd, bundle.ledger).debitTotal, 20);

      // Trial Balance per currency & server report
      const tbSar = computeTrialBalance(bundle.accounts, bundle.ledger, { currency: "ريال" });
      assert.equal(tbSar.rows.find((r) => r.accountId === clientSar.id)?.debitTurnover, 100);
      assert.equal(tbSar.rows.find((r) => r.accountId === supplierSar.id)?.creditTurnover ?? 0, 0);

      const serverTbSar = getTrialBalanceReport(db, DEFAULT_WORKSPACE_ID, { currency: "ريال" });
      assert.equal(serverTbSar.totalDebitTurnover, 170);
      assert.equal(serverTbSar.totalCreditTurnover, 170);
      assert.equal(serverTbSar.totalClosingDebit, 140);
      assert.equal(serverTbSar.totalClosingCredit, 140);
      assert.equal(serverTbSar.netDifference, 0);
      assert.equal(serverTbSar.rows.find((r) => r.accountId === supplierSar.id)?.creditTurnover ?? 0, 0);

      const tbC2 = getTrialBalanceReport(db, DEFAULT_WORKSPACE_ID, { currency: "عملة 2" });
      assert.equal(tbC2.totalDebitTurnover, 40);
      assert.equal(tbC2.totalClosingDebit, 40);
      const tbUsd = getTrialBalanceReport(db, DEFAULT_WORKSPACE_ID, { currency: "دولار" });
      assert.equal(tbUsd.rows.find((r) => r.accountId === clientUsd.id)?.debitTurnover, 20);

      // Income statement, Balance sheet, VAT summary isolated by currency
      const incSar = computeIncomeStatement(bundle.accounts, bundle.ledger, { currency: "ريال" });
      assert.equal(incSar.salesRevenue, 100);
      assert.equal(incSar.cogs, 40);
      assert.equal(incSar.totalOperatingExpenses, 0);

      const incC2 = computeIncomeStatement(bundle.accounts, bundle.ledger, { currency: "عملة 2" });
      assert.equal(incC2.salesRevenue, 40);

      const vatSar = computeVatSummary(bundle.accounts, bundle.ledger, 0.15, { currency: "ريال" });
      assert.equal(vatSar.taxableSales, 100);
      assert.equal(vatSar.taxablePurchases, 0);

      const bsSar = computeBalanceSheet(bundle.accounts, bundle.ledger, bundle.inventory, { currency: "ريال" });
      assert.equal(bsSar.cashReconciliation.totalCashFlowNet, 100);
      assert.equal(bsSar.inventoryValue, 360);

      // Cashboxes report & reconciliation isolated per currency
      const cbSar = getCashboxesReport(db, DEFAULT_WORKSPACE_ID, { currency: "ريال" });
      assert.equal(cbSar.reconciliation.totalCashNet, 100);
      const cbC2 = getCashboxesReport(db, DEFAULT_WORKSPACE_ID, { currency: "عملة 2" });
      assert.equal(cbC2.reconciliation.totalCashNet, 40);

      const cashReconSar = computeCashReconciliation(bundle.accounts, bundle.ledger, bundle.cashboxes, { currency: "ريال" });
      assert.equal(cashReconSar.totalCashFlowNet, 100);
      assert.equal(cashReconSar.linkedCashboxesNet, 100);

      // Derived Web analytics: Cost Centers, Expense Trends, Supplier Performance, Notifications, Price Stats, Inventory Movements
      const ccMetrics = computeCostCenterMetrics(
        [
          {
            id: "cc1",
            code: "CC-1",
            name: "تشغيل",
            managerName: "مدير",
            budget: 1000,
            extraPostedSpend: 0,
            linkedCategories: ["مصروفات تشغيلية", "مشتريات بضائع"],
            status: "active",
          },
        ],
        bundle.accounts,
        bundle.ledger,
      );
      assert.equal(ccMetrics[0].actualSpend, 0);

      const trends = computeExpenseTrendsByCategory(bundle.accounts, bundle.ledger, "all", new Date("2026-12-10T00:00:00Z"));
      assert.equal(trends.totalSpend, 0);
      assert.equal(trends.entryCount, 0);

      const suppliers = computeSupplierPerformance(bundle.accounts, bundle.ledger);
      assert.equal(suppliers.find((s) => s.accountId === supplierSar.id)?.totalSpend ?? 0, 0);

      const notifications = computeWorkspaceNotifications(
        bundle.accounts,
        bundle.ledger,
        bundle.warehouses,
        bundle.inventory,
        bundle.workspace,
        new Date("2026-12-10T00:00:00Z"),
        { lastBackupIso: "2026-12-10T00:00:00Z" },
      );
      assert.ok(!notifications.some((n) => n.targetId === histUnpostedSar.id || n.targetId === "v143-draft-50" || n.targetId === "v143-hist-unknown-cur"));
      const sysSyncNotif = notifications.find((n) => n.id === "sys_cloud_sync");
      assert.ok(sysSyncNotif?.message.includes("و3 قيد مرحّل "), `Expected 3 posted entries (100 SAR + 40 C2 + 20 USD), got: ${sysSyncNotif?.message}`);

      const priceStats = getProductPriceStats(db, DEFAULT_WORKSPACE_ID, item.id);
      assert.equal(priceStats.txCount, 1);
      assert.equal(priceStats.minPrice, 100);
      assert.equal(priceStats.maxPrice, 100);

      const invReport = getInventoryMovementsReport(db, DEFAULT_WORKSPACE_ID, { itemId: item.id });
      assert.equal(invReport.movements.length, 2);
      assert.equal(invReport.totals.totalSales, 100);
      assert.equal(invReport.totals.totalPurchases, 0);

      // Journal projections must exclude drafts
      const projections = readJournalProjections(db, DEFAULT_WORKSPACE_ID, true);
      assert.equal(projections.some((j) => j.postingStatus === "draft"), false);

      return bundle;
    };

    verifyBundle();

    // 8. Export & Restore round-trip preserves 25 SAR historical_unposted, 100 SAR posted, and 'عملة 2' / 'دولار' intact
    const backup = exportWorkspaceJsonBackup(db, DEFAULT_WORKSPACE_ID);
    restoreUnifiedJsonBundle(db, DEFAULT_WORKSPACE_ID, backup);
    verifyBundle();
  }));
