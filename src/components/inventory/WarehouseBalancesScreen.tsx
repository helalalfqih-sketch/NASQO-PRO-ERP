import { useMemo, useState } from "react";
import { DownloadIcon, UploadIcon } from "@radix-ui/react-icons";
import { formatAmount, matchesArabicSearch, normalizeArabicSearch } from "../../accounting";
import { MobileScroll } from "../../mobile";
import type { CurrencyCode, InventoryItemRecord, WarehouseRecord } from "../../types";
import { aggregateCatalogItemSummary } from "../../utils/invoiceCatalog";
import { formatQuantity } from "../../utils/quantityFormat";
import { exportReport, useReportSource } from "../../utils/reportDocument";
import { InventorySectionNav, type InventorySectionId } from "./InventorySectionNav";
import { OpeningStockImportModal } from "./OpeningStockImportModal";

export function WarehouseBalancesScreen({
  uid,
  inventory,
  warehouses,
  knownCurrencies,
  defaultCurrency,
  defaultDate,
  onNavigateSection,
  onNotify,
}: {
  uid: string;
  inventory: readonly InventoryItemRecord[];
  warehouses: readonly WarehouseRecord[];
  knownCurrencies: readonly string[];
  defaultCurrency: CurrencyCode;
  defaultDate: string;
  onNavigateSection: (target: InventorySectionId) => void;
  onNotify: (msg: string) => void;
}) {
  const [selectedWarehouseId, setSelectedWarehouseId] = useState("");
  const [search, setSearch] = useState("");
  const [onlyStocked, setOnlyStocked] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const warehouseNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of warehouses) m.set(w.id, w.name);
    return m;
  }, [warehouses]);

  const summaries = useMemo(() => aggregateCatalogItemSummary(inventory), [inventory]);

  const rows = useMemo(() => {
    const q = normalizeArabicSearch(search);
    const out: Array<{
      id: string;
      masterId: string;
      name: string;
      classification: string;
      sku: string;
      unit: string;
      warehouseId: string;
      warehouseName: string;
      quantity: number;
      avgCost: number;
      value: number;
      currency: string;
      status: string;
    }> = [];

    for (const s of summaries) {
      const m = s.master;
      if (q && !matchesArabicSearch(`${m.legacyId ?? ""} ${m.name} ${m.sku ?? ""} ${m.classification ?? ""}`, q)) {
        continue;
      }
      if (s.warehouseBalances.length === 0) {
        if (selectedWarehouseId || onlyStocked) continue;
        out.push({
          id: m.id,
          masterId: m.id,
          name: m.name,
          classification: m.classification || "—",
          sku: m.sku || "",
          unit: m.unit || "حبة",
          warehouseId: "",
          warehouseName: "غير موزع بمخزن",
          quantity: 0,
          avgCost: 0,
          value: 0,
          currency: m.currencyCode || defaultCurrency,
          status: "صفر",
        });
        continue;
      }
      for (const wb of s.warehouseBalances) {
        if (selectedWarehouseId && wb.warehouseId !== selectedWarehouseId) continue;
        if (onlyStocked && wb.quantity === 0) continue;
        const val = Math.round(wb.quantity * wb.avgCost * 100) / 100;
        const status = wb.quantity <= 0 ? "نفاد" : m.minThreshold && wb.quantity <= m.minThreshold ? "تحت الحد" : "متوفر";
        out.push({
          id: wb.record.id,
          masterId: m.id,
          name: m.name,
          classification: m.classification || "—",
          sku: m.sku || "",
          unit: m.unit || "حبة",
          warehouseId: wb.warehouseId,
          warehouseName: warehouseNames.get(wb.warehouseId) ?? wb.warehouseId,
          quantity: wb.quantity,
          avgCost: wb.avgCost,
          value: val,
          currency: m.currencyCode || defaultCurrency,
          status,
        });
      }
    }
    return out;
  }, [defaultCurrency, onlyStocked, search, selectedWarehouseId, summaries, warehouseNames]);

  const totalsByCurrency = useMemo(() => {
    const map = new Map<string, { qty: number; value: number }>();
    for (const r of rows) {
      const cur = r.currency || defaultCurrency;
      const b = map.get(cur) ?? { qty: 0, value: 0 };
      b.qty += r.quantity;
      b.value = Math.round((b.value + r.value) * 100) / 100;
      map.set(cur, b);
    }
    return Array.from(map.entries()).map(([currency, v]) => ({ currency, ...v }));
  }, [defaultCurrency, rows]);

  const buildReportDoc = () => ({
    kind: "warehouse-balances" as const,
    title: "تقرير أرصدة المخزون حسب المخزن",
    scope: {
      warehouse: selectedWarehouseId ? warehouseNames.get(selectedWarehouseId) ?? "" : "جميع المخازن",
      search,
    },
    columns: ["الصنف", "التصنيف", "الباركود", "المخزن", "الوحدة", "الكمية", "متوسط التكلفة", "القيمة", "العملة", "الحالة"],
    rows: rows.map((r) => ({
      id: r.id,
      currency: r.currency,
      cells: [r.name, r.classification, r.sku, r.warehouseName, r.unit, formatQuantity(r.quantity), formatAmount(r.avgCost), formatAmount(r.value), r.currency, r.status],
    })),
    totals: totalsByCurrency.map((t) => ({ currency: t.currency, debit: 0, credit: 0, balance: t.value })),
  });

  useReportSource("warehouse-balances", () => buildReportDoc());

  return (
    <div className="nasqo-pinned-layout" data-testid="warehouse-balances-screen" dir="rtl">
      <InventorySectionNav active="warehouse-balances" onNavigate={onNavigateSection} />
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main style={{ padding: "12px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10, alignItems: "center" }}>
            <input
              type="search"
              aria-label="بحث في أرصدة المخزون"
              placeholder="بحث باسم الصنف أو الباركود..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: "1 1 200px", height: 36, padding: "0 10px", borderRadius: 8, border: "1px solid var(--nasqo-line, #cbd5e1)" }}
            />
            <select
              aria-label="تصفية حسب المخزن"
              value={selectedWarehouseId}
              onChange={(e) => setSelectedWarehouseId(e.target.value)}
              style={{ height: 36, padding: "0 10px", borderRadius: 8, border: "1px solid var(--nasqo-line, #cbd5e1)" }}
            >
              <option value="">جميع المخازن</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <input type="checkbox" checked={onlyStocked} onChange={(e) => setOnlyStocked(e.target.checked)} />
              <span>الأرصدة الموجودة فقط</span>
            </label>
            <button
              type="button"
              className="ref-btn green"
              data-testid="open-opening-stock-import-btn"
              onClick={() => setImportOpen(true)}
            >
              <UploadIcon /> <span>استيراد رصيد افتتاحي (XLSX)</span>
            </button>
            <button
              type="button"
              className="ref-btn"
              data-testid="export-warehouse-balances-excel-btn"
              onClick={() => void exportReport(buildReportDoc(), "excel", "save")}
            >
              <DownloadIcon /> <span>تصدير Excel</span>
            </button>
            <button
              type="button"
              className="ref-btn"
              data-testid="export-warehouse-balances-pdf-btn"
              onClick={() => void exportReport(buildReportDoc(), "pdf", "save")}
            >
              <DownloadIcon /> <span>تصدير PDF</span>
            </button>
          </div>

          <div className="items-catalog-table-wrap">
            <table className="items-catalog-table" data-testid="warehouse-balances-table">
              <thead>
                <tr>
                  <th>الصنف</th>
                  <th>التصنيف</th>
                  <th>المخزن</th>
                  <th>الوحدة</th>
                  <th>الكمية</th>
                  <th>متوسط التكلفة</th>
                  <th>القيمة التشغيلية</th>
                  <th>العملة</th>
                  <th>الحالة</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-testid={`balance-row-${r.masterId}-${r.warehouseId || "none"}`}>
                    <td>{r.name}</td>
                    <td>{r.classification}</td>
                    <td>{r.warehouseName}</td>
                    <td>{r.unit}</td>
                    <td><bdi>{formatQuantity(r.quantity)}</bdi></td>
                    <td><bdi>{formatAmount(r.avgCost)}</bdi></td>
                    <td><bdi>{formatAmount(r.value)}</bdi></td>
                    <td>{r.currency}</td>
                    <td>{r.status}</td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: "center", padding: 16 }}>
                      لا توجد أرصدة مخزنية مطابقة؛ يمكنك تسجيل مشتريات أو استيراد رصيد افتتاحي للأصناف المسجلة.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </main>
      </MobileScroll>
      <OpeningStockImportModal
        open={importOpen}
        uid={uid}
        warehouses={warehouses}
        inventory={inventory}
        knownCurrencies={knownCurrencies}
        defaultCurrency={defaultCurrency}
        defaultDate={defaultDate}
        onClose={() => setImportOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
