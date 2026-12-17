import { statementTotals, translateJournal } from "./utils/journalConversion.ts";
import { businessToday } from './utils/businessDate.ts';
import {
  affectsAccountBalance,
  computeRoundedAccountSummaryForDerivedReports,
  computeInventorySummary,
  formatAmount,
  inferExpenseCategory,
  isUnknownCurrency,
  normalizeExpenseCategory,
  parseArabicNumber,
  reportExchangeRate,
} from "./accounting.ts";
import {
  EXPENSE_CATEGORIES,
  type AccountRecord,
  type CashboxRecord,
  type CurrencyCode,
  type ExpenseCategory,
  type InventoryItemRecord,
  type LedgerEntryRecord,
} from "./types.ts";
import { addMoney, fromMinorUnits, mulMoney, roundMoney, subMoney } from "./utils/moneyMath.ts";
import { isAllCurrenciesMode, isLocalReconciliationMode, isUnknownCurrencyLabel } from "./utils/currencyReporting.ts";

export type ErpModuleId =
  | "erp-hub"
  | "erp-finance"
  | "erp-hr"
  | "erp-crm"
  | "erp-procurement"
  | "erp-manufacturing";

export type ErpEmployeeProfile = {
  id: string;
  accountId?: string;
  name: string;
  roleTitle: string;
  department: string;
  basicSalary: number;
  allowances: number;
  deductions: number;
  status: "active" | "on-leave" | "inactive";
  hireDate: string;
  leaveBalanceDays: number;
  attendanceToday: "present" | "leave" | "absent";
};

export type ErpLeaveRequest = {
  id: string;
  employeeId: string;
  employeeName: string;
  leaveType: "سنوية" | "مرضية" | "اضطرارية";
  startDate: string;
  days: number;
  status: "pending" | "approved" | "rejected";
  note: string;
};

export type ErpDealStage = "lead" | "proposal" | "negotiation" | "won" | "lost";

export type ErpDealRecord = {
  id: string;
  title: string;
  clientAccountId: string;
  clientName: string;
  value: number;
  currency: CurrencyCode;
  stage: ErpDealStage;
  probability: number;
  expectedCloseDate: string;
  assignedTo: string;
  convertedInvoiceEntryId?: string;
};

export type ErpPurchaseOrderLine = {
  inventoryItemId?: string;
  itemName: string;
  unit: string;
  quantity: number;
  unitCost: number;
};

export type ErpPurchaseOrderStatus = "draft" | "approved" | "received";

export type ErpPurchaseOrder = {
  id: string;
  poNumber: string;
  supplierAccountId: string;
  supplierName: string;
  warehouseId: string;
  warehouseName: string;
  currency: CurrencyCode;
  orderDate: string;
  expectedDate: string;
  status: ErpPurchaseOrderStatus;
  lines: ErpPurchaseOrderLine[];
  notes: string;
  postedLedgerEntryId?: string;
};

export type ErpBomComponent = {
  inventoryItemId: string;
  itemName: string;
  unit: string;
  quantityPerUnit: number;
};

export type ErpBomRecipe = {
  id: string;
  name: string;
  finishedItemId: string;
  finishedItemName: string;
  finishedUnit: string;
  components: ErpBomComponent[];
};

export type ErpProductionOrder = {
  id: string;
  orderNumber: string;
  bomId: string;
  bomName: string;
  finishedItemId: string;
  finishedItemName: string;
  quantityToProduce: number;
  warehouseId: string;
  status: "planned" | "in-progress" | "completed";
  createdDate: string;
  completedDate?: string;
  costCenterId?: string;
};

export type ErpCostCenter = {
  id: string;
  code: string;
  name: string;
  managerName: string;
  budget: number;
  extraPostedSpend: number;
  linkedCategories: ExpenseCategory[];
  status: "active" | "closed";
};

export type ErpVatJurisdiction = "none" | "sa_15" | "ae_5" | "custom";

export type ErpVatConfig = {
  jurisdiction: ErpVatJurisdiction;
  ratePercent: number;
  basis: "recorded_only" | "estimated_gross";
};

export type ErpWorkspaceData = {
  employees: ErpEmployeeProfile[];
  leaveRequests: ErpLeaveRequest[];
  deals: ErpDealRecord[];
  purchaseOrders: ErpPurchaseOrder[];
  boms: ErpBomRecipe[];
  productionOrders: ErpProductionOrder[];
  costCenters: ErpCostCenter[];
  lastPayrollRunMonth?: string;
  vatConfig?: ErpVatConfig;
};

export type FinancialReportScopeOptions = {
  baseCurrency?: string;
  currency?: string;
  fromDate?: string;
  toDate?: string;
};

export type FinancialScopeMetadata = {
  effectiveCurrency: string;
  fromDate: string | null;
  toDate: string | null;
  matchedEntriesCount: number;
  excludedByCurrencyCount: number;
  excludedByDateCount: number;
  earliestEntryDate: string | null;
  latestEntryDate: string | null;
  unresolvedCurrencyCount?: number;
  unresolvedCurrencies?: string[];
};

export type CashboxBreakdownItem = {
  id: number;
  name: string;
  currencyCode: string;
  isActive: boolean;
  totalIn: number;
  totalOut: number;
  netBalance: number;
  entryCount: number;
};

export type CashReconciliationSummary = {
  linkedCashboxes: CashboxBreakdownItem[];
  linkedCashboxesNet: number;
  unassignedCashIn: number;
  unassignedCashOut: number;
  unassignedCashNet: number;
  unassignedCashCount: number;
  totalCashFlowNet: number;
  ledgerCashAccountsNet: number;
  differenceVsLedgerAccounts: number;
  differenceVsCashboxesReport: number;
};

export type InventoryReconciliationSummary = {
  verifiedCount: number;
  verifiedValue: number;
  unverifiedCount: number;
  unverifiedEstimatedValue: number;
  inventoryReportTotalValue: number;
  activeBasis: "verified_only" | "include_unverified_estimated";
  differenceVsInventoryReport: number;
};

export type TrialBalanceRow = {
  accountId: string;
  codeNumber: number;
  accountName: string;
  category: AccountRecord["category"];
  openingNet?: number;
  debitTurnover: number;
  creditTurnover: number;
  closingDebit: number;
  closingCredit: number;
};

export type TrialBalanceReport = {
  rows: TrialBalanceRow[];
  totalDebitTurnover: number;
  totalCreditTurnover: number;
  totalClosingDebit: number;
  totalClosingCredit: number;
  netDifference: number;
  scope?: FinancialScopeMetadata;
};

export type IncomeStatementReport = {
  salesRevenue: number;
  salesReturns: number;
  netSales: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  expensesByCategory: { category: ExpenseCategory; amount: number }[];
  totalOperatingExpenses: number;
  netProfit: number;
  includesOpeningSales?: boolean;
  scope?: FinancialScopeMetadata;
};

export type BalanceSheetReport = {
  cashAndBank: number;
  accountsReceivable: number;
  inventoryValue: number;
  totalAssets: number;
  accountsPayable: number;
  payrollPayable: number;
  totalLiabilities: number;
  ownerEquityBase: number;
  currentPeriodProfit: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  recordedEquityAccounts?: number;
  accountingImbalance?: number;
  isBalancedWithoutPlug?: boolean;
  cashReconciliation?: CashReconciliationSummary;
  inventoryReconciliation?: InventoryReconciliationSummary;
  scope?: FinancialScopeMetadata;
};

export type VatSummaryReport = {
  vatRate: number;
  vatMode?: "recorded_only" | "estimated_gross";
  jurisdictionCode?: ErpVatJurisdiction;
  jurisdictionLabel?: string;
  taxableSales: number;
  outputVat: number;
  taxablePurchases: number;
  inputVat: number;
  netVatPayable: number;
  recordedOutputVat?: number;
  recordedInputVat?: number;
  entriesWithRecordedTaxCount?: number;
  scope?: FinancialScopeMetadata;
};

function round2(n: number): number {
  return roundMoney(n, 2);
}

function entryMatchesCurrency(entry: LedgerEntryRecord, currency?: string): boolean {
  if (isUnknownCurrency(entry.currency)) return false;
  if (!currency || isAllCurrenciesMode(currency) || isLocalReconciliationMode(currency)) return true;
  return entry.currency === currency;
}

function entryAmountInCurrency(entry: LedgerEntryRecord, currency?: string): number {
  if (!currency || isAllCurrenciesMode(currency) || isLocalReconciliationMode(currency)) {
    return mulMoney(entry.amount, reportExchangeRate(entry), 2);
  }
  return roundMoney(entry.amount, 2);
}

function collectEntryScope(
  entries: readonly LedgerEntryRecord[],
  options?: FinancialReportScopeOptions,
): {
  matched: LedgerEntryRecord[];
  scope: FinancialScopeMetadata;
} {
  const effectiveCurrency = options?.currency?.trim() || "الكل";
  const fromDate = options?.fromDate?.trim() || "";
  const toDate = options?.toDate?.trim() || "";

  let excludedByCurrencyCount = 0;
  let excludedByDateCount = 0;
  let unresolvedCurrencyCount = 0;
  const unresolvedSet = new Set<string>();
  let earliestEntryDate: string | null = null;
  let latestEntryDate: string | null = null;
  const matched: LedgerEntryRecord[] = [];

  for (const e of entries) {
    if (!e.deleted && isUnknownCurrencyLabel(e.currency)) {
      unresolvedCurrencyCount += 1;
      unresolvedSet.add(e.currency.trim());
    }
    if (!affectsAccountBalance(e)) continue;
    if (!entryMatchesCurrency(e, effectiveCurrency)) {
      excludedByCurrencyCount += 1;
      continue;
    }
    if ((fromDate && e.entryDate < fromDate) || (toDate && e.entryDate > toDate)) {
      excludedByDateCount += 1;
      continue;
    }
    matched.push(e);
    if (e.entryDate) {
      if (!earliestEntryDate || e.entryDate < earliestEntryDate) earliestEntryDate = e.entryDate;
      if (!latestEntryDate || e.entryDate > latestEntryDate) latestEntryDate = e.entryDate;
    }
  }

  return {
    matched,
    scope: {
      effectiveCurrency,
      fromDate: fromDate || null,
      toDate: toDate || null,
      matchedEntriesCount: matched.length,
      excludedByCurrencyCount,
      excludedByDateCount,
      earliestEntryDate,
      latestEntryDate,
      ...(unresolvedCurrencyCount > 0 ? { unresolvedCurrencyCount, unresolvedCurrencies: [...unresolvedSet] } : {}),
    },
  };
}

function isCashInflowEvent(entry: LedgerEntryRecord): boolean {
  if (entry.kind === "voucher" || entry.kind === "transfer" || entry.kind === "simple-entry") {
    return entry.direction === "credit";
  }
  if (entry.docType === 2 || entry.docType === 7 || entry.docType === 5) return true;
  if (entry.docType === 3 || entry.docType === 9 || entry.docType === 4) return false;
  return entry.direction === "debit";
}

export function computeCashReconciliation(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  cashboxes: readonly CashboxRecord[],
  options?: FinancialReportScopeOptions,
): CashReconciliationSummary {
  const effectiveCurrency = options?.currency?.trim() || "الكل";
  const fromDate = options?.fromDate?.trim() || "";
  const toDate = options?.toDate?.trim() || "";

  const boxBuckets = new Map<number, CashboxBreakdownItem>();
  for (const cb of cashboxes) {
    boxBuckets.set(cb.id, {
      id: cb.id,
      name: cb.name,
      currencyCode: cb.currencyCode,
      isActive: cb.isActive ?? (cb.state ?? 1) === 1,
      totalIn: 0,
      totalOut: 0,
      netBalance: 0,
      entryCount: 0,
    });
  }

  let unassignedCashIn = 0;
  let unassignedCashOut = 0;
  let unassignedCashCount = 0;

  for (const e of entries) {
    if (e.deleted || !affectsAccountBalance(e)) continue;
    if (!entryMatchesCurrency(e, effectiveCurrency)) continue;
    if (fromDate && e.entryDate < fromDate) continue;
    if (toDate && e.entryDate > toDate) continue;

    const isCashSettlement = Boolean(e.settledOnReceipt || e.payment === "cash");
    if (!isCashSettlement) continue;

    const amt = entryAmountInCurrency(e, effectiveCurrency);
    const inflow = isCashInflowEvent(e);

    if (typeof e.cashboxId === "number") {
      const bucket = boxBuckets.get(e.cashboxId) ?? {
        id: e.cashboxId,
        name: `صندوق #${e.cashboxId}`,
        currencyCode: e.currency,
        isActive: false,
        totalIn: 0,
        totalOut: 0,
        netBalance: 0,
        entryCount: 0,
      };
      if (inflow) bucket.totalIn = addMoney(bucket.totalIn, amt);
      else bucket.totalOut = addMoney(bucket.totalOut, amt);
      bucket.entryCount += 1;
      bucket.netBalance = subMoney(bucket.totalIn, bucket.totalOut);
      boxBuckets.set(e.cashboxId, bucket);
    } else {
      if (inflow) unassignedCashIn = addMoney(unassignedCashIn, amt);
      else unassignedCashOut = addMoney(unassignedCashOut, amt);
      unassignedCashCount += 1;
    }
  }

  const linkedCashboxes = [...boxBuckets.values()].map((b) => ({
    ...b,
    totalIn: round2(b.totalIn),
    totalOut: round2(b.totalOut),
    netBalance: subMoney(b.totalIn, b.totalOut),
  }));
  const linkedCashboxesNet = linkedCashboxes.reduce((sum, b) => addMoney(sum, b.netBalance), 0);
  const unassignedCashNet = subMoney(unassignedCashIn, unassignedCashOut);
  const totalCashFlowNet = addMoney(linkedCashboxesNet, unassignedCashNet);

  // Legacy cash balance derived purely from chart-of-accounts flags (`isCashAccount` / `transfers`)
  const pointEntries = entries.filter((e) => {
    if (e.deleted) return false;
    if (!entryMatchesCurrency(e, effectiveCurrency)) return false;
    if (toDate && e.entryDate > toDate) return false;
    return true;
  });
  const summaryCurrency = effectiveCurrency === "الكل" ? undefined : effectiveCurrency;
  let ledgerCashAccountsNet = 0;
  for (const acc of accounts) {
    if (!acc.isCashAccount && acc.category !== "transfers") continue;
    const summary = computeRoundedAccountSummaryForDerivedReports(acc, pointEntries, summaryCurrency);
    const netSigned = subMoney(summary.creditTotal, summary.debitTotal);
    ledgerCashAccountsNet = addMoney(ledgerCashAccountsNet, Math.abs(netSigned) > 0 ? Math.abs(netSigned) : summary.creditTotal);
  }
  ledgerCashAccountsNet = round2(ledgerCashAccountsNet);

  return {
    linkedCashboxes,
    linkedCashboxesNet,
    unassignedCashIn: round2(unassignedCashIn),
    unassignedCashOut: round2(unassignedCashOut),
    unassignedCashNet,
    unassignedCashCount,
    totalCashFlowNet,
    ledgerCashAccountsNet,
    differenceVsLedgerAccounts: subMoney(totalCashFlowNet, ledgerCashAccountsNet),
    differenceVsCashboxesReport: unassignedCashNet,
  };
}

function consolidatedTrialEntries(
  entries: readonly LedgerEntryRecord[], accounts: readonly AccountRecord[], baseCurrency: string, through: string,
) {
  if (accounts.some(account => !isUnknownCurrency(account.currency) && account.currency !== baseCurrency && account.openingBalance > 0)) {
    // Account openings have no document rate. Never use today's master rate.
    throw new RangeError("لا يتوفر سعر صرف تاريخي لرصيد افتتاحي أجنبي. اختر عملة واحدة لعرض ميزان المراجعة.");
  }
  return entries.map(entry => {
    if (!affectsAccountBalance(entry) || (through && entry.entryDate > through) || entry.currency === baseCurrency) return entry;
    if (entry.exchangeRate == null || entry.exchangeRate <= 0) {
      throw new RangeError("لا يتوفر سعر صرف محفوظ لهذه الحركة. اختر عملة واحدة لعرض ميزان المراجعة.");
    }
    const rate = reportExchangeRate(entry);
    if (rate === 1) return entry;
    if (entry.journalLines?.length) {
      return {...entry, journalLines: translateJournal(entry.journalLines, rate)};
    }
    return {
      ...entry, amount: mulMoney(entry.amount, rate),
      ...(entry.rawDain != null ? {rawDain: mulMoney(entry.rawDain, rate)} : {}),
      ...(entry.rawMadin != null ? {rawMadin: mulMoney(entry.rawMadin, rate)} : {}),
    };
  });
}

export function computeTrialBalance(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  options?: FinancialReportScopeOptions,
): TrialBalanceReport {
  const effectiveCurrency = options?.currency?.trim() || "الكل";
  const fromDate = options?.fromDate?.trim() || "";
  const toDate = options?.toDate?.trim() || "";
  const summaryCurrency = effectiveCurrency === "الكل" ? undefined : effectiveCurrency;
  if (!summaryCurrency) {
    entries = consolidatedTrialEntries(entries, accounts, options?.baseCurrency || "ريال", toDate);
  }
  const hasScope = Boolean(options && (options.currency || options.fromDate || options.toDate));

  const { matched: rangeEntries, scope } = collectEntryScope(entries, options);
  const priorEntries = fromDate
    ? entries.filter(
        (e) =>
          affectsAccountBalance(e) &&
          entryMatchesCurrency(e, effectiveCurrency) &&
          e.entryDate < fromDate,
      )
    : [];
  const upToEntries = toDate
    ? entries.filter(
        (e) =>
          affectsAccountBalance(e) &&
          entryMatchesCurrency(e, effectiveCurrency) &&
          e.entryDate <= toDate,
      )
    : entries.filter((e) => affectsAccountBalance(e) && entryMatchesCurrency(e, effectiveCurrency));

  const rows: TrialBalanceRow[] = [];
  let totalDebitTurnover = 0;
  let totalCreditTurnover = 0;
  let totalClosingDebit = 0;
  let totalClosingCredit = 0;

  for (const account of accounts) {
    if (isUnknownCurrency(account.currency)) continue;
    const closingSummary = hasScope
      ? computeRoundedAccountSummaryForDerivedReports(account, upToEntries, summaryCurrency)
      : computeRoundedAccountSummaryForDerivedReports(account, entries);
    // A foreign-denominated account belongs here only if its books contain
    // actual debits or credits in the selected report currency.
    if (summaryCurrency && account.currency !== summaryCurrency &&
        closingSummary.debitTotal === 0 && closingSummary.creditTotal === 0) continue;
    const turnoverSummary = hasScope && fromDate
      ? computeRoundedAccountSummaryForDerivedReports({ ...account, openingBalance: 0 }, rangeEntries, summaryCurrency)
      : closingSummary;
    const priorSummary = fromDate
      ? computeRoundedAccountSummaryForDerivedReports(account, priorEntries, summaryCurrency)
      : null;

    const netSigned = subMoney(closingSummary.creditTotal, closingSummary.debitTotal);
    const closingDebit = netSigned < 0 ? Math.abs(netSigned) : 0;
    const closingCredit = netSigned > 0 ? netSigned : 0;

    rows.push({
      accountId: account.id,
      codeNumber: account.codeNumber,
      accountName: account.name,
      category: account.category,
      ...(priorSummary ? { openingNet: subMoney(priorSummary.creditTotal, priorSummary.debitTotal) } : {}),
      debitTurnover: turnoverSummary.debitTotal,
      creditTurnover: turnoverSummary.creditTotal,
      closingDebit,
      closingCredit,
    });

    totalDebitTurnover = addMoney(totalDebitTurnover, turnoverSummary.debitTotal);
    totalCreditTurnover = addMoney(totalCreditTurnover, turnoverSummary.creditTotal);
    totalClosingDebit = addMoney(totalClosingDebit, closingDebit);
    totalClosingCredit = addMoney(totalClosingCredit, closingCredit);
  }

  return {
    rows,
    totalDebitTurnover,
    totalCreditTurnover,
    totalClosingDebit,
    totalClosingCredit,
    netDifference: Math.abs(subMoney(totalClosingDebit, totalClosingCredit)),
    scope,
  };
}

function statementBasis(entry: LedgerEntryRecord, currency: string, baseCurrency = "ريال") {
  const convert = currency === "الكل" && entry.currency !== baseCurrency;
  if (convert && (entry.exchangeRate == null || entry.exchangeRate <= 0)) {
    throw new RangeError("لا يتوفر سعر صرف محفوظ لهذه الحركة. اختر عملة واحدة لعرض التقرير.");
  }
  const rate = convert ? reportExchangeRate(entry) : 1;
  const posting = entry.statementPosting!;
  const translated = rate !== 1 && posting.foreignLegs
    ? statementTotals(translateJournal(posting.foreignLegs, rate)) : posting;
  return {posting: translated, rate, amountRate: translated === posting ? rate : 1};
}

function statementAmount(minor: number, rate: number): number {
  return mulMoney(fromMinorUnits(minor), rate, 2);
}

export function computeIncomeStatement(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  options?: FinancialReportScopeOptions,
): IncomeStatementReport {
  const effectiveCurrency = options?.currency?.trim() || "الكل";
  const fromDate = options?.fromDate?.trim() || "";
  const { matched: scopedEntries, scope } = collectEntryScope(entries, options);
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const salesIds = new Set(accounts.filter((a) => a.category === "sales").map((a) => a.id));

  let salesRevenue = 0;
  let salesReturns = 0;
  const settlementIds = new Set(entries.filter(e => e.kind === "voucher" && e.originalInvoiceId).map(e => e.id));
  let postedCost = 0;
  let legacyCost = 0;
  const expenseBuckets = new Map<ExpenseCategory, number>();
  for (const cat of EXPENSE_CATEGORIES) {
    expenseBuckets.set(cat, 0);
  }

  function expense(category: ExpenseCategory, amount: number) {
    expenseBuckets.set(category, addMoney(expenseBuckets.get(category) ?? 0, amount));
  }

  // A physical count has a journal, but no invoice. Include its signed gain
  // or loss once, on the count date, without fabricating a ledger document.
  for (const account of accounts) {
    for (const count of account.stockCountVariances ?? []) {
      if (effectiveCurrency !== "الكل" && account.currency !== effectiveCurrency) {
        scope.excludedByCurrencyCount++;
        continue;
      }
      const date = count.entryDate;
      if ((fromDate && date < fromDate) || (scope.toDate && date > scope.toDate)) {
        scope.excludedByDateCount++;
        continue;
      }
      scope.matchedEntriesCount++;
      if (!scope.earliestEntryDate || date < scope.earliestEntryDate) scope.earliestEntryDate = date;
      if (!scope.latestEntryDate || date > scope.latestEntryDate) scope.latestEntryDate = date;
      const convert = effectiveCurrency === "الكل" && account.currency !== (options?.baseCurrency || "ريال");
      const minor = convert ? count.convertedVarianceMinor : count.varianceMinor;
      if (minor === undefined || !Number.isSafeInteger(minor)) {
        throw new RangeError("لم يُوثّق سعر صرف فرق الجرد. اختر عملة المخزون لعرض قائمة الدخل.");
      }
      expense("أخرى", fromMinorUnits(minor));
    }
  }

  let includesOpeningSales = false;
  if (!fromDate) {
    for (const acc of accounts) {
      if (
        acc.category === "sales" &&
        acc.openingBalance > 0 &&
        !isUnknownCurrency(acc.currency) &&
        (effectiveCurrency === "الكل" || acc.currency === effectiveCurrency)
      ) {
        if (effectiveCurrency === "الكل" && acc.currency !== (options?.baseCurrency || "ريال")) {
          throw new RangeError("لا يتوفر سعر صرف تاريخي لرصيد افتتاحي أجنبي. اختر عملة واحدة لعرض قائمة الدخل.");
        }
        salesRevenue = addMoney(salesRevenue, acc.openingBalance);
        includesOpeningSales = true;
      }
    }
  }

  for (const entry of scopedEntries) {
    const acc = accountMap.get(entry.accountId);
    if (entry.statementPosting) {
      // Inventory receipts capitalize stock. Only the actual COGS journal
      // participates in gross profit, even for a partial return or reversal.
      const {posting, amountRate: rate} = statementBasis(entry, effectiveCurrency, options?.baseCurrency);
      const revenue = statementAmount(posting.revenueMinor, rate);
      if (entry.kind === "return") salesReturns = subMoney(salesReturns, revenue);
      else salesRevenue = addMoney(salesRevenue, revenue);
      postedCost = addMoney(postedCost, statementAmount(posting.costMinor, rate));
      if (posting.varianceMinor) expense("أخرى", statementAmount(posting.varianceMinor, rate));

      // A cash settlement against a supplier or customer does not buy or
      // sell goods a second time. Retain explicitly categorized expenses.
      const category = normalizeExpenseCategory(entry.expenseCategory);
      if (posting.purchaseExpenseMinor) {
        expense(category ?? "مصروفات تشغيلية", statementAmount(posting.purchaseExpenseMinor, rate));
      } else if (entry.kind === "voucher" && !settlementIds.has(entry.reversedEntryId ?? entry.id)
          && (category || acc?.category === "employees" || acc?.category === "shop")) {
        const amount = entryAmountInCurrency(entry, effectiveCurrency);
        expense(category ?? inferExpenseCategory(entry.details, entry.accountName, acc?.category),
          entry.direction === "debit" ? amount : -amount);
      }
      continue;
    }

    // Older imports without a source-linked journal retain their classification.
    const amount = entryAmountInCurrency(entry, effectiveCurrency);
    if (amount <= 0) continue;

    const dt = entry.docType !== undefined && entry.docType !== null ? Number(entry.docType) : null;
    const lbl = entry.typeLabel || "";
    const isSale =
      entry.kind === "return"
        ? dt !== null
          ? dt === 4
          : salesIds.has(entry.accountId) ||
            acc?.category === "clients" ||
            lbl.includes("مبيعات") ||
            lbl.includes("بيع")
        : dt !== null
          ? dt === 2 || dt === 7
          : salesIds.has(entry.accountId) ||
            (entry.kind === "invoice" && entry.direction === "debit");

    if (isSale) {
      if (entry.kind === "return") {
        salesReturns = addMoney(salesReturns, amount);
      } else {
        salesRevenue = addMoney(salesRevenue, amount);
      }
      continue;
    }

    const explicitCategory = normalizeExpenseCategory(entry.expenseCategory);
    const inferred =
      explicitCategory ?? inferExpenseCategory(entry.details, entry.accountName, acc?.category);

    const isPurchaseCogs =
      (entry.kind === "return" && (dt === 5 || acc?.category === "purchases" || lbl.includes("مشتريات") || lbl.includes("شراء"))) ||
      (inferred === "مشتريات بضائع" &&
        (acc?.category === "purchases" || (entry.kind === "invoice" && entry.direction === "credit")));

    if (isPurchaseCogs) {
      if (entry.kind === "return") {
        legacyCost = Math.max(0, subMoney(legacyCost, amount));
      } else {
        legacyCost = addMoney(legacyCost, amount);
      }
      continue;
    }

    const isOperatingExpense =
      acc?.category === "shop" ||
      acc?.category === "employees" ||
      Boolean(explicitCategory) ||
      (entry.kind === "voucher" && entry.direction === "debit");

    if (isOperatingExpense && inferred !== "مشتريات بضائع") {
      expense(inferred, amount);
    }
  }

  const cogs = addMoney(legacyCost, postedCost);
  const net = subMoney(salesRevenue, salesReturns);
  const netSales = scopedEntries.some(e => e.statementPosting) ? net : Math.max(0, net);
  const grossProfit = subMoney(netSales, cogs);
  const grossMarginPct = netSales > 0 ? Math.round((grossProfit / netSales) * 1000) / 10 : 0;

  const expensesByCategory = Array.from(expenseBuckets.entries())
    .filter(([, amount]) => amount !== 0)
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  const totalOperatingExpenses = expensesByCategory.reduce((sum, item) => addMoney(sum, item.amount), 0);
  const netProfit = subMoney(grossProfit, totalOperatingExpenses);

  return {
    salesRevenue,
    salesReturns,
    netSales,
    cogs,
    grossProfit,
    grossMarginPct,
    expensesByCategory,
    totalOperatingExpenses,
    netProfit,
    includesOpeningSales,
    scope,
  };
}

export function computeBalanceSheet(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  inventory: readonly InventoryItemRecord[],
  options?: FinancialReportScopeOptions & {
    cashboxes?: readonly CashboxRecord[];
    useUnifiedCash?: boolean;
    includeUnverifiedInventory?: boolean;
    estimatedInventoryReportValue?: number;
  },
): BalanceSheetReport {
  const effectiveCurrency = options?.currency?.trim() || "الكل";
  const toDate = options?.toDate?.trim() || "";
  const summaryCurrency = effectiveCurrency === "الكل" ? undefined : effectiveCurrency;
  const hasExplicitScope = Boolean(
    options && (options.currency || options.fromDate || options.toDate || options.cashboxes || options.useUnifiedCash),
  );

  // Balance sheet balances are always point-in-time up to `toDate`
  const pointEntries = hasExplicitScope
    ? entries.filter(
        (e) =>
          affectsAccountBalance(e) &&
          entryMatchesCurrency(e, effectiveCurrency) &&
          (!toDate || e.entryDate <= toDate),
      )
    : entries.filter(affectsAccountBalance);

  // Nominal carrying values are comparable only within their own currency.
  // Legacy items without a currency follow the workspace base, as in Home.
  const baseCurrency = options?.baseCurrency || "ريال";
  const scopedInventory = summaryCurrency === undefined
    ? inventory
    : inventory.filter(item => (item.currencyCode ?? baseCurrency) === summaryCurrency);
  const invSummary = computeInventorySummary(scopedInventory);
  let fallbackUnverifiedEstimated = 0;
  for (const item of scopedInventory) {
    if (!item.quantityUnverified) continue;
    const qty = item.computedQuantity ?? 0;
    if (qty > 0 && item.avgCost > 0) {
      fallbackUnverifiedEstimated = addMoney(fallbackUnverifiedEstimated, mulMoney(qty, item.avgCost, 2));
    }
  }
  const unverifiedEstimatedValue =
    typeof options?.estimatedInventoryReportValue === "number" && Number.isFinite(options.estimatedInventoryReportValue)
      ? round2(options.estimatedInventoryReportValue)
      : round2(fallbackUnverifiedEstimated);

  const income = computeIncomeStatement(accounts, entries, options);
  const cashReconciliation = computeCashReconciliation(accounts, entries, options?.cashboxes ?? [], {
    currency: options?.currency,
    toDate: options?.toDate,
  });

  let cashAndBank = 0;
  let accountsReceivable = 0;
  let accountsPayable = 0;
  let payrollPayable = 0;
  let recordedEquityAccounts = 0;

  for (const acc of accounts) {
    if (isUnknownCurrency(acc.currency)) continue;
    const summary = hasExplicitScope
      ? computeRoundedAccountSummaryForDerivedReports(acc, pointEntries, summaryCurrency)
      : computeRoundedAccountSummaryForDerivedReports(acc, entries);
    const netSigned = subMoney(summary.creditTotal, summary.debitTotal);

    if (acc.isCashAccount || acc.category === "transfers") {
      cashAndBank = addMoney(cashAndBank, Math.abs(netSigned) > 0 ? Math.abs(netSigned) : summary.creditTotal);
    } else if (acc.category === "clients") {
      if (netSigned < 0) {
        accountsReceivable = addMoney(accountsReceivable, Math.abs(netSigned));
      } else if (netSigned > 0) {
        accountsPayable = addMoney(accountsPayable, netSigned);
      }
    } else if (acc.category === "purchases") {
      if (netSigned > 0) {
        accountsPayable = addMoney(accountsPayable, netSigned);
      } else if (netSigned < 0) {
        accountsReceivable = addMoney(accountsReceivable, Math.abs(netSigned));
      }
    } else if (acc.category === "employees") {
      if (netSigned > 0) {
        payrollPayable = addMoney(payrollPayable, netSigned);
      }
    } else if (acc.category === "shop") {
      recordedEquityAccounts = addMoney(recordedEquityAccounts, netSigned);
    }
  }

  if (options?.useUnifiedCash) {
    cashAndBank = cashReconciliation.totalCashFlowNet;
  }

  const activeInventoryBasis = options?.includeUnverifiedInventory
    ? "include_unverified_estimated"
    : "verified_only";
  const inventoryValue =
    activeInventoryBasis === "include_unverified_estimated"
      ? addMoney(invSummary.totalValue, unverifiedEstimatedValue)
      : round2(invSummary.totalValue);

  const inventoryReportTotalValue = addMoney(invSummary.totalValue, unverifiedEstimatedValue);
  const inventoryReconciliation: InventoryReconciliationSummary = {
    verifiedCount: invSummary.verifiedCount,
    verifiedValue: round2(invSummary.totalValue),
    unverifiedCount: invSummary.unverifiedCount,
    unverifiedEstimatedValue,
    inventoryReportTotalValue,
    activeBasis: activeInventoryBasis,
    differenceVsInventoryReport: subMoney(inventoryReportTotalValue, inventoryValue),
  };

  const totalAssets = addMoney(addMoney(cashAndBank, accountsReceivable), inventoryValue);
  const totalLiabilities = addMoney(accountsPayable, payrollPayable);
  const currentPeriodProfit = income.netProfit;
  const ownerEquityBase = subMoney(subMoney(totalAssets, totalLiabilities), currentPeriodProfit);
  const totalEquity = addMoney(ownerEquityBase, currentPeriodProfit);
  const accountingImbalance = subMoney(
    totalAssets,
    addMoney(totalLiabilities, addMoney(recordedEquityAccounts, currentPeriodProfit)),
  );

  const { scope } = collectEntryScope(entries, {
    currency: options?.currency,
    toDate: options?.toDate,
  });

  return {
    cashAndBank: round2(cashAndBank),
    accountsReceivable: round2(accountsReceivable),
    inventoryValue,
    totalAssets,
    accountsPayable: round2(accountsPayable),
    payrollPayable: round2(payrollPayable),
    totalLiabilities,
    ownerEquityBase,
    currentPeriodProfit,
    totalEquity,
    totalLiabilitiesAndEquity: addMoney(totalLiabilities, totalEquity),
    recordedEquityAccounts: round2(recordedEquityAccounts),
    accountingImbalance,
    isBalancedWithoutPlug: Math.abs(accountingImbalance) < 0.01,
    cashReconciliation,
    inventoryReconciliation,
    scope,
  };
}

export function computeVatSummary(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  vatRate: number = 0.15,
  options?: FinancialReportScopeOptions & {
    vatMode?: "recorded_only" | "estimated_gross";
    jurisdictionCode?: ErpVatJurisdiction;
    jurisdictionLabel?: string;
  },
): VatSummaryReport {
  const effectiveCurrency = options?.currency?.trim() || "الكل";
  const { matched: scopedEntries, scope } = collectEntryScope(entries, options);
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  let taxableSales = 0;
  let taxablePurchases = 0;
  let recordedOutputVat = 0;
  let recordedInputVat = 0;
  let entriesWithRecordedTaxCount = 0;
  let hasPostedTaxBasis = false;

  for (const entry of scopedEntries) {
    if (entry.kind !== "invoice" && entry.kind !== "return") continue;
    if (entry.statementPosting) {
      hasPostedTaxBasis = true;
      // A reversal flips direction but keeps the source document kind. The
      // signed tax leg must stay on the original input/output side, even when
      // the original document is outside this reporting period.
      const reducing = (entry.kind === "return") !== Boolean(entry.reversedEntryId);
      const sale = (entry.direction === "debit") !== reducing;
      const {posting, rate, amountRate} = statementBasis(entry, effectiveCurrency, options?.baseCurrency);
      const tax = statementAmount(posting.taxCreditMinor, amountRate);
      const base = subMoney(mulMoney(entry.amount, rate), Math.abs(tax));
      if (entry.statementPosting.taxCreditMinor !== 0) entriesWithRecordedTaxCount++;
      if (sale) {
        taxableSales = addMoney(taxableSales, reducing ? -base : base);
        recordedOutputVat = addMoney(recordedOutputVat, tax);
      } else {
        taxablePurchases = addMoney(taxablePurchases, reducing ? -base : base);
        recordedInputVat = subMoney(recordedInputVat, tax);
      }
      continue;
    }
    const amount = entryAmountInCurrency(entry, effectiveCurrency);
    const acc = accountMap.get(entry.accountId);
    const dt = entry.docType !== undefined && entry.docType !== null ? Number(entry.docType) : null;
    const lbl = entry.typeLabel || "";
    const isSale =
      entry.kind === "return"
        ? dt !== null
          ? dt === 4
          : acc?.category === "sales" ||
            acc?.category === "clients" ||
            lbl.includes("مبيعات") ||
            lbl.includes("بيع") ||
            (!lbl.includes("مشتريات") && !lbl.includes("شراء") && acc?.category !== "purchases" && entry.direction === "credit")
        : dt !== null
          ? dt === 2 || dt === 7
          : acc?.category === "sales" ||
            lbl.includes("مبيعات") ||
            lbl.includes("بيع") ||
            (!lbl.includes("مشتريات") && !lbl.includes("شراء") && acc?.category !== "purchases" && entry.direction === "debit");

    const recordedTax =
      !options?.currency || options.currency === "الكل"
        ? mulMoney(Number(entry.taxAmount ?? 0), reportExchangeRate(entry), 2)
        : round2(Number(entry.taxAmount ?? 0));
    if (recordedTax > 0) entriesWithRecordedTaxCount += 1;

    if (isSale) {
      taxableSales = entry.kind === "return" ? subMoney(taxableSales, amount) : addMoney(taxableSales, amount);
      recordedOutputVat =
        entry.kind === "return" ? subMoney(recordedOutputVat, recordedTax) : addMoney(recordedOutputVat, recordedTax);
    } else {
      taxablePurchases =
        entry.kind === "return" ? subMoney(taxablePurchases, amount) : addMoney(taxablePurchases, amount);
      recordedInputVat =
        entry.kind === "return" ? subMoney(recordedInputVat, recordedTax) : addMoney(recordedInputVat, recordedTax);
    }
  }

  // Preserve the historical estimate policy for archives without Web journals.
  // A journal-backed period can legitimately consist solely of credit notes.
  if (!hasPostedTaxBasis) {
    taxableSales = Math.max(0, round2(taxableSales));
    taxablePurchases = Math.max(0, round2(taxablePurchases));
    recordedOutputVat = Math.max(0, round2(recordedOutputVat));
    recordedInputVat = Math.max(0, round2(recordedInputVat));
  }

  const vatMode = options?.vatMode ?? "estimated_gross";
  const outputVat = vatMode === "recorded_only" ? recordedOutputVat : mulMoney(taxableSales, vatRate, 2);
  const inputVat = vatMode === "recorded_only" ? recordedInputVat : mulMoney(taxablePurchases, vatRate, 2);

  return {
    vatRate,
    vatMode,
    jurisdictionCode: options?.jurisdictionCode ?? (vatRate === 0 ? "none" : "custom"),
    jurisdictionLabel: options?.jurisdictionLabel,
    taxableSales,
    outputVat,
    taxablePurchases,
    inputVat,
    netVatPayable: subMoney(outputVat, inputVat),
    recordedOutputVat,
    recordedInputVat,
    entriesWithRecordedTaxCount,
    scope,
  };
}

export function computeEmployeeNetSalary(emp: Pick<ErpEmployeeProfile, "basicSalary" | "allowances" | "deductions">): number {
  return Math.max(0, (emp.basicSalary || 0) + (emp.allowances || 0) - (emp.deductions || 0));
}

export function computePayrollTotals(employees: readonly ErpEmployeeProfile[]): {
  activeCount: number;
  totalBasic: number;
  totalAllowances: number;
  totalDeductions: number;
  totalNetPayroll: number;
} {
  let activeCount = 0;
  let totalBasic = 0;
  let totalAllowances = 0;
  let totalDeductions = 0;
  let totalNetPayroll = 0;

  for (const emp of employees) {
    if (emp.status === "inactive") continue;
    activeCount += 1;
    totalBasic += Math.max(0, emp.basicSalary);
    totalAllowances += Math.max(0, emp.allowances);
    totalDeductions += Math.max(0, emp.deductions);
    totalNetPayroll += computeEmployeeNetSalary(emp);
  }

  return {
    activeCount,
    totalBasic,
    totalAllowances,
    totalDeductions,
    totalNetPayroll,
  };
}

export function computePurchaseOrderTotal(po: Pick<ErpPurchaseOrder, "lines">): number {
  return po.lines.reduce(
    (sum, line) => sum + Math.max(0, line.quantity) * Math.max(0, line.unitCost),
    0,
  );
}

export function computeWeightedAvgCost(
  currentQty: number,
  currentAvgCost: number,
  receivedQty: number,
  unitCost: number,
): { newQty: number; newAvgCost: number } {
  const safeCurQty = Math.max(0, currentQty);
  const safeRecQty = Math.max(0, receivedQty);
  const newQty = safeCurQty + safeRecQty;
  if (newQty <= 0) {
    return { newQty: 0, newAvgCost: Math.max(0, unitCost || currentAvgCost) };
  }
  const totalCost = safeCurQty * Math.max(0, currentAvgCost) + safeRecQty * Math.max(0, unitCost);
  return {
    newQty,
    newAvgCost: Math.round((totalCost / newQty) * 100) / 100,
  };
}

export function computeBomAvailability(
  bom: ErpBomRecipe,
  quantityToProduce: number,
  inventory: readonly InventoryItemRecord[],
): {
  canProduce: boolean;
  estimatedUnitCost: number;
  totalEstimatedCost: number;
  shortages: { itemName: string; required: number; available: number; unit: string }[];
} {
  const invMap = new Map(inventory.map((i) => [i.id, i]));
  const qty = Math.max(1, quantityToProduce);
  const shortages: { itemName: string; required: number; available: number; unit: string }[] = [];
  let estimatedUnitCost = 0;

  for (const comp of bom.components) {
    const item = invMap.get(comp.inventoryItemId);
    const available = item?.quantity ?? 0;
    const required = comp.quantityPerUnit * qty;
    estimatedUnitCost += comp.quantityPerUnit * (item?.avgCost ?? 0);
    if (available < required) {
      shortages.push({
        itemName: comp.itemName,
        required,
        available,
        unit: comp.unit,
      });
    }
  }

  return {
    canProduce: shortages.length === 0,
    estimatedUnitCost: Math.round(estimatedUnitCost * 100) / 100,
    totalEstimatedCost: Math.round(estimatedUnitCost * qty * 100) / 100,
    shortages,
  };
}

export function computeCostCenterMetrics(
  costCenters: readonly ErpCostCenter[],
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
): (ErpCostCenter & { actualSpend: number; remaining: number; utilizationPct: number })[] {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const categorySpend = new Map<ExpenseCategory, number>();
  for (const entry of entries) {
    if (entry.deleted || entry.kind === "quote" || entry.kind === "order" || entry.kind === "return") continue;
    const acc = accountMap.get(entry.accountId);
    const cat =
      normalizeExpenseCategory(entry.expenseCategory) ??
      inferExpenseCategory(entry.details, entry.accountName, acc?.category);
    categorySpend.set(cat, addMoney(categorySpend.get(cat) ?? 0, mulMoney(entry.amount, reportExchangeRate(entry), 2)));
  }

  return costCenters.map((cc) => {
    const ledgerSpend = cc.linkedCategories.reduce((s, c) => addMoney(s, categorySpend.get(c) ?? 0), 0);
    const actualSpend = addMoney(ledgerSpend, Math.max(0, cc.extraPostedSpend ?? 0));
    const remaining = subMoney(cc.budget, actualSpend);
    const utilizationPct = cc.budget > 0 ? Math.min(200, Math.round((actualSpend / cc.budget) * 100)) : 0;
    return {
      ...cc,
      actualSpend,
      remaining,
      utilizationPct,
    };
  });
}

export function createDefaultErpData(todayIso: string = businessToday()): ErpWorkspaceData {
  return {
    employees: [
      {
        id: "emp_1",
        accountId: "acc_emp_1",
        name: "أحمد السالم",
        roleTitle: "مدير مبيعات وفروع",
        department: "المبيعات",
        basicSalary: 6500,
        allowances: 1200,
        deductions: 0,
        status: "active",
        hireDate: "2024-03-01",
        leaveBalanceDays: 18,
        attendanceToday: "present",
      },
      {
        id: "emp_2",
        name: "سارة القحطاني",
        roleTitle: "محاسبة مالية رئيسية",
        department: "المالية",
        basicSalary: 5800,
        allowances: 900,
        deductions: 200,
        status: "active",
        hireDate: "2024-07-15",
        leaveBalanceDays: 21,
        attendanceToday: "present",
      },
      {
        id: "emp_3",
        name: "خالد الحربي",
        roleTitle: "أمين مستودع ومشتريات",
        department: "المخازن وسلسلة التوريد",
        basicSalary: 4500,
        allowances: 750,
        deductions: 0,
        status: "active",
        hireDate: "2025-01-10",
        leaveBalanceDays: 14,
        attendanceToday: "present",
      },
    ],
    leaveRequests: [
      {
        id: "lv_1",
        employeeId: "emp_3",
        employeeName: "خالد الحربي",
        leaveType: "سنوية",
        startDate: todayIso,
        days: 3,
        status: "pending",
        note: "إجازة عائلية قصيرة",
      },
    ],
    deals: [
      {
        id: "deal_1",
        title: "توريد تجهيزات إنارة ذكية — معرض الشمال",
        clientAccountId: "acc_sales_1",
        clientName: "المبيعات العامة",
        value: 42000,
        currency: "ريال",
        stage: "negotiation",
        probability: 75,
        expectedCloseDate: todayIso,
        assignedTo: "أحمد السالم",
      },
      {
        id: "deal_2",
        title: "عقد صيانة وتوريد مستلزمات مكتبية سنوي",
        clientAccountId: "acc_sales_1",
        clientName: "المبيعات العامة",
        value: 28500,
        currency: "ريال",
        stage: "proposal",
        probability: 50,
        expectedCloseDate: todayIso,
        assignedTo: "أحمد السالم",
      },
    ],
    purchaseOrders: [
      {
        id: "po_101",
        poNumber: "PO-2026-101",
        supplierAccountId: "acc_barari",
        supplierName: "البراري للتوريد",
        warehouseId: "wh_1",
        warehouseName: "المخزن الرئيسي",
        currency: "ريال",
        orderDate: todayIso,
        expectedDate: todayIso,
        status: "approved",
        lines: [
          {
            inventoryItemId: "inv_2",
            itemName: "توصيلة تايب سي 2 متر",
            unit: "حبة",
            quantity: 20,
            unitCost: 1450,
          },
          {
            inventoryItemId: "inv_3",
            itemName: "بطارية جهاز كشف الذهب",
            unit: "حبة",
            quantity: 10,
            unitCost: 1500,
          },
        ],
        notes: "توريد لتعويض المخزون المنخفض",
      },
    ],
    boms: [
      {
        id: "bom_1",
        name: "طقم تجهيز إضاءة وطاقة محمول",
        finishedItemId: "inv_1",
        finishedItemName: "ابجورة شكل قمر",
        finishedUnit: "حبة",
        components: [
          {
            inventoryItemId: "inv_2",
            itemName: "توصيلة تايب سي 2 متر",
            unit: "حبة",
            quantityPerUnit: 1,
          },
          {
            inventoryItemId: "inv_3",
            itemName: "بطارية جهاز كشف الذهب",
            unit: "حبة",
            quantityPerUnit: 1,
          },
        ],
      },
    ],
    productionOrders: [
      {
        id: "mfg_1",
        orderNumber: "MFG-01",
        bomId: "bom_1",
        bomName: "طقم تجهيز إضاءة وطاقة محمول",
        finishedItemId: "inv_1",
        finishedItemName: "ابجورة شكل قمر",
        quantityToProduce: 5,
        warehouseId: "wh_1",
        status: "planned",
        createdDate: todayIso,
        costCenterId: "cc_ops",
      },
    ],
    costCenters: [
      {
        id: "cc_ops",
        code: "CC-100",
        name: "مركز تشغيل الفروع والمخازن",
        managerName: "خالد الحربي",
        budget: 95000,
        extraPostedSpend: 0,
        linkedCategories: ["مصروفات تشغيلية", "صيانة ومرافق", "شحن ونقل"],
        status: "active",
      },
      {
        id: "cc_hr",
        code: "CC-200",
        name: "مركز الرواتب والموارد البشرية",
        managerName: "سارة القحطاني",
        budget: 60000,
        extraPostedSpend: 0,
        linkedCategories: ["رواتب وأجور"],
        status: "active",
      },
      {
        id: "cc_sales",
        code: "CC-300",
        name: "مركز المبيعات والتسويق",
        managerName: "أحمد السالم",
        budget: 45000,
        extraPostedSpend: 0,
        linkedCategories: ["تسويق ومبيعات"],
        status: "active",
      },
    ],
  };
}

export function createEmptyErpData(): ErpWorkspaceData {
  return {
    employees: [],
    leaveRequests: [],
    deals: [],
    purchaseOrders: [],
    boms: [],
    productionOrders: [],
    costCenters: [],
  };
}

const erpMemoryCache = new Map<string, ErpWorkspaceData>();
const erpListeners = new Set<(data: ErpWorkspaceData) => void>();

export function hydrateErpWorkspaceCache(uid: string, data: ErpWorkspaceData): void {
  const key = uid || "local-erp-workspace";
  erpMemoryCache.set(key, data);
  for (const listener of erpListeners) {
    listener(data);
  }
}

export function subscribeErpCache(listener: (data: ErpWorkspaceData) => void): () => void {
  erpListeners.add(listener);
  return () => {
    erpListeners.delete(listener);
  };
}

export function loadErpWorkspaceData(uid: string): ErpWorkspaceData {
  const key = uid || "local-erp-workspace";
  return erpMemoryCache.get(key) ?? erpMemoryCache.get("local-erp-workspace") ?? createEmptyErpData();
}

export async function saveErpWorkspaceData(uid: string, data: ErpWorkspaceData): Promise<void> {
  const { buildErpRecordChanges } = await import('./hybrid/erpRecordChanges.ts');
  await saveErpRecordCommands(uid,buildErpRecordChanges(loadErpWorkspaceData(uid),data));
}

export async function saveErpRecordCommands(uid: string, changes: import('./erpRecordRules.ts').ErpRecordChange[]): Promise<void> {
  if (!changes.length) return;
  const key = uid || 'local-erp-workspace';
  if (typeof window === 'undefined') throw new Error('خدمة حفظ السجلات غير متاحة');
  const win = window as unknown as {__nasqoHybridReady?:boolean; __nasqoHybridSaveErpRecords?:(uid:string,changes:import('./erpRecordRules.ts').ErpRecordChange[])=>Promise<ErpWorkspaceData>};
  if (win.__nasqoHybridReady || (import.meta as {env?:{VITE_NASQO_HYBRID?:string}}).env?.VITE_NASQO_HYBRID === '1') {
    if (!win.__nasqoHybridSaveErpRecords) throw new Error('خدمة الحفظ الأصلية غير متاحة؛ لم يُحفظ السجل');
    hydrateErpWorkspaceCache(key, await win.__nasqoHybridSaveErpRecords(key,changes));
    return;
  }
  const base = new URL('api/db/workspace/',new URL((import.meta as {env?:{BASE_URL?:string}}).env?.BASE_URL || '/',window.location.origin)).pathname;
  const response = await fetch(`${base}${encodeURIComponent(key)}/erp`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({changes})});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'تعذر حفظ السجل؛ بقيت المدخلات لإعادة المحاولة');
  hydrateErpWorkspaceCache(key,result.erpData);
}

export function formatErpCurrency(amount: number, currency: CurrencyCode | string = "ريال"): string {
  return `${formatAmount(amount)} ${currency}`;
}

export function parsePositiveNumber(raw: string | number): number {
  return Math.max(0, parseArabicNumber(raw));
}
