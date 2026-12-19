import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HISTORICAL_UNAVAILABLE_LABEL,
  formatHistoricalValuationCell,
  resolveReportHistoricalSummary,
  resolveRowHistoricalValuation,
} from "../src/utils/historicalValuationPresentation.ts";

test("verified historical row renders exact monetary value without drift", () => {
  const res = resolveRowHistoricalValuation({
    historicalCostAvailability: "verified",
    historicalRemainingValue: 187200.25,
    historicalCostReason: null,
    remainingValue: 187200.25,
  });
  assert.equal(res.availability, "verified");
  assert.equal(res.value, 187200.25);
  assert.equal(res.reason, null);
  assert.notEqual(res.label, HISTORICAL_UNAVAILABLE_LABEL);
  assert.equal(formatHistoricalValuationCell({
    historicalCostAvailability: "verified",
    historicalRemainingValue: 3.01,
  }), "3.01");
});

test("unavailable or null historical valuation never substitutes current purchase price or zero", () => {
  const res = resolveRowHistoricalValuation({
    historicalCostAvailability: "unavailable",
    historicalRemainingValue: null,
    historicalCostReason: "cost_pending",
    remainingValue: 999,
    estimatedRemainingValue: 1200,
    costUnverified: true,
  });
  assert.equal(res.availability, "unavailable");
  assert.equal(res.value, null);
  assert.equal(res.label, HISTORICAL_UNAVAILABLE_LABEL);
  assert.match(res.reason ?? "", /تكلفة/);
  assert.equal(formatHistoricalValuationCell({
    historicalCostAvailability: "unavailable",
    historicalRemainingValue: null,
    remainingValue: 500,
  }), HISTORICAL_UNAVAILABLE_LABEL);
});

test("mixed-currency historical valuation refuses implicit pooling and keeps totalRemainingValue null", () => {
  const summary = resolveReportHistoricalSummary({
    totals: {
      costAvailability: "unavailable",
      totalRemainingValue: null,
      verifiedItemsCount: 2,
      unavailableItemsCount: 0,
      mixedCurrenciesRequireApprovedConversion: true,
    },
    totalsByCurrency: [
      { currency: "ريال", costAvailability: "verified", remainingValue: 1000, verifiedItemsCount: 1, unavailableItemsCount: 0 },
      { currency: "دولار", costAvailability: "verified", remainingValue: 50, verifiedItemsCount: 1, unavailableItemsCount: 0 },
    ],
    legacyNumericFieldsAreEstimates: true,
  });
  assert.equal(summary.present, true);
  assert.equal(summary.costAvailability, "unavailable");
  assert.equal(summary.totalRemainingValue, null);
  assert.equal(summary.mixedCurrenciesRequireApprovedConversion, true);
  assert.equal(summary.totalsByCurrency.length, 2);
  assert.match(summary.disclosureText, /أكثر من عملة/);
});

test("single-currency verified historical valuation summary exposes exact total", () => {
  const summary = resolveReportHistoricalSummary({
    totals: {
      costAvailability: "verified",
      totalRemainingValue: 301.5,
      verifiedItemsCount: 3,
      unavailableItemsCount: 0,
      mixedCurrenciesRequireApprovedConversion: false,
    },
    totalsByCurrency: [
      { currency: "ريال", costAvailability: "verified", remainingValue: 301.5, verifiedItemsCount: 3, unavailableItemsCount: 0 },
    ],
    legacyNumericFieldsAreEstimates: false,
  });
  assert.equal(summary.present, true);
  assert.equal(summary.costAvailability, "verified");
  assert.equal(summary.totalRemainingValue, 301.5);
  assert.equal(summary.legacyNumericFieldsAreEstimates, false);
  assert.match(summary.disclosureText, /تقييم تاريخي معتمد/);
});
