import type { InventoryItemRecord } from "../types";
import { getCatalogReferenceCost } from "./catalogCosts";
import { parseSpreadsheetDateValue } from "./dateUtils";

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
    ["رقم الصنف", "اسم الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "العملة", "الوحدة 2", "count2", "سعر البيع 2", "الوحدة 3", "count3", "سعر البيع 3", "الوحدة الافتراضية", "الحالة", "حد الطلب", "تاريخ الانتهاء", "سعر الشراء الافتراضي"],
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
