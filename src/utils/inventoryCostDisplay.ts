import { sumReportAmounts } from "../accounting.ts";

/**
 * Dated inventory reports keep numeric estimates for older readers, even if the
 * actual value, cost and profit are unavailable. Trust an explicit historical
 * result over the current card. Undated reports use the card's carrying basis.
 */
export function inventoryCostUnavailable(
  row: { id: string; costAvailability?: "verified" | "unavailable" },
  item?: { carryingValueUnavailable?: boolean },
): boolean {
  if (row.costAvailability !== undefined) return row.costAvailability === "unavailable";
  return item?.carryingValueUnavailable === true;
}

type InventoryTotalRow = {
  id: string;
  sellTotal: number;
  buyTotal: number;
  remainingValue: number;
  profit: number;
  estimatedRemainingValue?: number;
};

function reportTotal(values: number[]): number | null {
  try {
    return sumReportAmounts(values);
  } catch (error) {
    // A total outside the report's exact decimal range must not replace a
    // known zero or prevent the other columns and currencies from rendering.
    if (error instanceof RangeError || error instanceof TypeError) return null;
    throw error;
  }
}

export function inventoryTotalsByCurrency<Row extends InventoryTotalRow>(
  rows: readonly Row[],
  currencyOf: (row: Row) => string,
  unavailableItemIds: ReadonlySet<string>,
) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const currency = currencyOf(row);
    const group = groups.get(currency);
    if (group) group.push(row);
    else groups.set(currency, [row]);
  }
  return Array.from(groups, ([currency, group]) => {
    const incomplete = group.some(row => unavailableItemIds.has(row.id));
    const estimates = group.flatMap(row => row.estimatedRemainingValue === undefined ? [] : [row.estimatedRemainingValue]);
    return {
      currency,
      totalSales: reportTotal(group.map(row => row.sellTotal)),
      totalPurchases: reportTotal(group.map(row => row.buyTotal)),
      totalProfit: incomplete ? null : reportTotal(group.map(row => row.profit)),
      totalRemainingValue: incomplete ? null : reportTotal(group.map(row => row.remainingValue)),
      estimatedValue: estimates.length ? reportTotal(estimates) : undefined,
    };
  });
}
