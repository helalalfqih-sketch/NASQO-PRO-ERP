import type { StatementPosting, StatementLeg } from "../types.ts";
import { mulMoney } from "./moneyMath.ts";

/**
 * Translate the cumulative debit and credit totals separately, in stored line
 * order. The increment assigned to each leg includes its share of cent rounding.
 * Both sides end at the same rounded total and a mirrored reversal cancels
 * every original allocation. No extra posting or balancing account is created.
 */
export function translateJournal<T extends {debitMinor: number; creditMinor: number}>(
  legs: readonly T[], rate: number,
): T[] {
  if (!Number.isFinite(rate) || rate <= 0) throw new RangeError("سعر صرف القيد غير صالح.");
  function side() {
    let source = 0, translated = 0;
    return (minor: number) => {
      if (!Number.isSafeInteger(minor) || minor < 0 || !Number.isSafeInteger(source + minor)) {
        throw new RangeError("مبلغ القيد خارج نطاق الدقة المدعوم.");
      }
      if (!minor) return 0;
      source += minor;
      const next = mulMoney(source, rate, 0);
      const portion = next - translated;
      translated = next;
      return portion;
    };
  }
  const debit = side(), credit = side();
  return legs.map(leg => ({...leg, debitMinor: debit(leg.debitMinor), creditMinor: credit(leg.creditMinor)}));
}

export function statementTotals(legs: readonly StatementLeg[]): StatementPosting {
  const totals: StatementPosting = { revenueMinor: 0, costMinor: 0, purchaseExpenseMinor: 0, varianceMinor: 0, taxCreditMinor: 0 };
  for (const leg of legs) {
    const net = leg.debitMinor - leg.creditMinor;
    switch (leg.role) {
      case "inventory": totals.inventoryMinor = (totals.inventoryMinor ?? 0) + net; break;
      case "revenue": totals.revenueMinor -= net; break;
      case "cost": totals.costMinor += net; break;
      case "purchases": totals.purchaseExpenseMinor += net; break;
      case "stockVariance":
      case "purchaseVariance": totals.varianceMinor += net; break;
      case "tax": totals.taxCreditMinor -= net; break;
    }
  }
  return totals;
}
