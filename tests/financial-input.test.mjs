import assert from "node:assert/strict";
import test from "node:test";
import { formNumber, exchangeQuote, invoiceOperands } from "../src/utils/financialInput.ts";

test("financial text keeps optional, explicit zero and malformed amounts distinct", () => {
  for (const value of ["", " ", "1,2", "0 9", "١٬٢", "1,234٫5", "Infinity", "1e4", "1.005", "9007199254740993", "0.0100000000000000001"]) {
    assert.equal(formNumber(value, 2), null, value);
  }
  assert.equal(formNumber("٠", 2), 0);
  assert.equal(formNumber("١٬٢٠٣٫٤٥", 2), 1203.45);
  assert.equal(formNumber("۱٫۰۰۰۱", 4), 1.0001);
  assert.equal(formNumber("-0.45", 2), -0.45);
  assert.equal(formNumber("0.00001"), 0.00001);
});

test("a new exchange rejects implicit rates, unsupported operand precision and zero output", () => {
  for (const rate of ["", "0", "٠", "-1", "0.00001", "1,2", "bad"]) assert.equal(exchangeQuote("100", rate), null);
  for (const amount of ["1.111", "", "0", "-5", "9".repeat(40)]) assert.equal(exchangeQuote(amount, "1.25"), null);
  assert.equal(exchangeQuote("0.01", "0.0001"), null);
  assert.deepEqual(exchangeQuote("٥٠", "٠٫٠٠٠١"), { source: 50, rate: 0.0001, converted: 0.01 });
  assert.deepEqual(exchangeQuote("3", "0.335"), { source: 3, rate: 0.335, converted: 1.01 });
});

test("line preview agrees with exact posting and preserves distinct stock operand scales", () => {
  const web = { quantity: "١٫٠٠٥", price: "1", discount: "0.01" };
  assert.deepEqual(invoiceOperands(web, false), { quantity: 1.005, price: 1, discount: 0.01, total: 1 });
  assert.deepEqual(invoiceOperands(web, true), invoiceOperands(web, false));
  for (const field of [{ price: "0.00001" }, { quantity: "0.00001" }, { quantity: "0" }, { price: "-1" },
    { discount: "1.02" }, { discount: "0.001" }, { discount: "-5" }, { discount: "١٬٢" }, { price: "9".repeat(100) }]) {
    assert.equal(invoiceOperands({ ...web, ...field }, false), null);
  }
  const precise = { quantity: "2.0001", price: "5.1001" };
  assert.equal(invoiceOperands(precise, true), null);
  assert.equal(invoiceOperands(precise, false)?.total, 10.2);
});
