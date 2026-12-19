import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as XLSX from "xlsx";
import {
  analyzeItemsWorkbook,
  normalizeUnitPairKey,
  parseItemsSpreadsheetBytes,
  type ImportRowOverride,
} from "../src/utils/importItemsFile.ts";
import {
  buildCatalogImportTemplateXlsxBytes,
  buildRejectedCatalogRowsXlsxBytes,
} from "../src/utils/catalogWorkbook.ts";
import { reportXlsxBytes } from "../src/utils/reportDocument.ts";
import { readImportWorkbook, workbookRows } from "../src/utils/tabularImport.ts";
import {
  DEFAULT_WORKSPACE_ID,
  closeSqliteDb,
  ensureEmptyWorkspace,
  getSqliteDb,
  importInventoryCatalogRows,
  listWorkspaceInventoryRows,
  upsertCurrencyRow,
} from "../server/sqliteDb.ts";

function buildSynthetic412XlsBytes(): Uint8Array {
  const rows: unknown[][] = [
    ["", "", "الاصناف", "", "", "", "", "", "", "", "", "", ""],
    ["الرقم", "الباركود", "اسم الصنف", "الوحدة1", "التكلفة", "سعر البيع1", "الوحدة2", "سعر البيع2", "الوحدة3", "سعر البيع3", "العملة", "الحالة", "الوحدة الافتراضية"],
  ];
  for (let i = 1; i <= 1472; i++) {
    const rowNumber = i + 2; // 1-based sheet row (rows 3..1474)
    let unit1 = "حبة";
    let unit2 = "";
    let sprice2: string | number = "0";
    let unit3 = "";
    let sprice3: string | number = "0";
    let purchase = 1000;
    let sell1 = 1500;
    let defaultUnit = "حبة";

    if (rowNumber >= 6 && rowNumber <= 15) {
      // 10 rows with unit2="درزن" AND unit3="كرتون" -> 20 errors
      unit2 = "درزن";
      sprice2 = 9000;
      unit3 = "كرتون";
      sprice3 = 18000;
    } else if (rowNumber === 75) {
      // 1 row باكت -> درزن
      unit1 = "باكت";
      defaultUnit = "باكت";
      unit2 = "درزن";
      sprice2 = 12000;
    } else if (rowNumber === 1467) {
      // 1 row حبة -> باكت
      unit2 = "باكت";
      sprice2 = 24000;
    } else if (rowNumber === 87 || rowNumber === 973 || rowNumber === 1261) {
      // 3 warning-only rows with unit2 == unit1 & sprice2=0
      unit2 = "حبة";
      sprice2 = 0;
    } else if (rowNumber === 892) {
      // Corrupt row 892: unit3 without unit2 (2 errors: contradictory_unit + missing_count3)
      unit1 = "علبة";
      defaultUnit = "علبة";
      purchase = 1500;
      sell1 = 2500;
      unit2 = "";
      sprice2 = 0;
      unit3 = "كرتون";
      sprice3 = 0;
    } else if (rowNumber === 1321) {
      // Corrupt row 1321: sprice2=33000 & unit3="124000" without unit2 (3 errors)
      purchase = 31000;
      sell1 = 33000;
      unit2 = "";
      sprice2 = 33000;
      unit3 = "124000";
      sprice3 = 0;
    } else if (i <= 385 + 10 + 1 + 1 + 2 && rows.length < 1474) {
      // Fill remaining multi-unit rows to reach exact 395 (حبة -> درزن)
    }

    rows.push([
      String(i),
      `${i}290342${String(i).padStart(4, "0")}`,
      `صنف مرجعي ${i}`,
      unit1,
      String(purchase),
      String(sell1),
      unit2,
      String(sprice2),
      unit3,
      String(sprice3),
      "ريال",
      "نشط",
      defaultUnit,
    ]);
  }
  // Adjust rows so exactly 395 rows have حبة -> درزن (10 rows 6..15 + 385 additional rows)
  let countHabaDozen = 10;
  for (let idx = 2; idx < rows.length && countHabaDozen < 395; idx++) {
    const rn = idx + 1;
    if (
      (rn >= 6 && rn <= 15) ||
      rn === 75 ||
      rn === 1467 ||
      rn === 87 ||
      rn === 973 ||
      rn === 1261 ||
      rn === 892 ||
      rn === 1321
    ) {
      continue;
    }
    rows[idx][6] = "درزن";
    rows[idx][7] = "9000";
    countHabaDozen += 1;
  }

  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(book, sheet, "الاصناف");
  return new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xls" }));
}

function assert412Classification(bytes: Uint8Array, label: string) {
  const book = readImportWorkbook(bytes);
  const analysis = analyzeItemsWorkbook(book, "ريال", { knownCurrencies: ["ريال"] });

  assert.equal(analysis.totalRows, 1472, `${label} totalRows`);
  assert.equal(analysis.newItemsCount, 1073, `${label} newItemsCount`);
  assert.equal(analysis.existingItemsCount, 0, `${label} existingItemsCount`);
  assert.equal(analysis.invalidRowsCount, 399, `${label} invalidRowsCount`);
  assert.equal(
    analysis.totalRows,
    analysis.newItemsCount + analysis.existingItemsCount + analysis.invalidRowsCount,
    `${label} row reconciliation`,
  );
  assert.equal(analysis.errorCount, 412, `${label} errorCount`);
  assert.equal(analysis.warningCount, 3, `${label} warningCount`);
  assert.equal(analysis.missingUnitConversionCount, 412, `${label} missingUnitConversionCount`);
  assert.equal(analysis.duplicateIdCount, 0, `${label} duplicateIdCount`);
  assert.equal(analysis.duplicateBarcodeCount, 0, `${label} duplicateBarcodeCount`);

  // unitGroups must contain ONLY the 4 real unit pairs (never corrupt rows 892 / 1321)
  assert.deepEqual(
    analysis.unitGroups.map((g) => g.key).sort(),
    [
      normalizeUnitPairKey(2, "باكت", "درزن"),
      normalizeUnitPairKey(2, "حبة", "باكت"),
      normalizeUnitPairKey(2, "حبة", "درزن"),
      normalizeUnitPairKey(3, "درزن", "كرتون"),
    ].sort(),
    `${label} unitGroups`,
  );

  for (const iss of analysis.issues) {
    assert.ok(iss.field.length > 0, "issue has field name");
    assert.ok((iss.rejectedValueDisplay ?? "").length > 0, "issue has rejected value display");
    assert.ok((iss.guidance ?? "").length > 0, "issue has actionable guidance");
  }

  return { book, analysis };
}

test("classifies all 412 errors across 399 rows, maps bulk units to 1,470 valid + 2 corrupt, exports rejected rows, and completes 2-transaction recovery (1,472 total) with zero side effects", async (t) => {
  const syntheticBytes = buildSynthetic412XlsBytes();
  const realPath =
    "/home/helal/.gemini/antigravity/brain/10832249-5f9b-4581-a177-c399312ecf52/.user_uploaded/media_1797445221935_9ffc5376.xls";

  const targets: Array<[string, Uint8Array]> = [["synthetic-412", syntheticBytes]];
  if (existsSync(realPath)) {
    targets.push(["actual-الاصناف.xls", new Uint8Array(readFileSync(realPath))]);
  }

  for (const [label, bytes] of targets) {
    const { book, analysis } = assert412Classification(bytes, label);
    assert.equal(analysis.bulkIssueGroups.length, 1, `${label} bulkIssueGroups`);
    assert.equal(analysis.bulkIssueGroups[0].fixKind, "collapse_orphan_extra_units");
    assert.deepEqual(analysis.bulkIssueGroups[0].affectedRows, [892, 1321]);

    // Step 1: Bulk unit conversion mapping -> leaves strictly 2 invalid rows (892 & 1321) and 1,470 valid rows
    const bulkUnitMappings = {
      [normalizeUnitPairKey(2, "حبة", "درزن")]: 6,
      [normalizeUnitPairKey(3, "درزن", "كرتون")]: 2,
      [normalizeUnitPairKey(2, "باكت", "درزن")]: 12,
      [normalizeUnitPairKey(2, "حبة", "باكت")]: 200,
    };
    const afterUnits = analyzeItemsWorkbook(book, "ريال", {
      knownCurrencies: ["ريال"],
      bulkUnitMappings,
    });
    assert.equal(afterUnits.totalRows, 1472, `${label} afterUnits totalRows`);
    assert.equal(afterUnits.newItemsCount, 1470, `${label} afterUnits newItemsCount`);
    assert.equal(afterUnits.invalidRowsCount, 2, `${label} afterUnits invalidRowsCount`);
    assert.equal(afterUnits.errorCount, 5, `${label} afterUnits errorCount`);
    assert.deepEqual(
      afterUnits.rows.filter((r) => r.status === "error").map((r) => r.rowNumber),
      [892, 1321],
      `${label} rejected row numbers`,
    );

    // Step 2: Export rejected rows XLSX and inspect both sheets
    const rejectedBytes = await buildRejectedCatalogRowsXlsxBytes(afterUnits);
    const rejectedBook = readImportWorkbook(rejectedBytes);
    assert.deepEqual(rejectedBook.SheetNames, ["بطاقات الأصناف", "تفاصيل الأخطاء"]);
    const detailSheet = workbookRows(rejectedBook, "تفاصيل الأخطاء");
    assert.equal(detailSheet.rows.length, 6, `${label} 1 header + 5 error detail rows`);
    const reanalyzedRejected = analyzeItemsWorkbook(rejectedBook, "ريال", { knownCurrencies: ["ريال"] });
    assert.equal(reanalyzedRejected.totalRows, 2);
    assert.equal(reanalyzedRejected.invalidRowsCount, 2);

    // Step 3: Isolated SQLite Transaction #1 (authorized valid-only batch of 1,470 rows)
    const dir = mkdtempSync(join(tmpdir(), "nasqo-recovery-412-"));
    try {
      const db = getSqliteDb(join(dir, "recovery.sqlite"));
      ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);

      const tx1 = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, afterUnits.validItems, { mode: "skip" });
      assert.equal(tx1.inserted, 1470);
      assert.equal(tx1.skipped, 0);

      const storedAfterTx1 = listWorkspaceInventoryRows(db, DEFAULT_WORKSPACE_ID);
      assert.equal(storedAfterTx1.length, 1470);

      // Step 4: Inline-fix rows 892 & 1321, revalidate automatically against existing 1,470 items
      const rowOverrides: Record<number, ImportRowOverride> = {
        // Row 892: move unit3 ("كرتون") -> unit2 with count2=12
        892: { unit2: "كرتون", count2: "12", unit3: "", count3: "", sprice3: "" },
        // Row 1321: collapse corrupt extra units to base unit only
        1321: { unit2: "", count2: "", sprice2: "", unit3: "", count3: "", sprice3: "", defaultUnit: "1" },
      };
      const recovered = analyzeItemsWorkbook(book, "ريال", {
        existingItems: storedAfterTx1,
        bulkUnitMappings,
        rowOverrides,
        knownCurrencies: ["ريال"],
      });
      assert.equal(recovered.invalidRowsCount, 0, `${label} recovered invalidRowsCount`);
      assert.equal(recovered.errorCount, 0, `${label} recovered errorCount`);
      assert.equal(recovered.existingItemsCount, 1470, `${label} existing preserved`);
      assert.equal(recovered.newItemsCount, 2, `${label} only 2 recovered rows are new`);
      assert.equal(recovered.validItems.length, 2);

      // Step 5: Isolated SQLite Transaction #2 (only the 2 recovered rows)
      const tx2 = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, recovered.validItems, { mode: "skip" });
      assert.equal(tx2.inserted, 2);
      assert.equal(tx2.skipped, 0);

      const finalStored = listWorkspaceInventoryRows(db, DEFAULT_WORKSPACE_ID);
      assert.equal(finalStored.length, 1472, `${label} final catalog count 1472`);

      // Verify zero unintended stock/journal/ledger movements and valid SQLite integrity
      assert.equal(
        (db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id = ?").get(DEFAULT_WORKSPACE_ID) as { n: number }).n,
        0,
      );
      assert.equal(
        (db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE workspace_id = ?").get(DEFAULT_WORKSPACE_ID) as { n: number }).n,
        0,
      );
      assert.equal(
        (db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE workspace_id = ? AND (quantity <> 0 OR avg_cost <> 0 OR warehouse_id IS NOT NULL OR quantity_unverified <> 0)").get(DEFAULT_WORKSPACE_ID) as { n: number }).n,
        0,
      );
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal((db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check, "ok");

      // Step 6: NASQO XLSX & template round-trip on full 1,472 recovered items
      const xlsxRoundTrip = await reportXlsxBytes({
        title: "ملف الأصناف",
        kind: "catalog",
        scope: {},
        columns: [],
        rows: [],
        totals: [],
        catalogCards: finalStored,
      });
      assert.equal(parseItemsSpreadsheetBytes(xlsxRoundTrip, "ريال").items.length, 1472);
      const tplBytes = await buildCatalogImportTemplateXlsxBytes(finalStored);
      assert.equal(parseItemsSpreadsheetBytes(tplBytes, "ريال").items.length, 1472);
    } finally {
      closeSqliteDb();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("missing currency detection, contextual currency creation revalidation, duplicate/conflict flags, and bulk corrections work without inventing defaults", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-curr-recovery-"));
  t.after(() => {
    closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  });
  const db = getSqliteDb(join(dir, "curr.sqlite"));
  ensureEmptyWorkspace(db, DEFAULT_WORKSPACE_ID);

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["رقم الصنف", "اسم الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "العملة", "الحالة", "الكمية", "تاريخ الانتهاء"],
      [1, "صنف بعملة مفقودة", "1001", "حبة", 10, 15, "درهم", "نشط", "", "2027-05-01"],
      [2, "صنف بكمية وحالة خاطئة", "1002", "حبة", 10, 15, "درهم", "معلق", "5", "31/02/2026"],
      [2, "صنف متضارب الرقم", "1003", "حبة", 10, 15, "ريال", "نشط", "", ""],
    ]),
    "بطاقات الأصناف",
  );

  const initial = analyzeItemsWorkbook(book, "ريال", { knownCurrencies: ["ريال"] });
  assert.equal(initial.totalRows, 3);
  assert.equal(initial.invalidRowsCount, 3);
  assert.equal(initial.missingCurrencyCount, 2);
  assert.equal(initial.stockQuantityViolationCount, 1);
  assert.equal(initial.invalidDateCount, 1);
  assert.equal(initial.duplicateIdCount, 1);
  assert.equal(initial.conflictCount, 1);
  assert.ok(initial.rows[2].hasDuplicate);
  assert.ok(initial.rows[2].hasConflict);
  assert.ok(initial.bulkIssueGroups.some((g) => g.fixKind === "create_or_map_currency" && g.rawValue === "درهم"));

  // Android native base-currency restriction reports missing_currency for non-ريال
  const nativeAnalysis = analyzeItemsWorkbook(book, "ريال", {
    knownCurrencies: ["ريال", "درهم"],
    nativeBaseCurrencyOnly: true,
  });
  assert.equal(nativeAnalysis.missingCurrencyCount, 2);
  assert.ok(nativeAnalysis.bulkIssueGroups.some((g) => g.fixKind === "native_base_currency_only"));

  // Contextual quick-create adds "درهم" to workspace currencies + inline/bulk fix resolves remaining issues
  upsertCurrencyRow(db, DEFAULT_WORKSPACE_ID, {
    name: "درهم",
    symbol: "د.إ",
    ratePrimary: 145,
    rateSecondary: 145,
  });

  const fixed = analyzeItemsWorkbook(book, "ريال", {
    knownCurrencies: ["ريال", "درهم"],
    rowOverrides: {
      3: { isActive: "نشط", clearQuantity: true, expiryDate: "2027-06-01" },
      4: { legacyId: "3" },
    },
  });
  assert.equal(fixed.errorCount, 0);
  assert.equal(fixed.invalidRowsCount, 0);
  assert.equal(fixed.newItemsCount, 3);

  const inserted = importInventoryCatalogRows(db, DEFAULT_WORKSPACE_ID, fixed.validItems, { mode: "skip" });
  assert.equal(inserted.inserted, 3);
  assert.equal(listWorkspaceInventoryRows(db, DEFAULT_WORKSPACE_ID).length, 3);
});
