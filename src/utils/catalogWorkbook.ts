import type { InventoryItemRecord } from "../types";
import { getCatalogReferenceCost } from "./catalogCosts";
import { parseSpreadsheetDateValue } from "./dateUtils";
import type { ItemsImportAnalysis } from "./importItemsFile";

export function catalogCardsForReport(items: readonly InventoryItemRecord[], selected?: ReadonlySet<string>): InventoryItemRecord[] {
  const byId = new Map(items.map(item => [item.id, item]));
  const cards = new Map<string, InventoryItemRecord>();
  for (const item of items) {
    if (selected && !selected.has(item.id)) continue;
    const id = item.catalogSourceItemId || item.legacySourceItemId || item.id;
    if (!cards.has(id)) cards.set(id, byId.get(id) || item);
  }
  return [...cards.values()];
}

export function catalogCardRows(items: readonly InventoryItemRecord[]) {
  return [
    ["رقم الصنف", "اسم الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "العملة", "الوحدة 2", "count2", "سعر البيع 2", "الوحدة 3", "count3", "سعر البيع 3", "الوحدة الافتراضية", "الحالة", "حد الطلب", "تاريخ الانتهاء", "سعر الشراء الافتراضي", "التصنيف"],
    ...catalogCardsForReport(items).map(item => {
      const refCost = getCatalogReferenceCost(item);
      const defaultPurchase = item.defaultPurchasePrice !== undefined && item.defaultPurchasePrice !== null
        ? item.defaultPurchasePrice
        : undefined;
      const exportExpiry = item.expiryDate
        ? (parseSpreadsheetDateValue(item.expiryDate).iso ?? item.expiryDate)
        : "";
      return [
        item.legacyId !== undefined && item.legacyId !== null ? String(item.legacyId) : item.id,
        item.name,
        item.sku !== undefined && item.sku !== null ? String(item.sku) : "",
        item.unit,
        refCost !== undefined ? refCost : (defaultPurchase !== undefined ? defaultPurchase : ""),
        item.sellingPrice !== undefined && item.sellingPrice !== null ? item.sellingPrice : "",
        item.currencyCode || "ريال",
        item.unit2 || "",
        item.unit2 ? (item.count2 ?? "") : "",
        item.unit2 ? (item.sprice2 !== undefined && item.sprice2 !== null ? item.sprice2 : "") : "",
        item.unit3 || "",
        item.unit3 ? (item.count3 ?? "") : "",
        item.unit3 ? (item.sprice3 !== undefined && item.sprice3 !== null ? item.sprice3 : "") : "",
        item.defaultUnit ?? 1,
        item.isActive === false ? "خامل" : "نشط",
        item.minThreshold !== undefined && item.minThreshold !== null ? item.minThreshold : "",
        exportExpiry,
        defaultPurchase !== undefined ? defaultPurchase : "",
        item.classification || "",
      ];
    }),
  ];
}

export const CATALOG_IMPORT_TEMPLATE_HEADERS = [
  "الصنف",
  "الباركود",
  "الوحدة الأولى",
  "سعر الشراء",
  "سعر البيع",
  "الوحدة الثانية اختياري",
  "معامل التحويل",
  "سعر البيع",
  "الوحدة الثالثة اختياري",
  "معامل التحويل",
  "سعر البيع",
  "رقم الوحدة الافتراضية",
  "تاريخ الانتهاء",
] as const;

export function catalogTemplateRows(items?: readonly InventoryItemRecord[]) {
  if (!items || items.length === 0) {
    return [
      [...CATALOG_IMPORT_TEMPLATE_HEADERS],
      ["منتج 1", "001-3099", "حبة", 1000, 1500, "درزن", 6, 9000, "كرتون", 2, 18000, 1, "2024-12-20"],
    ];
  }
  return [
    [...CATALOG_IMPORT_TEMPLATE_HEADERS],
    ...catalogCardsForReport(items).map((item) => {
      const refCost = getCatalogReferenceCost(item);
      const defaultPurchase =
        item.defaultPurchasePrice !== undefined && item.defaultPurchasePrice !== null
          ? item.defaultPurchasePrice
          : undefined;
      const purchaseVal =
        defaultPurchase !== undefined ? defaultPurchase : refCost !== undefined ? refCost : "";
      const exportExpiry = item.expiryDate
        ? parseSpreadsheetDateValue(item.expiryDate).iso ?? item.expiryDate
        : "";
      return [
        item.name,
        item.sku !== undefined && item.sku !== null ? String(item.sku) : "",
        item.unit || "حبة",
        purchaseVal,
        item.sellingPrice !== undefined && item.sellingPrice !== null ? item.sellingPrice : "",
        item.unit2 || "",
        item.unit2 ? (item.count2 ?? "") : "",
        item.unit2 ? (item.sprice2 !== undefined && item.sprice2 !== null ? item.sprice2 : "") : "",
        item.unit3 || "",
        item.unit3 ? (item.count3 ?? "") : "",
        item.unit3 ? (item.sprice3 !== undefined && item.sprice3 !== null ? item.sprice3 : "") : "",
        item.defaultUnit ?? 1,
        exportExpiry,
      ];
    }),
  ];
}

export async function buildCatalogImportTemplateXlsxBytes(
  items?: readonly InventoryItemRecord[],
): Promise<Uint8Array> {
  const x = await import("xlsx");
  const book = x.utils.book_new();
  const rows = catalogTemplateRows(items);
  const sheet = x.utils.aoa_to_sheet(rows);
  sheet["!views"] = [{ RTL: true }];
  sheet["!cols"] = [28, 18, 14, 14, 14, 20, 14, 14, 20, 14, 14, 18, 16].map((wch) => ({ wch }));
  for (let rowIdx = 1; rowIdx < rows.length; rowIdx++) {
    for (const colIdx of [1, 12]) {
      const addr = x.utils.encode_cell({ r: rowIdx, c: colIdx });
      const cell = sheet[addr];
      if (cell && cell.v !== undefined && cell.v !== "") {
        cell.t = "s";
        cell.v = String(cell.v);
        cell.z = "@";
      }
    }
  }
  x.utils.book_append_sheet(book, sheet, "Sheet1");
  return new Uint8Array(x.write(book, { type: "array", bookType: "xlsx", compression: true }));
}

function rejectedIssueCategoryLabel(category: string): string {
  switch (category) {
    case "missing_name":
      return "اسم مفقود";
    case "duplicate_id":
      return "رقم مكرر";
    case "duplicate_barcode":
      return "باركود مكرر";
    case "conflict":
      return "تعارض هوية";
    case "invalid_date":
      return "تاريخ غير صالح";
    case "missing_unit_conversion":
      return "معامل وحدة مفقود";
    case "contradictory_unit":
      return "تعارض وحدات";
    case "invalid_price":
      return "سعر غير صالح";
    case "missing_currency":
      return "عملة غير معرّفة";
    case "stock_quantity_not_allowed":
      return "كمية مخزون ممنوعة";
    case "invalid_status":
      return "حالة غير معروفة";
    case "invalid_default_unit":
      return "وحدة افتراضية غير صالحة";
    case "text_limit":
      return "تجاوز طول النص";
    default:
      return "خطأ تحقق";
  }
}

export async function buildRejectedCatalogRowsXlsxBytes(
  analysis: ItemsImportAnalysis,
): Promise<Uint8Array> {
  const rejectedRows = analysis.rows.filter((r) => r.status === "error");
  if (rejectedRows.length === 0) {
    throw new Error("لا توجد صفوف مرفوضة لتصديرها.");
  }

  const x = await import("xlsx");
  const book = x.utils.book_new();

  const cardHeaders = [
    "رقم الصنف",
    "اسم الصنف",
    "الباركود",
    "الوحدة",
    "سعر الشراء",
    "سعر البيع",
    "العملة",
    "الوحدة 2",
    "count2",
    "سعر البيع 2",
    "الوحدة 3",
    "count3",
    "سعر البيع 3",
    "الوحدة الافتراضية",
    "الحالة",
    "حد الطلب",
    "تاريخ الانتهاء",
    "سعر الشراء الافتراضي",
    "رقم الصف الأصلي",
    "الحقول المرفوضة",
    "القيم المرفوضة",
    "رسائل التحقق",
    "إرشاد التصحيح",
  ];

  const cardRows: unknown[][] = [cardHeaders];
  const detailRows: unknown[][] = [
    [
      "رقم الصف",
      "اسم الصنف",
      "الباركود",
      "الحقل",
      "القيمة المرفوضة",
      "نوع المشكلة",
      "رسالة الخطأ الدقيقة",
      "إرشاد التصحيح",
    ],
  ];

  for (const row of rejectedRows) {
    const errIssues = row.rowIssues.filter((i) => i.severity === "error");
    const fieldsSummary = errIssues.map((i) => i.field).join(" | ");
    const valuesSummary = errIssues.map((i) => `${i.field}: ${i.rejectedValueDisplay ?? (i.rawValue || "فارغ")}`).join(" | ");
    const messagesSummary = errIssues.map((i) => i.message).join("\n");
    const guidanceSummary = errIssues.map((i) => i.guidance || "").filter(Boolean).join("\n");

    const f = row.fields;
    cardRows.push([
      f.legacyId,
      f.name,
      f.sku,
      f.unit,
      f.purchasePrice,
      f.sellingPrice,
      f.currencyCode,
      f.unit2,
      f.count2,
      f.sprice2,
      f.unit3,
      f.count3,
      f.sprice3,
      f.defaultUnit,
      f.isActive,
      f.minThreshold,
      f.expiryDate,
      f.purchasePrice,
      row.rowNumber,
      fieldsSummary,
      valuesSummary,
      messagesSummary,
      guidanceSummary,
    ]);

    for (const iss of errIssues) {
      detailRows.push([
        row.rowNumber,
        row.itemName,
        f.sku,
        iss.field,
        iss.rejectedValueDisplay ?? (iss.rawValue || "فارغ"),
        rejectedIssueCategoryLabel(iss.category),
        iss.message,
        iss.guidance || "",
      ]);
    }
  }

  const cardSheet = x.utils.aoa_to_sheet(cardRows);
  cardSheet["!views"] = [{ RTL: true }];
  cardSheet["!cols"] = [
    12, 28, 18, 12, 14, 14, 12, 14, 10, 14, 14, 10, 14, 14, 10, 12, 14, 16, 12, 24, 26, 44, 44,
  ].map((wch) => ({ wch }));
  for (let rowIdx = 1; rowIdx < cardRows.length; rowIdx++) {
    for (const colIdx of [0, 2, 16]) {
      const addr = x.utils.encode_cell({ r: rowIdx, c: colIdx });
      const cell = cardSheet[addr];
      if (cell && cell.v !== undefined && cell.v !== "") {
        cell.t = "s";
        cell.v = String(cell.v);
        cell.z = "@";
      }
    }
  }
  x.utils.book_append_sheet(book, cardSheet, "بطاقات الأصناف");

  const detailSheet = x.utils.aoa_to_sheet(detailRows);
  detailSheet["!views"] = [{ RTL: true }];
  detailSheet["!cols"] = [10, 28, 18, 22, 20, 20, 48, 48].map((wch) => ({ wch }));
  for (let rowIdx = 1; rowIdx < detailRows.length; rowIdx++) {
    const addr = x.utils.encode_cell({ r: rowIdx, c: 2 });
    const cell = detailSheet[addr];
    if (cell && cell.v !== undefined && cell.v !== "") {
      cell.t = "s";
      cell.v = String(cell.v);
      cell.z = "@";
    }
  }
  x.utils.book_append_sheet(book, detailSheet, "تفاصيل الأخطاء");

  return new Uint8Array(x.write(book, { type: "array", bookType: "xlsx", compression: true }));
}
