import assert from "node:assert/strict";
import test from "node:test";
import {
  closeSqliteDb,
  ensureEmptyWorkspace,
  exportWorkspaceJsonBackup,
  getSqliteDb,
  insertInventoryItemRow,
  insertLedgerEntryRow,
  postDraftLedgerEntryRow,
  restoreUnifiedJsonBundle,
  reverseLedgerEntryRow,
  SqliteValidationError,
  upsertAccountRow,
  upsertWarehouseRow,
} from "../server/sqliteDb.ts";
import { getTrialBalanceReport } from "../server/financialReports.ts";
import { snapshotFromTables } from "../server/workspaceSnapshot.ts";

const ws = "qa-pr15-regressions";

test("INV-001 (QA regression): cash-sale reversal, zero-cost reversal, purchase reversal, pre-upgrade reversal, and invalid minor-unit restore rejection", () => {
  const db = getSqliteDb(":memory:");
  try {
    ensureEmptyWorkspace(db, ws);
    const cust = upsertAccountRow(db, ws, { name: "Cash Buyer", category: "clients", currency: "ريال" });
    const supp = upsertAccountRow(db, ws, { name: "Supplier", category: "purchases", currency: "ريال" });
    const wh = upsertWarehouseRow(db, ws, { name: "Main WH" });

    // Case 1: 2 units @ 10 (total 20), cash sale 1 @ 25, reverse immediately -> qty 2, value 20 (NOT 35)
    const itemA = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Item A", quantity: 2, avgCost: 10, unit: "حبة" });
    const cashSale = insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "cash",
      currency: "ريال", entryDate: "2026-12-01", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemA.id, itemName: itemA.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    reverseLedgerEntryRow(db, ws, cashSale.id, { reversalDate: "2026-12-01" });
    const rowA = db.prepare("SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?").get(ws, itemA.id) as any;
    assert.equal(rowA.quantity, 2);
    assert.equal(rowA.valuation_minor, 2000);
    assert.equal(rowA.avg_cost, 10);

    // Case 2: Zero-cost sale (price 25, avgCost 0) then reverse -> value stays 0 (NOT 25)
    const itemZero = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Zero Cost", quantity: 2, avgCost: 0, unit: "حبة" });
    const zeroSale = insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "cash",
      currency: "ريال", entryDate: "2026-12-02", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemZero.id, itemName: itemZero.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    reverseLedgerEntryRow(db, ws, zeroSale.id, { reversalDate: "2026-12-02" });
    const rowZero = db.prepare("SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?").get(ws, itemZero.id) as any;
    assert.equal(rowZero.quantity, 2);
    assert.equal(rowZero.valuation_minor, 0);
    assert.equal(rowZero.avg_cost, 0);

    // Case 3: 1 @ 10 + purchase 1 @ 20 (total 30), reverse purchase -> qty 1, value 10 (NOT 15)
    const itemB = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Item B", quantity: 1, avgCost: 10, unit: "حبة" });
    const buy20 = insertLedgerEntryRow(db, ws, {
      accountId: supp.id, accountName: supp.name, kind: "invoice", direction: "credit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-03", amount: 20, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemB.id, itemName: itemB.name, quantity: 1, price: 20, unit: "حبة" }],
    });
    reverseLedgerEntryRow(db, ws, buy20.id, { reversalDate: "2026-12-03" });
    const rowB = db.prepare("SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?").get(ws, itemB.id) as any;
    assert.equal(rowB.quantity, 1);
    assert.equal(rowB.valuation_minor, 1000);
    assert.equal(rowB.avg_cost, 10);

    // Case 4: Pre-upgrade sale (posted_cost_minor NULL, unit_cost_at_sale = 10) reversed -> value 20 (NOT 35)
    const itemPre = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Pre Upgrade", quantity: 2, avgCost: 10, unit: "حبة" });
    const preSale = insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-04", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemPre.id, itemName: itemPre.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    db.prepare("UPDATE invoice_lines SET posted_cost_minor = NULL WHERE workspace_id=? AND entry_id=?").run(ws, preSale.id);
    reverseLedgerEntryRow(db, ws, preSale.id, { reversalDate: "2026-12-04" });
    const rowPre = db.prepare("SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?").get(ws, itemPre.id) as any;
    assert.equal(rowPre.quantity, 2);
    assert.equal(rowPre.valuation_minor, 2000);

    // Case 5: Reject invalid valuation_minor (-1, > MAX_SAFE_INTEGER) and posted_cost_minor (1.5) before replacing destination
    const baseExport = exportWorkspaceJsonBackup(db, ws);
    const sentinel = upsertAccountRow(db, ws, { name: "Sentinel Keep", category: "clients", currency: "ريال" });
    const badVariants = [
      (snap: any) => { snap.tables.inventory_items[0].valuation_minor = -1; },
      (snap: any) => { snap.tables.invoice_lines[0].posted_cost_minor = 1.5; },
      (snap: any) => { snap.tables.inventory_items[0].valuation_minor = Number.MAX_SAFE_INTEGER + 2; },
    ];
    for (const mutate of badVariants) {
      const copy = JSON.parse(JSON.stringify(baseExport));
      mutate(copy.sqliteSnapshot);
      const { tables } = copy.sqliteSnapshot;
      copy.sqliteSnapshot = snapshotFromTables(tables);
      assert.throws(() => restoreUnifiedJsonBundle(db, ws, copy), (err) => err instanceof SqliteValidationError);
      const stillThere = db.prepare("SELECT id FROM accounts WHERE workspace_id=? AND id=?").get(ws, sentinel.id);
      assert.ok(stillThere, "Destination sentinel must remain untouched after rejected restore");
    }
  } finally {
    closeSqliteDb();
  }
});

test("JOURNAL-001 (QA regression): cash/credit purchases, cash sales, tax, partial payment, FX, and returns all post balanced GL journals", () => {
  const db = getSqliteDb(":memory:");
  try {
    ensureEmptyWorkspace(db, ws);
    const cust = upsertAccountRow(db, ws, { name: "Buyer YER", category: "clients", currency: "ريال" });
    const supp = upsertAccountRow(db, ws, { name: "Supplier YER", category: "purchases", currency: "ريال" });
    const custUsd = upsertAccountRow(db, ws, { name: "Buyer USD", category: "clients", currency: "دولار" });
    const wh = upsertWarehouseRow(db, ws, { name: "Main WH" });
    const item = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Stock Item", quantity: 10, avgCost: 10, unit: "حبة" });

    insertLedgerEntryRow(db, ws, {
      accountId: supp.id, accountName: supp.name, kind: "invoice", direction: "credit", payment: "cash",
      currency: "ريال", entryDate: "2026-12-01", amount: 20, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 2, price: 10, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: supp.id, accountName: supp.name, kind: "invoice", direction: "credit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-01", amount: 20, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 2, price: 10, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "cash",
      currency: "ريال", entryDate: "2026-12-02", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-02", amount: 115, taxAmount: 15, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 2, price: 50, unit: "حبة" }],
    });
    const sale3 = insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-03", amount: 100, paidAmount: 30, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 2, price: 50, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "return", direction: "credit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-04", amount: 50, invoiceContent: "items", warehouseId: wh.id,
      documentNumber: sale3.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 50, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: supp.id, accountName: supp.name, kind: "return", direction: "debit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-04", amount: 10, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 10, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      accountId: custUsd.id, accountName: custUsd.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "دولار", exchangeRate: 530, entryDate: "2026-12-05", amount: 10, invoiceContent: "free",
    });

    const unlinked = db.prepare(`
      SELECT l.id, l.kind FROM ledger_entries l
      LEFT JOIN journal_entries j ON j.workspace_id = l.workspace_id AND j.source_ledger_id = l.id
      WHERE l.workspace_id = ? AND l.deleted = 0 AND j.id IS NULL
    `).all(ws);
    assert.deepEqual(unlinked, []);

    const tbYer = getTrialBalanceReport(db, ws, { currency: "ريال" });
    assert.ok(tbYer.totalDebitTurnover > 0);
    assert.equal(tbYer.totalDebitTurnover, tbYer.totalCreditTurnover);
    assert.equal(tbYer.netDifference, 0);

    const tbUsd = getTrialBalanceReport(db, ws, { currency: "دولار" });
    assert.equal(tbUsd.totalDebitTurnover, 10);
    assert.equal(tbUsd.totalCreditTurnover, 10);
    assert.equal(tbUsd.netDifference, 0);
  } finally {
    closeSqliteDb();
  }
});

test("PR #15 QA round-2 regressions: sales return cost, purchase header discount, draft partial payment, incomplete simple-entry rejection, and USD reversal FX", () => {
  const db = getSqliteDb(":memory:");
  try {
    ensureEmptyWorkspace(db, ws);
    const cust = upsertAccountRow(db, ws, { name: "Buyer YER", category: "clients", currency: "ريال" });
    const supp = upsertAccountRow(db, ws, { name: "Supplier YER", category: "purchases", currency: "ريال" });
    const custUsd = upsertAccountRow(db, ws, { name: "Buyer USD", category: "clients", currency: "دولار" });
    const wh = upsertWarehouseRow(db, ws, { name: "Main WH" });

    // 1. Regular sales return restores inventory at cost (20, NOT 35!)
    const itemRet = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Return Item", quantity: 2, avgCost: 10, unit: "حبة" });
    const saleRet = insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "cash",
      currency: "ريال", entryDate: "2026-12-01", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemRet.id, itemName: itemRet.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    insertLedgerEntryRow(db, ws, {
      originalInvoiceId: saleRet.id,
      accountId: cust.id, accountName: cust.name, kind: "return", direction: "credit", payment: "cash",
      currency: "ريال", entryDate: "2026-12-01", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemRet.id, itemName: itemRet.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    const rowRet = db.prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?").get(ws, itemRet.id) as any;
    assert.equal(rowRet.quantity, 2);
    assert.equal(rowRet.valuation_minor, 2000);

    // 2. Purchase with header discount: 1 @ 20 with discount 2 -> Inventory valuation = 1800 AND GL Inventory debit = 1800!
    const itemDisc = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "Disc Item", quantity: 0, avgCost: 0, unit: "حبة" });
    const buyDisc = insertLedgerEntryRow(db, ws, {
      accountId: supp.id, accountName: supp.name, kind: "invoice", direction: "credit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-02", amount: 18, discount: 2, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemDisc.id, itemName: itemDisc.name, quantity: 1, price: 20, unit: "حبة" }],
    });
    const rowDisc = db.prepare("SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?").get(ws, itemDisc.id) as any;
    assert.equal(rowDisc.quantity, 1);
    assert.equal(rowDisc.valuation_minor, 1800);
    const buyJournal = db.prepare("SELECT total_debit_minor, total_credit_minor FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?").get(ws, buyDisc.id) as any;
    assert.equal(buyJournal.total_debit_minor, 1800);
    assert.equal(buyJournal.total_credit_minor, 1800);

    // 3. Draft with partial payment (20 total, 5 paid) posted twice -> creates EXACTLY 1 partial payment voucher + balanced journal
    const draftInv = insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-03", amount: 20, paidAmount: 5, invoiceContent: "free", postingStatus: "draft",
    });
    postDraftLedgerEntryRow(db, ws, draftInv.id);
    postDraftLedgerEntryRow(db, ws, draftInv.id); // idempotent replay
    const ppvs = db.prepare("SELECT id, amount FROM ledger_entries WHERE workspace_id=? AND id=?").all(ws, `ppv:${draftInv.id}`) as any[];
    assert.equal(ppvs.length, 1);
    assert.equal(ppvs[0].amount, 5);

    // 4. Incomplete simple-entry without counterpart account MUST be rejected atomically
    assert.throws(() => insertLedgerEntryRow(db, ws, {
      accountId: cust.id, accountName: cust.name, kind: "simple-entry", direction: "debit", payment: "credit",
      currency: "ريال", entryDate: "2026-12-04", amount: 20, invoiceContent: "none",
    }), (err) => err instanceof SqliteValidationError);

    // 5. Foreign-currency (USD @ 3.75) free invoice & stock invoice reversal preserve exchangeRate = 3.75
    const usdFree = insertLedgerEntryRow(db, ws, {
      accountId: custUsd.id, accountName: custUsd.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "دولار", exchangeRate: 3.75, entryDate: "2026-12-05", amount: 10, invoiceContent: "free",
    });
    const { reversal: usdFreeRev } = reverseLedgerEntryRow(db, ws, usdFree.id, { reversalDate: "2026-12-05" });
    const revJrnl = db.prepare("SELECT currency, exchange_rate FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?").get(ws, usdFreeRev.id) as any;
    assert.equal(revJrnl.currency, "دولار");
    assert.equal(revJrnl.exchange_rate, 3.75);

    const itemUsd = insertInventoryItemRow(db, ws, { warehouseId: wh.id, name: "USD Item", quantity: 2, avgCost: 10, currencyCode: "دولار", unit: "حبة" });
    const usdStock = insertLedgerEntryRow(db, ws, {
      accountId: custUsd.id, accountName: custUsd.name, kind: "invoice", direction: "debit", payment: "credit",
      currency: "دولار", exchangeRate: 3.75, entryDate: "2026-12-06", amount: 25, invoiceContent: "items", warehouseId: wh.id,
      lines: [{ inventoryItemId: itemUsd.id, itemName: itemUsd.name, quantity: 1, price: 25, unit: "حبة" }],
    });
    const { reversal: usdStockRev } = reverseLedgerEntryRow(db, ws, usdStock.id, { reversalDate: "2026-12-06" });
    const revStockJrnl = db.prepare("SELECT currency, exchange_rate FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?").get(ws, usdStockRev.id) as any;
    assert.equal(revStockJrnl.currency, "دولار");
    assert.equal(revStockJrnl.exchange_rate, 3.75);
  } finally {
    closeSqliteDb();
  }
});
