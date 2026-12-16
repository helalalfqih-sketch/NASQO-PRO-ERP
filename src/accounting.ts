import { formatQuantity } from "./utils/quantityFormat.ts";
import { formNumber } from "./utils/financialInput.ts";
import { parseFinancialJsonPortable } from "./utils/financialJson.ts";
import { businessToday } from './utils/businessDate.ts';
import {
  ACCOUNT_CATEGORIES,
  CURRENCIES,
  EXPENSE_CATEGORIES,
  LEDGER_KINDS,
  SCHEMA_LIMITS,
  type AccountCategory,
  type AccountGroupRecord,
  type AccountRecord,
  type CashboxRecord,
  type CurrencyCode,
  type ExpenseCategory,
  type InventoryItemRecord,
  type LedgerEntryRecord,
  type LedgerKind,
  type StatementRowWithBalance,
  type WarehouseRecord,
  type WorkspaceSettings,
} from "./types.ts";
import { buildDateSearchTokens, isWithinDateRange } from "./utils/dateUtils.ts";
import { addMoney, divMoney, fromMinorUnits, mulMoney, parseExactDecimal, roundMoney, subMoney } from "./utils/moneyMath.ts";
import { approvedInventoryValue } from "./utils/catalogCosts.ts";

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_INDIC = "۰۱۲۳۴۵۶۷۸۹";

export function parseArabicNumber(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (!raw) return 0;
  const ascii = String(raw)
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_INDIC.indexOf(d)))
    .replace(/[,٬\s]/g, "")
    .replace(/٫/g, ".");
  const parsed = Number(ascii);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatAmount(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = roundMoney(safe, 2);
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
  }).format(rounded);
}

export function normalizeArabicSearch(text: string): string {
  return String(text ?? "")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[ـ,٬]/g, "")
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_INDIC.indexOf(d)))
    .replace(/\s+/g, " ")
    .toLocaleLowerCase()
    .trim();
}

export function matchesArabicSearch(haystack: string, query: string): boolean {
  const normQuery = normalizeArabicSearch(query);
  if (!normQuery) return true;
  const normHaystack = normalizeArabicSearch(haystack);
  const tokens = normQuery.split(" ").filter(Boolean);
  return tokens.every((token) => {
    if (normHaystack.includes(token)) return true;
    if (token.startsWith("ال") && token.length > 2 && normHaystack.includes(token.slice(2))) return true;
    if (!token.startsWith("ال") && normHaystack.includes("ال" + token)) return true;
    return false;
  });
}

export function clampString(value: string, max: number): string {
  const trimmed = String(value ?? "").trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

export function isValidCurrency(val: string): val is CurrencyCode {
  const clean = String(val ?? "").trim();
  return clean.length >= 1 && clean.length <= 32 && !/[\r\n\t<>]/.test(clean);
}

export function isValidCategory(val: string): val is AccountCategory {
  return (ACCOUNT_CATEGORIES as readonly string[]).includes(val);
}

export function isValidLedgerKind(val: string): val is LedgerKind {
  return (LEDGER_KINDS as readonly string[]).includes(val);
}

export function sanitizeWorkspacePayload(input: Partial<WorkspaceSettings> & { ownerId: string }) {
  return {
    ownerId: clampString(input.ownerId, SCHEMA_LIMITS.ownerIdMax),
    companyName: clampString(input.companyName || "نسقو برو", SCHEMA_LIMITS.companyNameMax) || "نسقو برو",
    defaultCurrency: isValidCurrency(input.defaultCurrency ?? "") ? input.defaultCurrency! : ("ريال" as const),
    whatsappProvider: (input.whatsappProvider === "external" ? "external" : "nasqo") as "external" | "nasqo",
    whatsappInstantEnabled: Boolean(input.whatsappInstantEnabled),
    whatsappPhone: clampString(input.whatsappPhone ?? "", SCHEMA_LIMITS.phoneMax),
  };
}

export function sanitizeAccountPayload(input: Partial<AccountRecord> & { ownerId: string; name: string }) {
  const safeOpening = Math.max(0, parseArabicNumber(input.openingBalance));
  const safeLimit = Math.max(0, parseArabicNumber(input.creditLimit));
  return {
    ownerId: clampString(input.ownerId, SCHEMA_LIMITS.ownerIdMax),
    name: clampString(input.name, SCHEMA_LIMITS.accountNameMax),
    category: isValidCategory(input.category ?? "") ? input.category! : ("purchases" as const),
    phone: clampString(input.phone ?? "", SCHEMA_LIMITS.phoneMax),
    creditLimit: safeLimit,
    currency: isValidCurrency(input.currency ?? "") ? input.currency! : ("ريال" as const),
    isCashAccount: Boolean(input.isCashAccount),
    accountImage: (input.accountImage === "2" || input.accountImage === "3" ? input.accountImage : "1") as "1" | "2" | "3",
    sortOrder: Number.isFinite(input.sortOrder) ? Number(input.sortOrder) : 1,
    settlement: Boolean(input.settlement),
    documentNumberRequired: Boolean(input.documentNumberRequired),
    messageMethod: (input.messageMethod === "whatsapp" ? "whatsapp" : "sms") as "whatsapp" | "sms",
    sendMode: (input.sendMode === "auto" || input.sendMode === "confirm" ? input.sendMode : "never") as "auto" | "confirm" | "never",
    note: clampString(input.note ?? "", SCHEMA_LIMITS.accountNoteMax),
    openingBalance: safeOpening,
    openingDirection: (input.openingDirection === "credit" ? "credit" : "debit") as "credit" | "debit",
    codeNumber: Number.isFinite(input.codeNumber) ? Number(input.codeNumber) : 1,
    ...(input.legacyRef ? { legacyRef: clampString(input.legacyRef, 128) } : {}),
  };
}

export function sanitizeLedgerPayload(
  input: Partial<LedgerEntryRecord> & { ownerId: string; accountId: string; accountName: string },
) {
  const safeAmount = Math.max(0, parseArabicNumber(input.amount));
  const safeRate = Math.max(0.0001, parseArabicNumber(input.exchangeRate) || 1);
  const dueDate = clampString(input.dueDate ?? "", SCHEMA_LIMITS.entryDateMax);
  const expenseCategory = clampString(input.expenseCategory ?? "", SCHEMA_LIMITS.expenseCategoryMax);
  const rawDelivery =
    input.deliveryDays !== undefined && input.deliveryDays !== null
      ? parseArabicNumber(input.deliveryDays)
      : undefined;
  const deliveryDays =
    rawDelivery !== undefined && Number.isFinite(rawDelivery)
      ? Math.min(365, Math.max(0, Math.round(rawDelivery)))
      : undefined;
  return {
    ownerId: clampString(input.ownerId, SCHEMA_LIMITS.ownerIdMax),
    accountId: clampString(input.accountId, SCHEMA_LIMITS.ownerIdMax),
    accountName: clampString(input.accountName, SCHEMA_LIMITS.accountNameMax) || "حساب",
    counterpartAccountId: clampString(input.counterpartAccountId ?? "", SCHEMA_LIMITS.ownerIdMax),
    counterpartAccountName: clampString(input.counterpartAccountName ?? "", SCHEMA_LIMITS.accountNameMax),
    kind: isValidLedgerKind(input.kind ?? "") ? input.kind! : ("voucher" as const),
    typeLabel: clampString(input.typeLabel || "سند", SCHEMA_LIMITS.typeLabelMax) || "سند",
    payment: (input.payment === "cash" || input.payment === "credit" ? input.payment : "balance") as "cash" | "credit" | "balance",
    direction: (input.direction === "credit" ? "credit" : "debit") as "credit" | "debit",
    amount: safeAmount,
    currency: isValidCurrency(input.currency ?? "") ? input.currency! : ("ريال" as const),
    exchangeRate: safeRate,
    details: clampString(input.details ?? "", SCHEMA_LIMITS.ledgerDetailsMax),
    documentNumber: clampString(input.documentNumber ?? "", SCHEMA_LIMITS.documentNumberMax),
    warehouseId: clampString(input.warehouseId ?? "", SCHEMA_LIMITS.ownerIdMax),
    warehouseName: clampString(input.warehouseName ?? "", SCHEMA_LIMITS.warehouseNameMax),
    invoiceContent: (
      input.invoiceContent === "items" || input.invoiceContent === "free" ? input.invoiceContent : "none"
    ) as "items" | "free" | "none",
    entryNumber: Number.isFinite(input.entryNumber) ? Number(input.entryNumber) : 1,
    deleted: Boolean(input.deleted),
    entryDate:
      clampString(input.entryDate ?? "", SCHEMA_LIMITS.entryDateMax) || businessToday(),
    ...(dueDate ? { dueDate } : {}),
    ...(expenseCategory ? { expenseCategory } : {}),
    ...(deliveryDays !== undefined ? { deliveryDays } : {}),
    ...(input.legacyRef ? { legacyRef: clampString(input.legacyRef, 128) } : {}),
  };
}

export function sanitizeWarehousePayload(input: Partial<WarehouseRecord> & { ownerId: string; name: string }) {
  return {
    ownerId: clampString(input.ownerId, SCHEMA_LIMITS.ownerIdMax),
    name: clampString(input.name, SCHEMA_LIMITS.warehouseNameMax),
    details: clampString(input.details ?? "", SCHEMA_LIMITS.warehouseDetailsMax),
    isDefault: Boolean(input.isDefault),
    codeNumber: Number.isFinite(input.codeNumber) ? Number(input.codeNumber) : 1,
    ...(input.legacyRef ? { legacyRef: clampString(input.legacyRef, 128) } : {}),
  };
}

export function sanitizeInventoryPayload(
  input: Partial<InventoryItemRecord> & { ownerId: string; name: string; warehouseId: string },
) {
  const minThreshold =
    input.minThreshold !== undefined ? Math.max(0, parseArabicNumber(input.minThreshold)) : 25;
  const sku = clampString(input.sku ?? "", SCHEMA_LIMITS.skuMax);
  return {
    ownerId: clampString(input.ownerId, SCHEMA_LIMITS.ownerIdMax),
    name: clampString(input.name, SCHEMA_LIMITS.inventoryNameMax),
    unit: clampString(input.unit || "حبة", SCHEMA_LIMITS.inventoryUnitMax) || "حبة",
    quantity: Math.max(0, parseArabicNumber(input.quantity)),
    avgCost: Math.max(0, parseArabicNumber(input.avgCost)),
    ...(input.sellingPrice !== undefined && Number.isFinite(Number(input.sellingPrice)) && Number(input.sellingPrice) > 0
      ? { sellingPrice: Number(input.sellingPrice) } : {}),
    minThreshold,
    ...(sku ? { sku } : {}),
    warehouseId: clampString(input.warehouseId, SCHEMA_LIMITS.ownerIdMax),
    ...(input.quantityUnverified ? { quantityUnverified: true } : {}),
    ...(input.legacyRef ? { legacyRef: clampString(input.legacyRef, 128) } : {}),
  };
}

type RoundedAccountSummary = {
  debitTotal: number;
  creditTotal: number;
  netBalance: number;
  tone: "credit" | "debit" | "neutral";
  entryCount: number;
};

export type AccountSummary = RoundedAccountSummary & {
  // The decimal text is authoritative, including values that cannot round-trip
  // through JavaScript Number. Numeric accessors reject lossy projections.
  debitTotalExact: string;
  creditTotalExact: string;
  netBalanceExact: string;
  readonly presentation: Readonly<Pick<RoundedAccountSummary, "debitTotal" | "creditTotal" | "netBalance">>;
};

export function isUnknownCurrency(currency: string | null | undefined): boolean {
  const clean = String(currency ?? "").trim();
  return clean.length === 0 || clean === "عملة غير معرّفة" || clean.startsWith("عملة غير معرّفة ");
}

export function affectsAccountBalance(
  entry: Pick<LedgerEntryRecord, "deleted" | "kind" | "postingStatus"> & { currency?: string },
): boolean {
  if (entry.deleted) return false;
  if (entry.postingStatus !== undefined && entry.postingStatus !== "posted" && entry.postingStatus !== "reversed") {
    return false;
  }
  if (entry.currency !== undefined && isUnknownCurrency(entry.currency)) return false;
  return entry.kind !== "quote" && entry.kind !== "order";
}

export function maxNumericField<T>(
  items: readonly T[],
  selector: (item: T) => number,
  floor = 0,
): number {
  let maxVal = floor;
  for (let i = 0; i < items.length; i += 1) {
    const val = selector(items[i]);
    if (Number.isFinite(val) && val > maxVal) {
      maxVal = val;
    }
  }
  return maxVal;
}

export function limitSelectAccounts(
  accounts: readonly AccountRecord[],
  selectedId?: string,
  maxOptions = 150,
): { options: AccountRecord[]; truncatedCount: number } {
  if (accounts.length <= maxOptions) {
    return { options: accounts as AccountRecord[], truncatedCount: 0 };
  }
  const sliced = accounts.slice(0, maxOptions);
  if (selectedId && !sliced.some((a) => a.id === selectedId)) {
    const selected = accounts.find((a) => a.id === selectedId);
    if (selected) {
      return {
        options: [selected, ...sliced.slice(0, maxOptions - 1)],
        truncatedCount: accounts.length - maxOptions,
      };
    }
  }
  return {
    options: sliced,
    truncatedCount: accounts.length - sliced.length,
  };
}

type AccountEntriesIndex = {
  length: number;
  byAccount: Map<string, LedgerEntryRecord[]>;
};

const ledgerByAccountCache = new WeakMap<readonly LedgerEntryRecord[], AccountEntriesIndex>();

/** Reporting uses stored positive rates without the interactive entry floor.
 * Only a missing rate or the documented historical zero placeholder means 1.
 */
export function reportExchangeRate(entry: Pick<LedgerEntryRecord, "exchangeRate" | "sourceOrigin">): number {
  const rate = entry.exchangeRate ?? 1;
  if (rate === 0 && (entry.sourceOrigin === "legacy_sqlite" || entry.sourceOrigin === "smartpro_sql")) return 1;
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    throw new RangeError("سعر الصرف المحفوظ غير صالح للتقرير.");
  }
  return rate;
}

// Keep integer journal legs exact until the final currency rounding. Dividing
// a safe integer by 100 can already lose a cent at the Number boundary.
function journalMinorValue(minor: number, rate: number): number {
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RangeError("قيمة سطر اليومية ليست بوحدات نقدية صحيحة وآمنة.");
  }
  const digits = String(minor).padStart(3, "0");
  return mulMoney(`${digits.slice(0, -2)}.${digits.slice(-2)}`, rate, 2);
}

function journalAmounts(entry:LedgerEntryRecord,accountId:string,convert=false): {debit:number;credit:number}|null {
  if(!entry.journalLines?.length) return null;
  const rate=convert?(reportExchangeRate(entry)):1;
  let debit=0,credit=0;
  for(const leg of entry.journalLines){
    if(leg.accountId!==accountId)continue;
    debit=addMoney(debit,journalMinorValue(leg.debitMinor,rate));
    credit=addMoney(credit,journalMinorValue(leg.creditMinor,rate));
  }
  return {debit,credit};
}

// Historical register sides are not double-entry legs. Use the raw source
// for the primary account and never synthesize a historical counterpart.
function legacyRegisterAmounts(entry: LedgerEntryRecord, accountId: string, convert = false): {debit:number;credit:number}|null {
  if (entry.sourceOrigin !== "legacy_sqlite" && entry.sourceOrigin !== "smartpro_sql") return null;
  if (entry.accountId !== accountId || entry.journalLines?.length || (entry.rawDain === undefined && entry.rawMadin === undefined)) return null;
  const rate = convert ? (reportExchangeRate(entry)) : 1;
  return { debit: mulMoney(entry.rawDain ?? 0, rate, 2), credit: mulMoney(entry.rawMadin ?? 0, rate, 2) };
}

function getEntriesForAccount(
  entries: readonly LedgerEntryRecord[],
  accountId: string,
): readonly LedgerEntryRecord[] {
  let cached = ledgerByAccountCache.get(entries);
  if (!cached || cached.length !== entries.length) {
    const byAccount = new Map<string, LedgerEntryRecord[]>();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if(entry.journalLines?.length){
        for(const id of new Set(entry.journalLines.map(l=>l.accountId))){
          const list=byAccount.get(id)??[];
          list.push(entry);byAccount.set(id,list);
        }
        continue;
      }
      const primaryId = entry.accountId;
      if (primaryId) {
        let list = byAccount.get(primaryId);
        if (!list) {
          list = [];
          byAccount.set(primaryId, list);
        }
        list.push(entry);
      }
      const counterId = entry.counterpartAccountId;
      if (counterId && counterId !== primaryId) {
        let list = byAccount.get(counterId);
        if (!list) {
          list = [];
          byAccount.set(counterId, list);
        }
        list.push(entry);
      }
    }
    cached = { length: entries.length, byAccount };
    ledgerByAccountCache.set(entries, cached);
  }
  return cached.byAccount.get(accountId) ?? [];
}

// Report-only decimals. Do not use the posting helpers that round each operand.
// Scale comes from already validated finite input values, not an arbitrary
// user-controlled exponent. Keep the existing currency display safety bounds.
type SummaryDecimal = { value: bigint; scale: number };
const summaryZero: SummaryDecimal = { value: 0n, scale: 0 };
function summaryDecimal(raw: unknown): SummaryDecimal {
  const parsed = parseExactDecimal(raw);
  if (!parsed) throw new TypeError("قيمة مالية غير صالحة في ملخص الحساب.");
  return parsed;
}
function summaryAdd(a: SummaryDecimal, b: SummaryDecimal): SummaryDecimal {
  const scale = Math.max(a.scale, b.scale);
  return { value: a.value * 10n ** BigInt(scale - a.scale) + b.value * 10n ** BigInt(scale - b.scale), scale };
}
function summarySubtract(a: SummaryDecimal, b: SummaryDecimal): SummaryDecimal {
  return summaryAdd(a, { value: -b.value, scale: b.scale });
}
function summaryMultiply(a: SummaryDecimal, b: SummaryDecimal): SummaryDecimal {
  return { value: a.value * b.value, scale: a.scale + b.scale };
}
function summaryAbsolute(a: SummaryDecimal): SummaryDecimal {
  return { value: a.value < 0n ? -a.value : a.value, scale: a.scale };
}
function summaryText(a: SummaryDecimal): string {
  if (a.value === 0n) return "0";
  const sign = a.value < 0n ? "-" : "";
  const digits = summaryAbsolute(a).value.toString().padStart(a.scale + 1, "0");
  if (!a.scale) return sign + digits;
  const fraction = digits.slice(-a.scale).replace(/0+$/, "");
  return sign + digits.slice(0, -a.scale) + (fraction ? "." + fraction : "");
}
// This parser is only for our own canonical report result, not user input.
// Its scale can exceed the interactive text limit when stored finite numbers
// have a tiny exponent; preserving that value is part of historical fidelity.
function summaryCanonical(text: string): SummaryDecimal {
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(text);
  if (!match) throw new RangeError("إجمالي مالي غير صالح.");
  const fraction = match[3] ?? "";
  return { value: BigInt(match[1] + match[2] + fraction), scale: fraction.length };
}
function summaryNumber(a: SummaryDecimal): number {
  if (summarySubtract(summaryAbsolute(a), { value: BigInt(Number.MAX_SAFE_INTEGER), scale: 2 }).value > 0n) {
    throw new RangeError("إجمالي الحساب يتجاوز نطاق الدقة المالية المدعوم.");
  }
  const value = Number(summaryText(a));
  const parsed = parseExactDecimal(value);
  if (!parsed || summarySubtract(a, parsed).value !== 0n) {
    throw new RangeError("لا يمكن تمثيل إجمالي الحساب بالدقة المطلوبة؛ استخدم القيمة العشرية الدقيقة.");
  }
  return value;
}
/** Sum report values at their original decimal scale, including historical
 * sub-cent values. Reject an unrepresentable total only at the display boundary. */
export function sumReportAmounts(values: readonly number[]): number {
  let total = summaryZero;
  for (const value of values) {
    if (!Number.isFinite(value)) throw new TypeError("قيمة مالية غير صالحة في التقرير.");
    total = summaryAdd(total, summaryDecimal(value));
  }
  return summaryNumber(total);
}

function summaryPresentation(a: SummaryDecimal): number {
  const absolute = summaryAbsolute(a).value;
  const divisor = a.scale > 2 ? 10n ** BigInt(a.scale - 2) : 1n;
  const numerator = a.scale < 2 ? absolute * 10n ** BigInt(2 - a.scale) : absolute;
  const minor = numerator / divisor + ((numerator % divisor) * 2n >= divisor ? 1n : 0n);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("إجمالي الحساب يتجاوز نطاق عرض العملة المدعوم.");
  return fromMinorUnits(Number(a.value < 0n ? -minor : minor), 2);
}
function exactJournalMinor(minor: number): SummaryDecimal {
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RangeError("قيمة سطر اليومية ليست بوحدات نقدية صحيحة وآمنة.");
  }
  return { value: BigInt(minor), scale: 2 };
}
function exactInventoryMinor(minor: number): SummaryDecimal {
  // Native historical deficits are signed; journal legs retain their separate
  // nonnegative contract. Reject every unsafe or nonnumeric projection.
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError("قيمة المخزون ليست بوحدات نقدية صحيحة وآمنة.");
  }
  return { value: BigInt(minor), scale: 2 };
}
function exactSummarySides(entry: LedgerEntryRecord, accountId: string, convert: boolean): {debit: SummaryDecimal; credit: SummaryDecimal} | null {
  if (entry.journalLines?.length) {
    const rate = summaryDecimal(convert ? reportExchangeRate(entry) : 1);
    let debit = summaryZero, credit = summaryZero;
    for (const leg of entry.journalLines) {
      if (leg.accountId !== accountId) continue;
      debit = summaryAdd(debit, summaryMultiply(exactJournalMinor(leg.debitMinor), rate));
      credit = summaryAdd(credit, summaryMultiply(exactJournalMinor(leg.creditMinor), rate));
    }
    return { debit, credit };
  }
  if ((entry.sourceOrigin === "legacy_sqlite" || entry.sourceOrigin === "smartpro_sql") &&
      entry.accountId === accountId && (entry.rawDain !== undefined || entry.rawMadin !== undefined)) {
    const rate = summaryDecimal(convert ? reportExchangeRate(entry) : 1);
    return {
      debit: summaryMultiply(summaryDecimal(entry.rawDain ?? 0), rate),
      credit: summaryMultiply(summaryDecimal(entry.rawMadin ?? 0), rate),
    };
  }
  return null;
}

type AccountSummaryPolicy<T> = {
  zero: T;
  opening: (value: number) => T;
  add: (a: T, b: T) => T;
  explicit: (entry: LedgerEntryRecord, accountId: string, convert: boolean) => {debit: T; credit: T} | null;
  amount: (entry: LedgerEntryRecord, convert: boolean) => T;
};
function collectAccountSummary<T>(
  account: AccountRecord,
  entries: readonly LedgerEntryRecord[],
  currencyFilter: string | undefined,
  policy: AccountSummaryPolicy<T>,
): { debitTotal: T; creditTotal: T; entryCount: number } {
  let debitTotal = policy.zero;
  let creditTotal = policy.zero;
  let entryCount = 0;

  if (account.openingBalance > 0 && !isUnknownCurrency(account.currency) && (!currencyFilter || currencyFilter === "الكل" || currencyFilter === account.currency)) {
    const opening = policy.opening(account.openingBalance);
    if (account.openingDirection === "credit") {
      creditTotal = policy.add(creditTotal, opening);
    } else {
      debitTotal = policy.add(debitTotal, opening);
    }
  }

  const accountEntries = getEntriesForAccount(entries, account.id);
  for (let i = 0; i < accountEntries.length; i += 1) {
    const entry = accountEntries[i];
    if (entry.deleted || entry.postingStatus === "draft") continue;
    const isPrimary = entry.accountId === account.id;
    const isCounterpart = entry.counterpartAccountId === account.id && entry.counterpartAccountId !== "";
    if (!isPrimary && !isCounterpart && !entry.journalLines?.length) continue;

    if (
      currencyFilter &&
      currencyFilter !== "الكل" &&
      currencyFilter !== "جميع العملات بدون مصارفة" &&
      currencyFilter !== "مصارفة الكل بعملة ريال" &&
      entry.currency !== currencyFilter
    ) {
      continue;
    }

    entryCount += 1;
    if (!affectsAccountBalance(entry)) continue;
    const convert = currencyFilter === "مصارفة الكل بعملة ريال";
    const explicit = policy.explicit(entry, account.id, convert);
    if(explicit){debitTotal=policy.add(debitTotal,explicit.debit);creditTotal=policy.add(creditTotal,explicit.credit);continue;}

    const effectiveAmount = policy.amount(entry, convert);
    const hasExplicitSides = entry.rawDain !== undefined || entry.rawMadin !== undefined;
    const shouldWashCash = hasExplicitSides
      ? Boolean(entry.settledOnReceipt)
      : Boolean((account.isCashAccount && entry.payment === "cash") || entry.settledOnReceipt);

    if (isPrimary) {
      if (shouldWashCash) {
        // Cash settlement washes both sides while preserving turnover totals.
        creditTotal = policy.add(creditTotal, effectiveAmount);
        debitTotal = policy.add(debitTotal, effectiveAmount);
      } else if (entry.direction === "credit") {
        creditTotal = policy.add(creditTotal, effectiveAmount);
      } else {
        debitTotal = policy.add(debitTotal, effectiveAmount);
      }
    } else if (isCounterpart) {
      // Counterpart in simple entry receives the opposite side.
      if (entry.direction === "credit") {
        debitTotal = policy.add(debitTotal, effectiveAmount);
      } else {
        creditTotal = policy.add(creditTotal, effectiveAmount);
      }
    }
  }

  return { debitTotal, creditTotal, entryCount };
}

function exactAccountSummary(debit: SummaryDecimal, credit: SummaryDecimal, entryCount: number): AccountSummary {
  const signed = summarySubtract(credit, debit);
  const balance = summaryAbsolute(signed);
  const tone = summarySubtract(balance, { value: 5n, scale: 3 }).value < 0n
    ? "neutral" : signed.value > 0n ? "credit" : "debit";
  return {
    get debitTotal() { return summaryNumber(debit); },
    get creditTotal() { return summaryNumber(credit); },
    get netBalance() { return summaryNumber(balance); },
    debitTotalExact: summaryText(debit),
    creditTotalExact: summaryText(credit),
    netBalanceExact: summaryText(balance),
    presentation: {
      get debitTotal() { return summaryPresentation(debit); },
      get creditTotal() { return summaryPresentation(credit); },
      get netBalance() { return summaryPresentation(balance); },
    },
    tone,
    entryCount,
  };
}

export function computeAccountSummary(
  account: AccountRecord,
  entries: readonly LedgerEntryRecord[],
  currencyFilter?: string,
): AccountSummary {
  const totals = collectAccountSummary(account, entries, currencyFilter, {
    zero: summaryZero,
    opening: summaryDecimal,
    add: summaryAdd,
    explicit: exactSummarySides,
    amount: (entry, convert) => summaryMultiply(summaryDecimal(entry.amount), summaryDecimal(convert ? reportExchangeRate(entry) : 1)),
  });
  return exactAccountSummary(totals.debitTotal, totals.creditTotal, totals.entryCount);
}

/** Combine displayed account summaries without rounding their authoritative totals. */
export function combineAccountSummaries(summaries: readonly AccountSummary[]): AccountSummary {
  let debit = summaryZero, credit = summaryZero, count = 0;
  for (const summary of summaries) {
    debit = summaryAdd(debit, summaryCanonical(summary.debitTotalExact));
    credit = summaryAdd(credit, summaryCanonical(summary.creditTotalExact));
    count += summary.entryCount;
  }
  return exactAccountSummary(debit, credit, count);
}

export function compareAccountSummaryBalance(summary: AccountSummary, other: AccountSummary | number): number {
  const right = typeof other === "number" ? summaryDecimal(other) : summaryCanonical(other.netBalanceExact);
  const delta = summarySubtract(summaryCanonical(summary.netBalanceExact), right).value;
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}

/** Preserve the established rounding policy in OTHER existing ERP reports.
 * The approved change is scoped to account-summary reporting only. */
export function computeRoundedAccountSummaryForDerivedReports(
  account: AccountRecord,
  entries: readonly LedgerEntryRecord[],
  currencyFilter?: string,
): RoundedAccountSummary {
  const totals = collectAccountSummary(account, entries, currencyFilter, {
    zero: 0,
    opening: (value) => roundMoney(value, 2),
    add: addMoney,
    explicit: (entry, id, convert) => journalAmounts(entry, id, convert) ?? legacyRegisterAmounts(entry, id, convert),
    amount: (entry, convert) => convert ? mulMoney(entry.amount, reportExchangeRate(entry), 2) : roundMoney(entry.amount, 2),
  });
  const netSigned = subMoney(totals.creditTotal, totals.debitTotal);
  return { ...totals, netBalance: Math.abs(netSigned),
    tone: Math.abs(netSigned) < 0.005 ? "neutral" : netSigned > 0 ? "credit" : "debit" };
}

export function computeCategoryTotals(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  currencyFilter?: string,
  dateRange?: { fromDate?: string; toDate?: string },
): Record<AccountCategory, { netSigned: number; debitTotal: number; creditTotal: number; count: number }> {
  const result: Record<AccountCategory, { netSigned: number; debitTotal: number; creditTotal: number; count: number }> =
    {
      purchases: { netSigned: 0, debitTotal: 0, creditTotal: 0, count: 0 },
      sales: { netSigned: 0, debitTotal: 0, creditTotal: 0, count: 0 },
      clients: { netSigned: 0, debitTotal: 0, creditTotal: 0, count: 0 },
      employees: { netSigned: 0, debitTotal: 0, creditTotal: 0, count: 0 },
      transfers: { netSigned: 0, debitTotal: 0, creditTotal: 0, count: 0 },
      shop: { netSigned: 0, debitTotal: 0, creditTotal: 0, count: 0 },
    };

  const fromDate = dateRange?.fromDate?.trim() || "";
  const toDate = dateRange?.toDate?.trim() || "";
  const hasFromDate = Boolean(fromDate);

  const filterSpecific =
    Boolean(currencyFilter) &&
    currencyFilter !== "الكل" &&
    currencyFilter !== "جميع العملات بدون مصارفة" &&
    currencyFilter !== "مصارفة الكل بعملة ريال";
  const convertAllToRiyal = currencyFilter === "مصارفة الكل بعملة ريال";

  const accMap = new Map<string, AccountRecord>();
  for (const account of accounts) {
    accMap.set(account.id, account);
    const bucket = result[account.category];
    bucket.count += 1;
    // Opening balances apply when not scoped strictly to a mid-history start date
    if (!hasFromDate && account.openingBalance > 0 && !isUnknownCurrency(account.currency) && (!filterSpecific || account.currency === currencyFilter)) {
      const opening = roundMoney(account.openingBalance, 2);
      if (account.openingDirection === "credit") {
        bucket.creditTotal = addMoney(bucket.creditTotal, opening);
      } else {
        bucket.debitTotal = addMoney(bucket.debitTotal, opening);
      }
    }
  }

  for (const entry of entries) {
    if (entry.deleted || !affectsAccountBalance(entry)) continue;
    if (filterSpecific && entry.currency !== currencyFilter) continue;
    if ((fromDate || toDate) && !isWithinDateRange(entry.entryDate, fromDate, toDate)) continue;
    const effectiveAmount = convertAllToRiyal
      ? mulMoney(entry.amount, reportExchangeRate(entry), 2)
      : roundMoney(entry.amount, 2);

    if(entry.journalLines?.length){
      for(const id of new Set(entry.journalLines.map(l=>l.accountId))){
        const account=accMap.get(id);if(!account)continue;
        const bucket=result[account.category],amounts=journalAmounts(entry,id,convertAllToRiyal)!;
        bucket.debitTotal=addMoney(bucket.debitTotal,amounts.debit);
        bucket.creditTotal=addMoney(bucket.creditTotal,amounts.credit);
      }
      continue;
    }
    const primary = accMap.get(entry.accountId);
    const historical = legacyRegisterAmounts(entry,entry.accountId,convertAllToRiyal);
    if (historical) {
      if (primary) {
        const bucket = result[primary.category];
        bucket.debitTotal = addMoney(bucket.debitTotal,historical.debit);
        bucket.creditTotal = addMoney(bucket.creditTotal,historical.credit);
      }
      continue;
    }
    if (primary) {
      const bucket = result[primary.category];
      const hasExplicitSides = entry.rawDain !== undefined || entry.rawMadin !== undefined;
      const shouldWashCash = hasExplicitSides
        ? Boolean(entry.settledOnReceipt)
        : Boolean((primary.isCashAccount && entry.payment === "cash") || entry.settledOnReceipt);
      if (shouldWashCash) {
        bucket.creditTotal = addMoney(bucket.creditTotal, effectiveAmount);
        bucket.debitTotal = addMoney(bucket.debitTotal, effectiveAmount);
      } else if (entry.direction === "credit") {
        bucket.creditTotal = addMoney(bucket.creditTotal, effectiveAmount);
      } else {
        bucket.debitTotal = addMoney(bucket.debitTotal, effectiveAmount);
      }
    }
    if (entry.counterpartAccountId) {
      const counter = accMap.get(entry.counterpartAccountId);
      if (counter) {
        const bucket = result[counter.category];
        if (entry.direction === "credit") {
          bucket.debitTotal = addMoney(bucket.debitTotal, effectiveAmount);
        } else {
          bucket.creditTotal = addMoney(bucket.creditTotal, effectiveAmount);
        }
      }
    }
  }

  for (const key of ACCOUNT_CATEGORIES) {
    const b = result[key];
    b.netSigned = subMoney(b.creditTotal, b.debitTotal);
  }

  return result;
}

export function computeStatementRows(
  account: AccountRecord,
  entries: readonly LedgerEntryRecord[],
  options: {
    currency?: string;
    searchQuery?: string;
    searchMode?: string;
    showPreviousBalance?: boolean;
    fromDate?: string;
    toDate?: string;
    docKind?: "all" | "invoice" | "voucher" | "return" | "quote" | "order";
    sortOrder?: "asc" | "desc";
  } = {},
): {
  currencyTotals?: Array<{currency:string;debit:number;credit:number;balance:number;previous:number}>;
  rows: StatementRowWithBalance[];
  debitTotal: number;
  creditTotal: number;
  netBalance: number;
  netDirection: "credit" | "debit" | "neutral";
  previousBalance: number;
  previousDirection: "credit" | "debit" | "neutral";
} {
  // No approved conversion-rate source exists in this report. Keep currencies separate.
  const currency = options.currency === "مصارفة الكل بعملة ريال" ? "جميع العملات بدون مصارفة" : options.currency ?? "الكل";
  if (["الكل","جميع العملات بدون مصارفة"].includes(currency)) {
    const currencies=Array.from(new Set([account.currency,...getEntriesForAccount(entries,account.id).filter(e=>!e.deleted).map(e=>e.currency)]));
    if(currencies.length>1){
      const parts=currencies.map(c=>({currency:c,result:computeStatementRows({...account,openingBalance:c===account.currency?account.openingBalance:0},entries,{...options,currency:c})}));
      const rows=parts.flatMap(p=>p.result.rows).sort((a,b)=>(options.sortOrder==='asc'?1:-1)*(a.createdAtMs-b.createdAtMs||a.entryNumber-b.entryNumber));
      return {rows,debitTotal:0,creditTotal:0,netBalance:0,netDirection:'neutral',previousBalance:0,previousDirection:'neutral',currencyTotals:parts.map(p=>({currency:p.currency,debit:p.result.debitTotal,credit:p.result.creditTotal,balance:p.result.netBalance,previous:p.result.previousBalance}))};
    }
  }
  const query = normalizeArabicSearch(options.searchQuery ?? "");
  const searchMode = options.searchMode ?? "الكل";
  const fromDate = options.fromDate?.trim() || "";
  const toDate = options.toDate?.trim() || "";
  const docKind = options.docKind ?? "all";

  const accountEntries = getEntriesForAccount(entries, account.id);
  const belongsAndCurrency = accountEntries
    .filter((entry) => {
      if (entry.deleted || entry.postingStatus === "draft") return false;
      const belongs = entry.journalLines?.length
        ? entry.journalLines.some(l=>l.accountId===account.id)
        : entry.accountId === account.id || entry.counterpartAccountId === account.id;
      if (!belongs) return false;
      if (
        currency !== "الكل" &&
        currency !== "جميع العملات بدون مصارفة" &&
        currency !== "مصارفة الكل بعملة ريال" &&
        entry.currency !== currency
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.createdAtMs - b.createdAtMs || a.entryNumber - b.entryNumber);

  const signedEffect = (entry: LedgerEntryRecord): { debit: number; credit: number; netDelta: number } => {
    if (!affectsAccountBalance(entry)) return { debit: 0, credit: 0, netDelta: 0 };
    const explicit=journalAmounts(entry,account.id,currency==="مصارفة الكل بعملة ريال") ?? legacyRegisterAmounts(entry,account.id,currency==="مصارفة الكل بعملة ريال");
    if(explicit) return {...explicit,netDelta:subMoney(explicit.credit,explicit.debit)};
    const isPrimary = entry.accountId === account.id;
    const amount =
      currency === "مصارفة الكل بعملة ريال"
        ? mulMoney(entry.amount, reportExchangeRate(entry), 2)
        : roundMoney(entry.amount, 2);
    if (!affectsAccountBalance(entry)) {
      return { debit: 0, credit: 0, netDelta: 0 };
    }
    const hasExplicitSides = entry.rawDain !== undefined || entry.rawMadin !== undefined;
    const shouldWashCash = hasExplicitSides
      ? Boolean(entry.settledOnReceipt)
      : Boolean((account.isCashAccount && entry.payment === "cash") || (isPrimary && entry.settledOnReceipt));
    if (shouldWashCash) {
      return { debit: amount, credit: amount, netDelta: 0 };
    }
    if (isPrimary) {
      if (entry.direction === "credit") return { debit: 0, credit: amount, netDelta: amount };
      return { debit: amount, credit: 0, netDelta: -amount };
    }
    if (entry.direction === "credit") return { debit: amount, credit: 0, netDelta: -amount };
    return { debit: 0, credit: amount, netDelta: amount };
  };

  let prePeriodSigned = 0;
  const relevant: LedgerEntryRecord[] = [];
  for (const entry of belongsAndCurrency) {
    const dt = entry.entryDate || "";
    if (fromDate && dt && dt < fromDate) {
      prePeriodSigned = addMoney(prePeriodSigned, signedEffect(entry).netDelta);
      continue;
    }
    if (toDate && dt && dt > toDate) {
      continue;
    }
    if (docKind !== "all" && entry.kind !== docKind) {
      continue;
    }
    if (query && !ledgerEntryMatchesQuery(entry, query, searchMode)) {
      continue;
    }
    relevant.push(entry);
  }

  const openingSigned =
    isUnknownCurrency(account.currency) ||
    (currency!=="الكل"&&currency!=="جميع العملات بدون مصارفة"&&currency!=="مصارفة الكل بعملة ريال"&&currency!==account.currency)
      ? 0 : account.openingDirection === "credit"
      ? roundMoney(account.openingBalance, 2)
      : -roundMoney(account.openingBalance, 2);
  const previousBalanceSigned = addMoney(openingSigned, prePeriodSigned);

  let running = options.showPreviousBalance ? previousBalanceSigned : 0;
  let debitTotal = 0;
  let creditTotal = 0;

  const chronological: StatementRowWithBalance[] = relevant.map((entry) => {
    const eff = signedEffect(entry);
    debitTotal = addMoney(debitTotal, eff.debit);
    creditTotal = addMoney(creditTotal, eff.credit);
    running = addMoney(running, eff.netDelta);

    return {
      ...entry,
      ...(entry.journalLines?.length?{amount:Math.max(eff.debit,eff.credit),
        direction:eff.credit>eff.debit?"credit" as const:"debit" as const}:{}),
      runningBalance: account.isCashAccount && !entry.journalLines?.length ? 0 : Math.abs(running),
    };
  });

  // Newest entries appear at the top of statements cleanly
  const rows = options.sortOrder === "asc" ? chronological : [...chronological].reverse();
  const netSigned = addMoney(
    subMoney(creditTotal, debitTotal),
    options.showPreviousBalance ? previousBalanceSigned : 0,
  );

  return {
    rows,
    debitTotal,
    creditTotal,
    netBalance: Math.abs(netSigned),
    netDirection: Math.abs(netSigned) < 0.005 ? "neutral" : netSigned > 0 ? "credit" : "debit",
    previousBalance: Math.abs(previousBalanceSigned),
    previousDirection:
      Math.abs(previousBalanceSigned) < 0.005
        ? "neutral"
        : previousBalanceSigned > 0
          ? "credit"
          : "debit",
  };
}

export function ledgerEntryMatchesQuery(entry: LedgerEntryRecord, normalizedQuery: string, mode: string): boolean {
  if (!normalizedQuery) return true;
  const amountText = `${entry.amount} ${formatAmount(entry.amount)}`;
  const linesText = (entry.lines ?? []).map((l) => `${l.itemName}`).join(" ");
  const fields: Record<string, string> = {
    "الرقم": String(entry.entryNumber),
    "البيان": `${entry.details} ${linesText}`,
    "رقم المستند": entry.documentNumber,
    "اسم المرسل": entry.counterpartAccountName,
    "اسم المستلم": entry.accountName,
    "اسم الشركة": entry.warehouseName,
    "المبلغ عليه": entry.direction === "debit" ? amountText : "",
    "المبلغ له": entry.direction === "credit" ? amountText : "",
  };
  if (mode === "الكل") {
    return matchesArabicSearch(
      [
        ...Object.values(fields),
        entry.typeLabel,
        entry.entryDate,
        buildDateSearchTokens(entry.entryDate),
        entry.currency,
      ].join(" "),
      normalizedQuery,
    );
  }
  return matchesArabicSearch(fields[mode] ?? "", normalizedQuery);
}

export function accountMatchesQuery(account: AccountRecord, query: string): boolean {
  return matchesArabicSearch(
    `${account.name} ${account.phone} ${account.codeNumber} ${account.id} ${account.note ?? ""} ${account.legacyRef ?? ""} ${account.currency}`,
    query,
  );
}

export function getCategoryTitle(category: AccountCategory): string {
  const map: Record<AccountCategory, string> = {
    purchases: "مشتريات",
    sales: "مبيعات",
    clients: "عملاء",
    employees: "موظفين",
    transfers: "حوالات",
    shop: "محل",
  };
  return map[category] ?? category;
}

export function rankAccountSearchMatches(
  accounts: readonly AccountRecord[],
  query: string,
  preferredCategories?: AccountCategory | AccountCategory[],
  limit?: number,
): AccountRecord[] {
  const normQuery = normalizeArabicSearch(query);
  const prefs = Array.isArray(preferredCategories)
    ? preferredCategories
    : preferredCategories
      ? [preferredCategories]
      : [];
  const prefSet = prefs.length > 0 ? new Set(prefs) : null;

  if (!normQuery) {
    const ordered = [...accounts];
    ordered.sort((a, b) => {
      if (prefSet) {
        const aPref = prefSet.has(a.category) ? 0 : 1;
        const bPref = prefSet.has(b.category) ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
      }
      return a.codeNumber - b.codeNumber || a.name.localeCompare(b.name, "ar");
    });
    return typeof limit === "number" ? ordered.slice(0, limit) : ordered;
  }

  const tokens = normQuery.split(" ").filter(Boolean);
  const scored: { acc: AccountRecord; pref: number; score: number }[] = [];
  for (let i = 0; i < accounts.length; i += 1) {
    const acc = accounts[i];
    const haystack = normalizeArabicSearch(
      `${acc.name} ${acc.phone} ${acc.codeNumber} ${acc.id} ${acc.note ?? ""} ${acc.legacyRef ?? ""} ${acc.currency}`,
    );
    let matches = true;
    for (let t = 0; t < tokens.length; t += 1) {
      if (!haystack.includes(tokens[t])) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;
    const normName = normalizeArabicSearch(acc.name);
    const score =
      normName === normQuery
        ? 0
        : normName.startsWith(normQuery)
          ? 1
          : String(acc.codeNumber) === normQuery || normalizeArabicSearch(acc.phone) === normQuery
            ? 2
            : normName.includes(normQuery)
              ? 3
              : 4;
    scored.push({
      acc,
      pref: prefSet ? (prefSet.has(acc.category) ? 0 : 1) : 0,
      score,
    });
  }

  scored.sort((a, b) => {
    if (a.pref !== b.pref) return a.pref - b.pref;
    if (a.score !== b.score) return a.score - b.score;
    return a.acc.name.localeCompare(b.acc.name, "ar");
  });

  const end = typeof limit === "number" ? Math.min(limit, scored.length) : scored.length;
  const result = new Array<AccountRecord>(end);
  for (let i = 0; i < end; i += 1) {
    result[i] = scored[i].acc;
  }
  return result;
}

function escapeCsvCell(cell: string | number | boolean): string {
  const str = String(cell ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(headers: readonly string[], rows: readonly (readonly (string | number | boolean)[])[]): string {
  const headerLine = headers.map(escapeCsvCell).join(",");
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(","));
  return `\uFEFF${[headerLine, ...dataLines].join("\r\n")}`;
}

export function computeInventorySummary(items: readonly InventoryItemRecord[], warehouseId?: string) {
  const filtered = warehouseId ? items.filter((item) => item.warehouseId === warehouseId) : items;
  let totalQuantity = 0;
  let totalValue = summaryZero;
  let verifiedCount = 0;
  let unverifiedCount = 0;
  for (const item of filtered) {
    if (item.quantityUnverified) {
      unverifiedCount += 1;
      continue;
    }
    if (!item.costUnverified && item.carryingValueUnavailable === true) {
      throw new RangeError("قيمة المخزون المعتمدة غير متاحة؛ لا يمكن استبدالها بمتوسط التكلفة.");
    }
    verifiedCount += 1;
    totalQuantity += item.quantity;
    // A posted WAC is a derived average; multiplying it cannot reconstruct the
    // exact carrying value. Use approved carrying minor units when available, retaining
    // the pending-cost policy and precise historical fallback when absent.
    const value = item.costUnverified
      ? summaryDecimal(approvedInventoryValue(item))
      : item.carryingValueMinor !== undefined
        ? exactInventoryMinor(item.carryingValueMinor)
        : summaryMultiply(summaryDecimal(item.quantity), summaryDecimal(item.avgCost));
    totalValue = summaryAdd(totalValue, value);
  }
  return {
    items: filtered,
    totalQuantity,
    totalValue: summaryNumber(totalValue),
    verifiedCount,
    unverifiedCount,
  };
}

// A failed valuation must not hide valid inventory cards or their quantities.
// Callers that require a number retain the strict computeInventorySummary API.
export function tryInventorySummary(items: readonly InventoryItemRecord[], warehouseId?: string) {
  try {
    return computeInventorySummary(items, warehouseId);
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
    const filtered = warehouseId ? items.filter(item => item.warehouseId === warehouseId) : items;
    const verified = filtered.filter(item => !item.quantityUnverified);
    return {
      items: filtered,
      totalQuantity: verified.reduce((sum, item) => sum + item.quantity, 0),
      totalValue: null,
      verifiedCount: verified.length,
      unverifiedCount: filtered.length - verified.length,
    };
  }
}

/** Read signed, nominal inventory legs through a cutoff only when the complete
 * movement history reconciles to today's posted carrying units. A current WAC
 * cannot establish the cost of an earlier quantity. Standalone counts use the
 * inventory account projection. Invoice effects use the dated document GL. */
export function datedInventoryValue(
  accounts: readonly AccountRecord[], entries: readonly LedgerEntryRecord[], inventory: readonly InventoryItemRecord[],
  currency: string, toDate: string, baseCurrency = "ريال",
): number | null {
  const scope = currency === "الكل" ? baseCurrency : currency;
  let current = 0n, book = 0n, through = 0n;
  let hasBook = false, needsBook = false;
  for (const item of inventory) {
    const denomination = item.currencyCode ?? baseCurrency;
    if (currency !== "الكل" && denomination !== scope) continue;
    if (item.quantityUnverified || item.costUnverified || item.carryingValueUnavailable) return null;
    const value = item.carryingValueMinor;
    if (value === undefined && item.quantity === 0) continue;
    // An all-currency view needs a proved historical translation for foreign stock.
    if (denomination !== scope || isUnknownCurrency(denomination) || !Number.isSafeInteger(value)) return null;
    current += BigInt(value!);
    needsBook = true;
  }
  function record(denomination: string, day: string, movement: number | null) {
    if (currency !== "الكل" && denomination !== scope) return true;
    if (denomination !== scope || !day || !Number.isSafeInteger(movement)) return false;
    hasBook = true;
    book += BigInt(movement!);
    if (day <= toDate) through += BigInt(movement!);
    return true;
  }
  for (const account of accounts) {
    for (const movement of account.inventoryMovements ?? []) {
      if (!record(account.currency, movement.entryDate, movement.movementMinor)) return null;
    }
  }
  for (const entry of entries) {
    if (!affectsAccountBalance(entry)) continue;
    const movement = entry.statementPosting?.inventoryMinor;
    if (movement !== undefined && !record(entry.currency, entry.entryDate, movement)) return null;
  }
  if (book !== current || (needsBook && !hasBook) || through < 0n || through > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  try { return fromMinorUnits(Number(through)); }
  catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export type LowStockAlertItem = InventoryItemRecord & {
  warehouseName: string;
  effectiveThreshold: number;
  shortage: number;
  severity: "critical" | "warning";
  stockValue: number;
};

export type DashboardSummary = {
  totalSales: number;
  salesInvoiceCount: number;
  salesAccountCount: number;
  recentInvoices: LedgerEntryRecord[];
  totalInvoicesCount: number;
  totalInvoicesVolume: number;
  lowStockItems: LowStockAlertItem[];
  totalInventoryItems: number;
  lowStockThreshold: number;
};

export type SalesTrendPoint = {
  dateIso: string;
  shortLabel: string;
  weekdayLabel: string;
  salesTotal: number;
  invoiceCount: number;
};

export type NotificationCategory = "due-invoice" | "low-stock" | "system";

export type WorkspaceNotification = {
  id: string;
  category: NotificationCategory;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  dateLabel: string;
  targetType?: "invoice" | "inventory" | "account" | "settings";
  targetId?: string;
};

export type ParsedQrStockPayload = {
  raw: string;
  lookupKey: string;
  sku?: string;
  name?: string;
  /** Missing QR fields stay undefined. Explicit invalid fields require correction. */
  quantity?: number | null;
  unit?: string;
  avgCost?: number | null;
  minThreshold?: number | null;
};

function isSaleLedgerEntry(entry: LedgerEntryRecord, salesAccountIds: ReadonlySet<string>): boolean {
  return (
    salesAccountIds.has(entry.accountId) ||
    (entry.kind === "invoice" && entry.direction === "debit") ||
    (entry.kind === "return" && entry.direction === "credit" && salesAccountIds.has(entry.accountId))
  );
}

export function computeDashboardSummary(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  warehouses: readonly WarehouseRecord[],
  inventory: readonly InventoryItemRecord[],
  options: {
    lowStockThreshold?: number;
    useItemThresholds?: boolean;
    recentInvoicesLimit?: number;
    period?: "all" | "month" | "week";
    referenceDate?: Date;
    timeZone?: string;
  } = {},
): DashboardSummary {
  const defaultThreshold = options.lowStockThreshold ?? 25;
  const useItemThresholds = options.useItemThresholds ?? true;
  const recentInvoicesLimit = options.recentInvoicesLimit ?? 6;
  const period = options.period ?? "all";
  const refDate = businessToday(options.timeZone, options.referenceDate);

  const cutoffIso =
    period === "week"
      ? addDaysIso(refDate, -7)
      : period === "month"
        ? addDaysIso(refDate, -30)
        : "";

  const salesAccountIds = new Set(accounts.filter((a) => a.category === "sales").map((a) => a.id));
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w.name]));

  let totalSales = summaryZero;
  if (period === "all") {
    for (const acc of accounts) {
      if (acc.category === "sales" && !isUnknownCurrency(acc.currency) && acc.openingBalance > 0) {
        totalSales = summaryAdd(totalSales, summaryDecimal(acc.openingBalance));
      }
    }
  }

  let salesInvoiceCount = 0;
  let totalInvoicesVolume = summaryZero;
  const activeInvoices: LedgerEntryRecord[] = [];

  for (const entry of entries) {
    if (!affectsAccountBalance(entry)) continue;
    if (cutoffIso && entry.entryDate < cutoffIso) continue;

    const isInvoiceDoc = entry.kind === "invoice" || entry.kind === "return";
    if (isInvoiceDoc) {
      activeInvoices.push(entry);
      if (entry.kind === "invoice") {
        totalInvoicesVolume = summaryAdd(totalInvoicesVolume, summaryDecimal(entry.amount));
      }
    }

    if (isSaleLedgerEntry(entry, salesAccountIds)) {
      if (entry.kind === "return") {
        const afterReturn = summarySubtract(totalSales, summaryDecimal(entry.amount));
        totalSales = afterReturn.value > 0n ? afterReturn : summaryZero;
      } else if (entry.kind === "invoice" || entry.kind === "voucher") {
        totalSales = summaryAdd(totalSales, summaryDecimal(entry.amount));
        if (entry.kind === "invoice") {
          salesInvoiceCount += 1;
        }
      }
    }
  }

  activeInvoices.sort(
    (a, b) =>
      b.entryDate.localeCompare(a.entryDate) ||
      b.createdAtMs - a.createdAtMs ||
      b.entryNumber - a.entryNumber,
  );

  const lowStockItems: LowStockAlertItem[] = inventory
    .filter((item) => !item.quantityUnverified)
    .map((item) => {
      const effectiveThreshold = useItemThresholds
        ? typeof item.minThreshold === "number"
          ? item.minThreshold
          : defaultThreshold
        : defaultThreshold;
      const shortage = Math.max(0, effectiveThreshold - item.quantity);
      const isBelow = effectiveThreshold > 0 && item.quantity < effectiveThreshold;
      return {
        ...item,
        warehouseName: warehouseMap.get(item.warehouseId) ?? "مخزن عام",
        effectiveThreshold,
        shortage,
        severity:
          item.quantity <= Math.max(5, Math.floor(effectiveThreshold * 0.5))
            ? ("critical" as const)
            : ("warning" as const),
        stockValue: approvedInventoryValue(item),
        isBelow,
      };
    })
    .filter((item) => item.isBelow)
    .map(({ isBelow: _discard, ...rest }) => rest)
    .sort((a, b) => b.shortage - a.shortage || a.quantity - b.quantity || a.name.localeCompare(b.name, "ar"));

  return {
    totalSales: summaryNumber(totalSales),
    salesInvoiceCount,
    salesAccountCount: salesAccountIds.size,
    recentInvoices: activeInvoices.slice(0, recentInvoicesLimit),
    totalInvoicesCount: activeInvoices.length,
    totalInvoicesVolume: summaryNumber(totalInvoicesVolume),
    lowStockItems,
    totalInventoryItems: inventory.length,
    lowStockThreshold: defaultThreshold,
  };
}

export function computeSalesTrend7Days(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  referenceDate: Date = new Date(),
  timeZone?: string,
): SalesTrendPoint[] {
  const salesAccountIds = new Set(accounts.filter((a) => a.category === "sales").map((a) => a.id));
  const endUtc = Date.parse(businessToday(timeZone, referenceDate));
  const dayBuckets = new Map<string, { salesTotal: SummaryDecimal; invoiceCount: number }>();

  const orderedDates: string[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayDate = new Date(endUtc - offset * 86_400_000);
    const iso = dayDate.toISOString().slice(0, 10);
    orderedDates.push(iso);
    dayBuckets.set(iso, { salesTotal: summaryZero, invoiceCount: 0 });
  }

  for (const entry of entries) {
    if (!affectsAccountBalance(entry)) continue;
    const bucket = dayBuckets.get(entry.entryDate);
    if (!bucket) continue;
    if (!isSaleLedgerEntry(entry, salesAccountIds)) continue;

    if (entry.kind === "return") {
      const afterReturn = summarySubtract(bucket.salesTotal, summaryDecimal(entry.amount));
      bucket.salesTotal = afterReturn.value > 0n ? afterReturn : summaryZero;
    } else if (entry.kind === "invoice" || entry.kind === "voucher") {
      bucket.salesTotal = summaryAdd(bucket.salesTotal, summaryDecimal(entry.amount));
      if (entry.kind === "invoice") {
        bucket.invoiceCount += 1;
      }
    }
  }

  const weekdayFormatter = new Intl.DateTimeFormat("ar", { weekday: "short", timeZone: "UTC" });

  return orderedDates.map((iso) => {
    const dateObj = new Date(`${iso}T00:00:00Z`);
    const bucket = dayBuckets.get(iso)!;
    return {
      dateIso: iso,
      shortLabel: iso.slice(5).replace("-", "/"),
      weekdayLabel: weekdayFormatter.format(dateObj),
      salesTotal: summaryNumber(bucket.salesTotal),
      invoiceCount: bucket.invoiceCount,
    };
  });
}

function addDaysIso(isoDate: string, days: number): string {
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return isoDate;
  return new Date(parsed + days * 86_400_000).toISOString().slice(0, 10);
}

export function isBackupOverdue(
  lastBackupIso: string | null | undefined,
  referenceDate: Date = new Date(),
  maxDays: number = 7,
): { lastBackupIso: string | null; daysSince: number | null; overdue: boolean } {
  if (!lastBackupIso) {
    return { lastBackupIso: null, daysSince: null, overdue: true };
  }
  const parsed = Date.parse(lastBackupIso);
  if (!Number.isFinite(parsed)) {
    return { lastBackupIso: null, daysSince: null, overdue: true };
  }
  const diffDays = Math.max(0, Math.floor((referenceDate.getTime() - parsed) / 86_400_000));
  return {
    lastBackupIso,
    daysSince: diffDays,
    overdue: diffDays > maxDays,
  };
}

export function computeWorkspaceNotifications(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  warehouses: readonly WarehouseRecord[],
  inventory: readonly InventoryItemRecord[],
  workspace: WorkspaceSettings | null,
  referenceDate: Date = new Date(),
  options: { lastBackupIso?: string | null } = {},
): WorkspaceNotification[] {
  const notifications: WorkspaceNotification[] = [];
  const todayIso = businessToday(workspace?.businessProfile?.timezone, referenceDate);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w.name]));

  // 1. Upcoming / overdue credit invoice due dates & over-credit-limit accounts
  for (const entry of entries) {
    if (!affectsAccountBalance(entry)) continue;
    if (entry.kind !== "invoice" || entry.payment !== "credit") continue;
    const dueIso = entry.dueDate?.trim() || addDaysIso(entry.entryDate, 30);
    const dueMs = Date.parse(`${dueIso}T00:00:00Z`);
    if (!Number.isFinite(dueMs)) continue;
    const daysLeft = Math.round((dueMs - todayMs) / 86_400_000);
    if (daysLeft <= 10) {
      const overdue = daysLeft < 0;
      notifications.push({
        id: `due_${entry.id}`,
        category: "due-invoice",
        severity: overdue || daysLeft <= 2 ? "critical" : "warning",
        title: overdue
          ? `فاتورة آجلة متأخرة السداد (#${entry.entryNumber})`
          : `موعد استحقاق فاتورة قريب (#${entry.entryNumber})`,
        message: `${entry.accountName} · ${formatAmount(entry.amount)} ${entry.currency} · ${
          overdue ? `متأخرة منذ ${Math.abs(daysLeft)} يوم` : daysLeft === 0 ? "تستحق اليوم" : `بعد ${daysLeft} يوم`
        }`,
        dateLabel: dueIso,
        targetType: "invoice",
        targetId: entry.id,
      });
    }
  }

  for (const acc of accounts) {
    if (acc.creditLimit <= 0) continue;
    const s = computeAccountSummary(acc, entries);
    if (compareAccountSummaryBalance(s, acc.creditLimit) > 0) {
      notifications.push({
        id: `limit_${acc.id}`,
        category: "due-invoice",
        severity: "critical",
        title: `تجاوز سقف المديونية: ${acc.name}`,
        message: `الرصيد الحالي ${formatAmount(s.presentation.netBalance)} يتجاوز السقف ${formatAmount(acc.creditLimit)} ${acc.currency}`,
        dateLabel: todayIso,
        targetType: "account",
        targetId: acc.id,
      });
    }
  }

  // 2. Low-stock updates for items below their defined minimum threshold
  for (const item of inventory) {
    if (item.quantityUnverified) continue;
    const threshold = typeof item.minThreshold === "number" ? item.minThreshold : 25;
    if (threshold > 0 && item.quantity < threshold) {
      const whName = warehouseMap.get(item.warehouseId) ?? "مخزن عام";
      notifications.push({
        id: `stock_${item.id}`,
        category: "low-stock",
        severity: item.quantity <= Math.max(5, Math.floor(threshold * 0.5)) ? "critical" : "warning",
        title: `انخفاض مخزون: ${item.name}`,
        message: `المتوفر ${formatQuantity(item.quantity)} من الحد الأدنى ${formatQuantity(threshold)} ${item.unit} · ${whName}`,
        dateLabel: todayIso,
        targetType: "inventory",
        targetId: item.id,
      });
    }
  }

  // 3. Important system messages & backup freshness check
  const backupStatus = isBackupOverdue(options.lastBackupIso, referenceDate, 7);
  if (backupStatus.overdue) {
    notifications.push({
      id: "sys_backup_overdue",
      category: "system",
      severity: "warning",
      title: "النسخة الاحتياطية بحاجة للتحديث",
      message:
        backupStatus.daysSince === null
          ? "لم يتم إنشاء نسخة احتياطية JSON بعد. يُنصح بتنزيل نسخة احتياطية لحماية بياناتك."
          : `مضى ${backupStatus.daysSince} يومًا على آخر نسخة احتياطية (أكثر من 7 أيام).`,
      dateLabel: todayIso,
      targetType: "settings",
    });
  }

  if (workspace && !workspace.whatsappInstantEnabled) {
    notifications.push({
      id: "sys_whatsapp_disabled",
      category: "system",
      severity: "info",
      title: "تنبيهات واتساب التلقائية غير مفعلة",
      message: "فعّل إشعارات واتساب الفورية من الإعدادات لإرسال إشعارات الفواتير تلقائيًا.",
      dateLabel: todayIso,
      targetType: "settings",
    });
  }

  notifications.push({
    id: "sys_cloud_sync",
    category: "system",
    severity: "info",
    title: "قاعدة البيانات المحلية SQLite نشطة ومؤمنة",
    message: `يتم حفظ ${accounts.length} حساب و${entries.filter((e) => affectsAccountBalance(e)).length} قيد مرحّل في قاعدة بيانات SQLite المحلية تلقائيًا.`,
    dateLabel: todayIso,
    targetType: "settings",
  });

  const severityRank: Record<WorkspaceNotification["severity"], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  return notifications.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
}

export function parseQrStockPayload(rawInput: string): ParsedQrStockPayload {
  const raw = String(rawInput ?? "").trim();
  if (!raw) {
    return { raw: "", lookupKey: "" };
  }

  if (raw.startsWith("{") || (raw.includes("=") && (raw.includes(";") || raw.includes("\n")))) {
    const fields = new Map<string, unknown>();
    if (raw.startsWith("{")) {
      try {
        const parsed = parseFinancialJsonPortable(raw) as Record<string, unknown>;
        for (const [key, value] of Object.entries(parsed)) fields.set(key.toLowerCase(), value);
      } catch {
        // Never use a malformed JSON document as a SKU or as a new stock balance.
        return { raw, lookupKey: "", quantity: null, avgCost: null, minThreshold: null };
      }
    } else {
      for (const part of raw.split(/[;\n]+/)) {
        const idx = part.indexOf("=");
        if (idx <= 0) continue;
        const key = part.slice(0, idx).trim().toLowerCase();
        fields.set(key, fields.has(key) ? null : part.slice(idx + 1).trim());
      }
    }
    const text = (key: string) => {
      const value = fields.get(key);
      return typeof value === "string" ? value.trim() : "";
    };
    const number = (...aliases: string[]): number | null | undefined => {
      let result: number | undefined;
      for (const key of aliases) {
        if (!fields.has(key)) continue;
        const rawValue = fields.get(key);
        if (typeof rawValue !== "number" && typeof rawValue !== "string") return null;
        const parsed = formNumber(String(rawValue), 4);
        if (parsed === null || parsed < 0 || (result !== undefined && parsed !== result)) return null;
        result = parsed;
      }
      return result;
    };
    const sku = text("sku") || text("code");
    const name = text("name");
    const unit = text("unit");
    const quantity = number("qty", "quantity");
    const avgCost = number("avgcost", "cost", "price");
    const minThreshold = number("minthreshold", "min");
    return {
      raw,
      lookupKey: sku || name || text("id"),
      ...(sku ? { sku } : {}),
      ...(name ? { name } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(unit ? { unit } : {}),
      ...(avgCost !== undefined ? { avgCost } : {}),
      ...(minThreshold !== undefined ? { minThreshold } : {}),
    };
  }

  const cleaned = raw.replace(/^(sku:|item:|product:)/i, "").trim();
  return {
    raw,
    lookupKey: cleaned,
    sku: /^[a-zA-Z0-9_-]{3,32}$/.test(cleaned) ? cleaned : undefined,
    name: /^[a-zA-Z0-9_-]{3,32}$/.test(cleaned) ? undefined : cleaned,
  };
}

export function inferExpenseCategory(
  description: string,
  accountName: string = "",
  accountCategory?: AccountCategory,
): ExpenseCategory {
  const haystack = normalizeArabicSearch(`${description} ${accountName}`);
  if (/راتب|رواتب|اجور|مكاف|حوافز|موظف/.test(haystack) || accountCategory === "employees") {
    return "رواتب وأجور";
  }
  if (/شحن|توصيل|نقل|بوليصة|جمرك|تخليص|لوجست|سيارة|سائق/.test(haystack)) {
    return "شحن ونقل";
  }
  if (/صيانة|كهرباء|ماء|مياه|انترنت|نت|اتصال|طاقة|وقود|ديزل|بنزين/.test(haystack)) {
    return "صيانة ومرافق";
  }
  if (/ايجار|إيجار|مستودع|مكتب|معرض|عقد/.test(haystack)) {
    return "إيجار ومقر";
  }
  if (/اعلان|تسويق|حملة|تصميم|مطبوع|دعاية|سوشيال/.test(haystack)) {
    return "تسويق ومبيعات";
  }
  if (/محل|تشغيل|قرطاسية|تغليف|اكواب|مستلزمات|ضيافة|نظافة/.test(haystack) || accountCategory === "shop") {
    return "مصروفات تشغيلية";
  }
  if (
    /فاتورة|توريد|بضاعة|صنف|حبة|كيلو|كرتون|ابجورة|توصيلة|بطارية|فواحة|مكينة|عازل|فرامة|شراء|مشتريات/.test(
      haystack,
    ) ||
    accountCategory === "purchases"
  ) {
    return "مشتريات بضائع";
  }
  return "أخرى";
}

export function normalizeExpenseCategory(raw?: string): ExpenseCategory | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if ((EXPENSE_CATEGORIES as readonly string[]).includes(trimmed)) {
    return trimmed as ExpenseCategory;
  }
  return null;
}

export type SupplierPerformanceMetric = {
  accountId: string;
  name: string;
  totalSpend: number;
  orderCount: number;
  avgOrderCost: number;
  avgDeliveryDays: number;
  onTimeScore: number;
};

export function computeSupplierPerformance(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
): SupplierPerformanceMetric[] {
  const supplierAccounts = accounts.filter((a) => a.category === "purchases");
  const results: SupplierPerformanceMetric[] = [];

  for (const supplier of supplierAccounts) {
    const supplierEntries = getEntriesForAccount(entries, supplier.id)
      .filter((e) => {
        if (e.deleted || (e.postingStatus !== undefined && e.postingStatus !== "posted" && e.postingStatus !== "reversed")) return false;
        if (isUnknownCurrency(e.currency)) return false;
        return e.accountId === supplier.id || e.counterpartAccountId === supplier.id;
      })
      .sort((a, b) => a.entryDate.localeCompare(b.entryDate));

    const purchaseDocs = supplierEntries.filter(
      (e) =>
        (e.kind === "invoice" && affectsAccountBalance(e)) ||
        e.kind === "order" ||
        (e.kind === "voucher" && e.direction === "credit" && affectsAccountBalance(e)),
    );

    const totalSpendFromDocs = purchaseDocs.reduce((sum, e) => addMoney(sum, mulMoney(e.amount, reportExchangeRate(e), 2)), 0);
    const totalSpend =
      totalSpendFromDocs > 0 ? totalSpendFromDocs : supplier.openingDirection === "credit" ? supplier.openingBalance : 0;
    const orderCount = Math.max(purchaseDocs.length, totalSpend > 0 ? 1 : 0);
    if (totalSpend <= 0 && orderCount === 0) continue;

    const avgOrderCost = orderCount > 0 ? divMoney(totalSpend, orderCount, 2) : 0;

    const explicitDelivery = purchaseDocs
      .map((e) => e.deliveryDays)
      .filter((d): d is number => typeof d === "number" && Number.isFinite(d) && d >= 0);

    let avgDeliveryDays = 3;
    if (explicitDelivery.length > 0) {
      avgDeliveryDays =
        Math.round((explicitDelivery.reduce((s, d) => s + d, 0) / explicitDelivery.length) * 10) / 10;
    } else if (purchaseDocs.length >= 2) {
      const gaps: number[] = [];
      for (let i = 1; i < purchaseDocs.length; i += 1) {
        const prev = Date.parse(`${purchaseDocs[i - 1].entryDate}T00:00:00Z`);
        const cur = Date.parse(`${purchaseDocs[i].entryDate}T00:00:00Z`);
        if (Number.isFinite(prev) && Number.isFinite(cur)) {
          gaps.push(Math.min(14, Math.max(1, Math.round(Math.abs(cur - prev) / 86_400_000))));
        }
      }
      if (gaps.length > 0) {
        avgDeliveryDays = Math.round((gaps.reduce((s, g) => s + g, 0) / gaps.length) * 10) / 10;
      }
    } else {
      // Deterministic baseline when only opening balance / single cash supplier record exists
      avgDeliveryDays = supplier.isCashAccount ? 1.5 : 3 + (supplier.codeNumber % 4);
    }

    const onTimeScore = Math.max(35, Math.min(99, Math.round(100 - avgDeliveryDays * 6)));

    results.push({
      accountId: supplier.id,
      name: supplier.name,
      totalSpend,
      orderCount,
      avgOrderCost,
      avgDeliveryDays,
      onTimeScore,
    });
  }

  return results.sort((a, b) => b.totalSpend - a.totalSpend).slice(0, 6);
}

export type ExpenseTrendRange = "month" | "quarter" | "all";

export type ExpenseCategorySlice = {
  category: ExpenseCategory;
  total: number;
  count: number;
  percentage: number;
  color: string;
};

const EXPENSE_PALETTE: Record<ExpenseCategory, string> = {
  "مشتريات بضائع": "#0b5ca8",
  "مصروفات تشغيلية": "#f39a16",
  "شحن ونقل": "#0d9488",
  "رواتب وأجور": "#6366f1",
  "صيانة ومرافق": "#e11d48",
  "تسويق ومبيعات": "#0284c7",
  "إيجار ومقر": "#7c3aed",
  "أخرى": "#64748b",
};

export function computeExpenseTrendsByCategory(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  range: ExpenseTrendRange = "month",
  referenceDate: Date = new Date(),
  timeZone?: string,
): {
  totalSpend: number;
  entryCount: number;
  slices: ExpenseCategorySlice[];
} {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const today = businessToday(timeZone, referenceDate);
  const cutoffIso = range === "month" ? addDaysIso(today, -30)
    : range === "quarter" ? addDaysIso(today, -90) : "";

  const bucketMap = new Map<ExpenseCategory, { total: number; count: number }>();
  let totalSpend = 0;
  let entryCount = 0;

  for (const entry of entries) {
    if (!affectsAccountBalance(entry) || entry.kind === "return") continue;
    if (cutoffIso && entry.entryDate < cutoffIso) continue;

    const account = accountMap.get(entry.accountId);
    const isExpenseOrPurchase =
      account?.category === "purchases" ||
      account?.category === "shop" ||
      account?.category === "employees" ||
      (entry.kind === "invoice" && entry.direction === "credit") ||
      Boolean(entry.expenseCategory);

    if (!isExpenseOrPurchase) continue;

    const category =
      normalizeExpenseCategory(entry.expenseCategory) ??
      inferExpenseCategory(entry.details, entry.accountName, account?.category);
    const amount = mulMoney(entry.amount, reportExchangeRate(entry), 2);
    if (amount <= 0) continue;

    const current = bucketMap.get(category) ?? { total: 0, count: 0 };
    current.total = addMoney(current.total, amount);
    current.count += 1;
    bucketMap.set(category, current);
    totalSpend = addMoney(totalSpend, amount);
    entryCount += 1;
  }

  const slices: ExpenseCategorySlice[] = Array.from(bucketMap.entries())
    .map(([category, data]) => ({
      category,
      total: data.total,
      count: data.count,
      percentage: totalSpend > 0 ? Math.round((data.total / totalSpend) * 1000) / 10 : 0,
      color: EXPENSE_PALETTE[category] ?? "#0b5ca8",
    }))
    .sort((a, b) => b.total - a.total);

  return {
    totalSpend,
    entryCount,
    slices,
  };
}

export function normalizeWhatsAppPhone(raw: string | undefined | null): string {
  if (!raw) return "";
  const asciiDigits = String(raw)
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[^0-9]/g, "");
  if (asciiDigits.startsWith("00")) {
    return asciiDigits.slice(2);
  }
  return asciiDigits;
}

export function buildWhatsAppMessageUrl(
  phone: string | undefined | null,
  message: string,
): string {
  const digits = normalizeWhatsAppPhone(phone);
  const encodedText = encodeURIComponent(message);
  if (digits.length >= 7) {
    return `https://wa.me/${digits}?text=${encodedText}`;
  }
  return `https://wa.me/?text=${encodedText}`;
}

const AR_ONES = [
  "",
  "واحد",
  "اثنان",
  "ثلاثة",
  "أربعة",
  "خمسة",
  "ستة",
  "سبعة",
  "ثمانية",
  "تسعة",
  "عشرة",
  "أحد عشر",
  "اثنا عشر",
  "ثلاثة عشر",
  "أربعة عشر",
  "خمسة عشر",
  "ستة عشر",
  "سبعة عشر",
  "ثمانية عشر",
  "تسعة عشر",
];

const AR_TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const AR_HUNDREDS = [
  "",
  "مائة",
  "مائتان",
  "ثلاثمائة",
  "أربعمائة",
  "خمسمائة",
  "ستمائة",
  "سبعمائة",
  "ثمانمائة",
  "تسعمائة",
];

function arabicThreeDigits(n: number): string {
  const clean = Math.trunc(n) % 1000;
  if (clean === 0) return "";
  const hundreds = Math.floor(clean / 100);
  const rest = clean % 100;
  const parts: string[] = [];
  if (hundreds > 0) parts.push(AR_HUNDREDS[hundreds]);
  if (rest > 0) {
    if (rest < 20) {
      parts.push(AR_ONES[rest]);
    } else {
      const ones = rest % 10;
      const tens = Math.floor(rest / 10);
      if (ones > 0) {
        parts.push(`${AR_ONES[ones]} و${AR_TENS[tens]}`);
      } else {
        parts.push(AR_TENS[tens]);
      }
    }
  }
  return parts.join(" و");
}

function integerToArabicWords(n: number): string {
  const num = Math.trunc(Math.abs(n));
  if (num === 0) return "صفر";

  const scales: { divisor: number; singular: string; dual: string; plural: string; accSingular: string }[] = [
    { divisor: 1_000_000_000, singular: "مليار", dual: "ملياران", plural: "مليارات", accSingular: "مليارًا" },
    { divisor: 1_000_000, singular: "مليون", dual: "مليونان", plural: "ملايين", accSingular: "مليونًا" },
    { divisor: 1_000, singular: "ألف", dual: "ألفان", plural: "آلاف", accSingular: "ألفًا" },
  ];

  let rem = num;
  const parts: string[] = [];

  for (const scale of scales) {
    const group = Math.floor(rem / scale.divisor);
    rem %= scale.divisor;
    if (group === 0) continue;
    if (group === 1) parts.push(scale.singular);
    else if (group === 2) parts.push(scale.dual);
    else if (group >= 3 && group <= 10) parts.push(`${arabicThreeDigits(group)} ${scale.plural}`);
    else parts.push(`${arabicThreeDigits(group)} ${scale.accSingular}`);
  }

  if (rem > 0) {
    parts.push(arabicThreeDigits(rem));
  }
  return parts.join(" و");
}

export function amountToArabicWords(amount: number, currency = "ريال"): string {
  const safe = Number.isFinite(amount) ? Math.abs(amount) : 0;
  const rounded = Math.round(safe * 100) / 100;
  const intPart = Math.trunc(rounded);
  const fracPart = Math.round((rounded - intPart) * 100);
  const currencyLabel = currency?.trim() || "ريال";
  const mainText = `${integerToArabicWords(intPart)} ${currencyLabel}`;
  if (fracPart > 0) {
    const subUnit = currencyLabel === "دولار" || currencyLabel === "يورو" ? "سنت" : "فلس";
    return `${mainText} و${integerToArabicWords(fracPart)} ${subUnit} فقط لا غير`;
  }
  return `${mainText} فقط لا غير`;
}

export function formatSignedSmartBalance(debitMinusCredit: number): string {
  const safe = Number.isFinite(debitMinusCredit) ? debitMinusCredit : 0;
  if (Math.abs(safe) < 0.005) return "0";
  const formatted = formatAmount(Math.abs(safe));
  return safe < 0 ? `${formatted}-` : formatted;
}

export type AccountGroupSummaryRow = {
  id: number;
  legacyId: number;
  name: string;
  category: AccountCategory;
  currency: string;
  debitTotal: number;
  creditTotal: number;
  /** debitTotal - creditTotal: positive = عليه (receivable), negative = له (payable) */
  netDebitMinusCredit: number;
  accountCount: number;
};

export function computeAccountGroupsSummary(
  groups: readonly AccountGroupRecord[],
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  currencyByGroupId: Record<number, string> = {},
  defaultCurrency: string = "ريال",
): AccountGroupSummaryRow[] {
  const byGroupId = new Map<
    number,
    {
      group: AccountGroupRecord;
      currency: string;
      debitTotal: number;
      creditTotal: number;
      accountIds: Set<string>;
    }
  >();

  for (const g of groups) {
    const chosenCurrency = currencyByGroupId[g.id] ?? (g.currencyCode || defaultCurrency || "ريال");
    byGroupId.set(g.id, {
      group: g,
      currency: chosenCurrency,
      debitTotal: 0,
      creditTotal: 0,
      accountIds: new Set(),
    });
  }

  const accToGroup = new Map<string, number>();
  for (const acc of accounts) {
    if (!acc.groupId) continue;
    const target = byGroupId.get(acc.groupId);
    if (!target) continue;
    accToGroup.set(acc.id, acc.groupId);
    target.accountIds.add(acc.id);
    if (acc.openingBalance > 0 && (target.currency === "الكل" || acc.currency === target.currency)) {
      const opening = roundMoney(acc.openingBalance, 2);
      if (acc.openingDirection === "credit") target.creditTotal = addMoney(target.creditTotal, opening);
      else target.debitTotal = addMoney(target.debitTotal, opening);
    }
  }

  for (const entry of entries) {
    if (entry.deleted || !affectsAccountBalance(entry)) continue;
    if(entry.journalLines?.length){
      for(const id of new Set(entry.journalLines.map(l=>l.accountId))){
        const groupId=accToGroup.get(id);if(!groupId)continue;
        const target=byGroupId.get(groupId);if(!target||(target.currency!=="الكل"&&entry.currency!==target.currency))continue;
        const amounts=journalAmounts(entry,id)!;
        target.debitTotal=addMoney(target.debitTotal,amounts.debit);
        target.creditTotal=addMoney(target.creditTotal,amounts.credit);
      }
      continue;
    }
    const gId = accToGroup.get(entry.accountId);
    if (!gId) continue;
    const bucket = byGroupId.get(gId);
    if (!bucket) continue;
    if (bucket.currency !== "الكل" && entry.currency !== bucket.currency) continue;
    const historical = legacyRegisterAmounts(entry,entry.accountId);
    if (historical) {
      bucket.debitTotal = addMoney(bucket.debitTotal,historical.debit);
      bucket.creditTotal = addMoney(bucket.creditTotal,historical.credit);
      continue;
    }
    const hasExplicitSides = entry.rawDain !== undefined || entry.rawMadin !== undefined;
    if (hasExplicitSides && entry.settledOnReceipt) {
      bucket.debitTotal = addMoney(bucket.debitTotal, entry.amount);
      bucket.creditTotal = addMoney(bucket.creditTotal, entry.amount);
    } else if (hasExplicitSides) {
      bucket.debitTotal = addMoney(
        bucket.debitTotal,
        entry.rawDain ?? (entry.direction === "debit" ? entry.amount : 0),
      );
      bucket.creditTotal = addMoney(
        bucket.creditTotal,
        entry.rawMadin ?? (entry.direction === "credit" ? entry.amount : 0),
      );
    } else if (entry.direction === "credit") {
      bucket.creditTotal = addMoney(bucket.creditTotal, entry.amount);
    } else {
      bucket.debitTotal = addMoney(bucket.debitTotal, entry.amount);
    }
  }

  return Array.from(byGroupId.values())
    .sort((a, b) => (a.group.legacyId ?? a.group.sortOrder ?? a.group.id) - (b.group.legacyId ?? b.group.sortOrder ?? b.group.id))
    .map((item) => ({
      id: item.group.id,
      legacyId: item.group.legacyId ?? item.group.id,
      name: item.group.name,
      category: item.group.category,
      currency: item.currency,
      debitTotal: item.debitTotal,
      creditTotal: item.creditTotal,
      netDebitMinusCredit: subMoney(item.debitTotal, item.creditTotal),
      accountCount: item.accountIds.size,
    }));
}

export type TrialBalanceReport = {
  currency: string;
  totalDebitAccounts: number;
  totalCreditAccounts: number;
  cashTotal: number;
  netBalance: number;
  resultLabel: "فائض" | "عجز" | "متزن";
  liquidityRatioPercent: number;
  salesTotal: number;
  purchasesTotal: number;
  inventoryValue: number;
  inventoryValueUnavailable?: true;
  netProfit: number;
  netProfitUnavailable?: true;
};

export function computeTrialBalanceReport(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  inventory: readonly InventoryItemRecord[],
  _cashboxes: readonly CashboxRecord[] = [],
  options: { currency?: string; fromDate?: string; toDate?: string } = {},
): TrialBalanceReport {
  const round2 = (v: number) => roundMoney(v, 2);
  const currency = options.currency || "ريال";
  const fromDate = options.fromDate || "";
  const toDate = options.toDate || "";

  const accNets = new Map<string, number>();
  for (const acc of accounts) {
    let init = 0;
    if (!isUnknownCurrency(acc.currency) && acc.openingBalance > 0 && (currency === "الكل" || acc.currency === currency)) {
      const opening = roundMoney(acc.openingBalance, 2);
      init = acc.openingDirection === "credit" ? -opening : opening;
    }
    accNets.set(acc.id, init);
  }

  let cashIn = 0;
  let cashOut = 0;
  let salesTotal = 0;
  let purchasesTotal = 0;
  let stockGrossProfit=0;
  let hasStock=false;
  let hasLegacyInvoices=false;
  const cashIds=new Set(accounts.filter(a=>a.isCashAccount).map(a=>a.id));

  // A counted opening establishes an asset. Only the separate variance leg
  // affects income, once on the physical count date.
  for (const account of accounts) {
    if (isUnknownCurrency(account.currency) || currency !== "الكل" && account.currency !== currency) continue;
    if (account.inventoryMovements?.some(movement => !toDate || movement.entryDate <= toDate)) hasStock = true;
    for (const count of account.stockCountVariances ?? []) {
      if ((fromDate && count.entryDate < fromDate) || (toDate && count.entryDate > toDate)) continue;
      stockGrossProfit = subMoney(stockGrossProfit, fromMinorUnits(count.varianceMinor));
    }
  }

  for (const e of entries) {
    if (e.deleted || !affectsAccountBalance(e)) continue;
    if (currency !== "الكل" && e.currency !== currency) continue;
    if (toDate && e.entryDate > toDate) continue;

    const isBeforePeriod = Boolean(fromDate && e.entryDate < fromDate);
    if(e.journalLines?.length){
      for(const id of new Set(e.journalLines.map(l=>l.accountId))){
        const a=journalAmounts(e,id)!;
        accNets.set(id,addMoney(accNets.get(id)??0,subMoney(a.debit,a.credit)));
        if(cashIds.has(id)){cashIn=addMoney(cashIn,a.debit);cashOut=addMoney(cashOut,a.credit);}
      }
      if(!isBeforePeriod&&e.stockPosting){
        hasStock=true;
        const sign=e.kind==="return"?-1:1,net=e.netBeforeTax??e.amount;
        if(e.stockSale){
          salesTotal=addMoney(salesTotal,sign*net);
          stockGrossProfit=addMoney(stockGrossProfit,sign*subMoney(net,fromMinorUnits(e.stockCostMinor ?? 0)));
        }else purchasesTotal=addMoney(purchasesTotal,sign*net);
      }else if(!isBeforePeriod&&(e.kind==="invoice"||e.kind==="return")){
        hasLegacyInvoices=true;
        const sale=(e.kind==="invoice"&&e.direction==="debit")||(e.kind==="return"&&e.direction==="credit");
        const sign=e.kind==="return"?-1:1;
        if(sale)salesTotal=addMoney(salesTotal,sign*e.amount);
        else purchasesTotal=addMoney(purchasesTotal,sign*e.amount);
      }
      continue;
    }

    const hasExplicitSides = e.rawDain !== undefined || e.rawMadin !== undefined;
    const dVal = hasExplicitSides
      ? e.settledOnReceipt
        ? 0
        : roundMoney(e.rawDain ?? (e.direction === "debit" ? e.amount : 0), 2)
      : e.settledOnReceipt
        ? 0
        : e.direction === "debit"
          ? roundMoney(e.amount, 2)
          : 0;
    const cVal = hasExplicitSides
      ? e.settledOnReceipt
        ? 0
        : roundMoney(e.rawMadin ?? (e.direction === "credit" ? e.amount : 0), 2)
      : e.settledOnReceipt
        ? 0
        : e.direction === "credit"
          ? roundMoney(e.amount, 2)
          : 0;

    // Account balances & cumulative cash include prior periods up to toDate
    const historical = legacyRegisterAmounts(e,e.accountId);
    accNets.set(e.accountId, addMoney(accNets.get(e.accountId) ?? 0, historical ? subMoney(historical.debit,historical.credit) : subMoney(dVal, cVal)));

    // Cashbox inflows/outflows: only genuine cash vouchers, cash-settled invoices/returns, or entries linked to a cashbox
    const affectsCashbox =
      (e.payment === "cash" || e.settledOnReceipt) &&
      (e.kind === "voucher" || e.kind === "invoice" || e.kind === "return" || e.cashboxId !== undefined);
    if (affectsCashbox) {
      if (e.kind === "voucher" || e.kind === "transfer" || e.kind === "simple-entry") {
        if (e.direction === "credit") cashIn = addMoney(cashIn, e.amount);
        else cashOut = addMoney(cashOut, e.amount);
      } else {
        const isInflow =
          e.docType !== undefined && e.docType !== null
            ? [2, 7, 5].includes(Number(e.docType))
            : e.direction === "debit";
        if (isInflow) cashIn = addMoney(cashIn, e.amount);
        else cashOut = addMoney(cashOut, e.amount);
      }
    }

    // Source-linked Web postings already contain signed revenue and cost.
    // A reversal mirrors those amounts. Its changed direction does not turn
    // a cancelled sale into a new purchase or make VAT part of the profit.
    if (e.statementPosting && (e.kind === "invoice" || e.kind === "return")) {
      hasStock = true;
      if (isBeforePeriod) continue;
      const posting = e.statementPosting;
      const revenue = fromMinorUnits(posting.revenueMinor);
      const cost = fromMinorUnits(posting.costMinor);
      const expenses = addMoney(fromMinorUnits(posting.purchaseExpenseMinor), fromMinorUnits(posting.varianceMinor));
      // COGS cancels the inventory issue on a sale. The remaining signed
      // change is purchases net of returns and their recorded cost variance.
      const receipts = addMoney(fromMinorUnits(posting.inventoryMinor ?? 0), cost);
      salesTotal = addMoney(salesTotal, revenue);
      purchasesTotal = addMoney(purchasesTotal, addMoney(receipts, expenses));
      stockGrossProfit = addMoney(stockGrossProfit, subMoney(subMoney(revenue, cost), expenses));
      continue;
    }

    // Period P&L activity (sales & purchases strictly within [fromDate, toDate])
    if (isBeforePeriod) continue;
    if(e.kind==="invoice"||e.kind==="return")hasLegacyInvoices=true;
    if (e.kind === "invoice") {
      const dt = e.docType !== undefined && e.docType !== null ? Number(e.docType) : null;
      const lbl = e.typeLabel || "";
      const isSale =
        dt !== null
          ? dt === 2 || dt === 7
          : lbl.includes("بيع") || (!lbl.includes("شراء") && !lbl.includes("مشتريات") && e.direction === "debit");
      if (isSale) salesTotal = addMoney(salesTotal, e.amount);
      else purchasesTotal = addMoney(purchasesTotal, e.amount);
    } else if (e.kind === "return") {
      const dt = e.docType !== undefined && e.docType !== null ? Number(e.docType) : null;
      const lbl = e.typeLabel || "";
      const isSaleReturn =
        dt !== null
          ? dt === 4
          : lbl.includes("مبيعات") || (!lbl.includes("مشتريات") && e.direction === "credit");
      if (isSaleReturn) salesTotal = subMoney(salesTotal, e.amount);
      else purchasesTotal = subMoney(purchasesTotal, e.amount);
    }
  }

  let totalDebitAccounts = 0;
  let totalCreditAccounts = 0;
  for (const net of accNets.values()) {
    if (net > 0.005) totalDebitAccounts = addMoney(totalDebitAccounts, net);
    else if (net < -0.005) totalCreditAccounts = addMoney(totalCreditAccounts, Math.abs(net));
  }

  const scopedInventory = inventory.filter(item => {
    const code = (item.currencyCode ?? "ريال").trim();
    return !isUnknownCurrency(code) && (currency === "الكل" || code === currency);
  });
  const dated = toDate ? datedInventoryValue(accounts, entries, scopedInventory, currency, toDate) : undefined;
  let inventoryValue = dated ?? 0;
  let unavailable = dated === null;
  if (!toDate) {
    for (const item of scopedInventory) {
      if (item.carryingValueUnavailable && !item.costUnverified && !item.quantityUnverified) {
        unavailable = true;
        break;
      }
      if (item.costUnverified || item.carryingValueMinor !== undefined && !item.quantityUnverified) {
        inventoryValue = addMoney(inventoryValue, approvedInventoryValue(item));
        continue;
      }
      const qty = item.quantityUnverified ? (item.computedQuantity ?? 0) : item.quantity;
      if (item.avgCost > 0 && (qty > 0 || qty < 0 && !item.quantityUnverified)) {
        inventoryValue = addMoney(inventoryValue, mulMoney(qty, item.avgCost, 2));
      }
    }
  }

  const cashTotal = subMoney(cashIn, cashOut);
  const netBalance = subMoney(totalDebitAccounts, totalCreditAccounts);
  const liquidityRatioPercent =
    totalCreditAccounts > 0 ? Math.round((Math.max(0, cashTotal) / totalCreditAccounts) * 1000) / 10 : 0;
  const netProfit = hasStock && !hasLegacyInvoices ? stockGrossProfit : subMoney(addMoney(salesTotal, inventoryValue), purchasesTotal);

  return {
    currency,
    totalDebitAccounts: round2(totalDebitAccounts),
    totalCreditAccounts: round2(totalCreditAccounts),
    cashTotal,
    netBalance,
    resultLabel: Math.abs(netBalance) < 0.005 ? "متزن" : netBalance >= 0 ? "فائض" : "عجز",
    liquidityRatioPercent,
    salesTotal: round2(salesTotal),
    purchasesTotal: round2(purchasesTotal),
    inventoryValue: round2(inventoryValue),
    ...(unavailable ? {inventoryValueUnavailable: true as const} : {}),
    netProfit,
    ...(unavailable && (!hasStock || hasLegacyInvoices) ? {netProfitUnavailable: true as const} : {}),
  };
}

export function collectActiveCurrencies(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  inventory: readonly InventoryItemRecord[],
  preferredCurrencies: readonly string[] = [],
): string[] {
  const set = new Set<string>();
  for (const c of preferredCurrencies) {
    const clean = c.trim();
    if (clean && clean !== "الكل") set.add(clean);
  }
  for (const acc of accounts) {
    if (acc.openingBalance > 0 && acc.currency) set.add(acc.currency);
  }
  for (const e of entries) {
    if (!e.deleted && e.currency) set.add(e.currency);
  }
  for (const i of inventory) {
    const qty = i.quantityUnverified ? (i.computedQuantity ?? 0) : i.quantity;
    if (Math.abs(qty) > 0.0001 && i.currencyCode) set.add(i.currencyCode);
  }
  if (set.size === 0) set.add("ريال");
  return [...set];
}

export function computeTrialBalanceByCurrency(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  inventory: readonly InventoryItemRecord[],
  cashboxes: readonly CashboxRecord[] = [],
  options: { currencies?: readonly string[]; fromDate?: string; toDate?: string } = {},
): TrialBalanceReport[] {
  const currencies = collectActiveCurrencies(accounts, entries, inventory, options.currencies);
  return currencies
    .map((curr) =>
      computeTrialBalanceReport(accounts, entries, inventory, cashboxes, {
        currency: curr,
        fromDate: options.fromDate,
        toDate: options.toDate,
      }),
    )
    .filter(
      (r, idx) =>
        idx === 0 ||
        r.totalDebitAccounts !== 0 ||
        r.totalCreditAccounts !== 0 ||
        r.cashTotal !== 0 ||
        r.salesTotal !== 0 ||
        r.purchasesTotal !== 0 ||
        r.inventoryValueUnavailable || r.inventoryValue !== 0,
    );
}

export function computeCategoryTotalsByCurrency(
  accounts: readonly AccountRecord[],
  entries: readonly LedgerEntryRecord[],
  preferredCurrencies: readonly string[] = [],
  dateRange?: { fromDate?: string; toDate?: string },
): Array<{ currency: string; totals: ReturnType<typeof computeCategoryTotals> }> {
  const currencies = collectActiveCurrencies(accounts, entries, [], preferredCurrencies);
  return currencies
    .map((curr) => ({
      currency: curr,
      totals: computeCategoryTotals(accounts, entries, curr, dateRange),
    }))
    .filter(
      (row, idx) =>
        idx === 0 ||
        Object.values(row.totals).some((b) => b.debitTotal !== 0 || b.creditTotal !== 0),
    );
}

