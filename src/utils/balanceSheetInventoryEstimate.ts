import { addMoney } from "./moneyMath.ts";

type EstimateRow = {
  id: string;
  currencyCode?: string;
  quantityUnverified: boolean;
  remainingValue: number | null;
  costAvailability?: "verified" | "unavailable";
  estimatedRemainingValue?: number;
  balanceBasis?: string;
};

export type InventoryEstimateScope = {
  uid: string;
  currency: string | undefined;
  toDate: string;
};

export type InventoryEstimateResult = {
  scope: InventoryEstimateScope;
  value: number | undefined;
};

/** A consolidated estimate needs an authoritative conversion contract. */
export function inventoryEstimateCurrency(selection: string): string | undefined {
  const currency = selection.trim();
  return !currency || currency === "الكل" || currency === "جميع العملات" ? undefined : currency;
}

/** Apply only the result for this exact request, including same-scope refreshes. */
export function readCurrentInventoryEstimate(
  scope: InventoryEstimateScope,
  result: InventoryEstimateResult | undefined,
): number | undefined {
  return scope.currency !== undefined && result?.scope === scope ? result.value : undefined;
}

/** Add only stock absent from the verified carrying value; do not add the report total. */
export function sumUnverifiedInventoryEstimate(
  rows: readonly EstimateRow[],
  unverifiedItemIds: ReadonlySet<string>,
  currency: string,
): number | undefined {
  let total = 0;
  for (const row of rows) {
    if (row.quantityUnverified !== true || row.currencyCode !== currency || !unverifiedItemIds.has(row.id)) continue;
    if (row.costAvailability === "unavailable") return undefined;
    // Native historical rows carry no booked value. Web report rows expose
    // the historically calculated value in remainingValue.
    const estimate = row.estimatedRemainingValue ?? (row.balanceBasis === undefined ? row.remainingValue : undefined);
    if (typeof estimate !== "number" || !Number.isFinite(estimate)) return undefined;
    total = addMoney(total, estimate);
  }
  return total;
}
