import { businessToday } from '../src/utils/businessDate.ts';
import type { DatabaseSync } from 'node:sqlite';
import { ErpValidationError, erpRows, payrollCurrency } from '../src/erpRecordRules.ts';
import { getFullWorkspaceBundle, loadErpDataRows, withTransaction, insertLedgerEntryRow, upsertAccountRow, writeAudit,
  assertNotInClosedPeriod, stockQtyTicks, proportionalMinorUnits, effectiveInventoryValuationMinor,
  exactAvgCostFromMinor } from './sqliteDb.ts';
import { computeEmployeeNetSalary, type ErpWorkspaceData } from '../src/erp.ts';
import { fromMinorUnits, parseExactDecimal, parseFinancialNumber, mulMoney, addMoney } from './moneyMath.ts';

type ProductionStock = {
  id: string;
  unit: string;
  currency_code: string;
  quantity: number;
  avg_cost: number;
  valuation_minor: number | null;
};

function exactStockTicks(quantity: number): bigint {
  const ticks = stockQtyTicks(quantity);
  if (fromMinorUnits(Number(ticks), 4) !== quantity) {
    throw new ErpValidationError('كمية الإنتاج تتجاوز دقة المخزون المتاحة.');
  }
  return ticks;
}

// A production completion changes the composition of inventory, not its total
// carrying value. Plan all debits and credits inside the caller's transaction.
function completeProduction(db: DatabaseSync, w: string, data: ErpWorkspaceData, id: string, today: string) {
  assertNotInClosedPeriod(db, w, today);
  const order = data.productionOrders.find(o => o.id === id);
  const bom = data.boms.find(b => b.id === order?.bomId);
  if (!order || !['planned', 'in-progress'].includes(order.status) || order.completedDate ||
      !bom || bom.finishedItemId !== order.finishedItemId || !Array.isArray(bom.components) ||
      !bom.components.length || bom.components.length > 100 || !(order.quantityToProduce > 0)) {
    throw new ErpValidationError('تحقق من أمر الإنتاج وقائمة المواد والمنتج النهائي.');
  }
  const select = db.prepare(`SELECT i.id, i.unit, i.currency_code, i.quantity, i.avg_cost, i.valuation_minor
    FROM inventory_items i JOIN warehouses wh ON wh.workspace_id=i.workspace_id AND wh.id=i.warehouse_id
    WHERE i.workspace_id=? AND i.warehouse_id=? AND i.id=? AND i.quantity_unverified=0 AND i.bstate=1`);
  const warehouse = order.warehouseId;
  const readStock = (itemId: string, unit: string) => {
    const item = select.get(w, warehouse, itemId) as ProductionStock | undefined;
    if (!item || item.unit !== unit || !item.currency_code?.trim() ||
        !Number.isFinite(item.avg_cost) || item.avg_cost < 0 || !Number.isFinite(item.quantity) || item.quantity < 0) {
      throw new ErpValidationError('تحقق من رصيد الصنف ووحدته وتكلفته في مخزن الإنتاج.');
    }
    const ticks = exactStockTicks(item.quantity);
    const value = effectiveInventoryValuationMinor(item.quantity, item.avg_cost, item.valuation_minor);
    if (item.valuation_minor !== null && item.valuation_minor !== value) {
      throw new ErpValidationError('قيمة الصنف لا تتطابق مع تكلفة رصيده في مخزن الإنتاج.');
    }
    return { id: item.id, currency: item.currency_code, ticks, value };
  };
  const produced = exactStockTicks(order.quantityToProduce);
  const finished = readStock(order.finishedItemId, bom.finishedUnit);
  const updates = new Map<string, { ticks: bigint; value: number }>();
  let newValue = finished.value;
  for (const line of bom.components) {
    if (!line || typeof line.inventoryItemId !== 'string' || line.inventoryItemId === finished.id ||
        updates.has(line.inventoryItemId) || !Number.isFinite(line.quantityPerUnit) || line.quantityPerUnit <= 0) {
      throw new ErpValidationError('لا يمكن تكرار المواد أو استخدام المنتج نفسه كمادة خام. تحقق من كميات المواد.');
    }
    const item = readStock(line.inventoryItemId, line.unit);
    if (item.currency !== finished.currency) throw new ErpValidationError('يجب أن تتطابق عملة الخامات والمنتج.');
    // Keep fractional recipes exact. Never round a nonzero consumption to zero.
    const factor = parseExactDecimal(line.quantityPerUnit);
    if (!factor) throw new ErpValidationError('كمية المادة الخام غير صالحة.');
    const scale = 10n ** BigInt(factor.scale);
    const numerator = produced * factor.value;
    if (numerator % scale !== 0n) throw new ErpValidationError('كمية الخامة المطلوبة تتجاوز دقة المخزون المتاحة.');
    const consumed = numerator / scale;
    if (consumed <= 0n || consumed > item.ticks) throw new ErpValidationError('الخامات غير كافية للإنتاج.');
    const cost = proportionalMinorUnits(item.value, consumed, item.ticks);
    newValue += cost;
    if (!Number.isSafeInteger(newValue)) throw new ErpValidationError('تكلفة الإنتاج تتجاوز الدقة النقدية المتاحة.');
    updates.set(item.id, { ticks: item.ticks - consumed, value: item.value - cost });
  }
  updates.set(finished.id, { ticks: finished.ticks + produced, value: newValue });
  const update = db.prepare(`UPDATE inventory_items SET quantity=?, avg_cost=?, valuation_minor=?, updated_at=?
    WHERE workspace_id=? AND warehouse_id=? AND id=?`);
  const now = new Date().toISOString();
  for (const [itemId, { ticks, value }] of updates) {
    const qty = fromMinorUnits(Number(ticks), 4);
    const avg = exactAvgCostFromMinor(qty, value);
    if (effectiveInventoryValuationMinor(qty, avg, value) !== value) {
      throw new ErpValidationError('لا يمكن حفظ تكلفة الإنتاج بالدقة المطلوبة.');
    }
    if (update.run(qty, avg, value, now, w, warehouse, itemId).changes !== 1) {
      throw new ErpValidationError('تغير رصيد مخزن الإنتاج. أعد المحاولة.', 409);
    }
  }
  const saved = db.prepare(`UPDATE erp_production_orders SET status='completed', completed_date=?
    WHERE workspace_id=? AND id=? AND status=?`).run(today, w, order.id, order.status);
  if (saved.changes !== 1) throw new ErpValidationError('تغيّر أمر الإنتاج. أعد المحاولة.', 409);
}

// An ERP record contains its own currency but no historical conversion rate.
// Accept parity only when it is the base currency or an explicit quote.
function postingRate(currency: string, base: string, raw: unknown, amount: number): number {
  if (currency === base && raw === undefined) return 1;
  try {
    const rate = parseFinancialNumber(raw);
    if (rate >= 0.0001 && (currency !== base || rate === 1) && mulMoney(amount, rate) > 0) return rate;
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
  }
  throw new ErpValidationError('أدخل سعر صرف صالحًا إلى عملة المنشأة قبل الترحيل.');
}

/** Existing web business buttons execute one transaction, never a UI sequence of
 * stock writes followed by a possibly failed record save. Amounts come from DB. */
export function executeErpAction(db:DatabaseSync,w:string,input:Record<string,unknown>){
 if(!input||Object.keys(input).some(k=>!['action','id','expectedRevision','currency','month','exchangeRate'].includes(k)))throw new ErpValidationError('طلب ترحيل غير صالح.');
 const action=input.action;
 if (action === 'completeProduction' && 'exchangeRate' in input) throw new ErpValidationError('طلب إنتاج غير صالح.');
 if(typeof action !== 'string' || !['receivePurchaseOrder','convertDeal','completeProduction','postPayroll'].includes(action))throw new ErpValidationError('العملية غير مدعومة.');
 return withTransaction(db,()=>{
  const data=loadErpDataRows(db,w),bundle=getFullWorkspaceBundle(db,w),today=businessToday(bundle.workspace.businessProfile?.timezone);
  if(action==='postPayroll'){
   const month=input.month,currency=input.currency;
   if(month!==today.slice(0,7)||typeof currency!=='string'||!bundle.currencies.some(c=>c.name===currency))throw new ErpValidationError('شهر الرواتب أو العملة غير صالح.');
   const key=`erp-payroll:${month}`;
   if(db.prepare('SELECT 1 FROM ledger_entries WHERE workspace_id=? AND idempotency_key=?').get(w,key))return bundle;
   if (currency !== payrollCurrency(data.employees, bundle.accounts, bundle.workspace.defaultCurrency)) {
     throw new ErpValidationError('يجب أن تتطابق عملة المسير مع عملة كل راتب مستحق.');
   }
   const amount=data.employees.filter(e=>e.status!=='inactive').reduce((sum,e)=>sum+computeEmployeeNetSalary(e),0);
   if(!Number.isFinite(amount)||amount<=0)throw new ErpValidationError('لا توجد رواتب مستحقة.');
   const exchangeRate = postingRate(currency, bundle.workspace.defaultCurrency, input.exchangeRate, amount);
   const account=upsertAccountRow(db,w,{name:`مسير رواتب ${month}`,category:'employees',currency:currency as any,openingBalance:0});
   insertLedgerEntryRow(db,w,{accountId:account.id,accountName:account.name,kind:'voucher',typeLabel:'صرف رواتب',payment:'cash',direction:'debit',amount,currency:currency as any,exchangeRate,invoiceContent:'none',entryDate:today,details:`مسير رواتب ${month}`,expenseCategory:'رواتب وأجور',idempotencyKey:key});
   db.prepare('UPDATE erp_meta SET last_payroll_run_month=? WHERE workspace_id=?').run(month,w);
  }else{
   const c=action==='receivePurchaseOrder'?'purchaseOrders':action==='convertDeal'?'deals':'productionOrders';
   const record=erpRows(data,c).find(r=>r.id===input.id);if(!record)throw new ErpValidationError('السجل غير موجود.',404);
   if(record.postedLedgerEntryId||record.convertedInvoiceEntryId||record.status==='completed')return bundle;
   if(record._revision!==input.expectedRevision)throw new ErpValidationError('تغيّر السجل؛ حدّثه قبل الترحيل.',409);
   if(action==='receivePurchaseOrder'){
    if(record.status!=='approved')throw new ErpValidationError('اعتمد أمر الشراء أولًا.');
    const supplier=bundle.accounts.find(a=>a.id===record.supplierAccountId);if(!supplier||supplier.currency!==record.currency)throw new ErpValidationError('حساب المورد أو عملته غير صالح.');
    let amount = 0;
    const lines = record.lines.map((line: {inventoryItemId: string; quantity: number; unitCost: number}) => {
      const item = bundle.inventory.find(i => i.id === line.inventoryItemId);
      if (!item || item.quantityUnverified || (item.warehouseId && item.warehouseId !== record.warehouseId)) {
        throw new ErpValidationError('الصنف غير متاح في مخزن الاستلام.');
      }
      let total: number;
      try {
        total = mulMoney(line.quantity, line.unitCost);
        amount = addMoney(amount, total);
      } catch (error) {
        if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
        throw new ErpValidationError('قيمة أمر الشراء تتجاوز الدقة المالية المتاحة.');
      }
      return {inventoryItemId:item.id, itemName:item.name, unit:item.unit, warehouseId:record.warehouseId,
        quantity:line.quantity, price:line.unitCost, total};
    });
    const exchangeRate = postingRate(record.currency, bundle.workspace.defaultCurrency, input.exchangeRate, amount);
    const entry=insertLedgerEntryRow(db,w,{accountId:supplier.id,accountName:supplier.name,kind:'invoice',typeLabel:'فاتورة شراء (PO)',payment:'credit',direction:'credit',amount,currency:record.currency,exchangeRate,details:record.notes,documentNumber:record.poNumber,warehouseId:record.warehouseId,warehouseName:record.warehouseName,invoiceContent:'items',entryDate:today,lines,idempotencyKey:`erp-po:${record.id}`});
    db.prepare("UPDATE erp_purchase_orders SET status='received',posted_ledger_entry_id=? WHERE workspace_id=? AND id=?").run(entry.id,w,record.id);
   }else if(action==='convertDeal'){
    if(record.stage!=='won')throw new ErpValidationError('يجب إغلاق الصفقة بنجاح أولًا.');
    const account=bundle.accounts.find(a=>a.id===record.clientAccountId);if(!account||account.currency!==record.currency||record.value<=0)throw new ErpValidationError('حساب الصفقة أو قيمتها غير صالح.');
    const exchangeRate = postingRate(record.currency, bundle.workspace.defaultCurrency, input.exchangeRate, record.value);
    const entry=insertLedgerEntryRow(db,w,{accountId:account.id,accountName:account.name,kind:'invoice',typeLabel:'فاتورة مبيعات حرة',payment:'credit',direction:'debit',amount:record.value,currency:record.currency,exchangeRate,details:record.title,invoiceContent:'free',entryDate:today,idempotencyKey:`erp-deal:${record.id}`});
    db.prepare('UPDATE erp_deals SET converted_invoice_entry_id=? WHERE workspace_id=? AND id=?').run(entry.id,w,record.id);
   }else{
    try {
      completeProduction(db, w, data, record.id, today);
    } catch (error) {
      if (error instanceof RangeError) throw new ErpValidationError('كمية الإنتاج أو تكلفته تتجاوز الدقة المتاحة.');
      throw error;
    }
   }
  }
  writeAudit(db,w,w,'erp_records',String(input.id??input.month),String(action));
  return getFullWorkspaceBundle(db,w);
 });
}
