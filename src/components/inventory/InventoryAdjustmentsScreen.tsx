import { useMemo, useState } from "react";
import { UploadIcon } from "@radix-ui/react-icons";
import { formatAmount } from "../../accounting";
import { postInventoryStockOperation } from "../../firebase";
import { KeyboardInput, MobileScroll } from "../../mobile";
import type { CurrencyCode, InventoryItemRecord, WarehouseRecord } from "../../types";
import { formNumber } from "../../utils/financialInput";
import { aggregateCatalogItemSummary, resolveWarehouseItemBalance } from "../../utils/invoiceCatalog";
import { formatQuantity } from "../../utils/quantityFormat";
import { InventorySectionNav, type InventorySectionId } from "./InventorySectionNav";
import { OpeningStockImportModal } from "./OpeningStockImportModal";

type OperationMode = "opening-stock" | "stock-adjustment" | "reconciliation";

export function InventoryAdjustmentsScreen({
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
  const [opKind, setOpKind] = useState<OperationMode>("opening-stock");
  const [itemId, setItemId] = useState("");
  const [warehouseId, setWarehouseId] = useState(warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? "");
  const [unitNum, setUnitNum] = useState<1 | 2 | 3>(1);
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [entryDate, setEntryDate] = useState(defaultDate);
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [importOpen, setImportOpen] = useState(false);

  const summaries = useMemo(() => aggregateCatalogItemSummary(inventory), [inventory]);
  const selectedMaster = useMemo(
    () => summaries.find((s) => s.master.id === itemId)?.master,
    [itemId, summaries],
  );
  const selectedBalance = useMemo(() => {
    if (!selectedMaster || !warehouseId) return null;
    return resolveWarehouseItemBalance(inventory, selectedMaster, warehouseId);
  }, [inventory, selectedMaster, warehouseId]);

  const currentQtyInWarehouse =
    selectedBalance && selectedBalance.warehouseId === warehouseId ? selectedBalance.quantity : 0;

  const handleSubmit = async () => {
    if (saving) return;
    setError("");
    if (!selectedMaster) {
      setError("اختر بطاقة الصنف من دليل الأصناف.");
      return;
    }
    if (!warehouseId) {
      setError("اختر المخزن المستهدف للعملية.");
      return;
    }
    const parsedQty = formNumber(quantity, 4);
    if (parsedQty === null) {
      setError("أدخل كمية رقمية صالحة.");
      return;
    }
    if (opKind === "opening-stock" && parsedQty <= 0) {
      setError("الرصيد الافتتاحي يتطلب كمية موجبة أكبر من صفر.");
      return;
    }
    if (opKind === "reconciliation" && parsedQty < 0) {
      setError("الجرد الفعلي لا يمكن أن يكون سالبًا.");
      return;
    }
    if (opKind === "stock-adjustment" && parsedQty === 0) {
      setError("أدخل فارق التسوية (موجب للزيادة أو سالب للنقص).");
      return;
    }
    let parsedCost: number | undefined;
    if (unitCost.trim() !== "") {
      const c = formNumber(unitCost, 4);
      if (c === null || c < 0) {
        setError("التكلفة يجب أن تكون رقمًا غير سالب.");
        return;
      }
      parsedCost = c;
    } else if (opKind === "opening-stock") {
      setError("أدخل تكلفة الوحدة للرصيد الافتتاحي.");
      return;
    }

    setSaving(true);
    try {
      await postInventoryStockOperation(uid, {
        operationKind: opKind,
        itemId: selectedMaster.id,
        warehouseId,
        quantity: parsedQty,
        mode: opKind === "reconciliation" ? "set" : "delta",
        unitNum,
        ...(parsedCost !== undefined ? { unitCost: parsedCost } : {}),
        currency: selectedMaster.currencyCode || defaultCurrency,
        entryDate: entryDate || defaultDate,
        details: details.trim() || undefined,
        idempotencyKey: `${opKind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      });
      onNotify("تم تنفيذ العملية المخزنية وترحيل قيدها المحاسبي بنجاح.");
      setQuantity("");
      setUnitCost("");
      setDetails("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تنفيذ العملية المخزنية.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="nasqo-pinned-layout" data-testid="inventory-reconciliation-screen" dir="rtl">
      <InventorySectionNav active="inventory-reconciliation" onNavigate={onNavigateSection} />
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main style={{ padding: "12px", display: "grid", gap: "12px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                className={opKind === "opening-stock" ? "ref-btn green" : "ref-btn"}
                data-testid="op-tab-opening-stock"
                onClick={() => { setOpKind("opening-stock"); setError(""); }}
              >
                رصيد افتتاحي مخزني
              </button>
              <button
                type="button"
                className={opKind === "stock-adjustment" ? "ref-btn green" : "ref-btn"}
                data-testid="op-tab-stock-adjustment"
                onClick={() => { setOpKind("stock-adjustment"); setError(""); }}
              >
                تسوية زيادة / نقص
              </button>
              <button
                type="button"
                className={opKind === "reconciliation" ? "ref-btn green" : "ref-btn"}
                data-testid="op-tab-reconciliation"
                onClick={() => { setOpKind("reconciliation"); setError(""); }}
              >
                جرد فعلي واعتماد الفروق
              </button>
            </div>
            <button
              type="button"
              className="ref-btn"
              data-testid="reconciliation-import-opening-btn"
              onClick={() => setImportOpen(true)}
            >
              <UploadIcon /> <span>استيراد أرصدة افتتاحية (XLSX)</span>
            </button>
          </div>

          <section className="items-catalog-form-card" style={{ padding: "12px" }}>
            {error ? (
              <p role="alert" className="field-inline-error" data-testid="adjustment-error">
                {error}
              </p>
            ) : null}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
              <label className="items-catalog-field">
                <span className="items-lbl blue">بطاقة الصنف *</span>
                <select
                  aria-label="الصنف"
                  data-testid="adjustment-item-select"
                  value={itemId}
                  onChange={(e) => { setItemId(e.target.value); setUnitNum(1); }}
                >
                  <option value="">اختر صنفًا من الدليل...</option>
                  {summaries.map((s) => (
                    <option key={s.master.id} value={s.master.id}>
                      {s.master.name}{s.master.sku ? ` (${s.master.sku})` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">المخزن *</span>
                <select
                  aria-label="المخزن"
                  data-testid="adjustment-warehouse-select"
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                >
                  <option value="">اختر مخزنًا...</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">الوحدة</span>
                <select
                  aria-label="الوحدة"
                  value={String(unitNum)}
                  onChange={(e) => setUnitNum(Number(e.target.value) as 1 | 2 | 3)}
                >
                  <option value="1">{selectedMaster?.unit || "حبة"}</option>
                  {selectedMaster?.unit2 ? (
                    <option value="2">{selectedMaster.unit2} ({selectedMaster.count2 ?? 1})</option>
                  ) : null}
                  {selectedMaster?.unit3 ? (
                    <option value="3">{selectedMaster.unit3} ({(selectedMaster.count2 ?? 1) * (selectedMaster.count3 ?? 1)})</option>
                  ) : null}
                </select>
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">
                  {opKind === "opening-stock"
                    ? "الكمية الافتتاحية *"
                    : opKind === "reconciliation"
                      ? "الكمية الفعلية بعد الجرد *"
                      : "مقدار التعديل (+ أو -) *"}
                </span>
                <KeyboardInput
                  aria-label="الكمية"
                  data-testid="adjustment-quantity-input"
                  inputMode="decimal"
                  placeholder={opKind === "stock-adjustment" ? "مثال: 5 أو -2" : "0"}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">
                  {opKind === "opening-stock" ? "تكلفة الوحدة *" : "تكلفة الوحدة (اختياري)"}
                </span>
                <KeyboardInput
                  aria-label="تكلفة الوحدة"
                  data-testid="adjustment-cost-input"
                  inputMode="decimal"
                  placeholder={selectedBalance?.avgCost ? String(selectedBalance.avgCost) : "0"}
                  value={unitCost}
                  onChange={(e) => setUnitCost(e.target.value)}
                />
              </label>
              <label className="items-catalog-field">
                <span className="items-lbl blue">التاريخ</span>
                <input
                  type="date"
                  dir="ltr"
                  aria-label="التاريخ"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                />
              </label>
            </div>
            {selectedMaster && warehouseId ? (
              <div style={{ marginTop: 8, fontSize: 12, color: "#475569" }}>
                الرصيد الحالي في المخزن المختار: <b>{formatQuantity(currentQtyInWarehouse)} {selectedMaster.unit}</b> · متوسط التكلفة:{" "}
                <b>{formatAmount(selectedBalance?.avgCost ?? 0)} {selectedMaster.currencyCode || defaultCurrency}</b>
              </div>
            ) : null}
            <div style={{ marginTop: 8 }}>
              <KeyboardInput
                aria-label="البيان / سبب التسوية"
                placeholder="سبب التسوية أو ملاحظة الجرد..."
                value={details}
                onChange={(e) => setDetails(e.target.value)}
              />
            </div>
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="ref-btn green"
                data-testid="adjustment-submit-btn"
                disabled={saving || warehouses.length === 0 || summaries.length === 0}
                onClick={() => void handleSubmit()}
              >
                {saving
                  ? "جارٍ الحفظ والترحيل..."
                  : opKind === "opening-stock"
                    ? "اعتماد الرصيد الافتتاحي"
                    : opKind === "reconciliation"
                      ? "اعتماد الجرد الفعلي"
                      : "تنفيذ التسوية المخزنية"}
              </button>
            </div>
          </section>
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
