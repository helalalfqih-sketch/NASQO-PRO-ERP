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
  quantityUnverified?: boolean;
  warehouseId?: string;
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

type ReportScope = { currency?: string; warehouseId?: string; itemId?: string };

/** A flagged opening is not a proven empty card, even when the old
 * report suppressed its quantity and omitted the currency bucket. */
function relevant(row: Pick<HistoricalReportItem, 'hasMovement' | 'openingQty' | 'availableQty' | 'quantityUnverified' | 'warehouseId'>, warehouseId: string): boolean {
  return row.hasMovement === true || row.openingQty !== 0 || Math.abs(row.availableQty) > 0.0001 ||
    (row.quantityUnverified === true && (!warehouseId || !row.warehouseId || row.warehouseId === warehouseId));
}

/** No mutation, external service calls, catalog fallback, or currency conversion. */
export function projectHistoricalInventoryReport<Row extends HistoricalReportItem>(
  legacy: HistoricalReportSource<Row>,
  proof: ReadonlyMap<string, HistoricalInventoryValue>,
  scope: ReportScope = {},
) {
  if (legacy.totals.profitBasis === 'last') {
    throw new TypeError('Historical proof cannot be substituted for the last-price report basis');
  }
  const selectedCurrency = scope.currency?.trim() || '';
  const currency = selectedCurrency === 'الكل' || selectedCurrency === 'جميع العملات' ? '' : selectedCurrency;
  const warehouseId = scope.warehouseId?.trim() || '';
  const itemId = scope.itemId?.trim() || '';
  const inScope = (row: Pick<HistoricalReportItem, 'id' | 'currencyCode'>) =>
    (!currency || row.currencyCode === currency) && (!itemId || row.id === itemId);
  const projected: ProjectedRow<Row>[] = legacy.itemRows.map(row => {
    const v = proof.get(row.id);
    // Equal quantities alone cannot establish identity across warehouses
    // (especially zero-quantity sold-out rows). Never borrow their COGS.
    const correctScope = inScope(row) && (!warehouseId || row.warehouseId === warehouseId);
    const available = correctScope && v?.costAvailability === 'verified' &&
      sameFourDecimalQuantity(row.availableQty, v.quantity);
    if (!available) return {
      ...row, unitCost: null, remainingValue: null, profit: null,
      costAvailability: 'unavailable' as const,
      historicalCostReason: !correctScope ? 'MISSING_OR_SCOPE_MISMATCH_HISTORICAL_PROOF' :
        v?.costAvailability === 'unavailable' ? v.reason : 'MISSING_OR_SCOPE_MISMATCH_HISTORICAL_PROOF',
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
  // The legacy movement query filters document currency, but itemRows retain
  // the catalog currency. A conflicting active row may therefore already
  // contribute to the selected-currency report. Do not drop that row and
  // certify an empty zero-cost bucket. It remains unavailable; no conversion
  // or cost assignment is made. Unrelated inactive cards stay outside scope.
  const conflictingActivity = (row: Pick<HistoricalReportItem, 'id' | 'currencyCode' | 'hasMovement'>) =>
    Boolean(currency && row.currencyCode !== currency && row.hasMovement &&
      (!itemId || row.id === itemId));
  const reportCurrency = (row: Pick<HistoricalReportItem, 'currencyCode'>) => currency || row.currencyCode;
  const relevantRows = projected.filter(row =>
    (inScope(row) || conflictingActivity(row)) && relevant(row, warehouseId));
  const scopedBuckets = legacy.totalsByCurrency.filter(bucket => !currency || bucket.currency === currency);
  const buckets = scopedBuckets.map(bucket => {
    let amount = 0, profit = 0, incomplete = false, unknown = 0;
    for (const row of relevantRows) {
      if (reportCurrency(row) !== bucket.currency) continue;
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
  const bucketCurrencies = new Set(buckets.map(bucket => bucket.currency));
  // Old reports omit buckets for suppressed opening rows. Keep their
  // uncertainty visible without inventing a zero-valued financial bucket.
  const unknownRows = relevantRows.filter(row =>
    row.costAvailability === 'unavailable' || !bucketCurrencies.has(reportCurrency(row)));
  const currencyStatuses = new Map<string, number>();
  for (const row of unknownRows) {
    const key = reportCurrency(row);
    currencyStatuses.set(key, (currencyStatuses.get(key) ?? 0) + 1);
  }
  const representedCurrencies = new Set([...bucketCurrencies, ...relevantRows.map(reportCurrency)]);
  const mixedCurrencies = representedCurrencies.size > 1;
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
      unavailableByCurrency: [...currencyStatuses].map(([currency, unavailableRows]) => ({
        currency, unavailableRows, hasReportBucket: bucketCurrencies.has(currency),
      })),
    },
    // Consumers must retain legacy movement/warehouse metadata from the caller;
    // this helper returns a financial projection, never an approved report API.
    integrationStatus: 'STAGED_NOT_REPLACING_ORIGINAL_REPORT' as const,
  };
}
