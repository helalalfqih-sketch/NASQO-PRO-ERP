import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAmount } from "../src/accounting.ts";
import { inventoryTotalsByCurrency } from "../src/utils/inventoryCostDisplay.ts";

function row(id: string, amount: number, currency = "ريال") {
  return {
    id, currency, remainingValue: amount, buyTotal: amount,
    sellTotal: amount, profit: -amount, estimatedRemainingValue: amount,
  };
}

const summarize = (rows: ReturnType<typeof row>[], missing: string[] = []) =>
  inventoryTotalsByCurrency(rows, r => r.currency, new Set(missing));

test("large stock balances, estimates, sales and returns retain four individual cents in both orders", () => {
  const rows = [45035996273704.50, 0.01, 0.01, 0.01, 0.01].map((n, i) => row(String(i), n));
  const expected = {
    currency: "ريال", totalRemainingValue: 45035996273704.54, estimatedValue: 45035996273704.54,
    totalPurchases: 45035996273704.54, totalSales: 45035996273704.54, totalProfit: -45035996273704.54,
  };
  assert.deepEqual(summarize(rows), [expected]);
  assert.deepEqual(summarize([...rows].reverse()), [expected]);
  assert.equal(formatAmount(summarize(rows)[0].totalRemainingValue!), "45,035,996,273,704.54");
});

test("only the final displayed total is rounded, with each currency kept separate", () => {
  const rows = [row("a", 0.004), row("b", 0.004), row("c", 13, "constructor"), row("d", 9, "__proto__")];
  const before = structuredClone(rows);
  const totals = summarize(rows, ["c"]);
  assert.equal(totals[0].totalRemainingValue, 0.008);
  assert.equal(formatAmount(totals[0].totalRemainingValue!), "0.01");
  assert.equal(totals[1].totalRemainingValue, null);
  assert.equal(totals[1].totalSales, 13);
  assert.equal(totals[2].totalRemainingValue, 9);
  assert.deepEqual(rows, before);
});

test("an unrepresentable balance does not become a numeric zero or hide a real zero in another column", () => {
  const rows = [row("a", 45035996273705), row("b", 45035996273705)];
  const [total] = summarize(rows.map(r => ({ ...r, sellTotal: 0 })));
  assert.equal(total.totalSales, 0);
  assert.equal(total.totalPurchases, null);
  assert.equal(total.totalRemainingValue, null);
  assert.equal(total.totalProfit, null);
  assert.equal(total.estimatedValue, null);
});
