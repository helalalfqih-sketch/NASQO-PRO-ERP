/**
 * AUDIT-01: Domain-neutral routing contract for ordinary item-master creation.
 *
 * Enforced across `openInventoryAdd`, `ItemsCatalogPage`, `ReferenceItemCreateDialog`,
 * and `QrScannerModal` via `CANONICAL_ITEM_MASTER_ROUTE` (`canonicalMasterRouteFor`)
 * and `assertMasterOnlyItemCandidate`. Ordinary card creation neither posts stock
 * nor replaces opening-stock / count / adjustment flows.
 *
 * Source authority: AGENTS.md; CAT-PRICE-001 (#50); ERP-FRAMEWORK-360 (#56).
 */
export const CANONICAL_ITEM_MASTER_ROUTE = "items-catalog" as const;

export type ItemEntryIntent =
  | "ordinary-add-item"
  | "opening-stock"
  | "stock-count"
  | "stock-adjustment";

/** No stock operation may be silently reinterpreted as ordinary item creation. */
export function canonicalMasterRouteFor(intent: ItemEntryIntent): typeof CANONICAL_ITEM_MASTER_ROUTE | null {
  return intent === "ordinary-add-item" ? CANONICAL_ITEM_MASTER_ROUTE : null;
}

type MasterOnlyItemCandidate = Readonly<{
  name: string;
  quantity?: number;
  avgCost?: number;
  defaultPurchasePrice?: number | null;
  sellingPrice?: number;
  warehouseId?: string;
}>;

/**
 * Fail closed on posting-like fields at a master-only call site.
 * This is not a monetary parser or an authoritative service validation layer.
 * Do NOT normalize amounts or change the caller's input (including null/zero).
 */
export function assertMasterOnlyItemCandidate<T extends MasterOnlyItemCandidate>(candidate: T): T {
  if (typeof candidate.name !== "string" || !candidate.name.trim()) {
    throw new Error("اسم الصنف مطلوب");
  }
  if (candidate.quantity !== undefined && (!Number.isFinite(candidate.quantity) || candidate.quantity !== 0)) {
    throw new Error("إنشاء بطاقة الصنف لا يرحّل كمية مخزون؛ استخدم العملية المخزنية المعتمدة");
  }
  if (candidate.avgCost !== undefined && (!Number.isFinite(candidate.avgCost) || candidate.avgCost !== 0)) {
    throw new Error("إنشاء بطاقة الصنف لا يعتمد تكلفة مخزون؛ احتفظ بالتسعير منفصلًا");
  }
  // Reject unsupported posting instructions, even if an untyped legacy caller
  // smuggles them through a Partial<T>/Object spread.
  const keys = ["stockMovement", "stockAdjustment", "openingStock", "journalEntries", "ledgerEntries", "postedCost"] as const;
  const record = candidate as Record<string, unknown>;
  // WebView 83 has no Object.hasOwn; use the ES5-compatible own-key test.
  // Object.create(null) records must also work without accepting inherited keys.
  if (keys.some(key => Object.prototype.hasOwnProperty.call(record, key))) {
    throw new Error("تعليمات الترحيل غير مسموحة عند إنشاء بطاقة الصنف");
  }
  return candidate;
}
