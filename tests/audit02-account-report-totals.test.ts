import assert from "node:assert/strict";
import { test } from "node:test";
import { accountReportTotals } from "../src/utils/accountReportTotals.ts";

function row(debit: number, credit: number, currency = "ريال") {
  return { currency, cells: [1, "حساب", "", debit, credit, Math.abs(credit - debit), currency] };
}

test("account report balances reconcile opposite decimal movements without residuals", () => {
  for (const [credit, balance] of [[0.3, 0], [0.29, -0.01], [0.31, 0.01]]) {
    assert.deepEqual(accountReportTotals([row(0.1, 0), row(0.2, 0), row(0, credit)]), [
      { currency: "ريال", debit: 0.3, credit, balance },
    ]);
  }
});

test("both account columns retain five cents across row order and currency boundaries", () => {
  const amounts = [50000000000000, 0.01, 0.01, 0.01, 0.01, 0.01];
  for (const values of [amounts, [...amounts].reverse()]) {
    const rows = values.flatMap(value => [row(value, 0), row(0, value, "__proto__")]);
    assert.deepEqual(accountReportTotals(rows), [
      { currency: "ريال", debit: 50000000000000.05, credit: 0, balance: -50000000000000.05 },
      { currency: "__proto__", debit: 0, credit: 50000000000000.05, balance: 50000000000000.05 },
    ]);
  }
});

test("account totals preserve fractional history and reject unsupported numeric balances", () => {
  assert.deepEqual(accountReportTotals([row(0.004, 0), row(0.004, 0)]), [
    { currency: "ريال", debit: 0.008, credit: 0, balance: -0.008 },
  ]);
  assert.deepEqual(accountReportTotals([]), []);
  assert.throws(() => accountReportTotals([row(90071992547409.61, 0), row(0.02, 0)]), RangeError);
});
