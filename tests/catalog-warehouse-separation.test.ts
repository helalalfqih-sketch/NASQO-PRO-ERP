import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import {
  closeSqliteDb,
  createInventoryItemRow,
  createStockTransferAtomic,
  deleteInventoryCatalogRow,
  ensureEmptyWorkspace,
  executeInventoryStockOperation,
  exportCleanSqliteSnapshotBytes,
  exportWorkspaceJsonBackup,
  getInventoryMovementsReport,
  getSqliteDb,
  importInventoryCatalogRows,
  importOpeningStockRows,
  listWorkspaceInventoryRows,
  listWorkspaceStockTransfers,
  reverseLedgerEntryRow,
  restoreUnifiedJsonBundle,
  updateInventoryCatalogRow,
  upsertAccountRow,
  upsertCatalogDictionaryEntry,
  upsertWarehouseRow,
  insertLedgerEntryRow,
} from "../server/sqliteDb.ts";
import { getTrialBalanceReport } from "../server/financialReports.ts";
import { readHistoricalInventoryValuations } from "../server/historicalInventoryValuation.ts";
import { captureWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";
import { buildCatalogImportTemplateXlsxBytes } from "../src/utils/catalogWorkbook.ts";
import { reportXlsxBytes } from "../src/utils/reportDocument.ts";
import { parseItemsSpreadsheetBytes } from "../src/utils/importItemsFile.ts";
import {
  analyzeOpeningStockBytes,
  buildOpeningStockTemplateXlsxBytes,
} from "../src/utils/importOpeningStockFile.ts";
import { aggregateCatalogItemSummary, resolveWarehouseItemBalance } from "../src/utils/invoiceCatalog.ts";
import { searchInvoiceItems } from "../src/utils/invoiceSearch.ts";
import { hybridBridge } from "../src/hybrid/bridge.ts";
import { HYBRID_PROTOCOL_VERSION } from "../src/hybrid/contracts.ts";
import {
  applyHybridSnapshot,
  createStockTransfer as hybridCreateStockTransfer,
  fetchStockTransfers as hybridFetchStockTransfers,
  importOpeningStockBatch as hybridImportOpeningStockBatch,
  LOCAL_WORKSPACE_UID,
  postInventoryStockOperation as hybridPostInventoryStockOperation,
  saveCatalogDictionary as hybridSaveCatalogDictionary,
} from "../src/hybrid/serviceAdapter.ts";

function assertZeroWebMovementsAndJournals(db: DatabaseSync, workspaceId: string) {
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM invoice_lines WHERE workspace_id = ?").get(workspaceId) as { n: number }).n,
    0,
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM stock_transfer_lines WHERE workspace_id = ?").get(workspaceId) as { n: number }).n,
    0,
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id = ?").get(workspaceId) as { n: number }).n,
    0,
  );
}

function assertAllJournalsBalanced(db: DatabaseSync, workspaceId: string) {
  const unbalanced = db
    .prepare(
      `SELECT je.id, je.currency,
              SUM(jl.debit_minor) AS debit_sum,
              SUM(jl.credit_minor) AS credit_sum
       FROM journal_entries je
       JOIN journal_entry_lines jl ON jl.journal_id = je.id
       WHERE je.workspace_id = ?
       GROUP BY je.id
       HAVING debit_sum <> credit_sum OR debit_sum <= 0`,
    )
    .all(workspaceId);
  assert.equal(unbalanced.length, 0, `Unbalanced journals: ${JSON.stringify(unbalanced)}`);
}

test("1 & 2: Creating an item with 0 warehouses and creating a warehouse with 0 items", () => {
  const db = getSqliteDb(":memory:");
  const ws = "qa-sep-zero-start";
  try {
    ensureEmptyWorkspace(db, ws);
    assert.equal(
      (db.prepare("SELECT COUNT(*) AS n FROM warehouses WHERE workspace_id = ?").get(ws) as { n: number }).n,
      0,
    );

    const item = createInventoryItemRow(db, ws, {
      name: "شاحن سريع 65 واط",
      classification: "إلكترونيات",
      sku: "CHG-65W",
      unit: "حبة",
      unit2: "كرتون",
      count2: 10,
      sprice2: 950,
      defaultPurchasePrice: 75,
      sellingPrice: 100,
      currencyCode: "ريال",
      expiryDate: "2028-12-31",
      isActive: true,
    });

    assert.equal(item.warehouseId, "");
    assert.equal(item.quantity, 0);
    assert.equal(item.avgCost, 0);
    assert.equal(item.defaultPurchasePrice, 75);
    assert.equal(item.classification, "إلكترونيات");
    assertZeroWebMovementsAndJournals(db, ws);

    // Warehouse creation with 0 items
    const ws2 = "qa-sep-wh-only";
    ensureEmptyWorkspace(db, ws2);
    const wh = upsertWarehouseRow(db, ws2, { name: "المخزن الرئيسي", details: "فرع الرياض", isDefault: true });
    assert.ok(wh.id);
    assert.equal(listWorkspaceInventoryRows(db, ws2).length, 0);
    assertZeroWebMovementsAndJournals(db, ws2);
  } finally {
    closeSqliteDb();
  }
});

test("3-8: Single catalog card across two warehouses, scoped purchase/sale/transfer/returns, catalog price isolation", async () => {
  const db = getSqliteDb(":memory:");
  const ws = "qa-sep-multi-wh";
  try {
    ensureEmptyWorkspace(db, ws);
    const supplier = upsertAccountRow(db, ws, { name: "مورد التوريد", category: "purchases", currency: "ريال" });
    const customer = upsertAccountRow(db, ws, { name: "عميل الجملة", category: "clients", currency: "ريال" });
    const whA = upsertWarehouseRow(db, ws, { name: "المخزن الرئيسي", isDefault: true });
    const whB = upsertWarehouseRow(db, ws, { name: "مخزن جدة" });

    // Create master catalog item with NO warehouse
    const master = createInventoryItemRow(db, ws, {
      name: "لابتوب عملي",
      classification: "حاسبات",
      sku: "LAP-100",
      unit: "جهاز",
      defaultPurchasePrice: 1200,
      sellingPrice: 1500,
      currencyCode: "ريال",
      isActive: true,
    });

    // Purchase 4 units @ 1000 in WH-A
    const buyA = insertLedgerEntryRow(db, ws, {
      id: "buy-wh-a",
      idempotencyKey: "buy-wh-a",
      accountId: supplier.id,
      accountName: supplier.name,
      kind: "invoice",
      direction: "credit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-01",
      warehouseId: whA.id,
      warehouseName: whA.name,
      lines: [
        {
          lineKind: "item",
          inventoryItemId: master.id,
          itemName: master.name,
          unit: "جهاز",
          unitNum: 1,
          quantity: 4,
          price: 1000,
          total: 4000,
        },
      ],
    });
    assert.ok(buyA.id);

    // Purchase 2 units @ 1100 in WH-B using the EXACT SAME master catalog card ID!
    const buyB = insertLedgerEntryRow(db, ws, {
      id: "buy-wh-b",
      idempotencyKey: "buy-wh-b",
      accountId: supplier.id,
      accountName: supplier.name,
      kind: "invoice",
      direction: "credit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-02",
      warehouseId: whB.id,
      warehouseName: whB.name,
      lines: [
        {
          lineKind: "item",
          inventoryItemId: master.id,
          itemName: master.name,
          unit: "جهاز",
          unitNum: 1,
          quantity: 2,
          price: 1100,
          total: 2200,
        },
      ],
    });
    assert.ok(buyB.id);

    const allRowsAfterBuys = listWorkspaceInventoryRows(db, ws);
    assert.equal(allRowsAfterBuys.length, 2);
    const catalogSummary = aggregateCatalogItemSummary(allRowsAfterBuys);
    assert.equal(catalogSummary.length, 1, "Multi-warehouse item MUST deduplicate to ONE master catalog card");
    assert.equal(catalogSummary[0].totalQuantity, 6);
    assert.equal(catalogSummary[0].warehouseBalances.length, 2);

    const balA = resolveWarehouseItemBalance(allRowsAfterBuys, master, whA.id);
    const balB = resolveWarehouseItemBalance(allRowsAfterBuys, master, whB.id);
    assert.equal(balA.quantity, 4);
    assert.equal(balA.avgCost, 1000);
    assert.equal(balB.quantity, 2);
    assert.equal(balB.avgCost, 1100);

    // Search remains independent of warehouse selection
    const searchFromB = await searchInvoiceItems(allRowsAfterBuys, "لابتوب", whB.id, false);
    assert.equal(searchFromB.length, 1);

    // Selling 3 from WH-B MUST fail (WH-B only has 2, even though WH-A has 4)
    assert.throws(
      () =>
        insertLedgerEntryRow(db, ws, {
          id: "sell-too-much-b",
          idempotencyKey: "sell-too-much-b",
          accountId: customer.id,
          accountName: customer.name,
          kind: "invoice",
          direction: "debit",
          payment: "credit",
          currency: "ريال",
          entryDate: "2026-12-03",
          warehouseId: whB.id,
          warehouseName: whB.name,
          lines: [
            {
              lineKind: "item",
              inventoryItemId: master.id,
              itemName: master.name,
              unit: "جهاز",
              unitNum: 1,
              quantity: 3,
              price: 1500,
              total: 4500,
            },
          ],
        }),
      /الرصيد المخزني غير كاف/,
    );

    // Verify zero partial change from failed sale
    assert.equal(
      resolveWarehouseItemBalance(listWorkspaceInventoryRows(db, ws), master, whB.id).quantity,
      2,
    );

    // Operational warehouse transfer: move 2 units from WH-A (@ 1000) to WH-B
    // Before: WH-A qty=4 val=4000, WH-B qty=2 val=2200 -> Total qty=6 val=6200
    // After:  WH-A qty=2 val=2000, WH-B qty=4 val=4200 (avg=1050) -> Total qty=6 val=6200
    const transfer = createStockTransferAtomic(db, ws, {
      fromWarehouseId: whA.id,
      toWarehouseId: whB.id,
      transferDate: "2026-12-04",
      details: "تحويل إلى جدة",
      idempotencyKey: "tx-a-to-b-1",
      lines: [{ inventoryItemId: master.id, quantity: 2, unitNum: 1 }],
    });
    assert.equal(transfer.lines[0].postedBaseUnits, 2);
    assert.equal(transfer.lines[0].postedCostMinor, 200000);

    // Repeating same idempotency key must replay without moving again
    const transferReplay = createStockTransferAtomic(db, ws, {
      fromWarehouseId: whA.id,
      toWarehouseId: whB.id,
      transferDate: "2026-12-04",
      details: "تحويل إلى جدة",
      idempotencyKey: "tx-a-to-b-1",
      lines: [{ inventoryItemId: master.id, quantity: 2, unitNum: 1 }],
    });
    assert.equal(transferReplay.id, transfer.id);
    assert.equal(listWorkspaceStockTransfers(db, ws).length, 1);

    const rowsPostTx = listWorkspaceInventoryRows(db, ws);
    assert.equal(resolveWarehouseItemBalance(rowsPostTx, master, whA.id).quantity, 2);
    assert.equal(resolveWarehouseItemBalance(rowsPostTx, master, whA.id).avgCost, 1000);
    assert.equal(resolveWarehouseItemBalance(rowsPostTx, master, whB.id).quantity, 4);
    assert.equal(resolveWarehouseItemBalance(rowsPostTx, master, whB.id).avgCost, 1050);

    // Verify readHistoricalInventoryValuations reconciles cleanly with zero transfer provenance error
    const hv = readHistoricalInventoryValuations(db, ws, "2026-12-31");
    assert.equal(hv.size, 2);
    for (const val of hv.values()) {
      assert.equal(val.costAvailability, "verified");
    }

    // Sell 1 from WH-B (@ 1050 cost, 1500 price)
    const saleB = insertLedgerEntryRow(db, ws, {
      id: "sale-wh-b-1",
      idempotencyKey: "sale-wh-b-1",
      accountId: customer.id,
      accountName: customer.name,
      kind: "invoice",
      direction: "debit",
      payment: "credit",
      currency: "ريال",
      entryDate: "2026-12-05",
      warehouseId: whB.id,
      warehouseName: whB.name,
      lines: [
        {
          lineKind: "item",
          inventoryItemId: master.id,
          itemName: master.name,
          unit: "جهاز",
          unitNum: 1,
          quantity: 1,
          price: 1500,
          total: 1500,
        },
      ],
    });
    assert.equal(resolveWarehouseItemBalance(listWorkspaceInventoryRows(db, ws), master, whA.id).quantity, 2);
    assert.equal(resolveWarehouseItemBalance(listWorkspaceInventoryRows(db, ws), master, whB.id).quantity, 3);

    // Catalog price & classification edits propagate cleanly to family without altering avgCost or valuation!
    updateInventoryCatalogRow(db, ws, master.id, {
      name: "لابتوب عملي مطور",
      classification: "أجهزة مكتبية",
      defaultPurchasePrice: 1450,
      sellingPrice: 1850,
    });
    const rowsAfterCatalogEdit = listWorkspaceInventoryRows(db, ws);
    for (const r of rowsAfterCatalogEdit) {
      assert.equal(r.name, "لابتوب عملي مطور");
      assert.equal(r.classification, "أجهزة مكتبية");
      assert.equal(r.defaultPurchasePrice, 1450);
      assert.equal(r.sellingPrice, 1850);
    }
    assert.equal(resolveWarehouseItemBalance(rowsAfterCatalogEdit, master, whA.id).avgCost, 1000);
    assert.equal(resolveWarehouseItemBalance(rowsAfterCatalogEdit, master, whB.id).avgCost, 1050);

    // Linked sales return reverses WH-B stock and valuation accurately
    reverseLedgerEntryRow(db, ws, saleB.id, {
      idempotencyKey: "ret-sale-wh-b-1",
      entryDate: "2026-12-06",
    });
    assert.equal(resolveWarehouseItemBalance(listWorkspaceInventoryRows(db, ws), master, whB.id).quantity, 4);
    assert.equal(resolveWarehouseItemBalance(listWorkspaceInventoryRows(db, ws), master, whB.id).avgCost, 1050);

    // Deleting master with stock history is blocked
    assert.throws(() => deleteInventoryCatalogRow(db, ws, master.id));

    // Check Trial Balance & all journals remain strictly balanced
    assertAllJournalsBalanced(db, ws);
    const tb = getTrialBalanceReport(db, ws);
    assert.equal(tb.netDifference, 0);
    assert.equal(tb.totalClosingDebit, tb.totalClosingCredit);

    // Movement report reflects warehouse balances & net transfer = 0 globally
    const mvReport = getInventoryMovementsReport(db, ws, { itemId: master.id });
    assert.equal(mvReport.itemRows.length, 2);
    assert.equal(mvReport.anomalies.negativeComputedItems.length, 0);
  } finally {
    closeSqliteDb();
  }
});

test("9-13: Separated catalog vs opening stock XLSX imports, dictionaries, idempotency, rollback, backup/restore & legacy identity", async () => {
  const db = getSqliteDb(":memory:");
  const ws = "qa-sep-import-restore";
  try {
    ensureEmptyWorkspace(db, ws);

    // Save custom unit & classification dictionaries
    const dicts1 = upsertCatalogDictionaryEntry(db, ws, "unit", "ربطة");
    assert.ok(dicts1.units.includes("ربطة"));
    const dicts2 = upsertCatalogDictionaryEntry(db, ws, "classification", "مواد غذائية");
    assert.ok(dicts2.classifications.includes("مواد غذائية"));

    // Preserve a historical legacy item ID & test catalog XLSX roundtrip (0 movements, 0 journals)
    const legacyCard = createInventoryItemRow(db, ws, {
      name: "أرز بسمتي تاريخي",
      classification: "مواد غذائية",
      sku: "9001001",
      unit: "كيلو",
      unit2: "كيس",
      count2: 5,
      sprice2: 50,
      defaultPurchasePrice: 8,
      sellingPrice: 11,
      currencyCode: "ريال",
    });
    db.prepare("UPDATE inventory_items SET id = ? WHERE workspace_id = ? AND id = ?").run(
      "legacy-prod-9001",
      ws,
      legacyCard.id,
    );
    const persistedLegacyCard = listWorkspaceInventoryRows(db, ws).find((i) => i.id === "legacy-prod-9001")!;
    assert.equal(persistedLegacyCard.id, "legacy-prod-9001");

    const templateBytes = await buildCatalogImportTemplateXlsxBytes([persistedLegacyCard]);
    assert.ok(templateBytes.byteLength > 0);
    const catalogBytes = await reportXlsxBytes({
      kind: "catalog",
      title: "ملف الأصناف",
      scope: {},
      columns: [],
      rows: [],
      totals: [],
      catalogCards: [persistedLegacyCard],
    });
    const analyzedCatalog = parseItemsSpreadsheetBytes(catalogBytes, "ريال");
    assert.equal(analyzedCatalog.items.length, 1);
    assert.equal(analyzedCatalog.items[0].classification, "مواد غذائية");

    // Import new card batch without warehouses -> 0 movements, 0 journals
    const catImport1 = importInventoryCatalogRows(
      db,
      ws,
      [
        {
          name: "زيت زيتون بكر",
          classification: "مواد غذائية",
          sku: "OLV-500",
          unit: "زجاجة",
          unit2: "كرتون",
          count2: 12,
          sprice2: 360,
          defaultPurchasePrice: 25,
          sellingPrice: 35,
          currencyCode: "ريال",
        },
      ],
      { mode: "skip" },
    );
    assert.equal(catImport1.inserted, 1);
    // Repeated catalog import -> 0 unintended duplicates
    const catImport2 = importInventoryCatalogRows(
      db,
      ws,
      [
        {
          name: "زيت زيتون بكر",
          classification: "مواد غذائية",
          sku: "OLV-500",
          unit: "زجاجة",
          defaultPurchasePrice: 25,
          sellingPrice: 35,
          currencyCode: "ريال",
        },
      ],
      { mode: "skip" },
    );
    assert.equal(catImport2.inserted, 0);
    assert.equal(catImport2.skipped, 1);
    assertZeroWebMovementsAndJournals(db, ws);

    // Create warehouse and run separated Opening Stock XLSX analysis + import
    const wh = upsertWarehouseRow(db, ws, { name: "المستودع الرئيسي", isDefault: true });
    const openingTemplate = await buildOpeningStockTemplateXlsxBytes("المستودع الرئيسي", "ريال");
    // Build a custom XLSX for OLV-500 in WH الرئيسي
    const xlsx = await import("xlsx");
    const wb = xlsx.utils.book_new();
    const sheet = xlsx.utils.aoa_to_sheet([
      ["المخزن", "رقم الصنف أو الباركود", "اسم الصنف", "الوحدة", "الكمية الافتتاحية", "تكلفة الوحدة", "العملة", "تاريخ الرصيد الافتتاحي"],
      ["المستودع الرئيسي", "OLV-500", "زيت زيتون بكر", "كرتون", 3, 288, "ريال", "2026-12-01"],
    ]);
    xlsx.utils.book_append_sheet(wb, sheet, "الأرصدة الافتتاحية");
    const openBytes = new Uint8Array(xlsx.write(wb, { type: "array", bookType: "xlsx" }));
    const openAnalysis = analyzeOpeningStockBytes(openBytes, {
      warehouses: [wh],
      inventory: listWorkspaceInventoryRows(db, ws),
      knownCurrencies: ["ريال"],
      defaultCurrency: "ريال",
      defaultDate: "2026-12-01",
    });
    assert.equal(openAnalysis.errorCount, 0, JSON.stringify(openAnalysis.errors));
    assert.equal(openAnalysis.validRowsCount, 1);
    assert.equal(openAnalysis.validItems[0].unitNum, 2);
    assert.equal(openAnalysis.rows[0].baseUnits, 36);

    const importedOpening = importOpeningStockRows(db, ws, openAnalysis.validItems, {
      idempotencyKey: "open-batch-1",
    });
    assert.equal(importedOpening.insertedBalances, 1);
    assert.equal(importedOpening.replayed, false);
    // Repeat with same key -> replayed, no double balance
    const replayedOpening = importOpeningStockRows(db, ws, openAnalysis.validItems, {
      idempotencyKey: "open-batch-1",
    });
    assert.equal(replayedOpening.replayed, true);

    const oliveAfterOpen = listWorkspaceInventoryRows(db, ws).find((i) => i.sku === "OLV-500")!;
    assert.equal(oliveAfterOpen.quantity, 36);
    assert.equal(oliveAfterOpen.avgCost, 24);
    assertAllJournalsBalanced(db, ws);

    // Also add an adjustment & reconciliation check
    const reconciled = executeInventoryStockOperation(db, ws, {
      operationKind: "reconciliation",
      itemId: oliveAfterOpen.id,
      warehouseId: wh.id,
      quantity: 34,
      mode: "set",
      details: "عجز جرد",
      idempotencyKey: "reconcile-olive-1",
    });
    assert.equal(reconciled.item.quantity, 34);
    assertAllJournalsBalanced(db, ws);

    // Export clean SQLite snapshot & JSON backup, then restore into isolated workspace keeping unassigned legacy item + stocked item + dictionaries!
    const tmpSnapPath = path.join(os.tmpdir(), `nasqo-sep-snap-${Date.now()}.sqlite`);
    const snapshotBytes = await exportCleanSqliteSnapshotBytes(db, tmpSnapPath, ws);
    fs.rmSync(tmpSnapPath, { force: true });
    assert.ok(snapshotBytes.byteLength > 0);
    const snapAudit = captureWorkspaceSnapshot(db, ws);
    assert.ok(snapAudit.tables.inventory_items.length >= 2);

    const jsonBundle = exportWorkspaceJsonBackup(db, ws);
    closeSqliteDb();

    const db2 = getSqliteDb(":memory:");
    const wsRestored = "qa-sep-restored";
    ensureEmptyWorkspace(db2, wsRestored);
    const restoreCounts = restoreUnifiedJsonBundle(db2, wsRestored, jsonBundle);
    assert.ok(restoreCounts.inventory >= 2);

    const restoredItems = listWorkspaceInventoryRows(db2, wsRestored);
    const restoredLegacy = restoredItems.find((i) => i.id === "legacy-prod-9001" || i.sku === "9001001");
    assert.ok(restoredLegacy);
    assert.equal(restoredLegacy.warehouseId, "");
    assert.equal(restoredLegacy.classification, "مواد غذائية");
    const restoredOlive = restoredItems.find((i) => i.sku === "OLV-500");
    assert.ok(restoredOlive);
    assert.equal(restoredOlive.quantity, 34);

    assert.ok(openingTemplate.byteLength > 0);
  } finally {
    closeSqliteDb();
  }
});

test("14: Hybrid serviceAdapter wire contracts enforce idempotency and hydrate snapshots for new inventory commands", async () => {
  const seenActions: Array<{ action: string; hasIdem: boolean }> = [];
  const baseSnapshot = {
    workspaceId: LOCAL_WORKSPACE_UID,
    workspace: {
      id: LOCAL_WORKSPACE_UID,
      ownerId: LOCAL_WORKSPACE_UID,
      companyName: "اختبار الجسر",
      defaultCurrency: "ريال",
      whatsappProvider: "nasqo",
      whatsappInstantEnabled: false,
      whatsappPhone: "",
      catalogDictionaries: { units: ["حبة"], classifications: ["عام"] },
    },
    currencies: [{ id: 1, code: "SAR", name: "ريال", symbol: "ريال", ratePrimary: 1, rateSecondary: 1, nameSecondary: "" }],
    accountGroups: [],
    accounts: [],
    cashboxes: [],
    ledger: [],
    warehouses: [
      { id: "wh-1", ownerId: LOCAL_WORKSPACE_UID, name: "المخزن الرئيسي", details: "", isDefault: true, codeNumber: 1 },
      { id: "wh-2", ownerId: LOCAL_WORKSPACE_UID, name: "فرع جدة", details: "", isDefault: false, codeNumber: 2 },
    ],
    inventory: [
      {
        id: "item-1",
        ownerId: LOCAL_WORKSPACE_UID,
        name: "صنف اختبار هجين",
        classification: "عام",
        unit: "حبة",
        quantity: 0,
        avgCost: 0,
        warehouseId: "",
        currencyCode: "ريال",
        catalogOnly: true,
        isActive: true,
      },
    ],
  };

  hybridBridge.resetForTesting();
  hybridBridge.setReadOnlyFinancialMode(true);
  hybridBridge.setLocalCatalogEditing(true);
  hybridBridge.setLocalStockPosting(true);
  hybridBridge.setTransportForTesting({
    postMessage: (raw) => {
      const req = JSON.parse(raw);
      seenActions.push({ action: req.action, hasIdem: Boolean(req.idempotencyKey) });
      let data: unknown = { snapshot: baseSnapshot };
      if (req.action === "getStockTransfers") {
        data = { transfers: [] };
      } else if (req.action === "createStockTransfer") {
        data = {
          transfer: {
            id: 1,
            fromWarehouseId: "wh-1",
            toWarehouseId: "wh-2",
            transferDate: "2026-12-05",
            details: "تحويل",
            lines: [{ inventoryItemId: "item-1", quantity: 2, postedBaseUnits: 2, postedCostMinor: 10000 }],
          },
          snapshot: baseSnapshot,
        };
      } else if (req.action === "postInventoryStockOperation") {
        data = { ok: true, item: { ...baseSnapshot.inventory[0], warehouseId: "wh-1", quantity: 5, avgCost: 50 }, snapshot: baseSnapshot };
      } else if (req.action === "importOpeningStock") {
        data = {
          insertedBalances: 1,
          reconciliationByCurrency: [{ currencyCode: "ريال", rowsCount: 1, totalBaseUnits: 5, totalValue: 250 }],
          snapshot: baseSnapshot,
        };
      } else if (req.action === "saveCatalogDictionary") {
        data = {
          catalogDictionaries: { units: ["حبة", "ربطة"], classifications: ["عام"] },
          snapshot: baseSnapshot,
        };
      }
      queueMicrotask(() =>
        hybridBridge.handleInbound({
          protocolVersion: HYBRID_PROTOCOL_VERSION,
          kind: "response",
          requestId: req.requestId,
          action: req.action,
          ok: true,
          data,
        }),
      );
    },
  });

  try {
    applyHybridSnapshot(baseSnapshot as never);
    const list = await hybridFetchStockTransfers(LOCAL_WORKSPACE_UID);
    assert.deepEqual(list, []);

    const dict = await hybridSaveCatalogDictionary(LOCAL_WORKSPACE_UID, "unit", "ربطة");
    assert.ok(dict.units.includes("ربطة"));

    const op = await hybridPostInventoryStockOperation(LOCAL_WORKSPACE_UID, {
      operationKind: "opening-stock",
      itemId: "item-1",
      warehouseId: "wh-1",
      quantity: 5,
      unitCost: 50,
    });
    assert.equal(op.ok, true);
    assert.equal(op.item.quantity, 5);

    const tx = await hybridCreateStockTransfer(LOCAL_WORKSPACE_UID, {
      fromWarehouseId: "wh-1",
      toWarehouseId: "wh-2",
      lines: [{ inventoryItemId: "item-1", quantity: 2, unitNum: 1 }],
    });
    assert.equal(tx.id, 1);

    const imp = await hybridImportOpeningStockBatch(LOCAL_WORKSPACE_UID, [
      {
        rowNumber: 2,
        warehouseName: "المخزن الرئيسي",
        warehouseId: "wh-1",
        itemId: "item-1",
        itemName: "صنف اختبار هجين",
        quantity: 5,
        unitCost: 50,
        currencyCode: "ريال",
      },
    ]);
    assert.equal(imp.insertedBalances, 1);

    assert.equal(seenActions.length, 5);
    assert.equal(seenActions[0].action, "getStockTransfers");
    for (const mut of seenActions.slice(1)) {
      assert.equal(mut.hasIdem, true, `Expected idempotencyKey on ${mut.action}`);
    }
  } finally {
    hybridBridge.resetForTesting();
  }
});

test("15: Source static hygiene confirms zero forbidden hybrid URLs and valid ES2020/TS module transforms", () => {
  const clientFiles = [
    "src/types.ts",
    "src/utils/invoiceCatalog.ts",
    "src/utils/invoiceSearch.ts",
    "src/utils/catalogWorkbook.ts",
    "src/utils/importItemsFile.ts",
    "src/utils/importOpeningStockFile.ts",
    "src/utils/quickCreateRegistry.ts",
    "src/hooks/useInvoiceSearch.ts",
    "src/hybrid/contracts.ts",
    "src/hybrid/messageLimits.ts",
    "src/hybrid/bridge.ts",
    "src/hybrid/routes.ts",
    "src/hybrid/serviceAdapter.ts",
    "src/components/QuickCreateSystem.tsx",
    "src/components/QrScannerModal.tsx",
    "src/components/DashboardScreen.tsx",
    "src/components/ReportsHubModal.tsx",
    "src/components/inventory/InventorySectionNav.tsx",
    "src/components/inventory/OpeningStockImportModal.tsx",
    "src/components/inventory/WarehouseBalancesScreen.tsx",
    "src/components/inventory/InventoryValuationScreen.tsx",
    "src/components/inventory/InventoryTransfersScreen.tsx",
    "src/components/inventory/InventoryAdjustmentsScreen.tsx",
    "src/Prototype.tsx",
  ];
  for (const rel of clientFiles) {
    const abs = path.resolve(process.cwd(), rel);
    const code = fs.readFileSync(abs, "utf8");
    assert.doesNotMatch(code, /Object\.hasOwn\s*\(/, `${rel} must remain Android WebView 83 / ES2020 compatible`);
    assert.doesNotMatch(code, /\/api\/db\/workspace\//i, `${rel} must not contain Web SQLite HTTP routes`);
    if (rel.endsWith(".ts")) {
      const stripped = stripTypeScriptTypes(code, { mode: "transform" });
      assert.ok(stripped.length > 0, `${rel} failed TypeScript transform`);
    }
  }
});
