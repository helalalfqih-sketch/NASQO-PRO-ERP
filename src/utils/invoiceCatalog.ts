import { matchesArabicSearch, normalizeArabicSearch } from "../accounting";
import type { InventoryItemRecord } from "../types";

export function catalogItemFamilyId(item: InventoryItemRecord): string {
  return item.catalogSourceItemId || item.legacySourceItemId || item.id;
}

export type CatalogItemWarehouseBalanceSummary = {
  rowId: string;
  warehouseId: string;
  quantity: number;
  avgCost: number;
  approvedValue: number;
  quantityUnverified: boolean;
  costUnverified: boolean;
};

export type CatalogItemSummary = {
  familyId: string;
  card: InventoryItemRecord;
  totalVerifiedQuantity: number;
  totalApprovedValue: number;
  warehouseBalances: CatalogItemWarehouseBalanceSummary[];
};

/** Resolve an existing warehouse-specific balance row across both Web and Hybrid. */
export function resolveWarehouseItemBalance(
  inventory: readonly InventoryItemRecord[],
  item: InventoryItemRecord,
  warehouseId: string,
): InventoryItemRecord | null {
  if (!warehouseId) return null;
  const targetFamily = catalogItemFamilyId(item);
  const matches = inventory.filter(
    (candidate) => candidate.warehouseId === warehouseId && catalogItemFamilyId(candidate) === targetFamily,
  );
  if (matches.length === 0) return null;
  return matches.find((candidate) => !candidate.quantityUnverified) ?? matches[0] ?? null;
}

/**
 * Group inventory rows by authoritative catalog identity so multi-warehouse balances
 * never duplicate catalog cards or embed warehouse-specific stock in master metadata.
 */
export function aggregateCatalogItemSummary(inventory: readonly InventoryItemRecord[]): CatalogItemSummary[] {
  const byId = new Map(inventory.map((item) => [item.id, item]));
  const groups = new Map<string, InventoryItemRecord[]>();
  for (const item of inventory) {
    const family = catalogItemFamilyId(item);
    const list = groups.get(family);
    if (list) list.push(item);
    else groups.set(family, [item]);
  }
  const result: CatalogItemSummary[] = [];
  for (const [familyId, rows] of groups) {
    const master = byId.get(familyId) ?? rows[0];
    const warehouseBalances: CatalogItemWarehouseBalanceSummary[] = [];
    let totalVerifiedQuantity = 0;
    let totalApprovedValue = 0;
    for (const row of rows) {
      if (!row.warehouseId) continue;
      const qty = Number(row.quantity ?? 0);
      const avg = Number(row.avgCost ?? 0);
      const qUnv = Boolean(row.quantityUnverified);
      const cUnv = Boolean(row.costUnverified);
      const val = qUnv ? 0 : cUnv ? (Number.isFinite(row.approvedStockValue) ? Number(row.approvedStockValue) : 0) : qty * avg;
      if (!qUnv) {
        totalVerifiedQuantity += qty;
      }
      totalApprovedValue += val;
      warehouseBalances.push({
        rowId: row.id,
        warehouseId: row.warehouseId,
        quantity: qty,
        avgCost: avg,
        approvedValue: val,
        quantityUnverified: qUnv,
        costUnverified: cUnv,
      });
    }
    result.push({
      familyId,
      card: {
        ...master,
        warehouseId: "",
        quantity: totalVerifiedQuantity,
        avgCost: totalVerifiedQuantity > 0 ? totalApprovedValue / totalVerifiedQuantity : Number(master.avgCost ?? 0),
      },
      totalVerifiedQuantity,
      totalApprovedValue,
      warehouseBalances,
    });
  }
  return result;
}

/** Resolve an existing balance only; never create a location or move stock. */
export function invoiceItemAtWarehouse(
  inventory: readonly InventoryItemRecord[], item: InventoryItemRecord, warehouseId: string, hybridLocal: boolean,
): InventoryItemRecord {
  if (!hybridLocal || !warehouseId) return item;
  const matches = inventory.filter(candidate => candidate.warehouseId === warehouseId && catalogItemFamilyId(candidate) === catalogItemFamilyId(item));
  return matches.find(candidate => !candidate.quantityUnverified) ?? matches[0] ?? item;
}

export function invoiceItemStockLocations(inventory: readonly InventoryItemRecord[], item: InventoryItemRecord): InventoryItemRecord[] {
  return inventory.filter(candidate => catalogItemFamilyId(candidate) === catalogItemFamilyId(item) && candidate.warehouseId &&
    candidate.quantity > 0 && !candidate.quantityUnverified && !candidate.costUnverified && candidate.isActive !== false);
}

/** A warehouse change must not silently change the selected unit's meaning. */
export function invoiceUnitMatches(a: InventoryItemRecord, b: InventoryItemRecord, unitNum: 1 | 2 | 3): boolean {
  if ((a.unit || "حبة") !== (b.unit || "حبة")) return false;
  if (unitNum === 1) return true;
  if (!a.unit2 || a.unit2 !== b.unit2 || !a.count2 || a.count2 <= 0 || a.count2 !== b.count2) return false;
  return unitNum === 2 || Boolean(a.unit3 && a.unit3 === b.unit3 && a.count3 && a.count3 > 0 && a.count3 === b.count3);
}

/** Catalog lookup only: returns existing records and never approves or changes stock. */
export function findInvoiceCatalogItems(
  inventory: readonly InventoryItemRecord[],
  query: string,
  warehouseId: string,
  hybridLocal: boolean,
  options?: { activeOnly?: boolean; classification?: string },
): InventoryItemRecord[] {
  const normalized = normalizeArabicSearch(query);
  if (!normalized) return [];
  const activeOnly = Boolean(options?.activeOnly);
  const classFilter = options?.classification ? normalizeArabicSearch(options.classification) : "";
  const families = new Map<string, InventoryItemRecord[]>();
  for (const item of inventory) {
    if (activeOnly && item.isActive === false) continue;
    if (classFilter && normalizeArabicSearch(item.classification ?? "") !== classFilter) continue;
    // Imported or multi-warehouse balances can have distinct operational IDs.
    // Only an explicit catalog/legacy source link joins them; matching names/SKUs never imply identity.
    const family = (hybridLocal || item.catalogSourceItemId || item.legacySourceItemId)
      ? catalogItemFamilyId(item)
      : item.id;
    const variants = families.get(family) ?? [];
    variants.push(item);
    families.set(family, variants);
  }
  const candidates: InventoryItemRecord[] = [];
  const preference = (item: InventoryItemRecord, family: string) => {
    if (warehouseId && item.warehouseId === warehouseId) return item.quantityUnverified === true ? 1 : 0;
    return item.id === family ? 2 : 3;
  };
  for (const [family, variants] of families) {
    if (!variants.some((item) => matchesArabicSearch(
      `${item.name} ${item.sku ?? ""} ${item.classification ?? ""} ${item.legacyId ?? ""} ${item.id} ${item.legacySourceItemId ?? ""} ${item.unit} ${item.unit2 ?? ""} ${item.unit3 ?? ""}`,
      normalized,
    ))) continue;
    candidates.push(variants.reduce((best, item) => preference(item, family) < preference(best, family) ? item : best));
  }
  return candidates.sort((a, b) => {
    const aExact = normalizeArabicSearch(a.sku ?? "") === normalized || normalizeArabicSearch(String(a.legacyId ?? "")) === normalized || normalizeArabicSearch(a.id) === normalized ? 0 : 1;
    const bExact = normalizeArabicSearch(b.sku ?? "") === normalized || normalizeArabicSearch(String(b.legacyId ?? "")) === normalized || normalizeArabicSearch(b.id) === normalized ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aPrefix = normalizeArabicSearch(a.name).startsWith(normalized) ? 0 : 1;
    const bPrefix = normalizeArabicSearch(b.name).startsWith(normalized) ? 0 : 1;
    if (aPrefix !== bPrefix) return aPrefix - bPrefix;
    return Number(b.warehouseId === warehouseId) - Number(a.warehouseId === warehouseId);
  }).slice(0, 10);
}
