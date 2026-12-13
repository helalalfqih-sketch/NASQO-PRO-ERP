import { addMoney, fromMinorUnits, subMoney, toMinorUnits } from './moneyMath.ts';
import type { HistoricalInventoryValue } from './historicalInventoryValuation.ts';

/**
 * AUDIT-03 / INV-001: non-destructive, read-only projection for the existing
 * inventory-report shape. This is NOT wired to the HTTP/report/export route
 * until the shared sqliteDb.ts writer and every consumer approve nullability.
 *
 * For a dated report, a current catalog cost, last-price or a guessed zero is
 * not an admissible historical valuation. Unknown affects its row and scoped
 * currency aggregate, never blocks valid documented rows or the entire report.
 */
export type HistoricalReportItem = {
  id: string;
  name: string;
  currencyCode: string;
  availableQty: number;
  openingQty: number;
  hasMovement: boolean;
  sellTotal: number;
  unitCost: number;
  remainingValue: number;
  profit: number;
};
export type HistoricalReportBucket = {
  currency: string;
  totalSales: number;
  totalPurchases: number;
  totalProfit: number;
  totalRemainingValue: number;
  totalRemainingQty: number;
  activeItemsCount: number;
};
export type HistoricalReportSource<Row extends HistoricalReportItem> = {
  itemRows: Row[];
  totals: {
    totalSales: number;
    totalPurchases: number;
    totalProfit: number;
    totalRemainingValue: number;
    activeItemsCount: number;
    profitBasis: string;
  };
  totalsByCurrency: HistoricalReportBucket[];
};

type CostStatus = {
  costAvailability: 'verified' | 'unavailable';
  historicalCostReason?: string;
  sourceLedgerIds: readonly string[];
};
type ProjectedRow<Row extends HistoricalReportItem> =
  Omit<Row, 'unitCost' | 'remainingValue' | 'profit'> & CostStatus & {
    unitCost: number | null;
    remainingValue: number | null;
    profit: number | null;
  };

function sameFourDecimalQuantity(actual: number, proven: number): boolean {
  try { return toMinorUnits(actual, 4) === toMinorUnits(proven, 4); }
  catch { return false; }
}

function relevant(row: Pick<HistoricalReportItem, 'hasMovement' | 'openingQty' | 'availableQty'>): boolean {
  return row.hasMovement === true || row.openingQty !== 0 || Math.abs(row.availableQty) > 0.0001;
}

/** No mutation, external service calls, catalog fallback, or currency conversion. */
export function projectHistoricalInventoryReport<Row extends HistoricalReportItem>(
  legacy: HistoricalReportSource<Row>,
  proof: ReadonlyMap<string, HistoricalInventoryValue>,
) {
  if (legacy.totals.profitBasis === 'last') {
    throw new TypeError('Historical proof cannot be substituted for the last-price report basis');
  }
  const projected: ProjectedRow<Row>[] = legacy.itemRows.map(row => {
    const v = proof.get(row.id);
    const available = v?.costAvailability === 'verified' &&
      sameFourDecimalQuantity(row.availableQty, v.quantity);
    if (!available) return {
      ...row, unitCost: null, remainingValue: null, profit: null,
      costAvailability: 'unavailable' as const,
      historicalCostReason: v?.costAvailability === 'unavailable'
        ? v.reason : 'MISSING_OR_SCOPE_MISMATCH_HISTORICAL_PROOF',
      sourceLedgerIds: v?.sourceLedgerIds ?? [],
    };
    // Posted source COGS and recorded sale revenues are two separate proofs.
    // Monetary arithmetic uses exact minor-unit helpers, not floating sums.
    const profit = subMoney(row.sellTotal, fromMinorUnits(v.costOfGoodsSoldMinor));
    return {
      ...row, unitCost: v.unitCost, remainingValue: v.remainingValue, profit,
      costAvailability: 'verified' as const, sourceLedgerIds: v.sourceLedgerIds,
    };
  });
  const buckets = legacy.totalsByCurrency.map(bucket => {
    let amount = 0, profit = 0, incomplete = false, unknown = 0;
    for (const row of projected) {
      if (!relevant(row) || row.currencyCode !== bucket.currency) continue;
      if (row.costAvailability !== 'verified') { incomplete = true; unknown++; continue; }
      amount = addMoney(amount, row.remainingValue!);
      profit = addMoney(profit, row.profit!);
    }
    return {
      ...bucket, totalRemainingValue: incomplete ? null : amount,
      totalProfit: incomplete ? null : profit,
      costAvailability: (incomplete ? 'unavailable' : 'verified') as 'unavailable' | 'verified',
      unavailableRows: unknown,
    };
  });
  const unknownRows = projected.filter(row => relevant(row) && row.costAvailability === 'unavailable');
  const mixedCurrencies = buckets.length > 1;
  const allVerified = unknownRows.length === 0;
  let totalValue = 0, totalProfit = 0;
  if (allVerified && !mixedCurrencies) {
    for (const bucket of buckets) {
      totalValue = addMoney(totalValue, bucket.totalRemainingValue!);
      totalProfit = addMoney(totalProfit, bucket.totalProfit!);
    }
  }
  return {
    itemRows: projected,
    totalsByCurrency: buckets,
    totals: {
      ...legacy.totals,
      totalSales: mixedCurrencies ? null : legacy.totals.totalSales,
      totalPurchases: mixedCurrencies ? null : legacy.totals.totalPurchases,
      totalProfit: !allVerified || mixedCurrencies ? null : totalProfit,
      totalRemainingValue: !allVerified || mixedCurrencies ? null : totalValue,
      costAvailability: (allVerified ? 'verified' : 'unavailable') as 'unavailable' | 'verified',
      mixedCurrenciesRequireApprovedConversion: mixedCurrencies,
      unavailableItemCount: unknownRows.length,
    },
    // Consumers must retain legacy movement/warehouse metadata from the caller;
    // this helper returns a financial projection, never an approved report API.
    integrationStatus: 'STAGED_NOT_REPLACING_ORIGINAL_REPORT' as const,
  };
}
