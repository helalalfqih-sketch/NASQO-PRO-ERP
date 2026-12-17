import { readImportWorkbook, workbookRows, importNumber, importText, importIdentifier, MAX_IMPORT_ROWS } from "./tabularImport";
import { parseSpreadsheetDateValue } from "./dateUtils";
import type { CurrencyCode, InventoryItemRecord } from "../types";
import type { WorkBook } from "xlsx";

export type ImportedInventoryItemInput = Partial<InventoryItemRecord> & {
  name: string;
  warehouseId?: string;
};

export type ParsedItemsImportResult = {
  items: ImportedInventoryItemInput[];
  skippedRows: number;
  sheetName: string;
  notices: string[];
};

export type ImportIssueCategory =
  | "missing_name"
  | "duplicate_id"
  | "duplicate_barcode"
  | "conflict"
  | "existing_item"
  | "invalid_date"
  | "missing_unit_conversion"
  | "contradictory_unit"
  | "suspicious_unit_conversion"
  | "invalid_price"
  | "missing_price"
  | "missing_currency"
  | "stock_quantity_not_allowed"
  | "invalid_status"
  | "invalid_default_unit"
  | "text_limit";

export type EditableItemRowField =
  | "legacyId"
  | "name"
  | "sku"
  | "unit"
  | "purchasePrice"
  | "sellingPrice"
  | "unit2"
  | "count2"
  | "sprice2"
  | "unit3"
  | "count3"
  | "sprice3"
  | "currencyCode"
  | "isActive"
  | "defaultUnit"
  | "expiryDate"
  | "minThreshold"
  | "classification"
  | "quantity";

export type ImportValidationIssue = {
  rowNumber: number;
  severity: "error" | "warning" | "info";
  category: ImportIssueCategory;
  itemName: string;
  field: string;
  fieldKey?: EditableItemRowField;
  message: string;
  rawValue?: string;
  rejectedValueDisplay?: string;
  guidance?: string;
  equivalenceKey?: string;
};

export type ImportUnitOverride = {
  unit2?: string;
  count2?: number;
  unit3?: string;
  count3?: number;
};

export type ImportRowOverride = {
  legacyId?: string;
  name?: string;
  sku?: string;
  unit?: string;
  purchasePrice?: string;
  sellingPrice?: string;
  unit2?: string;
  count2?: string | number;
  sprice2?: string;
  unit3?: string;
  count3?: string | number;
  sprice3?: string;
  currencyCode?: string;
  isActive?: string;
  defaultUnit?: string;
  expiryDate?: string;
  minThreshold?: string;
  classification?: string;
  clearQuantity?: boolean;
};

export type BulkFixKind =
  | "create_or_map_currency"
  | "native_base_currency_only"
  | "collapse_orphan_extra_units"
  | "set_status"
  | "set_default_unit_base"
  | "set_or_clear_expiry_date"
  | "clear_stock_quantity";

export type BulkEquivalentIssueGroup = {
  equivalenceKey: string;
  category: ImportIssueCategory;
  field: string;
  rawValue: string;
  affectedRows: number[];
  sampleMessage: string;
  guidance: string;
  fixKind: BulkFixKind;
};

export type ImportUnitPairGroup = {
  key: string;
  level: 2 | 3;
  baseUnit: string;
  targetUnit: string;
  affectedRows: number[];
  observedFactors: number[];
  hasMissingFactor: boolean;
  hasSuspiciousFactor: boolean;
  mappedFactor?: number;
};

export type AnalyzedItemRowFields = {
  legacyId: string;
  name: string;
  sku: string;
  unit: string;
  purchasePrice: string;
  sellingPrice: string;
  unit2: string;
  count2: string;
  sprice2: string;
  unit3: string;
  count3: string;
  sprice3: string;
  currencyCode: string;
  isActive: string;
  defaultUnit: string;
  expiryDate: string;
  minThreshold: string;
  classification: string;
  quantity: string;
};

export type AnalyzedItemRow = {
  rowNumber: number;
  status: "new" | "existing" | "error";
  itemName: string;
  sku: string;
  legacyIdText: string;
  unit: string;
  purchasePriceDisplay: string;
  sellingPriceDisplay: string;
  currencyCode: string;
  expiryDate: string;
  fields: AnalyzedItemRowFields;
  item?: ImportedInventoryItemInput;
  errors: string[];
  warnings: string[];
  rowIssues: ImportValidationIssue[];
  hasDuplicate: boolean;
  hasInFileDuplicate: boolean;
  hasConflict: boolean;
  isEdited: boolean;
  existingMatchReason?: string;
};

export type ItemsImportAnalysis = {
  sheetName: string;
  hasCurrencyColumn: boolean;
  notices: string[];
  headerError: string;
  totalRows: number;
  skippedBlankRows: number;
  newItemsCount: number;
  existingItemsCount: number;
  invalidRowsCount: number;
  duplicateIdCount: number;
  duplicateBarcodeCount: number;
  conflictCount: number;
  invalidDateCount: number;
  missingUnitConversionCount: number;
  suspiciousUnitCount: number;
  invalidPriceCount: number;
  missingPriceCount: number;
  missingCurrencyCount: number;
  stockQuantityViolationCount: number;
  errorCount: number;
  warningCount: number;
  issues: ImportValidationIssue[];
  unitGroups: ImportUnitPairGroup[];
  bulkIssueGroups: BulkEquivalentIssueGroup[];
  rows: AnalyzedItemRow[];
  validItems: ImportedInventoryItemInput[];
};

export type AnalyzeItemsOptions = {
  sheetName?: string;
  existingItems?: readonly InventoryItemRecord[];
  unitOverrides?: Readonly<Record<number, ImportUnitOverride>>;
  rowOverrides?: Readonly<Record<number, ImportRowOverride>>;
  bulkUnitMappings?: Readonly<Record<string, number>>;
  requireExplicitCurrency?: boolean;
  knownCurrencies?: readonly string[];
  nativeBaseCurrencyOnly?: boolean;
};

export function normalizeUnitPairKey(level: 2 | 3, baseUnit: string, targetUnit: string): string {
  return `${level}:${normalizeHeaderCell(baseUnit)}=>${normalizeHeaderCell(targetUnit)}`;
}

function normalizeHeaderCell(raw: unknown): string {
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

type ColumnMap = {
  legacyId?: number;
  sku?: number;
  name?: number;
  unit?: number;
  avgCost?: number;
  defaultPurchasePrice?: number;
  sellingPrice?: number;
  unit2?: number;
  count2?: number;
  sprice2?: number;
  unit3?: number;
  count3?: number;
  sprice3?: number;
  currencyCode?: number;
  isActive?: number;
  defaultUnit?: number;
  quantity?: number;
  minThreshold?: number;
  classification?: number;
  expiryDate?: number;
};

function detectColumnMap(headerRow: unknown[]): ColumnMap {
  const map: ColumnMap = {};
  const headers = headerRow.map(normalizeHeaderCell);

  headers.forEach((h, idx) => {
    if (!h) return;

    if (
      map.name === undefined &&
      (h === "اسم الصنف" ||
        h === "الصنف" ||
        h === "الاسم" ||
        h === "اسم الماده" ||
        h === "اسم المنتج" ||
        h === "name" ||
        h === "item" ||
        h === "item name" ||
        h === "product" ||
        h === "product name")
    ) {
      map.name = idx;
      return;
    }

    if (
      map.sku === undefined &&
      (h === "الباركود" ||
        h === "باركود" ||
        h === "الرمز" ||
        h === "رمز الصنف" ||
        h === "الكود" ||
        h === "كود الصنف" ||
        h === "sku" ||
        h === "barcode" ||
        h === "code")
    ) {
      map.sku = idx;
      return;
    }

    if (
      map.legacyId === undefined &&
      (h === "الرقم" || h === "رقم الصنف" || h === "م" || h === "id" || h === "no" || h === "#")
    ) {
      map.legacyId = idx;
      return;
    }

    if (
      map.unit === undefined &&
      (h === "الوحده" ||
        h === "الوحده1" ||
        h === "الوحده 1" ||
        h === "الوحده الاولي" ||
        h === "وحده" ||
        h === "وحده1" ||
        h === "وحده اولي" ||
        h === "الوحده الاساسيه" ||
        h === "unit" ||
        h === "unit1" ||
        h === "unit 1")
    ) {
      map.unit = idx;
      return;
    }

    if (
      map.unit2 === undefined &&
      (h === "الوحده2" ||
        h === "الوحده 2" ||
        h === "وحده2" ||
        h === "وحده 2" ||
        h === "الوحده الثانيه" ||
        h === "وحده ثانيه" ||
        h === "الوحده الثانيه اختياري" ||
        h === "وحده ثانيه اختياري" ||
        h.startsWith("الوحده الثانيه ") ||
        h.startsWith("الوحده 2 ") ||
        h === "unit2" ||
        h === "unit 2")
    ) {
      map.unit2 = idx;
      return;
    }

    if (
      map.unit3 === undefined &&
      (h === "الوحده3" ||
        h === "الوحده 3" ||
        h === "وحده3" ||
        h === "وحده 3" ||
        h === "الوحده الثالثه" ||
        h === "وحده ثالثه" ||
        h === "الوحده الثالثه اختياري" ||
        h === "وحده ثالثه اختياري" ||
        h.startsWith("الوحده الثالثه ") ||
        h.startsWith("الوحده 3 ") ||
        h === "unit3" ||
        h === "unit 3")
    ) {
      map.unit3 = idx;
      return;
    }

    if (
      h === "معامل التحويل" ||
      h === "معامل" ||
      h === "العبوه" ||
      h === "عبوه" ||
      h === "conversion factor" ||
      h === "factor"
    ) {
      if (map.unit3 !== undefined && idx > map.unit3 && map.count3 === undefined) {
        map.count3 = idx;
      } else if (map.unit2 !== undefined && idx > map.unit2 && map.count2 === undefined) {
        map.count2 = idx;
      } else if (map.count2 === undefined) {
        map.count2 = idx;
      } else if (map.count3 === undefined) {
        map.count3 = idx;
      }
      return;
    }

    if (
      map.count2 === undefined &&
      (h === "العبوه 2" ||
        h === "العبوه2" ||
        h === "عبوه 2" ||
        h === "عدد 2" ||
        h === "عدد2" ||
        h === "معامل 2" ||
        h === "معامل2" ||
        h === "معامل التحويل 2" ||
        h === "count2")
    ) {
      map.count2 = idx;
      return;
    }

    if (
      map.count3 === undefined &&
      (h === "العبوه 3" ||
        h === "العبوه3" ||
        h === "عبوه 3" ||
        h === "عدد 3" ||
        h === "عدد3" ||
        h === "معامل 3" ||
        h === "معامل3" ||
        h === "معامل التحويل 3" ||
        h === "count3")
    ) {
      map.count3 = idx;
      return;
    }

    // Do not treat calculated inventory average cost columns as editable catalog purchase price.
    if (h === "متوسط التكلفه المحسوب" || h === "التكلفه المحسوبه") {
      return;
    }

    if (
      map.defaultPurchasePrice === undefined &&
      (h === "سعر الشراء الافتراضي" || h === "سعر شراء افتراضي" || h === "default purchase price")
    ) {
      map.defaultPurchasePrice = idx;
      return;
    }

    if (
      map.avgCost === undefined &&
      (h.includes("التكلفه") ||
        h.includes("تكلفه") ||
        h.includes("سعر الشراء") ||
        h === "الشراء" ||
        h === "cost" ||
        h === "avg cost" ||
        h === "buy price" ||
        h === "purchase price")
    ) {
      map.avgCost = idx;
      return;
    }

    if (h === "سعر 2" || h === "سعر2" || h === "سعر البيع 2" || h === "سعر البيع2" || h === "sprice2" || h === "price2") {
      if (map.sprice2 === undefined) map.sprice2 = idx;
      return;
    }

    if (h === "سعر 3" || h === "سعر3" || h === "سعر البيع 3" || h === "سعر البيع3" || h === "sprice3" || h === "price3") {
      if (map.sprice3 === undefined) map.sprice3 = idx;
      return;
    }

    if (
      h === "سعر البيع" ||
      h === "سعر البيع 1" ||
      h === "سعر البيع1" ||
      h === "سعر بيع" ||
      h === "البيع" ||
      h === "price" ||
      h === "sell price" ||
      h === "selling price"
    ) {
      if (map.unit3 !== undefined && idx > map.unit3 && map.sprice3 === undefined) {
        map.sprice3 = idx;
      } else if (map.unit2 !== undefined && idx > map.unit2 && map.sprice2 === undefined) {
        map.sprice2 = idx;
      } else if (map.sellingPrice === undefined) {
        map.sellingPrice = idx;
      } else if (map.sprice2 === undefined) {
        map.sprice2 = idx;
      } else if (map.sprice3 === undefined) {
        map.sprice3 = idx;
      }
      return;
    }

    if (map.currencyCode === undefined && (h === "العمله" || h === "عمله" || h === "currency")) {
      map.currencyCode = idx;
      return;
    }

    if (map.isActive === undefined && (h === "الحاله" || h === "حاله" || h === "status" || h === "active")) {
      map.isActive = idx;
      return;
    }

    if (
      map.defaultUnit === undefined &&
      (h === "الوحده الافتراضيه" ||
        h === "وحده افتراضيه" ||
        h === "رقم الوحده الافتراضيه" ||
        h === "رقم وحده افتراضيه" ||
        h === "default unit")
    ) {
      map.defaultUnit = idx;
      return;
    }

    if (
      map.quantity === undefined &&
      (h === "الكميه" || h === "كميه" || h === "الرصيد" || h === "رصيد" || h === "المتوفر" || h === "الكميه المتوفره" || h === "كميه المتبقي" || h === "الكميه الحاليه" || h === "available qty" || h === "remaining quantity" || h === "qty" || h === "quantity")
    ) {
      map.quantity = idx;
      return;
    }

    if (
      map.minThreshold === undefined &&
      (h === "الحد الادني" || h === "حد الطلب" || h === "حد ادني" || h === "min threshold" || h === "min qty")
    ) {
      map.minThreshold = idx;
      return;
    }

    if (
      map.classification === undefined &&
      (h === "التصنيف" ||
        h === "تصنيف" ||
        h === "تصنيف الصنف" ||
        h === "الفئه" ||
        h === "فئه" ||
        h === "المجموعه" ||
        h === "category" ||
        h === "classification")
    ) {
      map.classification = idx;
      return;
    }

    if (
      map.expiryDate === undefined &&
      (h.includes("الانتهاء") || h.includes("الصلاحيه") || h === "expiry" || h === "expiry date")
    ) {
      map.expiryDate = idx;
    }
  });

  return map;
}

function findHeaderRowIndex(rows: unknown[][]): { headerIndex: number; map: ColumnMap } {
  const maxScan = Math.min(rows.length, 15);
  for (let i = 0; i < maxScan; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length === 0) continue;
    const map = detectColumnMap(row);
    if (map.name !== undefined) {
      return { headerIndex: i, map };
    }
  }
  return { headerIndex: -1, map: {} };
}

function isCatalogHeaderSignature(map: ColumnMap): boolean {
  if (map.name === undefined) return false;
  const hasCatalogAnchor =
    map.unit !== undefined &&
    (map.sellingPrice !== undefined ||
      map.avgCost !== undefined ||
      map.defaultPurchasePrice !== undefined ||
      map.unit2 !== undefined ||
      map.currencyCode !== undefined);
  return hasCatalogAnchor;
}

export function parseItemsSpreadsheetBytes(
  bytes: Uint8Array,
  defaultCurrency: CurrencyCode = "ريال",
  options: { sheetName?: string } = {},
): ParsedItemsImportResult {
  return parseItemsWorkbook(readImportWorkbook(bytes), defaultCurrency, options);
}

export function preferredItemsSheet(book: WorkBook): string {
  if (book.SheetNames.includes("بطاقات الأصناف")) return "بطاقات الأصناف";
  if (book.SheetNames.includes("ملف الأصناف")) return "ملف الأصناف";
  for (const name of book.SheetNames) {
    if (name === "نطاق التقرير" || name === "الأرصدة") continue;
    try {
      const { rows } = workbookRows(book, name);
      const { headerIndex, map } = findHeaderRowIndex(rows);
      if (headerIndex >= 0 && isCatalogHeaderSignature(map)) {
        return name;
      }
    } catch {
      // Ignore unparseable secondary sheets during auto-detection
    }
  }
  return book.SheetNames[0];
}

export function analyzeItemsWorkbook(
  book: WorkBook,
  defaultCurrency: CurrencyCode = "ريال",
  options: AnalyzeItemsOptions = {},
): ItemsImportAnalysis {
  const targetSheetName = options.sheetName || preferredItemsSheet(book);
  const { rows, sheet, sheetName } = workbookRows(book, targetSheetName);
  const { headerIndex, map } = findHeaderRowIndex(rows);
  if (headerIndex < 0) {
    return {
      sheetName,
      hasCurrencyColumn: false,
      notices: [],
      headerError: "أضف صف عناوين يتضمن «اسم الصنف»؛ لم يُفترض ترتيب الأعمدة.",
      totalRows: 0,
      skippedBlankRows: 0,
      newItemsCount: 0,
      existingItemsCount: 0,
      invalidRowsCount: 0,
      duplicateIdCount: 0,
      duplicateBarcodeCount: 0,
      conflictCount: 0,
      invalidDateCount: 0,
      missingUnitConversionCount: 0,
      suspiciousUnitCount: 0,
      invalidPriceCount: 0,
      missingPriceCount: 0,
      missingCurrencyCount: 0,
      stockQuantityViolationCount: 0,
      errorCount: 1,
      warningCount: 0,
      issues: [],
      unitGroups: [],
      bulkIssueGroups: [],
      rows: [],
      validItems: [],
    };
  }

  const hasCurrencyColumn = map.currencyCode !== undefined;
  const trimmedDefaultCurrency = String(defaultCurrency ?? "").trim();
  const scope = book.Sheets["نطاق التقرير"];
  const headers = rows[headerIndex].map(normalizeHeaderCell);
  const reportCardsOnly =
    sheetName === "التقرير" &&
    scope?.A1?.v === "التقرير" &&
    scope?.B1?.v === "حركة المخزون" &&
    ["الرقم", "الصنف", "الوحدة", "المتوفر", "الشراء", "البيع", "الربح", "العملة"].every((h) =>
      headers.includes(normalizeHeaderCell(h)),
    );
  const notices = reportCardsOnly
    ? [
        "هذا تقرير حركة مخزون: ستُقرأ أسماء الأصناف ووحداتها وعملاتها فقط. الإجماليات والكميات ليست أسعار بطاقات، ولن تُستورد كأرصدة أو حركات.",
      ]
    : [];
  if (reportCardsOnly) {
    delete map.quantity;
    delete map.avgCost;
    delete map.defaultPurchasePrice;
    delete map.sellingPrice;
  }

  const labels: Record<keyof ColumnMap, string> = {
    legacyId: "رقم الصنف",
    sku: "الباركود",
    name: "اسم الصنف",
    unit: "الوحدة",
    avgCost: "سعر الشراء المرجعي",
    defaultPurchasePrice: "سعر الشراء الافتراضي",
    sellingPrice: "سعر البيع",
    unit2: "الوحدة الثانية",
    count2: "معامل الوحدة الثانية",
    sprice2: "سعر الوحدة الثانية",
    unit3: "الوحدة الثالثة",
    count3: "معامل الوحدة الثالثة",
    sprice3: "سعر الوحدة الثالثة",
    currencyCode: "العملة",
    isActive: "الحالة",
    defaultUnit: "الوحدة الافتراضية",
    quantity: "الكمية",
    minThreshold: "حد الطلب",
    classification: "التصنيف",
    expiryDate: "تاريخ الانتهاء",
  };

  // Build lookup indexes of existing catalog records (for create-only & conflict detection)
  const existingBySku = new Map<string, InventoryItemRecord>();
  const existingByName = new Map<string, InventoryItemRecord[]>();
  const existingByNameUnbarcoded = new Map<string, InventoryItemRecord>();
  const existingByLegacyId = new Map<number, InventoryItemRecord>();
  for (const item of options.existingItems ?? []) {
    const itemSku = String(item.sku ?? "").trim().toLowerCase();
    if (itemSku && !existingBySku.has(itemSku)) existingBySku.set(itemSku, item);
    const itemNameKey = normalizeHeaderCell(item.name);
    if (itemNameKey) {
      const arr = existingByName.get(itemNameKey);
      if (arr) arr.push(item);
      else existingByName.set(itemNameKey, [item]);
      if (!itemSku && !existingByNameUnbarcoded.has(itemNameKey)) {
        existingByNameUnbarcoded.set(itemNameKey, item);
      }
    }
    if (typeof item.legacyId === "number" && Number.isInteger(item.legacyId) && item.legacyId > 0) {
      if (!existingByLegacyId.has(item.legacyId)) existingByLegacyId.set(item.legacyId, item);
    }
  }

  const issues: ImportValidationIssue[] = [];
  const analyzedRows: AnalyzedItemRow[] = [];
  const validItems: ImportedInventoryItemInput[] = [];
  const seenIdentity = new Map<string, { rowNumber: number; name: string; sku: string }>();
  const seenSku = new Map<string, { rowNumber: number; name: string }>();
  const seenLegacyId = new Map<number, { rowNumber: number; name: string; sku: string }>();
  const reportIdentities = new Set<string>();
  const unitGroupMap = new Map<string, ImportUnitPairGroup>();
  const bulkIssueMap = new Map<string, BulkEquivalentIssueGroup>();
  const inactiveValues = ["خامل", "موقف", "غير نشط", "معطل", "0", "false", "inactive"];
  const activeValues = ["", "نشط", "فعال", "1", "true", "active"];
  const knownCurrencySet = new Set(
    (options.knownCurrencies ?? [])
      .map((c) => normalizeHeaderCell(c))
      .filter(Boolean),
  );
  const isPureNumberText = (v: string) => /^\d+(?:\.\d+)?$/.test(v.trim());

  let skippedBlankRows = 0;
  let totalRows = 0;
  let newItemsCount = 0;
  let existingItemsCount = 0;
  let invalidRowsCount = 0;
  let duplicateIdCount = 0;
  let duplicateBarcodeCount = 0;
  let conflictCount = 0;
  let invalidDateCount = 0;
  let missingUnitConversionCount = 0;
  let suspiciousUnitCount = 0;
  let invalidPriceCount = 0;
  let missingPriceCount = 0;
  let missingCurrencyCount = 0;
  let stockQuantityViolationCount = 0;
  let errorCount = 0;
  let warningCount = 0;

  if (!hasCurrencyColumn && !reportCardsOnly && !trimmedDefaultCurrency) {
    issues.push({
      rowNumber: headerIndex + 1,
      severity: "error",
      category: "conflict",
      itemName: "",
      field: "العملة",
      fieldKey: "currencyCode",
      rawValue: "",
      rejectedValueDisplay: "غير محددة",
      guidance: "اختر عملة الأصناف المستوردة من القائمة أعلى المراجعة أو أضف عملة جديدة عبر (+).",
      message: "الملف لا يحتوي على عمود العملة؛ اختر عملة الأصناف المستوردة قبل التأكيد.",
    });
    errorCount += 1;
  }

  const ensureUnitGroup = (
    level: 2 | 3,
    baseUnit: string,
    targetUnit: string,
  ): ImportUnitPairGroup => {
    const key = normalizeUnitPairKey(level, baseUnit, targetUnit);
    let group = unitGroupMap.get(key);
    if (!group) {
      group = {
        key,
        level,
        baseUnit,
        targetUnit,
        affectedRows: [],
        observedFactors: [],
        hasMissingFactor: false,
        hasSuspiciousFactor: false,
        mappedFactor: options.bulkUnitMappings?.[key],
      };
      unitGroupMap.set(key, group);
    }
    return group;
  };

  const registerBulkGroup = (
    issue: ImportValidationIssue,
    fixKind: BulkFixKind,
  ) => {
    if (!issue.equivalenceKey) return;
    let grp = bulkIssueMap.get(issue.equivalenceKey);
    if (!grp) {
      grp = {
        equivalenceKey: issue.equivalenceKey,
        category: issue.category,
        field: issue.field,
        rawValue: issue.rawValue ?? "",
        affectedRows: [],
        sampleMessage: issue.message,
        guidance: issue.guidance ?? "",
        fixKind,
      };
      bulkIssueMap.set(issue.equivalenceKey, grp);
    }
    if (!grp.affectedRows.includes(issue.rowNumber)) {
      grp.affectedRows.push(issue.rowNumber);
    }
  };

  const defaultGuidanceForCategory = (category: ImportIssueCategory, field: string): string => {
    switch (category) {
      case "missing_name":
        return "أدخل اسمًا واضحًا للصنف في حقل «اسم الصنف».";
      case "duplicate_id":
      case "duplicate_barcode":
      case "conflict":
        return `عدّل «${field}» ليكون فريدًا ولا يتعارض مع بطاقة أخرى أو صف آخر.`;
      case "missing_unit_conversion":
        return `أدخل عددًا صحيحًا موجبًا في «${field}» أو استخدم التعيين الجماعي لمكافئ الوحدة.`;
      case "contradictory_unit":
        return "تأكد من إدخال الوحدة الثانية قبل الثالثة ومن اختلاف أسماء الوحدات، أو اعتمد الوحدة الأساسية فقط.";
      case "invalid_date":
        return "أدخل تاريخًا صالحًا بصيغة YYYY-MM-DD (مثل 2027-01-20) أو امسح التاريخ إن لم يكن مطلوبًا.";
      case "invalid_price":
        return `أدخل رقمًا غير سالب في «${field}» بمنزلتين عشريتين كحد أقصى.`;
      case "missing_currency":
        return "أضف العملة عبر (+) أو اختر عملة معرّفة في المنشأة.";
      case "stock_quantity_not_allowed":
        return "امسح كمية المخزون من بطاقة الصنف؛ تُدار الأرصدة عبر فواتير الشراء أو الافتتاح المستقل.";
      case "invalid_status":
        return "اختر «نشط» أو «خامل».";
      case "invalid_default_unit":
        return "اختر 1 للوحدة الأساسية أو 2 / 3 لوحدة إضافية معرّفة.";
      case "text_limit":
        return `اختصر النص في «${field}» ضمن الحد المسموح.`;
      default:
        return `راجع قيمة «${field}» وصحّحها.`;
    }
  };

  const pushIssue = (
    rowErrors: string[],
    rowWarnings: string[],
    rowIssues: ImportValidationIssue[],
    issue: ImportValidationIssue,
    bulkFixKind?: BulkFixKind,
  ) => {
    const normalizedIssue: ImportValidationIssue = {
      ...issue,
      rejectedValueDisplay:
        issue.rejectedValueDisplay ??
        (issue.rawValue !== undefined && issue.rawValue.trim() !== "" ? issue.rawValue.trim() : "فارغ"),
      guidance: issue.guidance || defaultGuidanceForCategory(issue.category, issue.field),
    };
    issues.push(normalizedIssue);
    rowIssues.push(normalizedIssue);
    if (bulkFixKind && normalizedIssue.equivalenceKey && normalizedIssue.severity === "error") {
      registerBulkGroup(normalizedIssue, bulkFixKind);
    }
    if (normalizedIssue.severity === "error") {
      rowErrors.push(normalizedIssue.message);
      errorCount += 1;
    } else if (normalizedIssue.severity === "warning") {
      rowWarnings.push(normalizedIssue.message);
      warningCount += 1;
    }
  };

  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.every((c) => String(c ?? "").trim() === "")) {
      skippedBlankRows++;
      continue;
    }
    const rowNumber = r + 1;
    totalRows++;
    if (totalRows > MAX_IMPORT_ROWS) {
      issues.push({
        rowNumber,
        severity: "error",
        category: "text_limit",
        itemName: "",
        field: "الصفوف",
        rawValue: String(totalRows),
        rejectedValueDisplay: String(totalRows),
        guidance: `قسّم الملف بحيث لا يتجاوز ${MAX_IMPORT_ROWS} صف بيانات في الدفعة الواحدة.`,
        message: `الحد الأقصى ${MAX_IMPORT_ROWS} صنف في الدفعة الواحدة.`,
      });
      errorCount += 1;
      break;
    }

    const rowErrors: string[] = [];
    const rowWarnings: string[] = [];
    const rowIssues: ImportValidationIssue[] = [];
    const unitOv = options.unitOverrides?.[rowNumber];
    const rowOv = options.rowOverrides?.[rowNumber];
    const isEdited = Boolean(
      (unitOv && Object.keys(unitOv).length > 0) ||
        (rowOv && Object.keys(rowOv).length > 0),
    );
    const hasRowOv = <K extends keyof ImportRowOverride>(k: K): boolean =>
      rowOv !== undefined && Object.prototype.hasOwnProperty.call(rowOv, k) && rowOv[k] !== undefined;

    const rawCellOrOv = (key: keyof ColumnMap, ovKey?: keyof ImportRowOverride): unknown => {
      if (ovKey && hasRowOv(ovKey)) {
        return rowOv![ovKey];
      }
      return map[key] !== undefined ? row[map[key]!] : "";
    };

    const safeText = (
      key: keyof ColumnMap,
      max: number,
      ovKey?: keyof ImportRowOverride,
      fieldKey?: EditableItemRowField,
    ): string => {
      const overridden = ovKey && hasRowOv(ovKey);
      if (map[key] === undefined && !overridden) return "";
      const rawVal = overridden ? rowOv![ovKey] : row[map[key]!];
      try {
        return importText(rawVal, labels[key], rowNumber, max);
      } catch (e) {
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "text_limit",
          itemName: String(hasRowOv("name") ? rowOv!.name ?? "" : map.name !== undefined ? row[map.name] ?? "" : "").trim(),
          field: labels[key],
          fieldKey,
          message: e instanceof Error ? e.message : String(e),
          rawValue: String(rawVal ?? ""),
        });
        return String(rawVal ?? "").trim().slice(0, max);
      }
    };

    const safeNum = (
      key: keyof ColumnMap,
      category: ImportIssueCategory,
      ovKey?: keyof ImportRowOverride,
      fieldKey?: EditableItemRowField,
      overrideNumeric?: number,
    ): { value: number | undefined; invalid: boolean; rawStr: string } => {
      const hasOv = Boolean(ovKey && hasRowOv(ovKey)) || overrideNumeric !== undefined;
      if (map[key] === undefined && !hasOv) return { value: undefined, invalid: false, rawStr: "" };
      const rawVal =
        overrideNumeric !== undefined
          ? overrideNumeric
          : ovKey && hasRowOv(ovKey)
            ? rowOv![ovKey]
            : row[map[key]!];
      const rawStr = rawVal === undefined || rawVal === null ? "" : String(rawVal).trim();
      try {
        const n = importNumber(rawVal, labels[key], rowNumber);
        if (n !== undefined && n < 0) {
          pushIssue(rowErrors, rowWarnings, rowIssues, {
            rowNumber,
            severity: "error",
            category,
            itemName: "",
            field: labels[key],
            fieldKey,
            message: `الصف ${rowNumber}: ${labels[key]} لا يقبل قيمة سالبة.`,
            rawValue: rawStr,
          });
          return { value: undefined, invalid: true, rawStr };
        }
        return { value: n, invalid: false, rawStr };
      } catch (e) {
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category,
          itemName: "",
          field: labels[key],
          fieldKey,
          message: e instanceof Error ? e.message : String(e),
          rawValue: rawStr,
        });
        return { value: undefined, invalid: true, rawStr };
      }
    };

    const name = safeText("name", 120, "name", "name");
    if (!name) {
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "missing_name",
        itemName: "",
        field: labels.name,
        fieldKey: "name",
        rawValue: "",
        message: `الصف ${rowNumber}: اسم الصنف مطلوب.`,
      });
    }

    let sku = "";
    if (map.sku !== undefined || hasRowOv("sku")) {
      const rawSkuVal = hasRowOv("sku") ? rowOv!.sku : row[map.sku!];
      try {
        const identifier = hasRowOv("sku")
          ? String(rawSkuVal ?? "")
          : importIdentifier(sheet, r, map.sku!, rawSkuVal);
        sku = importText(identifier, "الباركود", rowNumber, 64);
      } catch (e) {
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "text_limit",
          itemName: name,
          field: labels.sku,
          fieldKey: "sku",
          message: e instanceof Error ? e.message : String(e),
          rawValue: String(rawSkuVal ?? ""),
        });
        sku = String(rawSkuVal ?? "").trim().slice(0, 64);
      }
    }

    let legacyIdText = "";
    let legacyIdNum: number | undefined;
    if (map.legacyId !== undefined || hasRowOv("legacyId")) {
      const rawLidVal = hasRowOv("legacyId") ? rowOv!.legacyId : row[map.legacyId!];
      try {
        const lidIdentifier = hasRowOv("legacyId")
          ? String(rawLidVal ?? "")
          : importIdentifier(sheet, r, map.legacyId!, rawLidVal);
        legacyIdText = importText(lidIdentifier, labels.legacyId, rowNumber, 150);
        if (/^\d+$/.test(legacyIdText)) {
          const parsed = Number(legacyIdText);
          if (Number.isInteger(parsed) && parsed > 0 && Number.isSafeInteger(parsed)) {
            legacyIdNum = parsed;
          }
        }
      } catch (e) {
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "text_limit",
          itemName: name,
          field: labels.legacyId,
          fieldKey: "legacyId",
          message: e instanceof Error ? e.message : String(e),
          rawValue: String(rawLidVal ?? ""),
        });
      }
    }

    if (reportCardsOnly) {
      const reportIdentity = JSON.stringify([legacyIdText, name, safeText("unit", 32), safeText("currencyCode", 32)]);
      if (reportIdentities.has(reportIdentity)) {
        skippedBlankRows++;
        totalRows--;
        continue;
      }
      reportIdentities.add(reportIdentity);
    }

    let hasDuplicate = false;
    let hasInFileDuplicate = false;
    let hasConflict = false;

    // Duplicate IDs, duplicate barcodes, and identity conflicts inside file
    if (legacyIdNum !== undefined) {
      const prevLegacy = seenLegacyId.get(legacyIdNum);
      if (prevLegacy) {
        duplicateIdCount += 1;
        hasDuplicate = true;
        hasInFileDuplicate = true;
        const isConflict = normalizeHeaderCell(prevLegacy.name) !== normalizeHeaderCell(name);
        if (isConflict) {
          conflictCount += 1;
          hasConflict = true;
        }
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: isConflict ? "conflict" : "duplicate_id",
          itemName: name,
          field: labels.legacyId,
          fieldKey: "legacyId",
          message: isConflict
            ? `الصف ${rowNumber}: تعارض رقم الصنف (${legacyIdNum})؛ مستخدم في الصف ${prevLegacy.rowNumber} للصنف «${prevLegacy.name}».`
            : `الصف ${rowNumber}: رقم الصنف (${legacyIdNum}) مكرر داخل الملف (الصف ${prevLegacy.rowNumber}).`,
          rawValue: String(legacyIdNum),
          guidance: isConflict
            ? `غيّر رقم الصنف في الصف ${rowNumber} أو اتركه فارغًا لتوليد رقم جديد دون دمج الصنفين.`
            : `عدّل رقم الصنف المكرر (${legacyIdNum}) أو تجاوز الصف المكرر.`,
        });
      } else {
        seenLegacyId.set(legacyIdNum, { rowNumber, name, sku });
      }
    }

    const skuLower = sku.toLowerCase();
    if (skuLower) {
      const prevSku = seenSku.get(skuLower);
      if (prevSku) {
        duplicateBarcodeCount += 1;
        hasDuplicate = true;
        hasInFileDuplicate = true;
        const isConflict = normalizeHeaderCell(prevSku.name) !== normalizeHeaderCell(name);
        if (isConflict) {
          conflictCount += 1;
          hasConflict = true;
        }
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: isConflict ? "conflict" : "duplicate_barcode",
          itemName: name,
          field: labels.sku,
          fieldKey: "sku",
          message: isConflict
            ? `الصف ${rowNumber}: تعارض باركود (${sku})؛ مستخدم في الصف ${prevSku.rowNumber} للصنف «${prevSku.name}».`
            : `الصف ${rowNumber}: الباركود (${sku}) مكرر داخل الملف (الصف ${prevSku.rowNumber}).`,
          rawValue: sku,
          guidance: isConflict
            ? `عدّل الباركود «${sku}» في الصف ${rowNumber} ليتفرد كل صنف بباركوده.`
            : `أزل التكرار بتغيير الباركود أو حذف/تعديل أحد الصفين (${prevSku.rowNumber} و${rowNumber}).`,
        });
      } else {
        seenSku.set(skuLower, { rowNumber, name });
      }
    }

    const identity = skuLower ? `sku:${skuLower}` : `name:${normalizeHeaderCell(name)}`;
    if (name && seenIdentity.has(identity)) {
      const prev = seenIdentity.get(identity)!;
      // Only add duplicate error if SKU did not already report it
      if (!skuLower) {
        hasDuplicate = true;
        hasInFileDuplicate = true;
        hasConflict = true;
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "conflict",
          itemName: name,
          field: labels.name,
          fieldKey: "name",
          message: `الصف ${rowNumber}: صنف مكرر داخل الملف (سبق في الصف ${prev.rowNumber}).`,
          rawValue: name,
          guidance: `أدخل باركودًا مميزًا أو عدّل اسم الصنف إذا كان مختلفًا عن الصف ${prev.rowNumber}.`,
        });
      }
    } else if (name) {
      seenIdentity.set(identity, { rowNumber, name, sku });
    }

    // Check against existing DB records (create-only policy & cross-field conflicts)
    let existingMatchReason: string | undefined;
    const matchBySku = skuLower ? existingBySku.get(skuLower) : undefined;
    const nameKeyNorm = name ? normalizeHeaderCell(name) : "";
    const matchByName = nameKeyNorm
      ? (skuLower ? existingByNameUnbarcoded.get(nameKeyNorm) : existingByName.get(nameKeyNorm)?.[0])
      : undefined;
    const matchByLegacy = legacyIdNum !== undefined ? existingByLegacyId.get(legacyIdNum) : undefined;

    if (matchBySku && matchByName && matchBySku.id !== matchByName.id) {
      conflictCount += 1;
      duplicateBarcodeCount += 1;
      hasDuplicate = true;
      hasConflict = true;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "conflict",
        itemName: name,
        field: labels.sku,
        fieldKey: "sku",
        message: `الصف ${rowNumber}: تعارض مع البطاقات الحالية — الباركود «${sku}» يعود للصنف «${matchBySku.name}» بينما الاسم يطابق بطاقة أخرى.`,
        rawValue: sku,
      });
    } else if (matchBySku && normalizeHeaderCell(matchBySku.name) !== nameKeyNorm) {
      conflictCount += 1;
      duplicateBarcodeCount += 1;
      hasDuplicate = true;
      hasConflict = true;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "conflict",
        itemName: name,
        field: labels.sku,
        fieldKey: "sku",
        message: `الصف ${rowNumber}: تعارض مع البطاقات الحالية — الباركود «${sku}» مسجل للصنف «${matchBySku.name}».`,
        rawValue: sku,
      });
    } else if (matchByLegacy && matchBySku && matchByLegacy.id !== matchBySku.id) {
      conflictCount += 1;
      duplicateIdCount += 1;
      hasDuplicate = true;
      hasConflict = true;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "conflict",
        itemName: name,
        field: labels.legacyId,
        fieldKey: "legacyId",
        message: `الصف ${rowNumber}: تعارض مع البطاقات الحالية — رقم الصنف ${legacyIdNum} يعود لـ «${matchByLegacy.name}» بينما الباركود يعود لـ «${matchBySku.name}».`,
        rawValue: String(legacyIdNum),
      });
    } else if (matchBySku || matchByName) {
      const matched = matchBySku || matchByName!;
      existingMatchReason = matchBySku
        ? `موجود مسبقًا بالباركود (${matched.name})`
        : `موجود مسبقًا بالاسم (${matched.name})`;
      existingItemsCount += 1;
      hasDuplicate = true;
      const existingIssue: ImportValidationIssue = {
        rowNumber,
        severity: "info",
        category: "existing_item",
        itemName: name,
        field: matchBySku ? labels.sku : labels.name,
        fieldKey: matchBySku ? "sku" : "name",
        message: `الصف ${rowNumber}: ${existingMatchReason} — سيُتجاوز دون استبدال البطاقة الحالية.`,
        rawValue: matchBySku ? sku : name,
        rejectedValueDisplay: matchBySku ? sku : name,
        guidance: "لا يلزم إجراء؛ سيتجاوز الاستيراد هذه البطاقة حفاظًا على البيانات والأسعار الحالية.",
      };
      issues.push(existingIssue);
      rowIssues.push(existingIssue);
    } else if (matchByLegacy && normalizeHeaderCell(matchByLegacy.name) !== nameKeyNorm) {
      conflictCount += 1;
      duplicateIdCount += 1;
      hasDuplicate = true;
      hasConflict = true;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "conflict",
        itemName: name,
        field: labels.legacyId,
        fieldKey: "legacyId",
        message: `الصف ${rowNumber}: رقم الصنف ${legacyIdNum} مسجل حاليًا باسم مختلف («${matchByLegacy.name}»).`,
        rawValue: String(legacyIdNum),
      });
    }

    // Units & conversion factors (supporting overrides & authorized bulk mappings, never inventing defaults)
    const unit = safeText("unit", 32, "unit", "unit") || "حبة";
    const rawUnit2 = safeText("unit2", 32, "unit2", "unit2");
    const rawUnit3 = safeText("unit3", 32, "unit3", "unit3");
    let unit2 = hasRowOv("unit2")
      ? String(rowOv!.unit2 ?? "").trim().slice(0, 32)
      : unitOv?.unit2 !== undefined
        ? unitOv.unit2.trim().slice(0, 32)
        : rawUnit2;
    const unit3 = hasRowOv("unit3")
      ? String(rowOv!.unit3 ?? "").trim().slice(0, 32)
      : unitOv?.unit3 !== undefined
        ? unitOv.unit3.trim().slice(0, 32)
        : rawUnit3;

    const parsedCount2 = safeNum("count2", "missing_unit_conversion", "count2", "count2", unitOv?.count2);
    const parsedCount3 = safeNum("count3", "missing_unit_conversion", "count3", "count3", unitOv?.count3);

    // Legacy spreadsheets (e.g. الاصناف.xls rows 87, 973, 1261) occasionally repeat base unit in unit2
    // with 0 selling price, no conversion factor, and no unit3. Treat as single-unit with a warning.
    let sprice2ZeroOrEmpty = true;
    const rawSprice2Input = rawCellOrOv("sprice2", "sprice2");
    if (map.sprice2 !== undefined || hasRowOv("sprice2")) {
      try {
        const sp2Check = importNumber(rawSprice2Input, labels.sprice2, rowNumber);
        sprice2ZeroOrEmpty = sp2Check === undefined || sp2Check === 0;
      } catch {
        sprice2ZeroOrEmpty = false;
      }
    }
    if (
      unit2 &&
      normalizeHeaderCell(unit2) === normalizeHeaderCell(unit) &&
      parsedCount2.value === undefined &&
      !parsedCount2.invalid &&
      unitOv?.count2 === undefined &&
      !hasRowOv("count2") &&
      sprice2ZeroOrEmpty &&
      !unit3
    ) {
      unit2 = "";
      suspiciousUnitCount += 1;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "warning",
        category: "suspicious_unit_conversion",
        itemName: name,
        field: labels.unit2,
        fieldKey: "unit2",
        message: `الصف ${rowNumber}: الوحدة الثانية «${rawUnit2}» مطابقة للوحدة الأساسية بسعر صفر ودون معامل؛ تم اعتماد الوحدة الأساسية فقط.`,
        rawValue: rawUnit2,
        guidance: "تحذير إرشادي فقط؛ لا يمنع الاستيراد.",
      });
    }

    const pair2Key = unit2 ? normalizeUnitPairKey(2, unit, unit2) : "";
    const pair3Key = unit3 ? normalizeUnitPairKey(3, unit2 || unit, unit3) : "";

    let count2 = hasRowOv("count2")
      ? parsedCount2.value
      : unitOv?.count2 !== undefined
        ? unitOv.count2
        : parsedCount2.value ?? (pair2Key ? options.bulkUnitMappings?.[pair2Key] : undefined);
    let count3 = hasRowOv("count3")
      ? parsedCount3.value
      : unitOv?.count3 !== undefined
        ? unitOv.count3
        : parsedCount3.value ?? (pair3Key ? options.bulkUnitMappings?.[pair3Key] : undefined);

    if (unit2 && !isPureNumberText(unit2) && normalizeHeaderCell(unit2) !== normalizeHeaderCell(unit)) {
      const grp2 = ensureUnitGroup(2, unit, unit2);
      grp2.affectedRows.push(rowNumber);
      if (parsedCount2.value !== undefined && Number.isInteger(parsedCount2.value) && parsedCount2.value > 0) {
        if (!grp2.observedFactors.includes(parsedCount2.value)) {
          grp2.observedFactors.push(parsedCount2.value);
        }
      }
      if (count2 === undefined && !parsedCount2.invalid) {
        grp2.hasMissingFactor = true;
      }
      if (count2 === 1) {
        grp2.hasSuspiciousFactor = true;
      }
    }

    if (
      unit2 &&
      unit3 &&
      !isPureNumberText(unit2) &&
      !isPureNumberText(unit3) &&
      normalizeHeaderCell(unit3) !== normalizeHeaderCell(unit) &&
      normalizeHeaderCell(unit3) !== normalizeHeaderCell(unit2)
    ) {
      const grp3 = ensureUnitGroup(3, unit2, unit3);
      grp3.affectedRows.push(rowNumber);
      if (parsedCount3.value !== undefined && Number.isInteger(parsedCount3.value) && parsedCount3.value > 0) {
        if (!grp3.observedFactors.includes(parsedCount3.value)) {
          grp3.observedFactors.push(parsedCount3.value);
        }
      }
      if (count3 === undefined && !parsedCount3.invalid) {
        grp3.hasMissingFactor = true;
      }
      if (count3 === 1) {
        grp3.hasSuspiciousFactor = true;
      }
    }

    if (unit3 && !unit2) {
      missingUnitConversionCount += 1;
      hasConflict = true;
      pushIssue(
        rowErrors,
        rowWarnings,
        rowIssues,
        {
          rowNumber,
          severity: "error",
          category: "contradictory_unit",
          itemName: name,
          field: labels.unit3,
          fieldKey: "unit3",
          rawValue: unit3,
          rejectedValueDisplay: unit3,
          guidance: isPureNumberText(unit3)
            ? `القيمة «${unit3}» في حقل الوحدة الثالثة رقم وليست اسم وحدة. عدّل الصف لتسمية الوحدة ومعاملها أو اعتمد الوحدة الأساسية فقط.`
            : `الوحدة الثالثة «${unit3}» مسجلة دون الوحدة الثانية. أدخل الوحدة الثانية ومعاملها، أو انقل «${unit3}» إلى الوحدة الثانية، أو اعتمد الوحدة الأساسية فقط.`,
          equivalenceKey: "contradictory_unit:orphan_extra_units",
          message: `الصف ${rowNumber}: الوحدة الثالثة تتطلب الوحدة الثانية.`,
        },
        "collapse_orphan_extra_units",
      );
    }

    if (unit2 && (!Number.isInteger(count2) || !count2 || count2 < 1 || count2 > 1e7)) {
      missingUnitConversionCount += 1;
      if (!parsedCount2.invalid) {
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "missing_unit_conversion",
          itemName: name,
          field: labels.count2,
          fieldKey: "count2",
          message: `الصف ${rowNumber}: أدخل معاملًا صحيحًا موجبًا للوحدة الثانية «${unit2}»؛ لا يوجد معامل افتراضي.`,
          rawValue: parsedCount2.value !== undefined ? String(parsedCount2.value) : parsedCount2.rawStr,
          rejectedValueDisplay: parsedCount2.rawStr || "فارغ",
          guidance: `أدخل عدد حبات/وحدات «${unit}» في «${unit2}» هنا أو عبر لوحة التعيين الجماعي لزوج (${unit} ← ${unit2}).`,
        });
      }
    }

    if (unit3 && (!Number.isInteger(count3) || !count3 || count3 < 1 || count3 > 1e7)) {
      missingUnitConversionCount += 1;
      if (!parsedCount3.invalid) {
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "missing_unit_conversion",
          itemName: name,
          field: labels.count3,
          fieldKey: "count3",
          message: `الصف ${rowNumber}: أدخل معاملًا صحيحًا موجبًا للوحدة الثالثة «${unit3}»؛ لا يوجد معامل افتراضي.`,
          rawValue: parsedCount3.value !== undefined ? String(parsedCount3.value) : parsedCount3.rawStr,
          rejectedValueDisplay: parsedCount3.rawStr || "فارغ",
          guidance: unit2
            ? `أدخل عدد وحدات «${unit2}» في «${unit3}» هنا أو عبر لوحة التعيين الجماعي لزوج (${unit2} ← ${unit3}).`
            : `صحّح هيكل الوحدات في هذا الصف أو اعتمد الوحدة الأساسية فقط.`,
        });
      }
    }

    if (
      (unit2 && normalizeHeaderCell(unit2) === normalizeHeaderCell(unit)) ||
      (unit3 &&
        (normalizeHeaderCell(unit3) === normalizeHeaderCell(unit) ||
          normalizeHeaderCell(unit3) === normalizeHeaderCell(unit2)))
    ) {
      suspiciousUnitCount += 1;
      hasConflict = true;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "contradictory_unit",
        itemName: name,
        field: labels.unit2,
        fieldKey: "unit2",
        rawValue: unit2 || unit3,
        message: `الصف ${rowNumber}: أسماء الوحدات يجب أن تكون مختلفة.`,
      });
    }

    if (
      unit2 &&
      unit3 &&
      count2 !== undefined &&
      count3 !== undefined &&
      Number.isInteger(count2) &&
      Number.isInteger(count3) &&
      count2 * count3 > 1e7
    ) {
      suspiciousUnitCount += 1;
      hasConflict = true;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "error",
        category: "contradictory_unit",
        itemName: name,
        field: labels.count3,
        fieldKey: "count3",
        rawValue: String(count3),
        message: `الصف ${rowNumber}: حاصل معامل الوحدة الثانية والثالثة يتجاوز الحد المسموح (10,000,000).`,
      });
    }

    if (unit2 && count2 === 1) {
      suspiciousUnitCount += 1;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "warning",
        category: "suspicious_unit_conversion",
        itemName: name,
        field: labels.count2,
        fieldKey: "count2",
        message: `الصف ${rowNumber}: معامل الوحدة الثانية «${unit2}» يساوي 1 رغم اختلاف اسم الوحدة؛ تحقق من صحة العبوة.`,
        rawValue: "1",
        guidance: "تحذير إرشادي: تحقق من عدد الوحدات داخل العبوة إن لم يكن 1 فعليًا.",
      });
    }
    if (unit3 && count3 === 1) {
      suspiciousUnitCount += 1;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "warning",
        category: "suspicious_unit_conversion",
        itemName: name,
        field: labels.count3,
        fieldKey: "count3",
        message: `الصف ${rowNumber}: معامل الوحدة الثالثة «${unit3}» يساوي 1 رغم اختلاف اسم الوحدة؛ تحقق من صحة العبوة.`,
        rawValue: "1",
        guidance: "تحذير إرشادي: تحقق من عدد الوحدات داخل العبوة إن لم يكن 1 فعليًا.",
      });
    }

    const parsedQty = rowOv?.clearQuantity
      ? { value: undefined, invalid: false, rawStr: "" }
      : safeNum("quantity", "stock_quantity_not_allowed", undefined, "quantity");
    if (parsedQty.value) {
      stockQuantityViolationCount += 1;
      pushIssue(
        rowErrors,
        rowWarnings,
        rowIssues,
        {
          rowNumber,
          severity: "error",
          category: "stock_quantity_not_allowed",
          itemName: name,
          field: labels.quantity,
          fieldKey: "quantity",
          message: `الصف ${rowNumber}: الملف يحتوي كمية مخزون؛ هذا الإجراء لبطاقات الأصناف والأسعار فقط. استعد الرصيد من نسخة أو إجراء افتتاح مستقل.`,
          rawValue: String(parsedQty.value),
          equivalenceKey: "stock_quantity_not_allowed:clear_qty",
        },
        "clear_stock_quantity",
      );
    }

    const rawStatusStr = safeText("isActive", 32, "isActive", "isActive");
    const status = normalizeHeaderCell(rawStatusStr);
    if (!inactiveValues.includes(status) && !activeValues.includes(status)) {
      pushIssue(
        rowErrors,
        rowWarnings,
        rowIssues,
        {
          rowNumber,
          severity: "error",
          category: "invalid_status",
          itemName: name,
          field: labels.isActive,
          fieldKey: "isActive",
          message: `الصف ${rowNumber}: حالة الصنف غير معروفة.`,
          rawValue: rawStatusStr || status,
          equivalenceKey: `invalid_status:${status}`,
        },
        "set_status",
      );
    }

    const def = safeText("defaultUnit", 32, "defaultUnit", "defaultUnit");
    let defaultUnit = 1;
    if (def && def !== "1" && def !== unit) {
      if (def === "2" || def === unit2) defaultUnit = 2;
      else if (def === "3" || def === unit3) defaultUnit = 3;
      else {
        pushIssue(
          rowErrors,
          rowWarnings,
          rowIssues,
          {
            rowNumber,
            severity: "error",
            category: "invalid_default_unit",
            itemName: name,
            field: labels.defaultUnit,
            fieldKey: "defaultUnit",
            message: `الصف ${rowNumber}: الوحدة الافتراضية غير معروفة.`,
            rawValue: def,
            equivalenceKey: `invalid_default_unit:${normalizeHeaderCell(def)}`,
          },
          "set_default_unit_base",
        );
      }
    }
    if ((defaultUnit === 2 && !unit2) || (defaultUnit === 3 && !unit3)) {
      pushIssue(
        rowErrors,
        rowWarnings,
        rowIssues,
        {
          rowNumber,
          severity: "error",
          category: "invalid_default_unit",
          itemName: name,
          field: labels.defaultUnit,
          fieldKey: "defaultUnit",
          rawValue: def,
          equivalenceKey: `invalid_default_unit:incomplete_${defaultUnit}`,
          message: `الصف ${rowNumber}: الوحدة الافتراضية غير مكتملة.`,
        },
        "set_default_unit_base",
      );
    }

    // Date parsing: Excel Date cells, Excel serial dates, ISO dates, Arabic dates e.g. "26/01/2026 12:00:00 ص"
    let expiryDate = "";
    let rawExpiryInput = "";
    if (map.expiryDate !== undefined || hasRowOv("expiryDate")) {
      const rawExpiry = hasRowOv("expiryDate") ? rowOv!.expiryDate : row[map.expiryDate!];
      rawExpiryInput = rawExpiry === undefined || rawExpiry === null ? "" : String(rawExpiry).trim();
      const dateResult = parseSpreadsheetDateValue(rawExpiry);
      if (dateResult.iso) {
        expiryDate = dateResult.iso;
      } else if (dateResult.isInvalid) {
        invalidDateCount += 1;
        pushIssue(
          rowErrors,
          rowWarnings,
          rowIssues,
          {
            rowNumber,
            severity: "error",
            category: "invalid_date",
            itemName: name,
            field: labels.expiryDate,
            fieldKey: "expiryDate",
            message: dateResult.isLegacyShortYear
              ? `الصف ${rowNumber}: تاريخ الانتهاء بسنة مختصرة (${dateResult.rawText}) غير واضح؛ اكتب سنة من 4 أرقام مثل YYYY-MM-DD أو DD/MM/YYYY.`
              : `الصف ${rowNumber}: تاريخ الانتهاء «${dateResult.rawText}» غير صالح؛ يقبل YYYY-MM-DD أو DD/MM/YYYY أو صيغة Excel والتاريخ العربي.`,
            rawValue: dateResult.rawText,
            equivalenceKey: `invalid_date:${dateResult.rawText}`,
          },
          "set_or_clear_expiry_date",
        );
      }
    }

    const purchaseOverrideActive = hasRowOv("purchasePrice");
    const referenceRes = safeNum(
      "avgCost",
      "invalid_price",
      purchaseOverrideActive && map.defaultPurchasePrice === undefined ? "purchasePrice" : undefined,
      "purchasePrice",
    );
    const defaultPurchaseRes = safeNum(
      "defaultPurchasePrice",
      "invalid_price",
      purchaseOverrideActive && map.defaultPurchasePrice !== undefined ? "purchasePrice" : undefined,
      "purchasePrice",
    );
    const sellingRes = safeNum("sellingPrice", "invalid_price", "sellingPrice", "sellingPrice");
    const sprice2Res = safeNum("sprice2", "invalid_price", "sprice2", "sprice2");
    const sprice3Res = safeNum("sprice3", "invalid_price", "sprice3", "sprice3");
    const minRes = safeNum("minThreshold", "invalid_price", "minThreshold", "minThreshold");

    const reference = purchaseOverrideActive && map.defaultPurchasePrice !== undefined ? undefined : referenceRes.value;
    const defaultPurchasePrice = defaultPurchaseRes.value;
    const selling = sellingRes.value;
    const sprice2 = sprice2Res.value;
    const sprice3 = sprice3Res.value;
    const min = minRes.value;

    if ((!unit2 && (parsedCount2.value || sprice2)) || (!unit3 && (parsedCount3.value || sprice3))) {
      missingUnitConversionCount += 1;
      hasConflict = true;
      pushIssue(
        rowErrors,
        rowWarnings,
        rowIssues,
        {
          rowNumber,
          severity: "error",
          category: "contradictory_unit",
          itemName: name,
          field: !unit2 ? labels.unit2 : labels.unit3,
          fieldKey: !unit2 ? "unit2" : "unit3",
          rawValue: !unit2 ? String(sprice2 ?? parsedCount2.value ?? "") : String(sprice3 ?? parsedCount3.value ?? ""),
          guidance: !unit2
            ? "أدخل اسم الوحدة الثانية ومعاملها، أو صفّر سعر/معامل الوحدة الثانية لاعتماد الوحدة الأساسية فقط."
            : "أدخل اسم الوحدة الثالثة ومعاملها، أو صفّر سعر/معامل الوحدة الثالثة.",
          equivalenceKey: "contradictory_unit:orphan_extra_units",
          message: `الصف ${rowNumber}: معامل أو سعر وحدة إضافية دون اسم الوحدة.`,
        },
        "collapse_orphan_extra_units",
      );
    }

    for (const [label, fieldKey, value] of [
      [labels.avgCost, "purchasePrice", reference],
      [labels.defaultPurchasePrice, "purchasePrice", defaultPurchasePrice],
      [labels.sellingPrice, "sellingPrice", selling],
      [labels.sprice2, "sprice2", sprice2],
      [labels.sprice3, "sprice3", sprice3],
    ] as const) {
      if (value !== undefined && Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) {
        invalidPriceCount += 1;
        pushIssue(rowErrors, rowWarnings, rowIssues, {
          rowNumber,
          severity: "error",
          category: "invalid_price",
          itemName: name,
          field: label,
          fieldKey,
          message: `الصف ${rowNumber}: ${label} يجب أن يكون بمنزلتين عشريتين كحد أقصى.`,
          rawValue: String(value),
        });
      }
    }
    if (referenceRes.invalid || defaultPurchaseRes.invalid || sellingRes.invalid || sprice2Res.invalid || sprice3Res.invalid) {
      invalidPriceCount += 1;
    }

    if (
      !reportCardsOnly &&
      !referenceRes.invalid &&
      !defaultPurchaseRes.invalid &&
      !sellingRes.invalid &&
      reference === undefined &&
      defaultPurchasePrice === undefined &&
      selling === undefined
    ) {
      missingPriceCount += 1;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "warning",
        category: "missing_price",
        itemName: name,
        field: "الأسعار",
        fieldKey: "sellingPrice",
        message: `الصف ${rowNumber}: لم يُحدد سعر شراء أو سعر بيع (قيمة مفقودة وليست صفرًا).`,
        guidance: "تحذير فقط: يمكن استيراد البطاقة بدون سعر افتراضي وتحديده لاحقًا في الفاتورة.",
      });
    }

    if (
      unit2 &&
      count2 !== undefined &&
      count2 > 1 &&
      selling !== undefined &&
      sprice2 !== undefined &&
      sprice2 > 0 &&
      sprice2 < selling
    ) {
      suspiciousUnitCount += 1;
      pushIssue(rowErrors, rowWarnings, rowIssues, {
        rowNumber,
        severity: "warning",
        category: "suspicious_unit_conversion",
        itemName: name,
        field: labels.sprice2,
        fieldKey: "sprice2",
        rawValue: String(sprice2),
        message: `الصف ${rowNumber}: سعر بيع الوحدة الثانية (${sprice2}) أقل من سعر الوحدة الأساسية (${selling}) رغم أن المعامل ${count2}.`,
        guidance: "تحذير إرشادي: تحقق من سعر بيع الوحدة الثانية مقارنة بالوحدة الأساسية.",
      });
    }

    const rawCurrencyText = safeText("currencyCode", 32, "currencyCode", "currencyCode");
    const currencyCode = rawCurrencyText || trimmedDefaultCurrency || "غير محددة";

    if (currencyCode && currencyCode !== "غير محددة") {
      if (options.nativeBaseCurrencyOnly && currencyCode !== "ريال") {
        missingCurrencyCount += 1;
        pushIssue(
          rowErrors,
          rowWarnings,
          rowIssues,
          {
            rowNumber,
            severity: "error",
            category: "missing_currency",
            itemName: name,
            field: labels.currencyCode,
            fieldKey: "currencyCode",
            rawValue: currencyCode,
            rejectedValueDisplay: currencyCode,
            equivalenceKey: `native_base_currency:${normalizeHeaderCell(currencyCode)}`,
            guidance: "الأندرويد المحلي يدعم الريال فقط لبطاقات الأصناف حاليًا؛ بدّل العملة إلى «ريال» أو أنشئها على الويب.",
            message: `الصف ${rowNumber}: عملة الصنف المحلي المدعومة حاليًا هي «ريال»؛ القيمة «${currencyCode}» مرفوضة في الترحيل المحلي.`,
          },
          "native_base_currency_only",
        );
      } else if (knownCurrencySet.size > 0 && !knownCurrencySet.has(normalizeHeaderCell(currencyCode))) {
        missingCurrencyCount += 1;
        pushIssue(
          rowErrors,
          rowWarnings,
          rowIssues,
          {
            rowNumber,
            severity: "error",
            category: "missing_currency",
            itemName: name,
            field: labels.currencyCode,
            fieldKey: "currencyCode",
            rawValue: currencyCode,
            rejectedValueDisplay: currencyCode,
            equivalenceKey: `missing_currency:${normalizeHeaderCell(currencyCode)}`,
            guidance: `أضف العملة «${currencyCode}» إلى دليل العملات عبر (+) أو بدّلها إلى عملة معرفة في المنشأة.`,
            message: `الصف ${rowNumber}: العملة «${currencyCode}» غير معرّفة في المنشأة؛ لم يُقبل الصف.`,
          },
          "create_or_map_currency",
        );
      }
    }

    const classification = safeText("classification", 80, "classification", "classification");
    const purchaseEffective = defaultPurchasePrice !== undefined ? defaultPurchasePrice : reference;

    let builtItem: ImportedInventoryItemInput | undefined;
    if (rowErrors.length === 0) {
      builtItem = {
        ...(legacyIdNum !== undefined ? { legacyId: legacyIdNum } : {}),
        name,
        ...(classification ? { classification } : {}),
        sku,
        unit,
        ...(reference !== undefined ? { catalogReferenceCost: reference } : {}),
        ...(defaultPurchasePrice !== undefined ? { defaultPurchasePrice } : {}),
        ...(selling !== undefined ? { sellingPrice: selling } : {}),
        ...(unit2 ? { unit2, count2, ...(sprice2 !== undefined ? { sprice2 } : {}) } : {}),
        ...(unit3 ? { unit3, count3, ...(sprice3 !== undefined ? { sprice3 } : {}) } : {}),
        defaultUnit,
        currencyCode,
        isActive: activeValues.includes(status),
        ...(min !== undefined ? { minThreshold: min } : {}),
        ...(expiryDate ? { expiryDate } : {}),
      };
      if (!existingMatchReason) {
        newItemsCount += 1;
        validItems.push(builtItem);
      }
    } else {
      invalidRowsCount += 1;
    }

    const rowFields: AnalyzedItemRowFields = {
      legacyId: legacyIdText,
      name,
      sku,
      unit,
      purchasePrice:
        purchaseOverrideActive
          ? String(rowOv!.purchasePrice ?? "")
          : purchaseEffective !== undefined
            ? String(purchaseEffective)
            : defaultPurchaseRes.rawStr || referenceRes.rawStr,
      sellingPrice: selling !== undefined ? String(selling) : sellingRes.rawStr,
      unit2,
      count2: count2 !== undefined ? String(count2) : parsedCount2.rawStr,
      sprice2: sprice2 !== undefined ? String(sprice2) : sprice2Res.rawStr,
      unit3,
      count3: count3 !== undefined ? String(count3) : parsedCount3.rawStr,
      sprice3: sprice3 !== undefined ? String(sprice3) : sprice3Res.rawStr,
      currencyCode: currencyCode === "غير محددة" ? "" : currencyCode,
      isActive: inactiveValues.includes(status) ? "خامل" : activeValues.includes(status) ? "نشط" : (rawStatusStr || "نشط"),
      defaultUnit: def || String(defaultUnit),
      expiryDate: expiryDate || rawExpiryInput,
      minThreshold: min !== undefined ? String(min) : minRes.rawStr,
      classification,
      quantity: parsedQty.value !== undefined ? String(parsedQty.value) : parsedQty.rawStr,
    };

    analyzedRows.push({
      rowNumber,
      status: rowErrors.length > 0 ? "error" : existingMatchReason ? "existing" : "new",
      itemName: name || "—",
      sku,
      legacyIdText,
      unit,
      purchasePriceDisplay: purchaseEffective !== undefined ? String(purchaseEffective) : "غير محدد",
      sellingPriceDisplay: selling !== undefined ? String(selling) : "غير محدد",
      currencyCode,
      expiryDate,
      fields: rowFields,
      item: builtItem,
      errors: rowErrors,
      warnings: rowWarnings,
      rowIssues,
      hasDuplicate,
      hasInFileDuplicate,
      hasConflict,
      isEdited,
      existingMatchReason,
    });
  }

  // Flag contradictory factors across rows sharing the same unit pair in this workbook
  for (const grp of unitGroupMap.values()) {
    if (grp.observedFactors.length > 1) {
      grp.hasSuspiciousFactor = true;
      suspiciousUnitCount += 1;
      issues.push({
        rowNumber: grp.affectedRows[0] ?? 0,
        severity: "warning",
        category: "contradictory_unit",
        itemName: `${grp.baseUnit} ← ${grp.targetUnit}`,
        field: grp.level === 2 ? "معامل الوحدة الثانية" : "معامل الوحدة الثالثة",
        fieldKey: grp.level === 2 ? "count2" : "count3",
        rawValue: grp.observedFactors.join("، "),
        rejectedValueDisplay: grp.observedFactors.join("، "),
        guidance: "تحذير إرشادي: توحيد معامل التحويل اختياري إن كانت العبوات متطابقة.",
        message: `تحذير معاملات متباينة للوحدة (${grp.baseUnit} ← ${grp.targetUnit}): وُجدت المعاملات (${grp.observedFactors.join("، ")}) عبر الصفوف ${grp.affectedRows.slice(0, 10).join("، ")}.`,
      });
      warningCount += 1;
    }
  }

  const unitGroups = [...unitGroupMap.values()].filter(
    (g) => g.hasMissingFactor || g.hasSuspiciousFactor || g.mappedFactor !== undefined,
  );

  const bulkIssueGroups = [...bulkIssueMap.values()];

  return {
    sheetName,
    hasCurrencyColumn,
    notices,
    headerError: "",
    totalRows,
    skippedBlankRows,
    newItemsCount,
    existingItemsCount,
    invalidRowsCount,
    duplicateIdCount,
    duplicateBarcodeCount,
    conflictCount,
    invalidDateCount,
    missingUnitConversionCount,
    suspiciousUnitCount,
    invalidPriceCount,
    missingPriceCount,
    missingCurrencyCount,
    stockQuantityViolationCount,
    errorCount,
    warningCount,
    issues,
    unitGroups,
    bulkIssueGroups,
    rows: analyzedRows,
    validItems,
  };
}

export function parseItemsWorkbook(
  book: WorkBook,
  defaultCurrency: CurrencyCode = "ريال",
  options: { sheetName?: string; requireExplicitCurrency?: boolean } = {},
): ParsedItemsImportResult {
  const analysis = analyzeItemsWorkbook(book, defaultCurrency, options);
  if (analysis.headerError) throw new Error(analysis.headerError);
  const firstBlockingError = analysis.issues.find((i) => i.severity === "error");
  if (firstBlockingError) throw new Error(firstBlockingError.message);
  if (!analysis.validItems.length) throw new Error("الورقة لا تحتوي على أصناف.");
  return {
    items: analysis.validItems,
    skippedRows: analysis.skippedBlankRows,
    sheetName: analysis.sheetName,
    notices: analysis.notices,
  };
}
