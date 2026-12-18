import { formatAmount } from "../accounting";

export type HistoricalCostAvailability = "verified" | "unavailable";

export type HistoricalValuationRowFields = {
  historicalCostAvailability?: HistoricalCostAvailability;
  historicalRemainingValue?: number | null;
  historicalRemainingValueMinor?: number | null;
  historicalCostReason?: string | null;
  remainingValue?: number;
  estimatedRemainingValue?: number;
  quantityUnverified?: boolean;
  costUnverified?: boolean;
  currencyCode?: string;
};

export type HistoricalValuationCurrencyBucket = {
  currency: string;
  costAvailability: HistoricalCostAvailability;
  remainingValue: number | null;
  remainingValueMinor?: number | null;
  verifiedItemsCount: number;
  unavailableItemsCount: number;
};

export type HistoricalValuationReportSection = {
  scope?: {
    fromDate: string | null;
    toDate: string | null;
    currency: string | null;
    warehouseId: string | null;
    itemId: string | null;
  };
  totals: {
    costAvailability: HistoricalCostAvailability;
    totalRemainingValue: number | null;
    totalRemainingValueMinor?: number | null;
    verifiedItemsCount?: number;
    unavailableItemsCount?: number;
    mixedCurrenciesRequireApprovedConversion?: boolean;
  };
  totalsByCurrency: HistoricalValuationCurrencyBucket[];
  legacyNumericFieldsAreEstimates: boolean;
};

export type ResolvedRowHistoricalValuation = {
  availability: HistoricalCostAvailability;
  value: number | null;
  label: string;
  reason: string | null;
};

export const HISTORICAL_UNAVAILABLE_LABEL = "غير متاح تاريخيًا";

const REASON_LABELS: Record<string, string> = {
  unverified_quantity: "كمية تاريخية غير معتمدة",
  cost_pending: "تكلفة رصيد افتتاحي غير معتمدة",
  unknown_currency: "عملة غير معرّفة",
  currency_mismatch: "اختلاف عملة الصنف عن عملة التصفية",
  missing_historical_cost: "لا توجد تكلفة تاريخية مرحّلة",
  missing_source_cost_provenance: "توجد حركة بدون مصدر تكلفة موثّق",
  unreconciled_opening_provenance: "الرصيد الافتتاحي غير مطابق لسلسلة الحركات الموثّقة",
  invalid_dated_balance: "رصيد مخزني غير صالح في التاريخ المحدد",
  unproven_dated_opening: "لا توجد حركات موثّقة لإثبات الرصيد في هذا التاريخ",
};

export function describeHistoricalCostReason(reason?: string | null): string | null {
  if (!reason) return null;
  return REASON_LABELS[reason] ?? reason;
}

/**
 * Resolves authoritative historical valuation for a single inventory report row.
 * Never substitutes default purchase price, selling price, or 0 when historical
 * cost is unavailable or null.
 */
export function resolveRowHistoricalValuation(
  row: HistoricalValuationRowFields,
): ResolvedRowHistoricalValuation {
  if (row.historicalCostAvailability === "verified") {
    const val = row.historicalRemainingValue;
    if (typeof val === "number" && Number.isFinite(val)) {
      return {
        availability: "verified",
        value: val,
        label: formatAmount(val),
        reason: null,
      };
    }
    return {
      availability: "unavailable",
      value: null,
      label: HISTORICAL_UNAVAILABLE_LABEL,
      reason: describeHistoricalCostReason(row.historicalCostReason ?? "missing_historical_cost"),
    };
  }

  if (row.historicalCostAvailability === "unavailable") {
    return {
      availability: "unavailable",
      value: null,
      label: HISTORICAL_UNAVAILABLE_LABEL,
      reason: describeHistoricalCostReason(row.historicalCostReason ?? "missing_historical_cost"),
    };
  }

  // Fallback when consuming a report payload from an older snapshot without explicit
  // historicalCostAvailability: treat unverified quantity/cost strictly as unavailable.
  if (row.quantityUnverified || row.costUnverified) {
    return {
      availability: "unavailable",
      value: null,
      label: HISTORICAL_UNAVAILABLE_LABEL,
      reason: describeHistoricalCostReason(
        row.quantityUnverified ? "unverified_quantity" : "cost_pending",
      ),
    };
  }

  if (typeof row.remainingValue === "number" && Number.isFinite(row.remainingValue)) {
    return {
      availability: "verified",
      value: row.remainingValue,
      label: formatAmount(row.remainingValue),
      reason: null,
    };
  }

  return {
    availability: "unavailable",
    value: null,
    label: HISTORICAL_UNAVAILABLE_LABEL,
    reason: describeHistoricalCostReason("missing_historical_cost"),
  };
}

export function formatHistoricalValuationCell(row: HistoricalValuationRowFields): string {
  return resolveRowHistoricalValuation(row).label;
}

export type ResolvedReportHistoricalSummary = {
  present: boolean;
  costAvailability: HistoricalCostAvailability;
  totalRemainingValue: number | null;
  mixedCurrenciesRequireApprovedConversion: boolean;
  legacyNumericFieldsAreEstimates: boolean;
  totalsByCurrency: HistoricalValuationCurrencyBucket[];
  disclosureText: string;
};

export function resolveReportHistoricalSummary(
  historicalValuation?: HistoricalValuationReportSection | null,
): ResolvedReportHistoricalSummary {
  if (!historicalValuation) {
    return {
      present: false,
      costAvailability: "unavailable",
      totalRemainingValue: null,
      mixedCurrenciesRequireApprovedConversion: false,
      legacyNumericFieldsAreEstimates: true,
      totalsByCurrency: [],
      disclosureText: "التقييم التاريخي الموثّق غير متاح لهذا النطاق.",
    };
  }

  const mixed = Boolean(historicalValuation.totals.mixedCurrenciesRequireApprovedConversion);
  const availability = historicalValuation.totals.costAvailability;
  const totalValue =
    availability === "verified" && !mixed &&
    typeof historicalValuation.totals.totalRemainingValue === "number" &&
    Number.isFinite(historicalValuation.totals.totalRemainingValue)
      ? historicalValuation.totals.totalRemainingValue
      : null;

  let disclosureText: string;
  if (mixed) {
    disclosureText =
      "تتضمن النتائج أكثر من عملة؛ يُعرض التقييم التاريخي المعتمد لكل عملة منفصلة دون دمج تلقائي.";
  } else if (availability === "verified" && totalValue !== null) {
    disclosureText =
      "تقييم تاريخي معتمد من التكاليف المرحّلة الفعلية (لا يُستبدل بأسعار الشراء الافتراضية).";
  } else {
    disclosureText =
      "تقييم تاريخي غير متاح لبعض الأصناف في هذا النطاق — لا يُستبدل بسعر الشراء الحالي أو الافتراضي.";
  }

  return {
    present: true,
    costAvailability: totalValue !== null ? "verified" : "unavailable",
    totalRemainingValue: totalValue,
    mixedCurrenciesRequireApprovedConversion: mixed,
    legacyNumericFieldsAreEstimates: Boolean(historicalValuation.legacyNumericFieldsAreEstimates),
    totalsByCurrency: historicalValuation.totalsByCurrency ?? [],
    disclosureText,
  };
}
