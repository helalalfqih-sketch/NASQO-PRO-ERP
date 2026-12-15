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
