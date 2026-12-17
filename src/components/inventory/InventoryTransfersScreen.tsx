import { useCallback, useEffect, useMemo, useState } from "react";
import { PlusIcon, TrashIcon } from "@radix-ui/react-icons";
import { formatAmount } from "../../accounting";
import { createStockTransfer, fetchStockTransfers } from "../../firebase";
import { KeyboardInput, MobileScroll } from "../../mobile";
import type { InventoryItemRecord, StockTransferRecord, WarehouseRecord } from "../../types";
import { formNumber } from "../../utils/financialInput";
import { aggregateCatalogItemSummary, resolveWarehouseItemBalance } from "../../utils/invoiceCatalog";
import { formatQuantity } from "../../utils/quantityFormat";
import { InventorySectionNav, type InventorySectionId } from "./InventorySectionNav";

type DraftTransferLine = {
  key: string;
  inventoryItemId: string;
  unitNum: 1 | 2 | 3;
  quantity: string;
  details: string;
};

export function InventoryTransfersScreen({
  uid,
  inventory,
  warehouses,
  defaultDate,
  onNavigateSection,
  onNotify,
}: {
  uid: string;
  inventory: readonly InventoryItemRecord[];
  warehouses: readonly WarehouseRecord[];
  defaultDate: string;
  onNavigateSection: (target: InventorySectionId) => void;
  onNotify: (msg: string) => void;
}) {
  const [transfers, setTransfers] = useState<StockTransferRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromWarehouseId, setFromWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [toWarehouseId, setToWarehouseId] = useState(warehouses[1]?.id ?? "");
  const [transferDate, setTransferDate] = useState(defaultDate);
  const [details, setDetails] = useState("");
  const [lines, setLines] = useState<DraftTransferLine[]>([
    { key: "tline-1", inventoryItemId: "", unitNum: 1, quantity: "1", details: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadTransfers = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchStockTransfers(uid);
      setTransfers(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "تعذر تحميل سجل التحويلات المخزنية.");
    } finally {
      setLoading(false);
    }
  }, [onNotify, uid]);

  useEffect(() => {
    void loadTransfers();
  }, [loadTransfers]);

  useEffect(() => {
    if (!fromWarehouseId && warehouses.length > 0) {
      setFromWarehouseId(warehouses[0].id);
    }
    if (!toWarehouseId && warehouses.length > 1) {
      const alt = warehouses.find((w) => w.id !== (fromWarehouseId || warehouses[0]?.id));
      if (alt) setToWarehouseId(alt.id);
    }
  }, [fromWarehouseId, toWarehouseId, warehouses]);

  const summaries = useMemo(() => aggregateCatalogItemSummary(inventory), [inventory]);

  const sourceAvailableItems = useMemo(() => {
    if (!fromWarehouseId) return [];
    return summaries
      .map((s) => {
        const balance = resolveWarehouseItemBalance(inventory, s.master, fromWarehouseId);
        return {
          master: s.master,
          balance,
          available: balance.warehouseId === fromWarehouseId ? balance.quantity : 0,
        };
      })
      .filter((entry) => entry.available > 0 && entry.master.isActive !== false);
  }, [fromWarehouseId, inventory, summaries]);

  const handleSubmit = async () => {
    if (saving) return;
    setError("");
    if (!fromWarehouseId || !toWarehouseId || fromWarehouseId === toWarehouseId) {
      setError("اختر مخزنين مختلفين (المصدر والوجهة).");
      return;
    }
    const preparedLines: Array<{ inventoryItemId: string; quantity: number; unitNum: 1 | 2 | 3; details?: string }> = [];
    const seen = new Set<string>();
    for (const line of lines) {
      if (!line.inventoryItemId) {
        setError("اختر الصنف في كل سطر تحويل.");
        return;
      }
      if (seen.has(line.inventoryItemId)) {
        setError("لا تكرر نفس الصنف في أكثر من سطر.");
        return;
      }
      seen.add(line.inventoryItemId);
      const qty = formNumber(line.quantity, 4);
      if (qty === null || qty <= 0) {
        setError("أدخل كمية موجبة صالحة لكل صنف.");
        return;
      }
      preparedLines.push({
        inventoryItemId: line.inventoryItemId,
        quantity: qty,
        unitNum: line.unitNum,
        details: line.details.trim() || undefined,
      });
    }
    if (preparedLines.length === 0) {
      setError("أضف سطر تحويل واحدًا على الأقل.");
      return;
    }

    setSaving(true);
    try {
      await createStockTransfer(uid, {
        fromWarehouseId,
        toWarehouseId,
        transferDate: transferDate || defaultDate,
        details: details.trim(),
        idempotencyKey: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        lines: preparedLines,
      });
      onNotify("تم تنفيذ التحويل المخزني وترحيل الكمية والتكلفة بدقة.");
      setDetails("");
      setLines([{ key: `tline-${Date.now()}`, inventoryItemId: "", unitNum: 1, quantity: "1", details: "" }]);
      await loadTransfers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تنفيذ التحويل المخزني.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="nasqo-pinned-layout" data-testid="inventory-transfers-screen" dir="rtl">
      <InventorySectionNav active="inventory-transfers" onNavigate={onNavigateSection} />
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main style={{ padding: "12px", display: "grid", gap: "14px" }}>
          <section
            className="items-catalog-form-card"
            data-testid="transfer-create-card"
            style={{ padding: "12px" }}
          >
            <h2 style={{ margin: "0 0 8px", fontSize: 15 }}>إنشاء تحويل مخزني جديد</h2>
            {error ? (
              <p role="alert" className="field-inline-error" data-testid="transfer-error">
                {error}
              </p>
            ) : null}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
              <label className="items-catalog-field">
                <span className="items-lbl blue">من المخزن (المصدر)</span>
                <select
                  aria-label="المخزن المصدر"
                  data-testid="transfer-from-warehouse"
                  value={fromWarehouseId}
                  onChange={(e) => setFromWarehouseId(e.target.value)}
                >
                  <option value="">اختر المصدر</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">إلى المخزن (الوجهة)</span>
                <select
                  aria-label="المخزن الوجهة"
                  data-testid="transfer-to-warehouse"
                  value={toWarehouseId}
                  onChange={(e) => setToWarehouseId(e.target.value)}
                >
                  <option value="">اختر الوجهة</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">تاريخ التحويل</span>
                <input
                  type="date"
                  dir="ltr"
                  aria-label="تاريخ التحويل"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                />
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">بيان التحويل</span>
                <KeyboardInput
                  aria-label="بيان التحويل"
                  placeholder="ملاحظات التحويل..."
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                />
              </label>
            </div>

            <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
              {lines.map((line, idx) => {
                const chosen = sourceAvailableItems.find((e) => e.master.id === line.inventoryItemId);
                return (
                  <div
                    key={line.key}
                    style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 6, alignItems: "center" }}
                  >
                    <select
                      aria-label={`الصنف في سطر التحويل ${idx + 1}`}
                      data-testid={`transfer-line-item-${idx}`}
                      value={line.inventoryItemId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) => (row.key === line.key ? { ...row, inventoryItemId: e.target.value, unitNum: 1 } : row)),
                        )
                      }
                    >
                      <option value="">اختر صنفًا متاحًا في المصدر...</option>
                      {sourceAvailableItems.map((entry) => (
                        <option key={entry.master.id} value={entry.master.id}>
                          {entry.master.name} (متاح: {formatQuantity(entry.available)} {entry.master.unit})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`وحدة سطر التحويل ${idx + 1}`}
                      value={String(line.unitNum)}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) =>
                            row.key === line.key ? { ...row, unitNum: Number(e.target.value) as 1 | 2 | 3 } : row,
                          ),
                        )
                      }
                    >
                      <option value="1">{chosen?.master.unit || "حبة"}</option>
                      {chosen?.master.unit2 ? (
                        <option value="2">{chosen.master.unit2} ({chosen.master.count2 ?? 1})</option>
                      ) : null}
                      {chosen?.master.unit3 ? (
                        <option value="3">{chosen.master.unit3} ({(chosen.master.count2 ?? 1) * (chosen.master.count3 ?? 1)})</option>
                      ) : null}
                    </select>
                    <KeyboardInput
                      aria-label={`كمية التحويل ${idx + 1}`}
                      data-testid={`transfer-line-qty-${idx}`}
                      inputMode="decimal"
                      placeholder="الكمية"
                      value={line.quantity}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row) => (row.key === line.key ? { ...row, quantity: e.target.value } : row)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="ref-btn"
                      disabled={lines.length <= 1}
                      aria-label="حذف سطر التحويل"
                      onClick={() => setLines((prev) => prev.filter((r) => r.key !== line.key))}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                );
              })}
            </div>

            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button
                type="button"
                className="ref-btn"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { key: `tline-${Date.now()}-${prev.length}`, inventoryItemId: "", unitNum: 1, quantity: "1", details: "" },
                  ])
                }
              >
                <PlusIcon /> <span>سطر تحويل آخر</span>
              </button>
              <button
                type="button"
                className="ref-btn green"
                data-testid="transfer-submit-btn"
                disabled={saving || warehouses.length < 2}
                onClick={() => void handleSubmit()}
              >
                {saving ? "جارٍ الترحيل..." : "ترحيل التحويل المخزني"}
              </button>
            </div>
          </section>

          <section>
            <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>سجل التحويلات المخزنية</h3>
            {loading ? (
              <p>جارٍ تحميل التحويلات...</p>
            ) : transfers.length === 0 ? (
              <p style={{ fontSize: 13, color: "#64748b" }}>لا توجد تحويلات مخزنية مسجلة بعد.</p>
            ) : (
              <div className="items-catalog-table-wrap">
                <table className="items-catalog-table" data-testid="transfers-history-table">
                  <thead>
                    <tr>
                      <th>التاريخ</th>
                      <th>من مخزن</th>
                      <th>إلى مخزن</th>
                      <th>الأصناف والكميات</th>
                      <th>التكلفة المنقولة</th>
                      <th>البيان</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transfers.map((tx) => {
                      const totalMinor = tx.lines.reduce((s, l) => s + Number(l.postedCostMinor ?? 0), 0);
                      return (
                        <tr key={String(tx.id)}>
                          <td>{tx.transferDate}</td>
                          <td>{tx.fromWarehouseName ?? tx.fromWarehouseId}</td>
                          <td>{tx.toWarehouseName ?? tx.toWarehouseId}</td>
                          <td>
                            {tx.lines
                              .map((l) => `${l.itemName || l.inventoryItemId}: ${formatQuantity(l.quantity)} ${l.unit || ""}`)
                              .join(" · ")}
                          </td>
                          <td><bdi>{totalMinor > 0 ? formatAmount(totalMinor / 100) : "—"}</bdi></td>
                          <td>{tx.details}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </main>
      </MobileScroll>
    </div>
  );
}
