import { useState } from "react";
import { CheckCircledIcon, Cross2Icon, Pencil1Icon } from "@radix-ui/react-icons";
import { formNumber } from "../utils/financialInput";
import { addMoney, divMoney, mulMoney, roundMoney } from "../utils/moneyMath";
import { useHybridPresentation } from "../hybrid/presentationAdapter";
import { batchUpdateInventoryItems } from "../firebase";
import type { InventoryItemRecord } from "../types";
import { triggerHaptic } from "../utils/haptics";

interface InventoryBulkEditBarProps {
  uid: string;
  items: readonly InventoryItemRecord[];
  selectedIds: ReadonlySet<string>;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onNotify: (message: string) => void;
  onBatchUpdateItems?: (
    updates: {
      item: InventoryItemRecord;
      quantity: number;
      avgCost: number;
      sellingPrice?: number;
      minThreshold?: number;
      quantityUnverified?: boolean;
    }[],
  ) => Promise<void>;
}

export function InventoryBulkEditBar({
  uid,
  items,
  selectedIds,
  onToggleSelectAll,
  onClearSelection,
  onNotify,
  onBatchUpdateItems,
}: InventoryBulkEditBarProps) {
  const { isHybrid } = useHybridPresentation();
  const [priceMode, setPriceMode] = useState<"keep" | "set" | "percent">("keep");
  const [priceValue, setPriceValue] = useState("");
  const [sellingPriceValue, setSellingPriceValue] = useState("");
  const [confirmSellingPrice, setConfirmSellingPrice] = useState(false);
  const [stockMode, setStockMode] = useState<"keep" | "set" | "delta">("keep");
  const [stockValue, setStockValue] = useState("");
  const [minThresholdValue, setMinThresholdValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmStockCount, setConfirmStockCount] = useState(false);

  const selectedItems = items.filter((item) => selectedIds.has(item.id));
  const allSelected = items.length > 0 && selectedItems.length === items.length;

  const handleApply = async () => {
    if (saving || selectedItems.length === 0) return;
    if (priceMode === "keep" && stockMode === "keep" && !sellingPriceValue.trim() && !minThresholdValue.trim()) {
      triggerHaptic("warning");
      onNotify("اختر حقلًا واحدًا على الأقل للتحديث الجماعي (السعر أو الكمية أو الحد الأدنى).");
      return;
    }

    const unverifiedSelected = selectedItems.some((item) => item.quantityUnverified);
    if (unverifiedSelected && stockMode === "delta") {
      onNotify("لا يمكن إضافة أو خصم كمية من رصيد غير معتمد. اختر تعيين كمية بناءً على جرد فعلي.");
      return;
    }
    if (unverifiedSelected && stockMode === "set" && (!stockValue.trim() || !confirmStockCount)) {
      onNotify("لتسوية رصيد مستورد: أدخل كمية الجرد الفعلية وأقر بصحتها أولًا.");
      return;
    }

    if (isHybrid && (priceMode !== "keep" || stockMode !== "keep")) {
      onNotify("استخدم حركة مخزنية لتعديل الكميات والتكلفة على الجهاز.");
      return;
    }
    const price = priceMode === "keep" ? undefined : formNumber(priceValue, 4);
    const stock = stockMode === "keep" ? undefined : formNumber(stockValue, 4);
    const sellingPrice = sellingPriceValue.trim() ? formNumber(sellingPriceValue, 2) : undefined;
    const minThreshold = minThresholdValue.trim() ? formNumber(minThresholdValue, 4) : undefined;
    if (price === null || (price !== undefined && (priceMode === "set" ? price < 0 : price <= -100 || price === 0))) {
      onNotify("أدخل تكلفة غير سالبة أو نسبة تغيير غير صفرية أكبر من ‎-100٪.");
      return;
    }
    if (stock === null || (stock !== undefined && (stockMode === "set" ? stock < 0 : stock === 0))) {
      onNotify("أدخل كمية غير سالبة أو مقدار تغيير غير صفري حتى أربع منازل عشرية.");
      return;
    }
    if (sellingPrice === null || (sellingPrice !== undefined && (sellingPrice <= 0 || !confirmSellingPrice))) {
      onNotify("أدخل سعر بيع موجبًا حتى منزلتين عشريتين وأكّد مراجعته قبل تطبيقه على الأصناف.");
      return;
    }
    if (minThreshold === null || (minThreshold !== undefined && minThreshold < 0)) {
      onNotify("أدخل حدًا أدنى غير سالب حتى أربع منازل عشرية.");
      return;
    }

    // Validate every selected card before submitting the single atomic batch.
    const updates: Parameters<NonNullable<InventoryBulkEditBarProps["onBatchUpdateItems"]>>[0] = [];
    try {
      const factor = priceMode === "percent" && price !== undefined
        ? divMoney(addMoney(100, price, 4), 100, 6) : undefined;
      for (const item of selectedItems) {
        if (!Number.isFinite(item.quantity) || item.quantity < 0 || !Number.isFinite(item.avgCost) || item.avgCost < 0) {
          onNotify(`راجع رصيد وتكلفة الصنف «${item.name}» قبل التحديث.`);
          return;
        }
        if ((stock !== undefined || price !== undefined) &&
            (item.isActive === false || item.costUnverified || item.legacyStockPending || item.legacyTransferIncomplete ||
             (item.quantityUnverified && (stockMode !== "set" || factor !== undefined)))) {
          onNotify(`راجع الجرد والتكلفة للصنف «${item.name}» قبل تعديل رصيده.`);
          return;
        }
        if (stockMode === "delta" && roundMoney(item.quantity, 4) !== item.quantity) {
          onNotify(`دقة رصيد «${item.name}» تتجاوز أربع منازل عشرية. راجع الجرد أولًا.`);
          return;
        }
        const quantity = stock === undefined ? item.quantity :
          stockMode === "set" ? stock : addMoney(item.quantity, stock, 4);
        if (quantity < 0) {
          onNotify(`الخصم يتجاوز رصيد «${item.name}». لم يُطبّق التعديل الجماعي.`);
          return;
        }
        const avgCost = factor === undefined ? (price ?? item.avgCost) : mulMoney(item.avgCost, factor, 2);
        if (factor !== undefined && item.avgCost > 0 && avgCost === 0) {
          onNotify(`نسبة التعديل تصفّر تكلفة «${item.name}». راجع النسبة.`);
          return;
        }
        if (stock !== undefined || price !== undefined) mulMoney(quantity, avgCost);
        updates.push({
          item, avgCost, quantity,
          ...(sellingPrice !== undefined ? { sellingPrice } : {}),
          ...(stockMode === "set" ? { quantityUnverified: false } : {}),
          ...(minThreshold !== undefined ? { minThreshold } : {}),
        });
      }
    } catch {
      onNotify("تتجاوز الكمية أو التكلفة نطاق الدقة المدعوم. راجع القيم قبل التحديث.");
      return;
    }

    setSaving(true);
    try {
      if (onBatchUpdateItems) {
        await onBatchUpdateItems(updates);
      } else {
        await batchUpdateInventoryItems(uid, updates);
      }
      triggerHaptic("success");
      onNotify(`تم تحديث ${updates.length} صنف دفعة واحدة في قاعدة البيانات`);
      setPriceValue("");
      setSellingPriceValue("");
      setConfirmSellingPrice(false);
      setStockValue("");
      setMinThresholdValue("");
      setPriceMode("keep");
      setStockMode("keep");
      setConfirmStockCount(false);
      onClearSelection();
    } catch {
      triggerHaptic("warning");
      onNotify("تعذر تأكيد تحديث الأصناف. راجع الأرصدة قبل إعادة المحاولة.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="inv-bulk-card" aria-label="التعديل الجماعي للمخزون" data-testid="inventory-bulk-edit-bar">
      <div className="inv-bulk-head">
        <label className="inv-bulk-select-all">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() => {
              triggerHaptic("light");
              onToggleSelectAll();
            }}
            data-testid="inventory-select-all-checkbox"
          />
          <span>
            {allSelected ? "إلغاء تحديد الكل" : "تحديد الكل"} ({selectedItems.length} / {items.length})
          </span>
        </label>
        {selectedItems.length > 0 ? (
          <button type="button" className="inv-bulk-clear" onClick={onClearSelection}>
            <Cross2Icon />
            <span>مسح التحديد</span>
          </button>
        ) : null}
      </div>

      {selectedItems.length > 0 ? (
        <div className="inv-bulk-controls" data-testid="inventory-bulk-controls">
          <div className="inv-bulk-field">
            <label>
              <span>تحديث التكلفة / السعر</span>
              <select
                aria-label="نوع تعديل السعر"
                value={priceMode}
                onChange={(e) => setPriceMode(e.target.value as "keep" | "set" | "percent")}
              >
                <option value="keep">بدون تغيير</option>
                <option value="set">تعيين سعر ثابت</option>
                <option value="percent">تعديل بنسبة %</option>
              </select>
            </label>
            {priceMode !== "keep" ? (
              <input
                type="text"
                inputMode="decimal"
                aria-label="قيمة تعديل السعر"
                placeholder={priceMode === "percent" ? "مثال: 10 أو -5" : "السعر الجديد"}
                value={priceValue}
                onChange={(e) => setPriceValue(e.target.value)}
                data-testid="bulk-price-input"
              />
            ) : null}
          </div>

          <div className="inv-bulk-field">
            <label>
              <span>سعر البيع التشغيلي (اختياري)</span>
              <input type="text" inputMode="decimal" aria-label="سعر البيع المعتمد" placeholder="أدخل السعر المعتمد" value={sellingPriceValue} onChange={(e) => { setSellingPriceValue(e.target.value); setConfirmSellingPrice(false); }} />
            </label>
            {sellingPriceValue.trim() ? (
              <label style={{ display: "block", fontSize: 12, color: "#854d0e" }}>
                <input type="checkbox" aria-label="تأكيد اعتماد سعر البيع" checked={confirmSellingPrice} onChange={(e) => setConfirmSellingPrice(e.target.checked)} />
                أقر بأن سعر البيع أُدخل وراجعته يدويًا.
              </label>
            ) : null}
          </div>
          <div className="inv-bulk-field">
            <label>
              <span>تحديث الكمية</span>
              <select
                aria-label="نوع تعديل الكمية"
                value={stockMode}
                onChange={(e) => { setStockMode(e.target.value as "keep" | "set" | "delta"); setConfirmStockCount(false); }}
              >
                <option value="keep">بدون تغيير</option>
                <option value="set">تعيين كمية موحدة</option>
                <option value="delta">إضافة / خصم (±)</option>
              </select>
            </label>
            {stockMode !== "keep" ? (
              <input
                type="text"
                inputMode="decimal"
                aria-label="قيمة تعديل الكمية"
                placeholder={stockMode === "delta" ? "مثال: +10 أو -3" : "الكمية الجديدة"}
                value={stockValue}
                onChange={(e) => { setStockValue(e.target.value); setConfirmStockCount(false); }}
                data-testid="bulk-stock-input"
              />
            ) : null}
          </div>

          <div className="inv-bulk-field">
            <label>
              <span>الحد الأدنى للتنبيه (اختياري)</span>
              <input
                type="text"
                inputMode="decimal"
                aria-label="الحد الأدنى الجماعي"
                placeholder="اتركه فارغًا للإبقاء"
                value={minThresholdValue}
                onChange={(e) => setMinThresholdValue(e.target.value)}
                data-testid="bulk-threshold-input"
              />
            </label>
          </div>

          {selectedItems.some((item) => item.quantityUnverified) ? (
            <div role="status" style={{ fontSize: 12, color: "#854d0e" }}>
              أصناف مستوردة بحاجة إلى تسوية. لا يمكن حساب حركة نسبية على كمية غير معتمدة.
              {stockMode === "set" ? (
                <label style={{ display: "block", marginTop: 6 }}>
                  <input type="checkbox" checked={confirmStockCount} onChange={(e) => setConfirmStockCount(e.target.checked)} aria-label="تأكيد جرد المخزون الفعلي" />
                  أؤكد أن القيمة المحددة ناتجة عن جرد فعلي، وأوافق على اعتمادها رصيدًا تشغيليًا.
                </label>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            className="inv-bulk-apply"
            disabled={saving}
            onClick={handleApply}
            data-testid="bulk-apply-btn"
          >
            {saving ? (
              <span>جارٍ التطبيق...</span>
            ) : (
              <>
                <CheckCircledIcon />
                <span>تطبيق على {selectedItems.length} صنف</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <p className="inv-bulk-hint">
          <Pencil1Icon /> حدّد صنفًا أو أكثر من الجدول لتعديل الأسعار أو الكميات دفعة واحدة.
        </p>
      )}
    </section>
  );
}
