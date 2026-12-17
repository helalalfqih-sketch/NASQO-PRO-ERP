import type { WorkBook } from "xlsx";
import { normalizeArabicSearch } from "../accounting";
import type { CurrencyCode, InventoryItemRecord, OpeningStockImportRow, WarehouseRecord } from "../types";
import { parseSpreadsheetDateValue } from "./dateUtils";
import { catalogItemFamilyId, resolveWarehouseItemBalance } from "./invoiceCatalog";
import { importIdentifier, importNumber, importText, MAX_IMPORT_ROWS, readImportWorkbook, workbookRows } from "./tabularImport";

export const OPENING_STOCK_TEMPLATE_HEADERS = [
  "المخزن",
  "رقم الصنف أو الباركود",
  "اسم الصنف",
  "الوحدة",
  "الكمية الافتتاحية",
  "تكلفة الوحدة",
  "العملة",
  "تاريخ الرصيد الافتتاحي",
] as const;

export type OpeningStockIssueCategory =
  | "missing_warehouse"
  | "unknown_warehouse"
  | "missing_catalog_item"
  | "ambiguous_catalog_item"
  | "inactive_item"
  | "invalid_unit"
  | "invalid_quantity"
  | "invalid_cost"
  | "invalid_currency"
  | "currency_mismatch"
  | "invalid_date"
  | "duplicate_item_warehouse"
  | "existing_balance_conflict";

export type OpeningStockRowAnalysis = {
  rowNumber: number;
  status: "valid" | "error";
  warehouseName: string;
  warehouseId?: string;
  itemCodeOrSku: string;
  itemName: string;
  matchedItemId?: string;
  unit: string;
  unitNum: 1 | 2 | 3;
  baseUnits: number;
  quantity: number;
  unitCost: number;
  baseUnitCost: number;
  lineValue: number;
  currencyCode: string;
  entryDate: string;
  errors: string[];
  parsed?: OpeningStockImportRow;
};

export type OpeningStockImportAnalysis = {
  sheetName: string;
  headerError: string;
  totalRows: number;
  skippedBlankRows: number;
  validRowsCount: number;
  errorCount: number;
  errors: Array<{ rowNumber: number; category: OpeningStockIssueCategory; message: string }>;
  rows: OpeningStockRowAnalysis[];
  validItems: OpeningStockImportRow[];
  reconciliationByCurrency: Array<{ currencyCode: string; rowsCount: number; totalBaseUnits: number; totalValue: number }>;
};

function normHeader(raw: unknown): string {
  return String(raw ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

type OpeningColMap = {
  warehouse?: number;
  itemCode?: number;
  itemName?: number;
  unit?: number;
  quantity?: number;
  unitCost?: number;
  currency?: number;
  entryDate?: number;
};

function detectOpeningColumns(headerRow: unknown[]): OpeningColMap {
  const map: OpeningColMap = {};
  const headers = headerRow.map(normHeader);
  headers.forEach((h, idx) => {
    if (!h) return;
    if (map.warehouse === undefined && (h === "المخزن" || h === "مخزن" || h === "المستودع" || h === "warehouse")) {
      map.warehouse = idx;
      return;
    }
    if (
      map.itemCode === undefined &&
      (h === "رقم الصنف او الباركود" ||
        h === "الباركود" ||
        h === "رقم الصنف" ||
        h === "الكود" ||
        h === "sku" ||
        h === "barcode" ||
        h === "item id")
    ) {
      map.itemCode = idx;
      return;
    }
    if (
      map.itemName === undefined &&
      (h === "اسم الصنف" || h === "الصنف" || h === "الاسم" || h === "item" || h === "item name" || h === "name")
    ) {
      map.itemName = idx;
      return;
    }
    if (map.unit === undefined && (h === "الوحده" || h === "وحده" || h === "unit")) {
      map.unit = idx;
      return;
    }
    if (
      map.quantity === undefined &&
      (h === "الكميه الافتتاحيه" || h === "الكميه" || h === "كميه" || h === "الرصيد الافتتاحي" || h === "quantity" || h === "qty")
    ) {
      map.quantity = idx;
      return;
    }
    if (
      map.unitCost === undefined &&
      (h === "تكلفه الوحده" || h === "التكلفه" || h === "تكلفه" || h === "سعر التكلفه" || h === "unit cost" || h === "cost")
    ) {
      map.unitCost = idx;
      return;
    }
    if (map.currency === undefined && (h === "العمله" || h === "عمله" || h === "currency")) {
      map.currency = idx;
      return;
    }
    if (
      map.entryDate === undefined &&
      (h === "تاريخ الرصيد الافتتاحي" || h === "التاريخ" || h === "تاريخ" || h === "date" || h === "entry date")
    ) {
      map.entryDate = idx;
    }
  });
  return map;
}

export async function buildOpeningStockTemplateXlsxBytes(
  sampleWarehouseName = "المستودع الرئيسي",
  defaultCurrency = "ريال",
): Promise<Uint8Array> {
  const x = await import("xlsx");
  const book = x.utils.book_new();
  const rows: unknown[][] = [
    [...OPENING_STOCK_TEMPLATE_HEADERS],
    [sampleWarehouseName, "SKU-001", "صنف تجريبي", "حبة", 10, 100, defaultCurrency, "2026-01-01"],
  ];
  const sheet = x.utils.aoa_to_sheet(rows);
  sheet["!views"] = [{ RTL: true }];
  sheet["!cols"] = [22, 20, 28, 14, 16, 16, 12, 18].map((wch) => ({ wch }));
  for (let r = 1; r < rows.length; r++) {
    for (const c of [1, 7]) {
      const addr = x.utils.encode_cell({ r, c });
      const cell = sheet[addr];
      if (cell && cell.v !== undefined && cell.v !== "") {
        cell.t = "s";
        cell.v = String(cell.v);
        cell.z = "@";
      }
    }
  }
  x.utils.book_append_sheet(book, sheet, "الأرصدة الافتتاحية");
  return new Uint8Array(x.write(book, { type: "array", bookType: "xlsx", compression: true }));
}

export function analyzeOpeningStockBytes(
  bytes: Uint8Array,
  options: {
    warehouses: readonly WarehouseRecord[];
    inventory: readonly InventoryItemRecord[];
    knownCurrencies: readonly string[];
    defaultCurrency: CurrencyCode;
    defaultDate: string;
    sheetName?: string;
  },
): OpeningStockImportAnalysis {
  return analyzeOpeningStockWorkbook(readImportWorkbook(bytes), options);
}

export function analyzeOpeningStockWorkbook(
  book: WorkBook,
  options: {
    warehouses: readonly WarehouseRecord[];
    inventory: readonly InventoryItemRecord[];
    knownCurrencies: readonly string[];
    defaultCurrency: CurrencyCode;
    defaultDate: string;
    sheetName?: string;
  },
): OpeningStockImportAnalysis {
  const targetSheet =
    options.sheetName ||
    (book.SheetNames.includes("الأرصدة الافتتاحية") ? "الأرصدة الافتتاحية" : book.SheetNames[0]);
  const { rows, sheet, sheetName } = workbookRows(book, targetSheet);
  let headerIndex = -1;
  let map: OpeningColMap = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const detected = detectOpeningColumns(row);
    if (detected.quantity !== undefined && (detected.itemCode !== undefined || detected.itemName !== undefined)) {
      headerIndex = i;
      map = detected;
      break;
    }
  }
  if (headerIndex < 0 || map.warehouse === undefined || map.quantity === undefined || map.unitCost === undefined) {
    return {
      sheetName,
      headerError: "يجب أن يحتوي الملف على أعمدة «المخزن» و«الصنف/الباركود» و«الكمية الافتتاحية» و«تكلفة الوحدة».",
      totalRows: 0,
      skippedBlankRows: 0,
      validRowsCount: 0,
      errorCount: 1,
      errors: [],
      rows: [],
      validItems: [],
      reconciliationByCurrency: [],
    };
  }

  const whByNormName = new Map<string, WarehouseRecord>();
  for (const w of options.warehouses) {
    whByNormName.set(normalizeArabicSearch(w.name), w);
  }

  const masterCards = new Map<string, InventoryItemRecord>();
  const bySku = new Map<string, InventoryItemRecord>();
  const byLegacyId = new Map<string, InventoryItemRecord>();
  const byName = new Map<string, InventoryItemRecord[]>();
  for (const item of options.inventory) {
    const fam = catalogItemFamilyId(item);
    if (!masterCards.has(fam) || item.id === fam) {
      masterCards.set(fam, item.id === fam ? item : masterCards.get(fam) ?? item);
    }
  }
  for (const card of masterCards.values()) {
    const sku = String(card.sku ?? "").trim().toLowerCase();
    if (sku && !bySku.has(sku)) bySku.set(sku, card);
    if (card.legacyId != null) byLegacyId.set(String(card.legacyId), card);
    byLegacyId.set(card.id.toLowerCase(), card);
    const n = normalizeArabicSearch(card.name);
    if (n) {
      const list = byName.get(n);
      if (list) list.push(card);
      else byName.set(n, [card]);
    }
  }

  const knownCurrencySet = new Set(options.knownCurrencies.map((c) => c.trim()).filter(Boolean));
  const seenPair = new Set<string>();
  const analyzed: OpeningStockRowAnalysis[] = [];
  const validItems: OpeningStockImportRow[] = [];
  const errors: OpeningStockImportAnalysis["errors"] = [];
  const totalsByCurrency = new Map<string, { rowsCount: number; totalBaseUnits: number; totalValue: number }>();

  let skippedBlankRows = 0;
  let totalRows = 0;

  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.every((c) => String(c ?? "").trim() === "")) {
      skippedBlankRows++;
      continue;
    }
    const rowNumber = r + 1;
    totalRows++;
    if (totalRows > MAX_IMPORT_ROWS) {
      errors.push({
        rowNumber,
        category: "invalid_quantity",
        message: `تجاوز الملف الحد الأقصى (${MAX_IMPORT_ROWS} صف) للاستيراد في الدفعة الواحدة.`,
      });
      break;
    }

    const rowErrors: string[] = [];
    const pushErr = (category: OpeningStockIssueCategory, message: string) => {
      rowErrors.push(message);
      errors.push({ rowNumber, category, message });
    };

    const warehouseName = importText(row[map.warehouse], "المخزن", rowNumber, 100);
    const matchedWh = warehouseName ? whByNormName.get(normalizeArabicSearch(warehouseName)) : undefined;
    if (!warehouseName) {
      pushErr("missing_warehouse", `الصف ${rowNumber}: اسم المخزن مطلوب.`);
    } else if (!matchedWh) {
      pushErr("unknown_warehouse", `الصف ${rowNumber}: المخزن «${warehouseName}» غير مسجل في دليل المخازن.`);
    }

    const itemCodeOrSku =
      map.itemCode !== undefined ? importIdentifier(sheet, r, map.itemCode, row[map.itemCode]).trim() : "";
    const itemName = map.itemName !== undefined ? importText(row[map.itemName], "اسم الصنف", rowNumber, 120) : "";

    let matchedCard: InventoryItemRecord | undefined;
    if (itemCodeOrSku) {
      matchedCard = bySku.get(itemCodeOrSku.toLowerCase()) ?? byLegacyId.get(itemCodeOrSku.toLowerCase());
    }
    if (!matchedCard && itemName) {
      const nameMatches = byName.get(normalizeArabicSearch(itemName)) ?? [];
      if (nameMatches.length === 1) {
        matchedCard = nameMatches[0];
      } else if (nameMatches.length > 1) {
        pushErr(
          "ambiguous_catalog_item",
          `الصف ${rowNumber}: الاسم «${itemName}» يطابق أكثر من بطاقة صنف؛ أدخل رقم الصنف أو الباركود.`,
        );
      }
    }
    if (!matchedCard && rowErrors.every((e) => !e.includes("يطابق أكثر من بطاقة"))) {
      pushErr(
        "missing_catalog_item",
        `الصف ${rowNumber}: الصنف «${itemName || itemCodeOrSku || "—"}» غير موجود في ملف الأصناف؛ أنشئ البطاقة أو استورد ملف الأصناف أولًا.`,
      );
    } else if (matchedCard && matchedCard.isActive === false) {
      pushErr("inactive_item", `الصف ${rowNumber}: الصنف «${matchedCard.name}» خامل ولا يُقبل له رصيد افتتاحي.`);
    }

    const rawUnit = map.unit !== undefined ? importText(row[map.unit], "الوحدة", rowNumber, 32) : "";
    let unitNum: 1 | 2 | 3 = 1;
    let unitMult = 1;
    let resolvedUnit = matchedCard?.unit || rawUnit || "حبة";
    if (matchedCard && rawUnit) {
      const uNorm = normHeader(rawUnit);
      if (uNorm === normHeader(matchedCard.unit)) {
        unitNum = 1;
        unitMult = 1;
        resolvedUnit = matchedCard.unit;
      } else if (matchedCard.unit2 && uNorm === normHeader(matchedCard.unit2) && (matchedCard.count2 ?? 0) > 0) {
        unitNum = 2;
        unitMult = Number(matchedCard.count2);
        resolvedUnit = matchedCard.unit2;
      } else if (
        matchedCard.unit3 &&
        uNorm === normHeader(matchedCard.unit3) &&
        (matchedCard.count2 ?? 0) > 0 &&
        (matchedCard.count3 ?? 0) > 0
      ) {
        unitNum = 3;
        unitMult = Number(matchedCard.count2) * Number(matchedCard.count3);
        resolvedUnit = matchedCard.unit3;
      } else {
        pushErr(
          "invalid_unit",
          `الصف ${rowNumber}: الوحدة «${rawUnit}» غير معرّفة في بطاقة الصنف «${matchedCard.name}».`,
        );
      }
    }

    let quantity = 0;
    try {
      const q = importNumber(row[map.quantity], "الكمية الافتتاحية", rowNumber);
      if (q === undefined || q <= 0 || Math.round(q * 10000) !== Math.round(Number(q.toFixed(4)) * 10000)) {
        pushErr("invalid_quantity", `الصف ${rowNumber}: الكمية الافتتاحية يجب أن تكون موجبة (حتى 4 منازل عشرية).`);
      } else {
        quantity = q;
      }
    } catch (e) {
      pushErr("invalid_quantity", e instanceof Error ? e.message : `الصف ${rowNumber}: كمية غير صالحة.`);
    }

    let unitCost = 0;
    try {
      const c = importNumber(row[map.unitCost], "تكلفة الوحدة", rowNumber);
      if (c === undefined || c < 0) {
        pushErr("invalid_cost", `الصف ${rowNumber}: تكلفة الوحدة يجب أن تكون رقمًا غير سالب.`);
      } else {
        unitCost = c;
      }
    } catch (e) {
      pushErr("invalid_cost", e instanceof Error ? e.message : `الصف ${rowNumber}: تكلفة غير صالحة.`);
    }

    const currencyCode =
      (map.currency !== undefined ? importText(row[map.currency], "العملة", rowNumber, 32) : "") ||
      matchedCard?.currencyCode ||
      options.defaultCurrency;
    if (!knownCurrencySet.has(currencyCode)) {
      pushErr("invalid_currency", `الصف ${rowNumber}: العملة «${currencyCode}» غير معرّفة في المنشأة.`);
    } else if (matchedCard && (matchedCard.currencyCode || "ريال") !== currencyCode) {
      pushErr(
        "currency_mismatch",
        `الصف ${rowNumber}: عملة الصنف «${matchedCard.name}» هي ${matchedCard.currencyCode || "ريال"} ولا تطابق ${currencyCode}.`,
      );
    }

    let entryDate = options.defaultDate;
    if (map.entryDate !== undefined && String(row[map.entryDate] ?? "").trim() !== "") {
      const parsedDate = parseSpreadsheetDateValue(row[map.entryDate]);
      if (parsedDate.isInvalid || !parsedDate.iso) {
        pushErr("invalid_date", `الصف ${rowNumber}: تاريخ الرصيد الافتتاحي غير صالح.`);
      } else {
        entryDate = parsedDate.iso;
      }
    }

    if (matchedCard && matchedWh) {
      const pairKey = `${matchedCard.id}::${matchedWh.id}`;
      if (seenPair.has(pairKey)) {
        pushErr(
          "duplicate_item_warehouse",
          `الصف ${rowNumber}: تكرار الصنف «${matchedCard.name}» في المخزن «${matchedWh.name}» داخل الملف.`,
        );
      } else {
        seenPair.add(pairKey);
      }
      const existingBalance = resolveWarehouseItemBalance(options.inventory, matchedCard, matchedWh.id);
      if (existingBalance && (existingBalance.quantity !== 0 || existingBalance.quantityUnverified)) {
        pushErr(
          "existing_balance_conflict",
          `الصف ${rowNumber}: الصنف «${matchedCard.name}» لديه رصيد حالي (${existingBalance.quantity}) في «${matchedWh.name}»؛ استخدم شاشة الجرد والتسويات بدل الافتتاح.`,
        );
      }
    }

    const baseUnits = Number((quantity * unitMult).toFixed(4));
    const lineValue = Number((quantity * unitCost).toFixed(2));
    const baseUnitCost = unitMult > 0 ? Number((unitCost / unitMult).toFixed(4)) : unitCost;

    const valid = rowErrors.length === 0 && Boolean(matchedCard) && Boolean(matchedWh);
    let parsed: OpeningStockImportRow | undefined;
    if (valid && matchedCard && matchedWh) {
      parsed = {
        rowNumber,
        warehouseName: matchedWh.name,
        warehouseId: matchedWh.id,
        itemId: matchedCard.id,
        sku: matchedCard.sku,
        itemName: matchedCard.name,
        unit: resolvedUnit,
        unitNum,
        quantity,
        unitCost,
        currencyCode,
        entryDate,
      };
      validItems.push(parsed);
      const curAcc = totalsByCurrency.get(currencyCode) ?? { rowsCount: 0, totalBaseUnits: 0, totalValue: 0 };
      curAcc.rowsCount += 1;
      curAcc.totalBaseUnits = Number((curAcc.totalBaseUnits + baseUnits).toFixed(4));
      curAcc.totalValue = Number((curAcc.totalValue + lineValue).toFixed(2));
      totalsByCurrency.set(currencyCode, curAcc);
    }

    analyzed.push({
      rowNumber,
      status: valid ? "valid" : "error",
      warehouseName: matchedWh?.name || warehouseName,
      warehouseId: matchedWh?.id,
      itemCodeOrSku,
      itemName: matchedCard?.name || itemName,
      matchedItemId: matchedCard?.id,
      unit: resolvedUnit,
      unitNum,
      baseUnits,
      quantity,
      unitCost,
      baseUnitCost,
      lineValue,
      currencyCode,
      entryDate,
      errors: rowErrors,
      parsed,
    });
  }

  return {
    sheetName,
    headerError: "",
    totalRows,
    skippedBlankRows,
    validRowsCount: validItems.length,
    errorCount: errors.length,
    errors,
    rows: analyzed,
    validItems,
    reconciliationByCurrency: [...totalsByCurrency.entries()].map(([currencyCode, v]) => ({
      currencyCode,
      ...v,
    })),
  };
}
