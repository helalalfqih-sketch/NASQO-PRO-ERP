import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { arabicFeedback, isPositiveNotice } from "../src/utils/arabicFeedback.ts";
import {
  buildItemMovementsLedger, summarizeItemMovements, type RawItemMovement,
} from "../src/utils/itemMovementSummary.ts";
import { buildInvoiceWhatsAppMessage } from "../src/utils/invoiceGridUtils.ts";
import { formatQuantity } from "../src/utils/quantityFormat.ts";

test("Arabic prefixes do not make provider, database or network diagnostics safe for display", () => {
  const fallback = "لم يُؤكّد الحفظ. راجع السجل قبل إعادة المحاولة.";
  const diagnostics = [
    "UNIQUE constraint failed: ledger_entries.workspace_id",
    "FOREIGN KEY constraint failed", "NOT NULL constraint failed", "CHECK constraint failed",
    "no such table: invoice_lines", "database is locked", "INSERT INTO journal_entries VALUES (...)",
    "DELETE FROM accounts", "Unexpected token < in JSON", "Network request failed",
    "HTTP 503 Service Unavailable", "Internal Server Error", "Firebase: auth/network-request-failed",
    "Operation identity reused with different content", "Historical backup review is read only",
  ];
  const exposed = diagnostics.filter(detail => {
    const result = arabicFeedback(new Error("تعذر استعادة النسخة: " + detail + " PRIVATE_SENTINEL"), fallback);
    return result !== fallback || isPositiveNotice(result);
  });
  assert.deepEqual(exposed, []);
});

test("Arabic business instructions preserve identifiers, brands, exact precision and dates", () => {
  for (const message of [
    "لا يمكن حذف قيد مرحّل مباشرةً. استخدم القيد العكسي.",
    "الرصيد المتاح للصنف ABC-001 هو 1.025 كجم في 2026-12-15.",
    "قيمة السند ١٬٢٣٤٫٥٦ ريال، وسعر الصرف 0.0001.",
    "تحقق من Google Drive قبل إعادة المحاولة.",
    "اسم الحساب مكرر بالفعل في SQLite",
    "الحساب الجاري لمؤسسة Alpha Trading",
  ]) {
    assert.equal(arabicFeedback(new Error(message)), message);
    assert.equal(isPositiveNotice(message), false);
  }
});

test("shell and inline failures cannot bypass the Arabic feedback boundary", () => {
  const surfaces = [
    "Prototype.tsx", "components/BusinessSetupModal.tsx", "components/CashboxReferenceManager.tsx",
    "components/HybridCloudAccount.tsx", "components/erp/SmartProControlScreen.tsx",
    "hybrid/smartProOfflineAdapter.tsx",
  ];
  const unsafe = surfaces.flatMap(file => {
    const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
    return [...source.matchAll(/\b(?:err|error|e)\.message\b|\(e as Error\)\.message|setSyncError\(payload\.message\)/g)]
      .map(match => file + " " + match[0]);
  });
  assert.deepEqual(unsafe, []);
});

const movement = (id: number, effectQty: number): RawItemMovement => ({
  source: "invoice", refId: String(id), entryNumber: id, date: "2026-12-15",
  label: "QA", accountName: "QA", warehouseName: "QA", unit: "كجم", unitNum: 1,
  quantity: Math.abs(effectQty), baseQuantity: Math.abs(effectQty), effectQty,
  price: 100, total: id === 1 ? 102.5 : 0.1, currency: "ريال", docType: effectQty > 0 ? 3 : 2,
});

test("movement summaries and both running balance directions retain thousandths without altering money", () => {
  const rows = [movement(1, 1.025), movement(2, -0.001)];
  const before = structuredClone(rows);
  const summary = summarizeItemMovements(rows);
  assert.deepEqual(summary.purchasesByCurrency, [{ currency: "ريال", amount: 102.5 }]);
  assert.deepEqual(summary.salesByCurrency, [{ currency: "ريال", amount: 0.1 }]);
  assert.deepEqual([summary.purchasesQty, summary.salesQty, summary.netEffectQty], [1.025, 0.001, 1.024]);
  for (const current of [1.024, null]) {
    const ledger = buildItemMovementsLedger(rows, current);
    assert.deepEqual(ledger.map(row => row.runningBalance), [1.024, 1.025]);
  }
  assert.deepEqual(rows, before);
});

test("negative stock, transfers, returns and adjustments preserve the smallest signed quantity", () => {
  const row = movement(1, -0.001);
  const transfer = { ...row, source: "transfer" as const };
  const result = summarizeItemMovements([
    transfer, { ...transfer, effectQty: 0.001 }, { ...transfer, label: "جرد" },
    { ...row, docType: 4, effectQty: 0.001 }, { ...row, docType: 5 },
  ]);
  assert.deepEqual(
    [result.transferInQty, result.transferOutQty, result.transferTotalMovedQty, result.adjustmentsNetQty,
      result.saleReturnsQty, result.purchaseReturnsQty, result.netEffectQty].map(formatQuantity),
    ["0.001", "0.001", "0.002", "-0.001", "0.001", "0.001", "-0.001"],
  );
});

test("Web four-place quantities survive document formatting and small stock movements", () => {
  const tiny = movement(3, -0.0001);
  assert.equal(formatQuantity(0.0001), "0.0001");
  assert.equal(formatQuantity(-12.3456), "-12.3456");
  assert.equal(summarizeItemMovements([tiny]).salesQty, 0.0001);
  assert.equal(buildItemMovementsLedger([tiny])[0].runningBalance, -0.0001);
  const message = buildInvoiceWhatsAppMessage({
    typeLabel: "فاتورة", entryNumber: 42, entryDate: "2026-12-15", accountName: "QA",
    currency: "ريال", payment: "credit", totalAmount: 0.01, totalDiscount: 0,
    lines: [{ lineKind: "free", itemName: "QA-001", unit: "كجم", quantity: 0.0001, price: 100, total: 0.01 }],
  });
  assert.ok(message.includes("0.0001 كجم × 100 = *0.01*"));
});
