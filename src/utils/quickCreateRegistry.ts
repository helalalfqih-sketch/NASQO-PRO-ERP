export type QuickCreateEntityKind =
  | "account"
  | "cashbox"
  | "warehouse"
  | "currency"
  | "accountGroup"
  | "inventoryItem"
  | "unit"
  | "itemClassification"
  | "employee"
  | "bom"
  | "costCenter";

export type QuickCreateFieldClassification =
  | "EXISTING"
  | "ELIGIBLE"
  | "RESTRICTED"
  | "UNSUPPORTED"
  | "NOT_APPLICABLE";

export type QuickCreateResult<T = string> = {
  status: "created" | "selected" | "cancelled" | "duplicate" | "error";
  entityKind: QuickCreateEntityKind;
  id?: string;
  record?: T;
  errorMessage?: string;
};

export type QuickCreateFieldDescriptor = {
  id: string;
  module: string;
  screen: string;
  fieldLabel: string;
  classification: QuickCreateFieldClassification;
  entityKind?: QuickCreateEntityKind;
  sourceFile: string;
  serviceContract: string;
  restrictionReason?: string;
};

/**
 * Authoritative 100% system discovery registry of every reference selector across NASQO PRO ERP.
 * Keeps Quick-Create governance auditable and verifiable against actual source code.
 */
export const QUICK_CREATE_FIELD_REGISTRY: readonly QuickCreateFieldDescriptor[] = [
  // 1. Sales, Purchases, Returns, Quotes, Orders (InvoiceModal)
  {
    id: "invoice.account",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "حساب الفاتورة",
    classification: "EXISTING",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "invoice.warehouse",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "مخزن الفاتورة",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "invoice.cashbox",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "صندوق النقدية للفاتورة",
    classification: "ELIGIBLE",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },
  {
    id: "invoice.currency",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "عملة الفاتورة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "invoice.itemSearch",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "بحث واختيار صنف في الفاتورة",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "invoice.itemSearchEmptyState",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "إنشاء صنف من نتائج البحث الفارغة",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "invoice.unit",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "وحدة الصنف السريعة",
    classification: "ELIGIBLE",
    entityKind: "unit",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCatalogDictionary(unit)",
  },
  {
    id: "invoice.itemClassification",
    module: "invoices",
    screen: "InvoiceModal",
    fieldLabel: "تصنيف الصنف السريع",
    classification: "ELIGIBLE",
    entityKind: "itemClassification",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCatalogDictionary(classification)",
  },
  {
    id: "catalog.unit",
    module: "catalog",
    screen: "ItemsCatalogPage",
    fieldLabel: "إضافة وحدة مدعومة",
    classification: "ELIGIBLE",
    entityKind: "unit",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCatalogDictionary(unit)",
  },
  {
    id: "catalog.itemClassification",
    module: "catalog",
    screen: "ItemsCatalogPage",
    fieldLabel: "إضافة تصنيف صنف",
    classification: "ELIGIBLE",
    entityKind: "itemClassification",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCatalogDictionary(classification)",
  },
  {
    id: "invoice.originalReturnInvoice",
    module: "returns",
    screen: "InvoiceModal",
    fieldLabel: "الفاتورة الأصلية للمرتجع",
    classification: "RESTRICTED",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "Historical posted invoice required",
    restrictionReason: "المرتجع يجب أن يرتبط بفاتورة مرحلة مسبقًا ولا يجوز إنشاء فاتورة أصلية لحظيًا.",
  },

  // 2. Receipts, Payments & Expenses (TransactionModal)
  {
    id: "voucher.account",
    module: "vouchers",
    screen: "TransactionModal",
    fieldLabel: "حساب السند",
    classification: "EXISTING",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "voucher.cashbox",
    module: "vouchers",
    screen: "TransactionModal",
    fieldLabel: "صندوق النقد للسند",
    classification: "EXISTING",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },
  {
    id: "voucher.currency",
    module: "vouchers",
    screen: "TransactionModal",
    fieldLabel: "عملة السند",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "voucher.expenseCategory",
    module: "expenses",
    screen: "TransactionModal",
    fieldLabel: "تصنيف المصروف",
    classification: "NOT_APPLICABLE",
    sourceFile: "src/components/ExpenseCategorySelector.tsx",
    serviceContract: "Static EXPENSE_CATEGORIES list",
    restrictionReason: "قائمة تصنيفات تشغيلية ثابتة في النظام.",
  },

  // 3. Simple Journal Entry (SimpleEntryPage)
  {
    id: "simpleEntry.fromAccount",
    module: "journal",
    screen: "SimpleEntryPage",
    fieldLabel: "من حساب (المصدر)",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "simpleEntry.toAccount",
    module: "journal",
    screen: "SimpleEntryPage",
    fieldLabel: "إلى حساب (الوجهة)",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "simpleEntry.currency",
    module: "journal",
    screen: "SimpleEntryPage",
    fieldLabel: "عملة القيد البسيط",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },

  // 4. Currency Exchange (CurrencyPage)
  {
    id: "exchange.account",
    module: "currency-exchange",
    screen: "CurrencyPage",
    fieldLabel: "حساب المصارفة",
    classification: "EXISTING",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "exchange.fromCurrency",
    module: "currency-exchange",
    screen: "CurrencyPage",
    fieldLabel: "من عملة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "exchange.toCurrency",
    module: "currency-exchange",
    screen: "CurrencyPage",
    fieldLabel: "إلى عملة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "exchange.cashbox",
    module: "currency-exchange",
    screen: "CurrencyPage",
    fieldLabel: "صندوق المصارفة",
    classification: "ELIGIBLE",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },

  // 5. Remittances & Cash Transfers (TransferModal)
  {
    id: "transfer.account",
    module: "transfers",
    screen: "TransferModal",
    fieldLabel: "حساب الحوالة",
    classification: "EXISTING",
    entityKind: "account",
    sourceFile: "src/components/TransferModal.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "transfer.currency",
    module: "transfers",
    screen: "TransferModal",
    fieldLabel: "عملة الحوالة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/components/TransferModal.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "transfer.commissionCurrency",
    module: "transfers",
    screen: "TransferModal",
    fieldLabel: "عملة العمولة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/components/TransferModal.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "transfer.cashAccount",
    module: "transfers",
    screen: "TransferModal",
    fieldLabel: "حساب الصندوق للحوالة",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/components/TransferModal.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "transfer.cashbox",
    module: "transfers",
    screen: "TransferModal",
    fieldLabel: "صندوق النقدية للحوالة",
    classification: "EXISTING",
    entityKind: "cashbox",
    sourceFile: "src/components/TransferModal.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },

  // 6. Accounts & Opening Balances (AccountCreateModal)
  {
    id: "accountCreate.currency",
    module: "accounts",
    screen: "AccountCreateModal",
    fieldLabel: "العملة الافتراضية للحساب",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "accountCreate.openingCurrency",
    module: "opening-balances",
    screen: "AccountCreateModal",
    fieldLabel: "عملة الرصيد الافتتاحي",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },

  // 7. Cashboxes Reference Manager (CashboxReferenceManager)
  {
    id: "cashboxCreate.account",
    module: "cashboxes",
    screen: "CashboxReferenceManager",
    fieldLabel: "حساب ترحيل الصندوق",
    classification: "EXISTING",
    entityKind: "account",
    sourceFile: "src/components/CashboxReferenceManager.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },

  // 8. Inventory Catalog & Movements Report
  {
    id: "catalogItem.currency",
    module: "inventory",
    screen: "ItemsCatalogPage",
    fieldLabel: "العملة الافتراضية للصنف",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "inventoryReport.warehouseFilter",
    module: "inventory-reports",
    screen: "InventoryReportPage",
    fieldLabel: "المخزن في تقرير الحركة",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "inventoryReport.currencyFilter",
    module: "inventory-reports",
    screen: "InventoryReportPage",
    fieldLabel: "العملة في تقرير الحركة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },

  // 9. Company & Cashier Settings
  {
    id: "referenceDefaults.currency",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "العملة الافتراضية للمراجع",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "referenceDefaults.warehouse",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "مخزن المستندات الافتراضي",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "referenceDefaults.account",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "حساب المستند الافتراضي",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "referenceDefaults.boxCurrency",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "عملة صندوق النظام",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "referenceDefaults.systemCashbox",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "صندوق النظام للعملة",
    classification: "ELIGIBLE",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },
  {
    id: "referenceDefaults.group",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "تصنيف الحساب الافتراضي",
    classification: "ELIGIBLE",
    entityKind: "accountGroup",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveAccountGroup / openAccountGroupReference",
  },
  {
    id: "referenceDefaults.groupCashbox",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "صندوق تصنيف الحساب",
    classification: "ELIGIBLE",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },
  {
    id: "referenceDefaults.mappedAccount",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "حساب تخصيص الصندوق",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "referenceDefaults.accountCashbox",
    module: "settings",
    screen: "ReferenceDefaultsBody",
    fieldLabel: "صندوق الحساب المخصص",
    classification: "ELIGIBLE",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },
  {
    id: "cashierSettings.quickItemPicker",
    module: "pos-settings",
    screen: "CashierSettingsBody",
    fieldLabel: "إضافة صنف سريع للكاشير",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "cashierSettings.defaultWarehouse",
    module: "pos-settings",
    screen: "CashierSettingsBody",
    fieldLabel: "مخزن الكاشير الافتراضي",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "cashierSettings.defaultCashbox",
    module: "pos-settings",
    screen: "CashierSettingsBody",
    fieldLabel: "صندوق الكاشير الافتراضي",
    classification: "ELIGIBLE",
    entityKind: "cashbox",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCashboxRecord / openCashboxReference",
  },
  {
    id: "cashierSettings.defaultCustomerAccount",
    module: "pos-settings",
    screen: "CashierSettingsBody",
    fieldLabel: "حساب عميل الكاشير الافتراضي",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "cashierSettings.defaultCurrency",
    module: "pos-settings",
    screen: "CashierSettingsBody",
    fieldLabel: "عملة الكاشير الافتراضية",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/Prototype.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },

  // 10. ERP Extended Modules (POS, CRM, HR, Procurement, Manufacturing, Cost Centers)
  {
    id: "pos.customerAccount",
    module: "pos",
    screen: "ErpCrmPosScreen",
    fieldLabel: "حساب عميل نقطة البيع",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/components/erp/ErpCrmPosScreen.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "pos.warehouse",
    module: "pos",
    screen: "ErpCrmPosScreen",
    fieldLabel: "مستودع نقطة البيع",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/components/erp/ErpCrmPosScreen.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "pos.invoiceForm.account",
    module: "pos",
    screen: "InvoiceForm",
    fieldLabel: "حساب العميل في فاتورة نقطة البيع",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/components/InvoiceForm.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "pos.invoiceForm.warehouse",
    module: "pos",
    screen: "InvoiceForm",
    fieldLabel: "المستودع في فاتورة نقطة البيع",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/components/InvoiceForm.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "pos.invoiceForm.item",
    module: "pos",
    screen: "InvoiceForm",
    fieldLabel: "صنف في فاتورة نقطة البيع",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/components/InvoiceForm.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "crm.deals.clientAccountId",
    module: "crm",
    screen: "ErpCrmPosScreen",
    fieldLabel: "حساب العميل في الصفقة",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "crm.deals.currency",
    module: "crm",
    screen: "ErpCrmPosScreen",
    fieldLabel: "عملة الصفقة",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "hr.employees.accountId",
    module: "hr",
    screen: "ErpHrScreen",
    fieldLabel: "حساب الموظف المحاسبي",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "hr.leaveRequests.employeeId",
    module: "hr",
    screen: "ErpHrScreen",
    fieldLabel: "الموظف في طلب الإجازة",
    classification: "ELIGIBLE",
    entityKind: "employee",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveErpRecordCommands(employees)",
  },
  {
    id: "procurement.purchaseOrders.supplierAccountId",
    module: "procurement",
    screen: "ErpProcurementScreen",
    fieldLabel: "حساب المورد في أمر الشراء",
    classification: "ELIGIBLE",
    entityKind: "account",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "createOrUpdateAccount / openAccountReference",
  },
  {
    id: "procurement.purchaseOrders.warehouseId",
    module: "procurement",
    screen: "ErpProcurementScreen",
    fieldLabel: "مستودع أمر الشراء",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "procurement.purchaseOrders.currency",
    module: "procurement",
    screen: "ErpProcurementScreen",
    fieldLabel: "عملة أمر الشراء",
    classification: "ELIGIBLE",
    entityKind: "currency",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveCurrencyRecord / openCurrencyReference",
  },
  {
    id: "procurement.purchaseOrders.lineInventoryItemId",
    module: "procurement",
    screen: "ErpProcurementScreen",
    fieldLabel: "صنف سطر أمر الشراء",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "manufacturing.boms.finishedItemId",
    module: "manufacturing",
    screen: "ErpManufacturingScreen",
    fieldLabel: "الصنف النهائي في قائمة المواد",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "manufacturing.boms.lineInventoryItemId",
    module: "manufacturing",
    screen: "ErpManufacturingScreen",
    fieldLabel: "مكون خام في قائمة المواد",
    classification: "ELIGIBLE",
    entityKind: "inventoryItem",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "createInventoryItem / openItemReference",
  },
  {
    id: "manufacturing.productionOrders.bomId",
    module: "manufacturing",
    screen: "ErpManufacturingScreen",
    fieldLabel: "قائمة المواد لأمر التصنيع",
    classification: "ELIGIBLE",
    entityKind: "bom",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveErpRecordCommands(boms)",
  },
  {
    id: "manufacturing.productionOrders.warehouseId",
    module: "manufacturing",
    screen: "ErpManufacturingScreen",
    fieldLabel: "مستودع أمر التصنيع",
    classification: "ELIGIBLE",
    entityKind: "warehouse",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveWarehouse / openWarehouseReference",
  },
  {
    id: "manufacturing.productionOrders.costCenterId",
    module: "manufacturing",
    screen: "ErpManufacturingScreen",
    fieldLabel: "مركز التكلفة لأمر التصنيع",
    classification: "ELIGIBLE",
    entityKind: "costCenter",
    sourceFile: "src/components/erp/ErpRecordManager.tsx",
    serviceContract: "saveErpRecordCommands(costCenters)",
  },

  // 11. SmartPro Read-only / Legacy Archive Inspectors
  {
    id: "smartpro.archive.filters",
    module: "smartpro-archive",
    screen: "SmartProInvoicesPanel / SmartProReturnsPanel / SmartProTransfersPanel / SmartProVouchersPanel",
    fieldLabel: "مرشحات السجل التاريخي المقروء من الأرشيف",
    classification: "RESTRICTED",
    sourceFile: "src/components/erp/SmartProInvoicesPanel.tsx",
    serviceContract: "Read-only archive filter",
    restrictionReason: "شاشات استعراض وعكس أرشيف SmartPro SQLite مقيدة بالصلاحية والسجلات التاريخية الموثقة.",
  },
] as const;

export const MAX_QUICK_CREATE_DEPTH = 4;

export function canCreateQuickEntity(options: {
  entityKind: QuickCreateEntityKind;
  canWrite?: boolean;
  isLocked?: boolean;
  activeStack?: readonly QuickCreateEntityKind[];
  maxDepth?: number;
}): { allowed: boolean; reason?: string } {
  if (options.canWrite === false) {
    return { allowed: false, reason: "لا تملك صلاحية إنشاء السجلات المرجعية في وضع القراءة فقط." };
  }
  if (options.isLocked) {
    return { allowed: false, reason: "لا يمكن تعديل المراجع أثناء قفل المستند أو حفظه." };
  }
  const stack = options.activeStack ?? [];
  const limit = options.maxDepth ?? MAX_QUICK_CREATE_DEPTH;
  if (stack.length >= limit) {
    return { allowed: false, reason: "تم الوصول إلى الحد الأقصى للنوافذ المتداخلة." };
  }
  if (stack.includes(options.entityKind)) {
    return { allowed: false, reason: "توجد نافذة إنشاء مفتوحة بالفعل لهذا النوع من السجلات." };
  }
  return { allowed: true };
}

/**
 * ParentContextRestoration: Captures the active element before opening a contextual
 * quick-create modal and restores focus when the modal completes or cancels.
 */
export function captureParentFocus(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const active = document.activeElement;
  return active instanceof HTMLElement ? active : null;
}

export function restoreParentFocus(trigger: HTMLElement | null): void {
  if (!trigger || typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    if (trigger.isConnected && typeof trigger.focus === "function") {
      try {
        trigger.focus({ preventScroll: true });
      } catch {
        trigger.focus();
      }
    }
  });
}
