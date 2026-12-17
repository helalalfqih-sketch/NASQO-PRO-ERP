import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as XLSX from "xlsx";
import {
  CATALOG_IMPORT_TEMPLATE_HEADERS,
  buildCatalogImportTemplateXlsxBytes,
  catalogCardRows,
} from "../src/utils/catalogWorkbook.ts";
import {
  analyzeItemsWorkbook,
  normalizeUnitPairKey,
  parseItemsSpreadsheetBytes,
  parseItemsWorkbook,
  preferredItemsSheet,
} from "../src/utils/importItemsFile.ts";
import { reportXlsxBytes } from "../src/utils/reportDocument.ts";
import { readImportWorkbook } from "../src/utils/tabularImport.ts";
import { parseSpreadsheetDateValue } from "../src/utils/dateUtils.ts";
import {
  DEFAULT_WORKSPACE_ID,
  closeSqliteDb,
  ensureEmptyWorkspace,
  getSqliteDb,
  importInventoryCatalogRows,
  insertInventoryItemRow,
  listWorkspaceInventoryRows,
  updateInventoryCatalogRow,
  upsertCurrencyRow,
} from "../server/sqliteDb.ts";
import type { InventoryItemRecord } from "../src/types.ts";

function buildSyntheticCatalog1470(): InventoryItemRecord[] {
  return Array.from({ length: 1470 }, (_, idx) => {
    const seq = idx + 1;
    const hasZeroSelling = idx % 10 === 0;
    const hasMissingPrices = idx % 15 === 1;
    const hasThreeUnits = idx % 3 === 0;
    const hasTwoUnits = idx % 2 === 0 || hasThreeUnits;
    const currencyCode = idx % 5 === 0 ? "USD" : "ريال";
    return {
      id: `item-${seq}`,
      ownerId: DEFAULT_WORKSPACE_ID,
      legacyId: seq,
      name: `صنف اختبار شامل ${seq}`,
      sku: String(seq).padStart(7, "0"),
      unit: "حبة",
      warehouseId: "",
      quantity: 0,
      avgCost: 0,
      ...(hasMissingPrices ? {} : { catalogReferenceCost: idx % 7 === 0 ? 0 : Number((seq * 1.25).toFixed(2)) }),
      ...(hasMissingPrices
        ? { defaultPurchasePrice: null }
        : { defaultPurchasePrice: idx % 11 === 0 ? 0 : Number((seq * 1.5).toFixed(2)) }),
      ...(hasMissingPrices ? {} : { sellingPrice: hasZeroSelling ? 0 : Number((seq * 2).toFixed(2)) }),
      ...(hasTwoUnits
        ? {
            unit2: "باكت",
            count2: 12,
            ...(hasMissingPrices ? {} : { sprice2: hasZeroSelling ? 0 : Number((seq * 23).toFixed(2)) }),
          }
        : {}),
      ...(hasThreeUnits
        ? {
            unit3: "كرتون",
            count3: 6,
            ...(hasMissingPrices ? {} : { sprice3: hasZeroSelling ? 0 : Number((seq * 135).toFixed(2)) }),
          }
        : {}),
      defaultUnit: hasThreeUnits ? 3 : hasTwoUnits ? 2 : 1,
      currencyCode,
      isActive: idx % 13 !== 0,
      minThreshold: idx % 4,
      ...(idx % 3 === 0 ? { expiryDate: "2026-01-26" } : {}),
    };
  });
}

test("1,470 catalog rows survive round-trip in XLSX and legacy XLS without unintended field changes", async () => {
  const catalog = buildSyntheticCatalog1470();
  assert.equal(catalog.length, 1470);

  // 1) Export via NASQO reportXlsxBytes (.xlsx)
  const xlsxBytes = await reportXlsxBytes({
    title: "ملف الأصناف",
    kind: "catalog",
    scope: {},
    columns: ["الرقم", "الصنف"],
    rows: [],
    totals: [],
    catalogCards: catalog,
  });

  // 2) Export same catalogCardRows into legacy BIFF8 .xls
  const xlsBook = XLSX.utils.book_new();
  const aoa = catalogCardRows(catalog);
  const xlsSheet = XLSX.utils.aoa_to_sheet(aoa);
  for (let r = 1; r < aoa.length; r++) {
    for (const c of [0, 2, 16]) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = xlsSheet[addr];
      if (cell && cell.v !== undefined && cell.v !== "") {
        cell.t = "s";
        cell.v = String(cell.v);
        cell.z = "@";
      }
    }
  }
  XLSX.utils.book_append_sheet(xlsBook, xlsSheet, "بطاقات الأصناف");
  const xlsBytes = new Uint8Array(XLSX.write(xlsBook, { type: "buffer", bookType: "xls" }));

  for (const [label, bytes] of [
    ["xlsx", xlsxBytes],
    ["xls", xlsBytes],
  ] as const) {
    const parsed = parseItemsSpreadsheetBytes(bytes);
    assert.equal(parsed.sheetName, "بطاقات الأصناف", label);
    assert.equal(parsed.items.length, 1470, `${label} count`);

    for (let i = 0; i < catalog.length; i++) {
      const orig = catalog[i];
      const roundTripped = parsed.items[i];
      assert.equal(roundTripped.legacyId, orig.legacyId, `${label} legacyId row ${i}`);
      assert.equal(roundTripped.name, orig.name, `${label} name row ${i}`);
      assert.equal(roundTripped.sku, orig.sku, `${label} sku row ${i}`);
      assert.equal(roundTripped.unit, orig.unit, `${label} unit row ${i}`);
      assert.equal(roundTripped.currencyCode, orig.currencyCode, `${label} currency row ${i}`);
      assert.equal(roundTripped.isActive, orig.isActive, `${label} isActive row ${i}`);
      assert.equal(roundTripped.defaultUnit, orig.defaultUnit, `${label} defaultUnit row ${i}`);
      assert.equal(roundTripped.expiryDate, orig.expiryDate, `${label} expiry row ${i}`);
      assert.equal(roundTripped.catalogReferenceCost, orig.catalogReferenceCost, `${label} refCost row ${i}`);
      assert.equal(
        roundTripped.defaultPurchasePrice,
        orig.defaultPurchasePrice === null ? undefined : orig.defaultPurchasePrice,
        `${label} defaultPurchasePrice row ${i}`,
      );
      assert.equal(roundTripped.sellingPrice, orig.sellingPrice, `${label} sellingPrice row ${i}`);
      assert.equal(roundTripped.unit2, orig.unit2, `${label} unit2 row ${i}`);
      assert.equal(roundTripped.count2, orig.count2, `${label} count2 row ${i}`);
      assert.equal(roundTripped.sprice2, orig.sprice2, `${label} sprice2 row ${i}`);
      assert.equal(roundTripped.unit3, orig.unit3, `${label} unit3 row ${i}`);
      assert.equal(roundTripped.count3, orig.count3, `${label} count3 row ${i}`);
      assert.equal(roundTripped.sprice3, orig.sprice3, `${label} sprice3 row ${i}`);
    }
  }
});

test("date parser handles Excel dates, serial numbers, ISO dates, and Arabic timestamps", () => {
  assert.equal(parseSpreadsheetDateValue(new Date(Date.UTC(2026, 0, 26))).iso, "2026-01-26");
  assert.equal(parseSpreadsheetDateValue(new Date(Date.UTC(2026, 0, 26, 0, 0, 52))).iso, "2026-01-26");
  assert.equal(parseSpreadsheetDateValue(46048).iso, "2026-01-26");
  assert.equal(parseSpreadsheetDateValue("2026-01-26").iso, "2026-01-26");
  assert.equal(parseSpreadsheetDateValue("26/01/2026 12:00:00 ص").iso, "2026-01-26");
  assert.equal(parseSpreadsheetDateValue("\u200F٢٦/٠١/٢٠٢٦ ١٢:٠٠:٠٠ م").iso, "2026-01-26");
  assert.equal(parseSpreadsheetDateValue("31/02/2026").isInvalid, true);
  assert.equal(parseSpreadsheetDateValue(60).isInvalid, true);

  // Embedded in XLSX + XLS sheet
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["تاريخ الانتهاء"]]), "مقدمة");
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["اسم الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "تاريخ الانتهاء"],
      ["صنف 1", "001", "حبة", 10, 15, "26/01/2026 12:00:00 ص"],
      ["صنف 2", "002", "حبة", 0, 0, 46048],
      ["صنف 3", "003", "حبة", "", "", new Date(Date.UTC(2026, 0, 26))],
    ]),
    "قائمة الأصناف",
  );
  assert.equal(preferredItemsSheet(book), "قائمة الأصناف");
  const bytes = new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
  const parsed = parseItemsSpreadsheetBytes(bytes);
  assert.equal(parsed.sheetName, "قائمة الأصناف");
  assert.equal(parsed.items[0].expiryDate, "2026-01-26");
  assert.equal(parsed.items[1].expiryDate, "2026-01-26");
  assert.equal(parsed.items[1].catalogReferenceCost, 0);
  assert.equal(parsed.items[1].sellingPrice, 0);
  assert.equal(parsed.items[2].expiryDate, "2026-01-26");
  assert.equal(parsed.items[2].catalogReferenceCost, undefined);
  assert.equal(parsed.items[2].sellingPrice, undefined);
});

test("non-stopping analyzer reports all row errors, distinguishes conflicts/duplicates, and maps missing units without inventing factors", () => {
  const existing: InventoryItemRecord[] = [
    {
      id: "inv-existing-1",
      ownerId: DEFAULT_WORKSPACE_ID,
      legacyId: 500,
      name: "صنف مسجل مسبقا",
      sku: "EX-500",
      unit: "حبة",
      warehouseId: "",
      quantity: 0,
      avgCost: 0,
    },
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["رقم الصنف", "اسم الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "الوحدة 2", "count2", "سعر البيع 2", "تاريخ الانتهاء"],
      [1, "صنف سليم صفر", "0010", "حبة", 0, 0, "", "", "", "26/01/2026 12:00:00 ص"],
      [500, "صنف مسجل مسبقا", "EX-500", "حبة", 10, 20, "", "", "", ""],
      [1, "صنف برقم مكرر", "0011", "حبة", 10, 15, "", "", "", ""],
      [2, "صنف بباركود مكرر", "0010", "حبة", 10, 15, "", "", "", ""],
      [3, "صنف بتاريخ خاطئ", "0012", "حبة", 10, 15, "", "", "", "31/02/2026"],
      [4, "صنف بوحدة بلا معامل", "0013", "حبة", 10, 15, "كرتون", "", 150, ""],
      [5, "صنف بمعامل مشبوه", "0014", "حبة", 10, 25, "علبة", 1, 30, ""],
      [6, "صنف بسعر وحدة أقل من الأساسية", "0015", "حبة", 10, 25, "شد", 12, 20, ""],
      [7, "صنف بسعر سالب", "0016", "حبة", -5, 10, "", "", "", ""],
    ]),
    "بطاقات الأصناف",
  );

  const analysis = analyzeItemsWorkbook(book, "ريال", { existingItems: existing });
  assert.equal(analysis.totalRows, 9);
  assert.equal(analysis.newItemsCount, 3); // row 1 + two warning-only rows
  assert.equal(analysis.existingItemsCount, 1);
  assert.ok(analysis.duplicateIdCount >= 1);
  assert.ok(analysis.duplicateBarcodeCount >= 1);
  assert.ok(analysis.conflictCount >= 2);
  assert.equal(analysis.invalidDateCount, 1);
  assert.equal(analysis.missingUnitConversionCount, 1);
  assert.equal(analysis.suspiciousUnitCount, 2); // count2=1 + (count2>1 && sprice2<selling)
  assert.equal(analysis.invalidPriceCount, 1);
  assert.ok(analysis.errorCount >= 5);

  // parseItemsWorkbook throws without invented defaults
  assert.throws(() => parseItemsWorkbook(book));

  // Verify authorized bulk mapping resolves missing unit conversion for matching pair
  const pairKey = normalizeUnitPairKey(2, "حبة", "كرتون");
  const mappedAnalysis = analyzeItemsWorkbook(book, "ريال", {
    existingItems: existing,
    bulkUnitMappings: { [pairKey]: 24 },
  });
  assert.equal(mappedAnalysis.missingUnitConversionCount, 0);
  const mappedRow = mappedAnalysis.rows.find((r) => r.rowNumber === 7);
  assert.equal(mappedRow?.item?.count2, 24);
});

test("SQLite catalog CRUD & 1,470-row import preserve 0 vs null prices and post zero stock or journal entries", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-1470-"));
  t.after(() => {
    closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  });
  const dbPath = join(dir, "isolated.sqlite");
  const db = getSqliteDb(dbPath);
  ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);
  upsertCurrencyRow(db, DEFAULT_WORKSPACE_ID, { name: "USD", symbol: "$", ratePrimary: 530, rateSecondary: 530 });

  // Create item with zero price and unset price check, then edit & search
  const created = insertInventoryItemRow(db, DEFAULT_WORKSPACE_ID, {
    name: "صنف سعر صفر",
    sku: "000999",
    unit: "حبة",
    quantity: 0,
    avgCost: 0,
    defaultPurchasePrice: 0,
    sellingPrice: 0,
    unit2: "شد",
    count2: 6,
    sprice2: 0,
    expiryDate: "2026-01-26",
  });
  assert.equal(created.defaultPurchasePrice, 0);
  assert.equal(created.sellingPrice, 0);
  assert.equal(created.sprice2, 0);
  assert.equal(created.avgCost, 0);
  assert.equal(created.quantity, 0);

  const updated = updateInventoryCatalogRow(db, DEFAULT_WORKSPACE_ID, created.id, {
    name: "صنف سعر صفر معدل",
    sku: "000999",
    unit: "حبة",
    defaultPurchasePrice: null,
    sellingPrice: 12.5,
    unit2: "شد",
    count2: 6,
    sprice2: 70,
  });
  assert.equal(updated.defaultPurchasePrice, null);
  assert.equal(updated.sellingPrice, 12.5);
  assert.equal(updated.sprice2, 70);

  // Import 1,470 exported rows into isolated DB (adding 1,470 new records)
  const catalog = buildSyntheticCatalog1470();
  const bytes = await reportXlsxBytes({
    title: "ملف الأصناف",
    kind: "catalog",
    scope: {},
    columns: [],
    rows: [],
    totals: [],
    catalogCards: catalog,
  });
  const parsed = parseItemsSpreadsheetBytes(bytes);
  const res1 = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, parsed.items, { mode: "skip" });
  assert.equal(res1.inserted, 1470);
  assert.equal(res1.skipped, 0);

  // Re-import the exact same 1,470 rows -> skip all without overwriting
  const res2 = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, parsed.items, { mode: "skip" });
  assert.equal(res2.inserted, 0);
  assert.equal(res2.skipped, 1470);

  const rows = listWorkspaceInventoryRows(db, DEFAULT_WORKSPACE_ID);
  assert.equal(rows.length, 1471);
  const zeroRow = rows.find((r) => r.name === "صنف اختبار شامل 1");
  assert.equal(zeroRow?.sellingPrice, 0);
  assert.equal(zeroRow?.sprice2, 0);
  assert.equal(zeroRow?.defaultPurchasePrice, 0);
  const missingRow = rows.find((r) => r.name === "صنف اختبار شامل 2");
  assert.equal(missingRow?.sellingPrice, undefined);
  assert.equal(missingRow?.defaultPurchasePrice, null);

  const journalCount = (db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id = ?").get(DEFAULT_WORKSPACE_ID) as { n: number }).n;
  const ledgerCount = (db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE workspace_id = ?").get(DEFAULT_WORKSPACE_ID) as { n: number }).n;
  const nonzeroStockCount = (db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE workspace_id = ? AND (quantity <> 0 OR avg_cost <> 0 OR warehouse_id IS NOT NULL OR quantity_unverified <> 0)").get(DEFAULT_WORKSPACE_ID) as { n: number }).n;
  assert.equal(journalCount, 0);
  assert.equal(ledgerCount, 0);
  assert.equal(nonzeroStockCount, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("original 13-column template (A-M, repeated headers, LMT Excel dates, leading-zero hyphen barcodes, 839 blank rows) parses cleanly and requires explicit currency", async () => {
  const sampleSkus = [
    "001-3099", "001-31004", "001-31010", "001-31022", "001-31035",
    "001-31036", "001-31039", "001-31050", "001-31051", "001-31052",
  ];
  const lmtDates = sampleSkus.map((_, idx) => new Date(Date.UTC(2024, 11, 19 + idx, 20, 59, 8)));

  const rows: unknown[][] = [
    [...CATALOG_IMPORT_TEMPLATE_HEADERS],
    ...sampleSkus.map((sku, idx) => [
      `منتج ${idx + 1}`,
      sku,
      "حبة",
      (idx + 1) * 1000,
      (idx + 1) * 1000 + 500,
      "درزن",
      6,
      9000,
      "كرتون",
      2,
      18000,
      1,
      lmtDates[idx],
    ]),
  ];
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  // Simulate Excel formatting-only empty rows extending !ref to A1:M850
  sheet["!ref"] = "A1:M850";
  XLSX.utils.book_append_sheet(book, sheet, "Sheet1");
  const templateBytes = new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));

  const verifyTemplateBook = (targetBytes: Uint8Array, label: string) => {
    const wb = readImportWorkbook(targetBytes);
    // Missing currency column + empty currency -> blocks import while previewing all 10 sample rows
    const noCurrAnalysis = analyzeItemsWorkbook(wb, "", { requireExplicitCurrency: true });
    assert.equal(noCurrAnalysis.hasCurrencyColumn, false, label);
    assert.equal(noCurrAnalysis.totalRows, 10, `${label} ignores trailing empty formatted rows`);
    assert.equal(noCurrAnalysis.rows.length, 10, label);
    assert.equal(noCurrAnalysis.errorCount, 1, label);
    assert.match(noCurrAnalysis.issues[0].message, /عمود العملة/, label);
    assert.throws(() => parseItemsWorkbook(wb, "", { requireExplicitCurrency: true }), /عمود العملة/);

    // Explicit currency chosen -> all 10 sample rows parse cleanly
    const withCurr = analyzeItemsWorkbook(wb, "ريال", { requireExplicitCurrency: true });
    assert.equal(withCurr.errorCount, 0, label);
    assert.equal(withCurr.totalRows, 10, label);
    assert.equal(withCurr.validItems.length, 10, label);

    for (let i = 0; i < 10; i++) {
      const item = withCurr.validItems[i];
      assert.equal(item.name, `منتج ${i + 1}`, `${label} name ${i}`);
      assert.equal(item.sku, sampleSkus[i], `${label} sku ${i}`);
      assert.equal(item.unit, "حبة", `${label} unit ${i}`);
      assert.equal(item.catalogReferenceCost, (i + 1) * 1000, `${label} cost ${i}`);
      assert.equal(item.sellingPrice, (i + 1) * 1000 + 500, `${label} sp1 ${i}`);
      assert.equal(item.unit2, "درزن", `${label} unit2 ${i}`);
      assert.equal(item.count2, 6, `${label} count2 ${i}`);
      assert.equal(item.sprice2, 9000, `${label} sprice2 ${i}`);
      assert.equal(item.unit3, "كرتون", `${label} unit3 ${i}`);
      assert.equal(item.count3, 2, `${label} count3 ${i}`);
      assert.equal(item.sprice3, 18000, `${label} sprice3 ${i}`);
      assert.equal(item.defaultUnit, 1, `${label} defaultUnit ${i}`);
      assert.equal(item.currencyCode, "ريال", `${label} currency ${i}`);
      assert.equal(item.expiryDate, `2024-12-${String(20 + i).padStart(2, "0")}`, `${label} expiry ${i}`);
    }
  };

  verifyTemplateBook(templateBytes, "synthetic-850");

  // Also test directly against the actual supplied file in scratch when present (read-only)
  const suppliedPath = "/home/helal/.gemini/antigravity/brain/10832249-5f9b-4581-a177-c399312ecf52/scratch/supplied_catalog.xls";
  if (existsSync(suppliedPath)) {
    verifyTemplateBook(new Uint8Array(readFileSync(suppliedPath)), "supplied-google-sheet");
  }

  // Verify downloadable NASQO 13-column template round-trips sample rows & 1,470 catalog rows
  const starterBytes = await buildCatalogImportTemplateXlsxBytes();
  const starterParsed = parseItemsSpreadsheetBytes(starterBytes, "ريال");
  assert.equal(starterParsed.items.length, 1);
  assert.equal(starterParsed.items[0].sku, "001-3099");
  assert.equal(starterParsed.items[0].unit2, "درزن");
  assert.equal(starterParsed.items[0].count2, 6);
  assert.equal(starterParsed.items[0].sprice2, 9000);
  assert.equal(starterParsed.items[0].unit3, "كرتون");
  assert.equal(starterParsed.items[0].count3, 2);
  assert.equal(starterParsed.items[0].sprice3, 18000);
  assert.equal(starterParsed.items[0].expiryDate, "2024-12-20");

  const fullCatalog = buildSyntheticCatalog1470();
  const fullTemplateBytes = await buildCatalogImportTemplateXlsxBytes(fullCatalog);
  const fullTemplateParsed = parseItemsSpreadsheetBytes(fullTemplateBytes, "ريال");
  assert.equal(fullTemplateParsed.items.length, 1470);
  assert.equal(fullTemplateParsed.items[0].sku, "0000001");
  assert.equal(fullTemplateParsed.items[0].count2, 12);
  assert.equal(fullTemplateParsed.items[0].count3, 6);
  assert.equal(fullTemplateParsed.items[0].defaultUnit, 3);
  assert.equal(fullTemplateParsed.items[0].expiryDate, "2026-01-26");
});

test("legacy الاصناف.xls (1,472 rows = 1,470 valid + 2 corrupt rows 892 & 1321) validates, maps bulk units, persists in isolated SQLite, and round-trips", async (t) => {
  const xlsPath = "/home/helal/.gemini/antigravity/brain/10832249-5f9b-4581-a177-c399312ecf52/.user_uploaded/media_1797445221935_9ffc5376.xls";
  if (!existsSync(xlsPath)) {
    t.skip("Uploaded الاصناف.xls not present in scratch");
    return;
  }

  const bytes = new Uint8Array(readFileSync(xlsPath));
  const book = readImportWorkbook(bytes);

  // 1) Initial unmapped analysis: 1,472 data rows, 0 duplicate IDs/barcodes, 3 redundant حبة/حبة warnings, 2 corrupt rows (892, 1321)
  const initial = analyzeItemsWorkbook(book, "ريال");
  assert.equal(initial.sheetName, "الاصناف");
  assert.equal(initial.hasCurrencyColumn, true);
  assert.equal(initial.totalRows, 1472);
  assert.equal(initial.duplicateIdCount, 0);
  assert.equal(initial.duplicateBarcodeCount, 0);
  assert.equal(initial.invalidDateCount, 0);
  assert.equal(initial.invalidPriceCount, 0);
  assert.equal(initial.suspiciousUnitCount, 3);
  const redundantRows = initial.issues.filter((i) => i.category === "suspicious_unit_conversion").map((i) => i.rowNumber);
  assert.deepEqual(redundantRows, [87, 973, 1261]);

  // 2) Authorized bulk unit mappings resolve all valid multi-unit rows leaving strictly rows 892 & 1321 as corrupt
  const bulkUnitMappings: Record<string, number> = {
    [normalizeUnitPairKey(2, "حبة", "درزن")]: 6,
    [normalizeUnitPairKey(3, "درزن", "كرتون")]: 2,
    [normalizeUnitPairKey(2, "باكت", "درزن")]: 12,
    [normalizeUnitPairKey(2, "حبة", "باكت")]: 200,
  };
  const mapped = analyzeItemsWorkbook(book, "ريال", { bulkUnitMappings });
  const errorRows = [...new Set(mapped.issues.filter((i) => i.severity === "error").map((i) => i.rowNumber))];
  assert.deepEqual(errorRows, [892, 1321]);
  assert.equal(mapped.validItems.length, 1470);
  assert.equal(mapped.newItemsCount, 1470);

  // 3) Insert all 1,470 valid items into isolated temp SQLite DB & verify create-only + zero stock/journal
  const dir = mkdtempSync(join(tmpdir(), "nasqo-legacy-1470-"));
  t.after(() => {
    closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  });
  const db = getSqliteDb(join(dir, "legacy-roundtrip.sqlite"));
  ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);

  const firstImport = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, mapped.validItems, { mode: "skip" });
  assert.equal(firstImport.inserted, 1470);
  assert.equal(firstImport.skipped, 0);

  const repeatImport = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, mapped.validItems, { mode: "skip" });
  assert.equal(repeatImport.inserted, 0);
  assert.equal(repeatImport.skipped, 1470);

  const stored = listWorkspaceInventoryRows(db, DEFAULT_WORKSPACE_ID);
  assert.equal(stored.length, 1470);

  // Verify the two distinct barcoded items sharing the name "توصيلة تايب سي" survived without collapsing
  const usbItems = stored.filter((i) => i.name === "توصيلة تايب سي");
  assert.equal(usbItems.length, 2);
  assert.deepEqual(usbItems.map((i) => i.sku).sort(), ["772903423503", "952903423041"]);

  // Re-analyzing against stored items marks all 1,470 valid rows as existing (no false conflict)
  const againstExisting = analyzeItemsWorkbook(book, "ريال", { existingItems: stored, bulkUnitMappings });
  assert.equal(againstExisting.existingItemsCount, 1470);
  assert.equal(againstExisting.conflictCount, 0);

  // 4) Full XLSX round-trip via both NASQO reportXlsxBytes and 13-column template export
  const fullReportBytes = await reportXlsxBytes({
    title: "ملف الأصناف",
    kind: "catalog",
    scope: {},
    columns: [],
    rows: [],
    totals: [],
    catalogCards: stored,
  });
  const parsedReport = parseItemsSpreadsheetBytes(fullReportBytes, "ريال");
  assert.equal(parsedReport.sheetName, "بطاقات الأصناف");
  assert.equal(parsedReport.items.length, 1470);

  const tplBytes = await buildCatalogImportTemplateXlsxBytes(stored);
  const parsedTpl = parseItemsSpreadsheetBytes(tplBytes, "ريال");
  assert.equal(parsedTpl.items.length, 1470);

  for (let i = 0; i < stored.length; i++) {
    const orig = stored[i];
    const rt = parsedReport.items[i];
    assert.equal(rt.legacyId, orig.legacyId, `legacyId ${i}`);
    assert.equal(rt.name, orig.name, `name ${i}`);
    assert.equal(rt.sku ?? "", orig.sku ?? "", `sku ${i}`);
    assert.equal(rt.unit, orig.unit, `unit ${i}`);
    assert.equal(rt.catalogReferenceCost, orig.catalogReferenceCost, `refCost ${i}`);
    assert.equal(rt.sellingPrice, orig.sellingPrice, `sellingPrice ${i}`);
    assert.equal(rt.unit2 ?? "", orig.unit2 ?? "", `unit2 ${i}`);
    assert.equal(rt.count2, orig.count2, `count2 ${i}`);
    assert.equal(rt.sprice2, orig.sprice2, `sprice2 ${i}`);
    assert.equal(rt.unit3 ?? "", orig.unit3 ?? "", `unit3 ${i}`);
    assert.equal(rt.count3, orig.count3, `count3 ${i}`);
    assert.equal(rt.sprice3, orig.sprice3, `sprice3 ${i}`);
    assert.equal(rt.defaultUnit, orig.defaultUnit, `defaultUnit ${i}`);
    assert.equal(rt.currencyCode, orig.currencyCode, `currencyCode ${i}`);
    assert.equal(rt.isActive, orig.isActive, `isActive ${i}`);
  }

  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id = ?").get(DEFAULT_WORKSPACE_ID) as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE workspace_id = ?").get(DEFAULT_WORKSPACE_ID) as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE workspace_id = ? AND (quantity <> 0 OR avg_cost <> 0 OR warehouse_id IS NOT NULL OR quantity_unverified <> 0)").get(DEFAULT_WORKSPACE_ID) as { n: number }).n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
