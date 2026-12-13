import React from "react";
import { createRoot } from "react-dom/client";
import { LegacyInvoicePreview } from "../src/components/LegacyInvoicePreview";
import type { LegacyInvoice } from "../src/legacy/analysis";

const invoice: LegacyInvoice = {
  id: 127,
  table: "input_move",
  billType: 2,
  role: "sale",
  roleConfirmed: true,
  personId: 42,
  personName: "شركة Alpha Trading الشرق",
  date: "2026-12-12",
  documentNumber: "INV-2026/AR-٠١٢",
  details: "Delivered to branch B — فرع الصنعاء",
  currencyId: 1,
  currencyName: "USD دولار",
  headerDain: 2468.50,
  headerMadin: 0,
  totalSide: "dain",
  originalTotal: 2468.50,
  linesTotal: 2468.50,
  lines: [{
    ref: "synthetic:item-1", table: "bill_details", id: 71,
    productId: 930, productName: "Gear A-30 قطع غيار",
    description: "Original synthetic record", unit: "قطعة",
    quantity: 2, unitPrice: 1234.25, discount: 0,
    total: 2468.5, bonus: 0, expiryDate: "2027-01-31",
    storeId: 3, kind: "priced",
  }],
  match: "matches_header",
  deleted: false,
  postingStatus: "historical_unposted",
  sourceBoxName: "Warehouse-1 المخزن",
  warehouseNames: ["المخزن الرئيسي / A-1"],
  sourceTime: "19:28",
  headerDiscount: 0,
  sourceReference: "SRC-INV-127/تجريبي",
};

const dir = new URLSearchParams(location.search).get("dir") === "ltr" ? "ltr" : "rtl";
document.documentElement.dir = dir;
document.documentElement.lang = dir === "rtl" ? "ar" : "en";
(window as typeof window & { __nasqoBidiFixture?: unknown }).__nasqoBidiFixture = {
  documentNumber: invoice.documentNumber,
  date: invoice.date,
  currency: invoice.currencyName,
  headerDain: invoice.headerDain,
  headerMadin: invoice.headerMadin,
  quantity: invoice.lines[0].quantity,
  unitPrice: invoice.lines[0].unitPrice,
  sourceReference: invoice.sourceReference,
};

createRoot(document.getElementById("root")!).render(
  <main data-testid="financial-bidi-acceptance" dir={dir}>
    <div className="bidi-reference">
      <strong>Financial display — اختبار القيم واتجاه النص</strong>
      <p data-testid="english-paragraph" dir="ltr">Invoice <bdi dir="ltr">INV-2026/AR-٠١٢</bdi> — فاتورة تجريبية</p>
      <p data-testid="arabic-paragraph" dir="rtl">رقم الحركة: <bdi dir="ltr">INV-2026/AR-٠١٢</bdi> — Accounting</p>
    </div>
    <LegacyInvoicePreview invoice={invoice} onClose={() => {}} testId="historical-financial-bidi"/>
  </main>,
);
