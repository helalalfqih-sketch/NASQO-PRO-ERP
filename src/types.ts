export const CURRENCIES = ["ريال"] as const;
export type CurrencyCode = string;

export type CurrencyRecord = {
  id: number;
  code: string;
  name: string;
  symbol: string;
  ratePrimary: number;
  rateSecondary: number;
  nameSecondary: string;
  legacyId?: number;
};

export const ACCOUNT_CATEGORIES = [
  "purchases",
  "sales",
  "clients",
  "employees",
  "transfers",
  "shop",
] as const;
export type AccountCategory = (typeof ACCOUNT_CATEGORIES)[number];

export const LEDGER_KINDS = [
  "voucher",
  "invoice",
  "return",
  "quote",
  "order",
  "transfer",
  "currency",
  "simple-entry",
  "opening",
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

export const EXPENSE_CATEGORIES = [
  "مشتريات بضائع",
  "مصروفات تشغيلية",
  "شحن ونقل",
  "رواتب وأجور",
  "صيانة ومرافق",
  "تسويق ومبيعات",
  "إيجار ومقر",
  "أخرى",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SCHEMA_LIMITS = {
  ownerIdMax: 128,
  companyNameMax: 100,
  phoneMax: 32,
  accountNameMax: 100,
  accountNoteMax: 300,
  ledgerDetailsMax: 600,
  documentNumberMax: 64,
  typeLabelMax: 60,
  entryDateMax: 40,
  expenseCategoryMax: 60,
  warehouseNameMax: 100,
  warehouseDetailsMax: 300,
  inventoryNameMax: 120,
  inventoryUnitMax: 32,
  itemClassificationMax: 80,
  skuMax: 64,
} as const;

export type CatalogDictionaries = {
  units: string[];
  classifications: string[];
};

export type StockTransferLineInput = {
  inventoryItemId: string;
  itemName?: string;
  quantity: number;
  unit?: string;
  unitNum?: 1 | 2 | 3;
  details?: string;
  expiryDate?: string;
};

export type StockTransferRecord = {
  id: string | number;
  fromWarehouseId: string;
  fromWarehouseName?: string;
  toWarehouseId: string;
  toWarehouseName?: string;
  transferDate: string;
  details: string;
  lines: Array<StockTransferLineInput & { postedBaseUnits?: number; postedCostMinor?: number }>;
  sourceOrigin?: "native" | "legacy";
};

export type InventoryStockOperationInput = {
  operationKind: "opening-stock" | "stock-adjustment" | "reconciliation";
  itemId: string;
  warehouseId: string;
  quantity: number;
  mode?: "delta" | "set";
  unitNum?: 1 | 2 | 3;
  unitCost?: number;
  currency?: CurrencyCode;
  exchangeRate?: number;
  entryDate?: string;
  details?: string;
  idempotencyKey?: string;
};

export type OpeningStockImportRow = {
  rowNumber: number;
  warehouseName: string;
  warehouseId?: string;
  itemId?: string;
  sku?: string;
  itemName: string;
  unit?: string;
  unitNum?: 1 | 2 | 3;
  quantity: number;
  unitCost: number;
  currencyCode: string;
  entryDate?: string;
};

export type CashierSettings = {
  warehouseId: string; cashboxId: number | null; accountId: string; currency: CurrencyCode; quickItemIds: string[];
};

export type ReferenceDefaults = {
  warehouseId: string; accountId: string;
  systemCashboxes: Record<string, number>; accountCashboxes: Record<string, number>; groupCashboxes: Record<string, number>;
};

export type WorkspaceSettings = {
  settingsRecovery?: "blocked" | "preferences";
  businessProfile?: import("./utils/businessSetup.ts").BusinessProfile;
  userPreferences?: import("./utils/businessSetup.ts").UserPreferences;
  referenceDefaults?: ReferenceDefaults;
  cashierSettings?: CashierSettings;
  catalogDictionaries?: CatalogDictionaries;
  /** Identity of immutable imported evidence; never a mutable company setting. */
  legacySourceSha?: string;
  id: string;
  ownerId: string;
  companyName: string;
  defaultCurrency: CurrencyCode;
  whatsappProvider: "nasqo" | "external";
  whatsappInstantEnabled: boolean;
  whatsappPhone: string;
  /** Optional fiscal period lock date (YYYY-MM-DD); posting or reversing on/before this date is rejected */
  closedUntilDate?: string;
};

export type AccountGroupRecord = {
  id: number;
  name: string;
  category: AccountCategory;
  currencyCode: CurrencyCode;
  hasBill?: boolean;
  isEmployee?: boolean;
  sortOrder: number;
  legacyId?: number;
};

export type StatementLeg = { role: string | null; debitMinor: number; creditMinor: number };

/** Read-only Web journal projection. Signed minor units, each in its document currency. */
export type StatementPosting = {
  /** Preserve posting order for cent allocation only when translation is needed. */
  foreignLegs?: StatementLeg[];
  revenueMinor: number;
  costMinor: number;
  purchaseExpenseMinor: number;
  varianceMinor: number;
  taxCreditMinor: number;
};

export type AccountRecord = {
  /** Stock counts post directly to the journal without a ledger document. */
  stockCountVariances?: { entryDate: string; exchangeRate: number; convertedVarianceMinor?: number; varianceMinor: number }[];
  id: string;
  ownerId: string;
  groupId?: number;
  name: string;
  category: AccountCategory;
  phone: string;
  creditLimit: number;
  currency: CurrencyCode;
  isCashAccount: boolean;
  accountImage: "1" | "2" | "3";
  sortOrder: number;
  settlement: boolean;
  documentNumberRequired: boolean;
  messageMethod: "sms" | "whatsapp";
  sendMode: "auto" | "confirm" | "never";
  note: string;
  openingBalance: number;
  openingDirection: "debit" | "credit";
  codeNumber: number;
  /** stable reference to the legacy SQLite source row (`<sha12>:<table>:<id>`) */
  legacyRef?: string;
};

export type CashboxRecord = {
  accountId?: string;
  id: number;
  name: string;
  details: string;
  currencyCode: CurrencyCode;
  state?: number;
  boxType?: number;
  sortOrder?: number;
  isActive?: boolean;
  legacyId?: number;
};

export type InvoiceLineInput = {
  lineKind?: "item" | "free";
  inventoryItemId?: string;
  warehouseId?: string;
  itemName: string;
  unit?: string;
  unitNum?: 1 | 2 | 3 | number;
  quantity: number;
  price: number;
  total: number;
  discount?: number;
  bonus?: number;
  details?: string;
  expiryDate?: string;
  /** Snapshot of Weighted Average Cost (WAC) per base unit at the time of posting */
  unitCostAtSale?: number;
  legacyId?: number;
};

export type LedgerEntryRecord = {
  id: string;
  ownerId: string;
  accountId: string;
  accountName: string;
  counterpartAccountId: string;
  counterpartAccountName: string;
  cashboxId?: number;
  kind: LedgerKind;
  typeLabel: string;
  payment: "cash" | "credit" | "balance";
  direction: "debit" | "credit";
  amount: number;
  rawDain?: number;
  rawMadin?: number;
  settledOnReceipt?: boolean;
  currency: CurrencyCode;
  exchangeRate: number;
  legacyCurrencyId?: number | null;
  sourceExchangeRate?: number | null;
  taxAmount?: number;
  discount?: number;
  /** Source metadata only; never subtracted again from the stored amount. */
  headerDiscount?: number;
  sourceReference?: string;
  details: string;
  documentNumber: string;
  warehouseId: string;
  warehouseName: string;
  invoiceContent: "items" | "free" | "none";
  entryNumber: number;
  deleted: boolean;
  entryDate: string;
  dueDate?: string;
  expenseCategory?: string;
  deliveryDays?: number;
  sourceOrigin?: "native" | "smartpro_sql" | "legacy_sqlite";
  postingStatus?: "draft" | "posted" | "reversed" | "historical_unposted";
  /** Editable quote/order created locally; never posted to accounts or stock. */
  localDraft?: boolean;
  /** Distinct from journalLines: never changes the operational account statement. */
  statementPosting?: StatementPosting;
  /** Explicit balanced SQLite journal legs; authoritative when present. */
  journalLines?: {accountId:string;debitMinor:number;creditMinor:number}[];
  stockPosting?: boolean;
  stockSale?: boolean;
  stockCostMinor?: number;
  returnableLines?: {itemId:string;itemName:string;unit:string;quantity:number}[];
  returnLines?: {itemId:string;quantity:number}[];
  taxRateBps?: number;
  netBeforeTax?: number;
  originalInvoiceId?: string;
  returnedById?: string;
  inventoryAccountId?: string;
  costAccountId?: string;
  taxAccountId?: string;
  idempotencyKey?: string;
  reversedEntryId?: string;
  reversalEntryId?: string;
  paidAmount?: number;
  docType?: number;
  lineCount?: number;
  lines?: InvoiceLineInput[];
  createdAtMs: number;
  legacyRef?: string;
};

export type WarehouseRecord = {
  id: string;
  ownerId: string;
  name: string;
  details: string;
  isDefault: boolean;
  codeNumber: number;
  legacyRef?: string;
};

export type InventoryItemRecord = {
  id: string;
  ownerId: string;
  name: string;
  classification?: string;
  unit: string;
  quantity: number;
  avgCost: number;
  /** Configured base-unit purchase price, independent of inventory valuation. Null clears it. */
  defaultPurchasePrice?: number | null;
  /** Explicitly approved selling price; legacy products never receive an inferred value. */
  sellingPrice?: number;
  minThreshold?: number;
  sku?: string;
  unit2?: string;
  count2?: number;
  sprice2?: number;
  unit3?: string;
  count3?: number;
  sprice3?: number;
  defaultUnit?: number;
  currencyCode?: CurrencyCode;
  isActive?: boolean;
  expiryDate?: string;
  legacyId?: number;
  warehouseId: string;
  /** Live quantity computed from invoice_lines/transfers when static count is unverified */
  computedQuantity?: number;
  /** Native zero-stock card, not yet assigned by its first posted purchase. */
  catalogOnly?: boolean;
  /** Unapproved historical invoice net by original warehouse, not an opening stock count. */
  legacyInvoiceQtyByWarehouse?: Record<string, number>;
  /** Pending historical reference, never available stock. */
  legacyHistoricalQtyByWarehouse?: Record<string, number>;
  legacyStockPending?: boolean;
  legacyTransferIncomplete?: boolean;
  legacyHistoryIncludesTransfers?: boolean;
  legacySourceItemId?: string;
  catalogSourceItemId?: string;
  /** Imported catalog reference only; never an approved inventory valuation. */
  legacyCatalogCost?: number;
  /** Purchase-price reference only; never operational stock valuation. */
  catalogReferenceCost?: number;
  /** true when the quantity could not be derived from the legacy data and needs a manual stock count */
  quantityUnverified?: boolean;
  /** Quantity can be approved while inventory valuation is still pending. */
  costUnverified?: boolean;
  /** Recorded new purchase value, excluding the unvalued opening balance. */
  approvedStockValue?: number;
  unvaluedOpeningQuantity?: number;
  quantityApprovalDate?: string;
  legacyRef?: string;
};

export type StatementRowWithBalance = LedgerEntryRecord & {
  runningBalance: number;
  originalAmount?: number;
  originalCurrency?: CurrencyCode;
  appliedExchangeRate?: number | null;
  conversionStatus?: "converted" | "unconverted_missing_rate" | "unresolved_currency" | "verified" | "unverified_rate";
  rawDebit?: number;
  rawCredit?: number;
};
