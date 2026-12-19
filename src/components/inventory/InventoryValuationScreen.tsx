import { useMemo, useState } from "react";
import { DownloadIcon } from "@radix-ui/react-icons";
import { formatAmount, matchesArabicSearch, normalizeArabicSearch } from "../../accounting";
import { MobileScroll } from "../../mobile";
import type { CurrencyCode, InventoryItemRecord, WarehouseRecord } from "../../types";
import { aggregateCatalogItemSummary } from "../../utils/invoiceCatalog";
import { formatQuantity } from "../../utils/quantityFormat";
import { exportReport, useReportSource } from "../../utils/reportDocument";
import { HISTORICAL_UNAVAILABLE_LABEL } from "../../utils/historicalValuationPresentation";
import { InventorySectionNav, type InventorySectionId } from "./InventorySectionNav";

export function InventoryValuationScreen({
  inventory,
  warehouses,
  knownCurrencies,
  defaultCurrency,
  onNavigateSection,
}: {
  inventory: readonly InventoryItemRecord[];
  warehouses: readonly WarehouseRecord[];
  knownCurrencies: readonly string[];
  defaultCurrency: CurrencyCode;
  onNavigateSection: (target: InventorySectionId) => void;
}) {
  const [warehouseId, setWarehouseId] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState("الكل");
  const [search, setSearch] = useState("");

  const warehouseNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of warehouses) m.set(w.id, w.name);
    return m;
  }, [warehouses]);

  const summaries = useMemo(() => aggregateCatalogItemSummary(inventory), [inventory]);

  const valuationRows = useMemo(() => {
    const q = normalizeArabicSearch(search);
    const out: Array<{
      id: string;
      name: string;
      warehouseName: string;
      unit: string;
      quantity: number;
      avgCost: number;
      valuation: number | null;
      catalogPurchaseRef: number | null;
      currency: string;
      verified: boolean;
    }> = [];

    for (const s of summaries) {
      const m = s.master;
      const cur = m.currencyCode || defaultCurrency;
      if (currencyFilter !== "الكل" && cur !== currencyFilter) continue;
      if (q && !matchesArabicSearch(`${m.legacyId ?? ""} ${m.name} ${m.sku ?? ""} ${m.classification ?? ""}`, q)) {
        continue;
      }
      for (const wb of s.warehouseBalances) {
        if (warehouseId && wb.warehouseId !== warehouseId) continue;
        if (wb.quantity === 0 && !wb.record.quantityUnverified) continue;
        const verified = wb.record.quantityUnverified !== true && wb.record.costUnverified !== true;
        const valuation = verified ? Math.round(wb.quantity * wb.avgCost * 100) / 100 : null;
        out.push({
          id: wb.record.id,
          name: m.name,
          warehouseName: warehouseNames.get(wb.warehouseId) ?? wb.warehouseId,
          unit: m.unit || "حبة",
          quantity: wb.quantity,
          avgCost: wb.avgCost,
          valuation,
          catalogPurchaseRef: m.defaultPurchasePrice ?? null,
          currency: cur,
          verified,
        });
      }
    }
    return out;
  }, [currencyFilter, defaultCurrency, search, summaries, warehouseId, warehouseNames]);

  const totalsByCurrency = useMemo(() => {
    const map = new Map<string, { qty: number; valuation: number | null; unavailableCount: number }>();
    for (const r of valuationRows) {
      const b = map.get(r.currency) ?? { qty: 0, valuation: 0, unavailableCount: 0 };
      b.qty += r.quantity;
      if (r.valuation === null) {
        b.valuation = null;
        b.unavailableCount += 1;
      } else if (b.valuation !== null) {
        b.valuation = Math.round((b.valuation + r.valuation) * 100) / 100;
      }
      map.set(r.currency, b);
    }
    return Array.from(map.entries()).map(([currency, v]) => ({ currency, ...v }));
  }, [valuationRows]);

  const buildReportDoc = () => ({
    kind: "inventory-valuation" as const,
    title: "تقرير تقييم المخزون التشغيلي",
    scope: {
      warehouse: warehouseId ? warehouseNames.get(warehouseId) ?? "" : "جميع المخازن",
      currency: currencyFilter,
    },
    columns: ["الصنف", "المخزن", "الوحدة", "الكمية", "متوسط التكلفة التشغيلي", "إجمالي التقييم", "سعر الشراء الافتراضي (مرجعي)", "العملة"],
    rows: valuationRows.map((r) => ({
      id: r.id,
      currency: r.currency,
      cells: [
        r.name,
        r.warehouseName,
        r.unit,
        formatQuantity(r.quantity),
        r.verified ? formatAmount(r.avgCost) : HISTORICAL_UNAVAILABLE_LABEL,
        r.verified && r.valuation !== null ? formatAmount(r.valuation) : HISTORICAL_UNAVAILABLE_LABEL,
        r.catalogPurchaseRef != null ? formatAmount(r.catalogPurchaseRef) : "غير محدد",
        r.currency,
      ],
    })),
    totals: totalsByCurrency
      .filter((t) => t.valuation !== null)
      .map((t) => ({ currency: t.currency, debit: 0, credit: 0, balance: t.valuation as number })),
  });

  useReportSource("inventory-valuation", () => buildReportDoc());

  return (
    <div className="nasqo-pinned-layout" data-testid="inventory-valuation-screen" dir="rtl">
      <InventorySectionNav active="inventory-valuation" onNavigate={onNavigateSection} />
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main style={{ padding: "12px" }}>
          <p style={{ margin: "0 0 10px", fontSize: 12, color: "#64748b" }}>
            التقييم التشغيلي يُحسب حصريًا من الكميات الفعلية × متوسط التكلفة الموزون لكل مخزن، ويبقى مستقلًا تمامًا عن أسعار الشراء الافتراضية في الدليل.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <input
              type="search"
              aria-label="بحث في تقييم المخزون"
              placeholder="بحث باسم الصنف أو الباركود..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: "1 1 200px", height: 36, padding: "0 10px", borderRadius: 8, border: "1px solid var(--nasqo-line, #cbd5e1)" }}
            />
            <select
              aria-label="المخزن"
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              style={{ height: 36, padding: "0 10px", borderRadius: 8, border: "1px solid var(--nasqo-line, #cbd5e1)" }}
            >
              <option value="">جميع المخازن</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <select
              aria-label="العملة"
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value)}
              style={{ height: 36, padding: "0 10px", borderRadius: 8, border: "1px solid var(--nasqo-line, #cbd5e1)" }}
            >
              <option value="الكل">كل العملات</option>
              {knownCurrencies.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <button
              type="button"
              className="ref-btn"
              data-testid="export-valuation-excel-btn"
              onClick={() => void exportReport(buildReportDoc(), "excel", "save")}
            >
              <DownloadIcon /> <span>تصدير Excel</span>
            </button>
            <button
              type="button"
              className="ref-btn"
              data-testid="export-valuation-pdf-btn"
              onClick={() => void exportReport(buildReportDoc(), "pdf", "save")}
            >
              <DownloadIcon /> <span>تصدير PDF</span>
            </button>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
            {totalsByCurrency.map((t) => (
              <div
                key={t.currency}
                data-testid={`valuation-total-${t.currency}`}
                style={{ padding: "8px 12px", borderRadius: 8, background: "var(--nasqo-surface, #f8fafc)", border: "1px solid var(--nasqo-line, #cbd5e1)", fontSize: 13 }}
              >
                إجمالي التقييم ({t.currency}):{" "}
                <b>{t.valuation !== null ? formatAmount(t.valuation) : HISTORICAL_UNAVAILABLE_LABEL}</b> · الكمية:{" "}
                <b>{formatQuantity(t.qty)}</b>
              </div>
            ))}
          </div>

          <div className="items-catalog-table-wrap">
            <table className="items-catalog-table" data-testid="inventory-valuation-table">
              <thead>
                <tr>
                  <th>الصنف</th>
                  <th>المخزن</th>
                  <th>الكمية</th>
                  <th>التكلفة التشغيلية</th>
                  <th>القيمة التشغيلية</th>
                  <th>سعر الشراء الافتراضي (مرجعي)</th>
                  <th>العملة</th>
                </tr>
              </thead>
              <tbody>
                {valuationRows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.warehouseName}</td>
                    <td><bdi>{formatQuantity(r.quantity)} {r.unit}</bdi></td>
                    <td><bdi>{r.verified ? formatAmount(r.avgCost) : HISTORICAL_UNAVAILABLE_LABEL}</bdi></td>
                    <td><bdi>{r.verified && r.valuation !== null ? formatAmount(r.valuation) : HISTORICAL_UNAVAILABLE_LABEL}</bdi></td>
                    <td><bdi>{r.catalogPurchaseRef != null ? formatAmount(r.catalogPurchaseRef) : "—"}</bdi></td>
                    <td>{r.currency}</td>
                  </tr>
                ))}
                {valuationRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 16 }}>
                      لا توجد أرصدة مخزنية مُقيّمة في النطاق المحدد.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </main>
      </MobileScroll>
    </div>
  );
}
