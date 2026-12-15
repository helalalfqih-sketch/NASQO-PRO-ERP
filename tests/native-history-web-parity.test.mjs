import test from "node:test";
import assert from "node:assert/strict";
import { computeAccountSummary } from "../src/accounting.ts";
import { computeTrialBalance, computeIncomeStatement, computeVatSummary } from "../src/erp.ts";

const account = {
  id: "p0-web-sales", ownerId: "p0", name: "Synthetic SAR sales",
  category: "sales", phone: "", creditLimit: 0, currency: "ريال",
  openingBalance: 0, openingDirection: "debit", codeNumber: 1,
};
function sale(id, amount, postingStatus = "posted", currency = "ريال") {
  return {
    id, ownerId: "p0", accountId: account.id, accountName: account.name,
    counterpartAccountId: "", counterpartAccountName: "",
    kind: "invoice", typeLabel: "فاتورة بيع", payment: "credit",
    direction: "debit", amount, currency, postingStatus, exchangeRate: 1,
    details: "", documentNumber: "", warehouseId: "",
    warehouseName: "", invoiceContent: "none",
    entryNumber: Number(id.match(/\\d+/)?.[0] ?? 1), deleted: false,
    entryDate: "2026-12-15", createdAtMs: 1000,
  };
}

test("P0 Web oracle: a known-currency unposted 25 never enters posted SAR 100", () => {
  const rows = [
    sale("posted-100", 100),
    sale("historical-25", 25, "historical_unposted"),
    sale("draft-45", 45, "draft"),
    sale("unknown-40", 40, "historical_unposted", "عملة غير معرّفة (99)"),
  ];
  const summary = computeAccountSummary(account, rows, "ريال");
  assert.deepEqual([summary.debitTotal, summary.creditTotal], [100, 0]);
  assert.equal(computeTrialBalance([account], rows, { currency: "ريال" }).totalDebitTurnover, 100);
  assert.equal(computeIncomeStatement([account], rows, { currency: "ريال" }).salesRevenue, 100);
  // History remains present and unmodified for independent reconciliation.
  assert.deepEqual(rows.map(r => [r.id, r.amount, r.postingStatus]), [
    ["posted-100", 100, "posted"],
    ["historical-25", 25, "historical_unposted"],
    ["draft-45", 45, "draft"],
    ["unknown-40", 40, "historical_unposted"],
  ]);
});
