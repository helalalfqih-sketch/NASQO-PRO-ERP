import { DEFAULT_BUSINESS_TIME_ZONE } from '../utils/businessDate.ts';
import { affectsAccountBalance, collectUnresolvedCurrencyTotals, computeAccountSummary } from '../accounting.ts';
import { businessToday } from '../utils/businessSetup.ts';
import { addMoney, mulMoney, subMoney } from '../utils/moneyMath.ts';
import { extractReconciliationTargetCurrency, isLocalReconciliationMode, resolveVerifiedLocalConversion, type UnresolvedCurrencyTotal } from '../utils/currencyReporting.ts';
import type { AccountRecord, CashboxRecord, CurrencyRecord, InventoryItemRecord, LedgerEntryRecord, WarehouseRecord, WorkspaceSettings } from '../types.ts';

export const HOME_ACTIONS = { sale: 'فاتورة بيع', purchase: 'فاتورة شراء', receipt: 'سند قبض', payment: 'سند صرف', journal: 'قيد يومية' } as const;
export type HomeAction = keyof typeof HOME_ACTIONS;
export const HOME_MODULES = { accounts: 'الحسابات', sales: 'المبيعات', purchases: 'المشتريات', inventory: 'المخزون', cashboxes: 'الصناديق', customers: 'العملاء', vendors: 'الموردون', reports: 'التقارير' } as const;
export type HomeModule = keyof typeof HOME_MODULES;
export type HomeRole = 'manager' | 'accountant' | 'cashier' | 'warehouse' | 'sales' | 'purchasing';
export type HomeMetric = 'sales' | 'purchases' | 'cash' | 'receivables' | 'payables' | 'receipts' | 'payments' | 'stockItems' | 'lowStock' | 'warehouses' | 'outOfStock' | 'invoices' | 'vouchers' | 'customers' | 'vendors';
export type HomePrincipal = { id: string; workspaceId: string; role: HomeRole };
export const HOME_POLICIES: Record<HomeRole, { metrics: HomeMetric[]; actions: HomeAction[]; modules: HomeModule[] }> = {
  manager: { metrics: ['sales','purchases','cash','receivables'], actions: ['sale','purchase','receipt','payment','journal'], modules: ['accounts','sales','purchases','inventory','cashboxes','customers','vendors','reports'] },
  accountant: { metrics: ['receivables','payables','cash','invoices'], actions: ['receipt','payment','journal'], modules: ['accounts','customers','vendors','cashboxes','reports'] },
  cashier: { metrics: ['cash','receipts','payments','vouchers'], actions: ['receipt','payment'], modules: ['cashboxes'] },
  warehouse: { metrics: ['stockItems','lowStock','warehouses','outOfStock'], actions: [], modules: ['inventory'] },
  sales: { metrics: ['sales','receivables','customers','invoices'], actions: ['sale','receipt'], modules: ['sales','customers'] },
  purchasing: { metrics: ['purchases','payables','vendors','invoices'], actions: ['purchase','payment'], modules: ['purchases','vendors'] },
};
export type HomeScope = { currency: string; warehouseId: string; branchId: 'main'; fromDate: string; toDate: string };
export type HomeJournal = {id:string;number:number;date:string;currency:string;description:string;lines:{accountId:string;accountName:string;debit:number;credit:number}[]};
export type HomeTarget = { kind:'journal'; document:HomeJournal } | { kind:'warehouse';id:string } | { kind: 'metric'; metric: HomeMetric } | { kind: 'entry'; id: string } | { kind: 'account'; id: string } | { kind: 'item'; id: string };
export type HomeKpi = { id: HomeMetric; label: string; value: number; unit: string; caption: string; breakdown?: Array<{ currency: string; value: number }> };
export type HomeRow = { id: string; title: string; subtitle: string; amount?: number; currency?: string; target: HomeTarget };
export type HomeInput = {
  workspace: WorkspaceSettings; accounts: AccountRecord[]; ledger: LedgerEntryRecord[]; inventory: InventoryItemRecord[];
  warehouses: WarehouseRecord[]; currencies: ({ name: string; code: string } & Partial<CurrencyRecord>)[]; cashboxes: CashboxRecord[];
  authoritativeSummary?: {
    totalLedgerCount: number;
    accountBalances: Array<{ accountId: string; currency: string; entryCount: number; debitMinor: number; creditMinor: number; netMinor: number }>;
    currencyTotals: Array<{ currency: string; entryCount: number; debitMinor: number; creditMinor: number; netMinor: number }>;
  };
};
export type HomeCashReport = { cashboxes: (Omit<CashboxRecord, "details"> & { netBalance: number; totalIn: number; totalOut: number })[] };
export type HomeSnapshot = { version: 1; principal: HomePrincipal; scope: HomeScope; today: string; generatedAt: string;
  source: string; timezone: string; branchName: string; kpis: HomeKpi[]; actions: HomeAction[]; modules: HomeModule[];
  alerts: HomeRow[]; recent: HomeRow[]; currencies: string[]; warehouses: {id:string;name:string}[];
  unresolvedCurrencies?: UnresolvedCurrencyTotal[];
};
export function invoiceSide(e: LedgerEntryRecord): 'sales' | 'purchases' | null {
  if (e.kind !== 'invoice' && e.kind !== 'return') return null;
  if (e.stockPosting) return e.stockSale ? 'sales' : 'purchases';
  if (e.docType !== undefined && [2,7,4].includes(e.docType)) return 'sales';
  if (e.docType !== undefined && [3,9,5].includes(e.docType)) return 'purchases';
  return (e.kind === 'invoice' ? e.direction === 'debit' : e.direction === 'credit') ? 'sales' : 'purchases';
}
export function committed(e: LedgerEntryRecord) { return affectsAccountBalance(e) && (e.postingStatus === 'posted' || e.postingStatus === 'reversed'); }
export function invoiceValue(e:LedgerEntryRecord, byId:Map<string,LedgerEntryRecord>) {
  const original=e.reversedEntryId ? byId.get(e.reversedEntryId) : undefined;
  const source=original??e;
  return {side:invoiceSide(source),amount:(original?-1:1)*(source.kind==='return'?-1:1)*(source.stockPosting?(source.netBeforeTax??source.amount):source.amount)};
}
export function homeEntryAllowed(e: LedgerEntryRecord, role: HomeRole, byId?:Map<string,LedgerEntryRecord>): boolean {
  const source=(e.reversedEntryId&&byId?.get(e.reversedEntryId))||e;
  if (role === 'warehouse') return false; // Stock-only roles must not receive prices or counterparties.
  if (role === 'sales') return invoiceSide(source) === 'sales';
  if (role === 'purchasing') return invoiceSide(source) === 'purchases';
  if (role === 'cashier') return e.kind === 'voucher' && e.payment === 'cash';
  return true;
}
function date(value: unknown): value is string { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value; }
export function resolveHomeScope(input: HomeInput, raw: Partial<HomeScope>, now = new Date()): HomeScope {
  if (Object.keys(raw).some(k => !['currency','warehouseId','branchId','fromDate','toDate'].includes(k))) throw new Error('مرشح الرئيسية غير صالح.');
  const p=input.workspace.userPreferences, today=businessToday(input.workspace.businessProfile?.timezone,now);
  const month=input.workspace.businessProfile?.fiscalYearStartMonth ?? 1;
  const fiscalYear=Number(today.slice(0,4))-(Number(today.slice(5,7))<month?1:0);
  const requestedCurrency=raw.currency ?? p?.defaultCurrency ?? input.workspace.defaultCurrency;
  const currency=input.currencies.find(c=>c.name===requestedCurrency||c.code===requestedCurrency)?.name??requestedCurrency;
  // Never silently turn a stale/unauthorized reference into an unfiltered financial query.
  const warehouseId=raw.warehouseId ?? p?.defaultWarehouseId ?? '';
  const result={currency,warehouseId,branchId:raw.branchId ?? 'main',fromDate:raw.fromDate ?? `${fiscalYear}-${String(month).padStart(2,'0')}-01`,toDate:raw.toDate ?? today};
  const isAllMulti = currency === 'جميع العملات بدون مصارفة';
  const isReconcile = isLocalReconciliationMode(currency);
  const validCurrency = isAllMulti || isReconcile || input.currencies.some(c=>c.name===currency || c.code===currency);
  if (result.branchId!=='main' || !validCurrency || currency==='الكل' ||
      typeof warehouseId!=='string' || warehouseId && !input.warehouses.some(w=>w.id===warehouseId) ||
      !date(result.fromDate) || !date(result.toDate) || result.fromDate>result.toDate || result.toDate>today) throw new Error('راجع عملة ونطاق الرئيسية؛ لا يُجمع أكثر من عملة ولا يُستبدل مرجع محذوف تلقائيًا.');
  return result;
}
export function entryInHomeScope(e: LedgerEntryRecord, scope: HomeScope) {
  const matchCurr = scope.currency === 'جميع العملات بدون مصارفة' || isLocalReconciliationMode(scope.currency) || e.currency === scope.currency;
  return committed(e) && matchCurr && (!scope.warehouseId || e.warehouseId===scope.warehouseId) && e.entryDate>=scope.fromDate && e.entryDate<=scope.toDate;
}
const yieldTask = () => new Promise<void>(resolve=>setTimeout(resolve,0));
function normalizeCatalogCurrencies(input: HomeInput): CurrencyRecord[] {
  return input.currencies.map((c, idx) => ({
    id: c.id ?? idx + 1,
    name: c.name,
    code: c.code,
    symbol: c.symbol ?? c.code,
    ratePrimary: c.ratePrimary ?? 1,
    rateSecondary: c.rateSecondary ?? 1,
    nameSecondary: c.nameSecondary ?? c.name,
    ...(c.legacyId !== undefined ? { legacyId: c.legacyId } : {}),
  }));
}
/** Pure read projection. The service supplies the authenticated principal, never preferences or request JSON. */
export async function buildHomeSnapshot(input: HomeInput, scope: HomeScope, cash: HomeCashReport, principal: HomePrincipal, now=new Date()): Promise<HomeSnapshot> {
  if (principal.workspaceId !== input.workspace.id || !Object.prototype.hasOwnProperty.call(HOME_POLICIES,principal.role)) throw new Error('لا تملك صلاحية عرض الرئيسية.');
  const policy=HOME_POLICIES[principal.role], today=businessToday(input.workspace.businessProfile?.timezone,now);
  const isAllMulti = scope.currency === 'جميع العملات بدون مصارفة';
  const isReconcile = isLocalReconciliationMode(scope.currency);
  const targetCurrency = extractReconciliationTargetCurrency(scope.currency, input.workspace.defaultCurrency || 'ريال');
  const catalog = normalizeCatalogCurrencies(input);

  if (isAllMulti) {
    const currencyNames = [...new Set(input.currencies.map(c => c.name))];
    const perCurrency = await Promise.all(
      currencyNames.map((curr) => buildHomeSnapshot(input, { ...scope, currency: curr }, cash, principal, now)),
    );
    const unresolvedCurrencies = policy.modules.includes('inventory') && principal.role === 'warehouse'
      ? []
      : collectUnresolvedCurrencyTotals(input.ledger);
    const primarySnap = perCurrency[0] ?? await buildHomeSnapshot(input, { ...scope, currency: input.workspace.defaultCurrency || 'ريال' }, cash, principal, now);
    const countMetricIds = new Set(['stockItems','lowStock','warehouses','outOfStock','invoices','vouchers','customers','vendors']);
    const kpis: HomeKpi[] = primarySnap.kpis.map((baseKpi) => {
      const breakdown = perCurrency
        .map((snap) => {
          const item = snap.kpis.find((k) => k.id === baseKpi.id);
          return item ? { currency: snap.scope.currency, value: item.value } : null;
        })
        .filter((x): x is { currency: string; value: number } => Boolean(x));
      if (countMetricIds.has(baseKpi.id)) {
        const totalCount = ['stockItems','lowStock','warehouses','outOfStock'].includes(baseKpi.id)
          ? baseKpi.value
          : breakdown.reduce((s, b) => s + b.value, 0);
        return { ...baseKpi, value: totalCount, unit: '' };
      }
      return {
        ...baseKpi,
        value: breakdown.length === 1 ? breakdown[0].value : 0,
        unit: breakdown.length === 1 ? breakdown[0].currency : 'مفصّل بالعملات',
        breakdown,
      };
    });
    const combinedRecent = input.ledger
      .filter((e) => committed(e) && (!scope.warehouseId || e.warehouseId === scope.warehouseId) && e.entryDate >= scope.fromDate && e.entryDate <= scope.toDate && homeEntryAllowed(e, principal.role))
      .sort((a, b) => b.entryDate.localeCompare(a.entryDate) || b.createdAtMs - a.createdAtMs || b.entryNumber - a.entryNumber)
      .slice(0, 5)
      .map((e) => ({ id: e.id, title: `${e.typeLabel} #${e.entryNumber}`, subtitle: `${e.accountName} · ${e.entryDate}`, amount: e.amount, currency: e.currency, target: homeEntryTarget(e, input) }));
    const mergedAlerts: HomeRow[] = [];
    if (unresolvedCurrencies.length > 0 && principal.role !== 'warehouse') {
      const totalCount = unresolvedCurrencies.reduce((s, u) => s + u.count, 0);
      mergedAlerts.push({
        id: 'unresolved-currencies',
        title: `حركات تاريخية بعملة غير معرّفة (${totalCount} حركة)`,
        subtitle: unresolvedCurrencies.map((u) => u.currency).join('، '),
        target: { kind: 'metric', metric: 'invoices' },
      });
    }
    for (const s of perCurrency) {
      for (const a of s.alerts) {
        if (!mergedAlerts.some((x) => x.id === a.id)) mergedAlerts.push(a);
      }
    }
    return {
      ...primarySnap,
      scope,
      kpis,
      alerts: mergedAlerts.slice(0, 5),
      recent: combinedRecent,
      ...(unresolvedCurrencies.length > 0 ? { unresolvedCurrencies } : {}),
    };
  }

  const entries:LedgerEntryRecord[]=[], balances:LedgerEntryRecord[]=[];
  const byId=new Map(input.ledger.map(e=>[e.id,e]));
  let sales=0,purchases=0,receipts=0,payments=0;
  let lastYieldMs = Date.now();
  for(let i=0;i<input.ledger.length;i++) {
    const e=input.ledger[i];
    if((i&1023)===1023 && Date.now()-lastYieldMs>=12) { await yieldTask(); lastYieldMs=Date.now(); }
    if(!committed(e) || e.entryDate>scope.toDate) continue;
    if (!isReconcile && e.currency !== scope.currency) continue;
    let rate = 1;
    if (isReconcile) {
      const conv = resolveVerifiedLocalConversion(e.currency, {
        localCurrency: targetCurrency,
        currencies: catalog,
        docExchangeRate: e.exchangeRate,
        sourceExchangeRate: e.sourceExchangeRate,
        sourceOrigin: e.sourceOrigin,
        legacyCurrencyId: e.legacyCurrencyId,
        hasJournalLines: Boolean(e.journalLines?.length),
      });
      if (conv.status !== 'verified') continue;
      rate = conv.rate;
    }
    balances.push(e);
    if(!entryInHomeScope(e,scope) || !homeEntryAllowed(e,principal.role,byId))continue;
    entries.push(e);
    if(e.entryDate!==today) continue;
    const {side,amount}=invoiceValue(e,byId);
    const convertedAmt = rate !== 1 ? mulMoney(amount, rate, 2) : amount;
    if(side==='sales') sales=addMoney(sales,convertedAmt);
    if(side==='purchases') purchases=addMoney(purchases,convertedAmt);
    if(e.kind==='voucher' && e.payment==='cash') {
      const cashAmt = rate !== 1 ? mulMoney(e.amount, rate, 2) : e.amount;
      if(e.direction==='credit') receipts=addMoney(receipts,cashAmt);else payments=addMoney(payments,cashAmt);
    }
  }
  const currencyOpt = isReconcile ? { currencies: catalog, localCurrency: targetCurrency } : undefined;
  const unresolvedCurrencies = principal.role === 'warehouse' ? [] : collectUnresolvedCurrencyTotals(input.ledger);
  let receivables=0,payables=0; const attention:HomeRow[]=[];
  if (unresolvedCurrencies.length > 0 && principal.role !== 'warehouse') {
    const totalCount = unresolvedCurrencies.reduce((s, u) => s + u.count, 0);
    attention.push({
      id: 'unresolved-currencies',
      title: `حركات تاريخية بعملة غير معرّفة (${totalCount} حركة)`,
      subtitle: unresolvedCurrencies.map((u) => u.currency).join('، '),
      target: { kind: 'metric', metric: 'invoices' },
    });
  }
  const byAccount=new Map<string,LedgerEntryRecord[]>();
  for(const e of balances) for(const id of new Set([e.accountId,e.counterpartAccountId,...(e.journalLines??[]).map(l=>l.accountId)])) {
    if(!id)continue;const list=byAccount.get(id)??[];list.push(e);byAccount.set(id,list);
  }
  const customers=input.accounts.filter(a=>a.category==='clients'&&!a.isCashAccount);
  const vendors=input.accounts.filter(a=>a.category==='purchases'&&!a.isCashAccount);
  if(policy.metrics.includes('receivables')||policy.metrics.includes('payables')) {
    const authByAcc = !isReconcile && scope.toDate >= today && input.authoritativeSummary?.accountBalances
      ? new Map<string, { debitMinor: number; creditMinor: number }>()
      : null;
    if (authByAcc) {
      for (const row of input.authoritativeSummary!.accountBalances) {
        if (row.currency !== scope.currency) continue;
        const cur = authByAcc.get(row.accountId) ?? { debitMinor: 0, creditMinor: 0 };
        cur.debitMinor += row.debitMinor;
        cur.creditMinor += row.creditMinor;
        authByAcc.set(row.accountId, cur);
      }
    }
    let index=0;
    for(const account of [...customers,...vendors]) {
      if(((++index)&255)===255 && Date.now()-lastYieldMs>=12) { await yieldTask(); lastYieldMs=Date.now(); }
      if(account.category==='clients'&&!policy.metrics.includes('receivables') || account.category==='purchases'&&!policy.metrics.includes('payables')) continue;
      let net: number;
      if (authByAcc) {
        const agg = authByAcc.get(account.id);
        const openSigned = account.currency === scope.currency && Number(account.openingBalance)
          ? (account.openingDirection === 'credit' ? -Number(account.openingBalance) : Number(account.openingBalance))
          : 0;
        net = addMoney(openSigned, agg ? subMoney(agg.debitMinor / 100, agg.creditMinor / 100) : 0);
      } else {
        const summary=computeAccountSummary(account,byAccount.get(account.id)??[],scope.currency,currencyOpt);
        net=subMoney(summary.debitTotal,summary.creditTotal);
      }
      if(account.category==='clients') receivables=addMoney(receivables,Math.max(0,net));
      else payables=addMoney(payables,Math.max(0,-net));
      if(account.category==='clients' && net>0 && (byAccount.get(account.id)??[]).some(e=>e.accountId===account.id && invoiceSide(e)==='sales' && e.dueDate && e.dueDate<today)) attention.push({id:`due:${account.id}`,title:`متابعة تحصيل: ${account.name}`,subtitle:'يوجد مستند تجاوز موعده؛ المبلغ رصيد الحساب الحالي',amount:net,currency:isReconcile?targetCurrency:scope.currency,target:{kind:'account',id:account.id}});
    }
  }
  const stock=policy.modules.includes('inventory') ? input.inventory.filter(i=>!i.quantityUnverified && (!scope.warehouseId||i.warehouseId===scope.warehouseId) && (isReconcile || (i.currencyCode??input.workspace.defaultCurrency)===scope.currency)) : [];
  const low=stock.filter(i=>Number(i.minThreshold)>0&&i.quantity<=Number(i.minThreshold));
  for(const item of low.slice(0,5)) attention.push({id:`low:${item.id}`,title:`مخزون منخفض: ${item.name}`,subtitle:`الرصيد الحالي ${item.quantity} ${item.unit} · الحد ${item.minThreshold}`,target:{kind:'item',id:item.id}});
  const activeBoxes=cash.cashboxes.filter(b=>b.isActive!==false&&b.state!==0&&(isReconcile || b.currencyCode===scope.currency));
  const cashSum = activeBoxes.reduce((n, b) => {
    if (!isReconcile) return addMoney(n, b.netBalance);
    const conv = resolveVerifiedLocalConversion(b.currencyCode, { localCurrency: targetCurrency, currencies: catalog });
    return conv.status === 'verified' ? addMoney(n, mulMoney(b.netBalance, conv.rate, 2)) : n;
  }, 0);
  const unitCurrency = isReconcile ? targetCurrency : scope.currency;
  const values:Record<HomeMetric,number>={sales,purchases,receipts,payments,receivables,payables,cash:cashSum,stockItems:stock.length,outOfStock:stock.filter(i=>i.quantity<=0).length,lowStock:low.length,warehouses:scope.warehouseId?1:input.warehouses.length,invoices:entries.filter(e=>e.kind==='invoice').length,vouchers:entries.filter(e=>e.kind==='voucher').length,customers:customers.filter(a=>isReconcile || a.currency===scope.currency).length,vendors:vendors.filter(a=>isReconcile || a.currency===scope.currency).length};
  const labels:Record<HomeMetric,string>={sales:'مبيعات اليوم',purchases:'مشتريات اليوم',cash:'النقد المتاح',receivables:'مستحقات العملاء',payables:'مستحقات الموردين',receipts:'مقبوضات اليوم',payments:'مدفوعات اليوم',stockItems:'أصناف المخزون',outOfStock:'أصناف نفدت',lowStock:'أصناف دون الحد',warehouses:'المخازن',invoices:'الفواتير المرحّلة',vouchers:'السندات المرحّلة',customers:'العملاء',vendors:'الموردون'};
  const kpis=policy.metrics.map(id=>({id,label:labels[id],value:values[id],unit:['stockItems','lowStock','warehouses','outOfStock','invoices','vouchers','customers','vendors'].includes(id)?'':unitCurrency,
    caption:['cash','receivables','payables'].includes(id)?`حتى ${scope.toDate} · كل المخازن${id==='cash'?' · الصناديق النشطة':''}`:['sales','purchases','receipts','payments'].includes(id)?`${today} · صافي المرتجعات`: `${scope.fromDate} – ${scope.toDate}`}));
  entries.sort((a,b)=>b.entryDate.localeCompare(a.entryDate)||b.createdAtMs-a.createdAtMs||b.entryNumber-a.entryNumber);
  return {version:1,principal,scope,today,generatedAt:now.toISOString(),source:input.workspace.legacySourceSha??'',timezone:input.workspace.businessProfile?.timezone??DEFAULT_BUSINESS_TIME_ZONE,branchName:input.workspace.businessProfile?.branch.name??'الفرع الرئيسي',kpis,actions:[...policy.actions],modules:[...policy.modules],alerts:attention.slice(0,5),recent:entries.slice(0,5).map(e=>({id:e.id,title:`${e.typeLabel} #${e.entryNumber}`,subtitle:`${e.accountName} · ${e.entryDate}`,amount:e.amount,currency:e.currency,target:homeEntryTarget(e,input)})),currencies:[...new Set(input.currencies.map(c=>c.name))],warehouses:input.warehouses.map(w=>({id:w.id,name:w.name})),...(unresolvedCurrencies.length>0?{unresolvedCurrencies}:{})};
}

function homeEntryTarget(e:LedgerEntryRecord,input:HomeInput):HomeTarget {
  if(e.kind!=='simple-entry') return {kind:'entry',id:e.id};
  const lines=e.journalLines?.length?e.journalLines.map(l=>({accountId:l.accountId,accountName:input.accounts.find(a=>a.id===l.accountId)?.name??l.accountId,debit:l.debitMinor/100,credit:l.creditMinor/100})):
    [{accountId:e.accountId,accountName:e.accountName,debit:e.direction==='debit'?e.amount:0,credit:e.direction==='credit'?e.amount:0},
     {accountId:e.counterpartAccountId??'',accountName:e.counterpartAccountName??'',debit:e.direction==='credit'?e.amount:0,credit:e.direction==='debit'?e.amount:0}];
  return {kind:'journal',document:{id:e.id,number:e.entryNumber,date:e.entryDate,currency:e.currency,description:e.details,lines}};
}
export type HomeDetail = {title:string;total:number|null;unit:string;rows:HomeRow[];scope:HomeScope};
export async function buildHomeDetail(input:HomeInput,scope:HomeScope,cash:HomeCashReport,principal:HomePrincipal,metric:HomeMetric,now=new Date()):Promise<HomeDetail> {
  const snapshot=await buildHomeSnapshot(input,scope,cash,principal,now);
  if(!HOME_POLICIES[principal.role].metrics.includes(metric)) throw new Error('لا تملك صلاحية التقرير.');
  const isReconcile = isLocalReconciliationMode(scope.currency);
  const targetCurrency = extractReconciliationTargetCurrency(scope.currency, input.workspace.defaultCurrency || 'ريال');
  const catalog = normalizeCatalogCurrencies(input);
  const currencyOpt = isReconcile ? { currencies: catalog, localCurrency: targetCurrency } : undefined;
  const kpi=snapshot.kpis.find(k=>k.id===metric)!; let rows:HomeRow[]=[]; const byId=new Map(input.ledger.map(e=>[e.id,e]));
  if(metric==='cash') rows=cash.cashboxes.filter(b=>(scope.currency==='جميع العملات بدون مصارفة'||isReconcile||b.currencyCode===scope.currency)&&b.state!==0&&b.isActive!==false).map(b=>({id:String(b.id),title:b.name,subtitle:`وارد ${b.totalIn} · صادر ${b.totalOut}`,amount:b.netBalance,currency:b.currencyCode,target:{kind:'metric',metric:'cash'}}));
  else if(metric==='receivables'||metric==='payables') {
    const byAcc=new Map<string,LedgerEntryRecord[]>();
    for(const e of input.ledger) {
      if(!committed(e) || !(scope.currency==='جميع العملات بدون مصارفة'||isReconcile||e.currency===scope.currency) || e.entryDate>scope.toDate) continue;
      for(const id of new Set([e.accountId,e.counterpartAccountId,...(e.journalLines??[]).map(l=>l.accountId)])) {
        if(!id)continue;const list=byAcc.get(id);if(list)list.push(e);else byAcc.set(id,[e]);
      }
    }
    for(const a of input.accounts.filter(a=>a.category===(metric==='receivables'?'clients':'purchases')&&!a.isCashAccount)){
      const summary=computeAccountSummary(a,byAcc.get(a.id)??[],scope.currency==='جميع العملات بدون مصارفة'?a.currency:scope.currency,currencyOpt), amount=Math.max(0,metric==='receivables'?subMoney(summary.debitTotal,summary.creditTotal):subMoney(summary.creditTotal,summary.debitTotal));
      if(amount>0) rows.push({id:a.id,title:a.name,subtitle:`حتى ${scope.toDate} · كل المخازن`,amount,currency:isReconcile?targetCurrency:(scope.currency==='جميع العملات بدون مصارفة'?a.currency:scope.currency),target:{kind:'account',id:a.id}});
    }
  } else if(['stockItems','lowStock','outOfStock'].includes(metric)) {
    rows=input.inventory.filter(i=>!i.quantityUnverified&&(!scope.warehouseId||i.warehouseId===scope.warehouseId)&&(i.currencyCode??input.workspace.defaultCurrency)===scope.currency&&
      (metric==='lowStock'?Number(i.minThreshold)>0&&i.quantity<=Number(i.minThreshold):metric==='outOfStock'?i.quantity<=0:true))
      .map(i=>({id:i.id,title:i.name,subtitle:`${i.quantity} ${i.unit}`,target:{kind:'item',id:i.id}}));
  } else if(metric==='warehouses') rows=input.warehouses.filter(w=>!scope.warehouseId||w.id===scope.warehouseId).map(w=>({id:w.id,title:w.name,subtitle:'حركة المخزون',target:{kind:'warehouse',id:w.id}}));
  else if(metric==='customers'||metric==='vendors') rows=input.accounts.filter(a=>a.category===(metric==='customers'?'clients':'purchases')&&!a.isCashAccount&&a.currency===scope.currency).map(a=>({id:a.id,title:a.name,subtitle:a.currency,target:{kind:'account',id:a.id}}));
  else rows=input.ledger.filter(e=>entryInHomeScope(e,scope)&&homeEntryAllowed(e,principal.role,byId)&&
      (metric==='invoices'?e.kind==='invoice':metric==='vouchers'?e.kind==='voucher':e.entryDate===snapshot.today&&(metric==='sales'||metric==='purchases'?invoiceValue(e,byId).side===metric:e.kind==='voucher'&&e.payment==='cash'&&e.direction===(metric==='receipts'?'credit':'debit'))))
      .sort((a,b)=>b.entryDate.localeCompare(a.entryDate)||b.createdAtMs-a.createdAtMs).map(e=>({id:e.id,title:`${e.typeLabel} #${e.entryNumber}`,subtitle:`${e.accountName} · ${e.entryDate}`,amount:invoiceValue(e,byId).amount,currency:e.currency,target:homeEntryTarget(e,input)}));
  return {title:kpi.label,total:kpi.value,unit:kpi.unit,rows,scope};
}
