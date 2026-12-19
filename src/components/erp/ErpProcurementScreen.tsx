import { executeErpAction } from "../../firebase";
import { ErpPostingButton } from "./ErpPostingButton";
import { ErpRecordManager, type ErpQuickCreateHandler } from "./ErpRecordManager";
import { usesNativeDocumentOutput } from "../../hybrid/documentOutput";
import { useMemo, useState } from "react";
import { addMoney, mulMoney } from "../../utils/moneyMath";
import { formatAmount } from "../../accounting";
import {
  type ErpPurchaseOrder,
  type ErpWorkspaceData,
} from "../../erp";
import { MobileScroll, useKeyboard } from "../../mobile";
import type {
  AccountRecord,
  CurrencyCode,
  InventoryItemRecord,
  WarehouseRecord,
} from "../../types";
import { triggerHaptic } from "../../utils/haptics";
import { canReceiveAgainstExistingStock } from "../../legacy/liveSafety";

export function ErpProcurementScreen({
  uid,
  currency,
  accounts,
  warehouses,
  inventory,
  currencyCodes,
  erpData,
  onUpdateErpData,
  onQuickCreate,
  onToast,
}: {
  uid: string;
  currency: CurrencyCode;
  accounts: readonly AccountRecord[];
  warehouses: readonly WarehouseRecord[];
  inventory: readonly InventoryItemRecord[];
  currencyCodes?: readonly string[];
  erpData: ErpWorkspaceData;
  onUpdateErpData: (next: ErpWorkspaceData) => Promise<boolean>;
  onQuickCreate?: ErpQuickCreateHandler;
  onToast: (msg: string) => void;
}) {
  const keyboard = useKeyboard();
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);

  const openAmounts = useMemo(() => {
    const amounts = new Map<string, number>();
    for (const order of erpData.purchaseOrders) {
      if (order.status === "received") continue;
      try {
        const total = order.lines.reduce((sum, line) => addMoney(sum, mulMoney(line.quantity, line.unitCost)), 0);
        amounts.set(order.currency, addMoney(amounts.get(order.currency) ?? 0, total));
      } catch (error) {
        if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
        return null;
      }
    }
    if (!amounts.size) amounts.set(currency, 0);
    return Array.from(amounts);
  }, [erpData.purchaseOrders, currency]);

  const handleReceivePo = async (po: ErpPurchaseOrder, exchangeRate: number) => {
    if(usesNativeDocumentOutput()){onToast("هذا الترحيل المتقدم غير مدعوم محليًا بعد؛ استخدم شاشة المستند الأصلية. لم يُرحّل أي أثر.");return;}
    keyboard.hide();
    if (po.status === "received") return;
    // Validate every line before the first write. Never merge a new receipt
    // into a legacy stock balance that has not been counted and approved.
    const unsafe = po.lines.find((line) => {
      const match = inventory.find((item) => item.id === line.inventoryItemId);
      return !match || !canReceiveAgainstExistingStock(match);
    });
    if (unsafe) {
      onToast(`تعذر استلام ${po.poNumber}: الصنف «${unsafe.itemName}» يحتاج جردًا معتمدًا أو لم يعد موجودًا. لم تُرحّل أي حركة.`);
      return;
    }
    setReceivingPoId(po.id);
    try {
      await executeErpAction(uid,{action:'receivePurchaseOrder',id:po.id,exchangeRate,expectedRevision:(po as unknown as {_revision:string})._revision});
      triggerHaptic("success");
      onToast(`تم استلام ${po.poNumber} وتحديث المخزون وترحيل فاتورة المورد`);
    } catch(e) {
      onToast(e instanceof Error?e.message:"تعذر استلام أمر الشراء حاليًا");
    } finally {
      setReceivingPoId(null);
    }
  };

  return (
    <MobileScroll className="app-screen erp-scroll">
      <main className="erp-page" data-testid="erp-procurement-screen">
        {usesNativeDocumentOutput()?<p role="note" className="field-inline-error">حفظ السجلات الإدارية متاح محليًا. الترحيل المتقدم والاستلام والتصنيع غير متاحة هنا؛ استخدم شاشات الفاتورة والسند الأصلية.</p>:null}
        <section className="erp-summary-strip">
          <div>
            <small>أوامر الشراء المفتوحة</small>
            <strong>{erpData.purchaseOrders.filter((p) => p.status !== "received").length}</strong>
          </div>
          <div>
            <small>قيمة التوريد المفتوحة</small>
            {openAmounts ? openAmounts.map(([code, amount]) => (
              <strong key={code} className="warn"><bdi>{formatAmount(amount)} {code}</bdi></strong>
            )) : <span role="alert">راجع قيم أوامر الشراء المفتوحة</span>}
          </div>
        </section>

        <ErpRecordManager uid={uid} collection="purchaseOrders" erpData={erpData} currency={currency} accounts={accounts} warehouses={warehouses} inventory={inventory} currencyCodes={currencyCodes} onQuickCreate={onQuickCreate} onToast={onToast}
          extraActions={row => row.status === "approved" && !usesNativeDocumentOutput() ? (
            <ErpPostingButton key={JSON.stringify([row._revision, currency, row.currency])}
              base={currency} currency={row.currency} className="erp-primary-btn" disabled={receivingPoId === row.id}
              onToast={onToast} onPost={rate => handleReceivePo(row as ErpPurchaseOrder, rate)}>
              استلام أمر الشراء
            </ErpPostingButton>
          ) : null} />
      </main>
    </MobileScroll>
  );
}
