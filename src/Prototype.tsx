import { canManagePrinters, queuePrint } from "./hybrid/printer";
import { useCatalogViewport } from "./hooks/useCatalogViewport";
import { BusinessTimeZoneContext } from './utils/businessTimeZoneContext';
import { businessDateRange, DEFAULT_BUSINESS_TIME_ZONE } from './utils/businessDate.ts';
import { useAppToast } from "./hooks/useAppToast";
import { useModalFocus } from "./hooks/useModalFocus";
import { arabicFeedback, isPositiveNotice } from "./utils/arabicFeedback.ts";
import { SmartHome } from "./components/SmartHome";
import { fetchHomeDetail } from "./firebase";
import type { HomeAction, HomeModule, HomeTarget, HomeScope, HomeMetric, HomeDetail } from "./dashboard/model";
import { BusinessSetupModal } from "./components/BusinessSetupModal";
import { ACTION_LABELS, businessToday, defaultUserPreferences, type QuickAction } from "./utils/businessSetup";
import { DeleteRecordDialog } from "./components/DeleteRecordDialog";
import { buildCatalogImportTemplateXlsxBytes, catalogCardsForReport } from "./utils/catalogWorkbook";
import { parseSpreadsheetDateValue } from "./utils/dateUtils";
import { emptyReferenceDefaults, eligibleCashbox, resolveCashbox } from "./utils/documentReferences";
import { ReferenceManagerDialog } from "./components/ReferenceManagerDialog";
import { CashboxReferenceManager } from "./components/CashboxReferenceManager";
import {
  canCreateQuickEntity,
  captureParentFocus,
  QuickCreateButton,
  QuickCreateField,
  ReferenceAccountGroupDialog,
  ReferenceCurrencyDialog,
  ReferenceDictionaryDialog,
  ReferenceItemCreateDialog,
  ReferenceWarehouseDialog,
  restoreParentFocus,
  type QuickCreateEntityKind,
} from "./components/QuickCreateSystem";
import { useReportPreview, reportTotalText, reportSources, useReportSource, buildStatementReport, reportSummaryText, exportReport, reportOutputOutcomeText, reportXlsxBytes, renderReportPages, type ReportSource, type ReportDocument, outputBytes } from "./utils/reportDocument";
import { formatQuantity } from "./utils/quantityFormat";
import {
  createContext,
  useCallback,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentType,
  type DragEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "motion/react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { APP_ICON_URL } from "./utils/appBrand";
import { exchangeQuote, formNumber, invoiceOperands } from "./utils/financialInput.ts";
import { normalizeNumericString, parseFinancialNumber } from "./utils/moneyMath";

const ARABIC_PROTOTYPE_COLLATOR = new Intl.Collator("ar");
import {
  ActivityLogIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  BackpackIcon,
  BarChartIcon,
  BellIcon,
  BookmarkFilledIcon,
  BookmarkIcon,
  CameraIcon,
  CardStackIcon,
  ChatBubbleIcon,
  CheckCircledIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  Cross2Icon,
  CubeIcon,
  DotsVerticalIcon,
  DownloadIcon,
  DragHandleDots2Icon,
  DrawingPinFilledIcon,
  DrawingPinIcon,
  ExclamationTriangleIcon,
  FilePlusIcon,
  FileTextIcon,
  GearIcon,
  GlobeIcon,
  HamburgerMenuIcon,
  HomeIcon,
  InfoCircledIcon,
  LayersIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  MixIcon,
  MixerHorizontalIcon,
  MobileIcon,
  PaperPlaneIcon,
  Pencil1Icon,
  PersonIcon,
  PlusIcon,
  ReaderIcon,
  ReloadIcon,
  ResetIcon,
  RocketIcon,
  Share1Icon,
  SwitchIcon,
  TableIcon,
  TrashIcon,
} from "@radix-ui/react-icons";
import {
  FlowStack,
  KeyboardInput,
  MobileScroll,
  BottomSheet,
  useKeyboard,
  useScreenPortal,
  type FlowControls,
  type FlowScreen,
} from "./mobile";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { BackupNameModal, type LocalBackupSaveResult } from "./components/BackupNameModal";
import { localBackupOutcomeText } from "./utils/localBackupOutcome";
const DashboardScreen = lazy(() => import("./components/DashboardScreen").then((m) => ({ default: m.DashboardScreen })));
import { ExpenseCategorySelector } from "./components/ExpenseCategorySelector";
import { GoogleDriveModal } from "./components/GoogleDriveModal";
import { GoogleSignInButton } from "./components/GoogleSignInButton";
import { InventoryBulkEditBar } from "./components/InventoryBulkEditBar";
import { NotificationCenter } from "./components/NotificationCenter";
import { LegacyRecordsPanel } from "./components/LegacyRecordsPanel";
import { legacyRecordDraft, legacyCopySourceSha, legacyCopySourceMatches, type LegacyRecord } from "./utils/legacyRecordDraft";
import { PrintOptionsModal } from "./components/PrintOptionsModal";
import type { FileCenterTab } from "./components/FileManagementCenter";
import type { BuiltDocumentPayload, UniversalDocumentActionsModalProps } from "./components/UniversalDocumentActionsModal";
const FileManagementCenter = lazy(() => import("./components/FileManagementCenter").then((m) => ({ default: m.FileManagementCenter })));
const UniversalDocumentActionsModal = lazy(() => import("./components/UniversalDocumentActionsModal").then((m) => ({ default: m.UniversalDocumentActionsModal })));
import { catalogCardRows } from "./utils/catalogWorkbook";
import {
  buildUniversalTextPdfBytes,
  getFileEngineState,
  subscribeFileEngineEvents,
} from "./utils/universalFileEngine";
import {
  neutralizeSpreadsheetFormulaCell,
  type SupportedFileFormatId,
} from "./utils/universalDocumentContract";
import { UnifiedSearchFilterBar } from "./components/UnifiedSearchFilterBar";
import { DateRangeFields } from "./components/DateRangeFields";
import { AccountSelectCombobox } from "./components/AccountSelectCombobox";

import { SystemSettingsPage } from "./components/SystemSettingsPage";
import { TransferModal } from "./components/TransferModal";
import { ReportsHubModal } from "./components/ReportsHubModal";
import { WhatsAppIcon } from "./components/WhatsAppIcon";
import {
  buildDateSearchTokens,
  formatDateRangeLabel,
  isWithinDateRange,
  normalizeDateDigits,
} from "./utils/dateUtils";
import {
  buildInvoiceWhatsAppMessage,
  stepInvoiceQuantity,
} from "./utils/invoiceGridUtils";
import {
  aggregateCatalogItemSummary,
  invoiceItemAtWarehouse,
  invoiceItemStockLocations,
  invoiceUnitMatches,
  resolveWarehouseItemBalance,
} from "./utils/invoiceCatalog";
import { useInvoiceSearch } from "./hooks/useInvoiceSearch";
import { useInvoiceViewport } from "./hooks/useInvoiceViewport";
import { buildAccountBalanceMessage, categoryTitle } from "./utils/accountPresentation";
import {
  resolveWhatsAppActionPolicy,
  shareAccountStatementViaWhatsApp,
  shareDocumentViaWhatsApp,
} from "./utils/whatsappDocumentShare";
import { matchesUiShape } from "./utils/uiStateShape";
import { UnsavedFormPrompt } from "./components/UnsavedFormPrompt";
import { getCatalogReferenceCost, approvedInventoryValue } from "./utils/catalogCosts";
import { assertMasterOnlyItemCandidate, canonicalMasterRouteFor } from "./utils/catalogEntryContract";
import {
  countActiveFilters,
  createInitialSearchState,
  isSearchActiveMode,
  onSearchBlur,
  onSearchClear,
  onSearchExit,
  onSearchFocus,
  onSearchQueryChange,
  onTogglePanel,
} from "./utils/searchFocusState";






import {
  loadErpWorkspaceData,
  saveErpWorkspaceData,
  subscribeErpCache,
  type ErpModuleId,
  type ErpWorkspaceData,
} from "./erp";
import {
  accountMatchesQuery,
  amountToArabicWords,
  buildCsvContent,
  buildWhatsAppMessageUrl,
  collectUnresolvedCurrencyTotals,
  computeAccountGroupsSummary,
  computeAccountSummary,
  computeAccountSummaryByCurrency,
  combineAccountSummaries,
  compareAccountSummaryBalance,
  computeCategoryTotals,
  computeDashboardSummary,
  computeInventorySummary,
  computeStatementRows,
  computeTrialBalanceByCurrency,
  computeTrialBalanceReport,
  computeWorkspaceNotifications,
  formatAmount,
  formatSignedSmartBalance,
  matchesArabicSearch,
  maxNumericField,
  normalizeArabicSearch,
  parseArabicNumber,
  rankAccountSearchMatches,
  type WorkspaceNotification,
} from "./accounting";
import {
  getCurrencyReportingMode,
  collectDistinctCurrencies,
  isAllCurrenciesMode,
  isLocalReconciliationMode,
  isUnknownCurrencyLabel,
  localReconciliationLabel,
} from "./utils/currencyReporting";
import {
  auth,
  connectGoogleDrive,
  createCloudBackupRecord,
  createInventoryItem,
  createLedgerEntry,
  createLedgerEntryRecord,
  createOrUpdateAccount,
  deleteAccount,
  deleteCurrencyRecord,
  deleteInventoryCatalogItem,
  downloadUnifiedSqliteFile,
  ensureWorkspaceSeeded,
  fetchCashboxesReport,
  fetchInventoryMovementsReport,
  fetchInvoiceDetailWithLines,
  fetchProductPriceStats,
  fetchUnifiedJsonExport,
  getGoogleAccessToken,
  importInventoryItemsBatch,
  importAccountCardsBatch,
  importSmartProSqlIntoServer,
  importSqliteBytesIntoServer,
  isLocalWorkspaceSession,
  LOCAL_WORKSPACE_UID,
  permanentlyDeleteLedger,
  refreshWorkspaceFromServer,
  resetLocalWorkspaceDatabase,
  restoreJsonBackupIntoServer,
  saveAccountGroup,
  saveCatalogDictionary,
  deleteAccountGroup,
  deleteWarehouse,
  saveCurrencyRecord,
  saveWarehouse,
  recordRecentAction,
  saveWorkspaceSettings,
  setLedgerDeleted,
  setLocalWorkspaceSession,
  signInWithGoogle,
  signOutUser,
  subscribeWorkspace,
  UncertainWriteError,
  updateInventoryCatalog,
  updateInventoryItem,
  updateLedgerEntry,
  seedDemoWorkspace,
  type UnifiedInvoiceLine,
} from "./firebase";
import {
  findOrCreateDriveFolder,
  uploadFileToDrive,
  DriveAuthExpiredError,
} from "./services/googleDrive";
import {
  CURRENCIES,
  type AccountCategory,
  type AccountGroupRecord,
  type AccountRecord,
  type CashboxRecord,
  type CurrencyCode,
  type CurrencyRecord,
  type InventoryItemRecord,
  type InvoiceLineInput,
  type LedgerEntryRecord,
  type WarehouseRecord,
  type WorkspaceSettings,
} from "./types";
import {
  applyCardAppearanceSettings,
  readExtendedSettings,
  writeExtendedSettings,
  type ExtendedAppSettings,
} from "./utils/appSettings";
import { useBrandColor } from "./utils/brandColor";
import {
  buildLocalBackupDownloadName,
  extractBackupCollections,
  inspectBackupBytes,
} from "./utils/backupFormat";
import { describeGoogleSignInError } from "./utils/authError";
import { exportSummaryAsPngImage } from "./utils/canvasExport";
import {
  DEFAULT_HOME_METRIC_ORDER,
  DEFAULT_HOME_TILE_LAYOUT,
  getVisibleOrderedHomeTiles,
  isDefaultHomeTileLayout,
  moveHomeTile,
  readHomeMetricOrder,
  readHomeTileLayout,
  readLastBackupIso,
  readPinnedFavorites,
  readWidgetOrder,
  recordLastBackupNow,
  stepHomeTile,
  toggleHideHomeTile,
  togglePinHomeTile,
  toggleToneHomeTile,
  writeHomeMetricOrder,
  writeHomeTileLayout,
  writePinnedFavorites,
  writeWidgetOrder,
  type DashboardWidgetId,
  type HomeMetricId,
  type HomeTileId,
  type HomeTileLayout,
  type HomeTileTone,
  type PinnedFavoriteItem,
} from "./utils/dashboardPrefs";
import { readHapticsEnabled, triggerHaptic, writeHapticsEnabled } from "./utils/haptics";
import type { ImportedInventoryItemInput } from "./utils/importItemsFile";
import type { AccountCardImport } from "./utils/accountCsvImport";
import { MAX_IMPORT_BYTES } from "./utils/tabularImportLimits";
import type { ImportReview } from "./components/DataImportReview";
const DataImportReview = lazy(() => import("./components/DataImportReview").then((m) => ({ default: m.DataImportReview })));
const RestoreReviewDialog = lazy(() => import("./components/DataImportReview").then((m) => ({ default: m.RestoreReviewDialog })));
import { registerRestoreApproval, type RestoreReview } from "./utils/restoreApproval";
import { useThemeMode, type ThemeMode } from "./utils/theme";
import { OutlinedAmountField } from "./components/OutlinedAmountField";
import { GlobalNasqoBrandLoader, NasqoBrandLoader } from "./components/NasqoBrandLoader";
import { InventorySectionNav, type InventorySectionId } from "./components/inventory/InventorySectionNav";
import { WarehouseBalancesScreen } from "./components/inventory/WarehouseBalancesScreen";
import { InventoryValuationScreen } from "./components/inventory/InventoryValuationScreen";
import { InventoryTransfersScreen } from "./components/inventory/InventoryTransfersScreen";
import { InventoryAdjustmentsScreen } from "./components/inventory/InventoryAdjustmentsScreen";
import { runWithBrandLoader } from "./utils/brandLoaderBus";
import { hybridBridge } from "./hybrid/bridge";
import { createNativeLocalRestoreRunner } from "./utils/nativeRestoreLifecycle";
import { nativeDriveCall } from "./hybrid/cloudSession";
import { outputNativeDocument, shareNativeText, usesNativeDocumentOutput } from "./hybrid/documentOutput";
import { useHybridPresentation } from "./hybrid/presentationAdapter";
import type { HybridUiPreferences } from "./hybrid/contracts";
import { consumeBackLayer, useBackLayer } from "./hybrid/backCoordinator";
import { PendingSubmissionStore } from "./hybrid/pendingSubmission";
import { useUnsavedForm } from "./hybrid/useUnsavedForm";
import { UiResumeWorkspaceContext } from "./hybrid/resumeContext";
import { readUiState, writeUiState, removeUiState, readValidatedRoutes, usePersistentUiState } from "./hybrid/resumeState";

type IconComponent = ComponentType<{ className?: string }>;
type SheetKind = "filters" | "export" | "notifications" | null;
type OverlayKind =
  | "account-picker"
  | "transaction"
  | "account-create-compact"
  | "account-create-extended"
  | "invoice"
  | "trash"
  | "quotes-list"
  | "notifications"
  | "qr-scanner"
  | "print-options"
  | "backup-name"
  | "google-drive"
  | "full-sqlite-import"
  | "transfer"
  | "trial-balance"
  | "account-groups"
  | "chart-of-accounts"
  | "cashboxes-report"
  | "reports-hub"
  | "currencies-manager"
  | "confirm-reset"
  | null;
type AccountCreateMode = "compact" | "extended";
type ExportKind = "statement" | "inventory" | "purchases";
type InvoiceIntent = "invoice" | "return" | "quote" | "order";
type DrawerTarget =
  | "dashboard"
  | "purchases"
  | "settings"
  | "whatsapp"
  | "shop"
  | "warehouses"
  | "inventory-report"
  | "warehouse-balances"
  | "inventory-valuation"
  | "inventory-transfers"
  | "inventory-reconciliation"
  | "items"
  | "quotes"
  | "orders"
  | "accounts"
  | "currency"
  | "trash"
  | "daily-journal"
  | "analytics-dashboard"
  | "file-center"
  | ErpModuleId;

type LiveWorkspaceState = {
  uid: string;
  userEmail: string;
  workspace: WorkspaceSettings | null;
  currencies: CurrencyRecord[];
  currencyCodes: string[];
  accountGroups: AccountGroupRecord[];
  accounts: AccountRecord[];
  cashboxes: CashboxRecord[];
  ledger: LedgerEntryRecord[];
  warehouses: WarehouseRecord[];
  inventory: InventoryItemRecord[];
  categoryCurrencies: Partial<Record<AccountCategory, string>>;
  setCategoryCurrency: (category: AccountCategory, currency: string) => void;
  statementCurrencies: Record<string, string>;
  setStatementCurrency: (accountId: string, currency: string) => void;
  activeStatementAccountId: string | null;
  setActiveStatementAccountId: (accountId: string | null) => void;
  statementFilter: {
    docKind: "all" | "invoice" | "voucher" | "return" | "quote" | "order";
    sortOrder: "asc" | "desc";
    period: string;
    fromDate: string;
    toDate: string;
    showPreviousBalance: boolean | null;
  };
  setStatementFilter: (
    next:
      | {
          docKind: "all" | "invoice" | "voucher" | "return" | "quote" | "order";
          sortOrder: "asc" | "desc";
          period: string;
          fromDate: string;
          toDate: string;
          showPreviousBalance: boolean | null;
        }
      | ((prev: {
          docKind: "all" | "invoice" | "voucher" | "return" | "quote" | "order";
          sortOrder: "asc" | "desc";
          period: string;
          fromDate: string;
          toDate: string;
          showPreviousBalance: boolean | null;
        }) => {
          docKind: "all" | "invoice" | "voucher" | "return" | "quote" | "order";
          sortOrder: "asc" | "desc";
          period: string;
          fromDate: string;
          toDate: string;
          showPreviousBalance: boolean | null;
        }),
  ) => void;
  erpData: ErpWorkspaceData;
  updateErpData: (next: ErpWorkspaceData) => Promise<boolean>;
  openErpModule: (moduleId: ErpModuleId) => void;
  syncing: boolean;
  restoringLocalBackup: boolean;
  syncError: string | null;
  retryingSync: boolean;
  retrySync: () => Promise<void>;
  flowRef: MutableRefObject<FlowControls | null>;
  openDrawer: () => void;
  openSheet: (kind: Exclude<SheetKind, null>) => void;
  openAccountPicker: () => void;
  openQuickSearch: () => void;
  openAccountEdit: (account?: AccountRecord, sourceKey?: string) => void;
  openTransaction: (account?: AccountRecord, editingEntry?: LedgerEntryRecord, direction?: "debit" | "credit") => void;
  openAccountCreate: (mode?: AccountCreateMode, defaultCategory?: AccountCategory) => void;
  openAccountReference: (select:(id:string)=>void, cash?:boolean, currency?:string)=>void;
  openCashboxReference: (select:((id:number)=>void)|undefined,currency:string)=>void;
  openWarehouseReference: (select?:(warehouseId:string)=>void)=>void;
  openCurrencyReference: (select?:(currencyValue:string)=>void,valueMode?:"code"|"nameAr")=>void;
  openAccountGroupReference: (select?:(groupId:number)=>void,defaultCurrency?:string)=>void;
  openItemReference: (select?:(item:InventoryItemRecord)=>void,defaultCurrency?:string,initialName?:string)=>void;
  openUnitReference: (select?:(unitName:string)=>void,initialValue?:string)=>void;
  openClassificationReference: (select?:(classification:string)=>void,initialValue?:string)=>void;
  activeQuickCreateStack: QuickCreateEntityKind[];
  openCashier: () => void;
  openInvoice: (defaultCategory?: AccountCategory, intent?: InvoiceIntent) => void;
  openVendorInvoice: (account?: AccountRecord, intent?: InvoiceIntent) => void;
  openInvoiceEdit: (entry: LedgerEntryRecord, account?: AccountRecord, sourceKey?: string) => void;
  openDashboardMenu: () => void;
  resetWorkspaceToEmptyNow: () => void;
  seedDemoWorkspaceNow: () => void;
  openExportMenu: (kind?: ExportKind, account?: AccountRecord, sourceKey?: string) => void;
  openPrintOptions: (kind?: ExportKind, account?: AccountRecord, sourceKey?: string) => void;
  openBackupModal: () => void;
  openGoogleDriveModal: () => void;
  openFullSqliteImport: () => void;
  openTransferModal: (accountId?: string) => void;
  openTrialBalance: () => void;
  openAccountGroups: () => void;
  openChartOfAccounts: () => void;
  openCashboxesReport: () => void;
  openReportsHub: () => void;
  openCurrenciesManager: () => void;
  openInventoryAdd: () => void;
  openInventoryEdit: (item: InventoryItemRecord) => void;
  openSettings: () => void;
  openBusinessSetup: () => void;
  openTrash: () => void;
  openNotifications: () => void;
  openQrScanner: () => void;
  openWhatsAppPicker: () => void;
  unreadNotificationsCount: number;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  brandColor: string;
  setBrandColor: (hex: string) => void;
  resetBrandColor: () => void;
  hapticsEnabled: boolean;
  setHapticsEnabled: (enabled: boolean) => void;
  extendedSettings: ExtendedAppSettings;
  setExtendedSettings: (next: ExtendedAppSettings) => void;
  widgetOrder: DashboardWidgetId[];
  setWidgetOrder: (order: DashboardWidgetId[]) => void;
  homeMetricOrder: HomeMetricId[];
  setHomeMetricOrder: (order: HomeMetricId[]) => void;
  favorites: PinnedFavoriteItem[];
  pinFavorite: (item: PinnedFavoriteItem) => void;
  unpinFavorite: (id: string) => void;
  launchFavorite: (item: PinnedFavoriteItem) => void;
  lastBackupIso: string | null;
  showToast: (message: string, durationMs?: number) => void;
  runWithLoader: <T>(label: string, task: () => Promise<T>) => Promise<T>;
  triggerJsonBackup: () => void;
  triggerJsonRestore: () => void;
  triggerCsvImport: () => void;
  triggerItemsImport: () => void;
  openFileCenter: (tab?: FileCenterTab) => void;
  openUniversalDocActions: (target: Omit<UniversalDocumentActionsModalProps, "open" | "onClose">) => void;
  openImportReview: (kind: "items" | "accounts", bytes: Uint8Array, fileName: string) => void;
  restoreBackupFromBytes: (bytes: Uint8Array, fileName: string) => Promise<void>;
  buildBackupJsonString: (backupName: string, exportedAt?: string) => Promise<string>;
  handleSignOut: () => void;
};

const WorkspaceContext = createContext<LiveWorkspaceState | null>(null);

function useWorkspace(): LiveWorkspaceState {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used inside WorkspaceContext.Provider");
  }
  return ctx;
}

function useWorkspaceUiState<T>(slot: string, initial: T | (() => T)) {
  const ctx = useWorkspace();
  const sample = typeof initial === "function" ? (initial as () => T)() : initial;
  return usePersistentUiState<T>(ctx.workspace?.id ?? ctx.uid, slot, initial,
    import.meta.env.VITE_NASQO_HYBRID === "1", (value) => matchesUiShape(value, sample));
}

async function downloadFile(filename: string, content: string, mimeType: string): Promise<boolean> {
  if(usesNativeDocumentOutput()){
    if(!mimeType.startsWith("text/csv"))throw new Error("استخدم تصدير النسخة الاحتياطية المحلية");
    return outputNativeDocument(new TextEncoder().encode(content),filename,"text/csv");
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function triggerPrintWithLoader(label = "جارٍ تجهيز الطباعة...") {
  if (typeof window !== "undefined" && window.__nasqoHybridReady) {
    void hybridBridge.invoke("printDocument", {
      title: label,
      kind: "report",
    }).catch(err=>window.alert(arabicFeedback(err,"تعذر فتح معاينة الطباعة")));
    return;
  }
  void runWithBrandLoader(
    label,
    () => {
      window.print();
    },
    { preDelayMs: 320, minDurationMs: 420 },
  );
}

async function shareOrCopyText(title: string, text: string, showToast: (msg: string) => void) {
  await runWithBrandLoader(
    "جارٍ تجهيز المشاركة...",
    async () => {
      if(usesNativeDocumentOutput()){
        try{const result=await shareNativeText(title,text);if(result.opened)showToast("تم فتح قائمة المشاركة");}
        catch(err){showToast(err instanceof Error?err.message:"تعذر فتح المشاركة");}
        return;
      }
      try {
        if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
          await navigator.share({ title, text });
          return;
        }
      } catch {
        // Fallback to clipboard below when user cancels or share fails
      }
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          showToast("تم نسخ الملخص إلى الحافظة للمشاركة");
          return;
        }
      } catch {
        // Ignore clipboard error in restricted frames
      }
      showToast("تم تجهيز نص الملخص للمشاركة");
    },
    { minDurationMs: 420 },
  );
}

async function openWhatsAppChat(
  account: AccountRecord | undefined,
  message: string,
  showToast: (msg: string) => void,
) {
  await runWithBrandLoader(
    account?.name ? `جارٍ فتح واتساب لمراسلة ${account.name}...` : "جارٍ فتح واتساب...",
    async () => {
      triggerHaptic("light");
      if(usesNativeDocumentOutput()){
        try{
          const phone=new URL(buildWhatsAppMessageUrl(account?.phone,message)).pathname.replace(/^\//,"");
          const result=await shareNativeText("نسقو برو",message,phone);
          if(result.opened)showToast(result.targeted?"تم فتح واتساب؛ راجع الرسالة قبل الإرسال":"اختر واتساب وجهة الاتصال في قائمة المشاركة");
        }catch(err){showToast(err instanceof Error?err.message:"تعذر فتح المشاركة");}
        return;
      }
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(message);
        }
      } catch {
        // Ignore clipboard restriction inside sandboxed frames
      }
      const waUrl = buildWhatsAppMessageUrl(account?.phone, message);
      if (typeof document !== "undefined") {
        const link = document.createElement("a");
        link.href = waUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
      if (account?.phone) {
        showToast(`جارٍ فتح واتساب لمراسلة ${account.name}`);
      } else {
        showToast("تم تجهيز رسالة واتساب ونسخها — اختر جهة الاتصال داخل واتساب");
      }
    },
    { preDelayMs: 280, minDurationMs: 440 },
  );
}

export default function Prototype() {
  return (
    <ErrorBoundary>
      <NasqoProductionShell />
    </ErrorBoundary>
  );
}

function createLocalUserProfile(): User {
  return {
    uid: LOCAL_WORKSPACE_UID,
    email: "account@nasqo.local",
    displayName: "مساحة العمل المتكاملة",
  } as User;
}

const FullSqliteImportModal = lazy(() => import("./components/FullSqliteImportModal").then((mod) => ({ default: mod.FullSqliteImportModal })));
const QrScannerModal = lazy(() => import("./components/QrScannerModal").then((mod) => ({ default: mod.QrScannerModal })));
const ErpHubScreen = lazy(() => import("./components/erp/ErpHubScreen").then((mod) => ({ default: mod.ErpHubScreen })));
const ErpFinanceScreen = lazy(() => import("./components/erp/ErpFinanceScreen").then((mod) => ({ default: mod.ErpFinanceScreen })));
const ErpHrScreen = lazy(() => import("./components/erp/ErpHrScreen").then((mod) => ({ default: mod.ErpHrScreen })));
const ErpCrmPosScreen = lazy(() => import("./components/erp/ErpCrmPosScreen").then((mod) => ({ default: mod.ErpCrmPosScreen })));
const ErpProcurementScreen = lazy(() => import("./components/erp/ErpProcurementScreen").then((mod) => ({ default: mod.ErpProcurementScreen })));
const ErpManufacturingScreen = lazy(() => import("./components/erp/ErpManufacturingScreen").then((mod) => ({ default: mod.ErpManufacturingScreen })));
const SmartProControlScreen = lazy(() => import("./components/erp/SmartProControlScreen").then((mod) => ({ default: mod.SmartProControlScreen })));

function NasqoProductionShell() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [sqliteAccess, setSqliteAccess] = useState<"checking" | "ready" | "locked" | "unconfigured" | "error">("checking");
  const [sqlitePassword, setSqlitePassword] = useState("");
  const [sqliteLoginBusy, setSqliteLoginBusy] = useState(false);
  const [sqliteLoginError, setSqliteLoginError] = useState("");
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [primaryMode, setPrimaryMode] = useState<"checking" | "off" | "on" | "error">("checking");
  const [startupError, setStartupError] = useState("");
  const [cloudInitializationError, setCloudInitializationError] = useState("");
  const localStartPending = useRef<Promise<void> | null>(null);
  const { mode: themeMode, setMode: setThemeMode } = useThemeMode();
  const { brandColor, setBrandColor, resetBrandColor } = useBrandColor();

  const sqliteAuthBase = useMemo(() =>
    new URL("api/db/auth/", new URL(import.meta.env.BASE_URL, window.location.origin)).pathname, []);

  useEffect(() => {
    if (import.meta.env.VITE_NASQO_HYBRID === "1") {
      setSqliteAccess("ready");
      return;
    }
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 10_000);
    void fetch(sqliteAuthBase + "status", { signal: abort.signal, cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("SQLite auth unavailable");
        return response.json() as Promise<{ mode: string; authenticated: boolean }>;
      })
      .then((status) => {
        if (abort.signal.aborted) return;
        setSqliteAccess(status.mode === "unconfigured" ? "unconfigured" :
          status.authenticated ? "ready" : "locked");
      })
      .catch(() => { if (!abort.signal.aborted) setSqliteAccess("error"); })
      .finally(() => window.clearTimeout(timer));
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [sqliteAuthBase]);

  const loginToSqlite = async () => {
    if (import.meta.env.VITE_NASQO_HYBRID === "1") {
      setSqliteAccess("ready");
      return;
    }
    setSqliteLoginBusy(true);
    setSqliteLoginError("");
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 15_000);
    try {
      const response = await fetch(sqliteAuthBase + "login", {
        method: "POST",
        credentials: "same-origin",
        signal: abort.signal,
        headers: { "Content-Type": "application/json", "X-NASQO-CSRF": "1" },
        body: JSON.stringify({ password: sqlitePassword }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || "تعذر تسجيل الدخول.");
      setSqlitePassword("");
      setSqliteAccess("ready");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setSqliteLoginError("انتهت مهلة التحقق من الدخول؛ تحقق من الاتصال وأعد المحاولة.");
      } else {
        setSqliteLoginError(arabicFeedback(error, "تعذّر تسجيل الدخول. تحقّق من الاتصال وبيانات الدخول."));
      }
    } finally {
      window.clearTimeout(timer);
      setSqliteLoginBusy(false);
    }
  };

  // The database switch is server-controlled. A previously active primary
  // database must never silently fall back to browser/Firestore writes when
  // the central API is unreachable.
  useEffect(() => {
    if (import.meta.env.VITE_NASQO_HYBRID === "1") {
      setPrimaryMode("off");
      return;
    }
    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 5000);
    const statusUrl = new URL("api/smartpro/status", new URL(import.meta.env.BASE_URL, window.location.origin));
    void fetch(statusUrl, { signal: abort.signal, cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("database status unavailable");
        return response.json() as Promise<{ primary?: boolean }>;
      })
      .then(({ primary }) => {
        if (abort.signal.aborted) return;
        if (primary) {
          window.localStorage.setItem("nasqo-smartpro-primary-active", "1");
          setPrimaryMode("on");
        } else {
          window.localStorage.removeItem("nasqo-smartpro-primary-active");
          setPrimaryMode("off");
        }
      })
      .catch(() => {
        if (!abort.signal.aborted || !window.localStorage.getItem("nasqo-smartpro-primary-active")) {
          setPrimaryMode(window.localStorage.getItem("nasqo-smartpro-primary-active") ? "error" : "off");
        } else {
          setPrimaryMode("error");
        }
      })
      .finally(() => window.clearTimeout(timer));
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, []);

  const enterLocalWorkspace = useCallback(async () => {
    if (primaryMode !== "off" || sqliteAccess !== "ready") return;
    setLocalWorkspaceSession(true);
    const localUser = createLocalUserProfile();
    setUser(localUser);
    setAuthReady(true);
    setWorkspaceReady(false);
    setStartupError("");
    // React StrictMode and fast double-taps must not start parallel migrations.
    let pending = localStartPending.current;
    if (!pending) {
      pending = ensureWorkspaceSeeded(localUser.uid, localUser.displayName);
      localStartPending.current = pending;
      void pending.then(
        () => { if (localStartPending.current === pending) localStartPending.current = null; },
        () => { if (localStartPending.current === pending) localStartPending.current = null; },
      );
    }
    try {
      await pending;
      setWorkspaceReady(true);
    } catch (error) {
      // Do not unlock accounting writes against a stale localStorage fallback.
      setStartupError(arabicFeedback(error, "تعذر فتح سجلات التطبيق. أغلق النوافذ الأخرى وأعد المحاولة."));
    }
  }, [primaryMode, sqliteAccess]);

  useEffect(() => {
    if (!authReady || !user || workspaceReady || primaryMode !== "off") return;
    // Only show a real failure, never a speculative "old tab" alarm at 5s.
    const deadline = window.setTimeout(() => {
      setStartupError((previous) => previous ||
        "لم يكتمل استرجاع البيانات المحلية. يمكن إعادة محاولة فتحها دون حذف أي سجل.");
    }, 12_000);
    return () => window.clearTimeout(deadline);
  }, [authReady, user, workspaceReady, primaryMode]);

  useEffect(() => {
    const wantsAutostart =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("autostart") === "1";

    if (primaryMode === "checking" || primaryMode === "error") return;

    // The single SQLite workspace is not Google/Firestore. A stale Firebase
    // session must never replace the local SQLite user or block its writes.
    if (primaryMode === "off") {
      if (sqliteAccess === "ready") {
        void enterLocalWorkspace();
      }
      return;
    }

    const fallbackTimer = window.setTimeout(() => {
      setAuthReady(true);
    }, 1000);

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      window.clearTimeout(fallbackTimer);
      if (nextUser) {
        setLocalWorkspaceSession(false);
        setUser(nextUser);
        setAuthReady(true);
        // Identity is ready. Do not hold the entire mobile UI hostage to
        // getDoc/getDocs/seed writes over a slow mobile network.
        setWorkspaceReady(true);
        setStartupError("");
        setCloudInitializationError("");
        // Legacy central SmartPro mode uses its own server; never seed cloud
        // data from this authentication listener.
      } else if (primaryMode === "on" || (!wantsAutostart && !isLocalWorkspaceSession())) {
        setUser(null);
        setAuthReady(true);
        setWorkspaceReady(false);
        setStartupError("");
        setCloudInitializationError("");
      }
    });
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, [enterLocalWorkspace, primaryMode, sqliteAccess]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError("");
    setLocalWorkspaceSession(false);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(describeGoogleSignInError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  if (sqliteAccess !== "ready") {
    return (
      <div className="nasqo-app" dir="rtl">
        <div className="auth-gate-shell auth-gate-single-panel">
          <main className="auth-gate-main">
            <section className="auth-card">
              <h1>نسقو برو — تسجيل الدخول</h1>
              {sqliteAccess === "checking" ? <p role="status">جارٍ التحقق من صلاحية الدخول...</p> : null}
              {sqliteAccess === "locked" ? (
                <>
                  <p>أدخل كلمة مرور المدير للوصول إلى النظام.</p>
                  <KeyboardInput type="password" aria-label="كلمة مرور المدير"
                    placeholder="كلمة مرور المدير" value={sqlitePassword}
                    onChange={(event) => setSqlitePassword(event.target.value)} />
                  {sqliteLoginError ? <p role="alert" className="auth-error">{sqliteLoginError}</p> : null}
                  <button className="auth-google-btn" disabled={sqliteLoginBusy || !sqlitePassword}
                    onClick={() => void loginToSqlite()} data-testid="sqlite-admin-login">
                    {sqliteLoginBusy ? "جارٍ التحقق..." : "دخول"}
                  </button>
                </>
              ) : null}
              {sqliteAccess === "unconfigured" ? <p role="alert" className="auth-error">
                يجب إعداد كلمة مرور المدير ومفتاح الجلسة في إعدادات الخادم قبل الاستخدام عبر الإنترنت.
              </p> : null}
              {sqliteAccess === "error" ? (
                <>
                  <p role="alert" className="auth-error">تعذر الاتصال بالخادم المحلي دون تغيير البيانات.</p>
                  <button className="auth-google-btn" onClick={() => window.location.reload()}>إعادة المحاولة</button>
                </>
              ) : null}
            </section>
          </main>
        </div>
      </div>
    );
  }

  if (primaryMode === "error") {
    return (
      <div className="nasqo-app" dir="rtl">
        <div className="auth-gate-shell auth-gate-single-panel">
          <main className="auth-gate-main">
            <section className="auth-card">
              <h1>تعذر الاتصال بالإدارة المركزية</h1>
              <p role="alert">لن يتم فتح السجلات المحلية بدلًا من النظام المركزي حتى لا تتوزع التعديلات بين حسابين.</p>
              <button className="auth-google-btn" onClick={() => window.location.reload()}>إعادة الاتصال</button>
            </section>
          </main>
        </div>
      </div>
    );
  }

  if (!authReady || (user && !workspaceReady)) {
    return (
      <div className="nasqo-app" dir="rtl">
        <div className="auth-gate-shell">
          <header className="app-header dashboard-header">
            <div className="header-brand">
              <span className="brand-mark" aria-hidden="true">
                <img src={APP_ICON_URL} alt="" className="app-brand-icon-img" draggable={false} />
              </span>
              <span className="header-copy">
                <strong>نسقو برو</strong>
              </span>
            </div>
          </header>
          <main className="auth-gate-main">
            <section className="auth-card">
              {startupError ? (
                <>
                  <span className="drawer-hero-mark">
                    <img src={APP_ICON_URL} alt="شعار نسقو برو" className="app-brand-icon-img" draggable={false} />
                  </span>
                  <h1>تعذر فتح مساحة العمل</h1>
                  <p role="alert" className="auth-error" data-testid="startup-storage-error">{startupError}</p>
                  <button
                    type="button"
                    className="auth-google-btn"
                    data-testid="startup-retry-button"
                    onClick={() => {
                      if (user?.uid === LOCAL_WORKSPACE_UID) void enterLocalWorkspace();
                      else window.location.reload();
                    }}
                  >
                    <ReloadIcon /> إعادة المحاولة دون حذف البيانات
                  </button>
                  <p>إذا كانت هناك نافذة أخرى للنظام مفتوحة، أغلقها أولًا. لا تمسح بيانات المتصفح أو ذاكرة التطبيق.</p>
                </>
              ) : (
                <>
                  <NasqoBrandLoader size="lg" label="جارٍ تحميل النظام..." testId="startup-brand-loader" />
                  <p>يتم تجهيز بيانات العمل المحفوظة بأمان.</p>
                </>
              )}
            </section>
          </main>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="nasqo-app" dir="rtl">
        <div className="auth-gate-shell">
          <header className="app-header dashboard-header">
            <div className="header-brand">
              <span className="brand-mark" aria-hidden="true">
                <img src={APP_ICON_URL} alt="" className="app-brand-icon-img" draggable={false} />
              </span>
              <span className="header-copy">
                <strong>نسقو برو</strong>
                <small>إدارة الحسابات والمبيعات والمخزون</small>
              </span>
            </div>
          </header>
          <main className="auth-gate-main">
            <section className="auth-card">
              <span className="drawer-hero-mark">
                <img src={APP_ICON_URL} alt="شعار نسقو برو" className="app-brand-icon-img" draggable={false} />
              </span>
              <h1>نسقو برو — إدارة الأعمال والحسابات</h1>
              <p>
                أدر الحسابات، الفواتير، المشتريات والمبيعات، الموارد البشرية والرواتب، والمخازن في نظام واحد متكامل.
              </p>
              {authError ? (
                <p className="auth-error" role="alert">
                  {authError}
                </p>
              ) : null}
                            <div className="auth-gsi-wrap" style={{ display: "flex", flexDirection: "column", gap: "12px", width: "100%", marginTop: "12px" }}>
                {primaryMode === "off" && (
                <button
                  className="auth-google-btn"
                  onClick={() => void enterLocalWorkspace()}
                  data-testid="local-erp-signin-button"
                  style={{ width: "100%", justifyContent: "center" }}
                >
                  <RocketIcon />
                  <span>الدخول السريع — بدء العمل</span>
                </button>
                )}
                <GoogleSignInButton
                  onClick={() => void handleSignIn()}
                  disabled={authBusy}
                  label={authBusy ? "جارٍ تسجيل الدخول..." : "تسجيل الدخول عبر Google"}
                  testId="google-signin-button"
                  fullWidth
                />
              </div>
            </section>
          </main>
        </div>
        <GlobalNasqoBrandLoader />
      </div>
    );
  }

  if (primaryMode === "on") {
    return (
      <div className="nasqo-app" dir="rtl">
        <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح الإدارة المركزية..." />}>
          <SmartProControlScreen key={user.uid} />
        </Suspense>
        <GlobalNasqoBrandLoader />
      </div>
    );
  }

  return (
    <AuthenticatedWorkspace
      key={user.uid}
      user={user}
      cloudInitializationError={cloudInitializationError}
      onLocalSignOut={() => {
        setLocalWorkspaceSession(false);
        setUser(null);
        setWorkspaceReady(false);
        if (import.meta.env.VITE_NASQO_HYBRID === "1") return;
        void fetch(sqliteAuthBase + "logout", {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-NASQO-CSRF": "1" },
        })
          .then(() => fetch(sqliteAuthBase + "status", { cache: "no-store" }))
          .then((r) => (r.ok ? (r.json() as Promise<{ mode: string; authenticated: boolean }>) : null))
          .then((status) => {
            if (!status) return;
            setSqliteAccess(
              status.mode === "unconfigured" ? "unconfigured" : status.authenticated ? "ready" : "locked",
            );
          })
          .catch(() => {});
      }}
      themeMode={themeMode}
      setThemeMode={setThemeMode}
      brandColor={brandColor}
      setBrandColor={setBrandColor}
      resetBrandColor={resetBrandColor}
    />
  );
}

export function AuthenticatedWorkspace({
  user,
  cloudInitializationError,
  onLocalSignOut,
  themeMode,
  setThemeMode,
  brandColor,
  setBrandColor,
  resetBrandColor,
}: {
  user: Pick<User, "uid" | "email" | "displayName" | "photoURL">;
  cloudInitializationError: string;
  onLocalSignOut: () => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  brandColor: string;
  setBrandColor: (hex: string) => void;
  resetBrandColor: () => void;
}) {
  const hybrid = useHybridPresentation();
  const [workspace, setWorkspace] = useState<WorkspaceSettings | null>(null);
  const [currencies, setCurrencies] = useState<CurrencyRecord[]>([]);
  const [accountGroups, setAccountGroups] = useState<AccountGroupRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [cashboxes, setCashboxes] = useState<CashboxRecord[]>([]);
  const [ledger, setLedger] = useState<LedgerEntryRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryItemRecord[]>([]);
  const [categoryCurrencies, setCategoryCurrencies] = usePersistentUiState<Partial<Record<AccountCategory, string>>>(user.uid, "category-currencies", {}, hybrid.isHybrid, (value) => !!value && typeof value === "object" && Object.values(value).every((v) => typeof v === "string"));
  const [statementCurrencies, setStatementCurrencies] = usePersistentUiState<Record<string, string>>(user.uid, "statement-currencies", {}, hybrid.isHybrid, (value) => !!value && typeof value === "object" && Object.values(value).every((v) => typeof v === "string"));
  const [activeStatementAccountId, setActiveStatementAccountId] = useState<string | null>(null);
  const [statementFilter, setStatementFilter] = usePersistentUiState<{
    docKind: "all" | "invoice" | "voucher" | "return" | "quote" | "order";
    sortOrder: "asc" | "desc";
    period: string;
    fromDate: string;
    toDate: string;
    showPreviousBalance: boolean | null;
  }>(user.uid, "statement-filter", {
    docKind: "all",
    sortOrder: "desc",
    period: "الكل",
    fromDate: "",
    toDate: "",
    showPreviousBalance: null,
  }, hybrid.isHybrid, (value) => Boolean(value) && typeof value === "object" && ["all", "invoice", "voucher", "return", "quote", "order"].includes((value as {docKind: string}).docKind) && ["asc", "desc"].includes((value as {sortOrder: string}).sortOrder) && ["period", "fromDate", "toDate"].every((key) => typeof (value as Record<string, unknown>)[key] === "string"));
  const [erpData, setErpData] = useState<ErpWorkspaceData>(() => loadErpWorkspaceData(user.uid));
  const [syncFlags, setSyncFlags] = useState({ accounts: false, ledger: false, inventory: false });
  const [syncError, setSyncError] = useState<string | null>(null);
  const [inventoryEditing, setInventoryEditing] = useState<InventoryItemRecord | undefined>();
  const [retryingSync, setRetryingSync] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [overlay, setOverlay] = useState<OverlayKind>(null);
  const [importReview, setImportReview] = useState<ImportReview | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const importInFlight = useRef(false);
  const [restoreReview, setRestoreReview] = useState<RestoreReview | null>(null);
  const restoreResolver = useRef<((approved: boolean) => void) | null>(null);
  const finishRestoreReview = useCallback((approved: boolean) => {
    setRestoreReview(null);
    restoreResolver.current?.(approved);
    restoreResolver.current = null;
  }, []);
  useBackLayer(Boolean(restoreReview), () => { finishRestoreReview(false); return true; }, 250);
  const [unavailableDraft, setUnavailableDraft] = useState(false);
  useBackLayer(unavailableDraft, () => { setUnavailableDraft(false); return true; }, 200);
  const [pickerMode, setPickerMode] = useState<"statement" | "edit" | "whatsapp" | "search">("statement");
  const [editingAccount, setEditingAccount] = useState<AccountRecord | undefined>();
  const [accountCreateCategory, setAccountCreateCategory] = useState<AccountCategory>("purchases");
  const [transactionTarget, setTransactionTarget] = useState<{
    direction?: "debit" | "credit";
    account?: AccountRecord;
    editingEntry?: LedgerEntryRecord;
  }>({});
  const [exportState, setExportState] = useState<{
    open: boolean;
    kind: ExportKind;
    account?: AccountRecord;
    source?: ReportSource;
  }>({ open: false, kind: "statement" });
  const [dashboardMenuOpen, setDashboardMenuOpen] = useState(false);
  const [invoiceSeed, setInvoiceSeed] = useState<{
    account?: AccountRecord;
    editingEntry?: LedgerEntryRecord;
    intent: InvoiceIntent;
    kindOverride?: "purchase" | "sale";
    cashier?: boolean;
    revision: number;
  }>({ intent: "invoice", revision: 0 });
  const returnOverlay = useRef<OverlayKind>(null);
  const referenceAppRoot=useRef<HTMLDivElement>(null);
  const quickCreateFocusTrigger=useRef<HTMLElement|null>(null);
  const [referenceAccount,setReferenceAccount]=useState<{select:(id:string)=>void;cash:boolean;currency?:string;scope:string}|null>(null);
  const [referenceCashbox,setReferenceCashbox]=useState<{select?:((id:number)=>void);currency:string;scope:string}|null>(null);
  const [referenceWarehouse,setReferenceWarehouse]=useState<{select?:((warehouseId:string)=>void);scope:string}|null>(null);
  const [referenceCurrency,setReferenceCurrency]=useState<{select?:((currencyValue:string)=>void);valueMode:"code"|"nameAr";initialName?:string;scope:string}|null>(null);
  const [referenceAccountGroup,setReferenceAccountGroup]=useState<{select?:((groupId:number)=>void);defaultCurrency?:string;scope:string}|null>(null);
  const [referenceItem,setReferenceItem]=useState<{select?:((item:InventoryItemRecord)=>void);defaultCurrency?:string;initialName?:string;scope:string}|null>(null);
  const [referenceUnit,setReferenceUnit]=useState<{select?:((unitName:string)=>void);initialValue?:string;scope:string}|null>(null);
  const [referenceClassification,setReferenceClassification]=useState<{select?:((classification:string)=>void);initialValue?:string;scope:string}|null>(null);

  const activeQuickCreateStack = useMemo<QuickCreateEntityKind[]>(() => {
    const stack: QuickCreateEntityKind[] = [];
    if (referenceWarehouse) stack.push("warehouse");
    if (referenceAccountGroup) stack.push("accountGroup");
    if (referenceItem) stack.push("inventoryItem");
    if (referenceUnit) stack.push("unit");
    if (referenceClassification) stack.push("itemClassification");
    if (referenceCashbox) stack.push("cashbox");
    if (referenceCurrency) stack.push("currency");
    if (referenceAccount) stack.push("account");
    return stack;
  }, [referenceAccount, referenceAccountGroup, referenceCashbox, referenceClassification, referenceCurrency, referenceItem, referenceUnit, referenceWarehouse]);

  const anyReferenceOpen = activeQuickCreateStack.length > 0;
  useBackLayer(Boolean(importReview) && !anyReferenceOpen, () => { if (!importInFlight.current) setImportReview(null); return true; }, 120);
  const closeWithFocus = useCallback((fn: () => void) => {
    fn();
    restoreParentFocus(quickCreateFocusTrigger.current);
  }, []);
  const { toast, showToast } = useAppToast();

  const openAccountReference=useCallback((select:(id:string)=>void,cash=false,currency?:string)=>{
    const check=canCreateQuickEntity({entityKind:"account",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceAccount({select,cash,currency,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openCashboxReference=useCallback((select:((id:number)=>void)|undefined,currency:string)=>{
    const check=canCreateQuickEntity({entityKind:"cashbox",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceCashbox({select,currency,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openWarehouseReference=useCallback((select?:(warehouseId:string)=>void)=>{
    const check=canCreateQuickEntity({entityKind:"warehouse",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceWarehouse({select,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openCurrencyReference=useCallback((select?:(currencyValue:string)=>void,valueMode:"code"|"nameAr"="nameAr",initialName?:string)=>{
    const check=canCreateQuickEntity({entityKind:"currency",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceCurrency({select,valueMode,initialName,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openAccountGroupReference=useCallback((select?:(groupId:number)=>void,defaultCurrency?:string)=>{
    const check=canCreateQuickEntity({entityKind:"accountGroup",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceAccountGroup({select,defaultCurrency,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openItemReference=useCallback((select?:(item:InventoryItemRecord)=>void,defaultCurrency?:string,initialName?:string)=>{
    const check=canCreateQuickEntity({entityKind:"inventoryItem",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceItem({select,defaultCurrency,initialName,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openUnitReference=useCallback((select?:(unitName:string)=>void,initialValue?:string)=>{
    const check=canCreateQuickEntity({entityKind:"unit",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceUnit({select,initialValue,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  const openClassificationReference=useCallback((select?:(classification:string)=>void,initialValue?:string)=>{
    const check=canCreateQuickEntity({entityKind:"itemClassification",activeStack:activeQuickCreateStack});
    if(!check.allowed){showToast(check.reason??"");return;}
    quickCreateFocusTrigger.current=captureParentFocus();
    setReferenceClassification({select,initialValue,scope:user.uid});
  },[activeQuickCreateStack,showToast,user.uid]);

  useLayoutEffect(()=>{
    if(!anyReferenceOpen)return;
    const background=Array.from(referenceAppRoot.current?.children??[]).filter((node):node is HTMLElement=>node instanceof HTMLElement&&!node.matches('.reference-manager-layer, .reference-account-layer'));
    const previous=background.map(node=>node.inert);
    background.forEach(node=>{node.inert=true;});
    return()=>background.forEach((node,index)=>{node.inert=previous[index];});
  },[anyReferenceOpen]);
  const flowRef = useRef<FlowControls | null>(null);
  const keyboard = useKeyboard();
  const jsonRestoreInputRef = useRef<HTMLInputElement>(null);
  const csvImportInputRef = useRef<HTMLInputElement>(null);
  const itemsImportInputRef = useRef<HTMLInputElement>(null);

  const [printContext, setPrintContext] = useState<{
    kind: ExportKind;
    account?: AccountRecord;
    source?: ReportSource;
  }>({ kind: "statement" });
  const [pendingIncomingFilesCount, setPendingIncomingFilesCount] = useState(0);
  const [incomingBannerDismissed, setIncomingBannerDismissed] = useState(false);
  const [universalDocTarget, setUniversalDocTarget] = useState<Omit<UniversalDocumentActionsModalProps, "open" | "onClose"> | null>(null);
  const [transferAccountId, setTransferAccountId] = useState<string | undefined>();
  const [extendedSettings, setExtendedSettingsState] = useState<ExtendedAppSettings>(() => {
    const initial = readExtendedSettings();
    applyCardAppearanceSettings(initial);
    return initial;
  });
  const [hapticsEnabled, setHapticsEnabledState] = useState<boolean>(() => readHapticsEnabled());
  const [widgetOrder, setWidgetOrderState] = useState<DashboardWidgetId[]>(() => readWidgetOrder());
  const [homeMetricOrder, setHomeMetricOrderState] = useState<HomeMetricId[]>(() => readHomeMetricOrder());
  const [businessSetupOpen, setBusinessSetupOpen] = useState(false);
  const didOfferSetup = useRef(false);
  const [favorites, setFavoritesState] = useState<PinnedFavoriteItem[]>(() => readPinnedFavorites());
  const [lastBackupIso, setLastBackupIso] = useState<string | null>(() => readLastBackupIso());
  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => {
    try {
      const saved = window.localStorage.getItem("nasqo-read-notifs");
      return new Set(saved ? (JSON.parse(saved) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const [dismissedNotifIds, setDismissedNotifIds] = useState<Set<string>>(() => {
    try {
      const saved = window.localStorage.getItem("nasqo-dismissed-notifs");
      return new Set(saved ? (JSON.parse(saved) as string[]) : []);
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    applyCardAppearanceSettings(extendedSettings);
  }, [extendedSettings]);

  const setExtendedSettings = useCallback(
    (next: ExtendedAppSettings) => {
      writeExtendedSettings(next);
      applyCardAppearanceSettings(next);
      setExtendedSettingsState(next);
      hybrid.syncUiPreferences({ extendedSettings: next });
    },
    [hybrid],
  );

  const setHapticsEnabled = useCallback(
    (enabled: boolean) => {
      writeHapticsEnabled(enabled);
      setHapticsEnabledState(enabled);
      hybrid.syncUiPreferences({ hapticsEnabled: enabled });
      if (enabled) triggerHaptic("light");
    },
    [hybrid],
  );

  const setWidgetOrder = useCallback(
    (order: DashboardWidgetId[]) => {
      writeWidgetOrder(order);
      setWidgetOrderState(order);
      hybrid.syncUiPreferences({ widgetOrder: order });
    },
    [hybrid],
  );

  const setHomeMetricOrder = useCallback(
    (order: HomeMetricId[]) => {
      writeHomeMetricOrder(order);
      setHomeMetricOrderState(order);
      hybrid.syncUiPreferences({ homeMetricOrder: order });
    },
    [hybrid],
  );

  const pinFavorite = useCallback(
    (item: PinnedFavoriteItem) => {
      triggerHaptic("pin");
      setFavoritesState((prev) => {
        if (prev.some((f) => f.id === item.id)) return prev;
        const next = [item, ...prev];
        writePinnedFavorites(next);
        hybrid.syncUiPreferences({ favorites: next });
        return next;
      });
    },
    [hybrid],
  );

  const unpinFavorite = useCallback(
    (id: string) => {
      triggerHaptic("light");
      setFavoritesState((prev) => {
        const next = prev.filter((f) => f.id !== id);
        writePinnedFavorites(next);
        hybrid.syncUiPreferences({ favorites: next });
        return next;
      });
    },
    [hybrid],
  );

  // Sync Flutter host-pushed events (theme, currency, UI preferences, route navigation, errors)
  useEffect(() => {
    if (!hybrid.isHybrid) return;
    const unsubs = [
      hybridBridge.onHostEvent<{ mode?: ThemeMode; brandColor?: string }>("themeChanged", (payload) => {
        if (payload?.mode) setThemeMode(payload.mode);
        if (payload?.brandColor) setBrandColor(payload.brandColor);
      }),
      hybridBridge.onHostEvent<{ scope?: string; targetId?: string; currency?: string }>(
        "currencyChanged",
        (payload) => {
          if (!payload?.currency) return;
          if (payload.scope === "statement" && payload.targetId) {
            setStatementCurrencies((prev) => ({ ...prev, [payload.targetId!]: payload.currency! }));
          } else if (payload.scope === "category" && payload.targetId) {
            setCategoryCurrencies((prev) => ({
              ...prev,
              [payload.targetId as AccountCategory]: payload.currency!,
            }));
          }
        },
      ),
      hybridBridge.onHostEvent<HybridUiPreferences>("uiPreferencesUpdated", (prefs) => {
        if (!prefs) return;
        if (prefs.themeMode) setThemeMode(prefs.themeMode);
        if (prefs.brandColor) setBrandColor(prefs.brandColor);
        if (prefs.extendedSettings) {
          const merged = { ...readExtendedSettings(), ...prefs.extendedSettings };
          writeExtendedSettings(merged);
          applyCardAppearanceSettings(merged);
          setExtendedSettingsState(merged);
        }
        if (prefs.homeMetricOrder) {
          writeHomeMetricOrder(prefs.homeMetricOrder);
          setHomeMetricOrderState(prefs.homeMetricOrder);
        }
        if (prefs.widgetOrder) {
          writeWidgetOrder(prefs.widgetOrder);
          setWidgetOrderState(prefs.widgetOrder);
        }
        if (prefs.favorites) {
          writePinnedFavorites(prefs.favorites);
          setFavoritesState(prefs.favorites);
        }
        if (typeof prefs.hapticsEnabled === "boolean") {
          writeHapticsEnabled(prefs.hapticsEnabled);
          setHapticsEnabledState(prefs.hapticsEnabled);
        }
      }),
      hybridBridge.onHostEvent<{ route?: string; params?: Record<string, string> }>(
        "routeChanged",
        (payload) => {
          const route = payload?.route;
          if (!route) return;
          if (route === "dashboard" || route === "home") {
            setOverlay(null);
            setDrawerOpen(false);
            flowRef.current?.reset(dashboardScreen());
          } else if (route === "settings") {
            setOverlay(null);
            flowRef.current?.push(systemSettingsScreen());
          } else if (route === "purchases") {
            setOverlay(null);
            flowRef.current?.push(purchasesScreen("purchases"));
          } else if (route === "sales") {
            setOverlay(null);
            flowRef.current?.push(purchasesScreen("sales"));
          } else if (route === "warehouses") {
            setOverlay(null);
            flowRef.current?.push(warehousesScreen());
          } else if (route === "items") {
            setOverlay(null);
            flowRef.current?.push(itemsScreen());
          } else if (route === "warehouse-balances") {
            setOverlay(null);
            flowRef.current?.push(warehouseBalancesScreen());
          } else if (route === "inventory-valuation") {
            setOverlay(null);
            flowRef.current?.push(inventoryValuationScreen());
          } else if (route === "inventory-transfers") {
            setOverlay(null);
            flowRef.current?.push(inventoryTransfersScreen());
          } else if (route === "inventory-reconciliation") {
            setOverlay(null);
            flowRef.current?.push(inventoryReconciliationScreen());
          } else if (route === "inventory-report") {
            setOverlay(null);
            flowRef.current?.push(inventoryReportScreen());
          } else if (route === "daily-journal") {
            setOverlay(null);
            flowRef.current?.push(dailyJournalScreen());
          } else if (route === "simple-entry") {
            setOverlay(null);
            flowRef.current?.push(simpleEntryScreen());
          } else if (route === "currency" || route === "currency-exchange") {
            setOverlay(null);
            flowRef.current?.push(currencyScreen());
          } else if (route === "reports-hub") {
            setOverlay("reports-hub");
          } else if (route === "trial-balance") {
            setOverlay("trial-balance");
          } else if (route === "cashboxes-report") {
            setOverlay("cashboxes-report");
          } else if ((route === "supplier" || route === "account-statement") && payload?.params?.accountId) {
            setOverlay(null);
            flowRef.current?.push(supplierScreen(payload.params.accountId));
          }
        },
      ),
      hybridBridge.onHostEvent<{ message?: string }>("serviceError", (payload) => {
        if (payload?.message) {
          setSyncError(payload.message);
        }
      }),
    ];
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [hybrid.isHybrid, setBrandColor, setThemeMode]);

  useEffect(() => {
    setErpData(loadErpWorkspaceData(user.uid));
    return subscribeErpCache((next) => {
      setErpData(next);
    });
  }, [user.uid]);

  const erpSaving = useRef(false);
  const updateErpData = useCallback(async (next: ErpWorkspaceData): Promise<boolean> => {
    if (erpSaving.current) return false;
    erpSaving.current=true;
    try { await saveErpWorkspaceData(user.uid,next); return true; }
    catch(error){showToast(error instanceof Error?error.message:"تعذر حفظ السجل");return false;}
    finally {erpSaving.current=false;}
  }, [user.uid]);



  useEffect(() => {
    const unsub = subscribeWorkspace(user.uid, {
      onWorkspace: (ws) => {
        setSyncError(null);
        setWorkspace(ws);
      },
      onCurrencies: setCurrencies,
      onAccountGroups: setAccountGroups,
      onAccounts: (list) => {
        setSyncError(null);
        setAccounts(list);
        setSyncFlags((prev) => (prev.accounts ? prev : { ...prev, accounts: true }));
      },
      onLedger: (list) => {
        setLedger(list);
        setSyncFlags((prev) => (prev.ledger ? prev : { ...prev, ledger: true }));
      },
      onWarehouses: setWarehouses,
      onCashboxes: setCashboxes,
      onInventory: (list) => {
        setInventory(list);
        setSyncFlags((prev) => (prev.inventory ? prev : { ...prev, inventory: true }));
      },
      onError: (err) => {
        setSyncError(arabicFeedback(err, "تعذر تحميل البيانات."));
      },
    });
    return unsub;
  }, [user.uid]);

  const runWithLoader = useCallback(
    async <T,>(label: string, task: () => Promise<T>): Promise<T> =>
      runWithBrandLoader(label, task),
    [],
  );

  const retrySync = useCallback(async () => {
    setRetryingSync(true);
    try {
      await runWithLoader("جارٍ مزامنة وتحديث البيانات...", () =>
        refreshWorkspaceFromServer(user.uid),
      );
      setSyncError(null);
      showToast("تم تحديث البيانات بنجاح");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "تعذر الاتصال بالنظام.";
      setSyncError(msg);
      showToast(msg, 5000);
    } finally {
      setRetryingSync(false);
    }
  }, [runWithLoader, showToast, user.uid]);

  const dismissKeyboard = useCallback(() => {
    // A keyboard dismissal may blur its text editor, but must not erase the
    // named action that opens a dialog. The focus scope needs that origin.
    const action = document.activeElement instanceof HTMLElement &&
      document.activeElement.matches('button,a[href],[role="button"]')
      ? document.activeElement : null;
    keyboard.hide();
    if (action?.isConnected && !action.closest('[inert],[aria-hidden="true"]')) {
      action.focus({ preventScroll: true });
    } else {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement) activeElement.blur();
    }
  }, [keyboard]);

  const dismissForRestore = useRef(dismissKeyboard);
  dismissForRestore.current = dismissKeyboard;
  useEffect(() => {
    const unregister = registerRestoreApproval((review) => new Promise<boolean>(resolve => {
      restoreResolver.current?.(false);
      restoreResolver.current = resolve;
      dismissForRestore.current();
      setRestoreReview(review);
    }));
    return () => { unregister(); restoreResolver.current?.(false); restoreResolver.current = null; };
  }, [user.uid]);

  const openSheet = useCallback((kind: Exclude<SheetKind, null>) => {
    dismissKeyboard();
    setSheet(kind);
  }, [dismissKeyboard]);

  const openDrawer = useCallback(() => {
    dismissKeyboard();
    setDrawerOpen(true);
  }, [dismissKeyboard]);

  const openAccountPicker = useCallback(() => {
    dismissKeyboard();
    setExportState((s) => ({ ...s, open: false }));
    setPickerMode("statement");
    setOverlay("account-picker");
  }, [dismissKeyboard]);

  const openQuickSearch = useCallback(() => {
    dismissKeyboard();
    setExportState((s) => ({ ...s, open: false }));
    setPickerMode("search");
    setOverlay("account-picker");
  }, [dismissKeyboard]);

  const openWhatsAppPicker = useCallback(() => {
    triggerHaptic("light");
    dismissKeyboard();
    setExportState((s) => ({ ...s, open: false }));
    setPickerMode("whatsapp");
    setOverlay("account-picker");
  }, [dismissKeyboard]);

  const openAccountEdit = useCallback(
    (account?: AccountRecord) => {
      dismissKeyboard();
      if (account) {
        setEditingAccount(account);
        setOverlay("account-create-extended");
        return;
      }
      setPickerMode("edit");
      setOverlay("account-picker");
    },
    [dismissKeyboard],
  );

  const openTransaction = useCallback(
    (account?: AccountRecord, editingEntry?: LedgerEntryRecord, direction?: "debit" | "credit") => {
      dismissKeyboard();
      const targetAccount = account ?? accounts.find(a=>a.id===workspace?.referenceDefaults?.accountId);
      setTransactionTarget({ account: targetAccount, editingEntry, direction });
      setOverlay("transaction");
      hybrid.notifyOpenVoucher({ accountId: targetAccount?.id, entryId: editingEntry?.id });
    },
    [accounts, workspace, dismissKeyboard, hybrid],
  );

  const openAccountCreate = useCallback(
    (mode: AccountCreateMode = "compact", defaultCategory: AccountCategory = "purchases") => {
      dismissKeyboard();
      setEditingAccount(undefined);
      setAccountCreateCategory(defaultCategory);
      setOverlay(mode === "extended" ? "account-create-extended" : "account-create-compact");
    },
    [dismissKeyboard],
  );

  const recoverExistingInvoiceDraft = useCallback(() => {
    const saved = readUiState<InvoiceUiDraft | null>(user.uid, "invoice-draft", null, isInvoiceUiDraft);
    if (!saved) return false;
    if (!saved.editingEntryId && ledger.some(entry => entry.id === saved.entryId)) {
      if (removeUiState(user.uid, "invoice-draft")) { showToast("الفاتورة محفوظة بالفعل؛ أُزيلت مسودتها دون تكرار الحفظ."); return false; }
      showToast("الفاتورة محفوظة، لكن تعذر تنظيف المسودة المحلية. أعد فتح التطبيق للتحقق.");
      return true;
    }
    const account = accounts.find((item) => item.id === saved.accountId);
    const entry = saved.editingEntryId ? ledger.find((item) => item.id === saved.editingEntryId && !item.deleted) : undefined;
    if (!canRestoreInvoiceDraft(saved, { accounts, ledger, warehouses, inventory, cashboxes, workspace, currencyCodes: [...currencies.flatMap((item) => [item.code, item.name]), ...CURRENCIES] })) {
      setUnavailableDraft(true);
      return true;
    }
    setInvoiceSeed((seed) => ({ account, editingEntry: entry, intent: saved.intent, cashier: saved.cashier,
      kindOverride: saved.kindOverride, revision: seed.revision + 1 }));
    setOverlay("invoice");
    showToast("استُعيدت المسودة المحلية. تابعها أو تجاهلها صراحةً قبل إنشاء مستند آخر.");
    return true;
  }, [hybrid.isHybrid, user.uid, accounts, ledger, warehouses, inventory, cashboxes, currencies, workspace, showToast]);

  const openInvoice = useCallback(
    (defaultCategory?: AccountCategory, intent: InvoiceIntent = "invoice") => {
      dismissKeyboard();
      if (recoverExistingInvoiceDraft()) return;
      const preferredCurrency = workspace?.userPreferences?.defaultCurrency ?? workspace?.defaultCurrency;
      const matchingAccount = defaultCategory !== "sales" && accounts.find(a=>a.id===workspace?.referenceDefaults?.accountId)?.note?.startsWith("nasqo:default:")
        ? accounts.find(a=>a.note === "nasqo:default:cash-supplier" && a.currency === preferredCurrency) ?? accounts.find(a=>a.id===workspace?.referenceDefaults?.accountId && a.currency===preferredCurrency)
        : accounts.find(a=>a.id===workspace?.referenceDefaults?.accountId && a.currency===preferredCurrency) ?? accounts.find(a=>a.note==="nasqo:default:cash-customer" && a.currency===preferredCurrency);
      const kindOverride =
        defaultCategory === "sales" ? "sale" : defaultCategory === "purchases" ? "purchase" : undefined;
      setInvoiceSeed((value) => ({
        account: matchingAccount,
        editingEntry: undefined,
        intent,
        kindOverride,
        revision: value.revision + 1,
      }));
      setOverlay("invoice");
      hybrid.notifyOpenInvoice({
        intent,
        accountId: matchingAccount?.id,
        kindOverride,
      });
    },
    [accounts, workspace, dismissKeyboard, hybrid, recoverExistingInvoiceDraft],
  );

  const openCashier = useCallback(() => {
    dismissKeyboard();
    if (recoverExistingInvoiceDraft()) return;
    const prefs = workspace?.cashierSettings;
    setInvoiceSeed(value => ({ account: accounts.find(a => a.id === (prefs?.accountId ?? workspace?.referenceDefaults?.accountId)),
      intent: "invoice", kindOverride: "sale", cashier: true, revision: value.revision + 1 }));
    setOverlay("invoice");
  }, [accounts, workspace, dismissKeyboard, recoverExistingInvoiceDraft]);

  const openVendorInvoice = useCallback(
    (account?: AccountRecord, intent: InvoiceIntent = "invoice") => {
      dismissKeyboard();
      if (recoverExistingInvoiceDraft()) return;
      const targetAccount = account ?? accounts.find(a=>a.id===workspace?.referenceDefaults?.accountId);
      const kindOverride = targetAccount ? (targetAccount.category === "sales" ? "sale" : "purchase") : undefined;
      setInvoiceSeed((value) => ({
        account: targetAccount,
        editingEntry: undefined,
        intent,
        kindOverride,
        revision: value.revision + 1,
      }));
      setOverlay("invoice");
      hybrid.notifyOpenInvoice({
        intent,
        accountId: targetAccount?.id,
        kindOverride,
      });
    },
    [accounts, workspace, dismissKeyboard, hybrid, recoverExistingInvoiceDraft],
  );

  const openInvoiceEdit = useCallback(
    (entry: LedgerEntryRecord, account?: AccountRecord) => {
      dismissKeyboard();
      if (recoverExistingInvoiceDraft()) return;
      const targetAccount = account ?? accounts.find((a) => a.id === entry.accountId) ?? accounts[0];
      const entryIntent: InvoiceIntent =
        entry.kind === "quote"
          ? "quote"
          : entry.kind === "order"
            ? "order"
            : entry.kind === "return"
              ? "return"
              : "invoice";
      const kindOverride: "purchase" | "sale" =
        entry.kind === "return"
          ? entry.direction === "debit"
            ? "purchase"
            : "sale"
          : entry.direction === "credit"
            ? "purchase"
            : "sale";
      setInvoiceSeed((value) => ({
        account: targetAccount,
        editingEntry: entry,
        intent: entryIntent,
        kindOverride,
        revision: value.revision + 1,
      }));
      hybrid.notifyOpenInvoice({
        intent: entryIntent,
        accountId: targetAccount?.id,
        entryId: entry.id,
        kindOverride,
      });
      setOverlay("invoice");
    },
    [accounts, dismissKeyboard, hybrid, recoverExistingInvoiceDraft],
  );

  const openLegacyDraft = useCallback((record: LegacyRecord) => {
    dismissKeyboard();
    if (recoverExistingInvoiceDraft()) return;
    try {
      const draft = legacyRecordDraft(record, { accounts, inventory, warehouses, cashboxes,
        currencyCodes: [...currencies.flatMap((item) => [item.code, item.name]), ...CURRENCIES] });
      const existing = ledger.find((item) => item.id === draft.entryId);
      if (existing) {
        if (existing.deleted) throw new Error("سبق إنشاء نسخة من هذا السجل وهي في السلة؛ استعدها من السلة المحلية.");
        setOverlay(null);
        flowRef.current?.push(cashInvoicePreviewScreen(existing.id));
        showToast("سبق حفظ نسخة من هذا السجل؛ فُتحت النسخة الموجودة دون إنشاء مستند مكرر.");
        return;
      }
      if (!isInvoiceUiDraft(draft) || !canRestoreInvoiceDraft(draft, { accounts, inventory, warehouses, ledger, cashboxes, workspace,
        currencyCodes: [...currencies.flatMap((item) => [item.code, item.name]), ...CURRENCIES] })) throw new Error("لا يمكن نقل جميع مراجع المستند إلى مسودة آمنة.");
      if (!writeUiState(user.uid, "invoice-draft", draft)) throw new Error("تعذر حفظ المسودة المحلية؛ لم يُغيّر المستند الأصلي.");
      setInvoiceSeed((seed) => ({ account: accounts.find((item) => item.id === draft.accountId),
        editingEntry: undefined, intent: draft.intent, kindOverride: draft.kindOverride, revision: seed.revision + 1 }));
      setOverlay("invoice");
      showToast("فُتحت نسخة محفوظة كمسودة محلية. الأصل كما هو، ولم يُرحّل أي مبلغ أو مخزون.");
    } catch (error) { showToast(error instanceof Error ? error.message : "تعذر فتح المسودة"); }
  }, [accounts, inventory, warehouses, ledger, currencies, cashboxes, workspace, user.uid, dismissKeyboard, recoverExistingInvoiceDraft, showToast]);

  const openLegacyAccount = useCallback((id: string) => {
    dismissKeyboard();
    if (!accounts.some((account) => account.id === id)) { showToast("الحساب المرتبط غير موجود."); return; }
    setOverlay(null);
    flowRef.current?.push(supplierScreen(id));
  }, [accounts, dismissKeyboard, showToast]);

  const openDashboardMenu = useCallback(() => {
    dismissKeyboard();
    setDashboardMenuOpen((value) => !value);
  }, [dismissKeyboard]);

  const resetWorkspaceToEmptyNow = useCallback(() => {
    dismissKeyboard();
    setOverlay("confirm-reset");
  }, [dismissKeyboard]);

  const seedDemoWorkspaceNow = useCallback(async () => {
    dismissKeyboard();
    try {
      await runWithLoader("جارٍ تجهيز البيانات التجريبية...", () =>
        seedDemoWorkspace(user.uid),
      );
      triggerHaptic("success");
      showToast("تم تحميل بيانات تجريبية في قاعدة البيانات بنجاح.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "تعذر تحميل البيانات التجريبية.");
    }
  }, [dismissKeyboard, runWithLoader, showToast, user.uid]);

  const confirmResetWorkspaceDatabase = useCallback(async () => {
    try {
      await runWithLoader("جارٍ تفريغ قاعدة البيانات...", () =>
        resetLocalWorkspaceDatabase(user.uid),
      );
      setOverlay(null);
      triggerHaptic("success");
      showToast("تم تفريغ البيانات بعد التأكيد.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "تعذر تفريغ البيانات.");
    }
  }, [runWithLoader, showToast, user.uid]);

  const closeOverlay = useCallback(() => {
    dismissKeyboard();
    setOverlay(returnOverlay.current);
    returnOverlay.current = null;
  }, [dismissKeyboard]);

  const findReportSource = (kind:ExportKind,account?:AccountRecord,key?:string) =>
    reportSources.get(key ?? (kind === "statement" ? `statement:${account?.id ?? "missing"}` : kind));
  const openExportMenu = useCallback((kind:ExportKind="statement",account?:AccountRecord,sourceKey?:string)=>{
    dismissKeyboard();const source=findReportSource(kind,account,sourceKey);
    if(!source){showToast("افتح التقرير وحدد حسابه أو نطاقه قبل التصدير");return;}
    setExportState(s=>({open:!s.open,kind,account,source}));
  },[dismissKeyboard]);
  const openPrintOptions = useCallback((kind:ExportKind="statement",account?:AccountRecord,sourceKey?:string)=>{
    dismissKeyboard();const source=findReportSource(kind,account,sourceKey);
    if(!source){showToast("افتح التقرير وحدد حسابه أو نطاقه قبل الطباعة");return;}
    setExportState(s=>({...s,open:false}));setPrintContext({kind,account,source});setOverlay("print-options");
  },[dismissKeyboard]);

  const openBackupModal = useCallback(() => {
    dismissKeyboard();
    setOverlay("backup-name");
  }, [dismissKeyboard]);

  const openGoogleDriveModal = useCallback(() => {
    dismissKeyboard();
    setOverlay("google-drive");
  }, [dismissKeyboard]);

  const [restoringLocalBackup, setRestoringLocalBackup] = useState(false);
  const runNativeLocalRestore = useMemo(
    () =>
      createNativeLocalRestoreRunner({
        invokeRestore: () =>
          hybridBridge.invoke<"restoreLocalBackup", { nativeRestored?: boolean; cancelled?: boolean }>(
            "restoreLocalBackup",
            { workspaceId: user.uid },
          ),
        onPendingChange: pending => {
          // The app can be killed after SQLite commit but before the native
          // success dialog is dismissed. Retire only this rebuildable cache.
          if (pending) removeUiState(`${user.uid}:owner`, "home-summary");
          setRestoringLocalBackup(pending);
        },
        reload: () => {
          // A replacement can reuse a local workspace ID and source hash.
          removeUiState(`${user.uid}:owner`, "home-summary");
          window.location.reload();
        },
        onError: (message) => showToast(message),
      }),
    [showToast, user.uid],
  );

  const openFullSqliteImport = useCallback(() => {
    dismissKeyboard();
    if(hybrid.isHybrid){
      void runNativeLocalRestore();
      return;
    }
    setOverlay("full-sqlite-import");
  }, [dismissKeyboard,hybrid,runNativeLocalRestore]);

  const setCategoryCurrency = useCallback(
    (category: AccountCategory, currency: string) => {
      setCategoryCurrencies((prev) => ({ ...prev, [category]: currency }));
      hybrid.notifyCurrencyChanged("category", currency, category);
    },
    [hybrid],
  );

  const setStatementCurrency = useCallback(
    (accountId: string, currency: string) => {
      setStatementCurrencies((prev) => ({ ...prev, [accountId]: currency }));
      hybrid.notifyCurrencyChanged("statement", currency, accountId);
    },
    [hybrid],
  );

  const openTransferModal = useCallback(
    (accountId?: string) => {
      dismissKeyboard();
      setTransferAccountId(accountId);
      setOverlay("transfer");
    },
    [dismissKeyboard],
  );

  const openTrialBalance = useCallback(() => {
    dismissKeyboard();
    setOverlay("trial-balance");
  }, [dismissKeyboard]);

  const openAccountGroups = useCallback(() => {
    dismissKeyboard();
    setOverlay("account-groups");
  }, [dismissKeyboard]);

  const openChartOfAccounts = useCallback(() => {
    dismissKeyboard();
    setOverlay("chart-of-accounts");
  }, [dismissKeyboard]);

  const openCashboxesReport = useCallback(() => {
    dismissKeyboard();
    setOverlay("cashboxes-report");
  }, [dismissKeyboard]);

  const openReportsHub = useCallback(() => {
    dismissKeyboard();
    setOverlay("reports-hub");
  }, [dismissKeyboard]);

  const openCurrenciesManager = useCallback(() => {
    dismissKeyboard();
    setOverlay("currencies-manager");
  }, [dismissKeyboard]);

  const currencyCodes = useMemo<string[]>(() => {
    const names = currencies.map((c) => c.name.trim()).filter(Boolean);
    return names.length > 0 ? Array.from(new Set(names)) : ["ريال"];
  }, [currencies]);

  const buildBackupJsonString = useCallback(
    async (backupName: string = "nasqo-backup", exportedAt: string = new Date().toISOString()) => {
      const payload = await fetchUnifiedJsonExport(user.uid);
      if (!payload || typeof payload !== "object" || !(payload as Record<string, unknown>).sqliteSnapshot) {
        throw new Error("تعذر إنشاء نسخة كاملة من قاعدة العمل؛ لم تُرفع أو تُستبدل أي نسخة.");
      }
      return JSON.stringify({ ...payload, name: backupName, exportedAt }, null, 2);
    }, [user.uid],
  );

  const saveLocalNamedBackup = useCallback(
    async (backupName: string): Promise<LocalBackupSaveResult> => {
      return runWithLoader("جارٍ تجهيز وتصدير النسخة الاحتياطية...", async () => {
        if (hybrid.isHybrid) {
          const saved = await hybrid.exportLocalBackup(backupName);
          if (!saved) return "cancelled";
          setLastBackupIso(recordLastBackupNow());
          return "saved";
        }
        const exportedAt = new Date().toISOString();
        const fileName = buildLocalBackupDownloadName(backupName);
        await downloadFile(fileName, await buildBackupJsonString(backupName, exportedAt), "application/json;charset=utf-8");
        showToast("طُلب تنزيل النسخة. تحقق من قائمة التنزيلات في المتصفح.");
        return "requested";
      });
    },
    [buildBackupJsonString, runWithLoader, showToast, user.uid, hybrid],
  );

  const saveCloudNamedBackup = useCallback(
    async (backupName: string): Promise<LocalBackupSaveResult | void> => {
      return runWithLoader<LocalBackupSaveResult | void>("جارٍ رفع النسخة الاحتياطية إلى Google Drive...", async () => {
        const exportedAtIso = new Date().toISOString();
        const fileName = buildLocalBackupDownloadName(backupName);
        if (hybrid.isHybrid) {
          const token = getGoogleAccessToken() ?? (await connectGoogleDrive()).accessToken;
          const folder = await findOrCreateDriveFolder(token, "NASQO Pro Backups");
          const saved = await nativeDriveCall<{id?:string;name?:string;cancelled?:boolean}>("backupNative", {name:fileName,parentId:folder.id});
          if (saved.cancelled) return "cancelled";
          if (!saved.id) return; // Unknown outcome: no success, timestamp, or automatic retry.
          setLastBackupIso(recordLastBackupNow(exportedAtIso));
          showToast(`تم حفظ النسخة في Google Drive: ${saved.name ?? fileName}`);
          return "saved";
        }
        let token = getGoogleAccessToken();
        if (!token) token = (await connectGoogleDrive()).accessToken;
        let uploaded: { id?: string } | undefined;
        try {
          const folder = await findOrCreateDriveFolder(token, "NASQO Pro Backups");
          uploaded = await uploadFileToDrive(token, {
            name:fileName, content:await buildBackupJsonString(backupName, exportedAtIso),
            mimeType:"application/json", parentId:folder.id,
            description:"نسخة احتياطية كاملة لنظام نسقو برو ERP",
          });
        } catch (error) {
          // Only established expired-auth recovery; no generic upload retry.
          if (!(error instanceof DriveAuthExpiredError)) throw error;
          const auth = await connectGoogleDrive();
          const folder = await findOrCreateDriveFolder(auth.accessToken, "NASQO Pro Backups");
          uploaded = await uploadFileToDrive(auth.accessToken, {
            name:fileName, content:await buildBackupJsonString(backupName, exportedAtIso),
            mimeType:"application/json", parentId:folder.id,
            description:"نسخة احتياطية كاملة لنظام نسقو برو ERP",
          });
        }
        if (!uploaded?.id) return;
        let trackingFailed = false;
        try {
          await createCloudBackupRecord(user.uid, {
            name:backupName, accountsCount:accounts.length, ledgerCount:ledger.length,
            warehousesCount:warehouses.length, inventoryCount:inventory.length, exportedAtIso,
          });
        } catch { trackingFailed = true; }
        setLastBackupIso(recordLastBackupNow(exportedAtIso));
        showToast(trackingFailed
          ? "حُفظ الملف في Google Drive، لكن تعذر تحديث سجل النسخ المحلي. لا حاجة لإعادة رفعه."
          : `تم حفظ النسخة في Google Drive: ${fileName}`);
        return "saved";
      });
    },
    [accounts.length, buildBackupJsonString, inventory.length, ledger.length,
      runWithLoader, showToast, user.uid, warehouses.length, hybrid.isHybrid],
  );

  const triggerJsonBackup = useCallback(() => {
    openBackupModal();
  }, [openBackupModal]);

  const restoreBackupRef = useRef<((bytes: Uint8Array, fileName: string) => Promise<void>) | null>(null);

  const triggerJsonRestore = useCallback(() => {
    if (hybrid.isHybrid) {
      void runNativeLocalRestore();
      return;
    }
    jsonRestoreInputRef.current?.click();
  }, [hybrid, runNativeLocalRestore]);

  const openImportReview = useCallback((kind: ImportReview["kind"], bytes: Uint8Array, fileName: string) => {
    if (bytes.length > MAX_IMPORT_BYTES) throw new Error("حجم ملف الاستيراد يتجاوز 8 ميغابايت.");
    dismissKeyboard();
    setImportReview({
      kind,
      bytes,
      fileName,
      defaultCurrency: workspace?.defaultCurrency || "ريال",
      ...(kind === "items" ? { existingItems: inventory, currencies: currencyCodes } : {}),
    });
  }, [currencyCodes, dismissKeyboard, inventory, workspace?.defaultCurrency]);

  const triggerTableImport = useCallback((kind: ImportReview["kind"]) => {
    if (hybrid.isHybrid) {
      void hybrid.pickFile({ purpose: kind === "items" ? "import-items" : "import-accounts-csv", accept: kind === "items" ? [".xlsx", ".xls", ".csv", ".tsv", ".txt"] : [".csv", ".txt"] })
        .then(picked => {
          if (!picked?.base64Content) return;
          if (picked.base64Content.length > MAX_IMPORT_BYTES * 4 / 3 + 8) throw new Error("حجم ملف الاستيراد يتجاوز 8 ميغابايت.");
          const binary = atob(picked.base64Content);
          openImportReview(kind, Uint8Array.from(binary, c => c.charCodeAt(0)), picked.fileName || (kind === "items" ? "items.xlsx" : "accounts.csv"));
        })
        .catch(err => showToast(err instanceof Error ? err.message : "تعذر فتح ملف الاستيراد."));
      return;
    }
    (kind === "items" ? itemsImportInputRef : csvImportInputRef).current?.click();
  }, [hybrid, openImportReview, showToast]);
  const triggerCsvImport = useCallback(() => triggerTableImport("accounts"), [triggerTableImport]);
  const triggerItemsImport = useCallback(() => triggerTableImport("items"), [triggerTableImport]);

  const confirmTableImport = async (
    rows: AccountCardImport[] | ImportedInventoryItemInput[],
    options?: { keepOpen?: boolean },
  ): Promise<{ inserted: number; skipped: number; total: number } | undefined> => {
    if (!importReview || importInFlight.current) return undefined;
    importInFlight.current = true;
    setImportBusy(true);
    try {
      const result = await runWithLoader<{inserted: number; skipped: number; total: number}>("جارٍ حفظ البطاقات الجديدة...", () => importReview.kind === "accounts"
        ? importAccountCardsBatch(user.uid, rows as AccountCardImport[])
        : importInventoryItemsBatch(user.uid, rows as ImportedInventoryItemInput[], { mode: "skip" }));
      if (!options?.keepOpen) {
        setImportReview(null);
      }
      triggerHaptic("success");
      showToast(`اكتمل الاستيراد: ${result.inserted} بطاقة جديدة • ${result.skipped} موجودة تم تجاوزها.`, 6000);
      return result;
    } catch (err) {
      throw err instanceof Error ? err : new Error("تعذر الاستيراد؛ راجع الملف قبل إعادة المحاولة.");
    } finally { importInFlight.current = false; setImportBusy(false); }
  };

  const restoreBackupFromBytes = useCallback(
    async (bytes: Uint8Array, fileName: string = "backup.json") => {

        try {
          let effectiveBytes = bytes;
          if (
            effectiveBytes.length >= 2 &&
            effectiveBytes[0] === 0x1f &&
            effectiveBytes[1] === 0x8b &&
            typeof DecompressionStream !== "undefined"
          ) {
            try {
              const copy = new Uint8Array(effectiveBytes);
              const ds = new DecompressionStream("gzip");
              const buf = await new Response(new Blob([copy]).stream().pipeThrough(ds)).arrayBuffer();
              effectiveBytes = new Uint8Array(buf);
            } catch {
              // Fall through with original bytes if not a valid gzip stream
            }
          }
          const inspection = inspectBackupBytes(effectiveBytes, fileName);

          if (inspection.kind === "encrypted") {
            triggerHaptic("warning");
            showToast(
              `الملف ${fileName} مشفّر بكلمة مرور؛ يرجى تصدير نسخة غير مشفرة لإتمام الاستعادة`,
            );
            return;
          }

          if (inspection.kind === "zip") {
            triggerHaptic("warning");
            showToast(
              `الملف ${fileName} مضغوط؛ فك الضغط أولًا ثم اختر ملف النسخة الاحتياطية بالداخل`,
            );
            return;
          }

          if (inspection.kind === "sql") {
            const report = await importSmartProSqlIntoServer(user.uid, inspection.sqlText, fileName, true);
            const imported = (report.imported as Record<string, number>) ?? {};
            triggerHaptic("success");
            showToast(
              `تمت استعادة ${fileName} بنجاح (الصناديق: ${imported.accountGroups ?? 0} • الحسابات: ${imported.accounts ?? 0} • القيود: ${imported.ledgerEntries ?? 0} • الأصناف: ${imported.inventoryItems ?? 0})`,
            );
            return;
          }

          if (inspection.kind === "sqlite") {
            const res = await importSqliteBytesIntoServer(user.uid, effectiveBytes, fileName, "restore", undefined, true);
            const added = (res.result as { added?: Record<string, number> } | undefined)?.added ?? {};
            triggerHaptic("success");
            showToast(
              `تمت استعادة ${fileName} وتجهيز النظام بنجاح (الصناديق: ${added.accountGroups ?? 0} • الحسابات: ${added.accounts ?? 0} • الحركات: ${added.ledger ?? 0} • الأصناف: ${added.inventory ?? 0})`,
            );
            return;
          }

          if (inspection.kind === "invalid-json") {
            triggerHaptic("warning");
            showToast(`تم رفض الملف ${fileName}: ${inspection.reason}`, 6000);
            return;
          }

          if (inspection.kind !== "json") {
            triggerHaptic("warning");
            showToast("تعذر قراءة ملف النسخة الاحتياطية — اختر ملف نسخة احتياطية صالح", 5000);
            return;
          }

          const jsonRes = await restoreJsonBackupIntoServer(
            user.uid,
            inspection.payload as Record<string, unknown>, fileName,
          );
          const r = jsonRes.restored ?? {};
          triggerHaptic("success");
          showToast(
            `تمت استعادة ${fileName} بالكامل (المجموعات: ${r.accountGroups ?? 0} • الحسابات: ${r.accounts ?? 0} • القيود: ${r.ledger ?? 0} • البنود: ${r.invoiceLines ?? 0} • الأصناف: ${r.inventory ?? 0})`,
          );
        } catch (err) {
          triggerHaptic("warning");
          if (err instanceof UncertainWriteError) {
            showToast(err.message, 7500);
          } else {
            showToast(
              err instanceof Error && err.message
                ? `تعذر استعادة النسخة: ${err.message}`
                : "تعذر قراءة ملف النسخة الاحتياطية — تأكد من سلامة الملف",
              5500,
            );
          }
        }
    },
    [runWithLoader, showToast, user.uid],
  );
  restoreBackupRef.current = restoreBackupFromBytes;

  const handleJsonFileRestore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await restoreBackupFromBytes(new Uint8Array(buffer), file.name);
  };

  const readTableImportFile = async (event: ChangeEvent<HTMLInputElement>, kind: ImportReview["kind"]) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error("حجم ملف الاستيراد يتجاوز 8 ميغابايت.");
      openImportReview(kind, new Uint8Array(await file.arrayBuffer()), file.name);
    } catch (err) { showToast(err instanceof Error ? err.message : "تعذر قراءة الملف."); }
  };
  const handleCsvAccountImport = (event: ChangeEvent<HTMLInputElement>) => readTableImportFile(event, "accounts");
  const handleItemsFileImport = (event: ChangeEvent<HTMLInputElement>) => readTableImportFile(event, "items");

  const handleSignOut = useCallback(async () => {
    setDrawerOpen(false);
    if(hybrid.isHybrid){
      try{await signOutUser();showToast("تم تسجيل الخروج من Google؛ قاعدة العمل المحلية محفوظة.");}
      catch(err){showToast(err instanceof Error?err.message:"تعذر تسجيل الخروج.");}
      return;
    }
    if (user.uid === LOCAL_WORKSPACE_UID) {
      onLocalSignOut();
      return;
    }
    await signOutUser();
  }, [onLocalSignOut, user.uid,hybrid.isHybrid,showToast]);

  const syncing = !(syncFlags.accounts && syncFlags.ledger && syncFlags.inventory);

  useEffect(() => {
    if (syncing || !workspace || didOfferSetup.current) return;
    didOfferSetup.current = true;
    const fresh = !workspace.settingsRecovery && !workspace.businessProfile && !workspace.legacySourceSha && !ledger.length && !inventory.length &&
      accounts.every(a => a.note?.startsWith("nasqo:system:") || a.note?.startsWith("nasqo:default:"));
    if (fresh && !readUiState(user.uid, "invoice-draft", null, isInvoiceUiDraft)) { keyboard.hide(); setBusinessSetupOpen(true); }
  }, [syncing, workspace, ledger.length, inventory.length, accounts, user.uid]);
  useEffect(() => {
    if (workspace?.settingsRecovery === "blocked") {
      showToast("تعذّر التحقق من الإعدادات المالية. احتفظ بالبيانات واستعد نسخة سليمة قبل الترحيل.");
    } else if (workspace?.settingsRecovery === "preferences") {
      showToast("عُرضت الإعدادات السليمة فقط. يمكنك مراجعة تفضيلاتك وحفظها مجددًا.");
    }
  }, [workspace?.settingsRecovery, showToast]);
  const appliedPreferences = useRef("");
  useEffect(() => {
    if (!workspace?.userPreferences) return;
    const p = workspace.userPreferences, b = workspace.businessProfile;
    const identity = JSON.stringify([workspace.id, p.theme, p.homeColumns, b?.backupReminderOnExit]);
    if (appliedPreferences.current === identity) return;
    appliedPreferences.current = identity;
    setThemeMode(p.theme);
    setExtendedSettings({ ...readExtendedSettings(), homeColumns: String(p.homeColumns) as ExtendedAppSettings["homeColumns"], ...(b ? { backupReminderOnExit: b.backupReminderOnExit } : {}) });
  }, [workspace?.userPreferences, workspace?.businessProfile, workspace?.id, setThemeMode, setExtendedSettings]);

  const didRestoreUi = useRef(false);
  useEffect(() => {
    if (hybrid.isHybrid || syncing || !workspace || workspace.id !== user.uid || didRestoreUi.current) return;
    didRestoreUi.current = true;
    recoverExistingInvoiceDraft();
  }, [hybrid.isHybrid, syncing, workspace, user.uid, recoverExistingInvoiceDraft]);
  useEffect(() => {
    if (!hybrid.isHybrid || syncing || !workspace || workspace.id !== user.uid || !flowRef.current || didRestoreUi.current) return;
    const resolve = (id: string): FlowScreen | null => {
      if (id === "dashboard") return dashboardScreen();
      if (id.startsWith("supplier-")) {
        const accountId = id.slice("supplier-".length);
        return accounts.some((account) => account.id === accountId) ? supplierScreen(accountId) : null;
      }
      if (id.startsWith("accounts-")) {
        const match = /^accounts-(purchases|sales|clients|employees|transfers|shop)-(all|[0-9]+)$/.exec(id);
        if (!match) return null;
        const group = match[2] === "all" ? undefined : accountGroups.find((g) => g.id === Number(match[2]));
        if (match[2] !== "all" && !group) return null;
        return purchasesScreen(match[1] as AccountCategory, group?.id, group?.name);
      }
      if (id.startsWith("invoice-preview-")) {
        const entryId = id.slice("invoice-preview-".length);
        return ledger.some((entry) => entry.id === entryId && !entry.deleted) ? cashInvoicePreviewScreen(entryId) : null;
      }
      if (id.startsWith("inventory-report-")) {
        const warehouseId = id.slice("inventory-report-".length);
        return warehouseId === "all" ? inventoryReportScreen() : warehouses.some((w) => w.id === warehouseId) ? inventoryReportScreen(warehouseId) : null;
      }
      for (const [prefix, factory] of [["simple-entry-", simpleEntryScreen], ["currency-exchange-", currencyScreen]] as const) {
        if (id.startsWith(prefix)) {
          const accountId = id.slice(prefix.length);
          return accountId === "default" ? factory() : accounts.some((account) => account.id === accountId) ? factory(accountId) : null;
        }
      }
      const simple: Record<string, () => FlowScreen> = { shop: shopScreen, warehouses: warehousesScreen,
        "items-catalog": itemsScreen, "warehouse-balances": warehouseBalancesScreen,
        "inventory-valuation": inventoryValuationScreen, "inventory-transfers": inventoryTransfersScreen,
        "inventory-reconciliation": inventoryReconciliationScreen, "daily-journal": dailyJournalScreen,
        "analytics-dashboard": analyticsDashboardScreen, "system-settings": systemSettingsScreen,
        "reference-defaults": referenceDefaultsScreen, "cashier-settings": cashierSettingsScreen, "whatsapp-settings": whatsappSettingsScreen,
        "file-center": () => fileCenterScreen("incoming") };
      return simple[id]?.() ?? null;
    };
    const restored = readValidatedRoutes(user.uid, (id) => Boolean(resolve(id)));
    didRestoreUi.current = true;
    for (const id of restored.slice(1)) {
      const screen = resolve(id);
      if (screen) flowRef.current.push(screen);
    }
    const draft = readUiState<InvoiceUiDraft | null>(user.uid, "invoice-draft", null, isInvoiceUiDraft);
    if (draft && canRestoreInvoiceDraft(draft, { accounts, ledger, warehouses, inventory, cashboxes, workspace, currencyCodes: [...currencies.flatMap((item) => [item.code, item.name]), ...CURRENCIES] })) {
      setInvoiceSeed((seed) => ({ account: accounts.find((a) => a.id === draft.accountId),
        editingEntry: ledger.find((e) => e.id === draft.editingEntryId), intent: draft.intent, cashier: draft.cashier,
        kindOverride: draft.kindOverride, revision: seed.revision + 1 }));
      setOverlay("invoice");
    } else if (draft) setUnavailableDraft(true);
    const activeForm = readUiState<Record<string, unknown> | null>(user.uid, "active-form", null,
      (value) => Boolean(value) && typeof value === "object" && typeof (value as Record<string, unknown>).kind === "string");
    if (activeForm?.kind === "screen" && typeof activeForm.screenId === "string" && !restored.includes(activeForm.screenId)) {
      const screen = resolve(activeForm.screenId);
      if (screen) flowRef.current.push(screen);
    }
    if (activeForm?.kind === "transaction") {
      const account = typeof activeForm.accountId === "string" ? accounts.find((item) => item.id === activeForm.accountId) : undefined;
      const entry = typeof activeForm.editingEntryId === "string" ? ledger.find((item) => item.id === activeForm.editingEntryId && !item.deleted) : undefined;
      if ((!activeForm.accountId || account) && (!activeForm.editingEntryId || entry)) {
        setTransactionTarget({ account, editingEntry: entry }); setOverlay("transaction");
      }
    }
    if (activeForm?.kind === "account") {
      const account = typeof activeForm.accountId === "string" ? accounts.find((item) => item.id === activeForm.accountId) : undefined;
      if (!activeForm.accountId || account) {
        setEditingAccount(account);
        if (["purchases", "sales", "clients", "employees", "transfers", "shop"].includes(String(activeForm.defaultCategory))) {
          setAccountCreateCategory(activeForm.defaultCategory as AccountCategory);
        }
        if (draft) returnOverlay.current = "invoice";
        setOverlay(activeForm.mode === "compact" ? "account-create-compact" : "account-create-extended");
      }
    }
  }, [hybrid.isHybrid, syncing, workspace, user.uid, accounts, ledger, warehouses, accountGroups, inventory, cashboxes, currencies]);

  useEffect(() => {
    if (!hybrid.isHybrid) return;
    const saveRoutes = (event: Event) => {
      if (!didRestoreUi.current || workspace?.id !== user.uid) return;
      const ids = (event as CustomEvent<unknown>).detail;
      if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) writeUiState(user.uid, "flow-stack", ids);
    };
    window.addEventListener("nasqo:flow-change", saveRoutes);
    return () => window.removeEventListener("nasqo:flow-change", saveRoutes);
  }, [hybrid.isHybrid, workspace?.id, user.uid]);

  const notifications = useMemo(
    () =>
      (workspace?.businessProfile?.notificationsEnabled === false ? [] : computeWorkspaceNotifications(accounts, ledger, warehouses, inventory, workspace, new Date(), {
        lastBackupIso,
      })).filter((n) => !dismissedNotifIds.has(n.id)),
    [accounts, dismissedNotifIds, inventory, lastBackupIso, ledger, warehouses, workspace],
  );

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !readNotifIds.has(n.id)).length,
    [notifications, readNotifIds],
  );

  useEffect(() => {
    let active = true;
    const syncIncomingCount = () => {
      void getFileEngineState()
        .then((st) => {
          if (!active) return;
          setPendingIncomingFilesCount(st.pendingIncomingCount || 0);
          if ((st.pendingIncomingCount || 0) > 0) setIncomingBannerDismissed(false);
        })
        .catch(() => {});
    };
    syncIncomingCount();
    const unsub = subscribeFileEngineEvents(() => {
      syncIncomingCount();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user.uid]);

  const openFileCenter = useCallback((tab: FileCenterTab = "incoming") => {
    dismissKeyboard();
    setDrawerOpen(false);
    setOverlay(null);
    flowRef.current?.push(fileCenterScreen(tab));
  }, [dismissKeyboard]);

  const openUniversalDocActions = useCallback((target: Omit<UniversalDocumentActionsModalProps, "open" | "onClose">) => {
    dismissKeyboard();
    setUniversalDocTarget(target);
  }, [dismissKeyboard]);

  const openUniversalDocActionsFromPrintContext = useCallback(() => {
    const src = printContext.source;
    if (!src) {
      showToast("افتح التقرير وحدد حسابه أو نطاقه أولًا.");
      return;
    }
    const kind = printContext.kind;
    const acc = printContext.account;
    openUniversalDocActions({
      title: acc ? `مستندات كشف الحساب — ${acc.name}` : "مستندات ومشاركة التقرير",
      sourceKind: kind === "statement" ? "statement" : kind === "inventory" ? "inventory" : "report",
      entityType: acc ? "account" : "report",
      entityId: acc ? acc.id : `${kind}-report`,
      defaultFormatId: "pdf",
      availableFormats: ["pdf", "xlsx", "csv", "png", "json"],
      onOpenFileCenter: (tab) => openFileCenter(tab || "exports"),
      onStatus: (msg) => showToast(msg),
      onBuildBytes: async (formatId: SupportedFileFormatId): Promise<BuiltDocumentPayload> => {
        const rep = await src(false);
        const dateStamp = new Date().toISOString().slice(0, 10);
        const baseName = `nasqo-${rep.kind}-${dateStamp}`;
        if (formatId === "xlsx") {
          return {
            bytes: await reportXlsxBytes(rep),
            fileName: `${baseName}.xlsx`,
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          };
        }
        if (formatId === "csv") {
          const rows = [
            rep.columns.map((c) => neutralizeSpreadsheetFormulaCell(c)).join(","),
            ...rep.rows.map((r) =>
              r.cells.map((c) => `"${neutralizeSpreadsheetFormulaCell(c).replace(/"/g, '""')}"`).join(","),
            ),
          ];
          return {
            bytes: new TextEncoder().encode(`\uFEFF${rows.join("\r\n")}`),
            fileName: `${baseName}.csv`,
            mimeType: "text/csv;charset=utf-8",
          };
        }
        if (formatId === "json") {
          return {
            bytes: new TextEncoder().encode(JSON.stringify(rep, null, 2)),
            fileName: `${baseName}.json`,
            mimeType: "application/json",
          };
        }
        if (formatId === "png") {
          const pages = await renderReportPages(rep);
          const blob = await new Promise<Blob>((resolve, reject) =>
            pages[0].toBlob((b) => (b ? resolve(b) : reject(new Error("تعذر إنشاء الصورة"))), "image/png"),
          );
          return {
            bytes: new Uint8Array(await blob.arrayBuffer()),
            fileName: `${baseName}.png`,
            mimeType: "image/png",
          };
        }
        const pages = await renderReportPages(rep);
        const { jsPDF } = await import("jspdf");
        const pdf = new jsPDF({ unit: "px", format: [1240, 1754], hotfixes: ["px_scaling"] });
        pages.forEach((p, idx) => {
          if (idx) pdf.addPage([1240, 1754]);
          pdf.addImage(p.toDataURL("image/png"), "PNG", 0, 0, 1240, 1754, undefined, "FAST");
        });
        return {
          bytes: new Uint8Array(pdf.output("arraybuffer")),
          fileName: `${baseName}.pdf`,
          mimeType: "application/pdf",
        };
      },
    });
  }, [openFileCenter, openUniversalDocActions, printContext, showToast]);

  const handleMarkNotificationRead = useCallback((id: string) => {
    setReadNotifIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      try {
        window.localStorage.setItem("nasqo-read-notifs", JSON.stringify([...next]));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const handleMarkAllNotificationsRead = useCallback(() => {
    setReadNotifIds((prev) => {
      const next = new Set(prev);
      notifications.forEach((n) => next.add(n.id));
      try {
        window.localStorage.setItem("nasqo-read-notifs", JSON.stringify([...next]));
      } catch {
        // Ignore
      }
      return next;
    });
  }, [notifications]);

  const handleDismissNotification = useCallback((id: string) => {
    setDismissedNotifIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      try {
        window.localStorage.setItem("nasqo-dismissed-notifs", JSON.stringify([...next]));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const handleSelectNotification = useCallback(
    (notif: WorkspaceNotification) => {
      setOverlay(null);
      if (notif.targetType === "invoice" && notif.targetId) {
        flowRef.current?.push(cashInvoicePreviewScreen(notif.targetId));
      } else if (notif.targetType === "account" && notif.targetId) {
        flowRef.current?.push(supplierScreen(notif.targetId));
      } else if (notif.targetType === "inventory") {
        flowRef.current?.push(inventoryReportScreen());
      } else if (notif.targetType === "settings") {
        flowRef.current?.push(systemSettingsScreen());
      }
    },
    [],
  );

  const launchFavorite = useCallback(
    (fav: PinnedFavoriteItem) => {
      triggerHaptic("light");
      const flow = flowRef.current;
      const t = fav.target;
      if (t.kind === "route" && flow) {
        if (t.route === "inventory-report") flow.push(inventoryReportScreen());
        else if (t.route === "daily-journal") flow.push(dailyJournalScreen());
        else if (t.route === "purchases") flow.push(purchasesScreen("purchases"));
        else if (t.route === "sales") flow.push(purchasesScreen("sales"));
        else if (t.route === "currency") flow.push(currencyScreen());
        else if (t.route === "shop") flow.push(shopScreen());
      } else if (t.kind === "account" && flow) {
        flow.push(supplierScreen(t.accountId));
      } else if (t.kind === "action") {
        if (t.action === "new-invoice") openInvoice("sales");
        else if (t.action === "new-purchase") openInvoice("purchases");
        else if (t.action === "new-contact") openAccountCreate("extended", "clients");
        else if (t.action === "qr-scan") {
          dismissKeyboard();
          setOverlay("qr-scanner");
        }
      }
    },
    [dismissKeyboard, openAccountCreate, openInvoice],
  );

  const openErpModule = useCallback(
    (moduleId: ErpModuleId) => {
      dismissKeyboard();
      flowRef.current?.push(erpModuleScreen(moduleId));
    },
    [dismissKeyboard],
  );

  const ctx = useMemo<LiveWorkspaceState>(
    () => ({
      uid: user.uid,
      userEmail: user.email ?? "",
      workspace,
      currencies,
      currencyCodes,
      accountGroups,
      accounts,
      cashboxes,
      ledger,
      warehouses,
      inventory,
      categoryCurrencies,
      setCategoryCurrency,
      statementCurrencies,
      setStatementCurrency,
      activeStatementAccountId,
      setActiveStatementAccountId,
      statementFilter,
      setStatementFilter,
      erpData,
      updateErpData,
      openErpModule,
      restoringLocalBackup,
      syncing,
      syncError,
      retryingSync,
      retrySync,
      flowRef,
      openDrawer,
      openSheet,
      openAccountPicker,
      openQuickSearch,
      openAccountEdit,
      openTransaction,
      openAccountCreate,
      openAccountReference,
      openCashboxReference,
      openWarehouseReference,
      openCurrencyReference,
      openAccountGroupReference,
      openItemReference,
      openUnitReference,
      openClassificationReference,
      activeQuickCreateStack,
      openCashier,
      openInvoice,
      openVendorInvoice,
      openInvoiceEdit,
      openDashboardMenu,
      resetWorkspaceToEmptyNow,
      seedDemoWorkspaceNow,
      openExportMenu,
      openPrintOptions,
      openBackupModal,
      openGoogleDriveModal,
      openFullSqliteImport,
      openTransferModal,
      openTrialBalance,
      openAccountGroups,
      openChartOfAccounts,
      openCashboxesReport,
      openReportsHub,
      openCurrenciesManager,
      openInventoryAdd: () => {
        dismissKeyboard();
        setInventoryEditing(undefined);
        setOverlay(null);
        if (canonicalMasterRouteFor("ordinary-add-item") === "items-catalog") {
          flowRef.current?.push(itemsScreen("create"));
        }
      },
      openInventoryEdit: (item: InventoryItemRecord) => {
        dismissKeyboard();
        setInventoryEditing(item);
        setOverlay(null);
        flowRef.current?.push(itemsScreen("browse", item.id));
      },
      openBusinessSetup: () => { keyboard.hide(); setBusinessSetupOpen(true); },
      openSettings: () => {
        dismissKeyboard();
        flowRef.current?.push(systemSettingsScreen());
      },
      openTrash: () => setOverlay("trash"),
      openNotifications: () => {
        triggerHaptic("light");
        dismissKeyboard();
        setOverlay("notifications");
      },
      openQrScanner: () => {
        triggerHaptic("light");
        dismissKeyboard();
        setOverlay("qr-scanner");
      },
      openWhatsAppPicker,
      unreadNotificationsCount,
      themeMode,
      setThemeMode,
      brandColor,
      setBrandColor,
      resetBrandColor,
      hapticsEnabled,
      setHapticsEnabled,
      extendedSettings,
      setExtendedSettings,
      widgetOrder,
      setWidgetOrder,
      homeMetricOrder,
      setHomeMetricOrder,
      favorites,
      pinFavorite,
      unpinFavorite,
      launchFavorite,
      lastBackupIso,
      showToast,
      runWithLoader,
      triggerJsonBackup,
      triggerJsonRestore,
      triggerCsvImport,
      triggerItemsImport,
      openFileCenter,
      openUniversalDocActions,
      openImportReview,
      restoreBackupFromBytes,
      buildBackupJsonString,
      handleSignOut,
    }),
    [
      accountGroups,
      accounts,
      activeStatementAccountId,
      brandColor,
      cashboxes,
      categoryCurrencies,
      currencies,
      currencyCodes,
      statementFilter,
      dismissKeyboard,
      erpData,
      extendedSettings,
      favorites,
      handleSignOut,
      hapticsEnabled,
      homeMetricOrder,
      inventory,
      lastBackupIso,
      launchFavorite,
      ledger,
      openAccountCreate,
      openAccountReference,
      openCashboxReference,
      openWarehouseReference,
      openCurrencyReference,
      openAccountGroupReference,
      openItemReference,
      openUnitReference,
      openClassificationReference,
      activeQuickCreateStack,
      openAccountEdit,
      openAccountGroups,
      openAccountPicker,
      openQuickSearch,
      openBackupModal,
      openCashboxesReport,
      openReportsHub,
      openChartOfAccounts,
      openCurrenciesManager,
      openGoogleDriveModal,
      openFullSqliteImport,
      openFileCenter,
      openUniversalDocActions,
      openImportReview,
      restoreBackupFromBytes,
      buildBackupJsonString,
      openDashboardMenu,
      resetWorkspaceToEmptyNow,
      seedDemoWorkspaceNow,
      openDrawer,
      openErpModule,
      openExportMenu,
      openCashier,
      openInvoice,
      openInvoiceEdit,
      openPrintOptions,
      openSheet,
      openTransaction,
      openTransferModal,
      openTrialBalance,
      openVendorInvoice,
      openWhatsAppPicker,
      pinFavorite,
      resetBrandColor,
      setBrandColor,
      setCategoryCurrency,
      setExtendedSettings,
      setHapticsEnabled,
      setHomeMetricOrder,
      setStatementCurrency,
      statementFilter,
      setThemeMode,
      setWidgetOrder,
      showToast,
      runWithLoader,
      statementCurrencies,
      restoringLocalBackup,
      syncing,
      syncError,
      retryingSync,
      retrySync,
      themeMode,
      triggerCsvImport,
      triggerItemsImport,
      triggerJsonBackup,
      triggerJsonRestore,
      unpinFavorite,
      unreadNotificationsCount,
      updateErpData,
      user.email,
      user.uid,
      warehouses,
      widgetOrder,
      workspace,
    ],
  );

  const initial = useMemo(() => dashboardScreen(), []);

  const navigateFromDrawer = (target: DrawerTarget) => {
    setDrawerOpen(false);
    if (target === "dashboard") {
      flowRef.current?.reset(dashboardScreen());
      return;
    }
    if (
      target === "erp-hub" ||
      target === "erp-finance" ||
      target === "erp-hr" ||
      target === "erp-crm" ||
      target === "erp-procurement" ||
      target === "erp-manufacturing"
    ) {
      flowRef.current?.push(erpModuleScreen(target));
      return;
    }
    if (target === "accounts") {
      openAccountGroups();
      return;
    }
    if (target === "currency") {
      flowRef.current?.push(currencyScreen());
      return;
    }
    if (target === "quotes" || target === "orders") {
      if (target === "quotes" && hybrid.isHybrid) setOverlay("quotes-list");
      else openVendorInvoice(undefined, target === "quotes" ? "quote" : "order");
      return;
    }
    if (target === "warehouses") {
      flowRef.current?.push(warehousesScreen());
      return;
    }
    if (target === "inventory-report") {
      flowRef.current?.push(inventoryReportScreen());
      return;
    }
    if (target === "items") {
      flowRef.current?.push(itemsScreen());
      return;
    }
    if (target === "warehouse-balances") {
      flowRef.current?.push(warehouseBalancesScreen());
      return;
    }
    if (target === "inventory-valuation") {
      flowRef.current?.push(inventoryValuationScreen());
      return;
    }
    if (target === "inventory-transfers") {
      flowRef.current?.push(inventoryTransfersScreen());
      return;
    }
    if (target === "inventory-reconciliation") {
      flowRef.current?.push(inventoryReconciliationScreen());
      return;
    }
    if (target === "shop") {
      flowRef.current?.push(shopScreen());
      return;
    }
    if (target === "purchases") {
      flowRef.current?.push(purchasesScreen("purchases"));
      return;
    }
    if (target === "whatsapp") {
      flowRef.current?.push(whatsappSettingsScreen());
      return;
    }
    if (target === "daily-journal") {
      flowRef.current?.push(dailyJournalScreen());
      return;
    }
    if (target === "analytics-dashboard") {
      flowRef.current?.push(analyticsDashboardScreen());
      return;
    }
    if (target === "trash") {
      setOverlay("trash");
      return;
    }
    if (target === "settings") {
      flowRef.current?.push(systemSettingsScreen());
      return;
    }
    if (target === "file-center") {
      openFileCenter("incoming");
      return;
    }
  };

  const reportExportBusy=useRef(false);
  const outputReport = async(source:ReportSource|undefined,format:"pdf"|"excel"|"image",mode:"save"|"share"|"print",all=false,confirmation=false)=>{
    if(reportExportBusy.current)return;
    reportExportBusy.current=true;
    try{if(!source)throw new Error("سياق التقرير مفقود؛ افتح التقرير من جديد");
      await runWithBrandLoader("جارٍ تجهيز التقرير المحدد...",async()=>{
        let report=await source(all);
        if(confirmation){if(report.kind!=="statement")throw new Error("مصادقة الرصيد تتطلب كشف حساب محدد");report={...report,title:"مصادقة الرصيد — "+report.scope.account,confirmation:true,rows:[]};}
        const result=await exportReport(report,format,mode);
        showToast(reportOutputOutcomeText(result));
      });
    }catch(error){showToast(error instanceof Error?error.message:"تعذر إنشاء التقرير");}
    finally{reportExportBusy.current=false;}
  };
  const handleExportAction = (kind:ExportKind,action:"pdf-print"|"pdf-share"|"excel"|"excel-share"|"balance"|"import")=>{
    setExportState(s=>({...s,open:false}));
    if(action==="import"){triggerCsvImport();return;}
    if(action==="pdf-print"){setPrintContext({kind,account:exportState.account,source:exportState.source});setOverlay("print-options");return;}
    void outputReport(exportState.source,action.startsWith("excel")?"excel":"pdf",action.endsWith("share")?"share":"save",false,action==="balance");
  };

  // Hardware/system Back closes transient UI before navigating the screen stack.
  // At the dashboard the history guard keeps the installed PWA in the app.
  useBackLayer(Boolean(overlay) && !["invoice", "transaction", "account-create-compact", "account-create-extended"].includes(overlay ?? ""),
    () => { closeOverlay(); return true; }, 50);
  useBackLayer(Boolean(sheet), () => { setSheet(null); return true; }, 40);
  useBackLayer(drawerOpen, () => { setDrawerOpen(false); return true; }, 30);
  useBackLayer(dashboardMenuOpen, () => { setDashboardMenuOpen(false); return true; }, 30);
  useBackLayer(exportState.open, () => { setExportState((state) => ({ ...state, open: false })); return true; }, 30);
  const handleSystemBack = () => {
    if (businessSetupOpen) { window.dispatchEvent(new Event("nasqo:setup-back")); return true; }
    if (keyboard.visible) { keyboard.hide(); return true; }
    if (consumeBackLayer()) return true;
    if (overlay) { closeOverlay(); return true; }
    if (drawerOpen) { setDrawerOpen(false); return true; }
    if (dashboardMenuOpen) { setDashboardMenuOpen(false); return true; }
    if (exportState.open) { setExportState((current) => ({ ...current, open: false })); return true; }
    if (sheet) { setSheet(null); return true; }
    return false;
  };

  return (
    <WorkspaceContext.Provider value={ctx}>
      <BusinessTimeZoneContext.Provider value={workspace?.businessProfile?.timezone ?? DEFAULT_BUSINESS_TIME_ZONE}>
      <UiResumeWorkspaceContext.Provider value={hybrid.isHybrid ? workspace?.id ?? "" : ""}>
      <div ref={referenceAppRoot} className={`nasqo-app${anyReferenceOpen ? " has-reference-manager" : ""}`} dir="rtl">
        {pendingIncomingFilesCount > 0 && !incomingBannerDismissed ? (
          <div className="nuf-incoming-banner" role="status" data-testid="incoming-files-banner">
            <span>وصلت ملفات واردة بانتظار المراجعة والاعتماد ({pendingIncomingFilesCount}) — لم يُرحّل أي شيء تلقائيًا</span>
            <div className="nuf-inline-row">
              <button type="button" className="ref-btn blue" onClick={() => openFileCenter("incoming")}>
                فتح صندوق الواردة
              </button>
              <button type="button" className="nuf-mini-btn" aria-label="إخفاء التنبيه" onClick={() => setIncomingBannerDismissed(true)}>
                ×
              </button>
            </div>
          </div>
        ) : null}
        <MotionConfig reducedMotion="user">
          <FlowStack initial={initial} onSystemBack={handleSystemBack} />
        </MotionConfig>
        {businessSetupOpen && workspace ? <BusinessSetupModal workspace={workspace} warehouses={warehouses} cashboxes={cashboxes} currencies={currencyCodes}
          onClose={() => setBusinessSetupOpen(false)} onSaved={() => showToast("تم حفظ التهيئة والتفضيلات")}
          onImport={() => { setBusinessSetupOpen(false); ctx.openFullSqliteImport(); }} /> : null}
        {importReview ? <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح المراجعة..." />}><DataImportReview review={{ ...importReview, currencies: currencyCodes, ...(importReview.kind === "items" ? { existingItems: inventory } : {}) }} busy={importBusy} isHybrid={hybrid.isHybrid} onQuickCreateCurrency={(onSelect, initialName) => openCurrencyReference(onSelect, "nameAr", initialName)} onCancel={() => { if (!importInFlight.current) setImportReview(null); }} onConfirm={confirmTableImport} /></Suspense> : null}
        {restoreReview ? <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح الاستعادة..." />}><RestoreReviewDialog review={restoreReview} onFinish={finishRestoreReview} /></Suspense> : null}
        {unavailableDraft ? <div className="center-modal-layer" style={{ zIndex: 1000 }}>
          <button className="center-modal-backdrop" aria-label="الاحتفاظ بالمسودة" onClick={() => setUnavailableDraft(false)} />
          <section className="transaction-modal" style={{ zIndex: 1 }} role="alertdialog" aria-modal="true" aria-label="تعذر استعادة المسودة">
            <h2>تعذر استعادة المسودة بأمان</h2>
            <p>أحد الحسابات أو الأصناف أو المخازن المرتبطة لم يعد متاحًا. المسودة محفوظة محليًا ولم تُرحّل.</p>
            <div className="form-modal-actions">
              <button onClick={() => setUnavailableDraft(false)}>الاحتفاظ بالمسودة</button>
              <button onClick={() => {
                const draft = readUiState<InvoiceUiDraft | null>(user.uid, "invoice-draft", null, isInvoiceUiDraft);
                if (draft && new PendingSubmissionStore().has(user.uid, draft.entryId)) { showToast("تأكيد الحفظ معلق؛ لا يمكن تجاهل المسودة قبل التحقق من السجل."); return; }
                if (removeUiState(user.uid, "invoice-draft")) setUnavailableDraft(false);
                else showToast("تعذر إزالة المسودة المحلية.");
              }}>تجاهل المسودة صراحةً</button>
            </div>
          </section>
        </div> : null}
        {user.uid !== LOCAL_WORKSPACE_UID && syncing && cloudInitializationError ? (
          <div className="nasqo-cloud-hydration-lock" role="status" data-testid="cloud-hydration-lock">
            <section>
              <h2>واجهة نسق برو جاهزة</h2>
              <p>{cloudInitializationError || "جارٍ جلب السجلات الحقيقية من حساب Google. التعديل المالي متوقف لحين اكتمال المزامنة؛ لن نعرض بيانات تخمينية."}</p>
              <button type="button" onClick={() => window.location.reload()}>إعادة الاتصال دون حذف البيانات</button>
            </section>
          </div>
        ) : null}
        <AppDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onNavigate={navigateFromDrawer}
        />
        <DashboardAddMenu open={dashboardMenuOpen} onClose={() => setDashboardMenuOpen(false)} />
        <ExportSideMenu
          open={exportState.open}
          kind={exportState.kind}
          onClose={() => setExportState((s) => ({ ...s, open: false }))}
          onSelectAction={(action) => handleExportAction(exportState.kind, action)}
        />
        <InvoiceModal
          key={invoiceSeed.revision}
          cashier={invoiceSeed.cashier}
          initialAccount={invoiceSeed.account}
          editingEntry={invoiceSeed.editingEntry}
          intent={invoiceSeed.intent}
          kindOverride={invoiceSeed.kindOverride}
          open={overlay === "invoice"}
          onClose={closeOverlay}
          onAddAccount={() => {
            returnOverlay.current = "invoice";
            openAccountCreate("extended");
          }}
        />
        <AccountPickerModal
          open={overlay === "account-picker"}
          title={
            pickerMode === "edit"
              ? "تعديل بيانات حساب"
              : pickerMode === "whatsapp"
                ? "مراسلة عبر واتساب"
                : pickerMode === "search"
                  ? "البحث السريع"
                  : "كشف حساب"
          }
          onClose={() => setOverlay(null)}
          onAddAccount={() => openAccountCreate("compact")}
          onConfirm={(account) => {
            if (pickerMode === "edit") {
              setEditingAccount(account);
              setOverlay("account-create-compact");
            } else if (pickerMode === "whatsapp") {
              setOverlay(null);
              void shareAccountStatementViaWhatsApp({
                account,
                ledger,
                companyName: workspace?.companyName,
                formatBalanceGreeting: (balanceAbs, tone) =>
                  buildAccountBalanceMessage(
                    account,
                    balanceAbs,
                    tone,
                    workspace?.companyName,
                    extendedSettings,
                  ),
                showToast,
              });
            } else {
              setOverlay(null);
              flowRef.current?.push(supplierScreen(account.id));
            }
          }}
        />
        <TransactionModal
          open={overlay === "transaction"}
          initialAccount={transactionTarget.account}
          initialDirection={transactionTarget.direction}
          editingEntry={transactionTarget.editingEntry}
          onClose={() => setOverlay(null)}
        />
        <AccountCreateModal
          key={editingAccount?.id ?? `new-${accountCreateCategory}-${overlay}`}
          initialAccount={editingAccount}
          defaultCategory={accountCreateCategory}
          mode="compact"
          open={overlay === "account-create-compact"}
          onClose={() => setOverlay(null)}
        />
        <AccountCreateModal
          key={editingAccount?.id ?? `ext-${accountCreateCategory}-${overlay}`}
          initialAccount={editingAccount}
          defaultCategory={accountCreateCategory}
          mode="extended"
          open={overlay === "account-create-extended"}
          onClose={closeOverlay}
        />
        {referenceCashbox?<CashboxReferenceManager workspace={user.uid} currency={referenceCashbox.currency} boxes={cashboxes} accounts={accounts} blocked={Boolean(referenceAccount||referenceCurrency)} onSelect={referenceCashbox.select?((id)=>{if(referenceCashbox.scope===user.uid)referenceCashbox.select?.(id);}):undefined} onClose={()=>closeWithFocus(()=>setReferenceCashbox(null))} onAddAccount={select=>openAccountReference(select,true,referenceCashbox.currency)}/>:null}
        {referenceWarehouse?<ReferenceWarehouseDialog warehouses={warehouses} blocked={Boolean(referenceAccount||referenceCurrency||referenceCashbox)} onSelect={referenceWarehouse.select?((id)=>{if(referenceWarehouse.scope===user.uid)referenceWarehouse.select?.(id);}):undefined} onCreateWarehouse={(draft)=>saveWarehouse(user.uid,draft,warehouses)} onClose={()=>closeWithFocus(()=>setReferenceWarehouse(null))}/>:null}
        {referenceAccountGroup?<ReferenceAccountGroupDialog groups={accountGroups} currencyCodes={currencyCodes} defaultCurrency={referenceAccountGroup.defaultCurrency??workspace?.defaultCurrency??"ريال"} blocked={Boolean(referenceAccount||referenceCurrency)} onSelect={referenceAccountGroup.select?((id)=>{if(referenceAccountGroup.scope===user.uid)referenceAccountGroup.select?.(id);}):undefined} onSaveGroup={(draft)=>saveAccountGroup(user.uid,draft)} onQuickCreateCurrency={(onSelect)=>openCurrencyReference(onSelect,"nameAr")} onClose={()=>closeWithFocus(()=>setReferenceAccountGroup(null))}/>:null}
        {referenceItem?<ReferenceItemCreateDialog existingItems={inventory} defaultCurrency={referenceItem.defaultCurrency??workspace?.defaultCurrency??"ريال"} currencyCodes={currencyCodes} supportedUnits={workspace?.catalogDictionaries?.units} supportedClassifications={workspace?.catalogDictionaries?.classifications} initialName={referenceItem.initialName} blocked={Boolean(referenceCurrency||referenceAccount||referenceUnit||referenceClassification)} onCreateItem={async(candidate)=>{const createdId=await createInventoryItem(user.uid,candidate);const matched=inventory.find(i=>i.id===createdId)??({id:createdId,ownerId:user.uid,name:candidate.name,classification:candidate.classification,unit:candidate.unit??"حبة",quantity:0,avgCost:0,sellingPrice:candidate.sellingPrice??0,defaultPurchasePrice:candidate.defaultPurchasePrice??null,currencyCode:candidate.currencyCode??workspace?.defaultCurrency??"ريال",sku:candidate.sku,unit2:candidate.unit2,count2:candidate.count2,sprice2:candidate.sprice2,unit3:candidate.unit3,count3:candidate.count3,sprice3:candidate.sprice3,defaultUnit:candidate.defaultUnit??1,expiryDate:candidate.expiryDate,minThreshold:candidate.minThreshold,warehouseId:"",isActive:candidate.isActive!==false,catalogOnly:true} as InventoryItemRecord);if(referenceItem.scope===user.uid)referenceItem.select?.(matched);return matched;}} onQuickCreateCurrency={(onSelect)=>openCurrencyReference(onSelect,"nameAr")} onQuickCreateUnit={(onSelect)=>openUnitReference(onSelect)} onQuickCreateClassification={(onSelect)=>openClassificationReference(onSelect)} onClose={()=>closeWithFocus(()=>setReferenceItem(null))}/>:null}
        {referenceUnit?<ReferenceDictionaryDialog kind="unit" existingValues={[...(workspace?.catalogDictionaries?.units??[]),...inventory.flatMap(i=>[i.unit,i.unit2??"",i.unit3??""]).filter(Boolean)]} initialValue={referenceUnit.initialValue} blocked={Boolean(referenceCurrency||referenceAccount)} onSaveValue={async(val)=>{await saveCatalogDictionary(user.uid,"unit",val);showToast(`تمت إضافة الوحدة «${val}»`);}} onSelect={referenceUnit.select?((val)=>{if(referenceUnit.scope===user.uid)referenceUnit.select?.(val);}):undefined} onClose={()=>closeWithFocus(()=>setReferenceUnit(null))}/>:null}
        {referenceClassification?<ReferenceDictionaryDialog kind="classification" existingValues={[...(workspace?.catalogDictionaries?.classifications??[]),...inventory.map(i=>i.classification??"").filter(Boolean)]} initialValue={referenceClassification.initialValue} blocked={Boolean(referenceCurrency||referenceAccount)} onSaveValue={async(val)=>{await saveCatalogDictionary(user.uid,"classification",val);showToast(`تمت إضافة التصنيف «${val}»`);}} onSelect={referenceClassification.select?((val)=>{if(referenceClassification.scope===user.uid)referenceClassification.select?.(val);}):undefined} onClose={()=>closeWithFocus(()=>setReferenceClassification(null))}/>:null}
        {referenceCurrency?<ReferenceCurrencyDialog currencies={currencies} valueMode={referenceCurrency.valueMode} initialName={referenceCurrency.initialName} blocked={Boolean(referenceAccount)} onSelect={referenceCurrency.select?((val)=>{if(referenceCurrency.scope===user.uid)referenceCurrency.select?.(val);}):undefined} onSaveCurrency={(draft)=>saveCurrencyRecord(user.uid,draft)} onClose={()=>closeWithFocus(()=>setReferenceCurrency(null))}/>:null}
        {referenceAccount?<ReferenceAccountManager cash={referenceAccount.cash} currency={referenceAccount.currency} onSelect={id=>{if(referenceAccount.scope===user.uid)referenceAccount.select(id);closeWithFocus(()=>setReferenceAccount(null));}} onClose={()=>closeWithFocus(()=>setReferenceAccount(null))}/>:null}
        <TrashModal open={overlay === "trash"} onClose={() => setOverlay(null)} onLegacyDraft={openLegacyDraft} onLegacyAccount={openLegacyAccount} />
        <QuotesListModal open={overlay === "quotes-list"} onClose={() => setOverlay(null)} onLegacyDraft={openLegacyDraft} onLegacyAccount={openLegacyAccount} />
        <TrialBalanceModal open={overlay === "trial-balance"} onClose={() => setOverlay(null)} />
        <AccountGroupsModal open={overlay === "account-groups"} onClose={() => setOverlay(null)} />
        <ChartOfAccountsModal open={overlay === "chart-of-accounts"} onClose={() => setOverlay(null)} />
        <CashboxesReportModal open={overlay === "cashboxes-report"} onClose={() => setOverlay(null)} />
        <ReportsHubModal
          open={overlay === "reports-hub"}
          onClose={() => setOverlay(null)}
          uid={user.uid}
          accounts={accounts}
          ledger={ledger}
          inventory={inventory}
          warehouses={warehouses}
          cashboxes={cashboxes}
          currencyCodes={currencyCodes}
          defaultCurrency={workspace?.defaultCurrency ?? "ريال"}
          onOpenCashboxes={openCashboxesReport}
          onOpenTrialBalance={openTrialBalance}
          onOpenInventoryMovements={() => flowRef.current?.push(inventoryReportScreen())}
        />
        <CurrenciesModal open={overlay === "currencies-manager"} onClose={() => setOverlay(null)} />
        <ResetDatabaseConfirmModal
          open={overlay === "confirm-reset"}
          onClose={() => setOverlay(null)}
          onConfirm={confirmResetWorkspaceDatabase}
        />
        <PrintOptionsModal open={overlay === "print-options"} subjectLabel={printContext.account?.name}
          showAllCurrencies={printContext.kind === "statement"} onClose={closeOverlay}
          onOutput={(format,mode,all)=>void outputReport(printContext.source,format,mode,all)}
          onOpenAdvanced={openUniversalDocActionsFromPrintContext} />
        {universalDocTarget ? (
          <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ تجهيز المستند..." />}>
            <UniversalDocumentActionsModal
              open
              onClose={() => setUniversalDocTarget(null)}
              title={universalDocTarget.title}
              sourceKind={universalDocTarget.sourceKind}
              entityType={universalDocTarget.entityType}
              entityId={universalDocTarget.entityId}
              defaultFormatId={universalDocTarget.defaultFormatId}
              availableFormats={universalDocTarget.availableFormats}
              onBuildBytes={universalDocTarget.onBuildBytes}
              onOpenFileCenter={universalDocTarget.onOpenFileCenter}
              onImportSelectedFile={universalDocTarget.onImportSelectedFile}
              onStatus={universalDocTarget.onStatus}
              allowImport={universalDocTarget.allowImport}
            />
          </Suspense>
        ) : null}
        <BackupNameModal
          open={overlay === "backup-name"}
          onClose={() => setOverlay(null)}
          onSaveLocal={saveLocalNamedBackup}
          showUnencryptedNotice={hybrid.isHybrid}
          onSaveToGoogle={saveCloudNamedBackup}
        />
        <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح مركز البيانات..." />}>
        {overlay === "full-sqlite-import" ? (
          <FullSqliteImportModal
          open
          onClose={() => setOverlay(null)}
          workspaceId={user.uid}
          liveWorkspace={workspace}
          liveAccounts={accounts}
          liveWarehouses={warehouses}
          liveInventory={inventory}
          liveLedger={ledger}
          onNotify={showToast}
          />
        ) : null}
        </Suspense>
        <GoogleDriveModal
          open={overlay === "google-drive"}
          onClose={() => setOverlay(null)}
          buildBackupPayloadJson={(backupName) => buildBackupJsonString(backupName)}
          onBackupUploaded={(fileName) => {
            const savedIso = recordLastBackupNow();
            setLastBackupIso(savedIso);
            if(hybrid.isHybrid)return;
            void createCloudBackupRecord(user.uid, {
              name: fileName,
              accountsCount: accounts.length,
              ledgerCount: ledger.length,
              warehousesCount: warehouses.length,
              inventoryCount: inventory.length,
              exportedAtIso: savedIso,
            });
          }}
          onRestoreBackupBytes={restoreBackupFromBytes}
          onNotify={showToast}
        />
        <TransferModal
          workspace={workspace}
          open={overlay === "transfer"}
          uid={user.uid}
          accounts={accounts}
          cashboxes={cashboxes}
          currencyOptions={currencyCodes}
          ledger={ledger}
          defaultAccountId={transferAccountId}
          onClose={() => setOverlay(null)}
          onManageAccount={(select,cash,cur)=>openAccountReference(select,Boolean(cash),cur)}
          onManageCashbox={(select,currency)=>openCashboxReference(select,currency)}
          onManageCurrency={(select)=>openCurrencyReference(select,"nameAr")}
          onCreateAccount={() => {
            returnOverlay.current = "transfer";
            openAccountCreate("extended");
          }}
          onNotify={showToast}
          onSendWhatsApp={(account, message) => void openWhatsAppChat(account, message, showToast)}
          onGenerateImage={(data) => {
            void runWithBrandLoader(
              "جارٍ تصدير صورة سند الحوالة...",
              async () => {
                const saved=await exportSummaryAsPngImage({
                  filename: `nasqo-transfer-${Date.now()}.png`,
                  companyName: workspace?.companyName || "نسقو برو",
                  title: data.title,
                  subtitle: data.subtitle,
                  accentColor: extendedSettings.reportColor || brandColor,
                  rows: data.rows,
                  footerNote: extendedSettings.statementFooterNote,
                });
                showToast(saved?"تم حفظ صورة سند الحوالة":"تم إلغاء حفظ الصورة");
              },
              { minDurationMs: 420 },
            ).catch(err=>showToast(err instanceof Error?err.message:"تعذر حفظ صورة الحوالة"));
          }}
        />
        <NotificationCenter
          open={overlay === "notifications"}
          onClose={() => setOverlay(null)}
          notifications={notifications}
          readIds={readNotifIds}
          onMarkRead={handleMarkNotificationRead}
          onMarkAllRead={handleMarkAllNotificationsRead}
          onDismiss={handleDismissNotification}
          onSelectNotification={handleSelectNotification}
          importedRecords={<LegacyRecordsPanel kind="alerts" onAccount={openLegacyAccount} />}
        />
        {overlay === "qr-scanner" ? (
          <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح الماسح..." />}>
            <QrScannerModal
          open={overlay === "qr-scanner"}
          onClose={() => setOverlay(null)}
          uid={user.uid}
          inventory={inventory}
          warehouses={warehouses}
          onNotify={showToast}
          onOpenInventoryReport={() => {
            setOverlay(null);
            flowRef.current?.push(inventoryReportScreen());
          }}
            />
          </Suspense>
        ) : null}

        <input
          ref={jsonRestoreInputRef}
          data-testid="restore-backup-file-input"
          type="file"
          accept=".sql,.back,.sqlite,.sqlite3,.db,.json,application/json,application/x-sqlite3,text/plain,application/octet-stream"
          style={{ display: "none" }}
          onChange={handleJsonFileRestore}
        />
        <input
          ref={csvImportInputRef}
          type="file"
          accept=".csv,text/csv"
          style={{ display: "none" }}
          onChange={handleCsvAccountImport}
        />
        <input
          ref={itemsImportInputRef}
          data-testid="import-items-file-input"
          type="file"
          accept=".xlsx,.xls,.csv,.tsv,.txt,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          style={{ display: "none" }}
          onChange={handleItemsFileImport}
        />

        <BottomSheet
          open={sheet !== null}
          onOpenChange={(open) => !open && setSheet(null)}
          title={sheetTitle(sheet)}
          description={sheetDescription(sheet)}
          snap={0.6}
        >
          <SheetContent kind={sheet} setKind={setSheet} />
        </BottomSheet>

        <GlobalNasqoBrandLoader logoUrl={extendedSettings.logoDataUrl || undefined} />

        {toast ? (
          <div className="app-toast" role="status" aria-live="polite">
            {isPositiveNotice(toast) ? <CheckCircledIcon /> : <InfoCircledIcon style={{ color: "currentColor" }} />}
            <span>{toast}</span>
          </div>
        ) : null}
      </div>
      </UiResumeWorkspaceContext.Provider>
      </BusinessTimeZoneContext.Provider>
    </WorkspaceContext.Provider>
  );
}

function dashboardScreen(): FlowScreen {
  return {
    id: "dashboard",
    headerHeight: 52,
    header: () => <DashboardHeader />,
    footerHeight: 68,
    footer: (flow) => <DashboardBottomNav flow={flow} />,
    render: (flow) => <DashboardPage flow={flow} />,
  };
}

function DashboardBottomNav({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const { screenRef } = useScreenPortal();
  const [quickOpen, setQuickOpen] = useState(false);
  useBackLayer(quickOpen, () => { setQuickOpen(false); return true; });

  useEffect(() => {
    if (!quickOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQuickOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [quickOpen]);

  const scrollHomeTop = () => {
    setQuickOpen(false);
    triggerHaptic("light");
    const scroller =
      document.querySelector(".dashboard-scroll .mobile-scroll-content") ??
      document.querySelector(".dashboard-scroll");
    if (scroller && typeof (scroller as HTMLElement).scrollTo === "function") {
      (scroller as HTMLElement).scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const toggleQuickSheet = () => {
    keyboard.hide();
    triggerHaptic(quickOpen ? "light" : "pin");
    setQuickOpen((prev) => !prev);
  };

  const runQuickAction = (action: () => void) => {
    keyboard.hide();
    triggerHaptic("light");
    setQuickOpen(false);
    action();
  };

  const isHybridUi = import.meta.env.VITE_NASQO_HYBRID === "1";
  const quickActions = isHybridUi
    ? [
        {
          id: "sale-invoice",
          label: "فاتورة بيع",
          testId: "home-quick-invoice",
          onClick: () => runQuickAction(() => ctx.openInvoice("sales")),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 3h12a1 1 0 0 1 1 1v17l-2.5-1.6L14 21l-2-1.6L10 21l-2.5-1.6L5 21V4a1 1 0 0 1 1-1Z" />
              <path d="M9 8.5h6" />
              <path d="M9 12.5h6" />
              <path d="M9 16.5h4" />
            </svg>
          ),
        },
        {
          id: "purchase-invoice",
          label: "فاتورة شراء",
          testId: "home-quick-purchase-invoice",
          onClick: () => runQuickAction(() => ctx.openInvoice("purchases")),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 3h12a1 1 0 0 1 1 1v17l-2.5-1.6L14 21l-2-1.6L10 21l-2.5-1.6L5 21V4a1 1 0 0 1 1-1Z" />
              <path d="M12 8v6" />
              <path d="M9 11h6" />
            </svg>
          ),
        },
        {
          id: "receipt-voucher",
          label: "سند قبض",
          testId: "home-quick-voucher",
          onClick: () => runQuickAction(() => ctx.openTransaction(undefined, undefined, "credit")),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
              <path d="M14 3v5h5" />
              <path d="M12 11v6" />
              <path d="M9 14h6" />
            </svg>
          ),
        },
        {
          id: "payment-voucher",
          label: "سند صرف",
          testId: "home-quick-payment",
          onClick: () => runQuickAction(() => ctx.openTransaction(undefined, undefined, "debit")),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
              <path d="M14 3v5h5" />
              <path d="M9 14h6" />
            </svg>
          ),
        },
        {
          id: "barcode",
          label: "مسح باركود",
          testId: "home-quick-barcode",
          onClick: () => runQuickAction(() => ctx.openQrScanner()),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 8V6a2 2 0 0 1 2-2h2" />
              <path d="M16 4h2a2 2 0 0 1 2 2v2" />
              <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
              <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
              <path d="M7.5 12h9" />
              <path d="M9.5 8.5h5" />
              <path d="M9.5 15.5h5" />
            </svg>
          ),
        },
        {
          id: "transfer",
          label: "حوالة جديدة",
          testId: "home-quick-transfer",
          onClick: () => runQuickAction(() => ctx.openTransferModal()),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 3 10 14" />
              <path d="m21 3-6.5 18a.55.55 0 0 1-1 0L10 14l-7-3.5a.55.55 0 0 1 0-1L21 3Z" />
            </svg>
          ),
        },
      ]
    : [
    {
      id: "transfer",
      label: "حوالة جديدة",
      testId: "home-quick-transfer",
      onClick: () => runQuickAction(() => ctx.openTransferModal()),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 3 10 14" />
          <path d="m21 3-6.5 18a.55.55 0 0 1-1 0L10 14l-7-3.5a.55.55 0 0 1 0-1L21 3Z" />
        </svg>
      ),
    },
    {
      id: "barcode",
      label: "مسح باركود",
      testId: "home-quick-barcode",
      onClick: () => runQuickAction(() => ctx.openQrScanner()),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 8V6a2 2 0 0 1 2-2h2" />
          <path d="M16 4h2a2 2 0 0 1 2 2v2" />
          <path d="M20 16v2a2 2 0 0 1-2 2h-2" />
          <path d="M8 20H6a2 2 0 0 1-2-2v-2" />
          <path d="M7.5 12h9" />
          <path d="M9.5 8.5h5" />
          <path d="M9.5 15.5h5" />
        </svg>
      ),
    },
    {
      id: "invoice",
      label: "فاتورة جديدة",
      testId: "home-quick-invoice",
      onClick: () => runQuickAction(() => ctx.openInvoice()),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 3h12a1 1 0 0 1 1 1v17l-2.5-1.6L14 21l-2-1.6L10 21l-2.5-1.6L5 21V4a1 1 0 0 1 1-1Z" />
          <path d="M9 8.5h6" />
          <path d="M9 12.5h6" />
          <path d="M9 16.5h4" />
        </svg>
      ),
    },
    {
      id: "voucher",
      label: "سند جديد",
      testId: "home-quick-voucher",
      onClick: () => runQuickAction(() => ctx.openTransaction()),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
          <path d="M14 3v5h5" />
          <path d="M12 11v6" />
          <path d="M9 14h6" />
        </svg>
      ),
    },
  ];

  const reduceMotion = useReducedMotion();

  const backdropPortal = screenRef.current
    ? createPortal(
        <AnimatePresence>
          {quickOpen ? (
            <motion.div
              key="home-quick-backdrop"
              className="home-quick-sheet-backdrop"
              aria-hidden="true"
              data-testid="home-quick-sheet-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={reduceMotion ? { duration: 0.01 } : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => {
                triggerHaptic("light");
                setQuickOpen(false);
              }}
            />
          ) : null}
        </AnimatePresence>,
        screenRef.current,
      )
    : null;

  return (
    <>
      {backdropPortal}
      <nav
        className={`home-bottom-nav${quickOpen ? " quick-open" : ""}`}
        aria-label="الشريط السفلي للشاشة الرئيسية"
        data-testid="home-bottom-nav"
      >
        <AnimatePresence>
          {quickOpen ? (
            <motion.div
              key="home-quick-sheet"
              className="home-quick-sheet"
              role="dialog"
              aria-label="إجراءات سريعة"
              data-testid="home-quick-sheet"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : {
                      opacity: 0,
                      y: 18,
                      scale: 0.96,
                      transition: { duration: 0.14, ease: [0.32, 0.72, 0, 1] },
                    }
              }
              transition={reduceMotion ? { duration: 0.01 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="home-quick-sheet-grid">
                {quickActions.map((item, idx) => (
                  <motion.button
                    key={item.id}
                    type="button"
                    className="home-quick-sheet-cell"
                    data-testid={item.testId}
                    initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={reduceMotion ? { opacity: 0, transition: { duration: 0.01 } } : { opacity: 0, y: 6, transition: { duration: 0.1 } }}
                    transition={
                      reduceMotion
                        ? { duration: 0.01 }
                        : {
                            duration: 0.14,
                            delay: Math.min(idx * 0.015, 0.06),
                            ease: [0.22, 1, 0.36, 1],
                          }
                    }
                    whileTap={reduceMotion ? undefined : { scale: 0.95 }}
                    onClick={item.onClick}
                  >
                    <span className="home-quick-sheet-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span className="home-quick-sheet-label">{item.label}</span>
                  </motion.button>
                ))}
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <button
          type="button"
          className="home-bottom-nav-item active"
          aria-current="page"
          data-testid="home-nav-home"
          onClick={scrollHomeTop}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="home-bottom-nav-svg">
            <path
              fill="currentColor"
              d="M11.17 3.32a1.3 1.3 0 0 1 1.66 0l7.6 6.38c.36.3.57.75.57 1.22v8.28c0 1-.8 1.8-1.8 1.8h-4.4a.8.8 0 0 1-.8-.8v-4.7a2 2 0 0 0-4 0v4.7a.8.8 0 0 1-.8.8H4.8c-1 0-1.8-.8-1.8-1.8v-8.28c0-.47.21-.92.57-1.22l7.6-6.38Z"
            />
          </svg>
          <span>الرئيسية</span>
        </button>

        <button
          type="button"
          className="home-bottom-nav-item"
          data-testid="home-nav-services"
          onClick={() => {
            setQuickOpen(false);
            triggerHaptic("light");
            flow.push(erpModuleScreen("erp-hub"));
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="home-bottom-nav-svg">
            <path
              fill="currentColor"
              d="M8.5 7V6a3.5 3.5 0 1 1 7 0v1h2.7c1.05 0 1.9.85 1.9 1.9v9.2A2.9 2.9 0 0 1 17.2 21H6.8a2.9 2.9 0 0 1-2.9-2.9V8.9C3.9 7.85 4.75 7 5.8 7h2.7Zm1.8 0h3.4V6a1.7 1.7 0 1 0-3.4 0v1Z"
            />
          </svg>
          <span>الإدارة</span>
        </button>

        <div className="home-bottom-nav-center-slot">
          <motion.button
            type="button"
            className={`home-bottom-nav-fab${quickOpen ? " is-open" : ""}`}
            aria-label={quickOpen ? "إغلاق الإجراءات السريعة" : "الإجراءات السريعة"}
            aria-expanded={quickOpen}
            data-testid="home-nav-center-fab"
            animate={{ scale: quickOpen ? 1.05 : 1, y: quickOpen ? -2 : 0 }}
            whileTap={{ scale: 0.89 }}
            transition={{ type: "spring", stiffness: 440, damping: 24 }}
            onClick={toggleQuickSheet}
          >
            <AnimatePresence mode="wait" initial={false}>
              {quickOpen ? (
                <motion.svg
                  key="fab-close"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="home-bottom-nav-fab-svg"
                  initial={{ opacity: 0, rotate: -90, scale: 0.6 }}
                  animate={{ opacity: 1, rotate: 0, scale: 1 }}
                  exit={{ opacity: 0, rotate: 90, scale: 0.6 }}
                  transition={{ type: "spring", stiffness: 460, damping: 26 }}
                >
                  <path
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.9"
                    strokeLinecap="round"
                    d="M7 7l10 10M17 7 7 17"
                  />
                </motion.svg>
              ) : (
                <motion.svg
                  key="fab-open"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  className="home-bottom-nav-fab-svg"
                  initial={{ opacity: 0, y: 6, scale: 0.7 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.7 }}
                  transition={{ type: "spring", stiffness: 460, damping: 26 }}
                >
                  <path
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6.8 12.6 12 7.4l5.2 5.2"
                  />
                  <circle cx="12" cy="16.8" r="2.2" fill="currentColor" />
                </motion.svg>
              )}
            </AnimatePresence>
          </motion.button>
        </div>

        <button
          type="button"
          className="home-bottom-nav-item"
          data-testid="home-nav-reports"
          onClick={() => {
            setQuickOpen(false);
            triggerHaptic("light");
            ctx.openReportsHub();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="home-bottom-nav-svg">
            <circle cx="5.2" cy="7" r="1.7" fill="currentColor" />
            <rect x="9.2" y="5.6" width="10.8" height="2.8" rx="1.4" fill="currentColor" />
            <circle cx="5.2" cy="12.2" r="1.7" fill="currentColor" />
            <rect x="9.2" y="10.8" width="10.8" height="2.8" rx="1.4" fill="currentColor" />
            <circle cx="5.2" cy="17.4" r="1.7" fill="currentColor" />
            <rect x="9.2" y="16" width="10.8" height="2.8" rx="1.4" fill="currentColor" />
          </svg>
          <span>التقارير</span>
        </button>

        <button
          type="button"
          className="home-bottom-nav-item"
          data-testid="home-nav-profile"
          onClick={() => {
            setQuickOpen(false);
            triggerHaptic("light");
            ctx.openSettings();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="home-bottom-nav-svg">
            <circle cx="12" cy="7.6" r="4" fill="currentColor" />
            <path
              fill="currentColor"
              d="M4.6 19.6c0-3.3 3.3-5.6 7.4-5.6s7.4 2.3 7.4 5.6c0 .8-.65 1.4-1.45 1.4H6.05c-.8 0-1.45-.6-1.45-1.4Z"
            />
          </svg>
          <span>الإعدادات</span>
        </button>
      </nav>
    </>
  );
}

function DashboardHeader() {
  const ctx = useWorkspace();
  const displayTitle =
    !ctx.workspace?.companyName ||
    ctx.workspace.companyName === "نسقو برو" ||
    ctx.workspace.companyName === "نسقو برو ERP"
      ? "نسقو برو"
      : ctx.workspace.companyName;
  return (
    <AppHeader
      className="dashboard-header"
      title={displayTitle}
      subtitle=""
      onMenu={ctx.openDrawer}
      actions={[
        { label: "بحث", icon: MagnifyingGlassIcon, onClick: ctx.openQuickSearch },
        {
          label: "التنبيهات",
          icon: BellIcon,
          badge: ctx.unreadNotificationsCount > 0 ? String(ctx.unreadNotificationsCount) : undefined,
          onClick: ctx.openNotifications,
        },
      ]}
    />
  );
}

function purchasesScreen(
  category: AccountCategory = "purchases",
  groupId?: number,
  groupTitle?: string,
): FlowScreen {
  return {
    id: `accounts-${category}-${groupId ?? "all"}`,
    headerHeight: 58,
    header: (flow) => <PurchasesHeader flow={flow} category={category} groupTitle={groupTitle} groupId={groupId} />,
    footerHeight: 54,
    footer: () => <CategoryFinancialFooter category={category} groupId={groupId} />,
    render: (flow) => <PurchasesPage flow={flow} category={category} groupId={groupId} />,
  };
}

function PurchasesHeader({
  flow,
  category,
  groupTitle,
  groupId,
}: {
  flow: FlowControls;
  category: AccountCategory;
  groupTitle?: string;
  groupId?: number;
}) {
  const ctx = useWorkspace();
  return (
    <AppHeader
      title={groupTitle || categoryTitle(category)}
      subtitle=""
      onBack={flow.pop}
      actions={[
        { label: "طباعة", icon: FileTextIcon, onClick: () => ctx.openPrintOptions("purchases",undefined,`accounts:${category}:${groupId??"all"}`) },
        { label: "تصفية", icon: MixerHorizontalIcon, onClick: () => {
          if (import.meta.env.VITE_NASQO_HYBRID === "1") {
            window.dispatchEvent(new CustomEvent("nasqo:toggle-purchases-filters"));
          } else {
            ctx.openSheet("filters");
          }
        } },
        { label: `تصدير ${categoryTitle(category)}`, icon: DownloadIcon, onClick: () => ctx.openExportMenu("purchases",undefined,`accounts:${category}:${groupId??"all"}`) },
        { label: "بحث", icon: MagnifyingGlassIcon, onClick: ctx.openAccountPicker },
      ]}
    />
  );
}

function CategoryFinancialFooter({ category, groupId }: { category: AccountCategory; groupId?: number }) {
  const ctx = useWorkspace();
  const report=useReportPreview(`accounts:${category}:${groupId??"all"}`);
  return (
    <FinancialFooter
      debit={reportTotalText(report,"debit")}
      credit={reportTotalText(report,"credit")}
      balance={reportTotalText(report,"balance")}
      hidePrimaryAction
      onPrimary={() => ctx.openAccountCreate("extended", category)}
      onMenu={() => ctx.openExportMenu("purchases",undefined,`accounts:${category}:${groupId??"all"}`)}
    />
  );
}

function supplierScreen(accountId: string): FlowScreen {
  const cashMenuControl: MutableRefObject<(() => void) | null> = { current: null };
  const cashSearchControl: MutableRefObject<(() => void) | null> = { current: null };
  return {
    id: `supplier-${accountId}`,
    headerHeight: 58,
    header: (flow) => (
      <SupplierHeader
        flow={flow}
        accountId={accountId}
        onSearch={() => cashSearchControl.current?.()}
      />
    ),
    footerHeight: 54,
    footer: () => (
      <SupplierFooter
        accountId={accountId}
        onCashMenu={() => cashMenuControl.current?.()}
      />
    ),
    render: (flow) => {
      return (
        <SupplierScreenRouter
          flow={flow}
          accountId={accountId}
          menuControl={cashMenuControl}
          searchControl={cashSearchControl}
        />
      );
    },
  };
}

function SupplierHeader({
  flow,
  accountId,
  onSearch,
}: {
  flow: FlowControls;
  accountId: string;
  onSearch: () => void;
}) {
  const ctx = useWorkspace();
  const account = ctx.accounts.find((a) => a.id === accountId);
  const isCashAccount = Boolean(account?.isCashAccount);
  return (
    <AppHeader
      title={isCashAccount ? `مشتريات ${account?.name ?? ""}` : account?.name || "كشف الحساب"}
      subtitle={isCashAccount ? "" : "كشف حساب"}
      className={isCashAccount ? "cash-statement-header" : ""}
      onBack={flow.pop}
      actions={[
        { label: "طباعة الكشف", icon: FileTextIcon, onClick: () => ctx.openPrintOptions("statement", account) },
        { label: "تصفية", icon: MixerHorizontalIcon, onClick: () => {
          if (import.meta.env.VITE_NASQO_HYBRID === "1") {
            window.dispatchEvent(new CustomEvent("nasqo:toggle-purchases-filters"));
          } else {
            ctx.openSheet("filters");
          }
        } },
        { label: "تصدير", icon: DownloadIcon, onClick: () => ctx.openExportMenu("statement", account) },
        { label: "بحث", icon: MagnifyingGlassIcon, onClick: onSearch },
      ]}
    />
  );
}

function statementTotalText(statement:ReturnType<typeof computeStatementRows>,kind:"debit"|"credit"|"balance"|"previous"){
 if(statement.currencyTotals){
  const main = statement.currencyTotals
    .map((t) =>
      t.isUnresolved
        ? `${t.currency}: ${formatAmount(kind === "debit" ? (t.rawDebit ?? 0) : kind === "credit" ? (t.rawCredit ?? 0) : Math.abs((t.rawCredit ?? 0) - (t.rawDebit ?? 0)))} (خام)`
        : `${formatAmount(t[kind])} ${t.currency}`,
    )
    .join(" / ");
  const extra = statement.unconvertedTotals?.length
    ? " + غير مصارف: " + statement.unconvertedTotals.map((t) => `${formatAmount(t[kind])} ${t.currency}`).join(" / ")
    : "";
  return (main + extra) || "0";
 }
 return formatAmount(kind==="debit"?statement.debitTotal:kind==="credit"?statement.creditTotal:kind==="previous"?statement.previousBalance:statement.netBalance);
}

function SupplierFooter({
  accountId,
  onCashMenu,
}: {
  accountId: string;
  onCashMenu: () => void;
}) {
  const ctx = useWorkspace();
  const report=useReportPreview(`statement:${accountId}`);
  const account = ctx.accounts.find((a) => a.id === accountId);
  if (!account) return null;
  const activeCurrency = ctx.statementCurrencies[account.id] ?? account.currency ?? "ريال";
  const statement = computeStatementRows(account, ctx.ledger, {
    currency: activeCurrency,
    showPreviousBalance: !account.isCashAccount,
    currencies: ctx.currencies,
    localCurrency: ctx.workspace?.defaultCurrency ?? "ريال",
  });
  if (account.isCashAccount) {
    return <CashStatementFooter account={account} statement={statement} onMenu={onCashMenu} />;
  }
  return (
    <FinancialFooter
      debit={reportTotalText(report,"debit")}
      credit={reportTotalText(report,"credit")}
      balance={reportTotalText(report,"balance")}
      compact
      menuLabel={import.meta.env.VITE_NASQO_HYBRID === "1" ? "عمليات الحساب" : undefined}
      onPrimary={() => ctx.flowRef.current?.push(simpleEntryScreen(account.id))}
      onMenu={onCashMenu}
    />
  );
}

function SupplierScreenRouter({
  flow,
  accountId,
  menuControl,
  searchControl,
}: {
  flow: FlowControls;
  accountId: string;
  menuControl: MutableRefObject<(() => void) | null>;
  searchControl: MutableRefObject<(() => void) | null>;
}) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const account = ctx.accounts.find((a) => a.id === accountId);
  if (!account) {
    return (
      <MobileScroll className="app-screen">
        <p className="cash-empty">لم يُعثر على هذا الحساب.</p>
      </MobileScroll>
    );
  }
  return account.isCashAccount ? (
    <CashSupplierPage account={account} menuControl={menuControl} searchControl={searchControl} />
  ) : (
    <SupplierPage account={account} menuControl={menuControl} searchControl={searchControl} />
  );
}

function shopScreen(): FlowScreen {
  return {
    id: "shop",
    headerHeight: 58,
    header: (flow) => <ShopHeader flow={flow} />,
    footerHeight: 54,
    footer: () => <ShopFooter />,
    render: (flow) => <ShopPage flow={flow} />,
  };
}

function ShopHeader({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  return (
    <AppHeader
      title="المحل"
      subtitle=""
      onBack={flow.pop}
      actions={[
        { label: "تصفية", icon: MixerHorizontalIcon, onClick: () => {
          if (import.meta.env.VITE_NASQO_HYBRID === "1") {
            window.dispatchEvent(new CustomEvent("nasqo:toggle-purchases-filters"));
          } else {
            ctx.openSheet("filters");
          }
        } },
        { label: "تصدير", icon: DownloadIcon, onClick: () => ctx.openExportMenu("purchases",undefined,"accounts:shop:all") },
        { label: "بحث", icon: MagnifyingGlassIcon, onClick: ctx.openAccountPicker },
      ]}
    />
  );
}

function ShopFooter() {
  const ctx = useWorkspace();
  const shopReport = useReportPreview("accounts:shop:all");
  return (
    <div className="shop-totals">
      <button
        type="button"
        className="shop-totals-action"
        aria-label="تحويل الرصيد"
        onClick={() => ctx.flowRef.current?.push(simpleEntryScreen())}
      >
        <TransferArrowsIcon />
      </button>
      <span>
        عليه: {reportTotalText(shopReport, "debit")} · له: {reportTotalText(shopReport, "credit")} · الرصيد: {reportTotalText(shopReport, "balance")}
      </span>
      <button
        type="button"
        className="shop-totals-menu"
        aria-label="خيارات التصدير"
        onClick={() => ctx.openExportMenu("purchases",undefined,"accounts:shop:all")}
      >
        <HamburgerMenuIcon />
      </button>
    </div>
  );
}

function ShopPage({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortBy, setSortBy] = useState<"date" | "name">("date");
  const [sort, setSort] = useState("تنازلي");
  const [currencyFilter, setCurrencyFilter] = useState<string>(ctx.workspace?.defaultCurrency ?? "ريال");
  const [byCurrency, setByCurrency] = useState(false);
  const [visibleCount, setVisibleCount] = useState(60);
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const searchQuery = searchState.query;

  const periodLedger = useMemo(() => {
    if (!fromDate && !toDate) return ctx.ledger;
    return ctx.ledger.filter((e) => isWithinDateRange(e.entryDate, fromDate, toDate));
  }, [ctx.ledger, fromDate, toDate]);

  const lastDateByAccount = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of periodLedger) {
      if (e.deleted || !e.entryDate) continue;
      const curA = map.get(e.accountId);
      if (!curA || e.entryDate > curA) map.set(e.accountId, e.entryDate);
      if (e.counterpartAccountId) {
        const curB = map.get(e.counterpartAccountId);
        if (!curB || e.entryDate > curB) map.set(e.counterpartAccountId, e.entryDate);
      }
    }
    return map;
  }, [periodLedger]);

  const shopLedgerByAccount = useMemo(() => {
    const map = new Map<string, LedgerEntryRecord[]>();
    for (const e of periodLedger) {
      const seen = new Set<string>();
      const push = (id?: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const list = map.get(id);
        if (list) list.push(e);
        else map.set(id, [e]);
      };
      push(e.accountId);
      push(e.counterpartAccountId);
      if (e.journalLines?.length) {
        for (const l of e.journalLines) push(l.accountId);
      }
    }
    return map;
  }, [periodLedger]);

  const activeCurrencyParam = isAllCurrenciesMode(currencyFilter) ? undefined : currencyFilter;
  const shopAccounts = ctx.accounts.filter(
    (a) =>
      a.category === "shop" &&
      (!byCurrency || !activeCurrencyParam || isLocalReconciliationMode(currencyFilter) || a.currency === activeCurrencyParam) &&
      (!(fromDate || toDate) || lastDateByAccount.has(a.id)),
  );
  const searchedShopAccounts = useMemo(() => {
    const q = normalizeArabicSearch(searchQuery);
    if (!q) return shopAccounts;
    return shopAccounts.filter((a) => {
      const lastDt = lastDateByAccount.get(a.id) ?? "";
      return matchesArabicSearch(
        `${a.codeNumber} ${a.name} ${a.phone} ${a.note ?? ""} ${lastDt} ${buildDateSearchTokens(lastDt)}`,
        q,
      );
    });
  }, [shopAccounts, searchQuery, lastDateByAccount]);
  const sorted =
    sortBy === "name"
      ? [...searchedShopAccounts].sort((a, b) => a.name.localeCompare(b.name, "ar"))
      : [...searchedShopAccounts];
  const ordered = sort === "تصاعدي" ? [...sorted].reverse() : sorted;

  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFilterCount = countActiveFilters(
    { fromDate, toDate, sortBy, sort, byCurrency },
    { fromDate: "", toDate: "", sortBy: "date", sort: "تنازلي", byCurrency: false },
  );

  useReportSource("accounts:shop:all",(all)=>{
    const effectiveCur = all ? "الكل" : (!isAllCurrenciesMode(currencyFilter) ? currencyFilter : "الكل");
    const opts = { currency: effectiveCur, showPreviousBalance: true, currencies: ctx.currencies, localCurrency: ctx.workspace?.defaultCurrency ?? "ريال", allowReconciliation: true };
    const rows=ordered.flatMap(a=>{const report=buildStatementReport(a,periodLedger,opts,all);return report.totals.map(t=>({id:a.id+":"+t.currency,currency:t.currency,cells:[a.codeNumber,a.name,a.phone,t.debit,t.credit,t.balance,t.currency]}));});
    const totals=Object.values(rows.reduce((out,row)=>{const t=out[row.currency]??={currency:row.currency,debit:0,credit:0,balance:0};t.debit+=Number(row.cells[3]);t.credit+=Number(row.cells[4]);t.balance=Math.abs(t.credit-t.debit);return out;},{} as Record<string,{currency:string;debit:number;credit:number;balance:number}>));
    return {kind:"accounts",title:"حسابات المحل",scope:{from:fromDate,to:toDate,search:searchQuery,currency:effectiveCur},columns:["الرقم","الحساب","الهاتف","عليه","له","الرصيد","العملة"],rows,totals};
  });
  return (
    <div className="nasqo-pinned-layout shop-layout" dir="rtl">
      <UnifiedSearchFilterBar
        testId="shop-search-bar"
        inputTestId="shop-search-input"
        ariaLabel="بحث في حسابات المحل"
        placeholder="ابحث بالاسم أو الرقم أو التاريخ..."
        query={searchQuery}
        matchedCount={ordered.length}
        totalCount={shopAccounts.length}
        unitLabel="حساب"
        isFocused={searchState.isFocused}
        onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
        onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
        onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
        onClear={() => setSearchState((prev) => onSearchClear(prev))}
        onExitSearch={() => setSearchState(onSearchExit())}
        panelToggles={[
          {
            id: "filters",
            label: "الفلاتر والتاريخ",
            activeCount: activeFilterCount,
            expanded: searchState.activePanel === "filters",
            testId: "shop-toggle-filters",
            onClick: () => setSearchState((prev) => onTogglePanel(prev, "filters")),
          },
        ]}
        compactSummary={
          <div className="nasqo-summary-inline">
            <span>{currencyFilter === "الكل" ? "جميع العملات" : currencyFilter}</span>
            {dateRangeLabel ? (
              <span>
                {" "}
                · <bdi>{dateRangeLabel}</bdi>
              </span>
            ) : null}
            <span> · <b><bdi>{ordered.length}</bdi></b> حساب</span>
          </div>
        }
        expandedPanel={
          searchState.activePanel === "filters" ? (
            <section className="shop-filters nasqo-inline-filter-card">
              <DateRangeFields
                fromDate={fromDate}
                toDate={toDate}
                onFromDateChange={setFromDate}
                onToDateChange={setToDate}
                fromTestId="shop-from-date"
                toTestId="shop-to-date"
              />
              <div className="shop-sort">
                <select
                  aria-label="ترتيب الحسابات"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value === "name" ? "name" : "date")}
                >
                  <option value="date">ترتيب حسب التاريخ</option>
                  <option value="name">ترتيب حسب الاسم</option>
                </select>
                <div>
                  {["تصاعدي", "تنازلي"].map((item) => (
                    <label key={item}>
                      <input type="radio" name="shop-sort" checked={sort === item} onChange={() => setSort(item)} />
                      {item}
                    </label>
                  ))}
                </div>
              </div>
              <div className="shop-currency">
                <span>العملة</span>
                <select
                  aria-label="عملة حسابات المحل"
                  value={currencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value)}
                >
                  <option value="الكل">جميع العملات</option>
                  {ctx.currencyCodes.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={byCurrency}
                    onChange={(e) => setByCurrency(e.target.checked)}
                  />
                  حسب العملة
                </label>
              </div>
            </section>
          ) : null
        }
      />
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main className="shop-page page-with-footer" data-testid="shop-screen">
          {ordered.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty">
                {searchQuery.trim()
                  ? `لا توجد حسابات محل مطابقة لـ «${searchQuery.trim()}».`
                  : "لا توجد حسابات في المحل بعد — اضغط + لإضافة حساب."}
              </p>
              {searchQuery.trim() ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => setSearchState(onSearchExit())}
                >
                  مسح البحث
                </button>
              ) : null}
            </div>
          ) : null}
          {ordered.slice(0, visibleCount).map((acc) => {
            const s = buildStatementReport(acc,shopLedgerByAccount.get(acc.id)??[],{currency:byCurrency?currencyFilter:"الكل",showPreviousBalance:true});
            return (
              <article className="shop-account-card" key={acc.id}>
                <button
                  className="warehouse-icon"
                  aria-label={`عرض ${acc.name}`}
                  onClick={() => flow.push(supplierScreen(acc.id))}
                >
                  <MobileIcon />
                </button>
                <strong>{acc.name}</strong>
                <span>{reportTotalText(s,"balance")}</span>
                <button aria-label={`إضافة سند لـ ${acc.name}`} onClick={() => ctx.openTransaction(acc)}>
                  <PlusIcon />
                </button>
              </article>
            );
          })}
          {ordered.length > visibleCount ? (
            <div className="load-more-list-wrap">
              <button
                type="button"
                className="load-more-list-btn"
                onClick={() => setVisibleCount((v) => v + 80)}
              >
                عرض المزيد (المعروض {visibleCount} من {ordered.length} حساب)
              </button>
            </div>
          ) : null}
        </main>
      </MobileScroll>
      <button
        className="fab fixed-fab"
        aria-label="إنشاء حساب بالمحل"
        onClick={() => ctx.openAccountCreate("extended", "shop")}
      >
        <PlusIcon />
      </button>
    </div>
  );
}

function warehousesScreen(): FlowScreen {
  const searchControl: MutableRefObject<(() => void) | null> = { current: null };
  return {
    id: "warehouses",
    headerHeight: 58,
    header: (flow) => (
      <AppHeader
        title="المخازن"
        subtitle=""
        onBack={flow.pop}
        actions={[{ label: "بحث في المخازن", icon: MagnifyingGlassIcon, onClick: () => searchControl.current?.() }]}
      />
    ),
    footerHeight: 26,
    footer: () => <div className="warehouse-bottom-strip" />,
    render: (flow) => <WarehousesPage flow={flow} searchControl={searchControl} />,
  };
}

function WarehousesPage({
  flow,
  searchControl,
}: {
  flow: FlowControls;
  searchControl: MutableRefObject<(() => void) | null>;
}) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [editing, setEditing] = useState<WarehouseRecord | "new" | null>(null);
  const keyboard = useKeyboard();
  const [deleting,setDeleting]=useState<WarehouseRecord|null>(null);
  const [searchOpen, setSearchOpen] = useState(true);
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const search = searchState.query;
  searchControl.current = () => {
    keyboard.hide();
    setSearchOpen((value) => {
      if (value) setSearchState(onSearchExit());
      return !value;
    });
  };
  const open = (warehouse: WarehouseRecord | "new") => {
    keyboard.hide();
    setEditing(warehouse);
  };
  const close = () => {
    keyboard.hide();
    setEditing(null);
  };
  const filteredWarehouses = useMemo(
    () => ctx.warehouses.filter((warehouse) => matchesArabicSearch(`${warehouse.name} ${warehouse.codeNumber}`, search)),
    [ctx.warehouses, search],
  );

  return (
    <div className="nasqo-pinned-layout warehouse-layout" dir="rtl">
      <InventorySectionNav active="warehouses" onNavigate={(target) => navigateInventorySection(flow, target)} />
      {searchOpen ? (
        <UnifiedSearchFilterBar
          testId="warehouses-search-bar"
          inputTestId="warehouse-search-input"
          ariaLabel="اسم المخزن للبحث"
          placeholder="ابحث عن المخزن بالاسم أو الرقم..."
          query={search}
          matchedCount={filteredWarehouses.length}
          totalCount={ctx.warehouses.length}
          unitLabel="مخزن"
          isFocused={searchState.isFocused}
          onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
          onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
          onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
          onClear={() => setSearchState((prev) => onSearchClear(prev))}
          onExitSearch={() => setSearchState(onSearchExit())}
        />
      ) : null}
      <MobileScroll className="nasqo-flex-scroll warehouse-scroll">
        <main className="warehouse-page page-with-footer" data-testid="warehouses-screen">
          {filteredWarehouses.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty" style={{ textAlign: "center", padding: "24px 16px 10px" }}>
                {search.trim()
                  ? `لا توجد مخازن مطابقة لـ «${search.trim()}».`
                  : "لا توجد مخازن مضافة بعد — اضغط زر (+) لإضافة مخزن جديد."}
              </p>
              {search.trim() ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => setSearchState(onSearchExit())}
                >
                  مسح البحث
                </button>
              ) : null}
            </div>
          ) : null}
          {filteredWarehouses.map((warehouse) => (
            <article className="warehouse-card" key={warehouse.id}>
              <button
                className="warehouse-icon"
                aria-label={`فتح ${warehouse.name}`}
                onClick={() => flow.push(inventoryReportScreen(warehouse.id))}
              >
                <CubeIcon />
              </button>
              <strong>
                {warehouse.name}
                {warehouse.isDefault ? " (افتراضي)" : ""}
              </strong>
              <b>{warehouse.codeNumber}</b>
              <div className="warehouse-card-actions">
                <button aria-label={`حذف ${warehouse.name}`} onClick={()=>{keyboard.hide();setDeleting(warehouse);}}><TrashIcon/></button>
                <button aria-label={`تعديل ${warehouse.name}`} onClick={() => open(warehouse)}>
                  <Pencil1Icon />
                </button>
                <button
                  aria-label={`تقرير حركة ${warehouse.name}`}
                  onClick={() => flow.push(inventoryReportScreen(warehouse.id))}
                >
                  <ReaderIcon />
                </button>
              </div>
            </article>
          ))}
        </main>
      </MobileScroll>
      <button className="fab warehouse-fab" aria-label="إضافة مخزن" onClick={() => open("new")}>
        <PlusIcon />
      </button>
      {deleting&&<DeleteRecordDialog name={deleting.name} onDelete={()=>deleteWarehouse(ctx.uid,deleting.id)} onClose={()=>setDeleting(null)} onDeleted={()=>{setDeleting(null);ctx.showToast("تم حذف المخزن");}}/>}
      {editing !== null ? (
        <WarehouseModal
          key={editing === "new" ? "new" : editing.id}
          warehouse={editing === "new" ? undefined : editing}
          onClose={close}
          onSave={async (value) => {
            await saveWarehouse(
              ctx.uid,
              {
                ...value,
                codeNumber:
                  editing === "new"
                    ? maxNumericField(ctx.warehouses, (w) => w.codeNumber, 0) + 1
                    : editing.codeNumber,
              },
              ctx.warehouses,
              editing === "new" ? undefined : editing.id,
            );
            close();
            ctx.showToast("تم حفظ المخزن في قاعدة البيانات");
          }}
        />
      ) : null}
    </div>
  );
}

function WarehouseModal({
  warehouse,
  onClose,
  onSave,
}: {
  warehouse?: WarehouseRecord;
  onClose: () => void;
  onSave: (value: { name: string; details: string; isDefault: boolean }) => Promise<void>;
}) {
  const { screenRef } = useScreenPortal();
  const [name, setName] = useState(warehouse?.name ?? "");
  const [details, setDetails] = useState(warehouse?.details ?? "");
  const [isDefault, setIsDefault] = useState(warehouse?.isDefault ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const target = screenRef.current?.querySelector(".nasqo-app");
  if (!target) return null;

  const submit = async () => {
    if (!name.trim()) {
      setError("أدخل اسم المخزن أولًا");
      return;
    }
    setSaving(true);
    try {
      await onSave({ name: name.trim(), details, isDefault });
    } catch(e) {
      setError(e instanceof Error?e.message:"تعذر حفظ المخزن. بقيت المدخلات لإعادة المحاولة.");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="center-modal-layer" data-testid="warehouse-modal">
      <button className="center-modal-backdrop" aria-label="إغلاق المخزن" onClick={onClose} />
      <section className="warehouse-modal" role="dialog" aria-modal="true" aria-labelledby="warehouse-title">
        <h2 id="warehouse-title">{warehouse ? "تعديل المخزن" : "مخزن جديد"}</h2>
        <KeyboardInput
          aria-label="اسم المخزن"
          placeholder="أدخل الاسم"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
          }}
          aria-invalid={!!error}
        />
        <KeyboardInput
          aria-label="تفاصيل المخزن"
          placeholder="تفاصيل"
          value={details}
          onChange={(event) => setDetails(event.target.value)}
        />
        <label className="warehouse-default">
          <span>اعتماد هذا المخزن كافتراضي</span>
          <input
            className="nasqo-switch"
            type="checkbox"
            role="switch"
            checked={isDefault}
            onChange={(event) => setIsDefault(event.target.checked)}
          />
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-modal-actions">
          <button className="cancel" onClick={onClose}>
            إلغاء
          </button>
          <button className="save" disabled={saving} onClick={submit}>
            {saving ? "جارٍ الحفظ..." : "حفظ"}
          </button>
        </div>
      </section>
    </div>,
    target,
  );
}

function ItemsHeader({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const { screenRef } = useScreenPortal();
  const [overflowOpen, setOverflowOpen] = useState(false);
  useBackLayer(overflowOpen, () => { setOverflowOpen(false); return true; });
  const portal = screenRef.current?.querySelector(".nasqo-app");

  const downloadTemplate = () => {
    void buildCatalogImportTemplateXlsxBytes()
      .then((bytes) =>
        outputBytes(
          bytes,
          "نموذج استيراد الاصناف.xlsx",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "save",
        ),
      )
      .then((result) => ctx.showToast(reportOutputOutcomeText(result, "نموذج استيراد الأصناف (13 عمودًا)")))
      .catch((error) => ctx.showToast(error instanceof Error ? error.message : "تعذر حفظ القالب"));
  };

  const runAction = (fn: () => void) => {
    keyboard.hide();
    setOverflowOpen(false);
    fn();
  };

  return (
    <>
      <AppHeader
        title="ملف الأصناف"
        subtitle=""
        onBack={() => {
          setOverflowOpen(false);
          flow.pop();
        }}
        actions={[
          {
            label: "حركة المخزون",
            icon: ActivityLogIcon,
            onClick: () => runAction(() => flow.push(inventoryReportScreen())),
          },
          {
            label: "خيارات بطاقات الأصناف",
            icon: DotsVerticalIcon,
            onClick: () => {
              keyboard.hide();
              setOverflowOpen((v) => !v);
            },
          },
        ]}
      />
      {overflowOpen && portal
        ? createPortal(
            <div className="nasqo-header-overflow-layer" data-testid="items-overflow-menu">
              <button
                type="button"
                className="context-menu-backdrop"
                aria-label="إغلاق خيارات الأصناف"
                onClick={() => setOverflowOpen(false)}
              />
              <div className="nasqo-header-overflow-menu" role="menu" aria-label="خيارات بطاقات الأصناف">
                <button
                  type="button"
                  role="menuitem"
                  data-testid="items-import-btn"
                  onClick={() => runAction(ctx.triggerItemsImport)}
                >
                  <PlusIcon />
                  <span>استيراد أصناف</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="items-import-template-btn"
                  onClick={() => runAction(downloadTemplate)}
                >
                  <FileTextIcon />
                  <span>نموذج استيراد (Excel 13 عمودًا)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => ctx.openExportMenu("inventory", undefined, "catalog"))}
                >
                  <DownloadIcon />
                  <span>خيارات الطباعة والتصدير</span>
                </button>
              </div>
            </div>,
            portal,
          )
        : null}
    </>
  );
}

function navigateInventorySection(flow: FlowControls, target: InventorySectionId) {
  if (target === "items") flow.replace(itemsScreen());
  else if (target === "warehouses") flow.replace(warehousesScreen());
  else if (target === "warehouse-balances") flow.replace(warehouseBalancesScreen());
  else if (target === "inventory-report") flow.replace(inventoryReportScreen());
  else if (target === "inventory-transfers") flow.replace(inventoryTransfersScreen());
  else if (target === "inventory-reconciliation") flow.replace(inventoryReconciliationScreen());
  else if (target === "inventory-valuation") flow.replace(inventoryValuationScreen());
}

function warehouseBalancesScreen(): FlowScreen {
  return {
    id: "warehouse-balances",
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="أرصدة المخزون" onBack={flow.pop} />,
    footerHeight: 26,
    footer: () => <div className="warehouse-bottom-strip" />,
    render: (flow) => {
      const ctx = useWorkspace();
      ctx.flowRef.current = flow;
      return (
        <WarehouseBalancesScreen
          uid={ctx.uid}
          inventory={ctx.inventory}
          warehouses={ctx.warehouses}
          knownCurrencies={ctx.currencyCodes}
          defaultCurrency={(ctx.workspace?.defaultCurrency as CurrencyCode) || "ريال"}
          defaultDate={businessToday(ctx.workspace?.businessProfile?.timezone)}
          onNavigateSection={(target) => navigateInventorySection(flow, target)}
          onNotify={ctx.showToast}
        />
      );
    },
  };
}

function inventoryValuationScreen(): FlowScreen {
  return {
    id: "inventory-valuation",
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="تقييم المخزون" onBack={flow.pop} />,
    footerHeight: 26,
    footer: () => <div className="warehouse-bottom-strip" />,
    render: (flow) => {
      const ctx = useWorkspace();
      ctx.flowRef.current = flow;
      return (
        <InventoryValuationScreen
          inventory={ctx.inventory}
          warehouses={ctx.warehouses}
          knownCurrencies={ctx.currencyCodes}
          defaultCurrency={(ctx.workspace?.defaultCurrency as CurrencyCode) || "ريال"}
          onNavigateSection={(target) => navigateInventorySection(flow, target)}
        />
      );
    },
  };
}

function inventoryTransfersScreen(): FlowScreen {
  return {
    id: "inventory-transfers",
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="التحويلات المخزنية" onBack={flow.pop} />,
    footerHeight: 26,
    footer: () => <div className="warehouse-bottom-strip" />,
    render: (flow) => {
      const ctx = useWorkspace();
      ctx.flowRef.current = flow;
      return (
        <InventoryTransfersScreen
          uid={ctx.uid}
          inventory={ctx.inventory}
          warehouses={ctx.warehouses}
          defaultDate={businessToday(ctx.workspace?.businessProfile?.timezone)}
          onNavigateSection={(target) => navigateInventorySection(flow, target)}
          onNotify={ctx.showToast}
        />
      );
    },
  };
}

function inventoryReconciliationScreen(): FlowScreen {
  return {
    id: "inventory-reconciliation",
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="الجرد والتسويات" onBack={flow.pop} />,
    footerHeight: 26,
    footer: () => <div className="warehouse-bottom-strip" />,
    render: (flow) => {
      const ctx = useWorkspace();
      ctx.flowRef.current = flow;
      return (
        <InventoryAdjustmentsScreen
          uid={ctx.uid}
          inventory={ctx.inventory}
          warehouses={ctx.warehouses}
          knownCurrencies={ctx.currencyCodes}
          defaultCurrency={(ctx.workspace?.defaultCurrency as CurrencyCode) || "ريال"}
          defaultDate={businessToday(ctx.workspace?.businessProfile?.timezone)}
          onNavigateSection={(target) => navigateInventorySection(flow, target)}
          onNotify={ctx.showToast}
        />
      );
    },
  };
}

function itemsScreen(mode: "browse" | "create" | "edit" = "browse", initialSelectedId?: string): FlowScreen {
  return {
    id: "items-catalog",
    headerHeight: 54,
    header: (flow) => <ItemsHeader flow={flow} />,
    render: (flow) => <ItemsCatalogPage flow={flow} openCreateOnMount={mode === "create"} initialSelectedId={initialSelectedId} />,
  };
}

type CatalogPurchasePriceEdit = { raw: string; currency: CurrencyCode };

function catalogPurchasePricePatch(supported: boolean, edit: CatalogPurchasePriceEdit | null, currency: CurrencyCode): Pick<Partial<InventoryItemRecord>, "defaultPurchasePrice"> {
  if (!supported || !edit) return {};
  if (!edit.raw.trim()) return { defaultPurchasePrice: null };
  if (edit.currency !== currency) throw new Error("أعد إدخال سعر الشراء الافتراضي بعملة الصنف الجديدة أو امسحه؛ لا يُحوّل السعر تلقائيًا.");
  const value = formNumber(edit.raw, 2);
  if (value === null || value < 0 || value > 1e10) throw new Error("سعر الشراء الافتراضي غير صالح. أدخل قيمة غير سالبة بمنزلتين عشريتين كحد أقصى.");
  return { defaultPurchasePrice: value };
}

function ItemsCatalogPage({ flow, openCreateOnMount = false, initialSelectedId }: { flow: FlowControls; openCreateOnMount?: boolean; initialSelectedId?: string }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const keyboard = useKeyboard();
  const { capabilities } = useHybridPresentation();
  const purchasePriceSupported = import.meta.env.VITE_NASQO_HYBRID !== "1" || capabilities.localCatalogPurchasePrice === true;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [classification, setClassification] = useState("");
  const [sku, setSku] = useState("");
  const [unit, setUnit] = useState("حبة");
  const [minThreshold, setMinThreshold] = useState("");
  const [avgCost, setAvgCost] = useState("0");
  const [sellingPrice, setSellingPrice] = useState("");
  const [purchasePriceEdit, setPurchasePriceEdit] = useState<CatalogPurchasePriceEdit | null>(null);
  const [unit2, setUnit2] = useState("");
  const [count2, setCount2] = useState("");
  const [sprice2, setSprice2] = useState("");
  const [unit3, setUnit3] = useState("");
  const [count3, setCount3] = useState("");
  const [sprice3, setSprice3] = useState("");
  const [defaultUnit, setDefaultUnit] = useState<1 | 2 | 3>(1);
  const [expiryDate, setExpiryDate] = useState("");
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>("ريال");
  const [isActive, setIsActive] = useState(true);
  const [unit2Open, setUnit2Open] = useState(false);
  const [unit3Open, setUnit3Open] = useState(false);
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const [formOpen, setFormOpen] = useState(openCreateOnMount);
  const [pageIndex, setPageIndex] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveBusyRef = useRef(false);
  const [pendingDelete,setPendingDelete]=useState<{id:string;name:string}|null>(null);
  const deleteBusy=useRef(false);
  useBackLayer(Boolean(pendingDelete),()=>{setPendingDelete(null);return true;},105);
  const [formError, setFormErrorState] = useState("");
  const [errorField, setErrorField] = useState<string | null>(null);
  const [errorSeq, setErrorSeq] = useState(0);
  const setFormError = useCallback((message: string, field: string | null = null) => {
    setFormErrorState(message);
    if (message) {
      setErrorField(field);
      setErrorSeq((seq) => seq + 1);
    } else {
      setErrorField(null);
    }
  }, []);
  const catalogFormCardRef = useRef<HTMLElement>(null);
  const catalogActionsRef = useRef<HTMLDivElement>(null);
  const [actionsOffscreen, setActionsOffscreen] = useState(false);
  const searchQuery = searchState.query;
  const searchActive = isSearchActiveMode(searchState);

  const resetForm = useCallback(() => {
    setSelectedId(null);
    setPurchasePriceEdit(null);
    setName("");
    setClassification("");
    setSku("");
    setUnit(ctx.workspace?.businessProfile?.defaultUnit ?? "حبة");
    setMinThreshold("");
    setAvgCost("0");
    setSellingPrice("");
    setUnit2("");
    setCount2("");
    setSprice2("");
    setUnit3("");
    setCount3("");
    setSprice3("");
    setUnit2Open(false);
    setUnit3Open(false);
    setDefaultUnit(1);
    setExpiryDate("");
    setCurrencyCode("ريال");
    setIsActive(true);
    setFormError("");
  }, [ctx.workspace?.businessProfile?.defaultUnit, setFormError]);

  const selectItemForEdit = (item: InventoryItemRecord) => {
    keyboard.hide();
    setSelectedId(item.id);
    setPurchasePriceEdit(null);
    setName(item.name);
    setClassification(item.classification ?? "");
    setSku(item.sku ?? "");
    setUnit(item.unit || "حبة");
    setMinThreshold(item.minThreshold !== undefined && item.minThreshold !== null ? String(item.minThreshold) : "");
    setAvgCost(String(item.avgCost ?? 0));
    setSellingPrice(item.sellingPrice !== undefined ? String(item.sellingPrice) : "");
    setUnit2(item.unit2 ?? "");
    setCount2(item.count2 !== undefined ? String(item.count2) : "");
    setSprice2(item.sprice2 !== undefined ? String(item.sprice2) : "");
    setUnit3(item.unit3 ?? "");
    setCount3(item.count3 !== undefined ? String(item.count3) : "");
    setSprice3(item.sprice3 !== undefined ? String(item.sprice3) : "");
    setUnit2Open(Boolean(item.unit2?.trim() || item.count2 !== undefined || item.sprice2 !== undefined));
    setUnit3Open(Boolean(item.unit3?.trim() || item.count3 !== undefined || item.sprice3 !== undefined));
    setDefaultUnit(item.defaultUnit === 2 ? 2 : item.defaultUnit === 3 ? 3 : 1);
    setCurrencyCode((item.currencyCode as CurrencyCode) || "ريال");
    setIsActive(item.isActive !== false);
    const parsedExp = parseSpreadsheetDateValue(item.expiryDate ?? "");
    setExpiryDate(parsedExp.iso ?? item.expiryDate ?? "");
    setFormError("");
    setSearchState((prev) => onSearchBlur(prev));
    setFormOpen(true);
  };

  useEffect(() => {
    if (!initialSelectedId) return;
    const match = ctx.inventory.find((i) => i.id === initialSelectedId);
    if (match) selectItemForEdit(match);
  }, [initialSelectedId]);

  const catalogSummaries = useMemo(
    () => aggregateCatalogItemSummary(ctx.inventory),
    [ctx.inventory],
  );
  const catalogSummaryByMasterId = useMemo(
    () => new Map(catalogSummaries.map((entry) => [entry.master.id, entry])),
    [catalogSummaries],
  );
  const supportedUnitOptions = useMemo(() => {
    const out = new Set<string>(["حبة", "كرتون", "شدة", "كيلو", "متر", ...(ctx.workspace?.catalogDictionaries?.units ?? [])]);
    for (const s of catalogSummaries) {
      if (s.master.unit?.trim()) out.add(s.master.unit.trim());
      if (s.master.unit2?.trim()) out.add(s.master.unit2.trim());
      if (s.master.unit3?.trim()) out.add(s.master.unit3.trim());
    }
    return Array.from(out);
  }, [catalogSummaries, ctx.workspace?.catalogDictionaries?.units]);
  const supportedClassificationOptions = useMemo(() => {
    const out = new Set<string>(ctx.workspace?.catalogDictionaries?.classifications ?? []);
    for (const s of catalogSummaries) {
      if (s.master.classification?.trim()) out.add(s.master.classification.trim());
    }
    return Array.from(out).filter(Boolean);
  }, [catalogSummaries, ctx.workspace?.catalogDictionaries?.classifications]);

  const duplicateBarcodeItem = useMemo(() => {
    const code = sku.trim().toLowerCase();
    if (!code) return undefined;
    const selectedSummary = selectedId ? catalogSummaries.find((s) => s.familyIds.includes(selectedId)) : undefined;
    return catalogSummaries
      .map((s) => s.master)
      .find((item) => (!selectedSummary || !selectedSummary.familyIds.includes(item.id)) && item.id !== selectedId && (item.sku ?? "").trim().toLowerCase() === code);
  }, [catalogSummaries, selectedId, sku]);

  const generateBarcode = () => {
    const existing = new Set(
      catalogSummaries
        .map((s) => (s.master.sku ?? "").trim().toLowerCase())
        .filter(Boolean),
    );
    let nextCode = "";
    for (let i = 0; i < 50; i += 1) {
      const candidate = String(1000000000 + Math.floor(Math.random() * 8999999999));
      if (!existing.has(candidate)) {
        nextCode = candidate;
        break;
      }
    }
    if (!nextCode) {
      nextCode = String(Date.now()).slice(-10);
    }
    setSku(nextCode);
    if (errorField === "sku") setFormError("");
    triggerHaptic("light");
  };

  const filteredItems = useMemo(() => {
    const masters = catalogSummaries.map((s) => s.master);
    const q = normalizeArabicSearch(searchQuery);
    if (!q) return masters;
    return masters.filter((item) =>
      matchesArabicSearch(
        `${item.legacyId ?? ""} ${item.name} ${item.classification ?? ""} ${item.sku ?? ""} ${item.unit} ${item.unit2 ?? ""} ${item.unit3 ?? ""}`,
        q,
      ),
    );
  }, [catalogSummaries, searchQuery]);

  const pageSize = 15;
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const safePage = Math.min(pageIndex, totalPages - 1);
  const visibleItems = useMemo(
    () => (showAll ? filteredItems : filteredItems.slice(safePage * pageSize, (safePage + 1) * pageSize)),
    [filteredItems, safePage, showAll],
  );

  const catalogErrorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (formError) {
      keyboard.hide();
      catalogErrorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [formError, errorSeq]);
  const validateCatalogForm = (creating:boolean) => {
    const fail=(message:string, field: string | null = null)=>{setFormError(message, field);return false;};
    const native=import.meta.env.VITE_NASQO_HYBRID === "1";
    if(!name.trim() || name.trim().length>120)return fail("اسم الصنف مطلوب ولا يتجاوز 120 حرفًا.", "name");
    if(classification.trim().length>80)return fail("التصنيف لا يتجاوز 80 حرفًا.", "classification");
    if(sku.trim().length>64)return fail("الباركود لا يتجاوز 64 حرفًا.", "sku");
    if(duplicateBarcodeItem)return fail(`الباركود «${sku.trim()}» مستخدم مسبقًا للصنف «${duplicateBarcodeItem.name}».`, "sku");
    if(!unit.trim() || unit.trim().length>32)return fail("أدخل الوحدة الأساسية بطول لا يتجاوز 32 حرفًا.", "unit");
    if(minThreshold.trim()){
      const minVal = formNumber(minThreshold, 4);
      if(minVal === null || minVal < 0 || minVal > 1e10)return fail("حد التنبيه يجب أن يكون رقمًا غير سالب.", "minThreshold");
    }
    try {
      catalogPurchasePricePatch(purchasePriceSupported, purchasePriceEdit, currencyCode);
    } catch (err) {
      return fail(err instanceof Error ? err.message : "سعر الشراء الافتراضي غير صالح.", "purchasePrice");
    }
    const validNumber = (raw: string) => formNumber(raw) !== null;
    for (const [fieldKey, label, raw] of [
      ["avgCost", "سعر التكلفة", avgCost],
      ["sellingPrice", "سعر البيع", sellingPrice],
      ["sprice2", "سعر البيع للوحدة 2", sprice2],
      ["sprice3", "سعر البيع للوحدة 3", sprice3],
    ] as const) {
      if (!raw.trim()) continue;
      const value = formNumber(raw, fieldKey === "avgCost" ? undefined : 2);
      if (value === null || value < 0 || value > 1e10) {
        if (fieldKey === "sprice2") setUnit2Open(true);
        if (fieldKey === "sprice3") { setUnit2Open(true); setUnit3Open(true); }
        return fail(`${label} غير صالح. راجع القيمة والدقة.`, fieldKey);
      }
    }
    if(creating && (avgCost.trim() ? parseArabicNumber(avgCost) : 0)!==0)return fail("سعر التكلفة للصنف الجديد يجب أن يكون صفرًا؛ تُسجّل تكلفة المخزون من فاتورة الشراء أو إجراء اعتماد المخزون، دون ترحيل من بطاقة الصنف.", "avgCost");
    if(!creating && (avgCost.trim() ? parseArabicNumber(avgCost) : 0)!==(ctx.inventory.find(i=>i.id===selectedId)?.avgCost??0))return fail("لا يمكن تغيير تكلفة المخزون من بطاقة الصنف. احتفظ بالتكلفة الحالية واستخدم إجراء المخزون المعتمد لتغيير التقييم.", "avgCost");
    if(expiryDate.trim()){
      const parsedExp = parseSpreadsheetDateValue(expiryDate.trim());
      if(parsedExp.isInvalid)return fail("تاريخ الانتهاء غير صالح؛ استخدم YYYY-MM-DD أو DD/MM/YYYY.", "expiryDate");
      if(parsedExp.iso && parsedExp.iso !== expiryDate.trim()) setExpiryDate(parsedExp.iso);
    }
    if(native && currencyCode!=="ريال")return fail("عملة الصنف المحلي المدعومة حاليًا هي الريال؛ لم تُحفظ البيانات ولم تُرحّل أي حركة.", "currencyCode");
    if(unit3.trim()&&!unit2.trim()){
      setUnit2Open(true);
      setUnit3Open(true);
      return fail("أدخل الوحدة 2 ومعاملها قبل إضافة الوحدة 3.", "unit2");
    }
    for(const [n,label,count,price] of [[2,unit2,count2,sprice2],[3,unit3,count3,sprice3]] as const){
      if(!label.trim()){
        if(count.trim()&&(!validNumber(count)||parseArabicNumber(count)!==0)||price.trim()&&parseArabicNumber(price)!==0){
          if (n === 2) setUnit2Open(true);
          else { setUnit2Open(true); setUnit3Open(true); }
          return fail(`أدخل اسم الوحدة ${n} أو امسح معاملها وسعرها؛ لن تُهمل القيم المدخلة.`, `unit${n}`);
        }
        continue;
      }
      if(label.trim().length>32||label.trim()===unit.trim()||(n===3&&label.trim()===unit2.trim())){
        if (n === 2) setUnit2Open(true);
        else { setUnit2Open(true); setUnit3Open(true); }
        return fail(`اسم الوحدة ${n} يجب أن يكون مختلفًا عن الوحدات الأخرى ولا يتجاوز 32 حرفًا.`, `unit${n}`);
      }
      const factor=parseArabicNumber(count);
      if(!count.trim()||!validNumber(count)||!Number.isInteger(factor)||factor<1||factor>1e7){
        if (n === 2) setUnit2Open(true);
        else { setUnit2Open(true); setUnit3Open(true); }
        return fail(`معامل التحويل للوحدة ${n} مطلوب: أدخل عددًا صحيحًا موجبًا، دون افتراض المعامل 1 تلقائيًا.`, `count${n}`);
      }
    }
    if(unit3.trim()&&parseArabicNumber(count2)*parseArabicNumber(count3)>1e7){
      setUnit2Open(true);
      setUnit3Open(true);
      return fail("حاصل معاملي التحويل يتجاوز الحد المدعوم (10,000,000 وحدة أساسية).", "count3");
    }
    if(defaultUnit===2&&!unit2.trim()||defaultUnit===3&&!unit3.trim())return fail("الوحدة الافتراضية المختارة غير مُعرّفة؛ اختر وحدة مكتملة البيانات.", "defaultUnit");
    return true;
  };

  const handleSaveNew = async () => {
    if (saving || saveBusyRef.current) return;
    saveBusyRef.current = true;
    try {
      setFormError("");
      if(!validateCatalogForm(true))return;
      const trimmedName = name.trim();
      if (!trimmedName) {
        const msg = "أدخل اسم الصنف أولًا قبل الحفظ.";
        setFormError(msg);
        return;
      }
      setSaving(true);
      try {
        await createInventoryItem(ctx.uid, assertMasterOnlyItemCandidate({
          ...catalogPurchasePricePatch(purchasePriceSupported, purchasePriceEdit, currencyCode),
          name: trimmedName,
          ...(classification.trim() ? { classification: classification.trim() } : {}),
          sku: sku.trim(),
          unit: unit.trim() || "حبة",
          ...(minThreshold.trim() ? { minThreshold: parseArabicNumber(minThreshold) } : {}),
          quantity: 0,
          avgCost: 0,
          ...(sellingPrice.trim() ? { sellingPrice: parseArabicNumber(sellingPrice) } : {}),
          ...(unit2.trim() ? { unit2: unit2.trim(), count2: parseArabicNumber(count2), ...(sprice2.trim() ? { sprice2: parseArabicNumber(sprice2) } : {}) } : {}),
          ...(unit3.trim() ? { unit3: unit3.trim(), count3: parseArabicNumber(count3), ...(sprice3.trim() ? { sprice3: parseArabicNumber(sprice3) } : {}) } : {}),
          defaultUnit,
          currencyCode,
          isActive,
          ...(expiryDate.trim() ? { expiryDate: expiryDate.trim() } : {}),
          quantityUnverified: false,
        }));
        removeUiState(ctx.workspace?.id??ctx.uid,"catalog-draft");
        triggerHaptic("success");
        ctx.showToast(`تم حفظ الصنف «${trimmedName}» في سجل الأصناف (بدون حركة مخزنية أو شراء)`);
        resetForm();
        setFormOpen(false);
      } catch (err) {
        const msg = "تعذر حفظ الصنف؛ " + arabicFeedback(err, "لم يُؤكّد إتمام العملية. راجع حالة السجل قبل المحاولة مجددًا.");
        setFormError(msg);
      } finally {
        setSaving(false);
      }
    } finally {
      saveBusyRef.current = false;
    }
  };

  const handleUpdateSelected = async () => {
    if (saving || saveBusyRef.current) return;
    saveBusyRef.current = true;
    try {
      if (!selectedId) {
        const msg = "حدد صنفًا من الجدول أولًا لتعديل بياناته.";
        setFormError(msg);
        return;
      }
      const trimmedName = name.trim();
      if (!trimmedName) {
        const msg = "اسم الصنف مطلوب.";
        setFormError(msg);
        return;
      }
      if(!validateCatalogForm(false))return;
      setSaving(true);
      setFormError("");
      try {
        await updateInventoryCatalog(ctx.uid, selectedId, {
          ...catalogPurchasePricePatch(purchasePriceSupported, purchasePriceEdit, currencyCode),
          name: trimmedName,
          classification: classification.trim(),
          sku: sku.trim(),
          unit: unit.trim() || "حبة",
          minThreshold: minThreshold.trim() ? parseArabicNumber(minThreshold) : 0,
          avgCost: (ctx.inventory ?? []).find((i) => i.id === selectedId)?.avgCost ?? (avgCost.trim() ? parseArabicNumber(avgCost) : 0),
          ...(sellingPrice.trim() ? { sellingPrice: parseArabicNumber(sellingPrice) } : {}),
          unit2: unit2.trim(),
          ...(unit2.trim() ? { count2: parseArabicNumber(count2), ...(sprice2.trim() ? { sprice2: parseArabicNumber(sprice2) } : {}) } : {}),
          unit3: unit3.trim(),
          ...(unit3.trim() ? { count3: parseArabicNumber(count3), ...(sprice3.trim() ? { sprice3: parseArabicNumber(sprice3) } : {}) } : {}),
          defaultUnit,
          currencyCode,
          isActive,
          expiryDate: expiryDate.trim(),
        });
        removeUiState(ctx.workspace?.id??ctx.uid,"catalog-draft");
        triggerHaptic("success");
        ctx.showToast(`تم تعديل بطاقة الصنف «${trimmedName}» دون المساس بحركة المخزون`);
        resetForm();
        setFormOpen(false);
      } catch (err) {
        const msg = "تعذر تعديل الصنف؛ " + arabicFeedback(err, "لم يُؤكّد إتمام العملية. راجع حالة السجل قبل المحاولة مجددًا.");
        setFormError(msg);
      } finally {
        setSaving(false);
      }
    } finally {
      saveBusyRef.current = false;
    }
  };

  const handleDeleteSelected = () => {
    keyboard.hide();
    const item=ctx.inventory.find(i=>i.id===selectedId);
    if(item)setPendingDelete({id:item.id,name:item.name});
    else ctx.showToast("حدد صنفًا لحذفه");
  };
  const confirmDeleteSelected = async () => {
    if(deleteBusy.current||!pendingDelete)return;
    const target=pendingDelete;
    if (!target.id) {
      const msg = "حدد صنفًا من الجدول أولًا لحذفه.";
      setFormError(msg);
      ctx.showToast(msg);
      return;
    }
    deleteBusy.current=true;setSaving(true);
    setFormError("");
    try {
      await deleteInventoryCatalogItem(ctx.uid, target.id);
      setPendingDelete(null);
      removeUiState(ctx.workspace?.id??ctx.uid,"catalog-draft");
      triggerHaptic("success");
      ctx.showToast("تم حذف الصنف من سجل الأصناف");
      resetForm();
      setFormOpen(false);
    } catch (err) {
      const msg = "تعذر حذف الصنف؛ " + arabicFeedback(err, "لم يُؤكّد إتمام العملية. راجع حالة السجل قبل المحاولة مجددًا.");
      setFormError(msg);
      ctx.showToast(msg);
    } finally {
      deleteBusy.current=false;setSaving(false);
    }
  };

  useReportSource("catalog",()=>({catalogCards:catalogCardsForReport(filteredItems),kind:"catalog",title:"ملف الأصناف",scope:{search:searchQuery},columns:["الرقم","الصنف","التصنيف","الباركود","الوحدة","سعر الشراء","سعر البيع","العملة"],rows:filteredItems.map(i=>({id:i.id,currency:i.currencyCode||"ريال",cells:[i.legacyId??i.id,i.name,i.classification||"—",i.sku??"",i.unit,i.defaultPurchasePrice??getCatalogReferenceCost(i)??"غير محدد",i.sellingPrice??"غير محدد",i.currencyCode||"ريال"]})),totals:[]}));
  const catalogDraft = {selectedId,name,classification,sku,unit,minThreshold,avgCost,sellingPrice,unit2,count2,sprice2,unit3,count3,sprice3,defaultUnit,expiryDate,currencyCode,isActive,
    ...(purchasePriceSupported && purchasePriceEdit ? { purchasePriceEdit } : {})};
  const catalogScope=ctx.workspace?.id??ctx.uid;
  const catalogGuard=useUnsavedForm({active:formOpen,dirty:Boolean(name.trim()||classification.trim()||sku.trim()||purchasePriceEdit),
    onClose:()=>{keyboard.hide();setFormOpen(false);},
    saveDraft:()=>!saving&&writeUiState(catalogScope,"catalog-draft",catalogDraft),
    discardDraft:()=>{if(saving)return false;const ok=removeUiState(catalogScope,"catalog-draft");if(ok)resetForm();return ok;}});
  useEffect(()=>{
    const d=readUiState<typeof catalogDraft|null>(catalogScope,"catalog-draft",null,v=>{if(!v||typeof v!=="object")return false;const d=v as Record<string,unknown>;
      const price = d.purchasePriceEdit;
      if (price !== undefined) {
        if (!price || typeof price !== "object") return false;
        const edit = price as Record<string,unknown>;
        if (typeof edit.raw !== "string" || edit.raw.length > 2000 ||
            typeof edit.currency !== "string" || !edit.currency || edit.currency.length > 32) return false;
      }
      return ["name","sku","unit","avgCost","sellingPrice","unit2","count2","sprice2","unit3","count3","sprice3","expiryDate","currencyCode"].every(k=>typeof d[k]==="string"&&String(d[k]).length<=2000)&&(d.selectedId===null||typeof d.selectedId==="string")&&[1,2,3].includes(Number(d.defaultUnit))&&typeof d.isActive==="boolean";});
    if(!d)return;
    if(d.selectedId&&!ctx.inventory.some(i=>i.id===d.selectedId)){ctx.showToast("الصنف في المسودة لم يعد موجودًا؛ لم تُفتح مسودة قديمة للتعديل");return;}
    setPurchasePriceEdit(purchasePriceSupported ? d.purchasePriceEdit ?? null : null);
    // A draft from an older Android build may contain an attempted valuation edit.
    // Preserve the entered text for review without converting it into a purchase price.
    const savedCost = ctx.inventory.find(i=>i.id===d.selectedId)?.avgCost ?? 0;
    setAvgCost(String(savedCost));
    if (d.avgCost.trim() && formNumber(d.avgCost) !== savedCost) {
      setFormError(`أدخلت في المسودة تكلفة ${d.avgCost}. بقيت تكلفة المخزون كما هي. راجع سعر الشراء قبل الحفظ.`);
    }
    setSelectedId(d.selectedId);setName(d.name);setClassification(typeof d.classification==="string"?d.classification:"");setSku(d.sku);setUnit(d.unit);setMinThreshold(typeof d.minThreshold==="string"?d.minThreshold:"");setSellingPrice(d.sellingPrice);setUnit2(d.unit2);setCount2(d.count2);setSprice2(d.sprice2);setUnit3(d.unit3);setCount3(d.count3);setSprice3(d.sprice3);setUnit2Open(Boolean(d.unit2.trim()||d.count2.trim()||d.sprice2.trim()));setUnit3Open(Boolean(d.unit3.trim()||d.count3.trim()||d.sprice3.trim()));setDefaultUnit(d.defaultUnit);setExpiryDate(d.expiryDate);setCurrencyCode(d.currencyCode);setIsActive(d.isActive);setFormOpen(true);
  },[catalogScope]);
  useBackLayer(formOpen&&saving,()=>{ctx.showToast("انتظر تأكيد حفظ الصنف");return true;},110);
  const showEditorForm = formOpen && !searchState.isFocused;
  const catalogViewport = useCatalogViewport(showEditorForm);
  useEffect(() => {
    const actionsEl = catalogActionsRef.current;
    const layoutEl = catalogViewport.ref.current;
    const scrollEl = layoutEl?.querySelector<HTMLElement>(".mobile-scroll") ?? null;
    if (!showEditorForm || !actionsEl || !scrollEl) {
      setActionsOffscreen(false);
      return;
    }
    const updateOffscreen = () => {
      const sr = scrollEl.getBoundingClientRect();
      const ar = actionsEl.getBoundingClientRect();
      setActionsOffscreen(ar.bottom < sr.top + 8 || ar.top > sr.bottom - 8);
    };
    scrollEl.addEventListener("scroll", updateOffscreen, { passive: true });
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          setActionsOffscreen(!entry.isIntersecting);
        },
        { root: scrollEl, threshold: 0.1 },
      );
      observer.observe(actionsEl);
    }
    updateOffscreen();
    return () => {
      scrollEl.removeEventListener("scroll", updateOffscreen);
      observer?.disconnect();
    };
  }, [showEditorForm, catalogViewport.ref, unit2Open, unit3Open, selectedId]);
  const selectedCatalogItem = ctx.inventory.find((item) => item.id === selectedId);
  const nativeCatalog = import.meta.env.VITE_NASQO_HYBRID === "1";
  const costLabel = selectedCatalogItem?.quantityUnverified || selectedCatalogItem?.costUnverified
    ? "التكلفة المعتمدة" : nativeCatalog ? "متوسط تكلفة المخزون" : "متوسط التكلفة";
  const saleLabel = nativeCatalog ? "سعر البيع الافتراضي" : "سعر البيع";
  const displayedPurchasePrice = purchasePriceEdit?.raw ?? (selectedCatalogItem?.defaultPurchasePrice == null
    ? "" : String(selectedCatalogItem.defaultPurchasePrice));
  const selectedReferenceCost = (selectedCatalogItem?.quantityUnverified || selectedCatalogItem?.costUnverified)
    ? getCatalogReferenceCost(selectedCatalogItem)
    : undefined;
  const baseUnitLabel = unit.trim() || "وحدة أساسية";
  const parsedCount2 = (() => {
    if (!count2.trim()) return null;
    const n = formNumber(count2, 0);
    return n !== null && Number.isInteger(n) && n >= 1 && n <= 1e7 ? n : null;
  })();
  const parsedCount3 = (() => {
    if (!count3.trim()) return null;
    const n = formNumber(count3, 0);
    return n !== null && Number.isInteger(n) && n >= 1 && n <= 1e7 ? n : null;
  })();
  const unit2Relation = (() => {
    const u2 = unit2.trim();
    const hasCount = Boolean(count2.trim());
    const hasPrice = Boolean(sprice2.trim());
    if (!u2) {
      if ((hasCount && (formNumber(count2) === null || parseArabicNumber(count2) !== 0)) || (hasPrice && parseArabicNumber(sprice2) !== 0)) {
        return { tone: "error" as const, summary: "اسم الوحدة ٢ مطلوب", text: "أدخل اسم الوحدة ٢ أو امسح المعامل والسعر." };
      }
      return { tone: "neutral" as const, summary: "اختياري", text: `عند إضافة الوحدة ٢، حدّد عدد «${baseUnitLabel}» بداخلها (لا يُفترض 1 تلقائيًا).` };
    }
    if (u2 === unit.trim()) {
      return { tone: "error" as const, summary: "اسم مكرر", text: "اسم الوحدة ٢ يجب أن يختلف عن الوحدة الأساسية." };
    }
    if (!hasCount) {
      return { tone: "error" as const, summary: `${u2} — أدخل المعامل`, text: `أدخل عدد «${baseUnitLabel}» داخل «${u2}» — لا يُفترض 1 تلقائيًا.` };
    }
    if (!parsedCount2) {
      return { tone: "error" as const, summary: "معامل غير صالح", text: "معامل التحويل للوحدة ٢ يجب أن يكون عددًا صحيحًا موجبًا (1 فأكثر)." };
    }
    return { tone: "valid" as const, summary: `1 ${u2} = ${parsedCount2} ${baseUnitLabel}`, text: `العلاقة: 1 ${u2} = ${parsedCount2} ${baseUnitLabel}` };
  })();
  const unit3Relation = (() => {
    const u2 = unit2.trim();
    const u3 = unit3.trim();
    const hasCount = Boolean(count3.trim());
    const hasPrice = Boolean(sprice3.trim());
    if (!u2) {
      if (u3 || (hasCount && (formNumber(count3) === null || parseArabicNumber(count3) !== 0)) || (hasPrice && parseArabicNumber(sprice3) !== 0)) {
        return { tone: "error" as const, summary: "تتطلب الوحدة ٢", text: "أدخل الوحدة ٢ ومعاملها أولًا قبل إضافة الوحدة ٣." };
      }
      return { tone: "neutral" as const, summary: "بعد الوحدة ٢", text: "تُفعّل الوحدة ٣ بعد تعريف الوحدة ٢ ومعاملها." };
    }
    if (!u3) {
      if ((hasCount && (formNumber(count3) === null || parseArabicNumber(count3) !== 0)) || (hasPrice && parseArabicNumber(sprice3) !== 0)) {
        return { tone: "error" as const, summary: "اسم الوحدة ٣ مطلوب", text: "أدخل اسم الوحدة ٣ أو امسح المعامل والسعر." };
      }
      return { tone: "neutral" as const, summary: "اختياري", text: `عند إضافة الوحدة ٣، حدّد كم «${u2}» بداخلها (لا يُفترض 1 تلقائيًا).` };
    }
    if (u3 === unit.trim() || u3 === u2) {
      return { tone: "error" as const, summary: "اسم مكرر", text: "اسم الوحدة ٣ يجب أن يختلف عن الوحدة الأساسية والوحدة ٢." };
    }
    if (!hasCount) {
      return { tone: "error" as const, summary: `${u3} — أدخل المعامل`, text: `أدخل عدد وحدات «${u2}» داخل «${u3}» — لا يُفترض 1 تلقائيًا.` };
    }
    if (!parsedCount3 || !parsedCount2) {
      return { tone: "error" as const, summary: "معامل غير صالح", text: "أدخل معاملًا صحيحًا موجبًا للوحدتين ٢ و٣ لإظهار التحويل." };
    }
    const totalBase = parsedCount2 * parsedCount3;
    if (totalBase > 1e7) {
      return { tone: "error" as const, summary: "يتجاوز الحد", text: `حاصل التحويل (${totalBase}) يتجاوز الحد الأقصى (10,000,000 وحدة أساسية).` };
    }
    return { tone: "valid" as const, summary: `1 ${u3} = ${parsedCount3} ${u2} = ${totalBase} ${baseUnitLabel}`, text: `العلاقة: 1 ${u3} = ${parsedCount3} ${u2} = ${totalBase} ${baseUnitLabel}` };
  })();

  return (
    <div
      ref={catalogViewport.ref}
      className="nasqo-pinned-layout items-catalog-layout"
      data-testid="items-catalog-screen"
      dir="rtl"
      style={catalogViewport.height !== undefined ? { height: `${catalogViewport.height}px`, bottom: "auto" } : undefined}
    >
      <InventorySectionNav active="items" onNavigate={(target) => navigateInventorySection(flow, target)} />
      <UnifiedSearchFilterBar
        testId="catalog-search-bar"
        inputTestId="catalog-search-input"
        ariaLabel="البحث في بطاقات الأصناف"
        placeholder="ابحث بالاسم أو الباركود أو الرقم..."
        query={searchQuery}
        matchedCount={filteredItems.length}
        totalCount={ctx.inventory.length}
        unitLabel="صنف"
        isFocused={searchState.isFocused}
        onFocus={() => {
          if(formOpen){keyboard.hide();catalogGuard.requestClose();return;}
          setSearchState((prev) => onSearchFocus(prev));
        }}
        onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
        onQueryChange={(next) => {
          if(formOpen)return;
          setPageIndex(0);
          setSearchState((prev) => onSearchQueryChange(prev, next));
        }}
        onClear={() => {
          setPageIndex(0);
          setSearchState((prev) => onSearchClear(prev));
        }}
        onExitSearch={() => {
          setPageIndex(0);
          setSearchState(onSearchExit());
        }}
        trailingAction={
          <button
            type="button"
            className={`nasqo-search-cta-btn${showEditorForm ? " is-active" : ""}`}
            data-testid="catalog-toggle-form-btn"
            aria-expanded={showEditorForm}
            onClick={() => {
              keyboard.hide();
              if (showEditorForm) {
                catalogGuard.requestClose();
              } else {
                resetForm();
                setFormOpen(true);
              }
            }}
          >
            {showEditorForm ? "إخفاء النموذج" : "+ صنف جديد"}
          </button>
        }
        compactSummary={
          <div className="nasqo-summary-inline">
            <span>إجمالي الأصناف: <b><bdi>{catalogSummaries.length}</bdi></b></span>
            {selectedId ? <span> · محدد للتعديل</span> : <span> · بطاقات مستقلة عن المخازن</span>}
            <button
              type="button"
              className="nuf-mini-btn"
              style={{ marginInlineStart: 8 }}
              data-testid="catalog-universal-file-actions"
              onClick={() => {
                keyboard.hide();
                ctx.openUniversalDocActions({
                  title: "ملفات واستيراد وتصدير الأصناف",
                  sourceKind: "items",
                  entityType: selectedId ? "item" : undefined,
                  entityId: selectedId || undefined,
                  defaultFormatId: "xlsx",
                  availableFormats: ["xlsx", "csv", "json", "pdf"],
                  allowImport: true,
                  onOpenFileCenter: (tab) => ctx.openFileCenter(tab || "exports"),
                  onImportSelectedFile: (file, bytes) => ctx.openImportReview("items", bytes, file.fileName),
                  onStatus: (msg) => ctx.showToast(msg),
                  onBuildBytes: async (formatId) => {
                    const cards = catalogSummaries.map((s) => s.master);
                    const dateStamp = new Date().toISOString().slice(0, 10);
                    if (formatId === "xlsx") {
                      const XLSX = await import("xlsx");
                      const book = XLSX.utils.book_new();
                      const rows = catalogCardRows(cards);
                      const sheet = XLSX.utils.aoa_to_sheet(rows);
                      sheet["!views"] = [{ RTL: true }];
                      XLSX.utils.book_append_sheet(book, sheet, "بطاقات الأصناف");
                      return {
                        bytes: new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx", compression: true })),
                        fileName: `nasqo-items-${dateStamp}.xlsx`,
                        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                      };
                    }
                    if (formatId === "csv") {
                      const rows = catalogCardRows(cards).map((r) =>
                        r.map((cell) => `"${neutralizeSpreadsheetFormulaCell(cell).replace(/"/g, '""')}"`).join(","),
                      );
                      return {
                        bytes: new TextEncoder().encode(`\uFEFF${rows.join("\r\n")}`),
                        fileName: `nasqo-items-${dateStamp}.csv`,
                        mimeType: "text/csv;charset=utf-8",
                      };
                    }
                    if (formatId === "json") {
                      return {
                        bytes: new TextEncoder().encode(JSON.stringify(cards, null, 2)),
                        fileName: `nasqo-items-${dateStamp}.json`,
                        mimeType: "application/json",
                      };
                    }
                    const lines = cards.slice(0, 50).map((c, idx) => `${idx + 1}. ${c.name} | ${c.sku || "-"} | ${c.unit} | ${c.sellingPrice ?? 0}`);
                    return {
                      bytes: buildUniversalTextPdfBytes("بطاقات الأصناف — NASQO ERP", lines.join("\n")),
                      fileName: `nasqo-items-${dateStamp}.pdf`,
                      mimeType: "application/pdf",
                    };
                  },
                });
              }}
            >
              ملفات واستيراد ومرفقات
            </button>
          </div>
        }
      />

      <UnsavedFormPrompt guard={catalogGuard}/>
      {pendingDelete?<div className="center-modal-layer" data-testid="catalog-delete-confirm"><section className="ref-dialog-card" role="alertdialog" aria-label="تأكيد حذف الصنف"><h2>حذف الصنف «{pendingDelete.name}»؟</h2><p>لا يمكن حذف صنف مرتبط بحركات؛ لن تتغير القيود القديمة.</p><button disabled={saving} onClick={()=>void confirmDeleteSelected()}>تأكيد الحذف</button><button disabled={saving} onClick={()=>setPendingDelete(null)}>إلغاء</button></section></div>:null}
      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main className="items-catalog-page" dir="rtl">
          {!ctx.inventory.length&&!showEditorForm?<div className="nasqo-empty-card" data-testid="catalog-empty"><p>لا توجد أصناف بعد</p><button className="ref-btn green" onClick={()=>{keyboard.hide();resetForm();setFormOpen(true);}}>إضافة أول صنف</button></div>:null}
          {filteredItems.length===0&&ctx.inventory.length>0?<p role="status">لا توجد أصناف تطابق البحث</p>:null}
          {showEditorForm ? (
            <section ref={catalogFormCardRef} className="items-catalog-form-card" aria-label="بيانات الصنف" data-testid="catalog-form-card">
              <div className="items-catalog-form-header">
                <div className="items-catalog-form-title-wrap">
                  <div className="items-catalog-form-title">
                    {selectedId ? `تعديل الصنف: ${ctx.inventory.find(i=>i.id===selectedId)?.name??name}` : "إضافة صنف جديد"}
                  </div>
                  <span className="items-required-note">الحقول بعلامة <b aria-hidden="true">*</b> مطلوبة</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  {import.meta.env.VITE_NASQO_HYBRID === "1" ? (
                    <button
                      type="button"
                      className="items-btn save"
                      style={{ padding: "5px 12px", fontSize: "12px", minHeight: "32px" }}
                      data-testid="catalog-header-save-btn"
                      disabled={saving}
                      onClick={() => void (selectedId ? handleUpdateSelected() : handleSaveNew())}
                    >
                      {saving ? "جارٍ الحفظ..." : selectedId ? "حفظ التعديل" : "حفظ"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="nasqo-inline-close-btn"
                    aria-label="إغلاق نموذج بيانات الصنف"
                    onClick={() => {keyboard.hide();catalogGuard.requestClose();}}
                  >
                    <Cross2Icon />
                  </button>
                </div>
              </div>
              {formError ? (
                <div ref={catalogErrorRef} className="field-inline-error" role="alert" data-testid="items-catalog-error">
                  {formError}
                </div>
              ) : null}

              <div className="items-catalog-top-grid">
                <div className={`items-catalog-field${errorField === "name" ? " is-invalid" : ""}`}>
                  <span className="items-lbl blue">اسم الصنف <b className="items-req-mark" aria-hidden="true">*</b></span>
                  <KeyboardInput
                    aria-label="إسم الصنف"
                    aria-required="true"
                    aria-invalid={errorField === "name" ? "true" : undefined}
                    data-testid="catalog-item-name"
                    placeholder="أدخل اسم الصنف (مطلوب)..."
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errorField === "name") setFormError("");
                    }}
                  />
                </div>
                <div className={`items-catalog-field${errorField === "classification" ? " is-invalid" : ""}`}>
                  <span className="items-lbl blue">التصنيف</span>
                  <QuickCreateField
                    entityKind="itemClassification"
                    buttonAriaLabel="إضافة تصنيف صنف جديد"
                    onQuickCreate={() => ctx.openClassificationReference((val) => setClassification(val))}
                    testId="catalog-classification-quick-create"
                  >
                    <KeyboardInput
                      aria-label="تصنيف الصنف"
                      data-testid="catalog-item-classification"
                      list="catalog-classifications-datalist"
                      placeholder="اختياري — مثال: إلكترونيات / مواد"
                      value={classification}
                      onChange={(e) => {
                        setClassification(e.target.value);
                        if (errorField === "classification") setFormError("");
                      }}
                    />
                  </QuickCreateField>
                  <datalist id="catalog-classifications-datalist">
                    {supportedClassificationOptions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className={`items-catalog-field barcode-field${errorField === "sku" || duplicateBarcodeItem ? " is-invalid" : ""}`}>
                  <span className="items-lbl blue">الباركود</span>
                  <KeyboardInput
                    aria-label="الباركود"
                    aria-invalid={errorField === "sku" || duplicateBarcodeItem ? "true" : undefined}
                    aria-describedby="catalog-barcode-feedback"
                    data-testid="catalog-item-sku"
                    dir="ltr"
                    placeholder="اختياري — رقم أو رمز الباركود"
                    value={sku}
                    onChange={(e) => {
                      setSku(e.target.value);
                      if (errorField === "sku") setFormError("");
                    }}
                  />
                  <div className="items-barcode-actions">
                    <button
                      type="button"
                      className="items-barcode-action-btn generate"
                      data-testid="catalog-barcode-generate-btn"
                      aria-label="توليد باركود تلقائي"
                      onClick={generateBarcode}
                      title="توليد باركود تلقائي غير مكرر"
                    >
                      توليد تلقائي
                    </button>
                    {sku.trim() ? (
                      <button
                        type="button"
                        className="items-barcode-action-btn clear"
                        data-testid="catalog-barcode-clear-btn"
                        aria-label="مسح الباركود"
                        onClick={() => {
                          setSku("");
                          if (errorField === "sku") setFormError("");
                        }}
                      >
                        مسح
                      </button>
                    ) : null}
                  </div>
                  <small
                    id="catalog-barcode-feedback"
                    data-testid="catalog-barcode-feedback"
                    className={duplicateBarcodeItem ? "items-field-feedback is-error" : "items-unit-help"}
                  >
                    {duplicateBarcodeItem
                      ? `تعارض: الباركود مستخدم مسبقًا للصنف «${duplicateBarcodeItem.name}».`
                      : "اختياري للبحث السريع والفوترة (بحد أقصى 64 حرفًا)."}
                  </small>
                </div>
              </div>

              <div className="items-catalog-units-layout">
                <div className="items-base-unit-col">
                  <div className="items-pricing-group" data-testid="catalog-editable-pricing-group">
                    <div className="items-group-caption">الوحدة الأساسية والأسعار الافتراضية (قابلة للتعديل)</div>
                    <div className={`items-catalog-field${errorField === "unit" ? " is-invalid" : ""}`}>
                      <span className="items-lbl blue">الوحدة <b className="items-req-mark" aria-hidden="true">*</b></span>
                      <QuickCreateField
                        entityKind="unit"
                        buttonAriaLabel="إضافة وحدة جديدة للصنف"
                        onQuickCreate={() => ctx.openUnitReference((val) => setUnit(val))}
                        testId="catalog-unit-quick-create"
                      >
                        <KeyboardInput
                          aria-label="الوحدة الأساسية"
                          aria-required="true"
                          aria-invalid={errorField === "unit" ? "true" : undefined}
                          data-testid="catalog-item-unit1"
                          list="catalog-units-datalist"
                          placeholder="حبة"
                          value={unit}
                          onChange={(e) => {
                            setUnit(e.target.value);
                            if (errorField === "unit") setFormError("");
                          }}
                        />
                      </QuickCreateField>
                      <datalist id="catalog-units-datalist">
                        {supportedUnitOptions.map((u) => (
                          <option key={u} value={u} />
                        ))}
                      </datalist>
                    </div>
                    <div className={`items-catalog-field${errorField === "minThreshold" ? " is-invalid" : ""}`}>
                      <span className="items-lbl blue">حد التنبيه</span>
                      <KeyboardInput
                        aria-label="حد التنبيه المخزني"
                        data-testid="catalog-item-threshold"
                        inputMode="decimal"
                        placeholder="0"
                        value={minThreshold}
                        onChange={(e) => {
                          setMinThreshold(e.target.value);
                          if (errorField === "minThreshold") setFormError("");
                        }}
                      />
                    </div>
                    {purchasePriceSupported ? (
                      <div className={`items-catalog-field${errorField === "purchasePrice" ? " is-invalid" : ""}`}>
                        <span className="items-lbl blue">سعر الشراء</span>
                        <KeyboardInput
                          aria-label="سعر الشراء الافتراضي"
                          aria-describedby="catalog-purchase-default-help"
                          aria-invalid={errorField === "purchasePrice" ? "true" : undefined}
                          data-testid="catalog-item-purchase-default"
                          inputMode="decimal"
                          placeholder="غير محدد"
                          value={displayedPurchasePrice}
                          onChange={(e) => {
                            setPurchasePriceEdit({ raw: e.target.value, currency: currencyCode });
                            if (errorField === "purchasePrice") setFormError("");
                          }}
                        />
                        <small id="catalog-purchase-default-help" className="items-unit-help">
                          سعر شراء افتراضي للفاتورة فقط؛ لا يغيّر تكلفة أو رصيد المخزون.
                        </small>
                      </div>
                    ) : null}
                    <div className={`items-catalog-field${errorField === "sellingPrice" ? " is-invalid" : ""}`}>
                      <span className="items-lbl blue">سعر البيع</span>
                      <KeyboardInput
                        aria-label={saleLabel}
                        aria-invalid={errorField === "sellingPrice" ? "true" : undefined}
                        data-testid="catalog-item-price1"
                        inputMode="decimal"
                        placeholder="0"
                        value={sellingPrice}
                        onChange={(e) => {
                          setSellingPrice(e.target.value);
                          if (errorField === "sellingPrice") setFormError("");
                        }}
                      />
                    </div>
                  </div>
                  <div className="items-catalog-field items-valuation-field is-calculated" data-testid="catalog-calculated-cost-box">
                    <span className="items-lbl calculated">{costLabel}</span>
                    <KeyboardInput
                      aria-label={costLabel}
                      aria-readonly="true"
                      data-testid="catalog-item-cost"
                      readOnly
                      tabIndex={-1}
                      inputMode="decimal"
                      placeholder="0"
                      value={avgCost}
                      onChange={() => {}}
                    />
                    <small className="items-unit-help">
                      {selectedCatalogItem
                        ? `محسوب من حركات المخزون · الرصيد الحالي: ${formatQuantity(selectedCatalogItem.quantity ?? 0)} ${selectedCatalogItem.unit || unit || "حبة"}`
                        : "محسوب تلقائيًا من فواتير الشراء وحركة المخزون (يبدأ بصفر للصنف الجديد)."}
                    </small>
                    {(selectedCatalogItem?.quantityUnverified || selectedCatalogItem?.costUnverified) ? (
                      <small data-testid="catalog-reference-cost">
                        سعر التكلفة المرجعي: {selectedReferenceCost !== undefined && Number.isFinite(selectedReferenceCost)
                          ? formatAmount(selectedReferenceCost)
                          : "غير متوفر"} — سعر الشراء المرجعي
                      </small>
                    ) : null}
                  </div>
                </div>

                <div className="items-optional-units-box">
                  <div className="items-optional-units-banner">وحدات اختيارية إضافية (تُفتح عند الحاجة)</div>
                  <p className="items-unit-help">تُحدّد المعاملات بدقة من مدخلاتك دون افتراض المعامل 1 تلقائيًا.</p>
                  <div className="items-optional-units-grid">
                    <div className="items-unit-accordion">
                      <button
                        type="button"
                        className={`items-unit-accordion-trigger${unit2Open ? " is-open" : ""}`}
                        data-testid="catalog-toggle-unit2"
                        aria-expanded={unit2Open}
                        aria-controls="catalog-unit2-panel"
                        onClick={() => { keyboard.hide(); setUnit2Open((v) => !v); }}
                      >
                        <span className="items-unit-accordion-title">الوحدة الثانوية (٢)</span>
                        <span className={`items-unit-accordion-badge is-${unit2Relation.tone}`}>
                          <bdi>{unit2Relation.summary}</bdi>
                        </span>
                        <span className="items-unit-accordion-chevron" aria-hidden="true">{unit2Open ? "▾" : "◂"}</span>
                      </button>
                      {unit2Open ? (
                        <div id="catalog-unit2-panel" className="items-opt-col" data-testid="catalog-unit2-panel">
                          <div className={`items-catalog-field${errorField === "unit2" ? " is-invalid" : ""}`}>
                            <span className="items-lbl blue">الوحدة ٢</span>
                            <KeyboardInput
                              aria-label="الوحدة 2"
                              aria-invalid={errorField === "unit2" ? "true" : undefined}
                              data-testid="catalog-item-unit2"
                              placeholder="درزن / باكت"
                              value={unit2}
                              onChange={(e) => {
                                setUnit2(e.target.value);
                                if (errorField === "unit2") setFormError("");
                              }}
                            />
                          </div>
                          <div className={`items-catalog-field${errorField === "count2" ? " is-invalid" : ""}`}>
                            <span className="items-lbl blue">المعامل {unit2.trim() ? <b className="items-req-mark" aria-hidden="true">*</b> : null}</span>
                            <KeyboardInput
                              aria-label="معامل التحويل 2"
                              aria-required={unit2.trim() ? "true" : undefined}
                              aria-invalid={errorField === "count2" ? "true" : undefined}
                              data-testid="catalog-item-count2"
                              inputMode="decimal"
                              placeholder={`عدد «${baseUnitLabel}»`}
                              value={count2}
                              onChange={(e) => {
                                setCount2(e.target.value);
                                if (errorField === "count2") setFormError("");
                              }}
                            />
                          </div>
                          <div className={`items-catalog-field${errorField === "sprice2" ? " is-invalid" : ""}`}>
                            <span className="items-lbl blue">سعر البيع ٢</span>
                            <KeyboardInput
                              aria-label="سعر البيع 2"
                              aria-invalid={errorField === "sprice2" ? "true" : undefined}
                              data-testid="catalog-item-price2"
                              inputMode="decimal"
                              placeholder="0"
                              value={sprice2}
                              onChange={(e) => {
                                setSprice2(e.target.value);
                                if (errorField === "sprice2") setFormError("");
                              }}
                            />
                          </div>
                          <div className={`items-unit-relation is-${unit2Relation.tone}`} data-testid="catalog-unit2-relation">
                            <bdi>{unit2Relation.text}</bdi>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="items-unit-accordion">
                      <button
                        type="button"
                        className={`items-unit-accordion-trigger${unit3Open ? " is-open" : ""}`}
                        data-testid="catalog-toggle-unit3"
                        aria-expanded={unit3Open}
                        aria-controls="catalog-unit3-panel"
                        onClick={() => { keyboard.hide(); setUnit3Open((v) => !v); }}
                      >
                        <span className="items-unit-accordion-title">الوحدة الثالثة (٣)</span>
                        <span className={`items-unit-accordion-badge is-${unit3Relation.tone}`}>
                          <bdi>{unit3Relation.summary}</bdi>
                        </span>
                        <span className="items-unit-accordion-chevron" aria-hidden="true">{unit3Open ? "▾" : "◂"}</span>
                      </button>
                      {unit3Open ? (
                        <div id="catalog-unit3-panel" className="items-opt-col" data-testid="catalog-unit3-panel">
                          <div className={`items-catalog-field${errorField === "unit3" ? " is-invalid" : ""}`}>
                            <span className="items-lbl blue">الوحدة ٣</span>
                            <KeyboardInput
                              aria-label="الوحدة 3"
                              aria-invalid={errorField === "unit3" ? "true" : undefined}
                              data-testid="catalog-item-unit3"
                              placeholder="كرتون"
                              value={unit3}
                              onChange={(e) => {
                                setUnit3(e.target.value);
                                if (errorField === "unit3") setFormError("");
                              }}
                            />
                          </div>
                          <div className={`items-catalog-field${errorField === "count3" ? " is-invalid" : ""}`}>
                            <span className="items-lbl blue">المعامل {unit3.trim() ? <b className="items-req-mark" aria-hidden="true">*</b> : null}</span>
                            <KeyboardInput
                              aria-label="معامل التحويل 3"
                              aria-required={unit3.trim() ? "true" : undefined}
                              aria-invalid={errorField === "count3" ? "true" : undefined}
                              data-testid="catalog-item-count3"
                              inputMode="decimal"
                              placeholder={unit2.trim() ? `عدد «${unit2.trim()}»` : "عدد وحدات ٢"}
                              value={count3}
                              onChange={(e) => {
                                setCount3(e.target.value);
                                if (errorField === "count3") setFormError("");
                              }}
                            />
                          </div>
                          <div className={`items-catalog-field${errorField === "sprice3" ? " is-invalid" : ""}`}>
                            <span className="items-lbl blue">سعر البيع ٣</span>
                            <KeyboardInput
                              aria-label="سعر البيع 3"
                              aria-invalid={errorField === "sprice3" ? "true" : undefined}
                              data-testid="catalog-item-price3"
                              inputMode="decimal"
                              placeholder="0"
                              value={sprice3}
                              onChange={(e) => {
                                setSprice3(e.target.value);
                                if (errorField === "sprice3") setFormError("");
                              }}
                            />
                          </div>
                          <div className={`items-unit-relation is-${unit3Relation.tone}`} data-testid="catalog-unit3-relation">
                            <bdi>{unit3Relation.text}</bdi>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="items-side-meta-col">
                  <div className="items-side-box">
                    <span className="items-lbl blue full">العملة</span>
                    <QuickCreateField
                      entityKind="currency"
                      buttonAriaLabel="إضافة عملة جديدة للصنف"
                      onQuickCreate={() => ctx.openCurrencyReference((c) => setCurrencyCode(c as CurrencyCode), "nameAr")}
                      testId="catalog-currency-quick-create"
                    >
                      <select
                        aria-label="العملة الافتراضية للصنف"
                        value={currencyCode}
                        onChange={(e) => setCurrencyCode(e.target.value as CurrencyCode)}
                      >
                        {ctx.currencyCodes.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </QuickCreateField>
                  </div>
                  <div className="items-side-box">
                    <span className="items-lbl blue full">الحالة</span>
                    <div className="items-status-radios">
                      <label>
                        <input type="radio" checked={isActive} onChange={() => setIsActive(true)} /> نشط
                      </label>
                      <label>
                        <input type="radio" checked={!isActive} onChange={() => setIsActive(false)} /> خامل
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              <div className="items-catalog-defaults-row">
                <div className="items-catalog-default-unit-field"><span className="items-lbl blue">الوحدة الافتراضية</span>
                <div className="items-default-unit-radios" role="radiogroup" aria-label="الوحدة الافتراضية">
                  <label>
                    <input type="radio" checked={defaultUnit === 1} onChange={() => setDefaultUnit(1)} /> الوحدة ١
                  </label>
                  <label>
                    <input type="radio" checked={defaultUnit === 2} disabled={!unit2.trim()} onChange={() => setDefaultUnit(2)} /> الوحدة ٢
                  </label>
                  <label>
                    <input type="radio" checked={defaultUnit === 3} disabled={!unit2.trim() || !unit3.trim()} onChange={() => setDefaultUnit(3)} /> الوحدة ٣
                  </label>
                </div>
                </div><label className="items-catalog-expiry-field"><span className="items-lbl blue">تاريخ الانتهاء</span>
                <input
                  type="date"
                  className="items-expiry-input"
                  aria-label="تاريخ الانتهاء"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                /></label>
              </div>

              {canManagePrinters() && selectedCatalogItem && (
                <button type="button" className="items-btn edit" data-testid="catalog-print-label"
                  disabled={saving} onClick={() => void queuePrint("label", selectedCatalogItem.id, ctx.showToast)}>
                  طباعة ملصق البيانات المحفوظة
                </button>
              )}
              <div ref={catalogActionsRef} className="items-catalog-actions-row">
                <div className="items-crud-btns">
                  <button
                    type="button"
                    className="items-btn save"
                    data-testid="catalog-save-btn"
                    hidden={Boolean(selectedId)}
                    disabled={saving}
                    onClick={() => void handleSaveNew()}
                  >
                    حفظ
                  </button>
                  <button
                    type="button"
                    className="items-btn edit"
                    data-testid="catalog-update-btn"
                    hidden={!selectedId}
                    disabled={saving || !selectedId}
                    onClick={() => void handleUpdateSelected()}
                  >
                    حفظ التعديل
                  </button>
                  <button
                    type="button"
                    className="items-btn cancel"
                    data-testid="catalog-cancel-btn"
                    onClick={() => {keyboard.hide();catalogGuard.requestClose();}}
                  >
                    الغاء الأمر
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          {visibleItems.length === 0 ? (
            <div className="nasqo-empty-card items-catalog-empty-card" data-testid="items-catalog-empty">
              <p className="cash-empty">
                {searchQuery.trim()
                  ? `لا توجد أصناف مطابقة لـ «${searchQuery.trim()}».`
                  : "لا توجد أصناف مسجلة بعد — اضغط «+ صنف جديد» لإضافة أول صنف."}
              </p>
              {searchQuery.trim() ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => setSearchState(onSearchExit())}
                >
                  مسح البحث
                </button>
              ) : null}
            </div>
          ) : (
            <div className="items-catalog-table-wrap">
              <table className="items-catalog-table" data-testid="items-catalog-table">
                <thead>
                  <tr>
                    <th>الرقم</th>
                    <th>الباركود</th>
                    <th>اسم الصنف</th>
                    <th>التصنيف</th>
                    <th>الوحدة1</th>
                    <th>سعر التكلفة</th>
                    <th>سعر البيع</th>
                    <th>الوحدة2</th>
                    <th>سعر البيع2</th>
                    <th>الوحدة3</th>
                    <th>سعر البيع3</th>
                    <th>العملة</th>
                    <th>الحالة</th>
                    <th>الوحدة الافتراضية</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((item, idx) => {
                    const summary = catalogSummaryByMasterId.get(item.id);
                    const isSelected = Boolean(selectedId && summary?.familyIds.includes(selectedId)) || item.id === selectedId;
                    const referenceCost = getCatalogReferenceCost(item);
                    const defUnitName =
                      item.defaultUnit === 2 && item.unit2
                        ? item.unit2
                        : item.defaultUnit === 3 && item.unit3
                          ? item.unit3
                          : item.unit || "حبة";
                    return (
                      <tr
                        key={item.id}
                        data-testid={`catalog-row-${item.id}`}
                        className={isSelected ? "selected" : idx % 2 === 1 ? "alt" : ""}
                        onClick={() => selectItemForEdit(item)}
                      >
                        <td>{item.legacyId ?? safePage * pageSize + idx + 1}</td>
                        <td><bdi>{item.sku || "—"}</bdi></td>
                        <td className="item-name-cell">
                          {item.name}
                          {summary && summary.warehouseBalances.length > 1 ? (
                            <small style={{ display: "block", fontSize: 10, opacity: 0.78 }}>
                              موزع على {summary.warehouseBalances.length} مخازن · إجمالي {formatQuantity(summary.totalQuantity)}
                            </small>
                          ) : null}
                        </td>
                        <td>{item.classification || "—"}</td>
                        <td>{item.unit || "حبة"}</td>
                        <td data-testid={`catalog-cost-${item.id}`}>
                          {(item.quantityUnverified || item.costUnverified) ? (
                            <>
                              {referenceCost !== undefined
                                ? formatAmount(referenceCost)
                                : "—"}
                              <small style={{ display: "block", fontSize: 9 }}>سعر مرجعي</small>
                            </>
                          ) : formatAmount(item.avgCost)}
                        </td>
                        <td>{formatAmount(item.sellingPrice ?? 0)}</td>
                        <td>{item.unit2 || ""}</td>
                        <td>{item.sprice2 ? formatAmount(item.sprice2) : "0"}</td>
                        <td>{item.unit3 || ""}</td>
                        <td>{item.sprice3 ? formatAmount(item.sprice3) : "0"}</td>
                        <td>{item.currencyCode || "ريال"}</td>
                        <td>{item.isActive === false ? "خامل" : "نشط"}</td>
                        <td>{defUnitName}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

            <footer className="items-catalog-footer">
              {totalPages>1?<div className="items-pagination-bar">
                <button
                  type="button"
                  className="items-page-btn"
                  data-testid="catalog-next-page"
                  disabled={showAll || safePage + 1 >= totalPages}
                  onClick={() => { keyboard.hide(); setPageIndex(Math.min(totalPages - 1, safePage + 1)); }}
                >
                  الصفحة التالية
                </button>
                <span className="items-page-indicator" data-testid="catalog-page-indicator">
                  {showAll ? `عرض جميع النتائج (${filteredItems.length} صنف)` : `صفحة رقم ${safePage + 1} من ${totalPages} (${filteredItems.length} صنف)`}
                </span>
                <button
                  type="button"
                  className="items-page-btn"
                  data-testid="catalog-previous-page"
                  disabled={showAll || safePage <= 0}
                  onClick={() => { keyboard.hide(); setPageIndex(Math.max(0, safePage - 1)); }}
                >
                  الصفحة السابقة
                </button>
                <button
                  type="button"
                  className="items-page-btn"
                  data-testid="catalog-show-all"
                  onClick={() => { keyboard.hide(); setPageIndex(0); setShowAll((v) => !v); }}
                >
                  {showAll ? "تقسيم صفحات" : "عرض الكل"}
                </button>
              </div>:null}
              {selectedId ? <div className="items-touch-actions">
                <button type="button" className="items-page-btn" onClick={()=>{const item=ctx.inventory.find(i=>i.id===selectedId);if(item)selectItemForEdit(item);}}>تعديل الصنف المحدد</button>
                <button
                  type="button"
                  className="currencies-footer-hint"
                  data-testid="catalog-delete-btn"
                  onClick={() => void handleDeleteSelected()}
                >
                  حذف الصنف المحدد
                </button>

              </div> : null}
            </footer>
        </main>
      </MobileScroll>
      {showEditorForm && actionsOffscreen ? (
        <div className="items-catalog-floating-dock" data-testid="catalog-floating-dock">
          <button
            type="button"
            className="items-btn save"
            data-testid="catalog-dock-save-btn"
            disabled={saving}
            onClick={() => void (selectedId ? handleUpdateSelected() : handleSaveNew())}
          >
            {selectedId ? "حفظ التعديل" : "حفظ"}
          </button>
          <button
            type="button"
            className="items-btn cancel"
            onClick={() => {
              keyboard.hide();
              catalogGuard.requestClose();
            }}
          >
            الغاء الأمر
          </button>
          <button
            type="button"
            className="items-btn back-to-form"
            data-testid="catalog-dock-scroll-top-btn"
            onClick={() => {
              catalogActionsRef.current?.scrollIntoView({ block: "center", behavior: "auto" });
            }}
          >
            أعلى النموذج
          </button>
        </div>
      ) : null}
    </div>
  );
}

function inventoryReportScreen(warehouseId?: string, itemId?: string, currency?: string): FlowScreen {
  return {
    id: `inventory-report-${warehouseId ?? "all"}`,
    headerHeight: 58,
    header: (flow) => <InventoryHeader flow={flow} />,
    render: (flow) => <InventoryReportPage flow={flow} initialWarehouseId={warehouseId} initialItemId={itemId} initialCurrency={currency} />,
  };
}

function InventoryHeader({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const { screenRef } = useScreenPortal();
  const [overflowOpen, setOverflowOpen] = useState(false);
  useBackLayer(overflowOpen, () => { setOverflowOpen(false); return true; });
  const portal = screenRef.current?.querySelector(".nasqo-app");

  const runAction = (fn: () => void) => {
    keyboard.hide();
    setOverflowOpen(false);
    fn();
  };

  return (
    <>
      <AppHeader
        title="حركة المخزون"
        subtitle=""
        onBack={() => {
          setOverflowOpen(false);
          flow.pop();
        }}
        actions={[
          {
            label: "طباعة التقرير",
            icon: FileTextIcon,
            onClick: () => runAction(() => ctx.openPrintOptions("inventory")),
          },
          {
            label: "خيارات حركة المخازن",
            icon: DotsVerticalIcon,
            onClick: () => {
              keyboard.hide();
              setOverflowOpen((v) => !v);
            },
          },
        ]}
      />
      {overflowOpen && portal
        ? createPortal(
            <div className="nasqo-header-overflow-layer" data-testid="inventory-overflow-menu">
              <button
                type="button"
                className="context-menu-backdrop"
                aria-label="إغلاق خيارات حركة المخازن"
                onClick={() => setOverflowOpen(false)}
              />
              <div className="nasqo-header-overflow-menu" role="menu" aria-label="خيارات حركة المخازن">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => flow.push(itemsScreen()))}
                >
                  <TagPriceIcon />
                  <span>ملف الأصناف</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => flow.push(warehouseBalancesScreen()))}
                >
                  <CubeIcon />
                  <span>أرصدة المخزون</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => flow.push(inventoryTransfersScreen()))}
                >
                  <SwitchIcon />
                  <span>التحويلات المخزنية</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => flow.push(inventoryReconciliationScreen()))}
                >
                  <GearIcon />
                  <span>الجرد والتسويات</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="movement-export-excel-btn"
                  onClick={() => runAction(() => ctx.openExportMenu("inventory"))}
                >
                  <DownloadIcon />
                  <span>تصدير إكسل / PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => ctx.openPrintOptions("inventory"))}
                >
                  <FileTextIcon />
                  <span>طباعة التقرير</span>
                </button>
              </div>
            </div>,
            portal,
          )
        : null}
    </>
  );
}

function InventoryFooter({ initialWarehouseId }: { initialWarehouseId?: string }) {
  const ctx = useWorkspace();
  const activeStockItems = useMemo(
    () =>
      ctx.inventory.filter(
        (i) => Math.abs(i.quantity) > 0.0001 || Math.abs(i.computedQuantity ?? 0) > 0.0001 || i.quantityUnverified,
      ),
    [ctx.inventory],
  );
  const summary = computeInventorySummary(activeStockItems, initialWarehouseId);
  return (
    <div className="inventory-totals">
      <div>
        عدد الأصناف: <b>{summary.items.length}</b>
        {summary.unverifiedCount > 0 ? (
          <span style={{ color: "#b45309", marginRight: 8 }}> (بحاجة لتسوية: {summary.unverifiedCount})</span>
        ) : null}
      </div>
      <div>
        الكمية المعتمدة: <b>{formatAmount(summary.totalQuantity)}</b>　 القيمة:{" "}
        <b>{formatAmount(summary.totalValue)}</b>
      </div>
    </div>
  );
}

function InventoryReportPage({
  flow,
  initialWarehouseId, initialItemId, initialCurrency,
}: {
  flow: FlowControls;
  initialWarehouseId?: string; initialItemId?: string; initialCurrency?: string;
}) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const keyboard = useKeyboard();
  const { screenRef } = useScreenPortal();
  const [period, setPeriod] = useState("الكل");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(initialWarehouseId ?? "");
  const [selectedCurrency, setSelectedCurrency] = useState(initialCurrency ?? "الكل");
  const [profitBasis, setProfitBasis] = useState<"avg" | "cost" | "last">("avg");
  const [onlyMoved, setOnlyMoved] = useState(!initialItemId);
  const [exactItemId, setExactItemId] = useState(initialItemId);
  const [searchState, setSearchState] = useState<ReturnType<typeof createInitialSearchState>>(() => ({...createInitialSearchState(), query: ctx.inventory.find(i=>i.id===initialItemId)?.name??"", activePanel: initialItemId?"search" as const:null}));
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [movementReport, setMovementReport] = useState<Awaited<ReturnType<typeof fetchInventoryMovementsReport>> | null>(null);
  const [activeMovementItem, setActiveMovementItem] = useState<InventoryItemRecord | null>(null);
  const [itemHistoryScope, setItemHistoryScope] = useState<"report" | "all">("report");
  const [itemMoves, setItemMoves] = useState<Awaited<ReturnType<typeof fetchInventoryMovementsReport>>["movements"]>([]);
  const [loadingMoves, setLoadingMoves] = useState(false);
  const [itemMovesPage, setItemMovesPage] = useState<Awaited<ReturnType<typeof fetchInventoryMovementsReport>>["movementPage"]>();
  const [itemMovesError, setItemMovesError] = useState("");
  const movementGeneration = useRef(0);
  const movementRequest = useRef<number | null>(null);
  const movementPageRef = useRef<Awaited<ReturnType<typeof fetchInventoryMovementsReport>>["movementPage"]>(undefined);
  const [visibleRowCount, setVisibleRowCount] = useState(80);
  const searchQuery = searchState.query;
  const searchActive = isSearchActiveMode(searchState);

  useEffect(() => {
    setVisibleRowCount(80);
  }, [searchQuery, selectedWarehouseId, selectedCurrency, period, fromDate, toDate, onlyMoved]);

  const resetAllFilters = () => {
    setSelectedWarehouseId(initialWarehouseId ?? "");
    setSelectedCurrency("الكل");
    setPeriod("الكل");
    setFromDate("");
    setToDate("");
    setProfitBasis("avg");
    setOnlyMoved(true);
    setExactItemId(undefined);
    setSearchState(onSearchExit());
  };

  useEffect(() => {
    let active = true;
    void fetchInventoryMovementsReport(ctx.uid, {
      itemId: exactItemId,
      warehouseId: selectedWarehouseId || undefined,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      currency: selectedCurrency !== "الكل" ? selectedCurrency : undefined,
      profitBasis,
    })
      .then((res) => {
        if (active) setMovementReport(res);
      })
      .catch(() => {
        if (active) setMovementReport(null);
      });
    return () => {
      active = false;
    };
  }, [ctx.uid, ctx.ledger, ctx.inventory, exactItemId, fromDate, profitBasis, selectedCurrency, selectedWarehouseId, toDate]);

  const inventoryById = useMemo(() => new Map(ctx.inventory.map((i) => [i.id, i])), [ctx.inventory]);

  const allScopeRows = useMemo(() => {
    const rawReportRows = movementReport?.itemRows ?? [];
    const seenIds = new Set(rawReportRows.map((r) => r.id));
    const missingFromReport: typeof rawReportRows = ctx.inventory
      .filter((i) => !seenIds.has(i.id) && (!selectedWarehouseId || i.warehouseId === selectedWarehouseId || (i.quantityUnverified && i.legacyInvoiceQtyByWarehouse?.[selectedWarehouseId] !== undefined)))
      .map((i) => ({
        id: i.id,
        code: i.legacyId ?? null,
        name: i.name,
        sku: i.sku ?? "",
        unit: i.unit || "حبة",
        unit2: i.unit2 ?? "",
        count2: i.count2 ?? null,
        warehouseId: i.warehouseId,
        openingQty: i.quantityUnverified ? 0 : i.quantity,
        periodNetQty: 0,
        buyQty: 0,
        sellQty: 0,
        transferInQty: 0,
        transferOutQty: 0,
        buyTotal: 0,
        sellTotal: 0,
        availableQty: i.quantityUnverified ? (selectedWarehouseId ? (i.legacyInvoiceQtyByWarehouse?.[selectedWarehouseId] ?? 0) : (i.computedQuantity ?? 0)) : i.quantity,
        unitCost: i.avgCost,
        remainingValue: Math.round(approvedInventoryValue(i) * 100) / 100,
        profit: 0,
        avgCost: i.avgCost,
        sellingPrice: i.sellingPrice,
        catalogQuantity: i.quantity,
        quantityUnverified: Boolean(i.quantityUnverified),
        costUnverified: Boolean(i.costUnverified),
        hasMovement: Boolean(i.quantityUnverified && (selectedWarehouseId ? i.legacyInvoiceQtyByWarehouse?.[selectedWarehouseId] !== undefined : i.computedQuantity !== undefined)),
      }));
    return [...rawReportRows, ...missingFromReport].sort((a, b) =>
      b.name.localeCompare(a.name, "ar"),
    );
  }, [ctx.inventory, movementReport, selectedWarehouseId]);

  const reportRows = useMemo(() => {
    if (exactItemId) return allScopeRows.filter(row => row.id === exactItemId);
    const q = normalizeArabicSearch(searchQuery);
    if (q) {
      return allScopeRows.filter((row) => {
        const meta = inventoryById.get(row.id);
        const expiry = row.expiryDate || meta?.expiryDate || "";
        return matchesArabicSearch(
          `${row.code ?? ""} ${row.name} ${row.sku} ${row.unit} ${row.id} ${expiry} ${buildDateSearchTokens(expiry)}`,
          q,
        );
      });
    }
    if (onlyMoved) {
      return allScopeRows.filter(
        (r) => r.hasMovement || Math.abs(r.openingQty ?? 0) > 0.0001 || Math.abs(r.availableQty ?? 0) > 0.0001,
      );
    }
    return allScopeRows;
  }, [allScopeRows, exactItemId, inventoryById, onlyMoved, searchQuery]);

  useReportSource("inventory",()=>{
    if(!movementReport)throw new Error("انتظر اكتمال قراءة تقرير المخزون أو أعد المحاولة");
    const estimates=reportRows.some(r=>r.estimatedRemainingValue!==undefined);
    const rows=reportRows.map(r=>{const currency=String((r as {currencyCode?:string}).currencyCode||inventoryById.get(r.id)?.currencyCode||ctx.workspace?.defaultCurrency||"ريال");return {id:r.id,currency,cells:[r.code??r.id,r.name,r.unit,r.availableQty,r.buyTotal,r.sellTotal,r.remainingValue,r.profit,currency,...(estimates?[r.estimatedRemainingValue??"—",r.quantityUnverified?"كمية غير معتمدة":r.costUnverified?(r.remainingValue>0?"قيمة المشتريات الجديدة فقط؛ تكلفة الرصيد القديم غير معتمدة":"تكلفة الرصيد القديم غير معتمدة"):"معتمد"]:[])]};});
    const totals=Object.values(rows.reduce((out,row)=>{const t=out[row.currency]??={currency:row.currency,debit:0,credit:0,balance:0};t.debit+=Number(row.cells[4]);t.credit+=Number(row.cells[5]);t.balance+=Number(row.cells[6]);return out;},{} as Record<string,{currency:string;debit:number;credit:number;balance:number}>));
    return {catalogCards:catalogCardsForReport(ctx.inventory,new Set(reportRows.map(r=>r.id))),kind:"inventory",title:"حركة المخزون",scope:{warehouse:ctx.warehouses.find(w=>w.id===selectedWarehouseId)?.name||"جميع المخازن",from:fromDate,to:toDate,currency:selectedCurrency,search:searchQuery,...(estimates?{"التقييم":"التقدير حسب أساس السعر المختار، لا يدخل القيمة المعتمدة","أساس السعر":profitBasis==="cost"?"سعر التكلفة المرجعي":profitBasis==="last"?"آخر سعر شراء":"متوسط الشراء"}:{})},columns:["الرقم","الصنف","الوحدة","المتوفر","الشراء","البيع",estimates?"قيمة المتبقي المعتمدة":"قيمة المتبقي","الربح","العملة",...(estimates?["قيمة المتبقي التقديرية","حالة الاعتماد"]:[])],rows,totals};
  });
  const showOpeningCol = useMemo(
    () => Boolean(fromDate) || reportRows.some((r) => (r.openingQty ?? 0) !== 0),
    [fromDate, reportRows],
  );
  const totalRemainingQty = useMemo(
    () => Math.round(reportRows.reduce((sum, r) => sum + Number(r.availableQty ?? 0), 0) * 1000) / 1000,
    [reportRows],
  );

  const fallbackSummary = computeInventorySummary(ctx.inventory, selectedWarehouseId || undefined);
  const bulkTargetItems = useMemo(() => {
    if (exactItemId || reportRows.length > 0) {
      return reportRows.map((r) => inventoryById.get(r.id)).filter(Boolean) as InventoryItemRecord[];
    }
    const q = normalizeArabicSearch(searchQuery);
    return q
      ? fallbackSummary.items.filter((i) =>
          matchesArabicSearch(`${i.name} ${i.sku ?? ""} ${i.legacyId ?? ""} ${i.id} ${i.unit}`, q),
        )
      : fallbackSummary.items;
  }, [exactItemId, fallbackSummary.items, inventoryById, reportRows, searchQuery]);

  const closeItemMovements = useCallback(() => {
    movementGeneration.current += 1;
    movementRequest.current = null;
    setActiveMovementItem(null);
  }, []);

  useBackLayer(Boolean(activeMovementItem), () => { closeItemMovements(); return true; });

  const loadItemMovements = useCallback(async (offset: number, generation: number) => {
    if (!activeMovementItem || generation !== movementGeneration.current || movementRequest.current === generation) return;
    movementRequest.current = generation;
    setLoadingMoves(true);
    setItemMovesError("");
    try {
      const res = await fetchInventoryMovementsReport(ctx.uid, {
        itemId: activeMovementItem.id,
        warehouseId: itemHistoryScope === "report" ? selectedWarehouseId || undefined : undefined,
        fromDate: itemHistoryScope === "report" ? fromDate || undefined : undefined,
        toDate: itemHistoryScope === "report" ? toDate || undefined : undefined,
        currency: itemHistoryScope === "report" && selectedCurrency !== "الكل" ? selectedCurrency : undefined,
        profitBasis,
        movementOffset: offset,
        movementLimit: 100,
      });
      if (generation !== movementGeneration.current) return;
      if (res.movementPage && (res.movementPage.offset !== offset ||
          (res.movementPage.hasMore && (res.movementPage.nextOffset === null || res.movementPage.nextOffset <= offset)))) {
        throw new Error("تعذر استكمال سجل الحركات. أعد المحاولة.");
      }
      if (offset > 0 && movementPageRef.current && res.movementPage &&
          movementPageRef.current.totalCount !== res.movementPage.totalCount) {
        throw new Error("تغيّر سجل الحركات. أغلق الكشف وافتحه مجددًا لتحديثه.");
      }
      setItemMoves((previous) => {
        if (offset === 0) return res.movements;
        const seen = new Set(previous.map((row) => row.movementId).filter(Boolean));
        return [...previous, ...res.movements.filter((row) => {
          if (!row.movementId) return true;
          if (seen.has(row.movementId)) return false;
          seen.add(row.movementId);
          return true;
        })];
      });
      movementPageRef.current = res.movementPage;
      setItemMovesPage(res.movementPage);
    } catch (error) {
      if (generation === movementGeneration.current) {
        setItemMovesError(error instanceof Error ? error.message : "تعذر جلب سجل الحركات. أعد المحاولة.");
      }
    } finally {
      if (generation === movementGeneration.current) {
        movementRequest.current = null;
        setLoadingMoves(false);
      }
    }
  }, [activeMovementItem?.id, ctx.uid, selectedWarehouseId, fromDate, toDate, selectedCurrency, profitBasis, itemHistoryScope]);

  useEffect(() => {
    const generation = ++movementGeneration.current;
    movementRequest.current = null;
    movementPageRef.current = undefined;
    setItemMoves([]);
    setItemMovesPage(undefined);
    setItemMovesError("");
    setLoadingMoves(false);
    if (activeMovementItem) void loadItemMovements(0, generation);
    return () => { movementGeneration.current += 1; };
  }, [loadItemMovements, ctx.ledger, ctx.inventory]);

  const openItemMovements = (item: InventoryItemRecord) => {
    keyboard.hide();
    setItemHistoryScope("report");
    setActiveMovementItem(item);
  };

  const toggleItem = (id: string) => {
    triggerHaptic("light");
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    const visibleIds = bulkTargetItems.map((i) => i.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleIds));
    }
  };

  const scopedCurrencyTotals=Object.values(reportRows.reduce((out,r)=>{
    const currency=String((r as {currencyCode?:string}).currencyCode||inventoryById.get(r.id)?.currencyCode||ctx.workspace?.defaultCurrency||"ريال");
    const t=out[currency]??={currency,totalSales:0,totalPurchases:0,totalProfit:0,totalRemainingValue:0,activeItemsCount:0};
    t.totalSales+=r.sellTotal;t.totalPurchases+=r.buyTotal;t.totalProfit+=r.profit;t.totalRemainingValue+=r.remainingValue;t.activeItemsCount++;return out;
  },{} as Record<string,{currency:string;totalSales:number;totalPurchases:number;totalProfit:number;totalRemainingValue:number;activeItemsCount:number}>));
  const totals=scopedCurrencyTotals.length===1?scopedCurrencyTotals[0]:{totalSales:0,totalPurchases:0,totalProfit:0,totalRemainingValue:0,activeItemsCount:reportRows.length};
  const estimatedCurrencyTotals=Object.values(reportRows.reduce((out,row)=>{
    if(row.estimatedRemainingValue===undefined)return out;
    const currency=row.currencyCode||inventoryById.get(row.id)?.currencyCode||ctx.workspace?.defaultCurrency||"ريال";
    out[currency]??={currency,value:0};out[currency].value+=row.estimatedRemainingValue;return out;
  },{} as Record<string,{currency:string;value:number}>));

  const activeFiltersCount = countActiveFilters(
    {
      warehouse: selectedWarehouseId,
      currency: selectedCurrency,
      period,
      fromDate,
      toDate,
      onlyMoved,
    },
    {
      warehouse: initialWarehouseId ?? "",
      currency: "الكل",
      period: "الكل",
      fromDate: "",
      toDate: "",
      onlyMoved: true,
    },
  );

  const profitBasisLabel =
    profitBasis === "avg" ? "متوسط السعر" : profitBasis === "cost" ? "سعر التكلفة" : "آخر سعر";
  const multiCurrencyTotals =
    scopedCurrencyTotals.length > 1
      ? scopedCurrencyTotals
      : null;

  const movePortal = screenRef.current?.querySelector(".nasqo-app") ?? document.body;

  return (
    <>
      <div className="nasqo-pinned-layout smart-movements-layout" data-testid="inventory-report-screen" dir="rtl">
        <InventorySectionNav active="inventory-report" onNavigate={(target) => navigateInventorySection(flow, target)} />
        {movementReport && "dataScopeNote" in movementReport && typeof movementReport.dataScopeNote === "string" ? (
          <details style={{padding:"6px 10px",fontSize:"12px",color:"#64748b"}}><summary>تفاصيل مصدر الأرصدة</summary><p>{movementReport.dataScopeNote}</p></details>
        ) : null}
        <UnifiedSearchFilterBar
          testId="inventory-search-bar"
          inputTestId="inventory-search-input"
          ariaLabel="البحث في الأصناف"
          placeholder="ابحث برقم الصنف أو الاسم أو الباركود..."
          query={searchQuery}
          matchedCount={reportRows.length}
          totalCount={allScopeRows.length}
          unitLabel="صنف"
          isFocused={searchState.isFocused}
          onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
          onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
          onQueryChange={(next) => {
            setExactItemId(undefined);
            setSearchState(prev => onSearchQueryChange(prev, next));
          }}
          onClear={() => {
            setExactItemId(undefined);
            setSearchState(prev => onSearchClear(prev));
          }}
          onExitSearch={() => {
            setExactItemId(undefined);
            setSearchState(onSearchExit());
          }}
          panelToggles={[
            {
              id: "filters",
              label: "الفلاتر والتاريخ",
              activeCount: activeFiltersCount,
              expanded: searchState.activePanel === "filters",
              testId: "inventory-toggle-filters",
              onClick: () => setSearchState((prev) => onTogglePanel(prev, "filters")),
            },
            {
              id: "totals",
              label: "الإجماليات",
              expanded: searchState.activePanel === "totals",
              testId: "inventory-toggle-totals",
              onClick: () => setSearchState((prev) => onTogglePanel(prev, "totals")),
            },
            {
              id: "profit",
              label: profitBasis === "avg" ? "الأرباح" : `الأرباح: ${profitBasisLabel}`,
              activeCount: profitBasis !== "avg" ? 1 : 0,
              expanded: searchState.activePanel === "profit",
              testId: "inventory-toggle-profit",
              onClick: () => setSearchState((prev) => onTogglePanel(prev, "profit")),
            },
          ]}
          compactSummary={
            <div className="nasqo-compact-totals-wrap">
              {multiCurrencyTotals ? (
                <div className="nasqo-compact-totals-multi" data-testid="inventory-compact-totals">
                  {multiCurrencyTotals.map((ct) => (
                    <div key={ct.currency} className="nasqo-compact-totals-row">
                      <span className="nasqo-compact-curr">{ct.currency}</span>
                      <span className="nasqo-metric-sell">بيع <bdi>{formatAmount(ct.totalSales)}</bdi></span>
                      <span className="nasqo-metric-buy">شراء <bdi>{formatAmount(ct.totalPurchases)}</bdi></span>
                      <span className="nasqo-metric-profit">ربح <bdi>{formatAmount(ct.totalProfit)}</bdi></span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="nasqo-compact-totals-row" data-testid="inventory-compact-totals">
                  <span className="nasqo-metric-sell">بيع <b><bdi>{formatAmount(totals.totalSales)}</bdi></b></span>
                  <span className="nasqo-metric-sep" aria-hidden="true">·</span>
                  <span className="nasqo-metric-buy">شراء <b><bdi>{formatAmount(totals.totalPurchases)}</bdi></b></span>
                  <span className="nasqo-metric-sep" aria-hidden="true">·</span>
                  <span className="nasqo-metric-profit">ربح <b><bdi>{formatAmount(totals.totalProfit)}</bdi></b></span>
                </div>
              )}
              {fromDate || toDate ? (
                <div className="nasqo-summary-inline" data-testid="inventory-date-summary">
                  <bdi>{formatDateRangeLabel(fromDate, toDate)}</bdi>
                </div>
              ) : null}
            </div>
          }
          expandedPanel={
            searchState.activePanel === "filters" ? (
              <div className="nasqo-panel-grid" data-testid="inventory-filters-panel">
                <div className="smart-mv-box filter-box">
                  <div className="smart-mv-box-title">الفلتر</div>
                  <div className="smart-mv-field">
                    <span className="smart-mv-tag">المخزن</span>
                    <QuickCreateField
                      entityKind="warehouse"
                      buttonAriaLabel="إضافة مخزن سريع في التقرير"
                      onQuickCreate={() => ctx.openWarehouseReference((id) => {
                        setSelectedWarehouseId(id);
                        setSelectedIds(new Set());
                      })}
                      testId="inventory-report-warehouse-quick-create"
                    >
                      <select
                        aria-label="المخزن"
                        value={selectedWarehouseId}
                        onChange={(event) => {
                          setSelectedWarehouseId(event.target.value);
                          setSelectedIds(new Set());
                        }}
                      >
                        <option value="">جميع المخازن</option>
                        {ctx.warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </QuickCreateField>
                  </div>
                  <div className="smart-mv-field">
                    <span className="smart-mv-tag">العملة</span>
                    <QuickCreateField
                      entityKind="currency"
                      buttonAriaLabel="إضافة عملة سريعة في التقرير"
                      onQuickCreate={() => ctx.openCurrencyReference((c) => setSelectedCurrency(c), "nameAr")}
                      testId="inventory-report-currency-quick-create"
                    >
                      <select
                        aria-label="عملة حركة المخازن"
                        value={selectedCurrency}
                        onChange={(e) => setSelectedCurrency(e.target.value)}
                      >
                        <option value="الكل">جميع العملات</option>
                        {ctx.currencyCodes.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </QuickCreateField>
                  </div>
                </div>

                <div className="smart-mv-box date-box">
                  <div className="smart-mv-box-title">التاريخ</div>
                  <DateRangeFields
                    fromDate={fromDate}
                    toDate={toDate}
                    onFromDateChange={(next) => {
                      setPeriod(next || toDate ? "مخصص" : "الكل");
                      setFromDate(next);
                    }}
                    onToDateChange={(next) => {
                      setPeriod(fromDate || next ? "مخصص" : "الكل");
                      setToDate(next);
                    }}
                    onClear={() => {
                      setPeriod("الكل");
                      setFromDate("");
                      setToDate("");
                    }}
                    fromTestId="inventory-from-date"
                    toTestId="inventory-to-date"
                    clearTestId="inventory-clear-dates"
                  />
                </div>

                {activeFiltersCount > 0 ? (
                  <div className="nasqo-panel-actions">
                    <button
                      type="button"
                      className="nasqo-reset-search-btn"
                      onClick={resetAllFilters}
                    >
                      إعادة ضبط الفلاتر
                    </button>
                  </div>
                ) : null}
              </div>
            ) : searchState.activePanel === "totals" ? (
              <div className="smart-mv-box totals-box" data-testid="inventory-totals-cards">
                <div className="smart-mv-box-title">الإجماليات التفصيلية</div>
                {multiCurrencyTotals ? (
                  <div className="smart-mv-currency-totals">
                    {multiCurrencyTotals.map((ct) => (
                      <div key={ct.currency} className="smart-mv-currency-group">
                        <div className="smart-mv-currency-heading">{ct.currency}</div>
                        <div className="smart-mv-total-row">
                          <span className="smart-mv-pill sell">بيع</span>
                          <strong className="smart-mv-val sell">
                            <bdi>{formatAmount(ct.totalSales)} {ct.currency}</bdi>
                          </strong>
                        </div>
                        <div className="smart-mv-total-row">
                          <span className="smart-mv-pill buy">شراء</span>
                          <strong className="smart-mv-val buy">
                            <bdi>{formatAmount(ct.totalPurchases)} {ct.currency}</bdi>
                          </strong>
                        </div>
                        <div className="smart-mv-total-row">
                          <span className="smart-mv-pill profit">ربح</span>
                          <strong className="smart-mv-val profit">
                            <bdi>{formatAmount(ct.totalProfit)} {ct.currency}</bdi>
                          </strong>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="smart-mv-total-row">
                      <span className="smart-mv-pill sell">بيع</span>
                      <strong className="smart-mv-val sell">
                        <bdi>{formatAmount(totals.totalSales)}</bdi>
                      </strong>
                    </div>
                    <div className="smart-mv-total-row">
                      <span className="smart-mv-pill buy">شراء</span>
                      <strong className="smart-mv-val buy">
                        <bdi>{formatAmount(totals.totalPurchases)}</bdi>
                      </strong>
                    </div>
                    <div className="smart-mv-total-row">
                      <span className="smart-mv-pill profit">ربح</span>
                      <strong className="smart-mv-val profit">
                        <bdi>{formatAmount(totals.totalProfit)}</bdi>
                      </strong>
                    </div>
                  </>
                )}
              </div>
            ) : searchState.activePanel === "profit" ? (
              <div className="smart-mv-box profit-basis-box" data-testid="inventory-profit-panel">
                <div className="smart-mv-box-title">حساب الأرباح حسب</div>
                <div className="nasqo-radio-row">
                  <label className="smart-mv-radio">
                    <input
                      type="radio"
                      name="smart-profit-basis"
                      checked={profitBasis === "avg"}
                      onChange={() => setProfitBasis("avg")}
                    />
                    <span>متوسط السعر</span>
                  </label>
                  <label className="smart-mv-radio">
                    <input
                      type="radio"
                      name="smart-profit-basis"
                      checked={profitBasis === "cost"}
                      onChange={() => setProfitBasis("cost")}
                    />
                    <span>سعر التكلفة</span>
                  </label>
                  <label className="smart-mv-radio">
                    <input
                      type="radio"
                      name="smart-profit-basis"
                      checked={profitBasis === "last"}
                      onChange={() => setProfitBasis("last")}
                    />
                    <span>آخر سعر</span>
                  </label>
                </div>
              </div>
            ) : null
          }
        />

        <MobileScroll className="nasqo-flex-scroll inventory-report-scroll">
          <main className="inventory-report-page smart-movements-screen">
            {selectedIds.size > 0 ? (
              <InventoryBulkEditBar
                uid={ctx.uid}
                items={bulkTargetItems}
                selectedIds={selectedIds}
                onToggleSelectAll={toggleAll}
                onClearSelection={() => setSelectedIds(new Set())}
                onNotify={ctx.showToast}
              />
            ) : null}

            <div className="inventory-table-scroll smart-mv-table-wrap">
              <table className="inventory-table inventory-movements-table smart-mv-grid" data-testid="inventory-movements-table">
                <thead>
                  <tr>
                    <th scope="col">الرقم</th>
                    <th scope="col">اسم الصنف</th>
                    {showOpeningCol ? <th scope="col">رصيد سابق</th> : null}
                    <th scope="col">كمية الشراء</th>
                    <th scope="col">كمية البيع</th>
                    <th scope="col">وارد</th>
                    <th scope="col">منصرف</th>
                    {showOpeningCol ? <th scope="col">صافي الحركة</th> : null}
                    <th scope="col">اجمالي الشراء</th>
                    <th scope="col">اجمالي البيع</th>
                    <th scope="col">الكمية المتوفرة</th>
                    <th scope="col">الوحدة</th>
                    <th scope="col">اجمالي المتبقي</th>
                    <th scope="col">الربح</th>
                    <th scope="col">حركة</th>
                  </tr>
                </thead>
                <tbody>
                  {reportRows.slice(0, visibleRowCount).map((row, idx) => {
                    const liveItem = inventoryById.get(row.id);
                    const checked = selectedIds.has(row.id);
                    const isActiveRow = activeRowId ? activeRowId === row.id : idx === 0;
                    const shownAvailable = movementReport || liveItem?.quantityUnverified ? row.availableQty : (liveItem?.quantity ?? row.availableQty);
                    const showSearchDetails = searchQuery.trim().length > 0;
                    return (
                      <tr
                        key={row.id}
                        className={
                          isActiveRow
                            ? "smart-mv-row-active"
                            : checked
                              ? "inv-row-selected"
                              : idx % 2 === 1
                                ? "smart-mv-row-alt"
                                : undefined
                        }
                        onClick={() => {
                          keyboard.hide();
                          setActiveRowId(row.id);
                        }}
                      >
                        <td>
                          <bdi>{row.code ?? idx + 1}</bdi>
                        </td>
                        <td className="inv-name-col">
                          {row.name}
                          {showSearchDetails && row.sku ? <small className="inv-sku-meta"> ({row.sku})</small> : null}
                        </td>
                        {showOpeningCol ? <td>{formatQuantity(row.openingQty ?? 0)}</td> : null}
                        <td>{formatQuantity(row.buyQty)}</td>
                        <td>{formatQuantity(row.sellQty)}</td>
                        <td>{formatQuantity(row.transferInQty)}</td>
                        <td>{formatQuantity(row.transferOutQty)}</td>
                        {showOpeningCol ? (
                          <td>
                            {(row.periodNetQty ?? 0) < 0
                              ? `${formatQuantity(Math.abs(row.periodNetQty ?? 0))}-`
                              : formatQuantity(row.periodNetQty ?? 0)}
                          </td>
                        ) : null}
                        <td>{formatAmount(row.buyTotal)}</td>
                        <td>{formatAmount(row.sellTotal)}</td>
                        <td>
                          <b>{formatQuantity(shownAvailable)}</b>
                          {row.quantityUnverified ? (
                            <small style={{ display: "block", color: isActiveRow ? "#fff" : "#b45309", fontSize: 9.5 }}>كمية غير معتمدة</small>
                          ) : row.costUnverified ? <small style={{ display: "block", color: isActiveRow ? "#fff" : "#b45309", fontSize: 9.5 }}>كمية معتمدة — التكلفة غير معتمدة</small> : null}
                        </td>
                        <td>{row.unit}</td>
                        <td>{row.costUnverified && row.remainingValue > 0 ? <>
                          <bdi>{formatAmount(row.remainingValue)}</bdi><small style={{display:"block"}}>قيمة المشتريات الجديدة فقط</small>
                          {row.estimatedRemainingValue!==undefined ? <small style={{display:"block"}}>تقدير الإجمالي: {formatAmount(row.estimatedRemainingValue)}</small> : null}
                        </> : row.estimatedRemainingValue!==undefined ? <>
                          <bdi>{formatAmount(row.estimatedRemainingValue)}</bdi>
                          <small style={{display:"block"}}>تقديرية — غير معتمدة</small>
                        </> : row.costUnverified||row.quantityUnverified ? "غير معتمدة" : formatAmount(row.remainingValue)}</td>
                        <td>
                          {row.profit < 0 ? `${formatAmount(Math.abs(row.profit))}-` : formatAmount(row.profit)}
                        </td>
                        <td className="smart-mv-actions-cell">
                          <input
                            type="checkbox"
                            aria-label={`تحديد ${row.name}`}
                            checked={checked}
                            onChange={() => toggleItem(row.id)}
                            data-testid={`inv-checkbox-${row.id}`}
                          />
                          {liveItem ? (
                            <button
                              type="button"
                              className="inv-move-btn"
                              aria-label={`حركة صنف ${row.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openItemMovements(liveItem);
                              }}
                            >
                              حركة
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                  {reportRows.length > visibleRowCount ? (
                    <tr>
                      <td colSpan={showOpeningCol ? 15 : 13} style={{ textAlign: "center", padding: 10 }}>
                        <button
                          type="button"
                          className="load-more-list-btn"
                          onClick={() => setVisibleRowCount((v) => v + 100)}
                        >
                          عرض المزيد (المعروض {visibleRowCount} من {reportRows.length} صنف)
                        </button>
                      </td>
                    </tr>
                  ) : null}
                  {reportRows.length === 0 ? (
                    <tr>
                      <td colSpan={showOpeningCol ? 15 : 13} className="nasqo-empty-table-cell">
                        {movementReport ? (
                          <>
                            <div>
                              {searchQuery.trim()
                                ? `لا توجد أصناف مطابقة لـ «${searchQuery.trim()}».`
                                : "لا توجد حركات أصناف في النطاق المحدد."}
                            </div>
                            {searchQuery.trim() || activeFiltersCount > 0 ? (
                              <button
                                type="button"
                                className="nasqo-reset-search-btn"
                                onClick={resetAllFilters}
                              >
                                مسح البحث وإعادة ضبط الفلاتر
                              </button>
                            ) : null}
                          </>
                        ) : (
                          <NasqoBrandLoader size="sm" label="جارٍ تحميل تقرير حركة المخازن..." />
                        )}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            {!searchActive ? (
              <footer className={`smart-mv-bottom-bar${estimatedCurrencyTotals.length>0?" has-estimates":""}`} data-testid="inventory-movements-footer">
                <label className="smart-mv-show-all-toggle">
                  <input
                    type="checkbox"
                    checked={!onlyMoved}
                    onChange={(e) => setOnlyMoved(!e.target.checked)}
                  />
                  <span>إظهار كل أصناف الدليل ({ctx.inventory.length})</span>
                </label>
                <div className="smart-mv-bottom-center">
                  كمية المتبقي : <bdi>{formatQuantity(totalRemainingQty)}</bdi>
                  {estimatedCurrencyTotals.length>0&&<div data-testid="inventory-estimated-value">
                    قيمة المتبقي التقديرية : {estimatedCurrencyTotals.map(t=>`${formatAmount(t.value)} ${t.currency}`).join(" • ")}
                    <small style={{display:"block"}}>للأرصدة غير المعتمدة — حسب أساس السعر المختار</small>
                  </div>}
                  {multiCurrencyTotals ? (
                    <>
                      {" | "}
                      {multiCurrencyTotals
                        .map((ct) => `${estimatedCurrencyTotals.length>0?"المعتمدة: ":""}${formatAmount(ct.totalRemainingValue)} ${ct.currency}`)
                        .join(" • ")}
                    </>
                  ) : (
                    <>
                      {" | "}{estimatedCurrencyTotals.length>0?"قيمة المتبقي المعتمدة":"قيمة المتبقي"} : <bdi>{formatAmount(totals.totalRemainingValue)}</bdi>
                    </>
                  )}
                </div>
                <div className="smart-mv-bottom-left">
                  عدد السجلات <bdi>{reportRows.length}</bdi>
                </div>
              </footer>
            ) : null}
          </main>
        </MobileScroll>
      </div>
      {activeMovementItem && movePortal
          ? createPortal(
          <div className="center-modal-layer" data-testid="item-movements-modal">
            <button
              className="center-modal-backdrop"
              onClick={closeItemMovements}
              aria-label="إغلاق حركة الصنف"
            />
            <section
              className="account-groups-modal item-history-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="item-moves-title"
            >
              <header className="smart-modal-header" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className="smart-modal-close"
                  onClick={closeItemMovements}
                  aria-label="إغلاق"
                >
                  <Cross2Icon />
                </button>
                <h2 id="item-moves-title">حركة صنف: {activeMovementItem.name}</h2>
                <span className="smart-modal-spacer" aria-hidden="true" />
              </header>
              <div className="item-history-scope" data-testid="item-history-scope">
                <div className="item-history-scope-actions" role="group" aria-label="نطاق حركة الصنف">
                  <button className={`nasqo-aux-toggle${itemHistoryScope === "report" ? " is-expanded" : ""}`} aria-pressed={itemHistoryScope === "report"} onClick={()=>{keyboard.hide();setItemHistoryScope("report");}}>فلاتر التقرير</button>
                  <button className={`nasqo-aux-toggle${itemHistoryScope === "all" ? " is-expanded" : ""}`} aria-pressed={itemHistoryScope === "all"} onClick={()=>{keyboard.hide();setItemHistoryScope("all");}}>سجل الصنف كاملًا</button>
                </div>
                <p>{itemHistoryScope === "all" ? "جميع المخازن والعملات والتواريخ — فلاتر التقرير الأصلي محفوظة" : `المخزن: ${ctx.warehouses.find(w=>w.id===selectedWarehouseId)?.name || "جميع المخازن"} · العملة: ${selectedCurrency} · الفترة: ${formatDateRangeLabel(fromDate,toDate) || "كامل السجل"}`}</p>
              </div>
              <MobileScroll className="item-history-scroll"><div className="item-history-body">
                {loadingMoves && itemMoves.length === 0 ? (
                  <NasqoBrandLoader size="sm" label="جارٍ جلب سجل الحركات..." />
                ) : itemMoves.length === 0 && !itemMovesError ? (
                  <p className="cash-empty">لا توجد حركات لهذا الصنف ضمن المخزن والعملة والفترة المحددة.</p>
                ) : (
                  <table className="account-groups-table" style={{ width: "100%", fontSize: 11 }}>
                    <thead>
                      <tr>
                        <th>التاريخ</th>
                        <th>النوع</th>
                        <th>الحساب / التحويل</th>
                        <th>المخزن</th>
                        <th>الكمية</th>
                        <th>السعر</th>
                      </tr>
                    </thead>
                    <tbody>
                      {itemMoves.map((mv, idx) => (
                        <tr key={mv.movementId ?? `${mv.refId}-${idx}`} data-testid="item-movement-row" data-movement-id={mv.movementId}>
                          <td>{mv.date || "—"}</td>
                          <td>
                            {mv.label} {mv.entryNumber ? `#${mv.entryNumber}` : ""}
                          </td>
                          <td>{mv.accountName}</td>
                          <td>{mv.warehouseName}</td>
                          <td style={{ color: mv.effectQty < 0 ? "#dc2626" : "#059669", fontWeight: 700 }}>
                            {formatQuantity(mv.quantity)} {mv.unit}
                          </td>
                          <td>{mv.price > 0 ? <><bdi>{formatAmount(mv.price)}</bdi><small className="item-history-currency">{mv.currency}</small></> : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {itemMovesError ? (
                  <div role="alert" data-testid="item-movements-error">
                    <p>{itemMovesError}</p>
                    <button type="button" className="load-more-list-btn" data-testid="item-movements-retry"
                      disabled={loadingMoves}
                      onClick={() => void loadItemMovements(itemMovesPage?.nextOffset ?? 0, movementGeneration.current)}>
                      إعادة المحاولة
                    </button>
                  </div>
                ) : itemMovesPage?.hasMore ? (
                  <button type="button" className="load-more-list-btn" data-testid="item-movements-load-more"
                    disabled={loadingMoves}
                    onClick={() => void loadItemMovements(itemMovesPage.nextOffset!, movementGeneration.current)}>
                    {loadingMoves ? "جارٍ تحميل المزيد..." : "عرض المزيد من الحركات"}
                  </button>
                ) : null}
              </div></MobileScroll>
              <footer className="account-groups-footer" style={{ flexShrink: 0 }}>
                <span data-testid="item-movements-count">الحركات المعروضة: {itemMoves.length}{itemMovesPage ? ` من ${itemMovesPage.totalCount}` : ""}</span>
                <button type="button" className="ag-btn close" onClick={closeItemMovements}>
                  إغلاق
                </button>
              </footer>
            </section>
          </div>,
          movePortal,
        ) : null}
    </>
  );
}

function analyticsDashboardScreen(): FlowScreen {
  return {
    id: "analytics-dashboard",
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="لوحة المبيعات والمخزون" onBack={flow.pop} />,
    render: (flow) => <AnalyticsDashboardPage flow={flow} />,
  };
}

function AnalyticsDashboardPage({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;

  return (
    <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ تحميل لوحة المبيعات..." />}>
    <DashboardScreen
      companyName={
        !ctx.workspace?.companyName || ctx.workspace.companyName === "نسقو برو ERP"
          ? "نسقو برو"
          : ctx.workspace.companyName
      }
      defaultCurrency={ctx.workspace?.defaultCurrency || "ريال"}
      accounts={ctx.accounts}
      ledger={ctx.ledger}
      warehouses={ctx.warehouses}
      inventory={ctx.inventory}
      currencies={ctx.currencies}
      loading={ctx.syncing}
      onOpenSales={() => flow.push(purchasesScreen("sales"))}
      onOpenSupplier={(accountId) => flow.push(supplierScreen(accountId))}
      onPreviewInvoice={(entryId) => flow.push(cashInvoicePreviewScreen(entryId))}
      onAddInventoryItem={ctx.openInventoryAdd}
      onUpdateItemThreshold={async (item, newThreshold) => {
        await updateInventoryItem(ctx.uid, item.id, {
          ...item,
          minThreshold: newThreshold,
        });
      }}
      onOpenInventoryReport={() => flow.push(inventoryReportScreen())}
      onOpenDailyJournal={() => flow.push(dailyJournalScreen())}
      onNotify={ctx.showToast}
    />
    </Suspense>
  );
}

const ERP_SCREEN_TITLES: Record<ErpModuleId, string> = {
  "erp-hub": "مركز الإدارة المتقدمة",
  "erp-finance": "القوائم المالية والأستاذ العام",
  "erp-hr": "الموارد البشرية والرواتب",
  "erp-crm": "المبيعات ونقطة البيع",
  "erp-procurement": "المشتريات وسلسلة التوريد",
  "erp-manufacturing": "التصنيع ومراكز التكلفة",
};

function erpModuleScreen(moduleId: ErpModuleId): FlowScreen {
  return {
    id: `${moduleId}-${Date.now()}`,
    headerHeight: 54,
    header: (flow) => <SimpleAppHeader title={ERP_SCREEN_TITLES[moduleId]} onBack={flow.pop} />,
    render: (flow) => (
      <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح الشاشة..." testId="erp-module-loading" />}>
        <ErpModulePage moduleId={moduleId} flow={flow} />
      </Suspense>
    ),
  };
}

function ErpModulePage({ moduleId, flow }: { moduleId: ErpModuleId; flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const companyName = ctx.workspace?.companyName || "نسقو برو";
  const currency = ctx.workspace?.defaultCurrency || "ريال";

  const handleErpQuickCreate = useCallback(
    (source: "accounts" | "warehouses" | "inventory" | "currencies", onSelect: (idOrCode: string) => void) => {
      if (source === "accounts") {
        ctx.openAccountReference(onSelect, false);
        return;
      }
      if (source === "warehouses") {
        ctx.openWarehouseReference(onSelect);
        return;
      }
      if (source === "currencies") {
        ctx.openCurrencyReference(onSelect, "nameAr");
        return;
      }
      if (source === "inventory") {
        ctx.openItemReference((item) => onSelect(item.id), currency);
      }
    },
    [ctx, currency],
  );

  if (moduleId === "erp-finance") {
    return (
      <ErpFinanceScreen
        uid={ctx.uid}
        companyName={companyName}
        currency={currency}
        accounts={ctx.accounts}
        ledger={ctx.ledger}
        inventory={ctx.inventory}
        cashboxes={ctx.cashboxes}
        erpData={ctx.erpData}
        onUpdateErpData={ctx.updateErpData}
        onToast={ctx.showToast}
      />
    );
  }
  if (moduleId === "erp-hr") {
    return (
      <ErpHrScreen
        uid={ctx.uid}
        currency={currency}
        accounts={ctx.accounts}
        warehouses={ctx.warehouses}
        erpData={ctx.erpData}
        onUpdateErpData={ctx.updateErpData}
        onQuickCreate={handleErpQuickCreate}
        onToast={ctx.showToast}
      />
    );
  }
  if (moduleId === "erp-crm") {
    return (
      <ErpCrmPosScreen
        uid={ctx.uid}
        currency={currency}
        accounts={ctx.accounts}
        warehouses={ctx.warehouses}
        inventory={ctx.inventory}
        currencyCodes={ctx.currencyCodes}
        erpData={ctx.erpData}
        onUpdateErpData={ctx.updateErpData}
        onQuickCreate={handleErpQuickCreate}
        onQuickCreateItem={(onSelect, initialName) => ctx.openItemReference(onSelect, currency, initialName)}
        onToast={ctx.showToast}
      />
    );
  }
  if (moduleId === "erp-procurement") {
    return (
      <ErpProcurementScreen
        uid={ctx.uid}
        currency={currency}
        accounts={ctx.accounts}
        warehouses={ctx.warehouses}
        inventory={ctx.inventory}
        currencyCodes={ctx.currencyCodes}
        erpData={ctx.erpData}
        onUpdateErpData={ctx.updateErpData}
        onQuickCreate={handleErpQuickCreate}
        onToast={ctx.showToast}
      />
    );
  }
  if (moduleId === "erp-manufacturing") {
    return (
      <ErpManufacturingScreen
        uid={ctx.uid}
        currency={currency}
        accounts={ctx.accounts}
        ledger={ctx.ledger}
        warehouses={ctx.warehouses}
        inventory={ctx.inventory}
        currencyCodes={ctx.currencyCodes}
        erpData={ctx.erpData}
        onUpdateErpData={ctx.updateErpData}
        onQuickCreate={handleErpQuickCreate}
        onToast={ctx.showToast}
      />
    );
  }
  return (
    <ErpHubScreen
      companyName={companyName}
      currency={currency}
      accounts={ctx.accounts}
      ledger={ctx.ledger}
      warehouses={ctx.warehouses}
      inventory={ctx.inventory}
      erpData={ctx.erpData}
      onOpenModule={(nextId) => flow.push(erpModuleScreen(nextId))}
      onOpenInventory={() => flow.push(inventoryReportScreen())}
    />
  );
}

function dailyJournalScreen(): FlowScreen {
  return {
    id: "daily-journal",
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="الحركة اليومية" onBack={flow.pop} />,
    render: (flow) => <DailyJournalPage flow={flow} />,
  };
}

function DailyJournalPage({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const [kindFilter, setKindFilter] = useState<"all" | "invoice" | "voucher" | "transfer" | "other">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [visibleCount, setVisibleCount] = useState(60);
  const searchQuery = searchState.query;
  const searchActive = isSearchActiveMode(searchState);

  const accountsById = useMemo(
    () => new Map(ctx.accounts.map((a) => [a.id, a])),
    [ctx.accounts],
  );

  const activeEntries = useMemo(
    () =>
      ctx.ledger
        .filter((e) => !e.deleted)
        .sort((a, b) => b.createdAtMs - a.createdAtMs || b.entryNumber - a.entryNumber),
    [ctx.ledger],
  );

  const filteredEntries = useMemo(() => {
    const q = normalizeArabicSearch(searchQuery);
    return activeEntries.filter((item) => {
      if ((fromDate || toDate) && !isWithinDateRange(item.entryDate, fromDate, toDate)) {
        return false;
      }
      if (kindFilter === "invoice") {
        if (item.kind !== "invoice" && item.kind !== "return") return false;
      } else if (kindFilter === "voucher") {
        if (item.kind !== "voucher") return false;
      } else if (kindFilter === "transfer") {
        if (item.kind !== "transfer") return false;
      } else if (kindFilter === "other") {
        if (item.kind === "invoice" || item.kind === "return" || item.kind === "voucher" || item.kind === "transfer") {
          return false;
        }
      }
      if (!q) return true;
      return matchesArabicSearch(
        `${item.entryNumber} ${item.accountName} ${item.details} ${item.typeLabel} ${item.entryDate} ${buildDateSearchTokens(item.entryDate)} ${item.documentNumber} ${item.amount} ${item.currency} ${item.warehouseName}`,
        q,
      );
    });
  }, [activeEntries, fromDate, kindFilter, searchQuery, toDate]);

  useEffect(() => {
    setVisibleCount(60);
  }, [searchQuery, kindFilter, fromDate, toDate]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount],
  );

  const remainingCount = Math.max(0, filteredEntries.length - visibleEntries.length);
  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeDateCount = countActiveFilters(
    { fromDate, toDate },
    { fromDate: "", toDate: "" },
  );

  return (
    <div className="nasqo-pinned-layout daily-journal-layout" data-testid="daily-journal-screen" dir="rtl">
      <UnifiedSearchFilterBar
        testId="daily-journal-search-bar"
        inputTestId="daily-journal-search"
        ariaLabel="بحث في الحركة اليومية"
        placeholder="ابحث باسم الحساب، البيان، الرقم، أو التاريخ..."
        query={searchQuery}
        matchedCount={filteredEntries.length}
        totalCount={activeEntries.length}
        unitLabel="حركة"
        isFocused={searchState.isFocused}
        onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
        onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
        onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
        onClear={() => setSearchState((prev) => onSearchClear(prev))}
        onExitSearch={() => setSearchState(onSearchExit())}
        panelToggles={[
          {
            id: "dates",
            label: "التاريخ",
            activeCount: activeDateCount,
            expanded: searchState.activePanel === "dates",
            testId: "daily-journal-toggle-dates",
            onClick: () => setSearchState((prev) => onTogglePanel(prev, "dates")),
          },
        ]}
        compactSummary={
          <div className="daily-journal-summary-wrap">
            <div className="daily-journal-chips" role="group" aria-label="نوع الحركة">
              {(
                [
                  ["all", "الكل"],
                  ["invoice", "فواتير"],
                  ["voucher", "سندات"],
                  ["transfer", "حوالات"],
                  ["other", "أخرى"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`daily-journal-chip${kindFilter === key ? " active" : ""}`}
                  aria-pressed={kindFilter === key}
                  onClick={() => setKindFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {dateRangeLabel ? (
              <div className="nasqo-summary-inline" data-testid="daily-journal-date-summary">
                <bdi>{dateRangeLabel}</bdi>
              </div>
            ) : null}
          </div>
        }
        expandedPanel={
          searchState.activePanel === "dates" ? (
            <div className="nasqo-inline-filter-card" data-testid="daily-journal-dates-panel">
              <DateRangeFields
                fromDate={fromDate}
                toDate={toDate}
                onFromDateChange={setFromDate}
                onToDateChange={setToDate}
                fromTestId="daily-journal-from-date"
                toTestId="daily-journal-to-date"
                clearTestId="daily-journal-clear-dates"
              />
            </div>
          ) : null
        }
      />

      <MobileScroll className="nasqo-flex-scroll app-screen">
        <main className="purchases-page page-with-footer">
          {!searchActive ? (
            <div className="list-heading">
              <div>
                <strong>سجل القيود والعمليات</strong>
                <span>
                  {filteredEntries.length === activeEntries.length
                    ? `جميع الحركات المحفوظة (${activeEntries.length})`
                    : `نتائج التصفية: ${filteredEntries.length} من ${activeEntries.length}`}
                </span>
              </div>
              <span className="result-count">{filteredEntries.length}</span>
            </div>
          ) : null}

          {filteredEntries.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty">
                {activeEntries.length === 0
                  ? "لا توجد حركات مسجلة بعد."
                  : "لا توجد حركات مطابقة للبحث أو التصفية الحالية."}
              </p>
              {searchQuery.trim() || kindFilter !== "all" || fromDate || toDate ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => {
                    setKindFilter("all");
                    setFromDate("");
                    setToDate("");
                    setSearchState(onSearchExit());
                  }}
                >
                  مسح البحث وإعادة ضبط الفلاتر
                </button>
              ) : null}
            </div>
          ) : (
            <section className="transactions-list">
              {visibleEntries.map((item) => (
                <article key={item.id} className="transaction-card">
                  <div className="transaction-grid">
                    <span className={`transaction-type ${item.direction}`}>{item.typeLabel}</span>
                    <strong className={`transaction-amount ${item.direction}`}>
                      {formatAmount(item.amount)} {item.currency}
                    </strong>
                    <span className="transaction-detail">
                      <b>
                        {item.accountName}
                        {item.details ? ` · ${item.details}` : ""}
                      </b>
                      <time>{item.entryDate}</time>
                      <em>#{item.entryNumber}</em>
                    </span>
                    <span className="transaction-balance">{item.warehouseName || "—"}</span>
                  </div>
                  <div className="transaction-actions">
                    <button
                      aria-label={`تعديل #${item.entryNumber}`}
                      onClick={() => {
                        const acc = accountsById.get(item.accountId);
                        if (item.kind === "invoice" || item.kind === "return" || item.kind === "quote" || item.kind === "order") {
                          ctx.openInvoiceEdit(item, acc);
                        } else {
                          ctx.openTransaction(acc, item);
                        }
                      }}
                    >
                      <Pencil1Icon />
                    </button>
                    <button
                      aria-label={`معاينة فاتورة #${item.entryNumber}`}
                      onClick={() => flow.push(cashInvoicePreviewScreen(item.id))}
                    >
                      <FileTextIcon />
                    </button>
                    <button
                      type="button"
                      aria-label={`نقل #${item.entryNumber} إلى السلة`}
                      title="نقل إلى سلة المحذوفات"
                      style={{ color: "#c91b08" }}
                      onClick={async () => {
                        try {
                          await setLedgerDeleted(ctx.uid, item.id, true);
                          triggerHaptic("warning");
                          ctx.showToast(`تم نقل العملية #${item.entryNumber} إلى سلة المحذوفات`);
                        } catch (error) {
                          ctx.showToast(error instanceof Error ? error.message : "تعذر نقل العملية إلى السلة");
                        }
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </article>
              ))}
              {remainingCount > 0 ? (
                <div className="load-more-list-wrap">
                  <button
                    type="button"
                    className="load-more-list-btn"
                    data-testid="daily-journal-load-more"
                    onClick={() => setVisibleCount((v) => v + 80)}
                  >
                    عرض المزيد (المعروض {visibleEntries.length} من {filteredEntries.length} · متبقي {remainingCount})
                  </button>
                </div>
              ) : null}
            </section>
          )}
        </main>
      </MobileScroll>
    </div>
  );
}

type DraftInvoiceRow = {
  rowId: string;
  inventoryItemId?: string;
  itemCode?: string;
  sku?: string;
  itemName: string;
  unit: string;
  unitNum?: 1 | 2 | 3;
  quantity: string;
  price: string;
  discount: string;
  priceEdited?: boolean;
  priceLookupKey?: string;
  priceSuggested?: boolean;
};

type InvoiceUiDraft = {
  cashier?: boolean;
  version: 1;
  sourceSha?: string;
  intent: InvoiceIntent;
  kindOverride?: "purchase" | "sale";
  accountId: string;
  editingEntryId?: string;
  entryId: string;
  fields: Record<string, unknown>;
};

function isInvoiceUiDraft(value: unknown): value is InvoiceUiDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as InvoiceUiDraft;
  const f = draft.fields;
  if (draft.version !== 1 || !["invoice", "return", "quote", "order"].includes(draft.intent) ||
      typeof draft.accountId !== "string" || !/^[A-Za-z0-9:_-]{1,140}$/.test(draft.entryId) ||
      (draft.editingEntryId !== undefined && typeof draft.editingEntryId !== "string") ||
      (draft.sourceSha !== undefined && (typeof draft.sourceSha !== "string" || !/^[a-f0-9]{64}$/.test(draft.sourceSha))) ||
      !f || typeof f !== "object") return false;
  if (!["content", "payment", "kind", "amount", "note", "documentNumber", "entryNumber", "entryDate", "expenseCategory", "currency", "exchangeRate", "warehouseId", "accountId", "itemSearch", "localTaxAmount", "localTaxMode", "localOriginalId"].every((key) => typeof f[key] === "string")) return false;
  return f.accountId === draft.accountId && ["amount", "rate"].includes(String(f.localTaxMode)) &&
    (f.cashboxId === undefined || (typeof f.cashboxId === "number" && Number.isSafeInteger(f.cashboxId))) &&
    ["items", "free"].includes(String(f.content)) && ["cash", "credit"].includes(String(f.payment)) &&
    ["purchase", "sale"].includes(String(f.kind)) && typeof f.isReturn === "boolean" &&
    (f.freeAmountOnly === undefined || typeof f.freeAmountOnly === "boolean") &&
    (f.freeRows === undefined || (Array.isArray(f.freeRows) && f.freeRows.length <= 150 &&
      f.freeRows.every((row) => row && ["rowId", "itemName", "unit", "quantity", "price", "discount"].every((key) => typeof row[key] === "string") && !row.inventoryItemId))) &&
    Array.isArray(f.rows) && f.rows.length <= 500 && f.rows.every((row) => row &&
      ["rowId", "itemName", "unit", "quantity", "price", "discount"].every((key) => typeof row[key] === "string") &&
      (row.inventoryItemId === undefined || typeof row.inventoryItemId === "string") &&
      (row.unitNum === undefined || [1, 2, 3].includes(row.unitNum))) &&
    f.localReturnQty !== null && typeof f.localReturnQty === "object" &&
    Object.values(f.localReturnQty).every((quantity) => typeof quantity === "string");
}

function canRestoreInvoiceDraft(draft: InvoiceUiDraft, records: Pick<LiveWorkspaceState,
  "accounts" | "ledger" | "warehouses" | "inventory" | "cashboxes" | "currencyCodes" | "workspace">): boolean {
  const fields = draft.fields;
  return legacyCopySourceMatches(draft, records.workspace?.legacySourceSha) &&
    (!draft.accountId || records.accounts.some((record) => record.id === draft.accountId)) &&
    (!draft.editingEntryId || records.ledger.some((record) => record.id === draft.editingEntryId && !record.deleted)) &&
    (fields.content === "free" || !fields.warehouseId || records.warehouses.some((record) => record.id === fields.warehouseId)) &&
    (fields.cashboxId === undefined || records.cashboxes.some((record) => record.id === fields.cashboxId)) &&
    (!fields.localOriginalId || records.ledger.some((record) => record.id === fields.localOriginalId && !record.deleted)) &&
    records.currencyCodes.includes(String(fields.currency)) &&
    (fields.content === "free" || (fields.rows as DraftInvoiceRow[]).every((row) => !row.inventoryItemId || records.inventory.some((record) => record.id === row.inventoryItemId)));
}

function stripAutoLineSummary(details: string): string {
  const trimmed = details.trim();
  if (!trimmed) return "";
  if (/^\[.*\]$/s.test(trimmed)) return "";
  return trimmed.replace(/\s*—\s*\[[^\]]*\]\s*$/, "").trim();
}

function unitPriceForProduct(item: InventoryItemRecord, unitNum: 1 | 2 | 3, kind: "purchase" | "sale", currency: CurrencyCode): number {
  if (item.currencyCode && item.currencyCode !== currency) return 0;
  const c2 = item.count2 && item.count2 > 0 ? item.count2 : 1;
  const c3 = item.count3 && item.count3 > 0 ? item.count3 : 1;
  const mult = unitNum === 2 ? c2 : unitNum === 3 ? c2 * c3 : 1;
  if (kind === "purchase") {
    const reference = item.defaultPurchasePrice
      ?? (item.costUnverified || item.quantityUnverified ? getCatalogReferenceCost(item) ?? 0 : item.avgCost);
    return reference > 0 ? Math.round(reference * mult * 100) / 100 : 0;
  }
  if (unitNum === 2 && item.sprice2 && item.sprice2 > 0) return item.sprice2;
  if (unitNum === 3 && item.sprice3 && item.sprice3 > 0) return item.sprice3;
  const baseSale = item.sellingPrice ?? 0;
  return Math.round(baseSale * mult * 100) / 100;
}

function InvoiceModal({
  cashier = false,
  open,
  initialAccount,
  editingEntry,
  intent,
  kindOverride,
  onClose,
  onAddAccount,
}: {
  cashier?: boolean;
  open: boolean;
  initialAccount?: AccountRecord;
  editingEntry?: LedgerEntryRecord;
  intent: InvoiceIntent;
  kindOverride?: "purchase" | "sale";
  onClose: () => void;
  onAddAccount: () => void;
}) {
  const ctx = useWorkspace();
  const cashierPrefs = cashier && !editingEntry ? ctx.workspace?.cashierSettings : undefined;
  const userPrefs = ctx.workspace?.userPreferences;
  const business = ctx.workspace?.businessProfile;
  const defaults = useRef(ctx.workspace?.referenceDefaults).current;
  const initialReferenceAccount = initialAccount ?? ctx.accounts.find(a=>a.id===(cashier ? cashierPrefs?.accountId ?? defaults?.accountId : defaults?.accountId) && (!userPrefs?.defaultCurrency || cashier || a.currency===userPrefs.defaultCurrency));
  const initialCurrency = editingEntry?.currency ?? cashierPrefs?.currency ?? initialAccount?.currency ?? userPrefs?.defaultCurrency ?? initialReferenceAccount?.currency ?? ctx.workspace?.defaultCurrency ?? "ريال";

  const [restoredDraft] = useState(() => {
    const saved = readUiState<InvoiceUiDraft | null>(ctx.uid, "invoice-draft", null, isInvoiceUiDraft);
    if (!saved || saved.intent !== intent || saved.editingEntryId !== editingEntry?.id ||
        saved.accountId !== (editingEntry?.accountId ?? initialAccount?.id ?? initialReferenceAccount?.id ?? "")) return null;
    if (!canRestoreInvoiceDraft(saved, ctx)) return null;
    return saved;
  });
  const restoreField = <T,>(name: string, fallback: T): T => restoredDraft ? restoredDraft.fields[name] as T ?? fallback : fallback;
  const initialContent: "items" | "free" =
    editingEntry?.invoiceContent === "free" ? "free" : "items";
  const initialPayment: "cash" | "credit" = editingEntry
    ? editingEntry.payment === "cash"
      ? "cash"
      : "credit"
    : cashier ? "cash" : business ? (kindOverride === "sale" || initialAccount?.category === "sales" ? business.salesPayment : business.purchasePayment) : initialAccount?.isCashAccount || initialAccount?.note?.startsWith("nasqo:default:")
      ? "cash"
      : "credit";
  const initialKind: "purchase" | "sale" =
    kindOverride ?? (editingEntry ? ((editingEntry.direction === "debit") !== (editingEntry.kind === "return") ? "sale" : "purchase") : (initialAccount?.category === "sales" ? "sale" : "purchase"));

  const hybridLocal = import.meta.env.VITE_NASQO_HYBRID === "1";
  const draftKind=editingEntry?.kind==="quote"||editingEntry?.kind==="order" ? editingEntry.kind
    : intent==="quote"||intent==="order" ? intent : null;
  const localDraft=hybridLocal&&draftKind!==null&&!editingEntry?.deleted&&(!editingEntry||editingEntry.localDraft===true);
  const metadataOnly=hybridLocal&&editingEntry?.kind==="invoice"&&editingEntry.postingStatus==="posted"&&
    !editingEntry.deleted&&editingEntry.journalLines?.length;
  const [localTaxAmount,setLocalTaxAmount] = useState(restoreField("localTaxAmount", editingEntry?.taxAmount==null ? (business?.taxRateBps ? String(business.taxRateBps / 100) : "") : String(editingEntry.taxAmount)));
  const [localTaxMode,setLocalTaxMode] = useState<"amount"|"rate">(restoreField("localTaxMode", !editingEntry && business?.taxRateBps ? "rate" : "amount"));
  const [localOriginalId,setLocalOriginalId] = useState(restoreField("localOriginalId", editingEntry?.originalInvoiceId ?? ""));
  const [localReturnQty,setLocalReturnQty] = useState<Record<string,string>>(restoreField("localReturnQty", {}));
  const [content, setContent] = useState<"items" | "free">(restoreField("content", initialContent));
  const [payment, setPayment] = useState<"cash" | "credit">(restoreField("payment", initialPayment));
  const [kind, setKind] = useState<"purchase" | "sale">(restoreField("kind", initialKind));
  const [isReturn, setReturn] = useState(restoreField("isReturn", editingEntry ? editingEntry.kind === "return" : intent === "return"));
  const [amount, setAmount] = useState(restoreField("amount", editingEntry ? String(editingEntry.amount || "") : ""));
  const [note, setNote] = useState(restoreField("note", editingEntry ? stripAutoLineSummary(editingEntry.details) : ""));
  const [documentNumber, setDocumentNumber] = useState(restoreField("documentNumber", editingEntry?.documentNumber ?? ""));
  const [entryNumber, setEntryNumber] = useState(restoreField("entryNumber", editingEntry ? String(editingEntry.entryNumber) : ""));
  const [entryDate, setEntryDate] = useState(
    restoreField("entryDate", editingEntry?.entryDate || businessToday(business?.timezone)),
  );
  const [expenseCategory, setExpenseCategory] = useState(restoreField("expenseCategory", editingEntry?.expenseCategory ?? ""));
  const [currency, setCurrency] = useState<CurrencyCode>(
    restoreField("currency", initialCurrency),
  );
  const initialExchangeRate = editingEntry ? normalizeNumericString(editingEntry.exchangeRate) : "1";
  const [exchangeRate, setExchangeRate] = useState(
    metadataOnly ? initialExchangeRate : restoreField("exchangeRate", initialExchangeRate),
  );
  const [cashboxId, setCashboxId] = useState<number | undefined>(
    () => restoredDraft ? restoredDraft.fields.cashboxId as number | undefined : editingEntry ? editingEntry.cashboxId : resolveCashbox(defaults,ctx.cashboxes,initialCurrency,initialReferenceAccount,cashierPrefs?.cashboxId ?? userPrefs?.defaultCashboxId),
  );
  const [warehouseId, setWarehouseId] = useState(
    restoreField("warehouseId", editingEntry ? editingEntry.warehouseId ?? "" : (cashier ? cashierPrefs?.warehouseId ?? defaults?.warehouseId ?? "" :
      (userPrefs?.defaultWarehouseId || (defaults ? defaults.warehouseId : ctx.warehouses.find((w) => w.isDefault)?.id)) ||
      "")),
  );
  const [accountId, setAccountId] = useState(
    restoreField("accountId", editingEntry?.accountId ?? initialAccount?.id ?? initialReferenceAccount?.id ?? ""),
  );
  const priceScope = useMemo(() => ({ open, kind, warehouseId, currency, uid: ctx.uid }), [open, kind, warehouseId, currency, ctx.uid]);
  const priceContext = useRef(priceScope);
  priceContext.current = priceScope;
  const latestPriceHintRequest = useRef<symbol | null>(null);
  const manualCashbox = useRef(Boolean(editingEntry || restoredDraft));
  const chooseCashbox = (id:number|undefined) => { manualCashbox.current=true;setCashboxId(id); };
  const chooseAccount = (id:string) => {
    setAccountId(id);
    if(!manualCashbox.current) setCashboxId(resolveCashbox(defaults,ctx.cashboxes,currency,ctx.accounts.find(a=>a.id===id),cashierPrefs?.cashboxId ?? userPrefs?.defaultCashboxId));
  };
  const chooseKind = (value:"purchase"|"sale") => {
    setKind(value);
    if (!editingEntry && business) setPayment(value === "sale" ? business.salesPayment : business.purchasePayment);
    const current = ctx.accounts.find(a=>a.id===accountId);
    if (!editingEntry && current?.note?.startsWith("nasqo:default:")) {
      const target = ctx.accounts.find(a=>a.currency===currency && a.note===`nasqo:default:cash-${value==="purchase"?"supplier":"customer"}`);
      if(target) chooseAccount(target.id);
    }
  };
  const chooseCurrency = (value:CurrencyCode) => {
    if (value === currency) return;
    // Both item and free drafts are retained when switching invoice content.
    const mismatch = rows.find(row => {
      const item = row.inventoryItemId ? inventoryById.get(row.inventoryItemId) : undefined;
      return item?.currencyCode && item.currencyCode !== value;
    });
    if (mismatch) {
      setFormError({ field: "currency", message: `لا يمكن تغيير عملة الفاتورة: عملة الصنف «${mismatch.itemName}» مختلفة. احذف السطر من بنود الأصناف أولاً.` });
      return;
    }
    latestPriceHintRequest.current = null;
    setPriceHint(null);
    setFormError(previous => previous?.field === "currency" ? null : previous);
    setCurrency(value);
    if(manualCashbox.current) setCashboxId(eligibleCashbox(ctx.cashboxes,cashboxId,value));
    else setCashboxId(resolveCashbox(defaults,ctx.cashboxes,value,ctx.accounts.find(a=>a.id===accountId),cashierPrefs?.cashboxId ?? userPrefs?.defaultCashboxId));
  };
  const [itemSearch, setItemSearch] = useState(restoreField("itemSearch", ""));
  const [itemSearchFocused, setItemSearchFocused] = useState(false);
  const [itemClassification, setItemClassification] = useState("");
  const [searchSelection, setSearchSelection] = useState(0);
  const invoiceClassificationOptions = useMemo(() => {
    const out = new Set<string>(ctx.workspace?.catalogDictionaries?.classifications ?? []);
    for (const item of ctx.inventory) {
      if (item.classification?.trim()) out.add(item.classification.trim());
    }
    return Array.from(out).filter(Boolean);
  }, [ctx.inventory, ctx.workspace?.catalogDictionaries?.classifications]);
  const [quickPage, setQuickPage] = useState(0);
  const quickItems = (cashierPrefs?.quickItemIds ?? []).map(id => ctx.inventory.find(i => i.id === id && i.isActive !== false)).filter((i): i is InventoryItemRecord => Boolean(i));
  const [rows, setRows] = useState<DraftInvoiceRow[]>(restoreField("rows", [
    { rowId: "row_1", itemName: "", unit: business?.defaultUnit ?? "حبة", unitNum: 1, quantity: "1", price: "", discount: "" },
  ]));
  const [freeRows, setFreeRows] = useState<DraftInvoiceRow[]>(restoreField("freeRows", [
    { rowId: "free_1", itemName: "", unit: business?.defaultUnit ?? "حبة", unitNum: 1, quantity: "1", price: "", discount: "" },
  ]));
  const [freeAmountOnly, setFreeAmountOnly] = useState(restoreField("freeAmountOnly",
    Boolean(editingEntry?.invoiceContent === "free" || (restoredDraft?.fields.content === "free" && !restoredDraft.fields.freeRows))));
  const updateFreeRow = (id: string, patch: Partial<DraftInvoiceRow>) => {
    setFormError(null);
    setFreeRows((current) => current.map((row) => row.rowId === id ? { ...row, ...patch } : row));
  };
  const [loadingLines, setLoadingLines] = useState(Boolean(editingEntry));
  const [linesLoadedEmpty, setLinesLoadedEmpty] = useState(false);
  const [priceHint, setPriceHint] = useState<{
    name: string;
    minPrice: number;
    maxPrice: number;
    lastPrice: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const saveBusyRef = useRef(false);
  const keyboard = useKeyboard();
  const [showDiscounts, setShowDiscounts] = useState(false);
  const [formError, setFormError] = useState<{
    field: "account" | "items" | "amount" | "currency" | "exchangeRate" | "line-qty" | "line-price" | "submit";
    rowId?: string;
    message: string;
  } | null>(null);
  const accountSelectRef = useRef<HTMLButtonElement>(null);
  const exchangeRateRef = useRef<HTMLInputElement>(null);
  const freeAmountInputRef = useRef<HTMLInputElement>(null);
  const itemSearchInputRef = useRef<HTMLInputElement>(null);
  const invoiceErrorRef = useRef<HTMLDivElement>(null);
  const rowNameRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const rowQtyRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const rowPriceRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pickFocusRafRef = useRef<number | null>(null);
  const cancelPendingPickFocus = () => {
    if (pickFocusRafRef.current !== null) {
      cancelAnimationFrame(pickFocusRafRef.current);
      pickFocusRafRef.current = null;
    }
  };
  useEffect(() => () => cancelPendingPickFocus(), []);
  const draftNewEntryIdRef = useRef<string>(restoredDraft?.entryId ?? `inv_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
  const invoiceViewport = useInvoiceViewport(open);
  const [draftSaveState, setDraftSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(restoredDraft ? 'saved' : 'idle');
  const now = useMemo(
    () => new Intl.DateTimeFormat("ar", { timeZone: business?.timezone ?? DEFAULT_BUSINESS_TIME_ZONE, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date()),
    [business?.timezone],
  );

  const [leavePrompt, setLeavePrompt] = useState(false);
  const [sharingWhatsApp, setSharingWhatsApp] = useState(false);
  const invoiceDialogRef = useModalFocus<HTMLElement>(open && !leavePrompt);
  const fields = { content, payment, kind, isReturn, amount, note, documentNumber, entryNumber,
    entryDate, expenseCategory, currency, exchangeRate, cashboxId, warehouseId, accountId,
    itemSearch, rows, freeRows, freeAmountOnly, localTaxAmount, localTaxMode, localOriginalId, localReturnQty };
  const fieldJson = JSON.stringify(fields);
  const initialFields = useRef(fieldJson);
  if (loadingLines && !restoredDraft) initialFields.current = fieldJson;
  const dirty = Boolean(restoredDraft) || fieldJson !== initialFields.current;
  const completed = useRef(false);
  const currentDraft: InvoiceUiDraft = { version: 1, cashier, intent, kindOverride, accountId,
    sourceSha: restoredDraft?.sourceSha ?? legacyCopySourceSha(editingEntry?.id) ?? ctx.workspace?.legacySourceSha,
    editingEntryId: editingEntry?.id, entryId: draftNewEntryIdRef.current, fields };
  const latestDraft = useRef(currentDraft);
  latestDraft.current = currentDraft;
  const persistDraft = () => {
    const saved = writeUiState(ctx.uid, "invoice-draft", latestDraft.current);
    setDraftSaveState(saved ? 'saved' : 'error');
    return saved;
  };
  const pendingReceipt = () => {
    try { return hybridLocal && new PendingSubmissionStore().has(ctx.uid, draftNewEntryIdRef.current); }
    catch { return true; }
  };
  const finishClose = (posted = false) => {
    const removed = removeUiState(ctx.uid, "invoice-draft");
    if (!removed && !posted) { setDraftSaveState('error'); ctx.showToast("تعذر إزالة المسودة؛ بقيت الفاتورة مفتوحة."); return; }
    completed.current = true;
    if (!removed) ctx.showToast("حُفظت الفاتورة، وسيجري التحقق من مسودتها عند إعادة الفتح.");
    onClose();
  };
  const requestClose = () => {
    keyboard.hide();
    if (saving || pendingReceipt()) {
      ctx.showToast("تأكيد الحفظ غير مكتمل. تحقّق من السجل قبل إغلاق المستند أو إعادة الحفظ.");
      return;
    }
    if (dirty) setLeavePrompt(true);
    else finishClose();
  };
  useBackLayer(open, () => {
    if (leavePrompt) setLeavePrompt(false);
    else requestClose();
    return true;
  }, 100);
  const dirtyDraft = useRef(dirty);
  dirtyDraft.current = dirty;
  useEffect(() => {
    if (!open || !dirty || completed.current) return;
    setDraftSaveState('saving');
    const timer = setTimeout(persistDraft, 200);
    return () => clearTimeout(timer);
  }, [open, dirty, fieldJson, ctx.uid]);
  useEffect(() => {
    if (!open) return;
    const checkpoint = () => { if (dirtyDraft.current && !completed.current) persistDraft(); };
    window.addEventListener("pagehide", checkpoint);
    window.addEventListener("nasqo:checkpoint", checkpoint);
    document.addEventListener("visibilitychange", checkpoint);
    return () => {
      checkpoint();
      window.removeEventListener("pagehide", checkpoint);
      window.removeEventListener("nasqo:checkpoint", checkpoint);
      document.removeEventListener("visibilitychange", checkpoint);
    };
  }, [open, ctx.uid]);

  useEffect(() => {
    if (!open) {
      setFormError(null);

      return;
    }
    setFormError(null);
    if (!editingEntry || restoredDraft) {
      if (!draftNewEntryIdRef.current) {
        draftNewEntryIdRef.current = `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      }
      setShowDiscounts(false);
      setLoadingLines(false);
      setLinesLoadedEmpty(false);
      return;
    }
    let active = true;
    setLoadingLines(true);
    setLinesLoadedEmpty(false);
    void fetchInvoiceDetailWithLines(ctx.uid, editingEntry.id)
      .then((detail) => {
        if (!active) return;
        const lines = detail.lines ?? [];
        if (lines.length > 0) {
          if (lines.some((l) => (l.discount ?? 0) > 0)) {
            setShowDiscounts(true);
          }
          if (editingEntry.invoiceContent === "free") setFreeAmountOnly(false);
          (editingEntry.invoiceContent === "free" ? setFreeRows : setRows)(
            lines.map((l, idx) => {
              const linked = l.inventoryItemId
                ? ctx.inventory.find((i) => i.id === l.inventoryItemId)
                : undefined;
              const uNum = l.unitNum === 2 || l.unitNum === 3 ? l.unitNum : 1;
              return {
                rowId: `line_${l.id ?? idx}`,
                inventoryItemId: l.inventoryItemId ?? undefined,
                itemCode: linked?.legacyId ? String(linked.legacyId) : linked?.id,
                sku: l.sku ?? linked?.sku ?? "",
                itemName: l.itemName || linked?.name || "",
                unit: l.unit || linked?.unit || "حبة",
                unitNum: uNum,
                quantity: String(l.quantity ?? 1),
                price: String(l.price ?? 0),
                discount: l.discount ? String(l.discount) : "",
              };
            }),
          );
          setLinesLoadedEmpty(false);
        } else {
          setLinesLoadedEmpty(true);
        }
      })
      .catch(() => {
        if (active) setLinesLoadedEmpty(true);
      })
      .finally(() => {
        if (active) setLoadingLines(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.uid, editingEntry?.id, open, restoredDraft]);

  const inventoryById = useMemo(
    () => (open ? new Map(ctx.inventory.map((i) => [i.id, i])) : new Map<string, InventoryItemRecord>()),
    [ctx.inventory, open],
  );

  const itemLookup = useInvoiceSearch(ctx.inventory, itemSearch, warehouseId, hybridLocal, open, {
    activeOnly: !isReturn,
    classification: itemClassification || undefined,
  });
  const matchingInventory = itemLookup.results;
  useEffect(() => {
    const option = document.getElementById(`invoice-search-option-${searchSelection}`);
    const list = option?.parentElement;
    if (!option || !list) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [searchSelection, matchingInventory]);
  useEffect(() => setSearchSelection(0), [itemSearch, itemClassification, warehouseId]);

  const chooseWarehouse = (nextWarehouseId: string) => {
    setWarehouseId(nextWarehouseId);
    setFormError(null);
    setPriceHint(null);
    if ((editingEntry && (!hybridLocal || !localDraft)) || isReturn) return;
    setRows(current => current.map(row => {
      const item = row.inventoryItemId ? inventoryById.get(row.inventoryItemId) : undefined;
      if (!item) return row;
      const next = invoiceItemAtWarehouse(ctx.inventory, item, nextWarehouseId, true);
      // Keep entered quantities, prices and discounts. Only an explicit family
      // link and an unchanged unit definition allow a different stock record.
      return next.id !== item.id && invoiceUnitMatches(item, next, row.unitNum ?? 1)
        ? { ...row, inventoryItemId: next.id, itemCode: next.legacyId ? String(next.legacyId) : next.id,
            sku: next.sku ?? "", priceLookupKey: undefined }
        : { ...row, priceLookupKey: undefined };
    }));
  };

  const parsedLegacyRows = useMemo<DraftInvoiceRow[]>(() => {
    if (!open) return [];
    const sourceText = editingEntry?.details || note || "";
    if (!sourceText) return [];
    const matches: DraftInvoiceRow[] = [];
    const regex = /([^()،,\[\]\n—-]+?)\s*\(\s*([\d٠-٩.,]+)\s*([^()]*?)\s*\)/g;
    let match: RegExpExecArray | null;
    let idx = 0;
    while ((match = regex.exec(sourceText)) !== null) {
      const rawName = match[1].trim();
      const qty = parseArabicNumber(match[2]);
      const rawUnit = match[3].trim() || "حبة";
      if (!rawName || qty <= 0) continue;
      const normName = normalizeArabicSearch(rawName);
      const linked = ctx.inventory.find((i) => normalizeArabicSearch(i.name) === normName);
      const suggestedPrice = linked ? unitPriceForProduct(linked, 1, kind, currency) : 0;
      idx += 1;
      matches.push({
        rowId: `parsed_${Date.now()}_${idx}`,
        inventoryItemId: linked?.id,
        itemCode: linked?.legacyId ? String(linked.legacyId) : linked?.id,
        sku: linked?.sku ?? "",
        itemName: linked?.name || rawName,
        unit: rawUnit,
        unitNum: 1,
        quantity: String(qty),
        price: suggestedPrice > 0 ? String(suggestedPrice) : "",
        discount: "",
      });
    }
    return matches;
  }, [ctx.inventory, currency, editingEntry?.details, kind, note, open]);

  if (!open) return null;

  const invoiceAccounts=(hybridLocal||cashier)&&!isReturn?ctx.accounts.filter(a=>a.currency===currency && !a.isCashAccount && !a.note?.startsWith("nasqo:system:")):ctx.accounts;
  const invoiceCashboxes=(hybridLocal||cashier)?ctx.cashboxes.filter(cb=>cb.currencyCode===currency&&cb.isActive!==false&&cb.state!==0):ctx.cashboxes;
  const effectiveCashboxId=eligibleCashbox(ctx.cashboxes,cashboxId,currency);
  const selectedAccount = invoiceAccounts.find((a) => a.id === accountId);
  const selectedWarehouse = ctx.warehouses.find((w) => w.id === warehouseId);
  const accountSummary = selectedAccount
    ? computeAccountSummary(selectedAccount, ctx.ledger, currency)
    : null;

  const validLocalQuantity = (q: number) => Number.isFinite(q) && q >= 0 && q <= 10000000 && Math.abs(q * 1000 - Math.round(q * 1000)) <= 0.00001;
  const localGross = (q: number, p: number) => {
    const ticks = Math.round(q * 1000), cents = Math.round(p * 100);
    return validLocalQuantity(q) && Number.isSafeInteger(cents) && cents >= 0
      ? Number((BigInt(ticks) * BigInt(cents) + 500n) / 1000n) / 100 : q * p;
  };
  // Preview and submission use the same exact operands. The save guard
  // identifies every invalid named row before any partial payload is sent.
  const itemRows = rows.filter(row => row.itemName.trim()).map(row => ({
    row, values: invoiceOperands(row, hybridLocal),
  }));
  const validLines: InvoiceLineInput[] = itemRows.flatMap(({ row, values }) => values ? [{
    ...(row.inventoryItemId ? { inventoryItemId: row.inventoryItemId } : {}),
    warehouseId: selectedWarehouse?.id ?? "",
    itemName: row.itemName.trim(),
    unit: row.unit.trim() || "حبة",
    unitNum: row.unitNum === 2 || row.unitNum === 3 ? row.unitNum : 1,
    ...values,
  }] : []);

  const freeLines: InvoiceLineInput[] = freeAmountOnly ? [] : freeRows
    .filter((r) => r.itemName.trim().length > 0)
    .map((r) => ({ itemName: r.itemName.trim(), unit: r.unit.trim() || "حبة", unitNum: 1,
      quantity: parseArabicNumber(r.quantity), price: parseArabicNumber(r.price), discount: 0,
      total: localGross(parseArabicNumber(r.quantity), parseArabicNumber(r.price)) }));
  const freeTotal = freeLines.reduce((sum, l) => sum + Math.round(l.total * 100), 0) / 100;
  const submittedLines = content === "items" ? validLines : freeLines;
  const computedItemsTotal = validLines.reduce((sum, l) => sum + l.total, 0);
  const computedItemsDiscount = validLines.reduce((sum, l) => sum + (l.discount ?? 0), 0);
  const computedItemsQty = validLines.reduce((sum, l) => sum + l.quantity, 0);
  const taxInput = localTaxAmount.trim() ? formNumber(localTaxAmount, 2) : 0;
  const parsedTax = taxInput ?? 0;
  const taxBps = Math.round(parsedTax * 100);
  const validTaxText = taxInput !== null;
  const validTaxRate = validTaxText && Number.isFinite(parsedTax) && parsedTax>=0 && parsedTax<=100 && Math.abs(parsedTax*100-taxBps)<0.000001;
  const netMinor = Math.round(computedItemsTotal*100);
  const calculatedTax = validTaxRate && Number.isSafeInteger(netMinor) && netMinor>=0
    ? Number((BigInt(netMinor)*BigInt(taxBps)+5000n)/10000n)/100 : 0;
  const taxTotal = content === "items" && !isReturn
    ? localTaxMode==="rate"?calculatedTax:Math.max(0,parsedTax):0;
  const effectiveAmount = content === "items" && validLines.length > 0
    ? Math.round((computedItemsTotal + taxTotal)*100)/100 : content === "free" && !freeAmountOnly ? freeTotal : parseArabicNumber(amount);
  const eligibleLocalReturns = ctx.ledger.filter(e=>e.kind==="invoice" && e.stockPosting &&
    !e.deleted && !e.returnedById && e.stockSale === (kind === "sale"));
  const localOriginal=eligibleLocalReturns.find(e=>e.id===localOriginalId);
  const eligibleWebReturnSales = ctx.ledger.filter(e => e.kind === "invoice" && e.direction === "debit" && e.invoiceContent === "items" &&
    !e.deleted && e.postingStatus === "posted" && !e.reversalEntryId && !e.reversedEntryId && e.accountId === accountId && e.currency === currency);
  const webReturnSale = eligibleWebReturnSales.find(e => e.id === localOriginalId);

  const applyParsedLegacyRows = () => {
    if (parsedLegacyRows.length === 0) return;
    setRows(parsedLegacyRows);
    setLinesLoadedEmpty(false);
    setFormError(null);
    ctx.showToast(`تم استخراج ${parsedLegacyRows.length} صنف من البيان؛ راجع الأسعار ثم احفظ.`);
  };

  const historicalStockPending = (item: InventoryItemRecord) =>
    hybridLocal && (item.quantityUnverified === true ||
      (item.warehouseId !== warehouseId && item.legacyHistoricalQtyByWarehouse?.[warehouseId] !== undefined));
  const newCatalogCard = (item: InventoryItemRecord) => item.catalogOnly === true &&
    !item.warehouseId && item.quantity === 0 && item.avgCost === 0 &&
    !item.quantityUnverified && !item.costUnverified;
  const resolvedBalanceAtSelectedWarehouse = (item: InventoryItemRecord) =>
    warehouseId ? resolveWarehouseItemBalance(ctx.inventory, item, warehouseId) : item;
  const invoiceStockQty = (item: InventoryItemRecord) => {
    const scoped = resolvedBalanceAtSelectedWarehouse(item);
    if (hybridLocal) {
      return newCatalogCard(scoped) || (kind === "purchase" && scoped.warehouseId !== warehouseId && !historicalStockPending(scoped))
        ? 0
        : historicalStockPending(scoped) || scoped.warehouseId !== warehouseId
          ? null
          : scoped.quantity;
    }
    if (!warehouseId) return scoped.quantity !== 0 ? scoped.quantity : (scoped.computedQuantity ?? scoped.quantity ?? 0);
    if (scoped.warehouseId !== warehouseId) return 0;
    return scoped.quantity !== 0 ? scoped.quantity : (scoped.computedQuantity ?? scoped.quantity ?? 0);
  };
  const invoiceStockStatus = (item: InventoryItemRecord) => {
    if (!warehouseId) return "اختر مخزن الفاتورة لعرض الرصيد";
    if (historicalStockPending(item)) return "رصيد المخزن غير معتمد";
    const available = invoiceItemStockLocations(ctx.inventory, item).map(location => {
      const warehouse = ctx.warehouses.find(w => w.id === location.warehouseId);
      return warehouse ? `${warehouse.name.trim()} (${formatQuantity(location.quantity)} ${location.unit || "حبة"})` : "";
    }).filter(Boolean);
    const name = ctx.warehouses.find(w => w.id === warehouseId)?.name.trim();
    const selected = invoiceItemAtWarehouse(ctx.inventory, item, warehouseId, hybridLocal);
    if (selected.warehouseId === warehouseId && selected.id !== item.id)
      return `احذف هذا السطر وأضف الصنف مجددًا بوحدته في مخزن «${name ?? "الفاتورة"}»`;
    return `لا يوجد رصيد للصنف في «${name ?? "مخزن الفاتورة"}»${available.length ? ` · متوفر في: ${available.join("، ")}` : ""}`;
  };
  const pickProductIntoInvoice = (selectedItem: InventoryItemRecord) => {
    const item = invoiceItemAtWarehouse(ctx.inventory, selectedItem, warehouseId, hybridLocal);
    if (item.currencyCode && item.currencyCode !== currency) {
      latestPriceHintRequest.current = null;
      setPriceHint(null);
      setFormError({ field: "items", message: `عملة الصنف «${item.name}» هي ${item.currencyCode} ولا تطابق عملة الفاتورة (${currency}).` });
      return;
    }
    keyboard.hide();
    setFormError(null);
    const defUnit: 1 | 2 | 3 =
      item.defaultUnit === 2 && item.unit2
        ? 2
        : item.defaultUnit === 3 && item.unit3
          ? 3
          : 1;
    const unitLabel =
      defUnit === 2 && item.unit2
        ? item.unit2
        : defUnit === 3 && item.unit3
          ? item.unit3
          : item.unit || "حبة";
    const suggestedPrice = unitPriceForProduct(item, defUnit, kind, currency);
    const lookupKey = `${Date.now()}-${Math.random()}`;

    let targetRowId = "";
    setRows((prev) => {
      const existingIdx = prev.findIndex(
        (r) => r.inventoryItemId === item.id && (r.unitNum ?? 1) === defUnit,
      );
      if (existingIdx >= 0) {
        const existing = prev[existingIdx];
        targetRowId = existing.rowId;
        const nextQty = stepInvoiceQuantity(existing.quantity, 1);
        return prev.map((r, i) =>
          i === existingIdx
            ? {
                ...r,
                quantity: nextQty,
                priceLookupKey: lookupKey,
                ...(suggestedPrice > 0 && !parseArabicNumber(r.price) && !r.priceEdited
                  ? { price: String(suggestedPrice), priceSuggested: true }
                  : {}),
              }
            : r,
        );
      }
      const emptyIdx = prev.findIndex((r) => !r.itemName.trim());
      const nextRowId =
        emptyIdx >= 0 ? prev[emptyIdx].rowId : `row_${Date.now()}_${Math.random()}`;
      targetRowId = nextRowId;
      const nextRow: DraftInvoiceRow = {
        rowId: nextRowId,
        inventoryItemId: item.id,
        itemCode: item.legacyId ? String(item.legacyId) : item.id,
        sku: item.sku ?? "",
        itemName: item.name,
        unit: unitLabel,
        unitNum: defUnit,
        quantity: emptyIdx >= 0 ? prev[emptyIdx].quantity || "1" : "1",
        price: suggestedPrice > 0 ? String(suggestedPrice) : "",
        priceLookupKey: lookupKey,
        priceSuggested: suggestedPrice > 0,
        discount: emptyIdx >= 0 ? prev[emptyIdx].discount || "" : "",
      };
      if (emptyIdx >= 0) {
        return prev.map((r, i) => (i === emptyIdx ? nextRow : r));
      }
      return [...prev, nextRow];
    });
    setItemSearch("");
    setPriceHint({
      name: item.name,
      minPrice: item.avgCost,
      maxPrice: item.sellingPrice ?? item.avgCost,
      lastPrice: suggestedPrice,
    });
    cancelPendingPickFocus();
    pickFocusRafRef.current = requestAnimationFrame(() => {
      pickFocusRafRef.current = null;
      if (!targetRowId) return;
      const focusTarget =
        suggestedPrice > 0
          ? rowQtyRefs.current[targetRowId]
          : rowPriceRefs.current[targetRowId];
      const activeEl = document.activeElement;
      const userMovedToInvoiceInput =
        activeEl instanceof HTMLElement &&
        activeEl !== document.body &&
        activeEl !== itemSearchInputRef.current &&
        activeEl.getAttribute("role") !== "option" &&
        Boolean(activeEl.closest("input, textarea, select"));
      if (userMovedToInvoiceInput) return;
      focusTarget?.scrollIntoView({ block: "nearest" });
      if (suggestedPrice <= 0) {
        focusTarget?.focus();
      }
    });
    const requestScope = priceContext.current;
    const request = Symbol("invoice-price-hint");
    latestPriceHintRequest.current = request;
    void fetchProductPriceStats(ctx.uid, item.id)
      .then((stats) => {
        if (!requestScope.open || priceContext.current !== requestScope || latestPriceHintRequest.current !== request) return;
        // Historical transactions inform the hint, never the editable invoice price.
        if (stats.txCount > 0) {
          setPriceHint({
            name: item.name,
            minPrice: stats.minPrice,
            maxPrice: stats.maxPrice,
            lastPrice: stats.lastPrice || suggestedPrice,
          });
        }
      })
      .catch(() => {
        // Keep local item price hint
      });
  };

  const addEmptyRow = (focusNewRow = false) => {
    const newRowId = `row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setRows((prev) => [
      ...prev,
      { rowId: newRowId, itemName: "", unit: business?.defaultUnit ?? "حبة", unitNum: 1, quantity: "1", price: "", discount: "" },
    ]);
    if (focusNewRow) {
      requestAnimationFrame(() => {
        const el = rowNameRefs.current[newRowId];
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        el?.focus();
      });
    }
  };

  const updateRow = (rowId: string, patch: Partial<DraftInvoiceRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const handleRowUnitNumChange = (row: DraftInvoiceRow, nextUnitNum: 1 | 2 | 3) => {
    const item = row.inventoryItemId ? inventoryById.get(row.inventoryItemId) : undefined;
    if (!item) {
      updateRow(row.rowId, { unitNum: nextUnitNum });
      return;
    }
    if (item.currencyCode && item.currencyCode !== currency) {
      setFormError({ field: "items", rowId: row.rowId, message: `عملة الصنف «${item.name}» لا تطابق عملة الفاتورة.` });
      return;
    }
    const nextUnitName =
      nextUnitNum === 2 && item.unit2
        ? item.unit2
        : nextUnitNum === 3 && item.unit3
          ? item.unit3
          : item.unit || "حبة";
    if (row.priceEdited) {
      // Keep the explicit line price. A unit switch is not a request to reprice.
      // Cancel any pending lookup for the previous unit.
      updateRow(row.rowId, { unitNum: nextUnitNum, unit: nextUnitName, priceLookupKey: undefined });
      return;
    }
    let nextPrice = unitPriceForProduct(item, nextUnitNum, kind, currency);
    if(kind === "purchase" && nextPrice <= 0 && parseArabicNumber(row.price) > 0){
      const factor=(unit: number)=>unit===1?1:unit===2?item.count2??0:(item.count2??0)*(item.count3??0);
      const previousFactor=factor(row.unitNum??1),nextFactor=factor(nextUnitNum);
      if(previousFactor>0&&nextFactor>0)nextPrice=Math.round(parseArabicNumber(row.price)/previousFactor*nextFactor*100)/100;
    }
    updateRow(row.rowId, {
      unitNum: nextUnitNum,
      unit: nextUnitName,
      priceLookupKey: undefined,
      priceEdited: false,
      priceSuggested: nextPrice > 0,
      price: nextPrice > 0 ? String(nextPrice) : "",
    });
  };

  const removeRow = (rowId: string) => {
    setRows((prev) =>
      prev.length <= 1
        ? [{ rowId: "row_1", itemName: "", unit: business?.defaultUnit ?? "حبة", unitNum: 1, quantity: "1", price: "", discount: "" }]
        : prev.filter((r) => r.rowId !== rowId),
    );
  };

  const handleSave = async (mode: "save" | "whatsapp" | "print" = "save") => {
    if (saving || saveBusyRef.current) return;
    saveBusyRef.current = true;
    try {
    if (hybridLocal && !legacyCopySourceMatches(currentDraft, ctx.workspace?.legacySourceSha)) {
      setFormError({ field: "submit", message: "تغير مصدر النسخة المستوردة؛ لا يمكن حفظ هذه المسودة في قاعدة أخرى. بقيت المسودة محفوظة." });
      return;
    }
    if (!persistDraft()) {
      setFormError({ field: "submit", message: "تعذر حفظ حالة المستند محليًا؛ لم تُرسل عملية مالية." });
      return;
    }
    if (hybridLocal && pendingReceipt()) {
      setSaving(true);
      try {
        // The durable receipt guard only reads a fresh snapshot for this known ID.
        await createLedgerEntry(ctx.uid, { id: draftNewEntryIdRef.current, accountId,
          accountName: ctx.accounts.find((account) => account.id === accountId)?.name ?? "" });
        finishClose(true);
        ctx.showToast("تم التحقق من المستند المحفوظ سابقًا دون إعادة ترحيل.");
      } catch (error) {
        setFormError({ field: "submit", message: error instanceof Error ? error.message : "تعذر التحقق من نتيجة الحفظ" });
      } finally { setSaving(false); }
      return;
    }
    const focusInvalid = (
      el: HTMLElement | null | undefined,
      errObj: NonNullable<typeof formError>,
    ) => {
      triggerHaptic("warning");
      setFormError(errObj);
      if (el) {
        el.scrollIntoView?.({ block: "center", behavior: "instant" });
        el.focus();
      }
    };

    if (hybridLocal && isReturn && !editingEntry) {
      const original=eligibleLocalReturns.find(e=>e.id===localOriginalId);
      if(!original){focusInvalid(accountSelectRef.current,{field:"submit",message:"اختر الفاتورة المخزنية الأصلية للمرتجع."});return;}
      const returnLines = (original.returnableLines ?? []).map(line => {
        const raw = localReturnQty[line.itemId] ?? "";
        return { itemId: line.itemId, quantity: raw.trim() ? formNumber(raw, 3) ?? NaN : 0 };
      });
      if(!returnLines.some(l=>l.quantity>0)||returnLines.some(l=>!validLocalQuantity(l.quantity)||l.quantity<0||l.quantity>(original.returnableLines?.find(x=>x.itemId===l.itemId)?.quantity??0))){
        focusInvalid(accountSelectRef.current,{field:"submit",message:"حدد الكميات المراد إرجاعها ضمن الكمية المتبقية بالفاتورة."});return;
      }
      setSaving(true);setFormError(null);keyboard.hide();
      try{
        if(!draftNewEntryIdRef.current) draftNewEntryIdRef.current = "ret_"+Date.now()+"_"+Math.random().toString(36).slice(2,9);
        await createLedgerEntry(ctx.uid,{id:draftNewEntryIdRef.current,kind:"return",
          originalInvoiceId:original.id,accountId:original.accountId,accountName:original.accountName,
          returnLines:returnLines.filter(l=>l.quantity>0),
          entryDate:entryDate.trim()||businessToday(business?.timezone)});
        triggerHaptic("success");ctx.showToast("تم ترحيل الكميات المرتجعة وعكس قيدها ومخزونها");finishClose(true);
      }catch(err){setFormError({field:"submit",message:err instanceof Error?err.message:"تعذر حفظ المرتجع"});}
      finally{setSaving(false);}
      return;
    }
    if (!hybridLocal && isReturn && kind === "sale" && content === "items" && validLines.some(l => !!l.inventoryItemId) && !webReturnSale) {
      focusInvalid(accountSelectRef.current,{field:"submit",message:"اختر فاتورة البيع الأصلية لنفس العميل والعملة."});return;
    }
    if (!selectedAccount) {
      focusInvalid(accountSelectRef.current, {
        field: "account",
        message: "أضف حسابًا أو اختر الحساب أولًا قبل حفظ الفاتورة.",
      });
      return;
    }

    if(!editingEntry && !localDraft && !isReturn && content === "items" && !selectedWarehouse) {
      focusInvalid(accountSelectRef.current,{field:"submit",message:"اختر مخزنًا للفاتورة قبل الحفظ."}); return;
    }
    if(!editingEntry && !localDraft && !isReturn && payment === "cash" && !effectiveCashboxId) {
      focusInvalid(accountSelectRef.current,{field:"submit",message:"اختر صندوقًا نقديًا من عملة الفاتورة قبل الحفظ."}); return;
    }
    if(metadataOnly&&editingEntry){
      setSaving(true);
      try{
        const updated=await updateLedgerEntry(ctx.uid,editingEntry.id,{accountId:editingEntry.accountId,accountName:editingEntry.accountName,
          details:note.trim()===stripAutoLineSummary(editingEntry.details)?editingEntry.details:note.trim(),
          documentNumber:documentNumber.trim()});
        ctx.showToast("تم حفظ البيان والمرجع فقط؛ لم تتغير القيود أو الكميات.");
        finishClose(true);
        if(mode==="whatsapp"){
          const targetAcc=selectedAccount??ctx.accounts.find((a)=>a.id===editingEntry.accountId);
          if(targetAcc){
            void shareDocumentViaWhatsApp({
              account:targetAcc,
              entry:updated??editingEntry,
              ledger:ctx.ledger,
              companyName:ctx.workspace?.companyName,
              showToast:ctx.showToast,
            });
          }
        }
      }catch(err){ctx.showToast(err instanceof Error?err.message:"تعذر حفظ البيان");}
      finally{setSaving(false);}
      return;
    }
    if (hybridLocal && ((editingEntry && !localDraft) || isReturn || (draftKind!==null && !localDraft))) {
      focusInvalid(accountSelectRef.current, {
        field:"submit",message:"تعديل المستند المرحّل أو المستورد يتطلب مسار عكس معتمد.",
      });
      return;
    }
    let invoiceExchangeRate: number;
    try {
      invoiceExchangeRate = parseFinancialNumber(exchangeRate);
    } catch {
      focusInvalid(exchangeRateRef.current, { field: "exchangeRate", message: "أدخل سعر صرف رقميًا صالحًا بالدقة المطلوبة." });
      return;
    }
    if (invoiceExchangeRate < 0.0001) {
      focusInvalid(exchangeRateRef.current, { field: "exchangeRate", message: "سعر صرف الفاتورة يجب ألا يقل عن 0.0001." });
      return;
    }
    if (content === "items") {
      const invalid = itemRows.find(({ values }) => !values)?.row;
      if (invalid) {
        const quantity = formNumber(invalid.quantity, hybridLocal ? 3 : 4);
        const badQuantity = quantity === null || quantity <= 0;
        focusInvalid((badQuantity ? rowQtyRefs : rowPriceRefs).current[invalid.rowId], {
          rowId: invalid.rowId, field: badQuantity ? "line-qty" : "line-price",
          message: badQuantity
            ? `أدخل كمية أكبر من صفر للصنف «${invalid.itemName}» بالدقة المسموحة.`
            : `راجع سعر وخصم الصنف «${invalid.itemName}». يجب ألا يتجاوز الخصم قيمة السطر.`,
        });
        return;
      }
    }
    if(hybridLocal && content==="items"){
      const invalidLine = validLines.find((line) => {
        const item = line.inventoryItemId ? inventoryById.get(line.inventoryItemId) : undefined;
        return !item || (!localDraft && (historicalStockPending(item) || (kind !== "purchase" && item.costUnverified === true))) ||
          (item.warehouseId !== warehouseId && !(kind === "purchase" && !isReturn && !historicalStockPending(item)));
      });
      if (invalidLine) {
        const item = invalidLine.inventoryItemId ? inventoryById.get(invalidLine.inventoryItemId) : undefined;
        const reason = !item ? "اختر الصنف من ملف الأصناف."
          : newCatalogCard(item)
            ? `الصنف «${item.name}» بطاقة جديدة بلا رصيد؛ سجّل فاتورة شراء في المخزن قبل البيع.`
          : !localDraft && historicalStockPending(item)
            ? `رصيد الصنف «${item.name}» غير معتمد للمخزن المحدد؛ لم يُرحّل أي قيد أو حركة مخزون.`
            : !localDraft && item.costUnverified
              ? `كمية الصنف «${item.name}» معتمدة؛ التكلفة غير معتمدة بعد، ولم يُرحّل أي قيد أو حركة مخزون.`
            : `الصنف «${item.name}»: ${invoiceStockStatus(item)}. اختر المخزن الذي ستبيع منه أعلى الفاتورة.`;
        setFormError({ field: "submit", message: `${reason} بقيت الفاتورة مفتوحة ويمكنك حفظ مسودة دون ترحيل.` });
        keyboard.hide();
        requestAnimationFrame(() => invoiceErrorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        return;
      }
      if((!localDraft&&currency!=="ريال") || !selectedWarehouse || !validLines.length ||
        (localTaxMode==="rate"&&!validTaxRate) || (localTaxMode==="amount"&&parsedTax<0) ||
        validLines.some(l=>!l.inventoryItemId || !validLocalQuantity(l.quantity) || ![1,2,3].includes(l.unitNum??1))){
        focusInvalid(accountSelectRef.current,{field:"submit",message:"اختر المخزن ووحدات الأصناف المعتمدة وكميات حتى ثلاث منازل عشرية وضريبة صالحة؛ العملة المحلية ريال."});
        return;
      }
    }
    if (content === "items" && !isReturn && (!validTaxText || (localTaxMode === "rate" && !validTaxRate) || !Number.isFinite(parsedTax) || parsedTax < 0)) {
      setFormError({field:"submit",message:"أدخل ضريبة صالحة غير سالبة، ونسبة لا تتجاوز 100%."}); return;
    }
    if (content === "free") {
      if (!freeAmountOnly) {
        const badRow = freeRows.find((r) => !r.itemName.trim() || r.itemName.length > 200 ||
          !invoiceOperands({ price: r.price, quantity: r.quantity }, true) ||
          !validLocalQuantity(parseArabicNumber(r.quantity)) || parseArabicNumber(r.price) > 10000000000);
        if (freeRows.length === 0 || badRow || !Number.isFinite(freeTotal) || freeTotal <= 0 || freeTotal > 10000000000) {
          focusInvalid(badRow ? rowNameRefs.current[badRow.rowId] : null, {
            field: "items", message: "أكمل اسم كل بند وكمية موجبة حتى ثلاث منازل عشرية وسعرًا حتى منزلتين؛ يجب أن يكون الإجمالي أكبر من صفر.",
          });
          return;
        }
      }
      if (freeAmountOnly && (formNumber(amount, 2) ?? 0) <= 0) {
        focusInvalid(freeAmountInputRef.current, {
          field: "amount",
          message: "يجب إدخال إجمالي مبلغ أكبر من صفر قبل حفظ الفاتورة.",
        });
        return;
      }
    } else {
      const namedRows = rows.filter((r) => r.itemName.trim().length > 0);
      if (namedRows.length === 0 && (formNumber(amount, 2) ?? 0) <= 0) {
        const firstRowId = rows[0]?.rowId;
        const focusEl =
          (firstRowId ? rowNameRefs.current[firstRowId] : null) ??
          itemSearchInputRef.current;
        focusInvalid(focusEl, {
          field: "items",
          rowId: firstRowId,
          message: "أضف صنفًا واحدًا على الأقل أو حوّل الفاتورة إلى حرة.",
        });
        return;
      }
      if (effectiveAmount <= 0) {
        const badPriceRow = namedRows.find((r) => parseArabicNumber(r.price) <= 0) ?? namedRows[0];
        const focusEl =
          (badPriceRow ? rowPriceRefs.current[badPriceRow.rowId] : null) ??
          freeAmountInputRef.current ??
          itemSearchInputRef.current;
        focusInvalid(focusEl, {
          field: "line-price",
          rowId: badPriceRow?.rowId,
          message: "يجب أن يكون إجمالي الفاتورة أكبر من صفر (تحقّق من السعر).",
        });
        return;
      }
      if (kind === "sale" && !isReturn && !localDraft) {
        const neededByMaster = new Map<string, { item: InventoryItemRecord; neededBase: number; availableBase: number }>();
        for (const line of validLines) {
          if (!line.inventoryItemId) continue;
          const rawItem = inventoryById.get(line.inventoryItemId);
          if (!rawItem) continue;
          const scoped = resolvedBalanceAtSelectedWarehouse(rawItem);
          const masterKey = rawItem.catalogSourceItemId || rawItem.id;
          const mult = line.unitNum === 3 ? (rawItem.count2 ?? 1) * (rawItem.count3 ?? 1) : line.unitNum === 2 ? (rawItem.count2 ?? 1) : 1;
          const baseUnits = (Number(line.quantity) + Number(line.bonus ?? 0)) * mult;
          const prev = neededByMaster.get(masterKey);
          const availableBase = scoped.warehouseId === warehouseId ? Number(scoped.quantity ?? 0) : 0;
          neededByMaster.set(masterKey, {
            item: scoped,
            neededBase: (prev?.neededBase ?? 0) + baseUnits,
            availableBase,
          });
        }
        const shortage = Array.from(neededByMaster.values()).find((entry) => entry.neededBase > entry.availableBase + 1e-9);
        if (shortage) {
          const whLabel = selectedWarehouse?.name ?? "المخزن المحدد";
          setFormError({
            field: "items",
            message: `الرصيد المتاح للصنف «${shortage.item.name}» في «${whLabel}» غير كافٍ (${formatQuantity(shortage.availableBase)} متاح مقابل ${formatQuantity(shortage.neededBase)} مطلوب). بقيت المسودة محفوظة دون ترحيل.`,
          });
          keyboard.hide();
          requestAnimationFrame(() => invoiceErrorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
          return;
        }
      }
    }

    setFormError(null);
    keyboard.hide();
    setSaving(true);
    try {
      const manualNumber = normalizeDateDigits(entryNumber.trim());
      if (manualNumber && (!/^\d+$/.test(manualNumber) || Number(manualNumber) < 1 || Number(manualNumber) > 2147483647)) {
        throw new Error("رقم المستند يجب أن يكون عددًا صحيحًا موجبًا.");
      }
      const requestedNumber = manualNumber ? Number(manualNumber) : editingEntry?.entryNumber;
      const entryKind =
        draftKind ?? (isReturn ? "return" : "invoice");
      const typeLabel =
        draftKind === "quote"
          ? "عرض سعر"
          : draftKind === "order"
            ? "طلبية جديدة"
            : isReturn
              ? kind === "purchase"
                ? "مردود مشتريات"
                : "مردود مبيعات"
              : kind === "purchase"
                ? payment === "cash"
                  ? "ف.ش.نقدي"
                  : "فاتورة شراء آجلة"
                : payment === "cash"
                  ? "فاتورة بيع نقدي"
                  : "فاتورة بيع آجل";
      const direction: "debit" | "credit" =
        kind === "purchase" ? (isReturn ? "debit" : "credit") : isReturn ? "credit" : "debit";

      const itemsSummaryText =
        content === "items" && validLines.length > 0
          ? `[ ${validLines.map((l) => `${l.itemName} (${formatQuantity(l.quantity)} ${l.unit})`).join("، ")} ]`
          : "";
      const finalDetails = [note.trim(), itemsSummaryText].filter(Boolean).join(" — ") || typeLabel;
      const cleanDate = entryDate.trim() || businessToday(business?.timezone);

      const payload: Partial<LedgerEntryRecord> & { accountId: string; accountName: string } = {
        accountId: selectedAccount.id,
        accountName: selectedAccount.name,
         ...(payment === "cash" && effectiveCashboxId ? { cashboxId:effectiveCashboxId } : { cashboxId: undefined }),
        kind: entryKind,
        typeLabel,
        payment,
        direction,
        amount: effectiveAmount,
        ...(content==="items" ? {taxAmount:taxTotal,
          ...(hybridLocal && localTaxMode==="rate"?{taxRateBps:taxBps}:{})}:{}),
        settledOnReceipt: payment === "cash" && !localDraft,
        currency,
        exchangeRate: invoiceExchangeRate,
        details: finalDetails,
        documentNumber: documentNumber.trim(),
        ...(!hybridLocal && isReturn && kind === "sale" && webReturnSale ? {originalInvoiceId:webReturnSale.id} : {}),
        warehouseId: content === "items" ? selectedWarehouse?.id ?? "" : "",
        warehouseName: content === "items" ? selectedWarehouse?.name ?? "" : "",
        invoiceContent: content,
        ...(requestedNumber === undefined ? {} : { entryNumber: requestedNumber }),
        deleted: editingEntry?.deleted ?? false,
        entryDate: cleanDate,
        lines: submittedLines,
        ...(kind === "purchase" && expenseCategory ? { expenseCategory } : {}),
      };

      const posted = editingEntry
        ? await updateLedgerEntry(ctx.uid, editingEntry.id, payload)
        : await createLedgerEntryRecord(ctx.uid, { id: draftNewEntryIdRef.current || undefined, ...payload });
      const targetId = posted.id;
      const nextNum = posted.entryNumber;
      triggerHaptic("success");
      finishClose(true);
      ctx.showToast(`تم ${editingEntry ? "تعديل" : "حفظ"} ${typeLabel} رقم #${nextNum} بنجاح`);
      if (mode === "print" && targetId) {
        ctx.flowRef.current?.push(cashInvoicePreviewScreen(targetId));
      } else if (mode === "whatsapp") {
        void shareDocumentViaWhatsApp({
          account: selectedAccount,
          entry: posted,
          lines: submittedLines,
          ledger: ctx.ledger,
          companyName: ctx.workspace?.companyName,
          showToast: ctx.showToast,
        });
      }
    } catch (err) {
      triggerHaptic("warning");
      const msg = err instanceof Error && err.message ? err.message : "تعذر حفظ الفاتورة";
      setFormError({ field: "submit", message: msg });
      ctx.showToast(msg, err instanceof UncertainWriteError ? 7500 : 5000);
    } finally {
      setSaving(false);
    }
    } finally {
      saveBusyRef.current = false;
    }
  };

  // These native flows return before the post-and-share handoff.
  const showInvoiceWhatsApp = !hybridLocal || (!pendingReceipt() && !(isReturn && !editingEntry));
  const isImmutablePostedOrImported = Boolean(
    editingEntry &&
      (editingEntry.postingStatus === "posted" ||
        editingEntry.postingStatus === "historical_unposted" ||
        editingEntry.postingStatus === "reversed" ||
        Boolean(editingEntry.legacyRef) ||
        editingEntry.sourceOrigin === "legacy_sqlite" ||
        editingEntry.sourceOrigin === "smartpro_sql" ||
        (hybridLocal && !localDraft)),
  );
  const whatsAppAction = resolveWhatsAppActionPolicy({
    hasEditingEntry: Boolean(editingEntry),
    dirty,
    metadataOnly: Boolean(metadataOnly),
    isImmutablePostedOrImported,
    hybridLocal,
  });
  const handleDirectWhatsAppShare = async () => {
    if (!editingEntry || sharingWhatsApp || saving) return;
    const targetAcc = selectedAccount ?? ctx.accounts.find((a) => a.id === editingEntry.accountId);
    if (!targetAcc) {
      ctx.showToast("تعذر العثور على حساب المستند للمشاركة");
      return;
    }
    setSharingWhatsApp(true);
    try {
      await shareDocumentViaWhatsApp({
        account: targetAcc,
        entry: editingEntry,
        ledger: ctx.ledger,
        companyName: ctx.workspace?.companyName,
        showToast: ctx.showToast,
      });
    } finally {
      setSharingWhatsApp(false);
    }
  };
  const modalTitleText = `${editingEntry ? "تعديل " : ""}${
    intent === "quote"
      ? editingEntry
        ? "عرض سعر"
        : "عرض سعر جديد"
      : intent === "order"
        ? "طلبية جديدة"
        : isReturn
          ? editingEntry
            ? "مردود"
            : "مردود جديد"
          : kind === "purchase"
            ? editingEntry
              ? "فاتورة شراء"
              : "فاتورة شراء جديدة"
            : editingEntry
              ? "فاتورة بيع"
              : "فاتورة بيع جديدة"
  }${editingEntry ? ` #${editingEntry.entryNumber}` : ""}`;

  return (
    <div ref={invoiceViewport.ref} className="center-modal-layer invoice-adaptive-layer" data-testid="invoice-modal"
      style={invoiceViewport.height === undefined ? undefined : { '--invoice-available-height': `${invoiceViewport.height}px` } as React.CSSProperties}>
      <button className="center-modal-backdrop" aria-label="إغلاق الفاتورة" onClick={requestClose} />
      <section ref={invoiceDialogRef} className="invoice-modal invoice-modal-pro" role="dialog" aria-modal="true" aria-labelledby="invoice-title" inert={leavePrompt} aria-hidden={leavePrompt || undefined}>
        <header className="invoice-modal-head">
          <div className="invoice-modal-head-title">
            <h2 id="invoice-title">{modalTitleText}</h2>
            <time className="invoice-head-time">
              {now} · {entryDate}
            </time>
          </div>
          <div className="invoice-modal-head-actions">
            <button
              type="button"
              className="invoice-modal-print-icon"
              data-testid="invoice-header-print-btn"
              aria-label="حفظ وطباعة الفاتورة"
              title="حفظ وطباعة الفاتورة"
              disabled={saving}
              onClick={() => void handleSave("print")}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
            </button>
            <button
              type="button"
              className="invoice-modal-close"
              aria-label="إغلاق"
              onClick={requestClose}
            >
              <Cross2Icon />
            </button>
          </div>
        </header>

        <fieldset disabled={saving || pendingReceipt()} style={{ display: "contents", border: 0 }}>
        <div className="invoice-modal-body">
          <div className={`invoice-draft-status ${draftSaveState}`} role="status" aria-live="polite" data-testid="invoice-draft-status">
            {draftSaveState === 'error' ? 'تعذر حفظ المسودة على هذا الجهاز. أبقِ الفاتورة مفتوحة وأعد المحاولة.' : draftSaveState === 'saving' ? 'جارٍ حفظ المسودة…' : draftSaveState === 'saved' ? 'حُفظت المسودة تلقائيًا على هذا الجهاز' : 'تُحفظ التعديلات تلقائيًا كمسودة دون ترحيل'}
            {draftSaveState === 'error' ? <button type="button" onClick={persistDraft}>إعادة المحاولة</button> : null}
          </div>
          <div className="invoice-radio-bar invoice-segment-row">
            <div className="invoice-radio-group">
              {(
                [
                  ["items", "أصناف"],
                  ["free", "حرة"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={content === value ? "active" : ""}>
                  <input
                    type="radio"
                    name="invoice-content"
                    checked={content === value}
                    onChange={() => {
                      setFormError(null);
                      setContent(value);
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <span className="invoice-radio-sep" aria-hidden="true" />
            <div className="invoice-radio-group">
              {(
                [
                  ["cash", "نقدي"],
                  ["credit", "آجل"],
                ] as const
              ).map(([value, label]) => (
                <label className={`${value === "cash" ? "green" : "red"} ${payment === value ? "active" : ""}`} key={value}>
                  <input
                    type="radio"
                    name="invoice-payment"
                    checked={payment === value}
                    onChange={() => setPayment(value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="invoice-radio-bar invoice-kind-bar">
            <label className={`green ${kind === "purchase" ? "active" : ""}`}>
              <input
                type="radio"
                name="invoice-kind"
                checked={kind === "purchase"}
                onChange={() => chooseKind("purchase")}
              />
              <span>{isReturn ? "مردود شراء" : "فاتورة شراء"}</span>
            </label>
            <label className={`red ${kind === "sale" ? "active" : ""}`}>
              <input
                type="radio"
                name="invoice-kind"
                checked={kind === "sale"}
                onChange={() => chooseKind("sale")}
              />
              <span>{isReturn ? "مردود بيع" : "فاتورة بيع"}</span>
            </label>
            <button
              type="button"
              className={isReturn ? "return-active" : ""}
              aria-pressed={isReturn}
              onClick={() => setReturn((value) => !value)}
            >
              {isReturn ? "فاتورة جديدة" : "مردود جديد"}
            </button>
          </div>

          <div className="invoice-section-card">
            <AccountSelectCombobox
              accounts={invoiceAccounts}
              value={selectedAccount?.id ?? ""}
              onChange={(nextId) => {
                if (formError?.field === "account") setFormError(null);
                chooseAccount(nextId);
              }}
              preferredCategories={
                kind === "sale" ? ["sales", "clients", "shop"] : ["purchases", "shop"]
              }
              label={kind === "sale" ? "العميل / الحساب" : "المورد / الحساب"}
              placeholder={kind === "sale" ? "اختر العميل أو الحساب" : "اختر المورد أو الحساب"}
              searchPlaceholder="ابحث عن الحساب بالاسم أو الرقم أو الهاتف..."
              emptyText="لا توجد حسابات — أضف حسابًا من +"
              ariaLabel="حساب الفاتورة"
              searchAriaLabel="البحث عن حساب الفاتورة"
              triggerTestId="invoice-account-trigger"
              searchTestId="invoice-account-search"
              listTestId="invoice-account-list"
              addTestId="invoice-account-add"
              invalid={formError?.field === "account"}
              onAddAccount={()=>ctx.openAccountReference(chooseAccount,false,currency)}
              addAccountAriaLabel="إضافة حساب للفاتورة"
              triggerRef={accountSelectRef}
            />
            {hybridLocal && !editingEntry && isReturn && <label className="invoice-field-box">
              <span>الفاتورة المخزنية الأصلية (مرتجع جزئي أو كامل)</span>
              <select aria-label="الفاتورة الأصلية للمرتجع" value={localOriginalId} onChange={e=>{setLocalOriginalId(e.target.value);setLocalReturnQty({});}}>
                <option value="">اختر الفاتورة الأصلية</option>
                {eligibleLocalReturns.map(e=><option key={e.id} value={e.id}>#{e.entryNumber} — {e.accountName} — {formatAmount(e.amount)}</option>)}
              </select>
              {localOriginal?.returnableLines?.map(l=><label className="invoice-field-box" key={l.itemId}>
                <span>{l.itemName} — المتبقي {l.quantity} {l.unit}</span>
                <KeyboardInput aria-label={"كمية إرجاع "+l.itemName} inputMode="decimal"
                  value={localReturnQty[l.itemId]??""} onChange={e=>setLocalReturnQty(prev=>({...prev,[l.itemId]:e.target.value}))}/>
              </label>)}
              {localOriginal&&<button type="button" onClick={()=>setLocalReturnQty(Object.fromEntries((localOriginal.returnableLines??[]).map(l=>[l.itemId,String(l.quantity)])))}>إرجاع كامل الكمية المتبقية</button>}
              <small>المرتجع يستخدم السعر والخصم والضريبة والتكلفة الأصلية تلقائيًا. مرتجع الشراء يتطلب رصيدًا وتقييمًا كافيين.</small>
            </label>}
            {!hybridLocal && isReturn && kind === "sale" && content === "items" && <label className="invoice-field-box">
              <span>فاتورة البيع الأصلية</span>
              <select aria-label="الفاتورة الأصلية للمرتجع" value={webReturnSale?.id ?? ""} onChange={e=>{
                const source=eligibleWebReturnSales.find(row=>row.id===e.target.value);
                setLocalOriginalId(e.target.value);if(source)setExchangeRate(normalizeNumericString(source.exchangeRate));
              }}>
                <option value="">اختر الفاتورة الأصلية</option>
                {eligibleWebReturnSales.map(e=><option key={e.id} value={e.id}>#{e.entryNumber} — {e.entryDate} — {formatAmount(e.amount)}</option>)}
              </select>
              <small>يجب أن يطابق المردود العميل والعملة وسعر الصرف والكمية المتبقية من الفاتورة.</small>
            </label>}
            {Boolean(hybridLocal || business?.taxRateBps) && !editingEntry && !isReturn && content==="items" && (
              <details className="invoice-field-box">
                <summary>الضريبة (اختياري){taxTotal>0?" — "+formatAmount(taxTotal)+" "+currency:""}</summary>
                <label className="invoice-field-box"><span>طريقة إدخال الضريبة</span>
                  <select aria-label="طريقة الضريبة" value={localTaxMode} onChange={e=>{setLocalTaxMode(e.target.value as "amount"|"rate");setLocalTaxAmount("");}}>
                    <option value="amount">قيمة ثابتة</option><option value="rate">نسبة مئوية</option>
                  </select>
                </label>
                <label className="invoice-field-box"><span>{localTaxMode==="rate"?"نسبة الضريبة %":"قيمة الضريبة"}</span>
                  <KeyboardInput aria-label="قيمة ضريبة الفاتورة" value={localTaxAmount} onChange={e=>setLocalTaxAmount(e.target.value)} inputMode="decimal"/>
                </label>
              </details>
            )}


            {accountSummary ? (
              <div className="invoice-balance-strip" data-testid="invoice-account-balance">
                <span>رصيد الحساب</span>
                <strong className={accountSummary.tone === "credit" ? "credit" : "debit"}>
                  {formatAmount(accountSummary.presentation.netBalance)} {currency}{" "}
                  {accountSummary.tone === "credit" ? "(له)" : accountSummary.tone === "debit" ? "(عليه)" : ""}
                </strong>
              </div>
            ) : null}
          </div>

          <div className="invoice-meta-grid">
            <label className="invoice-field-box">
              <span>رقم الفاتورة</span>
              <KeyboardInput
                aria-label="رقم الفاتورة"
                data-testid="invoice-entry-number"
                inputMode="numeric"
                placeholder="تلقائي"
                value={entryNumber}
                onChange={(e) => setEntryNumber(e.target.value)}
              />
            </label>
            <label className="invoice-field-box">
              <span>تاريخ الفاتورة</span>
              <input
                type="date"
                dir="ltr"
                aria-label="تاريخ الفاتورة"
                data-testid="invoice-entry-date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
              />
            </label>
            <div className="invoice-field-box">
              <span>المخزن</span>
              <QuickCreateField
                entityKind="warehouse"
                buttonAriaLabel="إضافة مخزن جديد للفاتورة"
                onQuickCreate={() => {
                  keyboard.hide();
                  ctx.openWarehouseReference((id) => chooseWarehouse(id));
                }}
                testId="invoice-warehouse-quick-create"
              >
                <select
                  aria-label="مخزن الفاتورة"
                  value={warehouseId}
                  onChange={(e) => chooseWarehouse(e.target.value)}
                >
                  <option value="">غير محدد</option>
                  {ctx.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </QuickCreateField>
            </div>
            {payment === "cash" ? (
              <div className="invoice-field-box">
                <span>الصندوق</span>
                <QuickCreateField
                  entityKind="cashbox"
                  buttonAriaLabel="إدارة أو إضافة صندوق للفاتورة"
                  onQuickCreate={() => {
                    keyboard.hide();
                    ctx.openCashboxReference((id) => chooseCashbox(id), currency);
                  }}
                  testId="invoice-cashbox-quick-create"
                >
                  <select
                    aria-label="صندوق النقدية"
                    value={effectiveCashboxId ?? ""}
                    onChange={(e) => chooseCashbox(e.target.value ? Number(e.target.value) : undefined)}
                  >
                    <option value="">غير محدد</option>
                    {invoiceCashboxes.map((cb) => (
                      <option key={cb.id} value={cb.id}>
                        {cb.name}
                      </option>
                    ))}
                  </select>
                </QuickCreateField>
              </div>
            ) : (
              <label className="invoice-field-box">
                <span>رقم المستند</span>
                <KeyboardInput
                  aria-label="رقم مستند الفاتورة"
                  placeholder="تلقائي"
                  value={documentNumber}
                  onChange={(e) => setDocumentNumber(e.target.value)}
                />
              </label>
            )}
            <div className="invoice-field-box">
              <span>العملة</span>
              <QuickCreateField
                entityKind="currency"
                buttonAriaLabel="إضافة عملة جديدة للفاتورة"
                onQuickCreate={() => {
                  keyboard.hide();
                  ctx.openCurrencyReference((code) => chooseCurrency(code as CurrencyCode), "nameAr");
                }}
                testId="invoice-currency-quick-create"
              >
                <select
                  aria-label="عملة الفاتورة"
                  aria-invalid={formError?.field === "currency"}
                  aria-describedby={formError?.field === "currency" ? "invoice-currency-error" : undefined}
                  value={currency}
                  onChange={(event) => chooseCurrency(event.target.value as CurrencyCode)}
                >
                  {ctx.currencyCodes.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </QuickCreateField>
            </div>
            <label className="invoice-field-box">
              <span>سعر الصرف</span>
              <KeyboardInput
                aria-label="سعر صرف الفاتورة"
                ref={exchangeRateRef}
                aria-invalid={formError?.field === "exchangeRate"}
                aria-describedby={formError?.field === "exchangeRate" ? "invoice-validation-error" : undefined}
                readOnly={Boolean(metadataOnly || (hybridLocal && isReturn && !editingEntry))}
                inputMode="decimal"
                value={exchangeRate}
                onChange={(e) => {
                  setExchangeRate(e.target.value);
                  if (formError?.field === "exchangeRate") setFormError(null);
                }}
              />
            </label>
          </div>

          {content === "items" ? (
            <section className="invoice-lines-builder invoice-erp-section" data-testid="invoice-lines-builder">
              <div className="invoice-lines-header">
                <div className="invoice-lines-header-title">
                  <strong>جدول الأصناف</strong>
                  <span className="invoice-lines-count-text">· {validLines.length} صنف</span>
                </div>
                <div className="invoice-lines-header-controls">
                  <button
                    type="button"
                    className={`invoice-discount-toggle ${showDiscounts ? "is-active" : ""}`}
                    data-testid="invoice-toggle-discount"
                    aria-pressed={showDiscounts}
                    onClick={() => setShowDiscounts((v) => !v)}
                  >
                    % خصم
                  </button>
                  <button
                    type="button"
                    className="invoice-add-line-btn"
                    data-testid="invoice-add-line-btn"
                    onClick={() => addEmptyRow(true)}
                    aria-label="إضافة سطر صنف"
                  >
                    <PlusIcon /> سطر
                  </button>
                </div>
              </div>

              {loadingLines ? (
                <NasqoBrandLoader size="sm" label="جارٍ تحميل بنود الفاتورة..." />
              ) : null}

              {!loadingLines && editingEntry && linesLoadedEmpty ? (
                <div className="invoice-legacy-banner">
                  <p>
                    لا توجد بنود أصناف مفصلة محفوظة لهذه الفاتورة (المبلغ الأصلي:{" "}
                    <b>{formatAmount(editingEntry.amount)} {currency}</b>).
                  </p>
                  <div className="invoice-legacy-banner-actions">
                    {parsedLegacyRows.length > 0 ? (
                      <button
                        type="button"
                        className="invoice-legacy-btn primary"
                        onClick={applyParsedLegacyRows}
                      >
                        استخراج {parsedLegacyRows.length} صنف من البيان
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="invoice-legacy-btn"
                      onClick={() => {
                        setFormError(null);
                        setContent("free");
                        if (!amount) setAmount(String(editingEntry.amount || ""));
                      }}
                    >
                      تحويل لفاتورة حرة
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="invoice-search-panel">
              <div className="invoice-item-search-row">
                <KeyboardInput
                  ref={itemSearchInputRef}
                  data-testid="invoice-item-search"
                  aria-label="بحث عن صنف أو باركود"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={Boolean(itemSearch.trim() || itemClassification.trim())}
                  aria-controls="invoice-search-results"
                  aria-activedescendant={matchingInventory[searchSelection] ? `invoice-search-option-${searchSelection}` : undefined}
                  placeholder="ابحث في ملف الأصناف بالاسم أو الرقم أو الباركود..."
                  value={itemSearch}
                  onFocus={(e) => {
                    setItemSearchFocused(true);
                    e.currentTarget.scrollIntoView({ block: "nearest", behavior: "instant" });
                  }}
                  onBlur={() => {
                    window.setTimeout(() => setItemSearchFocused(false), 160);
                  }}
                  onChange={(e) => {
                    if (formError?.field === "items") setFormError(null);
                    setItemSearch(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSearchSelection(index => Math.max(0, Math.min(matchingInventory.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1))));
                    }
                    if (e.key === 'Escape') { e.preventDefault(); setItemSearch(''); setItemClassification(''); keyboard.hide(); }
                    if (e.key === "Enter" && matchingInventory.length > 0) {
                      e.preventDefault();
                      keyboard.hide();
                      pickProductIntoInvoice(matchingInventory[searchSelection] ?? matchingInventory[0]);
                    }
                  }}
                />
                {itemSearch ? (
                  <button
                    type="button"
                    className="invoice-item-search-clear"
                    aria-label="مسح بحث الصنف"
                    onClick={() => { setItemSearch(""); keyboard.hide(); }}
                  >
                    <Cross2Icon />
                  </button>
                ) : null}
                <QuickCreateButton
                  entityKind="inventoryItem"
                  ariaLabel="إضافة بطاقة صنف جديدة للفاتورة"
                  testId="invoice-item-quick-create"
                  onClick={() => {
                    keyboard.hide();
                    ctx.openItemReference((newItem) => {
                      setItemSearch("");
                      pickProductIntoInvoice(newItem);
                    }, currency, itemSearch.trim());
                  }}
                />
                <QuickCreateButton
                  entityKind="itemClassification"
                  ariaLabel="إضافة تصنيف صنف سريع"
                  testId="invoice-classification-quick-create"
                  onClick={() => {
                    keyboard.hide();
                    ctx.openClassificationReference((created) => setItemClassification(created));
                  }}
                />
                <QuickCreateButton
                  entityKind="unit"
                  ariaLabel="إضافة وحدة مدعومة سريعة"
                  testId="invoice-unit-quick-create"
                  onClick={() => {
                    keyboard.hide();
                    ctx.openUnitReference((createdUnit) => {
                      const targetRow = rows.find((r) => r.itemName.trim()) ?? rows[rows.length - 1];
                      if (targetRow && !targetRow.inventoryItemId) {
                        updateRow(targetRow.rowId, { unit: createdUnit });
                      }
                    });
                  }}
                />
              </div>
              {invoiceClassificationOptions.length > 0 ? (
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "6px" }}>
                  <select
                    aria-label="تصفية الأصناف حسب التصنيف"
                    className="invoice-erp-unit-select"
                    value={itemClassification}
                    onChange={(e) => setItemClassification(e.target.value)}
                  >
                    <option value="">كل التصنيفات</option>
                    {invoiceClassificationOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              {cashier && !itemSearch.trim() && !itemClassification.trim() ? <section className="cashier-quick-grid" aria-label="أصناف الكاشير" data-testid="cashier-quick-items">
                {quickItems.slice(quickPage * 24, (quickPage + 1) * 24).map(item =>
                  <button type="button" key={item.id} className="ref-btn" onClick={() => pickProductIntoInvoice(item)}>{item.name}</button>)}
                {quickItems.length > 24 ? <div className="cashier-quick-pager"><button className="ref-btn" disabled={quickPage === 0} onClick={() => setQuickPage(p => p - 1)}>أصناف سابقة</button><span>{quickPage + 1} / {Math.ceil(quickItems.length / 24)}</span><button className="ref-btn" disabled={(quickPage + 1) * 24 >= quickItems.length} onClick={() => setQuickPage(p => p + 1)}>أصناف تالية</button></div> : null}
                {!quickItems.length ? <p>لم تخصص أصنافًا سريعة. يمكنك البحث عن الصنف أو تخصيصه من إعدادات الكاشير.</p> : null}
              </section> : null}

              {(itemSearch.trim() || itemClassification.trim() || (hybridLocal && !cashier && itemSearchFocused && ctx.inventory.length > 0)) ? (
                <div
                  className="invoice-item-suggestions"
                  id="invoice-search-results"
                  role={matchingInventory.length > 0 || (hybridLocal && itemSearchFocused && ctx.inventory.length > 0) ? "listbox" : "status"}
                  aria-label="نتائج الأصناف"
                  aria-busy={itemLookup.loading}
                >
                  {(!itemSearch.trim() && !itemClassification.trim() && hybridLocal) ? (
                    (() => {
                      const quickPicks: InventoryItemRecord[] = [];
                      const seenFamilies = new Set<string>();
                      for (const candidate of ctx.inventory) {
                        if (!isReturn && candidate.isActive === false) continue;
                        const fam = candidate.catalogSourceItemId || candidate.legacySourceItemId || candidate.id;
                        if (seenFamilies.has(fam)) continue;
                        seenFamilies.add(fam);
                        quickPicks.push(invoiceItemAtWarehouse(ctx.inventory, candidate, warehouseId, true));
                        if (quickPicks.length >= 12) break;
                      }
                      return quickPicks.map((item, index) => {
                        const stockQty = invoiceStockQty(item);
                        return (
                          <button
                            type="button"
                            key={item.id}
                            role="option"
                            id={`invoice-search-option-${index}`}
                            aria-selected={index === searchSelection}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => pickProductIntoInvoice(item)}
                          >
                            <span>
                              <strong>{item.name}</strong>
                              <small> · {stockQty === null ? invoiceStockStatus(item) : "كمية المخزن: " + formatQuantity(stockQty)}</small>
                            </span>
                            <b>
                              {item.currencyCode && item.currencyCode !== currency
                                ? `عملة الصنف: ${item.currencyCode}`
                                : `${formatAmount(unitPriceForProduct(item, 1, kind, currency))} ${currency}`}
                            </b>
                          </button>
                        );
                      });
                    })()
                  ) : itemLookup.loading ? <p className="instant-search-empty">جارٍ البحث…</p> : itemLookup.error ? <p className="instant-search-empty">{itemLookup.error} <button type="button" onClick={itemLookup.retry}>إعادة المحاولة</button></p> : matchingInventory.length === 0 ? (
                    <div className="instant-search-empty" style={{ display: "flex", flexDirection: "column", gap: "8px", alignItems: "center" }}>
                      <span>لا توجد أصناف مطابقة لـ «{itemSearch.trim()}»</span>
                      <QuickCreateButton
                        variant="pill"
                        entityKind="inventoryItem"
                        ariaLabel={`إضافة «${itemSearch.trim()}» كبطاقة صنف جديدة`}
                        label={`إضافة «${itemSearch.trim()}» كصنف جديد`}
                        testId="invoice-item-empty-quick-create"
                        onClick={() => {
                          keyboard.hide();
                          ctx.openItemReference((newItem) => {
                            setItemSearch("");
                            pickProductIntoInvoice(newItem);
                          }, currency, itemSearch.trim());
                        }}
                      />
                    </div>
                  ) : (
                    matchingInventory.map((item, index) => {
                      const stockQty = invoiceStockQty(item);
                      return (
                        <button
                          type="button"
                          key={item.id}
                          role="option"
                          id={`invoice-search-option-${index}`}
                          aria-selected={index === searchSelection}
                          onClick={() => pickProductIntoInvoice(item)}
                        >
                          <span>
                            <strong>{item.name}</strong>
                            <small> · {stockQty === null ? invoiceStockStatus(item) : "كمية المخزن: " + formatQuantity(stockQty) + (item.costUnverified ? " — التكلفة غير معتمدة" : "")}</small>
                            {item.sku ? <small> · باركود: {item.sku}</small> : null}
                          </span>
                          <b>
                            {item.currencyCode && item.currencyCode !== currency
                              ? `عملة الصنف: ${item.currencyCode}`
                              : `${formatAmount(unitPriceForProduct(item, 1, kind, currency))} ${currency}`}
                          </b>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : null}
              </div>

              {priceHint ? (
                <div className="invoice-price-hint" data-testid="invoice-price-hint">
                  <strong>{priceHint.name}:</strong>
                  <span>أقل: {formatAmount(priceHint.minPrice)}</span>
                  <span>أعلى: {formatAmount(priceHint.maxPrice)}</span>
                  <span>آخر سعر: {formatAmount(priceHint.lastPrice)}</span>
                </div>
              ) : null}

              {(() => {
                const hasDiscountColumn =
                  showDiscounts || rows.some((r) => Math.max(0, parseArabicNumber(r.discount)) > 0);
                return (
                  <div
                    className={`invoice-erp-table ${hasDiscountColumn ? "has-discount" : ""}`}
                    role="grid"
                    aria-label="جدول أصناف الفاتورة"
                  >
                    <div className="invoice-erp-head" role="row">
                      <span role="columnheader" className="col-qty">الكمية</span>
                      <span role="columnheader" className="col-price">السعر</span>
                      {hasDiscountColumn ? (
                        <span role="columnheader" className="col-discount">الخصم</span>
                      ) : null}
                      <span role="columnheader" className="col-total">الإجمالي</span>
                    </div>

                    <div className="invoice-erp-body" role="rowgroup">
                      {rows.map((row, rowIndex) => {
                        const lineNet = invoiceOperands(row, hybridLocal)?.total ?? 0;
                        const linkedItem = row.inventoryItemId
                          ? inventoryById.get(row.inventoryItemId)
                          : undefined;
                        const hasMultiUnit = Boolean(linkedItem && (linkedItem.unit2 || linkedItem.unit3));
                        const stockQty = linkedItem ? invoiceStockQty(linkedItem) : null;
                        const isRowInvalid =
                          formError?.rowId === row.rowId &&
                          (formError.field === "items" ||
                            formError.field === "line-qty" ||
                            formError.field === "line-price");

                        return (
                          <div
                            key={row.rowId}
                            className={`invoice-erp-row ${isRowInvalid ? "is-invalid" : ""}`}
                            role="row"
                            data-testid="invoice-line-row"
                          >
                            <div className="invoice-erp-item-bar" role="gridcell">
                              <span className="invoice-erp-index" aria-hidden="true">
                                {rowIndex + 1}
                              </span>
                              <KeyboardInput
                                ref={(el) => {
                                  rowNameRefs.current[row.rowId] = el;
                                }}
                                className="invoice-erp-name-input"
                                aria-label={`اسم الصنف للسطر ${rowIndex + 1}`}
                                aria-invalid={formError?.field === "items" && formError.rowId === row.rowId}
                                placeholder="اكتب اسم الصنف أو اختر من البحث..."
                                value={row.itemName}
                                onChange={(e) => {
                                  if (formError) setFormError(null);
                                  updateRow(row.rowId, { itemName: e.target.value });
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    rowQtyRefs.current[row.rowId]?.focus();
                                  }
                                }}
                              />
                              <div className="invoice-erp-item-tools">
                                {hasMultiUnit && linkedItem ? (
                                  <select
                                    aria-label={`وحدة السطر ${rowIndex + 1}`}
                                    className="invoice-erp-unit-select"
                                    value={String(row.unitNum ?? 1)}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      handleRowUnitNumChange(row, val === 2 ? 2 : val === 3 ? 3 : 1);
                                    }}
                                  >
                                    <option value="1">{linkedItem.unit || "حبة"}</option>
                                    {linkedItem.unit2 ? (
                                      <option value="2">
                                        {linkedItem.unit2} ({linkedItem.count2 ?? 1})
                                      </option>
                                    ) : null}
                                    {linkedItem.unit3 ? (
                                      <option value="3">
                                        {linkedItem.unit3} ({(linkedItem.count2 ?? 1) * (linkedItem.count3 ?? 1)})
                                      </option>
                                    ) : null}
                                  </select>
                                ) : (
                                  <KeyboardInput
                                    className="invoice-erp-unit-input"
                                    aria-label={`وحدة السطر ${rowIndex + 1}`}
                                    placeholder="حبة"
                                    value={row.unit}
                                    onChange={(e) => updateRow(row.rowId, { unit: e.target.value })}
                                  />
                                )}
                                {stockQty !== null ? (
                                  <span className="invoice-erp-stock-meta" title={`المتاح بالمخزن: ${formatQuantity(stockQty)}`}>
                                    كمية المخزن: <bdi>{formatQuantity(stockQty)}</bdi>{linkedItem?.costUnverified ? " — التكلفة غير معتمدة" : ""}
                                  </span>
                                ) : linkedItem ? (
                                  <span className="invoice-erp-stock-meta" data-testid="invoice-line-stock-status">{invoiceStockStatus(linkedItem)}</span>
                                ) : null}
                                <button
                                  type="button"
                                  className="invoice-erp-remove-btn"
                                  aria-label={`حذف السطر ${rowIndex + 1}`}
                                  onClick={() => removeRow(row.rowId)}
                                >
                                  <TrashIcon />
                                </button>
                              </div>
                            </div>

                            <div className="invoice-erp-cols">
                              <div className="invoice-erp-cell col-qty" role="gridcell">
                                <div className="invoice-erp-qty-stepper">
                                  <button
                                    type="button"
                                    className="invoice-erp-step-btn"
                                    data-testid={`invoice-qty-inc-${rowIndex}`}
                                    aria-label={`زيادة كمية السطر ${rowIndex + 1}`}
                                    onClick={() => {
                                      if (formError) setFormError(null);
                                      updateRow(row.rowId, {
                                        quantity: stepInvoiceQuantity(row.quantity, 1),
                                      });
                                    }}
                                  >
                                    +
                                  </button>
                                  <KeyboardInput
                                    ref={(el) => {
                                      rowQtyRefs.current[row.rowId] = el;
                                    }}
                                    className="invoice-erp-num-input invoice-erp-qty-input"
                                    aria-label={`كمية السطر ${rowIndex + 1}`}
                                    aria-invalid={formError?.field === "line-qty" && formError.rowId === row.rowId}
                                    inputMode="decimal"
                                    value={row.quantity}
                                    onFocus={(e) => {
                                      cancelPendingPickFocus();
                                      e.currentTarget.select();
                                    }}
                                    onChange={(e) => {
                                      if (formError) setFormError(null);
                                      updateRow(row.rowId, { quantity: e.target.value });
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        rowPriceRefs.current[row.rowId]?.focus();
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="invoice-erp-step-btn"
                                    data-testid={`invoice-qty-dec-${rowIndex}`}
                                    aria-label={`إنقاص كمية السطر ${rowIndex + 1}`}
                                    onClick={() => {
                                      if (formError) setFormError(null);
                                      updateRow(row.rowId, {
                                        quantity: stepInvoiceQuantity(row.quantity, -1),
                                      });
                                    }}
                                  >
                                    −
                                  </button>
                                </div>
                              </div>

                              <div className="invoice-erp-cell col-price" role="gridcell">
                                <KeyboardInput
                                  ref={(el) => {
                                    rowPriceRefs.current[row.rowId] = el;
                                  }}
                                  className="invoice-erp-num-input invoice-erp-price-input"
                                  aria-label={`سعر السطر ${rowIndex + 1}`}
                                  aria-invalid={formError?.field === "line-price" && formError.rowId === row.rowId}
                                  inputMode="decimal"
                                  placeholder="0"
                                  value={row.price}
                                  onFocus={(e) => {
                                    cancelPendingPickFocus();
                                    e.currentTarget.select();
                                  }}
                                  onChange={(e) => {
                                    if (formError) setFormError(null);
                                    updateRow(row.rowId, { price: e.target.value, priceEdited: true, priceSuggested: false });
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      const nextRow = rows[rowIndex + 1];
                                      if (nextRow) {
                                        rowNameRefs.current[nextRow.rowId]?.focus();
                                      } else {
                                        addEmptyRow(true);
                                      }
                                    }
                                  }}
                                />
                                {row.priceSuggested ? <small>سعر مقترح قابل للتعديل</small> : null}
                              </div>

                              {hasDiscountColumn ? (
                                <div className="invoice-erp-cell col-discount" role="gridcell">
                                  <KeyboardInput
                                    className="invoice-erp-num-input invoice-erp-discount-input"
                                    aria-label={`خصم السطر ${rowIndex + 1}`}
                                    inputMode="decimal"
                                    placeholder="0"
                                    value={row.discount}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) => updateRow(row.rowId, { discount: e.target.value })}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        const nextRow = rows[rowIndex + 1];
                                        if (nextRow) {
                                          rowNameRefs.current[nextRow.rowId]?.focus();
                                        } else {
                                          addEmptyRow(true);
                                        }
                                      }
                                    }}
                                  />
                                </div>
                              ) : null}

                              <div className="invoice-erp-cell col-total" role="gridcell">
                                <b className="invoice-erp-line-total" data-testid={`invoice-line-total-${rowIndex}`}>
                                  {formatAmount(lineNet)}
                                </b>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              <div className="invoice-totals-bar">
                <div className="invoice-total-stat">
                  <span>الكمية</span>
                  <b>{formatQuantity(computedItemsQty)}</b>
                </div>
                {computedItemsDiscount > 0 ? (
                  <div className="invoice-total-stat">
                    <span>الخصم</span>
                    <b className="discount-val">{formatAmount(computedItemsDiscount)}</b>
                  </div>
                ) : null}
                <div className="invoice-total-stat grand">
                  <span>الإجمالي</span>
                  <b data-testid="invoice-computed-total">
                    {formatAmount(effectiveAmount)} {currency}
                  </b>
                </div>
              </div>


            </section>
          ) : (
            <section className="invoice-free-lines" data-testid="invoice-free-lines">
              <div className="invoice-free-lines-header">
                <b>بنود حرة</b>
                <button type="button" className="invoice-add-line-btn" onClick={() => {
                  keyboard.hide(); setFormError(null); setFreeAmountOnly(!freeAmountOnly);
                }}>{freeAmountOnly ? "إدخال بنود" : "مبلغ فقط"}</button>
              </div>
              <p>بنود وصفية لا تغيّر كمية المخزون.</p>
              {!freeAmountOnly ? <>
                {freeRows.map((row, index) => <div className="invoice-free-line" key={row.rowId}>
                  <div className="invoice-free-line-name">
                    <KeyboardInput aria-label={`اسم البند الحر ${index + 1}`} placeholder="اسم الصنف أو الخدمة"
                      maxLength={200} value={row.itemName} ref={(el) => { rowNameRefs.current[row.rowId] = el; }}
                      onChange={(e) => updateFreeRow(row.rowId, { itemName: e.target.value })} />
                    <button type="button" aria-label={`حذف البند الحر ${index + 1}`} onClick={() => {
                      keyboard.hide(); setFormError(null); setFreeRows((current) => current.filter((r) => r.rowId !== row.rowId));
                    }}><TrashIcon width={18} height={18} /></button>
                  </div>
                  <div className="invoice-free-line-values">
                    <label>الكمية<KeyboardInput aria-label={`كمية البند الحر ${index + 1}`} inputMode="decimal" value={row.quantity}
                      onChange={(e) => updateFreeRow(row.rowId, { quantity: e.target.value })} /></label>
                    <label>السعر<KeyboardInput aria-label={`سعر البند الحر ${index + 1}`} inputMode="decimal" value={row.price} placeholder="0"
                      onChange={(e) => updateFreeRow(row.rowId, { price: e.target.value })} /></label>
                    <label>الإجمالي<b>{formatAmount(localGross(parseArabicNumber(row.quantity), parseArabicNumber(row.price)))}</b></label>
                  </div>
                </div>)}
                <button type="button" className="invoice-add-line-btn" disabled={freeRows.length >= 150} onClick={() => {
                  setFormError(null); setFreeRows((current) => [...current, { rowId: `free_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    itemName: "", unit: business?.defaultUnit ?? "حبة", unitNum: 1, quantity: "1", price: "", discount: "" }]);
                }}>+ بند حر</button>
                <div className="invoice-totals-bar"><span>الإجمالي</span><b data-testid="invoice-free-total">{formatAmount(freeTotal)} {currency}</b></div>

              </> : <div className="invoice-free-amount-wrap">
              <OutlinedAmountField
                label={`المبلغ (${currency})`}
                ariaLabel="إجمالي مبلغ الفاتورة"
                testId="invoice-free-amount"
                inputRef={freeAmountInputRef}
                ariaInvalid={formError?.field === "amount"}
                currency={currency}
                value={amount}
                placeholder="0"
                onChange={(next) => {
                  if (formError?.field === "amount" || formError?.field === "submit") {
                    setFormError(null);
                  }
                  setAmount(next);
                }}
              />

            </div>}
            </section>
          )}

          <label className="invoice-field-box invoice-note-box">
            <span>البيان / الملاحظات</span>
            <KeyboardInput
              aria-label="بيان الفاتورة"
              placeholder="أضف بياناً أو ملاحظة للفاتورة..."
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>

          {kind === "purchase" ? (
            <ExpenseCategorySelector
              value={expenseCategory}
              onChange={setExpenseCategory}
              description={note}
              vendorName={selectedAccount?.name ?? ""}
              accountCategory={selectedAccount?.category}
              amount={String(effectiveAmount || amount)}
              currency={currency}
              entryType={payment === "cash" ? "فاتورة شراء نقدي" : "فاتورة شراء آجلة"}
            />
          ) : null}

          {formError ? (
            <div id={formError.field === "currency" ? "invoice-currency-error" : undefined}
              data-testid={formError.field === "amount" ? "invoice-amount-error" : formError.field === "account" ? "invoice-account-error" : ["items", "line-qty", "line-price"].includes(formError.field) ? "invoice-line-error" : undefined}>
              <div ref={invoiceErrorRef} id="invoice-validation-error" className="field-inline-error" role="alert" data-testid="invoice-validation-error">
                {arabicFeedback(formError.message, "تعذر تأكيد الفاتورة. راجع المدخلات قبل إعادة المحاولة.")}
              </div>
            </div>
          ) : null}

          {metadataOnly ? <div className="field-inline-error" role="status">المستند مرحّل؛ الحفظ يغيّر البيان والمرجع فقط. لن تُحفظ تعديلات المبلغ أو الأصناف أو الحساب.</div> : null}
          {localDraft ? <div className="field-inline-error" role="status">مسودة تجارية: لا تُرحّل قيودًا ولا تحجز مخزونًا.</div> : null}
          {editingEntry && !editingEntry.deleted ? (
            <button
              type="button"
              className="invoice-trash-link"
              data-testid="invoice-trash-btn"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await setLedgerDeleted(ctx.uid, editingEntry.id, true);
                  triggerHaptic("warning");
                  finishClose(true);
                  ctx.showToast(`تم نقل العملية #${editingEntry.entryNumber} إلى سلة المحذوفات`);
                } catch (err) {
                  ctx.showToast(err instanceof Error ? err.message : "تعذر نقل العملية إلى السلة");
                } finally {
                  setSaving(false);
                }
              }}
            >
              <TrashIcon /> نقل الفاتورة إلى سلة المحذوفات
            </button>
          ) : null}
        </div>

        </fieldset>
        <footer className="invoice-modal-footer">
          <div className="form-modal-actions form-modal-actions-3 invoice-actions-erp"
            style={showInvoiceWhatsApp ? undefined : { gridTemplateColumns: "minmax(0, 1fr) auto" }}>
            <button type="button" className="save" data-testid="invoice-save-btn" disabled={saving} onClick={() => void handleSave("save")}>
              {saving
                ? "جارٍ الحفظ..."
                : pendingReceipt() ? "التحقق من نتيجة الحفظ" : metadataOnly ? "حفظ البيان والمرجع فقط" : editingEntry
                  ? "حفظ التعديل"
                  : intent === "quote"
                    ? "حفظ عرض السعر"
                    : intent === "order"
                      ? "حفظ الطلبية"
                      : isReturn
                        ? "حفظ المردود"
                        : "عمل فاتورة"}
            </button>
            {showInvoiceWhatsApp ? (
              <button
                type="button"
                className="save-print save-whatsapp"
                data-testid="invoice-save-whatsapp-btn"
                disabled={saving || sharingWhatsApp}
                onClick={() => {
                  if (whatsAppAction.mode === "share-persisted-only") {
                    void handleDirectWhatsAppShare();
                  } else if (whatsAppAction.mode === "block-unsaved-immutable") {
                    const msg = "تعديل المستند المرحّل أو المستورد يتطلب مسار عكس معتمد؛ ألغِ التعديلات غير المحفوظة لمشاركة النسخة المعتمدة.";
                    setFormError({ field: "submit", message: msg });
                    ctx.showToast(msg);
                  } else {
                    void handleSave("whatsapp");
                  }
                }}
              >
                <WhatsAppIcon />
                <span>{sharingWhatsApp ? "جارٍ التجهيز..." : whatsAppAction.label}</span>
              </button>
            ) : null}
            <button type="button" className="cancel" onClick={requestClose}>
              إلغاء
            </button>
          </div>
        </footer>
      </section>
      {leavePrompt ? (
        <div className="center-modal-layer" style={{ zIndex: 1000 }} data-testid="invoice-unsaved-dialog">
          <button className="center-modal-backdrop" aria-label="إغلاق تنبيه التعديلات" onClick={() => setLeavePrompt(false)} />
          <section className="transaction-modal" style={{ zIndex: 1 }} role="alertdialog" aria-modal="true" aria-label="تعديلات غير محفوظة">
            <h2>تعديلات غير محفوظة</h2>
            <p>يمكنك متابعة التحرير أو تجاهل التعديلات أو حفظ مسودة محلية دون ترحيل.</p>
            <div className="form-modal-actions">
              <button onClick={() => setLeavePrompt(false)}>متابعة التحرير</button>
              <button onClick={() => finishClose()}>تجاهل التعديلات</button>
              <button onClick={() => {
                if (!persistDraft()) { ctx.showToast("تعذر حفظ المسودة محليًا. بقيت التعديلات مفتوحة."); return; }
                completed.current = true;
                setLeavePrompt(false);
                onClose();
                ctx.showToast("حُفظت مسودة محلية دون ترحيل أو حركة مخزون؛ تُستعاد عند إعادة الفتح.");
              }}>حفظ مسودة دون ترحيل</button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

function currencyScreen(accountId?: string): FlowScreen {
  return {
    id: `currency-exchange-${accountId ?? "default"}`,
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="صرف عملات" onBack={flow.pop} />,
    render: (flow) => <CurrencyPage flow={flow} initialAccountId={accountId} />,
  };
}

function simpleEntryScreen(toAccountId?: string): FlowScreen {
  return {
    id: `simple-entry-${toAccountId ?? "default"}`,
    headerHeight: 58,
    header: (flow) => (
      <div className="simple-entry-header">
        <SimpleAppHeader title="قيد بسيط" onBack={flow.pop} />
      </div>
    ),
    render: (flow) => <SimpleEntryPage flow={flow} initialToAccountId={toAccountId} />,
  };
}

function whatsappSettingsScreen(): FlowScreen {
  return {
    id: "whatsapp-settings",
    headerHeight: 0,
    render: (flow) => <WhatsAppSettingsPage flow={flow} />,
  };
}

function AppHeader({
  title,
  subtitle,
  onBack,
  onMenu,
  leadingTextActions,
  actions,
  className = "",
}: {
  title: string;
  subtitle: string;
  onBack?: () => void;
  onMenu?: () => void;
  leadingTextActions?: { label: string; testId?: string; onClick: () => void }[];
  className?: string;
  actions: { label: string; icon: IconComponent; badge?: string; onClick: () => void }[];
}) {
  return (
    <div className={`app-header ${className}`}>
      <button
        className="header-icon header-leading"
        onClick={onBack ?? onMenu}
        aria-label={onBack ? "رجوع" : "فتح القائمة"}
      >
        {onBack ? <ArrowRightIcon /> : <HamburgerMenuIcon />}
      </button>
      {leadingTextActions?.map((item) => (
        <button
          key={item.label}
          type="button"
          className="header-text-btn"
          data-testid={item.testId}
          onClick={item.onClick}
        >
          {item.label}
        </button>
      ))}
      <div className="header-brand">
        <span className="brand-mark" aria-hidden="true">
          <img
            src={APP_ICON_URL}
            alt=""
            className="app-brand-icon-img"
            draggable={false}
          />
        </span>
        <span className="header-copy">
          <strong>{title}</strong>
          {subtitle ? <small>{subtitle}</small> : null}
        </span>
      </div>
      <div className="header-actions">
        {actions.map((action) => (
          <button
            key={action.label}
            className="header-icon"
            onClick={action.onClick}
            aria-label={action.label}
          >
            <action.icon />
            {action.badge ? (
              <span className="notification-badge">
                {(() => {
                  const n = typeof action.badge === "number" ? action.badge : Number(action.badge);
                  return Number.isFinite(n) && n > 99 ? "99+" : action.badge;
                })()}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

function SimpleAppHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="app-header simple-app-header">
      <button className="header-icon" onClick={onBack} aria-label="رجوع">
        <ArrowRightIcon />
      </button>
      <strong>{title}</strong>
    </div>
  );
}

function TransferArrowsIcon() {
  return (
    <span className="transfer-arrows-icon" aria-hidden="true">
      <ArrowRightIcon />
      <ArrowLeftIcon />
    </span>
  );
}

function CartIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h8.8a1.5 1.5 0 0 0 1.45-1.15L21 7H6" />
    </svg>
  );
}

function PeopleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="3.5" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a3.5 3.5 0 0 1 0 6.74" />
    </svg>
  );
}

function ShopIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l1.5-5h15L21 9" />
      <path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0" />
      <path d="M5 10v10h14V10" />
      <path d="M9.5 20v-5h5v5" />
    </svg>
  );
}

function QrScanIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.2" />
      <rect x="14" y="3" width="7" height="7" rx="1.2" />
      <rect x="3" y="14" width="7" height="7" rx="1.2" />
      <path d="M14 14h3v3h-3zM19 14h2v2M14 20h3M19 19v2h2" />
    </svg>
  );
}

function GaugeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 14l4-4" />
      <path d="M4.6 18a9 9 0 1 1 14.8 0" />
    </svg>
  );
}

function TagPriceIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

function FactoryIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21V10l6 4V10l6 4V4h4v17H3z" />
      <path d="M7 18h2M12 18h2" />
    </svg>
  );
}

function HomeHeroBuildingArt() {
  return (
    <svg className="home-summary-art" viewBox="0 0 240 130" preserveAspectRatio="xMinYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="nasqoTowerSky" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#8ed0ff" stopOpacity="0.92" />
          <stop offset="45%" stopColor="#3b82f6" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="nasqoGlassLeft" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#0e4a86" />
          <stop offset="100%" stopColor="#1e78c8" />
        </linearGradient>
        <linearGradient id="nasqoGlassRight" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#0b5ca8" stopOpacity="0.72" />
        </linearGradient>
      </defs>
      <rect width="240" height="130" fill="url(#nasqoTowerSky)" />
      <polygon points="10,130 10,36 74,8 74,130" fill="url(#nasqoGlassLeft)" />
      <polygon points="74,8 134,42 134,130 74,130" fill="url(#nasqoGlassRight)" />
      <g stroke="#bae6fd" strokeOpacity="0.45" strokeWidth="1.2">
        <line x1="26" y1="29" x2="26" y2="130" />
        <line x1="42" y1="22" x2="42" y2="130" />
        <line x1="58" y1="15" x2="58" y2="130" />
        <line x1="90" y1="17" x2="90" y2="130" />
        <line x1="106" y1="26" x2="106" y2="130" />
        <line x1="120" y1="34" x2="120" y2="130" />
        <line x1="10" y1="54" x2="74" y2="27" />
        <line x1="10" y1="74" x2="74" y2="48" />
        <line x1="10" y1="94" x2="74" y2="69" />
        <line x1="10" y1="114" x2="74" y2="90" />
        <line x1="74" y1="27" x2="134" y2="57" />
        <line x1="74" y1="48" x2="134" y2="75" />
        <line x1="74" y1="69" x2="134" y2="93" />
        <line x1="74" y1="90" x2="134" y2="112" />
      </g>
    </svg>
  );
}

function DashboardPage({flow}:{flow:FlowControls}) {
  const ctx=useWorkspace(); ctx.flowRef.current=flow;
  if(!ctx.workspace) return <MobileScroll className="app-screen erp-home-scroll"><main className="erp-home" data-testid="dashboard-screen"><h1>نظرة اليوم</h1><div className="erp-home-kpis" aria-busy="true">{[1,2,3,4].map(i=><div className="exec-kpi-card erp-home-card erp-home-kpi" key={i}>جارٍ قراءة السجلات…</div>)}</div></main></MobileScroll>;
  const onAction=(id:HomeAction)=>{
    if(id==='sale'||id==='purchase')ctx.openInvoice(id==='sale'?'sales':'purchases');
    else if(id==='receipt'||id==='payment')ctx.openTransaction(undefined,undefined,id==='receipt'?'credit':'debit');
    else if(id==='journal')flow.push(simpleEntryScreen());
    void recordRecentAction(ctx.uid,id).catch(()=>ctx.showToast('تعذر حفظ ترتيب الإجراءات الأخيرة.'));
  };
  const onModule=(id:HomeModule)=>{
    if(id==='accounts')ctx.openChartOfAccounts();
    else if(id==='sales'||id==='purchases'||id==='customers'||id==='vendors') {
      const category=id==='customers'?'clients':id==='vendors'?'purchases':id;
      if(!ctx.categoryCurrencies[category]) {
        ctx.setCategoryCurrency(category,ctx.workspace?.userPreferences?.defaultCurrency??ctx.workspace!.defaultCurrency);
      }
      flow.push(purchasesScreen(category));
    } else if(id==='inventory')flow.push(inventoryReportScreen());
    else if(id==='cashboxes')ctx.openCashboxesReport();else ctx.openReportsHub();
  };
  return <SmartHome uid={ctx.uid} restoring={ctx.restoringLocalBackup} input={{workspace:ctx.workspace,accounts:ctx.accounts,ledger:ctx.ledger,inventory:ctx.inventory,cashboxes:ctx.cashboxes,warehouses:ctx.warehouses,currencies:ctx.currencies}} ready={!ctx.syncing} revision={[ctx.workspace,ctx.ledger,ctx.accounts,ctx.inventory,ctx.cashboxes]} onAction={onAction} onModule={onModule} onTarget={(target,scope)=>openHomeTarget(ctx,flow,target,scope)} onMore={ctx.openDrawer} onTheme={ctx.setThemeMode} onNotify={ctx.showToast}/>;
}
function openHomeTarget(ctx:LiveWorkspaceState,flow:FlowControls,target:HomeTarget,scope:HomeScope) {
  if(target.kind==='journal') {
    const doc=target.document;
    flow.push({id:`home-journal-${doc.id}`,headerHeight:58,header:f=><SimpleAppHeader title={`قيد يومية #${doc.number}`} onBack={f.pop}/>,render:()=> <MobileScroll className="app-screen"><main className="erp-home-detail" dir="rtl" data-testid="home-journal-detail"><h2>قيد يومية #{doc.number}</h2><p>{doc.date} · {doc.currency}</p><p>{doc.description}</p>{doc.lines.map((l,i)=><section className="erp-home-row" key={i}><span><strong>{l.accountName}</strong><small>مدين: {formatAmount(l.debit)} · دائن: {formatAmount(l.credit)} {doc.currency}</small></span></section>)}</main></MobileScroll>});
  } else if(target.kind==='warehouse')flow.push(inventoryReportScreen(target.id,undefined,scope.currency));
  else if(target.kind==='metric')flow.push(homeDetailScreen(target.metric,scope));
  else if(target.kind==='account'){ctx.setStatementCurrency(target.id,scope.currency);flow.push(supplierScreen(target.id));}
  else if(target.kind==='item'){
    const item=ctx.inventory.find(i=>i.id===target.id);
    if(item)flow.push(inventoryReportScreen(item.warehouseId,item.id,scope.currency));
    else ctx.showToast('لم يعد الصنف متاحًا. حدّث الرئيسية.');
  }else{
    const entry=ctx.ledger.find(e=>e.id===target.id&&!e.deleted);
    if(entry && (entry.kind==='invoice'||entry.kind==='return'))flow.push(cashInvoicePreviewScreen(entry.id));
    else if(entry)ctx.openTransaction(ctx.accounts.find(a=>a.id===entry.accountId),entry);
    else ctx.showToast('لم يعد المستند متاحًا؛ حدّث الرئيسية.');
  }
}
function homeDetailScreen(metric:HomeMetric,scope:HomeScope):FlowScreen {
  return {id:`home-detail-${metric}`,headerHeight:58,header:flow=><SimpleAppHeader title="تفاصيل المؤشر" onBack={flow.pop}/>,render:flow=><HomeDetailPage metric={metric} scope={scope} flow={flow}/>};
}
function HomeDetailPage({metric,scope,flow}:{metric:HomeMetric;scope:HomeScope;flow:FlowControls}) {
  const ctx=useWorkspace();ctx.flowRef.current=flow;
  const [data,setData]=useState<HomeDetail|null>(null),[error,setError]=useState(''),[limit,setLimit]=useState(60),[retry,setRetry]=useState(0);
  useEffect(()=>{let live=true;setError('');void fetchHomeDetail(ctx.uid,scope,metric).then(d=>{if(live)setData(d);}).catch(e=>{if(live)setError("تعذر قراءة تفاصيل المؤشر؛ " + arabicFeedback(e,"تحقّق من الاتصال وأعد المحاولة."));});return()=>{live=false;};},[ctx.uid,scope,metric,ctx.ledger,ctx.accounts,ctx.cashboxes,retry]);
  return <MobileScroll className="app-screen erp-home-scroll"><main className="erp-home-detail" dir="rtl" data-testid="home-detail"><h2>{data?.title??'قراءة التفاصيل…'}</h2><p>{scope.currency} · {scope.fromDate} – {scope.toDate}</p>{data&&<p data-testid="home-detail-total">الإجمالي: <b>{formatAmount(data.total??0)} {data.unit}</b> · {data.rows.length} سجل</p>}{error&&<p role="alert">{error}<button onClick={()=>setRetry(r=>r+1)}>إعادة المحاولة</button></p>}{data?.rows.slice(0,limit).map(row=><button key={row.id} className="erp-home-row" disabled={metric==='cash'} onClick={()=>openHomeTarget(ctx,flow,row.target,scope)}><span><strong>{row.title}</strong><small>{row.subtitle}</small></span><b>{row.amount!==undefined?formatAmount(row.amount):''} {row.currency}</b></button>)}{data&&!data.rows.length&&<p>لا توجد سجلات ضمن النطاق.</p>}{data&&limit<data.rows.length&&<button onClick={()=>setLimit(n=>n+60)}>عرض المزيد</button>}</main></MobileScroll>;
}

function WorkspaceToolsPage({ flow }: { flow: FlowControls }) {
  const keyboard = useKeyboard();
  const ctx = useWorkspace();
  const hybrid = useHybridPresentation();
  ctx.flowRef.current = flow;
  const defaultCurr = ctx.workspace?.defaultCurrency ?? "ريال";
  const [groupCurrencyMap, setGroupCurrencyMap] = useState<Record<number, string>>({});
  const [tileLayout, setTileLayout] = useState<HomeTileLayout>(() => readHomeTileLayout());
  const [tileEditMode, setTileEditMode] = useState(false);
  const [selectedTileId, setSelectedTileId] = useState<HomeTileId | null>(null);
  const [draggingTileId, setDraggingTileId] = useState<HomeTileId | null>(null);

  const longPressTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number; tileId: HomeTileId } | null>(null);
  const suppressNextClickRef = useRef(false);
  const didDragMoveRef = useRef(false);
  const lastSwapTargetRef = useRef<HomeTileId | null>(null);

  const tileLayoutRef = useRef<HomeTileLayout>(tileLayout);
  tileLayoutRef.current = tileLayout;

  const updateTileLayout = useCallback(
    (updater: (prev: HomeTileLayout) => HomeTileLayout) => {
      const next = updater(tileLayoutRef.current);
      tileLayoutRef.current = next;
      setTileLayout(next);
      writeHomeTileLayout(next);
      hybrid.syncUiPreferences({ homeTileLayout: next });
    },
    [hybrid],
  );

  useEffect(() => {
    if (!hybrid.isHybrid) return;
    const unsubPrefs = hybridBridge.onHostEvent<HybridUiPreferences>("uiPreferencesUpdated", (prefs) => {
      if (prefs?.homeTileLayout) {
        tileLayoutRef.current = prefs.homeTileLayout;
        writeHomeTileLayout(prefs.homeTileLayout);
        setTileLayout(prefs.homeTileLayout);
      }
    });
    const unsubCurr = hybridBridge.onHostEvent<{
      scope?: string;
      targetId?: string;
      currency?: string;
    }>("currencyChanged", (payload) => {
      if (!payload?.currency) return;
      if (payload.scope === "dashboard" && payload.targetId) {
        const numericId = Number(payload.targetId);
        if (Number.isFinite(numericId)) {
          setGroupCurrencyMap((prev) => ({ ...prev, [numericId]: payload.currency! }));
        }
      }
    });
    return () => {
      unsubPrefs();
      unsubCurr();
    };
  }, [hybrid.isHybrid]);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearLongPressTimer();
  }, [clearLongPressTimer]);

  useEffect(() => {
    if (!tileEditMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTileEditMode(false);
        setDraggingTileId(null);
        setSelectedTileId(null);
        writeHomeTileLayout(tileLayout);
        hybrid.syncUiPreferences({ homeTileLayout: tileLayout });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tileEditMode, tileLayout, hybrid]);

  const groupRows = useMemo(
    () =>
      computeAccountGroupsSummary(
        ctx.accountGroups,
        ctx.accounts,
        ctx.ledger,
        groupCurrencyMap,
        defaultCurr,
        { currencies: ctx.currencies, localCurrency: defaultCurr },
      ),
    [ctx.accountGroups, ctx.accounts, ctx.currencies, ctx.ledger, groupCurrencyMap, defaultCurr],
  );

  type HomeTileDef = {
    id: HomeTileId;
    label: string;
    icon: IconComponent;
    defaultTone: HomeTileTone;
    defaultGroup: "ops-blue" | "ops-amber" | "admin-blue" | "admin-amber";
    testId?: string;
    action: () => void;
  };

  const allTiles: HomeTileDef[] = [
    { id: "new-voucher", label: "سند جديد", icon: FilePlusIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openTransaction(); } },
    { id: "new-transfer", label: "حوالة جديدة", icon: PaperPlaneIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openTransferModal(); } },
    { id: "new-invoice", label: "فاتورة جديدة", icon: FileTextIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openInvoice(); } },
    { id: "new-return", label: "مردود جديد", icon: ReloadIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openVendorInvoice(ctx.accounts[0], "return"); } },
    { id: "simple-entry", label: "قيد بسيط", icon: MixIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); flow.push(simpleEntryScreen()); } },
    { id: "quote", label: "عرض سعر", icon: ReaderIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openVendorInvoice(ctx.accounts[0], "quote"); } },
    { id: "currency-exchange", label: "صرف عملات", icon: SwitchIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); flow.push(currencyScreen()); } },
    { id: "new-order", label: "طلبية جديدة", icon: BackpackIcon, defaultTone: "blue", defaultGroup: "ops-blue", action: () => { triggerHaptic("light"); ctx.openVendorInvoice(ctx.accounts[0], "order"); } },
    { id: "daily-journal", label: "الحركة اليومية", icon: ActivityLogIcon, defaultTone: "amber", defaultGroup: "ops-amber", action: () => { triggerHaptic("light"); flow.push(dailyJournalScreen()); } },
    { id: "cashboxes", label: "صناديق النقدية", icon: CardStackIcon, defaultTone: "amber", defaultGroup: "ops-amber", action: () => { triggerHaptic("light"); ctx.openCashboxesReport(); } },
    { id: "statement", label: "كشف حساب", icon: ReaderIcon, defaultTone: "amber", defaultGroup: "ops-amber", action: () => { triggerHaptic("light"); ctx.openAccountPicker(); } },
    { id: "currencies", label: "العملات", icon: CardStackIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); ctx.openCurrenciesManager(); } },
    { id: "account-groups", label: "دليل الحسابات", icon: LayersIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); ctx.openAccountGroups(); } },
    { id: "accounts", label: "الحسابات", icon: PeopleIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); ctx.openChartOfAccounts(); } },
    { id: "warehouses", label: "المخازن", icon: CubeIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); flow.push(warehousesScreen()); } },
    { id: "sales-dashboard", label: "لوحة المبيعات", icon: BarChartIcon, defaultTone: "blue", defaultGroup: "admin-blue", action: () => { triggerHaptic("light"); flow.push(analyticsDashboardScreen()); } },
    { id: "trial-balance", label: "ميزان المراجعة", icon: GaugeIcon, defaultTone: "amber", defaultGroup: "admin-amber", testId: "open-trial-balance-btn", action: () => { triggerHaptic("light"); ctx.openTrialBalance(); } },
    { id: "items", label: "ملف الأصناف", icon: TagPriceIcon, defaultTone: "amber", defaultGroup: "admin-amber", testId: "open-items-btn", action: () => { triggerHaptic("light"); flow.push(itemsScreen()); } },
    { id: "stock-movement", label: "حركة المخزون", icon: ActivityLogIcon, defaultTone: "amber", defaultGroup: "admin-amber", testId: "open-stock-movement-btn", action: () => { triggerHaptic("light"); flow.push(inventoryReportScreen()); } },
  ];

  const tileById = useMemo(() => {
    const map = new Map<HomeTileId, HomeTileDef>();
    for (const item of allTiles) map.set(item.id, item);
    return map;
  }, [allTiles]);

  const { pinnedIds, unpinnedIds } = useMemo(
    () => getVisibleOrderedHomeTiles(tileLayout),
    [tileLayout],
  );
  const pinnedSet = useMemo(() => new Set(tileLayout.pinned), [tileLayout.pinned]);
  const isCustomLayout = tileEditMode || !isDefaultHomeTileLayout(tileLayout);
  const selectedTile = selectedTileId ? tileById.get(selectedTileId) ?? null : null;

  const handleTilePointerDown = (tileId: HomeTileId, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-tile-corner-action="true"]')) return;

    pointerStartRef.current = { x: e.clientX, y: e.clientY, tileId };
    didDragMoveRef.current = false;
    lastSwapTargetRef.current = null;

    if (tileEditMode) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events without capture support
      }
      return;
    }

    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      suppressNextClickRef.current = true;
      triggerHaptic("pin");
      setTileEditMode(true);
      setSelectedTileId(tileId);
      ctx.showToast("وضع تحرير البطائق — اسحب للترتيب أو ثبّت المفضلة ثم اضغط تثبيت");
    }, 450);
  };

  const handleTilePointerMove = (tileId: HomeTileId, e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = pointerStartRef.current;
    if (!start || start.tileId !== tileId) return;
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);

    if (!tileEditMode) {
      if (dist > 10) {
        clearLongPressTimer();
        pointerStartRef.current = null;
      }
      return;
    }

    if (dist > 8) {
      didDragMoveRef.current = true;
      if (draggingTileId !== tileId) {
        setDraggingTileId(tileId);
        setSelectedTileId(tileId);
      }
      if (typeof document.elementsFromPoint === "function") {
        const els = document.elementsFromPoint(e.clientX, e.clientY);
        for (const el of els) {
          const tileEl = (el as HTMLElement).closest?.("[data-home-tile-id]") as HTMLElement | null;
          const overId = tileEl?.dataset.homeTileId as HomeTileId | undefined;
          if (overId && overId !== tileId) {
            if (lastSwapTargetRef.current !== overId) {
              lastSwapTargetRef.current = overId;
              triggerHaptic("light");
              updateTileLayout((prev) => moveHomeTile(prev, tileId, overId));
            }
            break;
          }
        }
      }
    }
  };

  const handleTilePointerEnd = (tileId: HomeTileId, e: ReactPointerEvent<HTMLButtonElement>) => {
    clearLongPressTimer();
    if (tileEditMode) {
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
      if (didDragMoveRef.current) {
        suppressNextClickRef.current = true;
      }
      if (draggingTileId === tileId) {
        setDraggingTileId(null);
      }
    }
    pointerStartRef.current = null;
    lastSwapTargetRef.current = null;
  };

  const finishTileEditMode = () => {
    clearLongPressTimer();
    writeHomeTileLayout(tileLayoutRef.current);
    hybrid.syncUiPreferences({ homeTileLayout: tileLayoutRef.current });
    setTileEditMode(false);
    setDraggingTileId(null);
    setSelectedTileId(null);
    triggerHaptic("success");
    ctx.showToast("تم تثبيت ترتيب البطائق بنجاح");
  };

  const resetTileLayoutToDefault = () => {
    triggerHaptic("light");
    updateTileLayout(() => DEFAULT_HOME_TILE_LAYOUT);
    setSelectedTileId(null);
    ctx.showToast("تمت استعادة الترتيب الافتراضي للبطائق");
  };

  const renderTileButton = (item: HomeTileDef) => {
    const effectiveTone = tileLayout.toneOverrides[item.id] ?? item.defaultTone;
    const isPinned = pinnedSet.has(item.id);
    const isSelected = tileEditMode && selectedTileId === item.id;
    const isDragging = tileEditMode && draggingTileId === item.id;
    const canHide = true;

    return (
      <button
        key={item.id}
        type="button"
        data-testid={item.testId ?? `home-tile-${item.id}`}
        data-home-tile-id={item.id}
        data-scroll-drag={tileEditMode ? "ignore" : undefined}
        className={`smart-tile ${effectiveTone}${tileEditMode ? " editing" : ""}${isSelected ? " selected" : ""}${isDragging ? " dragging" : ""}${isPinned ? " pinned" : ""}`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => handleTilePointerDown(item.id, e)}
        onPointerMove={(e) => handleTilePointerMove(item.id, e)}
        onPointerUp={(e) => handleTilePointerEnd(item.id, e)}
        onPointerCancel={(e) => handleTilePointerEnd(item.id, e)}
        onPointerLeave={() => {
          if (!tileEditMode) clearLongPressTimer();
        }}
        onClick={(e) => {
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.closest('[data-tile-corner-action="true"]')) return;
          if (suppressNextClickRef.current) {
            suppressNextClickRef.current = false;
            return;
          }
          if (tileEditMode) {
            triggerHaptic("light");
            setSelectedTileId(item.id);
            return;
          }
          item.action();
        }}
      >
        {tileEditMode ? (
          <>
            <span
              role="button"
              tabIndex={0}
              data-tile-corner-action="true"
              data-testid={`tile-pin-${item.id}`}
              className={`smart-tile-corner-btn pin${isPinned ? " active" : ""}`}
              aria-label={isPinned ? `إلغاء تثبيت ${item.label}` : `تثبيت ${item.label} بالأعلى`}
              onClick={(ev) => {
                ev.stopPropagation();
                triggerHaptic("light");
                setSelectedTileId(item.id);
                updateTileLayout((prev) => togglePinHomeTile(prev, item.id));
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Enter" || ev.key === " ") {
                  ev.preventDefault();
                  ev.stopPropagation();
                  updateTileLayout((prev) => togglePinHomeTile(prev, item.id));
                }
              }}
            >
              {isPinned ? <DrawingPinFilledIcon /> : <DrawingPinIcon />}
            </span>
            {canHide ? (
              <span
                role="button"
                tabIndex={0}
                data-tile-corner-action="true"
                data-testid={`tile-hide-${item.id}`}
                className="smart-tile-corner-btn hide"
                aria-label={`إخفاء ${item.label}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  triggerHaptic("light");
                  if (selectedTileId === item.id) setSelectedTileId(null);
                  updateTileLayout((prev) => toggleHideHomeTile(prev, item.id));
                }}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    ev.stopPropagation();
                    updateTileLayout((prev) => toggleHideHomeTile(prev, item.id));
                  }
                }}
              >
                <Cross2Icon />
              </span>
            ) : null}
          </>
        ) : isPinned ? (
          <span className="smart-tile-pin-mark" aria-label="بطاقة مثبّتة" title="مثبّتة">
            <DrawingPinFilledIcon />
          </span>
        ) : null}

        <span className="smart-tile-icon" aria-hidden="true">
          <item.icon />
        </span>
        <span className="smart-tile-label">{item.label}</span>
      </button>
    );
  };

  const launchUserAction = (action: QuickAction) => {
    keyboard.hide();
    void recordRecentAction(ctx.uid,action).catch(() => ctx.showToast("تعذر حفظ قائمة الإجراءات الأخيرة."));
    if(action === "sale" || action === "purchase") ctx.openInvoice(action === "sale" ? "sales" : "purchases");
    else if(action === "receipt" || action === "payment") ctx.openTransaction(undefined,undefined,action === "receipt" ? "credit" : "debit");
    else if(action === "journal") flow.push(simpleEntryScreen());
    else if(action === "inventory") flow.push(inventoryReportScreen());
    else if(action === "accounts") ctx.openChartOfAccounts();
    else ctx.openBackupModal();
  };
  const defaultOpsBlue = allTiles.filter((t) => t.defaultGroup === "ops-blue");
  const defaultOpsAmber = allTiles.filter((t) => t.defaultGroup === "ops-amber");
  const defaultAdminBlue = allTiles.filter((t) => t.defaultGroup === "admin-blue");
  const defaultAdminAmber = allTiles.filter((t) => t.defaultGroup === "admin-amber");
  const hiddenTiles = tileLayout.hidden
    .map((id) => tileById.get(id))
    .filter((t): t is HomeTileDef => Boolean(t));

  return (
    <>
      <MobileScroll className="app-screen dashboard-scroll smart-workbench-scroll">
        <main
          className={`dashboard-page page-with-footer smart-home-workbench${isCustomLayout ? " custom-tile-layout" : ""}${tileEditMode ? " is-editing-tiles" : ""}`}
          data-testid="workspace-tools-screen"
        >
          {ctx.workspace?.userPreferences && <section className="user-action-shortcuts" data-testid="user-action-shortcuts">
            <strong>المفضلة</strong>{ctx.workspace.userPreferences.favoriteActions.map(a=><button key={a} onClick={()=>launchUserAction(a)}>{ACTION_LABELS[a]}</button>)}
            {!!ctx.workspace.userPreferences.recentActions.length && <><strong>استخدمت مؤخرًا</strong>{ctx.workspace.userPreferences.recentActions.map(a=><button key={`recent-${a}`} onClick={()=>launchUserAction(a)}>{ACTION_LABELS[a]}</button>)}</>}
          </section>}
          <section className="user-action-shortcuts" data-testid="inventory-tools-strip" aria-label="وحدات الأصناف والمخازن">
            <strong>الأصناف والمخازن</strong>
            <button type="button" onClick={() => flow.push(itemsScreen())}>ملف الأصناف</button>
            <button type="button" onClick={() => flow.push(warehousesScreen())}>المخازن</button>
            <button type="button" onClick={() => flow.push(warehouseBalancesScreen())}>أرصدة المخزون</button>
            <button type="button" onClick={() => flow.push(inventoryReportScreen())}>حركة المخزون</button>
            <button type="button" onClick={() => flow.push(inventoryTransfersScreen())}>التحويلات المخزنية</button>
            <button type="button" onClick={() => flow.push(inventoryReconciliationScreen())}>الجرد والتسويات</button>
            <button type="button" onClick={() => flow.push(inventoryValuationScreen())}>تقييم المخزون</button>
          </section>
          <section className="user-action-shortcuts" data-testid="file-engine-tools-strip" aria-label="مركز الملفات والمشاركة والطباعة">
            <strong>الملفات والمشاركة</strong>
            <button type="button" data-testid="tools-open-file-center" onClick={() => ctx.openFileCenter("exports")}>مركز الملفات والمشاركة</button>
            <button type="button" onClick={() => ctx.openFileCenter("incoming")}>الملفات الواردة</button>
            <button type="button" onClick={() => ctx.openFileCenter("storage")}>وجهات التخزين وUSB</button>
          </section>
          {/* Right / Primary Quick Operations Column */}
          {!isCustomLayout ? (
            <aside className="smart-panel smart-panel-ops" aria-label="العمليات والتقارير">
              <div className="smart-btn-grid">
                {defaultOpsBlue.map((item) => renderTileButton(item))}
              </div>
              <div className="smart-btn-grid">
                {defaultOpsAmber.map((item) => renderTileButton(item))}
              </div>
            </aside>
          ) : (
            <aside className="smart-panel smart-panel-unified" aria-label="بطائق الواجهة الرئيسية">
              {pinnedIds.length > 0 ? (
                <div className="smart-pinned-section" data-testid="home-pinned-tiles">
                  <div className="smart-section-label">
                    <DrawingPinFilledIcon />
                    <span>البطائق المثبّتة</span>
                  </div>
                  <div className="smart-btn-grid">
                    {pinnedIds
                      .map((id) => tileById.get(id))
                      .filter((t): t is HomeTileDef => Boolean(t))
                      .map((item) => renderTileButton(item))}
                  </div>
                </div>
              ) : null}

              {unpinnedIds.length > 0 ? (
                <div className="smart-unpinned-section">
                  {pinnedIds.length > 0 ? (
                    <div className="smart-section-label muted">
                      <span>باقي البطائق</span>
                    </div>
                  ) : null}
                  <div className="smart-btn-grid">
                    {unpinnedIds
                      .map((id) => tileById.get(id))
                      .filter((t): t is HomeTileDef => Boolean(t))
                      .map((item) => renderTileButton(item))}
                  </div>
                </div>
              ) : null}

              {tileEditMode && hiddenTiles.length > 0 ? (
                <div className="smart-hidden-tray" data-testid="home-hidden-tiles-tray">
                  <div className="smart-section-label muted">
                    <span>بطائق مخفية — اضغط لإعادتها</span>
                  </div>
                  <div className="smart-hidden-chips">
                    {hiddenTiles.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="smart-hidden-chip"
                        data-testid={`tile-restore-${item.id}`}
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => toggleHideHomeTile(prev, item.id));
                        }}
                      >
                        <PlusIcon />
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </aside>
          )}

          {/* Center Live Account Groups Grid */}
          <section className="smart-center-stage" aria-label="مجموعات الحسابات والأرصدة">
            <header className="smart-brand-plaque" data-testid="home-brand-plaque">
              <span className="smart-brand-emblem" aria-hidden="true">
                {ctx.extendedSettings.logoDataUrl ? (
                  <img
                    src={ctx.extendedSettings.logoDataUrl}
                    alt=""
                    className="smart-brand-logo-img"
                    draggable={false}
                  />
                ) : (
                  <img
                    src={APP_ICON_URL}
                    alt=""
                    className="smart-brand-logo-img app-brand-icon-img"
                    draggable={false}
                  />
                )}
              </span>
              <div className="smart-brand-copy">
                <strong>
                  {!ctx.workspace?.companyName || ctx.workspace.companyName === "نسقو برو ERP"
                    ? "نسقو برو"
                    : ctx.workspace.companyName}
                </strong>
                <small>إدارة الحسابات والمبيعات والمخزون</small>
              </div>
              <button
                type="button"
                className="smart-brand-qr"
                onClick={ctx.openQrScanner}
                aria-label="مسح رمز QR"
                data-testid="home-qr-scanner-btn"
              >
                <QrScanIcon />
              </button>
            </header>

            {tileEditMode ? (
              <div className="smart-edit-bar" role="region" aria-label="أدوات تحرير وتثبيت البطائق" data-testid="home-tiles-edit-bar">
                <div className="smart-edit-bar-top">
                  <div className="smart-edit-bar-title">
                    <DrawingPinFilledIcon />
                    <div>
                      <strong>تحرير البطائق</strong>
                      <small>اسحب البطاقة لتغيير مكانها أو اضغط الدبوس للتثبيت</small>
                    </div>
                  </div>
                  <div className="smart-edit-bar-actions">
                    <button
                      type="button"
                      className="smart-edit-btn secondary"
                      data-testid="home-tiles-reset-btn"
                      onClick={resetTileLayoutToDefault}
                    >
                      <ResetIcon />
                      <span>افتراضي</span>
                    </button>
                    <button
                      type="button"
                      className="smart-edit-btn primary"
                      data-testid="home-tiles-save-btn"
                      onClick={finishTileEditMode}
                    >
                      <CheckIcon />
                      <span>تثبيت</span>
                    </button>
                  </div>
                </div>

                {selectedTile ? (
                  <div className="smart-edit-selected-strip" data-testid="home-tiles-selected-controls">
                    <span className="smart-edit-selected-name">{selectedTile.label}</span>
                    <div className="smart-edit-selected-btns">
                      <button
                        type="button"
                        className={pinnedSet.has(selectedTile.id) ? "active" : ""}
                        data-testid="selected-tile-pin-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => togglePinHomeTile(prev, selectedTile.id));
                        }}
                      >
                        {pinnedSet.has(selectedTile.id) ? <DrawingPinFilledIcon /> : <DrawingPinIcon />}
                        <span>{pinnedSet.has(selectedTile.id) ? "مثبّتة" : "تثبيت بالأعلى"}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="تقديم البطاقة"
                        data-testid="selected-tile-prev-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => stepHomeTile(prev, selectedTile.id, -1));
                        }}
                      >
                        <ArrowRightIcon />
                      </button>
                      <button
                        type="button"
                        aria-label="تأخير البطاقة"
                        data-testid="selected-tile-next-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) => stepHomeTile(prev, selectedTile.id, 1));
                        }}
                      >
                        <ArrowLeftIcon />
                      </button>
                      <button
                        type="button"
                        data-testid="selected-tile-tone-btn"
                        onClick={() => {
                          triggerHaptic("light");
                          updateTileLayout((prev) =>
                            toggleToneHomeTile(prev, selectedTile.id, selectedTile.defaultTone),
                          );
                        }}
                      >
                        <span>تبديل اللون</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {ctx.syncError || groupRows.length > 0 || ctx.accounts.length > 0 ? (
              <div className="smart-groups-table-wrap" data-testid="account-groups-table">
                {ctx.syncError ? (
                  <div className="workspace-sync-error" role="alert" data-testid="workspace-sync-error">
                    <strong>تعذر تحميل البيانات</strong>
                    <p>{ctx.syncError}</p>
                    <button
                      type="button"
                      className="smart-tile blue"
                      data-testid="workspace-retry-sync-btn"
                      disabled={ctx.retryingSync}
                      onClick={() => void ctx.retrySync()}
                    >
                      {ctx.retryingSync ? "جارٍ إعادة المحاولة..." : "إعادة المحاولة"}
                    </button>
                  </div>
                ) : (
                  <table className="smart-groups-table">
                    <thead>
                      <tr>
                        <th scope="col">الرقم</th>
                        <th scope="col">الاسم</th>
                        <th scope="col">الرصيد</th>
                        <th scope="col">العملة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupRows.map((row) => {
                        const isNeg = row.netDebitMinusCredit < -0.005;
                        const isPos = row.netDebitMinusCredit > 0.005;
                        const isPurchases = row.legacyId === 2 || row.category === "purchases";
                        return (
                          <tr
                            key={row.id}
                            data-testid={`group-row-${row.legacyId}`}
                            className={isPurchases ? "metric-card-purchases" : undefined}
                          >
                            <td className="smart-col-num">
                              <bdi>{row.legacyId}</bdi>
                            </td>
                            <td className="smart-col-name">
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic("light");
                                  flow.push(purchasesScreen(row.category, row.id, row.name));
                                }}
                              >
                                <span>{row.name}</span>
                                <small>{row.accountCount} حساب</small>
                              </button>
                            </td>
                            <td className={`smart-col-bal ${isNeg ? "neg" : isPos ? "pos" : "zero"}`}>
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic("light");
                                  flow.push(purchasesScreen(row.category, row.id, row.name));
                                }}
                              >
                                {isAllCurrenciesMode(row.currency) && row.currencyBreakdown && row.currencyBreakdown.length > 1 ? (
                                  <small style={{ display: "grid", gap: 2 }}>
                                    {row.currencyBreakdown.map((b) => (
                                      <bdi key={b.currency}>{formatSignedSmartBalance(b.netDebitMinusCredit)} {b.currency}</bdi>
                                    ))}
                                  </small>
                                ) : (
                                  <strong>
                                    <bdi>{formatSignedSmartBalance(row.netDebitMinusCredit)}</bdi>
                                  </strong>
                                )}
                              </button>
                            </td>
                            <td className="smart-col-curr">
                              <select
                                aria-label={`عملة ${row.name}`}
                                data-testid={`group-currency-select-${row.legacyId}`}
                                value={row.currency}
                                onChange={(e) => {
                                  const nextCurrency = e.target.value;
                                  setGroupCurrencyMap((prev) => ({
                                    ...prev,
                                    [row.id]: nextCurrency,
                                  }));
                                  hybrid.notifyCurrencyChanged("dashboard", nextCurrency, String(row.id));
                                }}
                              >
                                {ctx.currencyCodes.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                                <option value="الكل">الكل (بدون مصارفة)</option>
                                <option value={localReconciliationLabel(defaultCurr)}>{localReconciliationLabel(defaultCurr)}</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            ) : null}
          </section>

          {/* Left Administration & Analytics Column */}
          {!isCustomLayout ? (
            <aside className="smart-panel smart-panel-admin" aria-label="الإدارة والتقارير">
              <div className="smart-btn-grid">
                {defaultAdminBlue.map((item) => renderTileButton(item))}
              </div>
              <div className="smart-btn-grid">
                {defaultAdminAmber.map((item) => renderTileButton(item))}
              </div>
            </aside>
          ) : null}
        </main>
      </MobileScroll>
    </>
  );
}

function PurchasesPage({
  flow,
  category,
  groupId,
}: {
  flow: FlowControls;
  category: AccountCategory;
  groupId?: number;
}) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [fromDate, setFromDate] = useWorkspaceUiState(`purchases:${category}:${groupId ?? "all"}:fromDate`, "");
  const [toDate, setToDate] = useWorkspaceUiState(`purchases:${category}:${groupId ?? "all"}:toDate`, "");
  const [sortDirection, setSortDirection] = useWorkspaceUiState(`purchases:${category}:${groupId ?? "all"}:sortDirection`, "تنازلي");
  const [sortBy, setSortBy] = useWorkspaceUiState(`purchases:${category}:${groupId ?? "all"}:sortBy`, "date");
  const currencyFilter = ctx.categoryCurrencies[category] ?? ctx.workspace?.defaultCurrency ?? "ريال";
  const [byCurrency, setByCurrency] = useWorkspaceUiState(`purchases:${category}:${groupId ?? "all"}:byCurrency`, false);
  const [searchState, setSearchState] = useWorkspaceUiState(`purchases:${category}:${groupId ?? "all"}:searchState`, () => createInitialSearchState());
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  useBackLayer(createMenuOpen, () => { setCreateMenuOpen(false); return true; });
  const [operationVendor, setOperationVendor] = useState<AccountRecord | null>(null);
  useBackLayer(Boolean(operationVendor), () => { setOperationVendor(null); return true; });
  const keyboard = useKeyboard();
  const { screenRef } = useScreenPortal();
  const searchQuery = searchState.query;
  const [visibleLimit, setVisibleLimit] = useState(60);
  useEffect(() => {
    if (import.meta.env.VITE_NASQO_HYBRID !== "1") return;
    const toggle = () => {
      setSearchState((prev) => onTogglePanel(prev, "filters"));
      screenRef.current?.querySelector(".mobile-scroll")?.scrollTo({ top: 0 });
    };
    window.addEventListener("nasqo:toggle-purchases-filters", toggle);
    return () => window.removeEventListener("nasqo:toggle-purchases-filters", toggle);
  }, [screenRef, setSearchState]);
  useEffect(() => {
    setVisibleLimit(60);
  }, [category, groupId, fromDate, toDate, sortBy, sortDirection, currencyFilter, byCurrency, searchQuery]);

  const createActions: { label: string; action: () => void }[] =
    import.meta.env.VITE_NASQO_HYBRID === "1"
      ? [
          { label: "سند جديد", action: () => ctx.openTransaction() },
          { label: "حوالة جديدة", action: () => ctx.openTransferModal() },
          { label: "قيد بسيط", action: () => flow.push(simpleEntryScreen()) },
          { label: "صرف عملات", action: () => flow.push(currencyScreen()) },
          {
            label: "عرض سعر",
            action: () => ctx.openVendorInvoice(ctx.accounts[0], "quote"),
          },
          {
            label: "طلبية جديدة",
            action: () => ctx.openVendorInvoice(ctx.accounts[0], "order"),
          },
          { label: "حساب جديد", action: () => ctx.openAccountCreate("extended", category) },
        ]
      : [
          { label: "حساب جديد", action: () => ctx.openAccountCreate("extended", category) },
          { label: "سند جديد", action: () => ctx.openTransaction() },
          { label: "حوالة جديدة", action: () => ctx.openTransferModal() },
          { label: "فاتورة جديدة", action: ctx.openInvoice },
          { label: "قيد بسيط", action: () => flow.push(simpleEntryScreen()) },
          { label: "صرف عملات", action: () => flow.push(currencyScreen()) },
          {
            label: "عرض سعر",
            action: () => ctx.openVendorInvoice(ctx.accounts[0], "quote"),
          },
          {
            label: "طلبية جديدة",
            action: () => ctx.openVendorInvoice(ctx.accounts[0], "order"),
          },
        ];
  const runCreateAction = (action: () => void) => {
    keyboard.hide();
    setCreateMenuOpen(false);
    action();
  };
  const openVendorMenu = (vendor: AccountRecord) => {
    keyboard.hide();
    setCreateMenuOpen(false);
    setOperationVendor(vendor);
  };
  const contextActions = operationVendor
    ? [
        { label: "فاتورة جديدة", action: () => ctx.openVendorInvoice(operationVendor) },
        { label: "مردود جديد", action: () => ctx.openVendorInvoice(operationVendor, "return") },
        { label: "سند جديد", action: () => ctx.openTransaction(operationVendor) },
        { label: "حوالة جديدة", action: () => ctx.openTransferModal(operationVendor.id) },
        { label: "قيد بسيط", action: () => flow.push(simpleEntryScreen(operationVendor.id)) },
        { label: "صرف عملات", action: () => flow.push(currencyScreen(operationVendor.id)) },
        { label: "عرض سعر", action: () => ctx.openVendorInvoice(operationVendor, "quote") },
        { label: "طلبية جديدة", action: () => ctx.openVendorInvoice(operationVendor, "order") },
      ]
    : [];

  const portal = screenRef.current?.querySelector(".nasqo-app");
  const periodLedger = useMemo(() => {
    if (!fromDate && !toDate) return ctx.ledger;
    return ctx.ledger.filter((e) => isWithinDateRange(e.entryDate, fromDate, toDate));
  }, [ctx.ledger, fromDate, toDate]);
  const lastDateByAccount = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of periodLedger) {
      if (e.deleted || !e.entryDate) continue;
      const curA = map.get(e.accountId);
      if (!curA || e.entryDate > curA) map.set(e.accountId, e.entryDate);
      if (e.counterpartAccountId) {
        const curB = map.get(e.counterpartAccountId);
        if (!curB || e.entryDate > curB) map.set(e.counterpartAccountId, e.entryDate);
      }
    }
    return map;
  }, [periodLedger]);
  const ledgerByAccount = useMemo(() => {
    const map = new Map<string, LedgerEntryRecord[]>();
    for (const e of periodLedger) {
      const seen = new Set<string>();
      const push = (id?: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const list = map.get(id);
        if (list) list.push(e);
        else map.set(id, [e]);
      };
      push(e.accountId);
      push(e.counterpartAccountId);
      if (e.journalLines?.length) {
        for (const l of e.journalLines) push(l.accountId);
      }
    }
    return map;
  }, [periodLedger]);
  const defaultCatCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const categoryBaseAccounts = useMemo(
    () =>
      ctx.accounts.filter(
        (a) =>
          !a.note?.startsWith("nasqo:system:") &&
          (groupId !== undefined ? a.groupId === groupId : a.category === category),
      ),
    [category, ctx.accounts, groupId],
  );
  const categoryCurrencyChoices = useMemo(
    () => collectDistinctCurrencies(categoryBaseAccounts, periodLedger, ctx.currencies, defaultCatCurrency),
    [categoryBaseAccounts, ctx.currencies, defaultCatCurrency, periodLedger],
  );
  const categoryUnresolvedTotals = useMemo(() => {
    const accIds = new Set(categoryBaseAccounts.map((a) => a.id));
    return collectUnresolvedCurrencyTotals(
      periodLedger.filter((e) => accIds.has(e.accountId) || (e.counterpartAccountId && accIds.has(e.counterpartAccountId))),
    );
  }, [categoryBaseAccounts, periodLedger]);
  const shopLedgerByAccount = useMemo(() => {
    const map = new Map<string, LedgerEntryRecord[]>();
    for (const e of periodLedger) {
      const seen = new Set<string>();
      const push = (id?: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const list = map.get(id);
        if (list) list.push(e);
        else map.set(id, [e]);
      };
      push(e.accountId);
      push(e.counterpartAccountId);
      if (e.journalLines?.length) {
        for (const l of e.journalLines) push(l.accountId);
      }
    }
    return map;
  }, [periodLedger]);

  const activeCurrencyParam = isAllCurrenciesMode(currencyFilter) ? undefined : currencyFilter;
  const activeReportCurrency = isAllCurrenciesMode(currencyFilter) ? "الكل" : currencyFilter;
  const accountsWithCurrencyEntry = useMemo(() => {
    if (!activeCurrencyParam || isLocalReconciliationMode(activeCurrencyParam)) return null;
    const set = new Set<string>();
    for (const e of periodLedger) {
      if (!e.deleted && e.currency === activeCurrencyParam) {
        set.add(e.accountId);
        if (e.counterpartAccountId) set.add(e.counterpartAccountId);
      }
    }
    return set;
  }, [activeCurrencyParam, periodLedger]);
  const categoryAccounts = categoryBaseAccounts.filter(
    (a) =>
      (!byCurrency ||
        !activeCurrencyParam ||
        isLocalReconciliationMode(activeCurrencyParam) ||
        a.currency === activeCurrencyParam ||
        Boolean(accountsWithCurrencyEntry?.has(a.id))) &&
      (!(fromDate || toDate) || lastDateByAccount.has(a.id)),
  );
  const searchedAccounts = useMemo(() => {
    const q = normalizeArabicSearch(searchQuery);
    if (!q) return categoryAccounts;
    return categoryAccounts.filter((a) => {
      const lastDt = lastDateByAccount.get(a.id) ?? "";
      return matchesArabicSearch(
        `${a.codeNumber} ${a.name} ${a.phone} ${a.note ?? ""} ${lastDt} ${buildDateSearchTokens(lastDt)}`,
        q,
      );
    });
  }, [categoryAccounts, searchQuery, lastDateByAccount]);
  const orderedVendors =
    sortBy === "name"
      ? [...searchedAccounts].sort((a, b) => ARABIC_PROTOTYPE_COLLATOR.compare(a.name, b.name))
      : [...searchedAccounts];
  const visibleVendors = sortDirection === "تنازلي" ? orderedVendors : orderedVendors.reverse();
  const renderedVendors = visibleVendors.slice(0, visibleLimit);

  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFiltersCount = countActiveFilters(
    { fromDate, toDate, sortBy, sortDirection, byCurrency },
    { fromDate: "", toDate: "", sortBy: "date", sortDirection: "تنازلي", byCurrency: false },
  );

  useReportSource(`accounts:${category}:${groupId??"all"}`,(all)=>{
    const effectiveCur = all ? "الكل" : activeReportCurrency;
    const reportOpts = {
      currency: effectiveCur,
      showPreviousBalance: true,
      currencies: ctx.currencies,
      localCurrency: defaultCatCurrency,
      allowReconciliation: true,
    };
    const rows=visibleVendors.flatMap(a=>{const report=buildStatementReport(a,periodLedger,reportOpts,all);return report.totals.map(t=>({id:a.id+":"+t.currency,currency:t.currency,cells:[a.codeNumber,a.name,a.phone,t.debit,t.credit,t.balance,t.currency]}));});
    const totals=Object.values(rows.reduce((out,row)=>{const t=out[row.currency]??={currency:row.currency,debit:0,credit:0,balance:0};t.debit+=Number(row.cells[3]);t.credit+=Number(row.cells[4]);t.balance=Math.abs(t.credit-t.debit);return out;},{} as Record<string,{currency:string;debit:number;credit:number;balance:number}>));
    return {
      kind:"accounts",
      title:categoryTitle(category),
      scope:{from:fromDate,to:toDate,search:searchQuery,currency:effectiveCur},
      columns:["الرقم","الحساب","الهاتف","عليه","له","الرصيد","العملة"],
      rows,
      totals,
      ...(categoryUnresolvedTotals.length > 0 ? { unresolvedTotals: categoryUnresolvedTotals } : {}),
    };
  });
  return (
    <div className="purchases-layout">
      <UnifiedSearchFilterBar
        testId="purchases-search-bar"
        inputTestId="purchases-search-input"
        ariaLabel="بحث في قائمة الحسابات"
        placeholder="ابحث بالاسم أو الرقم أو الهاتف أو التاريخ..."
        query={searchQuery}
        matchedCount={visibleVendors.length}
        totalCount={categoryAccounts.length}
        unitLabel="حساب"
        isFocused={searchState.isFocused}
        onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
        onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
        onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
        onClear={() => setSearchState((prev) => onSearchClear(prev))}
        onExitSearch={() => setSearchState(onSearchExit())}
        panelToggles={[
          {
            id: "filters",
            label: "الفلاتر والتاريخ",
            activeCount: activeFiltersCount,
            expanded: searchState.activePanel === "filters",
            testId: "purchases-toggle-filters",
            onClick: () => setSearchState((prev) => onTogglePanel(prev, "filters")),
          },
        ]}
        compactSummary={
          <div className="nasqo-summary-inline">
            <span>{currencyFilter === "الكل" ? "جميع العملات" : currencyFilter}</span>
            {dateRangeLabel ? (
              <span>
                {" "}
                · <bdi>{dateRangeLabel}</bdi>
              </span>
            ) : null}
            <span> · <b><bdi>{visibleVendors.length}</bdi></b> حساب</span>
          </div>
        }
        expandedPanel={
          searchState.activePanel === "filters" ? (
            <section className="purchases-filter-panel nasqo-inline-filter-card" data-testid="purchases-filter-panel">
              <DateRangeFields
                fromDate={fromDate}
                toDate={toDate}
                onFromDateChange={setFromDate}
                onToDateChange={setToDate}
                fromTestId="purchases-from-date"
                toTestId="purchases-to-date"
                clearTestId="purchases-clear-dates"
              />
              <div className="purchases-sort-row">
                <select
                  aria-label="ترتيب المشتريات"
                  value={sortBy}
                  onChange={(event) => setSortBy(event.target.value)}
                >
                  <option value="date">ترتيب حسب التاريخ</option>
                  <option value="name">ترتيب حسب الاسم</option>
                </select>
                <div>
                  {["تصاعدي", "تنازلي"].map((item) => (
                    <button
                      key={item}
                      aria-pressed={sortDirection === item}
                      onClick={() => setSortDirection(item)}
                    >
                      <span className="period-radio-mark" />
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              <div className="purchases-currency-row">
                <span>العملة</span>
                <select
                  aria-label="عملة المشتريات"
                  data-testid="purchases-currency-select"
                  value={currencyFilter}
                  onChange={(e) => ctx.setCategoryCurrency(category, e.target.value)}
                >
                  <option value="الكل">جميع العملات بدون مصارفة</option>
                  <option value={localReconciliationLabel(defaultCatCurrency)}>{localReconciliationLabel(defaultCatCurrency)}</option>
                  {categoryCurrencyChoices.allSelectable.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={byCurrency}
                    onChange={(event) => setByCurrency(event.target.checked)}
                  />
                  حسابات العملة فقط
                </label>
              </div>
            </section>
          ) : null
        }
      />
      <MobileScroll className="app-screen purchases-list-scroll">
        <main className="purchases-page page-with-footer" data-testid="purchases-screen">
          {categoryUnresolvedTotals.length > 0 ? (
            <div className="nasqo-currency-alert" role="status" data-testid="purchases-unresolved-banner" style={{ margin: "0 0 10px", padding: "8px 12px", borderRadius: 10, background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b", fontSize: 12 }}>
              <strong>تنبيه عملات تاريخية غير معرّفة:</strong>{" "}
              {categoryUnresolvedTotals.map((u) => `${u.currency} (${u.count} حركة)`).join(" · ")} — معزولة عن الأرصدة المرحّلة دون تحويلها تلقائيًا.
            </div>
          ) : null}
          {visibleVendors.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty">
                {searchQuery.trim()
                  ? `لا توجد حسابات مطابقة لـ «${searchQuery.trim()}».`
                  : "لا توجد حسابات في هذا القسم حتى الآن — اضغط + لإضافة حساب."}
              </p>
              {import.meta.env.VITE_NASQO_HYBRID === "1" ? (
                <button
                  type="button"
                  className="ref-btn blue"
                  data-testid="purchases-empty-create-account"
                  style={{ marginBottom: "8px" }}
                  onClick={() => ctx.openAccountCreate("extended", category)}
                >
                  {searchQuery.trim() ? `إضافة حساب «${searchQuery.trim()}»` : "+ إضافة حساب جديد"}
                </button>
              ) : null}
              {searchQuery.trim() || activeFiltersCount > 0 ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => {
                    setFromDate("");
                    setToDate("");
                    setSortBy("date");
                    setSortDirection("تنازلي");
                    setByCurrency(false);
                    setSearchState(onSearchExit());
                  }}
                >
                  مسح البحث وإعادة ضبط الفلاتر
                </button>
              ) : null}
            </div>
          ) : (
            <section className="vendor-list">
              {renderedVendors.map((vendor) => {
                const vendorLedger = ledgerByAccount.get(vendor.id) ?? [];
                const summary = computeAccountSummary(
                  vendor,
                  vendorLedger,
                  activeCurrencyParam,
                  { currencies: ctx.currencies, localCurrency: defaultCatCurrency },
                );
                const scopedReport=buildStatementReport(vendor,vendorLedger,{
                  currency:activeReportCurrency,
                  showPreviousBalance:true,
                  currencies:ctx.currencies,
                  localCurrency:defaultCatCurrency,
                  allowReconciliation:true,
                });
                const scopedBalance=reportTotalText(scopedReport,"balance");
                return (
                  <article key={vendor.id} className="vendor-card" data-vendor-id={vendor.codeNumber}>
                    <button
                      className="vendor-call"
                      aria-label={`اتصال بـ ${vendor.name}`}
                      onClick={() => {
                        if (vendor.phone) {
                          window.location.href = `tel:${vendor.phone.replace(/\s+/g, "")}`;
                        } else {
                          ctx.showToast("لا يوجد رقم هاتف مسجل لهذا الحساب");
                        }
                      }}
                    >
                      <MobileIcon />
                    </button>
                    <button
                      className="vendor-open"
                      onClick={() => flow.push(supplierScreen(vendor.id))}
                      aria-label={`فتح كشف ${vendor.name}`}
                    >
                      <span className="vendor-main">
                        <strong>{vendor.name}</strong>
                        <small>سقف المديونية: {formatAmount(vendor.creditLimit)}</small>
                        {vendor.phone ? (
                          <em className={vendor.isCashAccount ? "cash-vendor-phone" : undefined}>
                            {vendor.phone}
                          </em>
                        ) : null}
                      </span>
                      <span className={`vendor-balance ${summary.tone}`}>
                        <strong>
                          {scopedBalance}
                        </strong>
                      </span>
                    </button>
                    <span className="vendor-actions" role="group" aria-label={`إجراءات ${vendor.name}`}>
                      <button
                        aria-label={`تعديل ${vendor.name}`}
                        onClick={() => ctx.openAccountEdit(vendor)}
                      >
                        <Pencil1Icon />
                      </button>
                      <button
                        aria-label={`رسالة إلى ${vendor.name}`}
                        onClick={() =>
                          void shareOrCopyText(
                            vendor.name,
                            `رصيد ${vendor.name}: ${scopedBalance}`,
                            ctx.showToast,
                          )
                        }
                      >
                        <ChatBubbleIcon />
                      </button>
                      <button
                        type="button"
                        className="vendor-whatsapp"
                        data-testid={`vendor-whatsapp-${vendor.codeNumber}`}
                        aria-label={`واتساب ${vendor.name}`}
                        onClick={() =>
                          void shareAccountStatementViaWhatsApp({
                            account: vendor,
                            ledger: ctx.ledger,
                            currency: vendor.currency,
                            companyName: ctx.workspace?.companyName,
                            showToast: ctx.showToast,
                          })
                        }
                      >
                        <WhatsAppIcon />
                      </button>
                      <button
                        className="vendor-operation-add"
                        aria-label={`عمليات ${vendor.name}`}
                        onClick={() => openVendorMenu(vendor)}
                      >
                        <PlusIcon />
                      </button>
                      <button
                        className="vendor-count"
                        aria-label={`عرض حركات ${vendor.name}`}
                        onClick={() => flow.push(supplierScreen(vendor.id))}
                      >
                        {summary.entryCount}
                      </button>
                      <span className="vendor-code">{vendor.codeNumber}</span>
                    </span>
                  </article>
                );
              })}
              {visibleVendors.length > renderedVendors.length ? (
                <button
                  type="button"
                  className="nasqo-load-more-btn"
                  data-testid="purchases-load-more"
                  onClick={() => setVisibleLimit((prev) => prev + 60)}
                >
                  عرض المزيد (+{Math.min(60, visibleVendors.length - renderedVendors.length)} من {visibleVendors.length - renderedVendors.length})
                </button>
              ) : null}
            </section>
          )}
        </main>
      </MobileScroll>
      {createMenuOpen ? (
        <div className="purchase-create-layer">
          <button
            type="button"
            className="context-menu-backdrop"
            aria-label="إغلاق قائمة إنشاء عملية"
            onClick={() => setCreateMenuOpen(false)}
          />
          <div className="purchase-create-menu" data-testid="purchase-create-menu" role="menu" aria-label="قائمة إنشاء عملية">
            {createActions.map((item) => (
              <button key={item.label} role="menuitem" onClick={() => runCreateAction(item.action)}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {import.meta.env.VITE_NASQO_HYBRID === "1" ? (
        <div
          className="purchases-primary-bar"
          data-testid="purchases-primary-actions"
          style={{
            position: "fixed",
            bottom: "64px",
            left: "14px",
            zIndex: 18,
            display: "flex",
            gap: "8px",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            className="ref-btn blue"
            data-testid="purchases-primary-invoice-btn"
            style={{
              minHeight: "48px",
              padding: "0 16px",
              borderRadius: "24px",
              fontWeight: 700,
              boxShadow: "0 4px 12px rgba(0,0,0,0.18)",
            }}
            onClick={() => {
              keyboard.hide();
              setCreateMenuOpen(false);
              ctx.openInvoice(category);
            }}
          >
            فاتورة جديدة
          </button>
          <button
            type="button"
            className="ref-btn"
            data-testid="purchases-more-actions-btn"
            aria-label="المزيد من العمليات"
            aria-expanded={createMenuOpen}
            style={{
              minHeight: "48px",
              minWidth: "68px",
              padding: "0 14px",
              borderRadius: "24px",
              fontWeight: 600,
              boxShadow: "0 4px 12px rgba(0,0,0,0.14)",
            }}
            onClick={() => {
              keyboard.hide();
              setCreateMenuOpen((open) => !open);
            }}
          >
            المزيد
          </button>
        </div>
      ) : (
        <button
          className="fab fixed-fab"
          onClick={() => {
            keyboard.hide();
            setCreateMenuOpen((open) => !open);
          }}
          aria-label="إضافة مورد أو عملية"
          aria-expanded={createMenuOpen}
        >
          <PlusIcon />
        </button>
      )}
      {operationVendor && portal
        ? createPortal(
            <div className="vendor-menu-layer" data-testid="vendor-operations-menu">
              <button
                className="context-menu-backdrop"
                aria-label="إغلاق عمليات المورد"
                onClick={() => setOperationVendor(null)}
              />
              <aside className="vendor-operations-menu" role="menu" aria-label={`عمليات ${operationVendor.name}`}>
                {contextActions.map((item) => (
                  <button
                    role="menuitem"
                    key={item.label}
                    onClick={() => {
                      setOperationVendor(null);
                      item.action();
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </aside>
            </div>,
            portal,
          )
        : null}
    </div>
  );
}

function SupplierPage({
  account,
  menuControl,
  searchControl,
}: {
  account: AccountRecord;
  menuControl: MutableRefObject<(() => void) | null>;
  searchControl: MutableRefObject<(() => void) | null>;
}) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const { period, fromDate, toDate, docKind, sortOrder } = ctx.statementFilter;
  const showPreviousBalance = ctx.statementFilter.showPreviousBalance ?? true;
  const currency = ctx.statementCurrencies[account.id] ?? account.currency ?? "ريال";
  const [operationsOpen, setOperationsOpen] = useState(false);
  useBackLayer(operationsOpen, () => { setOperationsOpen(false); return true; });
  const [searchUi, setSearchUi] = useWorkspaceUiState(`supplier:${account.id}:search`, () => createInitialSearchState());
  const [visibleRows, setVisibleRows] = useState(80);

  useEffect(() => {
    ctx.setActiveStatementAccountId(account.id);
    return () => ctx.setActiveStatementAccountId(null);
  }, [account.id, ctx.setActiveStatementAccountId]);

  menuControl.current = () => {
    keyboard.hide();
    setOperationsOpen((open) => !open);
  };
  searchControl.current = () => {
    setOperationsOpen(false);
    setSearchUi((prev) => {
      if (isSearchActiveMode(prev)) {
        keyboard.hide();
        return onSearchExit();
      }
      return onSearchFocus(prev);
    });
  };

  const workspaceDefaultCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const accountCurrencyChoices = useMemo(
    () => collectDistinctCurrencies([account], ctx.ledger, ctx.currencies, workspaceDefaultCurrency),
    [account, ctx.currencies, ctx.ledger, workspaceDefaultCurrency],
  );
  const statementOptions = useMemo(
    () => ({
      currencies: ctx.currencies,
      localCurrency: workspaceDefaultCurrency,
    }),
    [ctx.currencies, workspaceDefaultCurrency],
  );

  const baseStatement = useMemo(
    () =>
      computeStatementRows(account, ctx.ledger, {
        currency,
        searchQuery: "",
        showPreviousBalance,
        fromDate,
        toDate,
        docKind,
        sortOrder,
        ...statementOptions,
      }),
    [account, ctx.ledger, currency, docKind, fromDate, showPreviousBalance, sortOrder, statementOptions, toDate],
  );

  const statement = useMemo(
    () =>
      !searchUi.query.trim()
        ? baseStatement
        : computeStatementRows(account, ctx.ledger, {
            currency,
            searchQuery: searchUi.query,
            showPreviousBalance,
            fromDate,
            toDate,
            docKind,
            sortOrder,
            ...statementOptions,
          }),
    [account, baseStatement, ctx.ledger, currency, docKind, fromDate, searchUi.query, showPreviousBalance, sortOrder, statementOptions, toDate],
  );
  useEffect(() => {
    setVisibleRows(80);
  }, [account.id, currency, docKind, fromDate, searchUi.query, showPreviousBalance, sortOrder, toDate]);

  useReportSource(`statement:${account.id}`,(all)=>buildStatementReport(account,ctx.ledger,{currency,searchQuery:searchUi.query,showPreviousBalance,fromDate,toDate,docKind,sortOrder,...statementOptions,allowReconciliation:true},all));

  const searchActive = isSearchActiveMode(searchUi);
  const defaultCurrency = account.currency ?? "ريال";
  const activeFilterCount = countActiveFilters(
    {
      currency,
      docKind,
      period: period || "الكل",
      fromDate,
      toDate,
      showPreviousBalance,
    },
    {
      currency: defaultCurrency,
      docKind: "all",
      period: "الكل",
      fromDate: "",
      toDate: "",
      showPreviousBalance: true,
    },
  );
  const displayCurrency = currency === "الكل" ? account.currency : currency;

  return (
    <div className="nasqo-pinned-layout supplier-statement-layout" data-testid="supplier-screen">
      <UnifiedSearchFilterBar
        testId="supplier-search-bar"
        inputTestId="supplier-search-input"
        ariaLabel="البحث في حركات الحساب"
        placeholder="ابحث بالبيان أو الرقم أو المبلغ..."
        query={searchUi.query}
        onQueryChange={(next) => setSearchUi((prev) => onSearchQueryChange(prev, next))}
        matchedCount={statement.rows.length}
        totalCount={baseStatement.rows.length}
        unitLabel="حركة"
        isFocused={searchUi.isFocused}
        onFocus={() => {
          setOperationsOpen(false);
          setSearchUi((prev) => onSearchFocus(prev));
        }}
        onBlur={() => setSearchUi((prev) => onSearchBlur(prev))}
        onClear={() => setSearchUi((prev) => onSearchClear(prev))}
        onExitSearch={() => setSearchUi(onSearchExit())}
        panelToggles={[
          {
            id: "filters",
            label: "الفلاتر والتاريخ",
            activeCount: activeFilterCount,
            expanded: searchUi.activePanel === "filters",
            onClick: () => setSearchUi((prev) => onTogglePanel(prev, "filters")),
            testId: "supplier-toggle-filters",
          },
        ]}
        compactSummary={
          <div className="nasqo-summary-inline">
            <span>
              السابق:{" "}
              <strong>
                <bdi>{statementTotalText(statement,"previous")}</bdi>
                {statement.previousDirection === "credit"
                  ? " (له)"
                  : statement.previousDirection === "debit"
                    ? " (عليه)"
                    : ""}
              </strong>
            </span>
            <span className="nasqo-metric-sep" aria-hidden="true">·</span>
            <span>
              الحركات: <strong><bdi>{statement.rows.length}</bdi></strong>
            </span>
            {fromDate || toDate ? (
              <>
                <span className="nasqo-metric-sep" aria-hidden="true">·</span>
                <span><bdi>{formatDateRangeLabel(fromDate, toDate)}</bdi></span>
              </>
            ) : null}
          </div>
        }
        expandedPanel={
          searchUi.activePanel === "filters" ? (
            <section className="statement-controls nasqo-inline-filter-card">
              <div className="statement-select-grid">
                <select
                  className="select-box currency-select"
                  aria-label="عملة كشف الحساب"
                  data-testid="supplier-currency-select"
                  value={currency}
                  onChange={(e) => ctx.setStatementCurrency(account.id, e.target.value)}
                >
                  <option value="الكل">جميع العملات بدون مصارفة</option>
                  <option value={localReconciliationLabel(workspaceDefaultCurrency)}>{localReconciliationLabel(workspaceDefaultCurrency)}</option>
                  {accountCurrencyChoices.allSelectable.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  className="select-box"
                  aria-label="نوع المستند"
                  value={docKind}
                  onChange={(e) =>
                    ctx.setStatementFilter((prev) => ({
                      ...prev,
                      docKind: e.target.value as "all" | "invoice" | "voucher" | "return" | "quote" | "order",
                    }))
                  }
                >
                  <option value="all">جميع الحركات والفواتير</option>
                  <option value="invoice">الفواتير فقط</option>
                  <option value="voucher">السندات فقط</option>
                  <option value="return">المردودات فقط</option>
                  <option value="quote">عروض الأسعار</option>
                  <option value="order">الطلبيات</option>
                </select>
              </div>
              <div className="statement-options">
                <label className="previous-balance">
                  <input
                    type="checkbox"
                    checked={showPreviousBalance}
                    onChange={(event) =>
                      ctx.setStatementFilter((prev) => ({ ...prev, showPreviousBalance: event.target.checked }))
                    }
                  />{" "}
                  رصيد سابق
                </label>
              </div>
              <DateRangeFields
                fromDate={fromDate}
                toDate={toDate}
                onFromDateChange={(next) => {
                  ctx.setStatementFilter((prev) => ({
                    ...prev,
                    period: next || prev.toDate ? "مخصص" : "الكل",
                    fromDate: next,
                  }));
                }}
                onToDateChange={(next) => {
                  ctx.setStatementFilter((prev) => ({
                    ...prev,
                    period: prev.fromDate || next ? "مخصص" : "الكل",
                    toDate: next,
                  }));
                }}
                onClear={() => {
                  ctx.setStatementFilter((prev) => ({
                    ...prev,
                    period: "الكل",
                    fromDate: "",
                    toDate: "",
                  }));
                }}
                fromTestId="supplier-from-date"
                toTestId="supplier-to-date"
                clearTestId="supplier-clear-dates"
              />
              {activeFilterCount > 0 ? (
                <div className="nasqo-panel-actions">
                  <button
                    type="button"
                    className="nasqo-reset-search-btn"
                    onClick={() => {
                      ctx.setStatementCurrency(account.id, defaultCurrency);
                      ctx.setStatementFilter((prev) => ({
                        ...prev,
                        period: "الكل",
                        fromDate: "",
                        toDate: "",
                        docKind: "all",
                        showPreviousBalance: true,
                      }));
                    }}
                  >
                    إعادة تعيين الفلاتر
                  </button>
                </div>
              ) : null}
            </section>
          ) : null
        }
      />
      <MobileScroll className="app-screen nasqo-flex-scroll">
        <main className="supplier-page page-with-footer">
          {!searchActive ? (
            <section className="supplier-summary">
              <span className="vendor-avatar summary-avatar" aria-hidden="true">
                {account.name.charAt(0)}
              </span>
              <div className="summary-copy">
                <span>
                  {statement.netDirection === "credit"
                    ? "الرصيد له"
                    : statement.netDirection === "debit"
                      ? "الرصيد عليه"
                      : "صافي الرصيد الحالي"}
                </span>
                <strong>
                  <bdi>{statementTotalText(statement,"balance")}</bdi> {statement.currencyTotals?"":displayCurrency}
                </strong>
                <small>
                  سقف المديونية: <bdi>{formatAmount(account.creditLimit)}</bdi> {account.currency}
                </small>
              </div>
              <div className="supplier-summary-actions">
                <button
                  type="button"
                  className="supplier-whatsapp-btn"
                  style={{ background: "var(--nasqo-home-secondary-bg, var(--nasqo-orange, #0891b2))", color: "#fff" }}
                  data-testid="supplier-new-invoice-btn"
                  aria-label={`فاتورة جديدة لـ ${account.name}`}
                  onClick={() => ctx.openVendorInvoice(account)}
                >
                  <FilePlusIcon />
                  <span>فاتورة</span>
                </button>
                <button
                  type="button"
                  className="supplier-whatsapp-btn"
                  data-testid="supplier-whatsapp-btn"
                  aria-label={`إرسال الرصيد عبر واتساب إلى ${account.name}`}
                  onClick={() =>
                    void shareAccountStatementViaWhatsApp({
                      account,
                      ledger: ctx.ledger,
                      currency: statement.currencyTotals ? account.currency : displayCurrency,
                      companyName: ctx.workspace?.companyName,
                      formatBalanceGreeting: statement.currencyTotals
                        ? undefined
                        : (balanceAbs, tone) =>
                            buildAccountBalanceMessage(
                              account,
                              balanceAbs,
                              tone,
                              ctx.workspace?.companyName,
                              ctx.extendedSettings,
                            ),
                      showToast: ctx.showToast,
                    })
                  }
                >
                  <WhatsAppIcon variant="glyph" />
                  <span>واتساب</span>
                </button>
              </div>
            </section>
          ) : null}
          <div className="table-heading">
            <span>النوع</span>
            <span>المبلغ</span>
            <span>التفاصيل</span>
            <span>الرصيد</span>
          </div>
          {(statement.unresolvedCurrencyTotals?.length || statement.unconvertedTotals?.length) ? (
            <div className="nasqo-currency-alert" role="status" data-testid="supplier-currency-disclosure" style={{ margin: "6px 0", padding: "8px 12px", borderRadius: 10, background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b", fontSize: 12 }}>
              {statement.unresolvedCurrencyTotals?.length ? (
                <div>
                  <strong>عملات غير معرّفة (معزولة):</strong>{" "}
                  {statement.unresolvedCurrencyTotals.map((u) => `${u.currency} (${u.count} حركة)`).join(" · ")}
                </div>
              ) : null}
              {statement.unconvertedTotals?.length ? (
                <div>
                  <strong>حركات بعملة أجنبية دون سعر صرف موثق:</strong>{" "}
                  {statement.unconvertedTotals.map((u) => `${formatAmount(u.credit || u.debit)} ${u.currency}`).join(" · ")}
                </div>
              ) : null}
            </div>
          ) : null}
          {statement.rows.length === 0 ? (
            <div className="nasqo-empty-card">
              <p className="cash-empty">
                {searchUi.query.trim()
                  ? `لا توجد حركات مطابقة للبحث "${searchUi.query.trim()}".`
                  : "لا توجد حركات مسجلة لهذا الحساب في النطاق المحدد."}
              </p>
              {searchUi.query.trim() || activeFilterCount > 0 ? (
                <button
                  type="button"
                  className="nasqo-reset-search-btn"
                  onClick={() => {
                    setSearchUi(onSearchExit());
                    ctx.setStatementCurrency(account.id, defaultCurrency);
                    ctx.setStatementFilter((prev) => ({
                      ...prev,
                      period: "الكل",
                      fromDate: "",
                      toDate: "",
                      docKind: "all",
                      showPreviousBalance: true,
                    }));
                  }}
                >
                  عرض جميع الحركات
                </button>
              ) : null}
            </div>
          ) : (
            <section className="transactions-list">
              {statement.rows.slice(0, visibleRows).map((item) => (
                <article key={item.id} className="transaction-card">
                  <div
                    className="transaction-grid"
                    onClick={() => ctx.flowRef.current?.push(cashInvoicePreviewScreen(item.id))}
                    style={{ cursor: "pointer" }}
                  >
                    <span className={`transaction-type ${item.direction}`}>{item.typeLabel}</span>
                    <strong className={`transaction-amount ${item.direction}`}>
                      {formatAmount(item.amount)}
                    </strong>
                    <span className="transaction-detail">
                      <b>{item.details || item.typeLabel}</b>
                      <time>{item.entryDate}</time>
                      <em>
                        #{item.entryNumber}
                        {(isAllCurrenciesMode(currency) || isLocalReconciliationMode(currency) || isUnknownCurrencyLabel(item.currency)) && item.currency ? (
                          <small className="tx-lines-badge"> · {item.currency}</small>
                        ) : null}
                        {(item.lineCount ?? 0) > 0 ? (
                          <small className="tx-lines-badge"> · {item.lineCount} بنود</small>
                        ) : null}
                        {item.conversionStatus === "converted" && item.originalCurrency && item.originalCurrency !== item.currency ? (
                          <small className="tx-lines-badge"> · أصل: {formatAmount(item.originalAmount ?? item.amount)} {item.originalCurrency} × {item.appliedExchangeRate}</small>
                        ) : item.conversionStatus === "unconverted_missing_rate" ? (
                          <small className="tx-lines-badge" style={{ color: "#b45309" }}> · بدون سعر صرف موثق</small>
                        ) : item.conversionStatus === "unresolved_currency" || isUnknownCurrencyLabel(item.currency) ? (
                          <small className="tx-lines-badge" style={{ color: "#b91c1c" }}> · {item.currency} (معزولة)</small>
                        ) : null}
                      </em>
                    </span>
                    <span className="transaction-balance">{formatAmount(item.runningBalance)}</span>
                  </div>
                  <div className="transaction-actions">
                    <button
                      aria-label={`تعديل #${item.entryNumber}`}
                      onClick={() => {
                        if (item.kind === "invoice" || item.kind === "return" || item.kind === "quote" || item.kind === "order") {
                          ctx.openInvoiceEdit(item, account);
                        } else {
                          ctx.openTransaction(account, item);
                        }
                      }}
                    >
                      <Pencil1Icon />
                    </button>
                    <button
                      aria-label={`ملف PDF للعملية #${item.entryNumber}`}
                      onClick={() => ctx.flowRef.current?.push(cashInvoicePreviewScreen(item.id))}
                    >
                      <FileTextIcon />
                    </button>
                    <button
                      aria-label={`مشاركة #${item.entryNumber}`}
                      onClick={() =>
                        void shareOrCopyText(
                          `${item.typeLabel} #${item.entryNumber}`,
                          `${account.name} | ${item.typeLabel}: ${formatAmount(item.amount)} ${item.currency} | ${item.details}`,
                          ctx.showToast,
                        )
                      }
                    >
                      <Share1Icon />
                    </button>
                    <button
                      type="button"
                      className="tx-whatsapp"
                      aria-label={`إرسال #${item.entryNumber} عبر واتساب`}
                      onClick={() =>
                        void shareDocumentViaWhatsApp({
                          account,
                          entry: item,
                          ledger: ctx.ledger,
                          companyName: ctx.workspace?.companyName,
                          showToast: ctx.showToast,
                        })
                      }
                    >
                      <WhatsAppIcon variant="glyph" />
                    </button>
                    <button
                      type="button"
                      aria-label={`نقل #${item.entryNumber} إلى السلة`}
                      title="نقل إلى سلة المحذوفات"
                      style={{ color: "#c91b08" }}
                      onClick={async () => {
                        try {
                          await setLedgerDeleted(ctx.uid, item.id, true);
                          triggerHaptic("warning");
                          ctx.showToast(`تم نقل العملية #${item.entryNumber} إلى سلة المحذوفات`);
                        } catch (error) {
                          ctx.showToast(error instanceof Error ? error.message : "تعذر نقل العملية إلى السلة");
                        }
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </article>
              ))}
              {statement.rows.length > visibleRows ? (
                <div className="load-more-list-wrap">
                  <button
                    type="button"
                    className="load-more-list-btn"
                    onClick={() => setVisibleRows((v) => v + 80)}
                  >
                    عرض المزيد (المعروض {visibleRows} من {statement.rows.length} حركة)
                  </button>
                </div>
              ) : null}
            </section>
          )}
        </main>
      </MobileScroll>
      <button className="fab fixed-fab supplier-fab" onClick={() => ctx.openTransaction(account)} aria-label="إضافة سند">
        <PlusIcon />
      </button>
      {operationsOpen ? <CashOperationsMenu account={account} onClose={() => setOperationsOpen(false)} /> : null}
    </div>
  );
}

const cashCurrencyOptions = ["ريال", "عملة 2", "دولار", "جميع العملات بدون مصارفة", "مصارفة الكل بعملة ريال"] as const;
const cashSearchOptions = [
  "الكل",
  "الرقم",
  "البيان",
  "رقم المستند",
  "اسم المرسل",
  "اسم المستلم",
  "اسم الشركة",
  "المبلغ عليه",
  "المبلغ له",
] as const;
type CashSearchMode = (typeof cashSearchOptions)[number];

function CashStatementFooter({
  account,
  statement,
  onMenu,
}: {
  account: AccountRecord;
  statement: ReturnType<typeof computeStatementRows>;
  onMenu: () => void;
}) {
  const ctx = useWorkspace();
  const report=useReportPreview(`statement:${account.id}`);
  return (
    <div className="cash-statement-footer" data-testid="cash-statement-footer">
      <button
        aria-label="تحويل الرصيد"
        onClick={() => ctx.flowRef.current?.push(simpleEntryScreen(account.id))}
      >
        <TransferArrowsIcon />
      </button>
      <div>
        <span>
          عليه: <bdi>{reportTotalText(report,"debit")}</bdi>
        </span>
        <span>
          له: <bdi>{reportTotalText(report,"credit")}</bdi>
        </span>
        <span>
          الرصيد عليه: <bdi className="cash-statement-total-balance">{reportTotalText(report,"balance")}</bdi>
        </span>
      </div>
      <button aria-label="خيارات الرصيد" onClick={onMenu}>
        <HamburgerMenuIcon />
      </button>
    </div>
  );
}

function CashSupplierPage({
  account,
  menuControl,
  searchControl,
}: {
  account: AccountRecord;
  menuControl: MutableRefObject<(() => void) | null>;
  searchControl: MutableRefObject<(() => void) | null>;
}) {
  const ctx = useWorkspace();
  const { period, fromDate, toDate, docKind, sortOrder } = ctx.statementFilter;
  const showPreviousBalance = ctx.statementFilter.showPreviousBalance ?? false;
  const [storedCurrency, setCurrency] = useWorkspaceUiState(`supplier:${account.id}:currency`, "ريال");
  const currency = storedCurrency;
  const workspaceDefaultCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const cashAccountCurrencyChoices = useMemo(
    () => collectDistinctCurrencies([account], ctx.ledger, ctx.currencies, workspaceDefaultCurrency),
    [account, ctx.currencies, ctx.ledger, workspaceDefaultCurrency],
  );
  const cashOptions = useMemo(() => {
    const out: string[] = [...cashCurrencyOptions];
    for (const c of cashAccountCurrencyChoices.allSelectable) {
      if (!out.includes(c)) out.push(c);
    }
    return out;
  }, [cashAccountCurrencyChoices.allSelectable]);
  const [operationsOpen, setOperationsOpen] = useState(false);
  useBackLayer(operationsOpen, () => { setOperationsOpen(false); return true; });
  const [currencyOpen, setCurrencyOpen] = useState(false);
  useBackLayer(currencyOpen, () => { setCurrencyOpen(false); return true; });
  const [searchMenuOpen, setSearchMenuOpen] = useState(false);
  useBackLayer(searchMenuOpen, () => { setSearchMenuOpen(false); return true; });
  const [searchMode, setSearchMode] = useWorkspaceUiState<CashSearchMode>(`supplier:${account.id}:mode`, "الكل");
  const [searchOpen, setSearchOpen] = useWorkspaceUiState(`supplier:${account.id}:searchOpen`, false);
  const [query, setQuery] = useWorkspaceUiState(`supplier:${account.id}:query`, "");
  const [visibleRows, setVisibleRows] = useState(80);
  useEffect(() => {
    setVisibleRows(80);
  }, [account.id, query, currency, searchMode, docKind, fromDate, toDate, sortOrder]);
  const listRef = useRef<HTMLElement>(null);
  const keyboard = useKeyboard();
  const { screenRef } = useScreenPortal();

  useEffect(() => {
    ctx.setActiveStatementAccountId(account.id);
    return () => ctx.setActiveStatementAccountId(null);
  }, [account.id, ctx.setActiveStatementAccountId]);

  const selectPeriod = (nextPeriod: string) => {
    const bounds = businessDateRange(nextPeriod, ctx.workspace?.businessProfile?.timezone);
    ctx.setStatementFilter((prev) => ({
      ...prev,
      period: nextPeriod,
      fromDate: bounds.fromDate,
      toDate: bounds.toDate,
    }));
  };

  menuControl.current = () => {
    keyboard.hide();
    setCurrencyOpen(false);
    setSearchMenuOpen(false);
    setOperationsOpen((open) => !open);
  };
  searchControl.current = () => {
    keyboard.hide();
    setCurrencyOpen(false);
    setOperationsOpen(false);
    setSearchMenuOpen((open) => !open);
  };
  useEffect(() => {
    listRef.current?.closest(".mobile-scroll")?.scrollTo({ top: 0 });
  }, [query, currency, searchMode]);

  const statement = useMemo(
    () =>
      computeStatementRows(account, ctx.ledger, {
        currency,
        searchQuery: query,
        searchMode,
        showPreviousBalance,
        fromDate,
        toDate,
        docKind,
        sortOrder,
        currencies: ctx.currencies,
        localCurrency: workspaceDefaultCurrency,
      }),
    [account, ctx.currencies, ctx.ledger, currency, docKind, fromDate, query, searchMode, showPreviousBalance, sortOrder, toDate, workspaceDefaultCurrency],
  );

  useReportSource(`statement:${account.id}`,(all)=>buildStatementReport(account,ctx.ledger,{currency,searchQuery:query,showPreviousBalance,fromDate,toDate,docKind,sortOrder,searchMode,currencies:ctx.currencies,localCurrency:workspaceDefaultCurrency,allowReconciliation:true},all));

  const searchPortal = screenRef.current?.querySelector(".nasqo-app");
  const startDate =
    fromDate ||
    statement.rows[statement.rows.length - 1]?.entryDate ||
    "—";
  const endDate =
    toDate ||
    statement.rows[0]?.entryDate ||
    businessToday(ctx.workspace?.businessProfile?.timezone);

  return (
    <div
      className={`cash-statement-layout${searchOpen ? " cash-search-active" : ""}`}
      data-testid="cash-statement-screen"
    >
      {!searchOpen ? (
        <section className="cash-statement-filters" data-testid="cash-statement-filters">
          <div className="cash-statement-currency">
            <span>العملة</span>
            <button
              aria-label="عملة كشف المشتريات النقدية"
              data-testid="cash-currency-trigger"
              aria-haspopup="listbox"
              aria-expanded={currencyOpen}
              className={currency.length > 10 ? "long-label" : ""}
              onClick={() => {
                keyboard.hide();
                setSearchMenuOpen(false);
                setOperationsOpen(false);
                setCurrencyOpen((open) => !open);
              }}
            >
              <span>{currency}</span>
              <ChevronDownIcon />
            </button>
          </div>
          <div className="cash-statement-options" role="group" aria-label="فترة كشف المشتريات النقدية">
            {["شهري", "الكل"].map((item) => (
              <button key={item} aria-pressed={period === item} onClick={() => selectPeriod(item)}>
                <span className="period-radio-mark" />
                {item}
              </button>
            ))}
            <label>
              <input
                type="checkbox"
                checked={showPreviousBalance}
                onChange={(event) =>
                  ctx.setStatementFilter((prev) => ({ ...prev, showPreviousBalance: event.target.checked }))
                }
              />
              رصيد سابق
            </label>
            <button aria-pressed={period === "سنوي"} onClick={() => selectPeriod("سنوي")}>
              <span className="period-radio-mark" />
              سنوي
            </button>
            <button
              className="cash-statement-filter-button"
              aria-label="تصفية كشف المشتريات النقدية"
              onClick={() => ctx.openSheet("filters")}
            >
              <MixerHorizontalIcon />
            </button>
          </div>
          <div className="cash-statement-date-strip">
            <span>
              من <bdi>{startDate}</bdi>
            </span>
            <span>
              إلى <bdi>{endDate}</bdi>
            </span>
          </div>
        </section>
      ) : null}
      {searchOpen ? (
        <div className="cash-search-form">
          <label>
            <span>
              البحث بواسطة {searchMode} ({statement.rows.length})
            </span>
            <KeyboardInput
              data-testid="cash-search-input"
              aria-label={`البحث بواسطة ${searchMode}`}
              placeholder="اكتب للبحث في الحركات"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onBlur={() => keyboard.hide()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  keyboard.hide();
                  event.currentTarget.blur();
                }
              }}
            />
          </label>
          <button
            data-testid="cash-search-clear"
            aria-label="مسح بحث الحركات"
            onClick={() => {
              keyboard.hide();
              setQuery("");
            }}
          >
            <Cross2Icon />
          </button>
          <button
            data-testid="cash-search-close"
            onClick={() => {
              keyboard.hide();
              setSearchOpen(false);
              setQuery("");
              setSearchMode("الكل");
            }}
          >
            إغلاق
          </button>
        </div>
      ) : null}
      <div className="cash-statement-table-heading">
        <span>النوع</span>
        <span>المبلغ</span>
        <span>التفاصيل</span>
        <span>الرصيد</span>
      </div>
      <MobileScroll className="cash-statement-scroll">
        <main ref={listRef} data-testid="supplier-screen" className="cash-statement-list">
          {statement.rows.length === 0 ? (
            <p className="cash-empty" role="status">
              لا توجد حركات تطابق البحث أو العملة المحددة.
            </p>
          ) : null}
          {showPreviousBalance ? (
            <div className="cash-statement-previous" role="status">
              <span>رصيد سابق</span>
              <bdi>{statementTotalText(statement,"previous")}</bdi>
            </div>
          ) : null}
          {(statement.unresolvedCurrencyTotals?.length || statement.unconvertedTotals?.length) ? (
            <div className="nasqo-currency-alert" role="status" data-testid="cash-currency-disclosure" style={{ margin: "6px 10px", padding: "8px 10px", borderRadius: 8, background: "#fef3c7", color: "#92400e", border: "1px solid #f59e0b", fontSize: 12 }}>
              {statement.unresolvedCurrencyTotals?.length ? (
                <div>
                  <strong>عملات غير معرّفة (معزولة):</strong>{" "}
                  {statement.unresolvedCurrencyTotals.map((u) => `${u.currency} (${u.count} حركة)`).join(" · ")}
                </div>
              ) : null}
              {statement.unconvertedTotals?.length ? (
                <div>
                  <strong>غير مصارف (بدون سعر صرف):</strong>{" "}
                  {statement.unconvertedTotals.map((u) => `${formatAmount(u.credit || u.debit)} ${u.currency}`).join(" · ")}
                </div>
              ) : null}
            </div>
          ) : null}
          {statement.rows.slice(0, visibleRows).map((item) => (
            <article
              className="cash-statement-row"
              key={item.id}
              data-transaction-id={item.entryNumber}
            >
              <div className="cash-statement-row-main">
                <span className="cash-statement-type">{item.typeLabel}</span>
                <strong className="cash-statement-amount">
                  {formatAmount(item.amount)}
                </strong>
                <div className="cash-statement-detail">
                  {item.details.split("\n").map((line, i) => (
                    <span key={i}>{line}</span>
                  ))}
                  {(isAllCurrenciesMode(currency) || isLocalReconciliationMode(currency) || isUnknownCurrencyLabel(item.currency)) && item.currency ? (
                    <small style={{ color: "#334155", fontWeight: 700 }}>{item.currency}</small>
                  ) : null}
                  {item.conversionStatus === "converted" && item.originalCurrency && item.originalCurrency !== item.currency ? (
                    <small style={{ color: "#0369a1" }}>أصل: {formatAmount(item.originalAmount ?? item.amount)} {item.originalCurrency} × {item.appliedExchangeRate}</small>
                  ) : item.conversionStatus === "unconverted_missing_rate" ? (
                    <small style={{ color: "#b45309" }}>غير مصارف — بدون سعر صرف موثق</small>
                  ) : item.conversionStatus === "unresolved_currency" || isUnknownCurrencyLabel(item.currency) ? (
                    <small style={{ color: "#b91c1c" }}>{item.currency} (معزولة)</small>
                  ) : null}
                </div>
                <bdi className="cash-statement-balance">{formatAmount(item.runningBalance)}</bdi>
              </div>
              <div className="cash-statement-row-bottom">
                <time dateTime={item.entryDate}>{item.entryDate}</time>
                <span className="cash-statement-id">{item.entryNumber}</span>
                <div className="cash-statement-actions">
                  <button
                    aria-label={`تعديل #${item.entryNumber}`}
                    onClick={() => {
                      if (item.kind === "invoice" || item.kind === "return" || item.kind === "quote" || item.kind === "order") {
                        ctx.openInvoiceEdit(item, account);
                      } else {
                        ctx.openTransaction(account, item);
                      }
                    }}
                  >
                    <Pencil1Icon />
                  </button>
                  <button
                    className="cash-statement-pdf"
                    aria-label={`ملف PDF للعملية #${item.entryNumber}`}
                    onClick={(event) => {
                      event.currentTarget.blur();
                      ctx.flowRef.current?.push(cashInvoicePreviewScreen(item.id));
                    }}
                  >
                    <FileTextIcon />
                  </button>
                  <button
                    aria-label={`مشاركة #${item.entryNumber}`}
                    onClick={() =>
                      void shareOrCopyText(
                        `فاتورة #${item.entryNumber}`,
                        `${account.name} | ${item.typeLabel}: ${formatAmount(item.amount)} | ${item.details}`,
                        ctx.showToast,
                      )
                    }
                  >
                    <Share1Icon />
                  </button>
                  <button
                    type="button"
                    className="tx-whatsapp"
                    aria-label={`إرسال #${item.entryNumber} عبر واتساب`}
                    onClick={() =>
                      void shareDocumentViaWhatsApp({
                        account,
                        entry: item,
                        ledger: ctx.ledger,
                        companyName: ctx.workspace?.companyName,
                        showToast: ctx.showToast,
                      })
                    }
                  >
                    <WhatsAppIcon variant="glyph" />
                  </button>
                  <button
                    type="button"
                    aria-label={`نقل #${item.entryNumber} إلى السلة`}
                    title="نقل إلى سلة المحذوفات"
                    style={{ color: "#c91b08" }}
                    onClick={async () => {
                      try {
                        await setLedgerDeleted(ctx.uid, item.id, true);
                        triggerHaptic("warning");
                        ctx.showToast(`تم نقل العملية #${item.entryNumber} إلى سلة المحذوفات`);
                      } catch (error) {
                        ctx.showToast(error instanceof Error ? error.message : "تعذر نقل العملية إلى السلة");
                      }
                    }}
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
            </article>
          ))}
          {statement.rows.length > visibleRows ? (
            <div className="load-more-list-wrap">
              <button
                type="button"
                className="load-more-list-btn"
                onClick={() => setVisibleRows((v) => v + 80)}
              >
                عرض المزيد (المعروض {visibleRows} من {statement.rows.length} حركة)
              </button>
            </div>
          ) : null}
        </main>
      </MobileScroll>
      <button className="fab cash-statement-fab" aria-label="إضافة سند" onClick={() => ctx.openTransaction(account)}>
        <PlusIcon />
      </button>
      {currencyOpen ? (
        <div className="cash-currency-layer">
          <button
            className="context-menu-backdrop"
            aria-label="إغلاق قائمة العملات"
            onClick={() => setCurrencyOpen(false)}
          />
          <div className="cash-currency-menu" data-testid="cash-currency-menu" role="listbox" aria-label="عملات الكشف">
            {cashOptions.map((option) => (
              <button
                role="option"
                aria-selected={currency === option}
                key={option}
                onClick={() => {
                  setCurrency(option);
                  setCurrencyOpen(false);
                }}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {searchMenuOpen && searchPortal
        ? createPortal(
            <div className="cash-search-menu-layer">
              <button
                className="context-menu-backdrop"
                aria-label="إغلاق خيارات البحث"
                onClick={() => setSearchMenuOpen(false)}
              />
              <aside className="cash-search-menu" data-testid="cash-search-menu" role="menu" aria-label="خيارات البحث في الحركات">
                {cashSearchOptions.map((mode) => (
                  <button
                    role="menuitem"
                    key={mode}
                    onClick={() => {
                      setSearchMode(mode);
                      setQuery("");
                      setSearchOpen(true);
                      setSearchMenuOpen(false);
                    }}
                  >
                    البحث بواسطة {mode}
                  </button>
                ))}
              </aside>
            </div>,
            searchPortal,
          )
        : null}
      {operationsOpen ? <CashOperationsMenu account={account} onClose={() => setOperationsOpen(false)} /> : null}
    </div>
  );
}

function CashOperationsMenu({ account, onClose }: { account: AccountRecord; onClose: () => void }) {
  const ctx = useWorkspace();
  const { screenRef } = useScreenPortal();
  const target = screenRef.current?.querySelector(".nasqo-app");
  if (!target) return null;
  const actions = [
    { label: "فاتورة جديدة", action: () => ctx.openVendorInvoice(account) },
    { label: "مردود جديد", action: () => ctx.openVendorInvoice(account, "return") },
    { label: "سند جديد", action: () => ctx.openTransaction(account) },
    { label: "حوالة جديدة", action: () => ctx.openTransferModal(account.id) },
    { label: "صرف عملات", action: () => ctx.flowRef.current?.push(currencyScreen(account.id)) },
    { label: "عرض سعر", action: () => ctx.openVendorInvoice(account, "quote") },
    { label: "طلبية جديدة", action: () => ctx.openVendorInvoice(account, "order") },
  ];
  return createPortal(
    <div className="vendor-menu-layer">
      <button className="context-menu-backdrop" aria-label="إغلاق عمليات المشتريات النقدية" onClick={onClose} />
      <aside className="vendor-operations-menu cash-operations-menu" data-testid="cash-operations-menu" role="menu" aria-label="عمليات الحساب">
        {actions.map((item) => (
          <button
            role="menuitem"
            key={item.label}
            onClick={() => {
              onClose();
              item.action();
            }}
          >
            {item.label}
          </button>
        ))}
      </aside>
    </div>,
    target,
  );
}

// A new Web document needs its own quote. A currency master rate cannot
// establish the historical rate of a particular transaction.
function DocumentRateField({ currency, base, value, onChange }: {
  currency: string;
  base: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return <OutlinedAmountField
    label={`سعر الصرف لكل 1 ${currency} بعملة ${base}`}
    ariaLabel="سعر صرف المستند"
    value={value}
    onChange={onChange}
    placeholder="أدخل سعر الصرف"
    showWords={false}
    compact
  />;
}

function SimpleEntryPage({
  flow,
  initialToAccountId,
}: {
  flow: FlowControls;
  initialToAccountId?: string;
}) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const keyboard = useKeyboard();
  const hybridLocal = import.meta.env.VITE_NASQO_HYBRID === "1";
  const completed = useRef(false);
  const draftSlot = `simple-entry-draft:${initialToAccountId ?? "default"}`;
  const [originalStoredDraft] = useState(() => hybridLocal ? readUiState<unknown>(ctx.uid, draftSlot, null) : null);
  const [savedDraft] = useState(() => !hybridLocal ? null : readUiState<Record<string, string> | null>(ctx.uid, draftSlot, null,
    (value) => Boolean(value) && typeof value === "object" && ["id", "fromAccountId", "toAccountId", "amount", "currency", "note", "documentNumber"].every((key) => typeof (value as Record<string, unknown>)[key] === "string") &&
      ["fromAccountId", "toAccountId"].every((key) => ctx.accounts.some((account) => account.id === (value as Record<string, unknown>)[key]))));
  const [invalidDraft, setInvalidDraft] = useState(Boolean(originalStoredDraft) && !savedDraft);
  const documentId = useRef(savedDraft?.id ?? `simple_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
  const [fromAccountId, setFromAccountId] = useState(savedDraft?.fromAccountId ?? ctx.accounts[0]?.id ?? "");
  const [toAccountId, setToAccountId] = useState(
    savedDraft?.toAccountId ?? initialToAccountId ?? ctx.accounts[1]?.id ?? ctx.accounts[0]?.id ?? "",
  );
  const [amount, setAmount] = useState(savedDraft?.amount ?? "");
  const baseCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const [currency, setCurrency] = useState<CurrencyCode>(savedDraft?.currency ?? (hybridLocal ? "ريال" : baseCurrency));
  const needsRate = !hybridLocal && currency !== baseCurrency;
  const [rate, setRate] = useState("");
  const [note, setNote] = useState(savedDraft?.note ?? "");
  const [documentNumber, setDocumentNumber] = useState(savedDraft?.documentNumber ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const saveBusyRef = useRef(false);
  const [now, setNow] = useState(() => new Date());
  const timeZone = ctx.workspace?.businessProfile?.timezone ?? DEFAULT_BUSINESS_TIME_ZONE;

  const draftFields = { id: documentId.current, fromAccountId, toAccountId, amount, currency, note, documentNumber };
  const draftJson = JSON.stringify(draftFields);
  const initialDraftJson = useRef(draftJson);
  const dirty = Boolean(savedDraft) || initialDraftJson.current !== draftJson;
  const pending = () => { if (!hybridLocal) return false; try { return new PendingSubmissionStore().has(ctx.uid, documentId.current); } catch { return true; } };
  const persist = () => !hybridLocal ? true : invalidDraft || completed.current ? false : writeUiState(ctx.uid, draftSlot, draftFields) && writeUiState(ctx.uid, "active-form", { kind: "screen", screenId: `simple-entry-${initialToAccountId ?? "default"}` });
  const discard = () => { if (saving || pending()) return false; const removed = !hybridLocal || (removeUiState(ctx.uid, draftSlot) && removeUiState(ctx.uid, "active-form")); if (removed) completed.current = true; return removed; };
  const leaveGuard = useUnsavedForm({ active: hybridLocal && flow.current.id === `simple-entry-${initialToAccountId ?? "default"}`,
    dirty, onClose: flow.pop, saveDraft: persist, discardDraft: discard });
  useBackLayer(hybridLocal && flow.current.id === `${draftSlot.startsWith("simple-entry") ? "simple-entry" : "currency-exchange"}-${draftSlot.split(":").slice(1).join(":")}` && (saving || pending()),
    () => { if (completed.current) return false; ctx.showToast("تحقّق من نتيجة الحفظ قبل المغادرة."); return true; }, 200);
  useLayoutEffect(() => { if (hybridLocal && dirty && !saving && !completed.current) persist(); }, [draftJson, dirty, hybridLocal]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const fromAcc = ctx.accounts.find((a) => a.id === fromAccountId);
  const toAcc = ctx.accounts.find((a) => a.id === toAccountId);
  const fromSummary = fromAcc ? computeAccountSummary(fromAcc, ctx.ledger) : null;
  const toSummary = toAcc ? computeAccountSummary(toAcc, ctx.ledger) : null;

  const swapAccounts = () => {
    keyboard.hide();
    setError("");
    setFromAccountId(toAccountId);
    setToAccountId(fromAccountId);
  };

  const saveEntry = async () => {
    keyboard.hide();
    if (saving || saveBusyRef.current) return;
    saveBusyRef.current = true;
    try {
    if (!persist()) { setError("تعذر حفظ حالة القيد محليًا."); return; }
    if (pending()) {
      setSaving(true);
      try { await createLedgerEntry(ctx.uid, { id: documentId.current, accountId: toAccountId, accountName: "" });
        completed.current = true; removeUiState(ctx.uid, draftSlot); removeUiState(ctx.uid, "active-form"); leaveGuard.closeAfterSave();
      } catch (error) { setError(error instanceof Error ? error.message : "تعذر التحقق من الحفظ"); }
      finally { setSaving(false); }
      return;
    }
    const numericAmount = formNumber(amount, 2);
    if (!fromAcc || !toAcc) {
      triggerHaptic("warning");
      setError("اختر حساب المصدر وحساب الوجهة أولًا.");
      return;
    }
    if (fromAcc.id === toAcc.id) {
      triggerHaptic("warning");
      setError("اختر حسابين مختلفين للقيد.");
      return;
    }
    if (numericAmount === null || numericAmount <= 0) {
      triggerHaptic("warning");
      setError("أدخل مبلغًا أكبر من صفر.");
      return;
    }
    const exchangeRate = needsRate ? formNumber(rate) : 1;
    if (exchangeRate === null || exchangeRate < 0.0001) {
      setError("أدخل سعر صرف صالحًا لا يقل عن 0.0001.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const { entryNumber: nextNum } = await createLedgerEntryRecord(ctx.uid, {
        id: documentId.current,
        accountId: toAcc.id,
        accountName: toAcc.name,
        counterpartAccountId: fromAcc.id,
        counterpartAccountName: fromAcc.name,
        kind: "simple-entry",
        typeLabel: "قيد بسيط",
        payment: "balance",
        direction: "credit",
        amount: numericAmount,
        currency,
        exchangeRate,
        details: note || `تحويل من ${fromAcc.name} إلى ${toAcc.name}`,
        documentNumber,
        deleted: false,
        entryDate: businessToday(ctx.workspace?.businessProfile?.timezone),
      });
      triggerHaptic("success");
      ctx.showToast(`تم حفظ القيد البسيط رقم #${nextNum} بنجاح`);
      completed.current = true;
      if (hybridLocal) { removeUiState(ctx.uid, draftSlot); removeUiState(ctx.uid, "active-form"); }
      if (hybridLocal) leaveGuard.closeAfterSave(); else flow.pop();
    } catch (error) {
      setError(error instanceof Error ? error.message : "تعذر حفظ القيد");
    } finally {
      setSaving(false);
    }
    } finally {
      saveBusyRef.current = false;
    }
  };

  return (
    <>
    <MobileScroll className="app-screen simple-entry-scroll">
      <main className="simple-entry-page" data-testid="simple-entry-screen">
        <fieldset disabled={invalidDraft || saving || pending()} style={{ display: "contents", border: 0 }}>
        <time className="simple-entry-time" dateTime={now.toISOString()}>
          <span>{now.toLocaleDateString("ar-SA", { timeZone, weekday: "long" })}</span>{" "}
          <bdi>
            {now.toLocaleDateString("en-GB", { timeZone })} {now.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: true })}
          </bdi>
        </time>
        <section className="simple-entry-account-group">
          <div className="simple-entry-combo-wrap">
            <AccountSelectCombobox
              accounts={ctx.accounts}
              value={fromAccountId}
              onChange={(nextId) => {
                setFromAccountId(nextId);
                setError("");
              }}
              label="من حساب"
              placeholder="اختر حساب المصدر"
              searchPlaceholder="ابحث عن حساب المصدر..."
              ariaLabel="حساب المصدر"
              searchAriaLabel="البحث عن حساب المصدر"
              triggerTestId="simple-entry-from-account"
              searchTestId="simple-entry-from-search"
              listTestId="simple-entry-from-list"
              clearTestId="simple-entry-from-clear"
              allowClear
              onClear={() => {
                setFromAccountId("");
                setError("");
              }}
              onAddAccount={() => ctx.openAccountReference((id) => {
                setFromAccountId(id);
                setError("");
              }, false, currency)}
              addTestId="simple-entry-from-account-add"
              addAccountAriaLabel="إضافة حساب مصدر جديد"
            />
          </div>
          <div className="simple-entry-balance">
            الرصيد: <bdi>{formatAmount(fromSummary?.presentation.netBalance ?? 0)}</bdi>
          </div>
        </section>
        <section className="simple-entry-account-group">
          <div className="simple-entry-combo-wrap">
            <AccountSelectCombobox
              accounts={ctx.accounts}
              value={toAccountId}
              onChange={(nextId) => {
                setToAccountId(nextId);
                setError("");
              }}
              label="إلى حساب"
              placeholder="اختر حساب الوجهة"
              searchPlaceholder="ابحث عن حساب الوجهة..."
              ariaLabel="حساب الوجهة"
              searchAriaLabel="البحث عن حساب الوجهة"
              triggerTestId="simple-entry-to-account"
              searchTestId="simple-entry-to-search"
              listTestId="simple-entry-to-list"
              clearTestId="simple-entry-to-clear"
              allowClear
              onClear={() => {
                setToAccountId("");
                setError("");
              }}
              onAddAccount={() => ctx.openAccountReference((id) => {
                setToAccountId(id);
                setError("");
              }, false, currency)}
              addTestId="simple-entry-to-account-add"
              addAccountAriaLabel="إضافة حساب وجهة جديد"
              leadingAction={
                <button
                  type="button"
                  className="simple-entry-swap"
                  data-testid="simple-entry-swap"
                  aria-label="تبديل حساب المصدر والوجهة"
                  onClick={swapAccounts}
                >
                  <TransferArrowsIcon />
                </button>
              }
            />
          </div>
          <div className="simple-entry-balance">
            الرصيد: <bdi>{formatAmount(toSummary?.presentation.netBalance ?? 0)}</bdi>
          </div>
        </section>
        <div className="simple-entry-amount-row outlined">
          <OutlinedAmountField
            label="المبلغ"
            ariaLabel="مبلغ القيد"
            testId="simple-entry-amount"
            currency={currency}
            value={amount}
            onChange={(next) => {
              setAmount(next);
              setError("");
            }}
            currencySlot={
              <QuickCreateField
                entityKind="currency"
                buttonAriaLabel="إضافة عملة جديدة للقيد"
                onQuickCreate={() => {
                  keyboard.hide();
                  ctx.openCurrencyReference((c) => {
                    setCurrency(c as CurrencyCode);
                    setRate("");
                    setError("");
                  }, "nameAr");
                }}
                testId="simple-entry-currency-quick-create"
              >
                <select
                  className="simple-entry-currency-inline"
                  aria-label="عملة القيد"
                  value={currency}
                  onChange={(event) => {
                    setCurrency(event.target.value as CurrencyCode);
                    setRate("");
                    setError("");
                  }}
                >
                  {ctx.currencyCodes.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </QuickCreateField>
            }
          />
        </div>
        {needsRate && <DocumentRateField currency={currency} base={baseCurrency} value={rate}
          onChange={value => { setRate(value); setError(""); }} />}
        <div className="simple-entry-note-row">
          <KeyboardInput
            data-testid="simple-entry-note"
            aria-label="بيان القيد"
            placeholder="اكتب البيان"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <KeyboardInput
          className="simple-entry-document"
          data-testid="simple-entry-document"
          aria-label="رقم مستند القيد"
          placeholder="رقم المستند"
          value={documentNumber}
          onChange={(event) => setDocumentNumber(event.target.value)}
        />
        {error ? (
          <p className="simple-entry-feedback error" role="alert">
            {error}
          </p>
        ) : null}
        </fieldset>
        <div className="simple-entry-actions">
          <button
            type="button"
            className="cancel"
            data-testid="simple-entry-universal-file-actions"
            onClick={() => {
              ctx.openUniversalDocActions({
                title: `مستند ومرفقات القيد البسيط`,
                sourceKind: "voucher",
                entityType: "voucher",
                entityId: documentId.current,
                defaultFormatId: "pdf",
                availableFormats: ["pdf", "txt", "json"],
                onOpenFileCenter: (tab) => ctx.openFileCenter(tab || "attachments"),
                onStatus: (msg) => ctx.showToast(msg),
                onBuildBytes: async (formatId) => {
                  const summaryObj = {
                    documentId: documentId.current,
                    fromAccount: fromAcc?.name || fromAccountId,
                    toAccount: toAcc?.name || toAccountId,
                    amount,
                    currency,
                    note,
                    documentNumber,
                  };
                  const textBody = `قيد بسيط\nمن: ${summaryObj.fromAccount}\nإلى: ${summaryObj.toAccount}\nالمبلغ: ${amount} ${currency}\nالبيان: ${note || "-"}\nرقم المستند: ${documentNumber || "-"}`;
                  if (formatId === "json") {
                    return { bytes: new TextEncoder().encode(JSON.stringify(summaryObj, null, 2)), fileName: `simple-entry-${documentNumber || "doc"}.json`, mimeType: "application/json" };
                  }
                  if (formatId === "txt") {
                    return { bytes: new TextEncoder().encode(textBody), fileName: `simple-entry-${documentNumber || "doc"}.txt`, mimeType: "text/plain;charset=utf-8" };
                  }
                  return { bytes: buildUniversalTextPdfBytes("ملخص قيد بسيط — NASQO ERP", textBody), fileName: `simple-entry-${documentNumber || "doc"}.pdf`, mimeType: "application/pdf" };
                },
              });
            }}
          >
            ملفات ومرفقات السند
          </button>
          <button className="save" data-testid="simple-entry-save" disabled={saving} onClick={saveEntry}>
            {saving ? "جارٍ الحفظ..." : pending() ? "التحقق من نتيجة الحفظ" : "حفظ"}
          </button>
          <button className="cancel" data-testid="simple-entry-cancel" onClick={hybridLocal ? leaveGuard.requestClose : flow.pop}>
            إلغاء
          </button>
        </div>
      </main>
    </MobileScroll>
    <UnsavedFormPrompt guard={leaveGuard} />
    {invalidDraft ? <div className="center-modal-layer" style={{ zIndex: 1000 }}>
      <section className="transaction-modal" style={{ zIndex: 1 }} role="alertdialog" aria-label="تعذر استعادة المسودة">
        <h2>تعذر استعادة المسودة بأمان</h2><p>أحد السجلات المرتبطة لم يعد متاحًا. لم تتغير المسودة المحفوظة.</p>
        <div className="form-modal-actions">
          <button onClick={() => { completed.current = true; leaveGuard.closeAfterSave(); }}>الاحتفاظ والرجوع</button>
          <button onClick={() => {
            const id = originalStoredDraft && typeof originalStoredDraft === "object" && "id" in originalStoredDraft ? String(originalStoredDraft.id) : "";
            try { if (id && new PendingSubmissionStore().has(ctx.uid, id)) { ctx.showToast("نتيجة الحفظ معلقة؛ تحقّق من السجل أولًا."); return; } } catch { return; }
            if (removeUiState(ctx.uid, draftSlot) && removeUiState(ctx.uid, "active-form")) setInvalidDraft(false);
          }}>تجاهل المسودة صراحةً</button>
        </div>
      </section>
    </div> : null}
    </>
  );
}

function CurrencyPage({ flow, initialAccountId }: { flow: FlowControls; initialAccountId?: string }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const hybridLocal = import.meta.env.VITE_NASQO_HYBRID === "1";
  const completed = useRef(false);
  const draftSlot = `currency-draft:${initialAccountId ?? "default"}`;
  const [originalStoredDraft] = useState(() => hybridLocal ? readUiState<unknown>(ctx.uid, draftSlot, null) : null);
  const [savedDraft] = useState(() => !hybridLocal ? null : readUiState<Record<string, string> | null>(ctx.uid, draftSlot, null,
    (value) => Boolean(value) && typeof value === "object" && ["id", "selectedAccountId", "fromCurrency", "toCurrency", "rate", "amount", "note", "mode", "settlement"].every((key) => typeof (value as Record<string, unknown>)[key] === "string") &&
      ctx.accounts.some((account) => account.id === (value as Record<string, unknown>).selectedAccountId) &&
      ["buy", "sell"].includes((value as Record<string, string>).mode) && ["account", "cash"].includes((value as Record<string, string>).settlement)));
  const [invalidDraft, setInvalidDraft] = useState(Boolean(originalStoredDraft) && !savedDraft);
  const documentId = useRef(savedDraft?.id ?? `currency_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
  const [selectedAccountId, setSelectedAccountId] = useState(savedDraft?.selectedAccountId ?? initialAccountId ?? ctx.workspace?.referenceDefaults?.accountId ?? "");
  const [fromCurrency, setFromCurrency] = useState<CurrencyCode>((savedDraft?.fromCurrency) ?? ctx.currencyCodes[1] ?? ctx.currencyCodes[0] ?? "ريال");
  const [toCurrency, setToCurrency] = useState<CurrencyCode>((savedDraft?.toCurrency) ?? ctx.workspace?.defaultCurrency ?? "ريال");
  const defaults=useRef(ctx.workspace?.referenceDefaults).current;
  const manualBox=useRef(Boolean(savedDraft));
  const [cashboxId,setCashboxId]=useState<number|undefined>(()=>savedDraft ? (savedDraft.cashboxId ? Number(savedDraft.cashboxId) : undefined) : resolveCashbox(defaults,ctx.cashboxes,toCurrency,ctx.accounts.find(a=>a.id===selectedAccountId)));
  const chooseAccount=(id:string)=>{setSelectedAccountId(id);if(!manualBox.current)setCashboxId(resolveCashbox(defaults,ctx.cashboxes,toCurrency,ctx.accounts.find(a=>a.id===id)));};
  const chooseCurrency=(c:CurrencyCode)=>{setToCurrency(c);setCashboxId(manualBox.current?eligibleCashbox(ctx.cashboxes,cashboxId,c):resolveCashbox(defaults,ctx.cashboxes,c,ctx.accounts.find(a=>a.id===selectedAccountId)));};
  const [rate, setRate] = useState((savedDraft?.rate) ?? "530");
  const [amount, setAmount] = useState((savedDraft?.amount) ?? "");
  const [note, setNote] = useState((savedDraft?.note) ?? "");
  const [mode, setMode] = useState<"buy" | "sell">((savedDraft?.mode as "buy" | "sell" | undefined) ?? "buy");
  const [settlement, setSettlement] = useState<"account" | "cash">((savedDraft?.settlement as "account" | "cash" | undefined) ?? "account");
  const [saving, setSaving] = useState(false);
  const saveBusyRef = useRef(false);
  const keyboard = useKeyboard();

  const draftFields = { id: documentId.current, selectedAccountId, fromCurrency, toCurrency, rate, amount, note, mode, settlement, cashboxId:cashboxId===undefined?"":String(cashboxId) };
  const draftJson = JSON.stringify(draftFields);
  const initialDraftJson = useRef(draftJson);
  const dirty = Boolean(savedDraft) || initialDraftJson.current !== draftJson;
  const pending = () => { if (!hybridLocal) return false; try { return new PendingSubmissionStore().has(ctx.uid, documentId.current); } catch { return true; } };
  const persist = () => !hybridLocal ? true : invalidDraft || completed.current ? false : writeUiState(ctx.uid, draftSlot, draftFields) && writeUiState(ctx.uid, "active-form", { kind: "screen", screenId: `currency-exchange-${initialAccountId ?? "default"}` });
  const discard = () => { if (saving || pending()) return false; const removed = !hybridLocal || (removeUiState(ctx.uid, draftSlot) && removeUiState(ctx.uid, "active-form")); if (removed) completed.current = true; return removed; };
  const leaveGuard = useUnsavedForm({ active: hybridLocal && flow.current.id === `currency-exchange-${initialAccountId ?? "default"}`,
    dirty, onClose: flow.pop, saveDraft: persist, discardDraft: discard });
  useBackLayer(hybridLocal && flow.current.id === `${draftSlot.startsWith("simple-entry") ? "simple-entry" : "currency-exchange"}-${draftSlot.split(":").slice(1).join(":")}` && (saving || pending()),
    () => { if (completed.current) return false; ctx.showToast("تحقّق من نتيجة الحفظ قبل المغادرة."); return true; }, 200);
  useLayoutEffect(() => { if (hybridLocal && dirty && !saving && !completed.current) persist(); }, [draftJson, dirty, hybridLocal]);

  const selectedAccount = ctx.accounts.find((a) => a.id === selectedAccountId) ;
  const isSameCurrency = fromCurrency === toCurrency;
  const quote = exchangeQuote(amount, isSameCurrency ? "1" : rate);

  const saveExchange = async () => {
    if (saving || saveBusyRef.current) return;
    saveBusyRef.current = true;
    try {
    if (!persist()) { ctx.showToast("تعذر حفظ حالة المصارفة محليًا."); return; }
    if (pending()) {
      setSaving(true);
      try { await createLedgerEntry(ctx.uid, { id: documentId.current, accountId: selectedAccountId, accountName: "" });
        completed.current = true; removeUiState(ctx.uid, draftSlot); removeUiState(ctx.uid, "active-form"); leaveGuard.closeAfterSave();
      } catch (error) { ctx.showToast(error instanceof Error ? error.message : "تعذر التحقق من الحفظ"); }
      finally { setSaving(false); }
      return;
    }
    if (!selectedAccount || (formNumber(amount, 2) ?? 0) <= 0) {
      triggerHaptic("warning");
      ctx.showToast("أدخل المبلغ واختر الحساب أولًا");
      return;
    }
    if (!quote) {
      triggerHaptic("warning");
      ctx.showToast("راجع مبلغ الصرف وسعره. أدنى سعر 0.0001 ويجب أن يكون الناتج موجبًا.");
      return;
    }
    const { source: parsedAmount, rate: parsedRate, converted } = quote;
    if(settlement==="cash"&&!eligibleCashbox(ctx.cashboxes,cashboxId,toCurrency)){ctx.showToast("اختر صندوقًا من عملة الناتج قبل الحفظ.");return;}
    if (isSameCurrency) {
      triggerHaptic("warning");
      ctx.showToast("اختر عملتين مختلفتين لإتمام عملية صرف العملات (أو أضف عملة من نافذة العملات)");
      return;
    }
    setSaving(true);
    try {
      const { entryNumber: nextNum } = await createLedgerEntryRecord(ctx.uid, {
        id: documentId.current,
        accountId: selectedAccount.id,
        accountName: selectedAccount.name,
        kind: "currency",
        typeLabel: mode === "buy" ? "صرف شراء" : "صرف بيع",
        payment: settlement === "cash" ? "cash" : "balance",
        ...(settlement==="cash" ? {cashboxId} : {}),
        direction: mode === "buy" ? "credit" : "debit",
        amount: converted,
        currency: toCurrency,
        exchangeRate: parsedRate,
        details: note || `صرف ${formatAmount(parsedAmount)} ${fromCurrency} بسعر ${parsedRate} -> ${toCurrency}`,
        deleted: false,
        entryDate: businessToday(ctx.workspace?.businessProfile?.timezone),
      });
      triggerHaptic("success");
      ctx.showToast(`تم حفظ عملية الصرف رقم #${nextNum}`);
      completed.current = true;
      if (hybridLocal) { removeUiState(ctx.uid, draftSlot); removeUiState(ctx.uid, "active-form"); }
      if (hybridLocal) leaveGuard.closeAfterSave(); else flow.pop();
    } catch (error) {
      ctx.showToast(error instanceof Error ? error.message : "تعذر حفظ المصارفة");
    } finally {
      setSaving(false);
    }
    } finally {
      saveBusyRef.current = false;
    }
  };

  return (
    <>
    <MobileScroll className="app-screen currency-page-scroll">
      <main className="currency-page" data-testid="currency-screen">
        <time className="currency-time">
          اليوم · {new Intl.DateTimeFormat("ar-SA", { timeZone: ctx.workspace?.businessProfile?.timezone ?? DEFAULT_BUSINESS_TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(new Date())}
        </time>
        <section className="currency-workspace">
          <fieldset disabled={invalidDraft || saving || pending()} style={{ display: "contents", border: 0 }}>
          <AccountSelectCombobox
            accounts={ctx.accounts}
            value={selectedAccount?.id ?? ""}
            onChange={chooseAccount}
            label="الحساب"
            placeholder="اختر الحساب"
            searchPlaceholder="ابحث عن الاسم هنا..."
            ariaLabel="الحساب"
            searchAriaLabel="البحث عن حساب الصرف"
            triggerTestId="currency-account-trigger"
            searchTestId="currency-account-search"
            listTestId="currency-account-list"
            addTestId="currency-account-add"
            onAddAccount={() => ctx.openAccountReference(chooseAccount, false, fromCurrency)}
            addAccountAriaLabel="إضافة حساب للصرف"
          />
          <div className="exchange-rate-card">
            <span>
              <small>من</small>
              <QuickCreateField
                entityKind="currency"
                buttonAriaLabel="إضافة عملة جديدة (من)"
                onQuickCreate={() => {
                  keyboard.hide();
                  ctx.openCurrencyReference((c) => setFromCurrency(c as CurrencyCode), "nameAr");
                }}
                testId="exchange-from-currency-quick-create"
              >
                <select
                  className="currency-rate-select"
                  aria-label="من عملة"
                  value={fromCurrency}
                  onChange={(e) => setFromCurrency(e.target.value as CurrencyCode)}
                >
                  {ctx.currencyCodes.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </QuickCreateField>
            </span>
            <ArrowLeftIcon />
            <span className="rate-value">
              <small>سعر الصرف</small>
              <KeyboardInput
                className="currency-rate-input"
                aria-label="سعر الصرف"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </span>
          </div>
          <div className="currency-entry-outlined">
            <OutlinedAmountField
              id="currency-amount"
              label={`المبلغ (${fromCurrency})`}
              testId="currency-amount"
              currency={fromCurrency}
              value={amount}
              onChange={(next) => setAmount(next)}
            />
          </div>
          <div className="exchange-rate-card">
            <span>
              <small>إلى</small>
              <QuickCreateField
                entityKind="currency"
                buttonAriaLabel="إضافة عملة جديدة (إلى)"
                onQuickCreate={() => {
                  keyboard.hide();
                  ctx.openCurrencyReference((c) => chooseCurrency(c as CurrencyCode), "nameAr");
                }}
                testId="exchange-to-currency-quick-create"
              >
                <select
                  className="currency-rate-select"
                  aria-label="إلى عملة"
                  value={toCurrency}
                  onChange={(e) => chooseCurrency(e.target.value as CurrencyCode)}
                >
                  {ctx.currencyCodes.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </QuickCreateField>
            </span>
            <ArrowLeftIcon />
            <span className="rate-value">
              <small>سعر الصرف</small>
              <strong>{isSameCurrency ? 1 : formNumber(rate) ?? "—"}</strong>
            </span>
          </div>
          <div className="currency-result">
            <small>المبلغ المقابل</small>
            <strong>{quote ? formatAmount(quote.converted) : "—"}</strong>
            <em>{toCurrency}</em>
          </div>
          <div className="currency-entry note-entry">
            {import.meta.env.VITE_NASQO_HYBRID !== "1" ? <CameraIcon /> : null}
            <label htmlFor="currency-note">
              <KeyboardInput
                id="currency-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="اكتب البيان"
              />
            </label>
            <button aria-label="مسح البيان" onClick={() => setNote("")}>
              <Cross2Icon />
            </button>
          </div>
          <div className="inline-radio-group" aria-label="نوع صرف العملات">
            <label className={mode === "buy" ? "selected green" : "green"}>
              <input type="radio" name="currency-mode" checked={mode === "buy"} onChange={() => setMode("buy")} /> شراء
            </label>
            <label className={mode === "sell" ? "selected red" : "red"}>
              <input type="radio" name="currency-mode" checked={mode === "sell"} onChange={() => setMode("sell")} /> بيع
            </label>
          </div>
          {settlement==="cash"?<div className="invoice-field-box"><span>الصندوق — {toCurrency}</span><QuickCreateField entityKind="cashbox" buttonAriaLabel="إضافة صندوق مصارفة" onQuickCreate={()=>{keyboard.hide();ctx.openCashboxReference((id)=>{manualBox.current=true;setCashboxId(id);},toCurrency);}} testId="exchange-cashbox-quick-create"><select aria-label="صندوق المصارفة" value={cashboxId??""} onChange={e=>{manualBox.current=true;setCashboxId(e.target.value?Number(e.target.value):undefined);}}><option value="">غير محدد</option>{ctx.cashboxes.filter(b=>eligibleCashbox(ctx.cashboxes,b.id,toCurrency)!==undefined).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></QuickCreateField></div>:null}
          <div className="inline-radio-group settlement-group" aria-label="طريقة المصادقة">
            <label className={settlement === "account" ? "selected" : ""}>
              <input
                type="radio"
                name="settlement"
                checked={settlement === "account"}
                onChange={() => setSettlement("account")}
              />{" "}
              مصادقة في حساب عميل
            </label>
            <label className={settlement === "cash" ? "selected" : ""}>
              <input
                type="radio"
                name="settlement"
                checked={settlement === "cash"}
                onChange={() => setSettlement("cash")}
              />{" "}
              مصادقة نقدية في الصندوق
            </label>
          </div>
          </fieldset>
          <div className="form-modal-actions currency-actions">
            <button className="cancel" onClick={hybridLocal ? leaveGuard.requestClose : flow.pop}>
              إلغاء
            </button>
            <button className="save" data-testid="currency-save" disabled={saving} onClick={saveExchange}>
              {saving ? "جارٍ الحفظ..." : pending() ? "التحقق من نتيجة الحفظ" : "حفظ"}
            </button>
          </div>
        </section>
      </main>
    </MobileScroll>
    <UnsavedFormPrompt guard={leaveGuard} />
    {invalidDraft ? <div className="center-modal-layer" style={{ zIndex: 1000 }}>
      <section className="transaction-modal" style={{ zIndex: 1 }} role="alertdialog" aria-label="تعذر استعادة المسودة">
        <h2>تعذر استعادة المسودة بأمان</h2><p>أحد السجلات المرتبطة لم يعد متاحًا. لم تتغير المسودة المحفوظة.</p>
        <div className="form-modal-actions">
          <button onClick={() => { completed.current = true; leaveGuard.closeAfterSave(); }}>الاحتفاظ والرجوع</button>
          <button onClick={() => {
            const id = originalStoredDraft && typeof originalStoredDraft === "object" && "id" in originalStoredDraft ? String(originalStoredDraft.id) : "";
            try { if (id && new PendingSubmissionStore().has(ctx.uid, id)) { ctx.showToast("نتيجة الحفظ معلقة؛ تحقّق من السجل أولًا."); return; } } catch { return; }
            if (removeUiState(ctx.uid, draftSlot) && removeUiState(ctx.uid, "active-form")) setInvalidDraft(false);
          }}>تجاهل المسودة صراحةً</button>
        </div>
      </section>
    </div> : null}
    </>
  );
}

function WhatsAppSettingsPage({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const [provider, setProvider] = useState<"nasqo" | "external">(ctx.workspace?.whatsappProvider ?? "nasqo");
  const [instantEnabled, setInstantEnabled] = useState(ctx.workspace?.whatsappInstantEnabled ?? false);
  const [phone, setPhone] = useState(ctx.workspace?.whatsappPhone ?? "");
  const [saving, setSaving] = useState(false);

  const saveSettings = async () => {
    if (!ctx.workspace) return;
    setSaving(true);
    try {
      await saveWorkspaceSettings(ctx.uid, {
        ...ctx.workspace,
        whatsappProvider: provider,
        whatsappInstantEnabled: instantEnabled,
        whatsappPhone: phone,
      });
      ctx.showToast("تم حفظ إعدادات إشعارات الواتساب بنجاح");
    } finally {
      setSaving(false);
    }
  };

  return (
    <MobileScroll className="whatsapp-settings-scroll">
      <main className="whatsapp-settings-page" data-testid="whatsapp-settings-screen">
        <button className="whatsapp-back" aria-label="رجوع" onClick={flow.pop}>
          <ArrowLeftIcon />
        </button>
        <section className="whatsapp-brand">
          <span>
            <MobileIcon />
          </span>
          <strong>{ctx.workspace?.companyName || "نسقو برو"}</strong>
          <small>إدارة إشعارات واتساب</small>
        </section>
        <section className="whatsapp-settings-card">
          <h2>
            <ChatBubbleIcon /> إعدادات إشعارات الواتساب
          </h2>
          <div className="provider-choice" role="group" aria-label="مزود خدمة واتساب">
            <button aria-pressed={provider === "external"} onClick={() => setProvider("external")}>
              <span className="radio-dot" /> خدمة خارجية
            </button>
            <button aria-pressed={provider === "nasqo"} onClick={() => setProvider("nasqo")}>
              <span className="radio-dot" /> نسقو برو
            </button>
          </div>
          <label className="settings-toggle">
            <span>تفعيل نظام الرسائل الفورية عبر الواتساب</span>
            <input
              type="checkbox"
              checked={instantEnabled}
              onChange={(event) => setInstantEnabled(event.target.checked)}
            />
          </label>
          <label className="settings-input" htmlFor="whatsapp-phone">
            <PersonIcon />
            <KeyboardInput
              id="whatsapp-phone"
              data-testid="whatsapp-phone"
              inputMode="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="أدخل رقم الهاتف التجاري"
            />
            {!phone ? <ExclamationTriangleIcon className="warning-icon" /> : null}
          </label>
          <button
            className="whatsapp-save"
            data-testid="whatsapp-save"
            disabled={saving}
            onClick={saveSettings}
          >
            {saving ? "جارٍ الحفظ..." : "حفظ إعدادات الواتساب"}
          </button>
          <div className="account-info">
            <h3>
              <InfoCircledIcon /> معلومات الحساب
            </h3>
            <p>
              <span>الحساب السحابي:</span>
              <strong>{ctx.userEmail || "مرتبط"}</strong>
            </p>
            <p>
              <span>رقم الواتساب المسجل:</span>
              <strong>{phone || "غير محدد"}</strong>
            </p>
            <p>
              <span>إرسال الإشعارات:</span>
              <strong>{instantEnabled ? "مفعل" : "متوقف"}</strong>
            </p>
          </div>
        </section>
      </main>
    </MobileScroll>
  );
}

function FinancialFooter({
  debit,
  credit,
  balance,
  compact = false,
  hidePrimaryAction = false,
  menuLabel,
  onPrimary,
  onMenu,
}: {
  debit: string;
  credit: string;
  balance: string;
  compact?: boolean;
  hidePrimaryAction?: boolean;
  menuLabel?: string;
  onPrimary: () => void;
  onMenu: () => void;
}) {
  const cls = [
    "financial-footer",
    compact ? "compact" : "",
    hidePrimaryAction ? "totals-only" : "",
    "with-balance",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={cls}>
      {!hidePrimaryAction ? (
        <button
          className="footer-primary-action"
          aria-label={compact ? "تحويل الرصيد" : "إضافة عملية"}
          onClick={onPrimary}
        >
          {compact ? <SwitchIcon /> : <PlusIcon />}
        </button>
      ) : null}
      <div>
        <span>عليه</span>
        <strong>{debit}</strong>
      </div>
      <div>
        <span>له</span>
        <strong>{credit}</strong>
      </div>
      <div>
        <span>الرصيد</span>
        <strong>{balance}</strong>
      </div>
      <button className="footer-menu" aria-label={menuLabel || "خيارات الرصيد"} onClick={onMenu}>
        <HamburgerMenuIcon />
      </button>
    </div>
  );
}

function AppDrawer({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (target: DrawerTarget) => void;
}) {
  const ctx = useWorkspace();
  const isHybridUi = import.meta.env.VITE_NASQO_HYBRID === "1";
  const sections: {
    title?: string;
    items: { label: string; ariaLabel?: string; icon: IconComponent; target?: DrawerTarget; action?: () => void }[];
  }[] = [
    {
      items: [
        { label: "الرئيسية", icon: HomeIcon, target: "dashboard" },
        ...(!isHybridUi
          ? [
              { label: "أدوات العمل الموسعة", icon: LayersIcon, action:()=>{onClose();ctx.flowRef.current?.push({id:"workspace-tools",footerHeight:68,footer:flow=><DashboardBottomNav flow={flow}/>,headerHeight:58,header:flow=><SimpleAppHeader title="أدوات العمل" onBack={flow.pop}/>,render:flow=><WorkspaceToolsPage flow={flow}/>});} },
            ]
          : []),
        { label: "لوحة المبيعات والمخزون", icon: CardStackIcon, target: "analytics-dashboard" },
        { label: "الحركة اليومية", icon: ActivityLogIcon, target: "daily-journal" },
        ...(!isHybridUi
          ? [
              { label: "الرسائل الفورية واتساب", icon: MobileIcon, target: "whatsapp" as DrawerTarget },
              { label: "حركة المخزون", icon: ReaderIcon, target: "inventory-report" as DrawerTarget },
            ]
          : []),
        { label: "عروض الأسعار", icon: FileTextIcon, target: "quotes" },
        { label: "الطلبيات", icon: FilePlusIcon, target: "orders" },
        { label: "سلة المحذوفات", icon: TrashIcon, target: "trash" },
        { label: "الكاشير", icon: ReaderIcon, action: () => { onClose(); ctx.openCashier(); } },
        { label: "مراجع المستندات الافتراضية", icon: GearIcon, action: () => { onClose(); ctx.flowRef.current?.push(referenceDefaultsScreen()); } },
        { label: "إعدادات الكاشير", icon: GearIcon, action: () => { onClose(); ctx.flowRef.current?.push(cashierSettingsScreen()); } },
        { label: "الإعدادات", icon: GearIcon, target: "settings" },
      ],
    },
    {
      title: "الأصناف والمخازن",
      items: [
        { label: "ملف الأصناف", icon: BackpackIcon, target: "items" },
        { label: "المخازن", icon: CubeIcon, target: "warehouses" },
        { label: "أرصدة المخزون", icon: LayersIcon, target: "warehouse-balances" },
        { label: "حركة المخزون", icon: ActivityLogIcon, target: "inventory-report" },
        { label: "التحويلات المخزنية", icon: SwitchIcon, target: "inventory-transfers" },
        { label: "الجرد والتسويات", icon: GearIcon, target: "inventory-reconciliation" },
        { label: "تقييم المخزون", icon: BarChartIcon, target: "inventory-valuation" },
        { label: "إضافة بطاقة صنف", icon: PlusIcon, action: () => { onClose(); ctx.openInventoryAdd(); } },
      ],
    },
    {
      title: "الحسابات",
      items: [
        { label: "دليل الحسابات", icon: LayersIcon, target: "accounts" },
        { label: "جميع الحسابات", icon: PeopleIcon, action: () => { onClose(); ctx.openChartOfAccounts(); } },
        { label: "إدارة العملات", icon: CardStackIcon, action: () => { onClose(); ctx.openCurrenciesManager(); } },
        { label: "صرف عملات", icon: SwitchIcon, target: "currency" },
        { label: "استيراد الحسابات من ملف", icon: TableIcon, action: () => { onClose(); ctx.triggerCsvImport(); } },
      ],
    },
    ...(isHybridUi
      ? [
          {
            title: "الإدارة المساندة",
            items: [
              { label: "مركز الإدارة المتقدمة (عرض وسجلات)", icon: RocketIcon, target: "erp-hub" as DrawerTarget },
              { label: "القوائم المالية والأستاذ العام", icon: BarChartIcon, target: "erp-finance" as DrawerTarget },
            ],
          },
        ]
      : [
          {
            title: "الإدارة المتقدمة",
            items: [
              { label: "مركز الإدارة المتقدمة", icon: RocketIcon, target: "erp-hub" as DrawerTarget },
              { label: "القوائم المالية والأستاذ العام", icon: BarChartIcon, target: "erp-finance" as DrawerTarget },
              { label: "الموارد البشرية والرواتب", icon: PersonIcon, target: "erp-hr" as DrawerTarget },
              { label: "نقطة البيع ومتابعة العملاء", icon: CardStackIcon, target: "erp-crm" as DrawerTarget },
              { label: "أوامر الشراء وسلسلة التوريد", icon: BackpackIcon, target: "erp-procurement" as DrawerTarget },
              { label: "التصنيع ومراكز التكلفة", icon: LayersIcon, target: "erp-manufacturing" as DrawerTarget },
            ],
          },
        ]),
    {
      title: "الملفات والمشاركة",
      items: [
        { label: "مركز الملفات والمشاركة", icon: FileTextIcon, action: () => { onClose(); ctx.openFileCenter("exports"); } },
        { label: "صندوق الملفات الواردة", icon: DownloadIcon, action: () => { onClose(); ctx.openFileCenter("incoming"); } },
      ],
    },
    {
      title: "الجلسة",
      items: [
        { label: import.meta.env.VITE_NASQO_HYBRID === "1" ? "تسجيل الخروج من Google" : "تسجيل الخروج", icon: LockClosedIcon, action: ctx.handleSignOut },
      ],
    },
  ];

  return (
    <div className={open ? "drawer-layer open" : "drawer-layer"} aria-hidden={!open} inert={!open}>
      {open ? (
        <>
          <button className="drawer-backdrop" onClick={onClose} aria-label="إغلاق القائمة" />
          <button className="drawer-toolbar-close" onClick={onClose} aria-label="إغلاق">
            <ArrowRightIcon />
          </button>
        </>
      ) : null}
      <aside className="app-drawer" aria-label="قائمة نسقو">
        {open ? (
          <MobileScroll className="drawer-scroll">
            <div className="drawer-brand-hero">
              <span className="drawer-hero-mark">
                {ctx.extendedSettings.logoDataUrl ? (
                  <img
                    src={ctx.extendedSettings.logoDataUrl}
                    alt="شعار المنشأة"
                    className="drawer-custom-logo-img"
                    draggable={false}
                  />
                ) : (
                  <img
                    src={APP_ICON_URL}
                    alt="شعار نسقو برو"
                    className="app-brand-icon-img"
                    draggable={false}
                  />
                )}
              </span>
              <strong>
                {!ctx.workspace?.companyName || ctx.workspace.companyName === "نسقو برو ERP"
                  ? "نسقو برو"
                  : ctx.workspace.companyName}
              </strong>
              <small>
                {!ctx.userEmail || ctx.userEmail === "erp@nasqo.local" || ctx.userEmail === "account@nasqo.local"
                  ? "إدارة الحسابات والمبيعات"
                  : ctx.userEmail}
              </small>
            </div>
            <div className="drawer-sections">
              {sections.map((section, index) => (
                <section key={section.title ?? index}>
                  {section.title ? <h3>{section.title}</h3> : null}
                  {section.items.map((item) => (
                    <button
                      key={item.label}
                      aria-label={item.ariaLabel}
                      onClick={() => {
                        if (item.action) {
                          item.action();
                        } else if (item.target) {
                          onNavigate(item.target);
                        }
                      }}
                    >
                      <item.icon />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </section>
              ))}
            </div>
          </MobileScroll>
        ) : null}
      </aside>
    </div>
  );
}


function DashboardAddMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  if (!open) return null;
  const actions = [
    { label: "إضافة حساب جديد", action: () => ctx.openAccountCreate("extended") },
    { label: "تعديل بيانات حساب", action: () => ctx.openAccountEdit() },
    { label: "سند جديد", action: () => ctx.openTransaction() },
    { label: "حوالة جديدة", action: () => ctx.openTransferModal() },
    { label: "فاتورة جديدة", action: () => ctx.openInvoice() },
    { label: "إضافة مردود جديد", action: () => ctx.openVendorInvoice(ctx.accounts[0], "return") },
    { label: "إضافة عرض سعر", action: () => ctx.openVendorInvoice(ctx.accounts[0], "quote") },
    { label: "إضافة طلبية", action: () => ctx.openVendorInvoice(ctx.accounts[0], "order") },
    { label: "قيد بسيط", action: () => ctx.flowRef.current?.push(simpleEntryScreen()) },
    { label: "إضافة بطاقة صنف", action: ctx.openInventoryAdd },
  ];
  return (
    <div className="dashboard-add-layer" data-testid="dashboard-add-menu">
      <button className="context-menu-backdrop" aria-label="إغلاق قائمة الإضافة" onClick={onClose} />
      <aside className="dashboard-add-menu" role="menu" aria-label="إضافة وإدارة الحسابات">
        {actions.map((item) => (
          <button
            role="menuitem"
            key={item.label}
            onClick={() => {
              onClose();
              item.action();
            }}
          >
            {item.label}
          </button>
        ))}
      </aside>
    </div>
  );
}

function ExportSideMenu({
  open,
  kind = "statement",
  onClose,
  onSelectAction,
}: {
  open: boolean;
  kind?: ExportKind;
  onClose: () => void;
  onSelectAction: (action: "pdf-print" | "pdf-share" | "excel" | "excel-share" | "balance" | "import") => void;
}) {
  const items: {
    key: "pdf-print" | "pdf-share" | "excel" | "excel-share" | "balance" | "import";
    label: string;
    icon: IconComponent;
    tone: string;
  }[] = [
    { key: "pdf-print", label: "طباعة / حفظ PDF", icon: FileTextIcon, tone: "pdf" },
    { key: "pdf-share", label: "مشاركة ملخص الرصيد", icon: Share1Icon, tone: "share" },
    { key: "excel", label: "تصدير إلى ملف Excel", icon: TableIcon, tone: "excel" },
    { key: "balance", label: "طباعة مصادقة الرصيد", icon: CardStackIcon, tone: "balance" },
  ];
  if (!open) return null;
  const visibleItems =
    kind === "purchases"
      ? [
          ...items.slice(0, 3),
          { key: "import" as const, label: "استيراد الحسابات من ملف", icon: TableIcon, tone: "excel" },
        ]
      : kind === "inventory"
        ? items.slice(0, 3)
        : items;

  return (
    <div className="export-menu-layer" data-testid="export-menu">
      <button className="export-menu-backdrop" onClick={onClose} aria-label="إغلاق قائمة التصدير" />
      <aside
        className={`export-side-menu ${kind === "inventory" ? "inventory-export-menu" : kind === "purchases" ? "purchases-export-menu" : ""}`}
        aria-label="خيارات التصدير"
      >
        {visibleItems.map((item) => (
          <button key={item.label} onClick={() => onSelectAction(item.key)}>
            <item.icon className={item.tone} />
            <span>{item.label}</span>
          </button>
        ))}
      </aside>
    </div>
  );
}

function AccountPickerModal({
  open,
  title = "كشف حساب",
  onClose,
  onAddAccount,
  onConfirm,
}: {
  open: boolean;
  title?: string;
  onClose: () => void;
  onAddAccount: () => void;
  onConfirm: (account: AccountRecord) => void;
}) {
  const ctx = useWorkspace();
  const isHybridUi = import.meta.env.VITE_NASQO_HYBRID === "1";
  const [selectedId, setSelectedId] = useState(ctx.accounts[0]?.id ?? "");
  const [optionsOpen, setOptionsOpen] = useState(isHybridUi);
  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const keyboard = useKeyboard();
  useEffect(() => {
    if (!open || !isHybridUi) return;
    setOptionsOpen(true);
    const frame = requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, isHybridUi]);
  const close = () => {
    keyboard.hide();
    setOptionsOpen(false);
    setSearch("");
    onClose();
  };
  if (!open) return null;
  const selected = ctx.accounts.find((a) => a.id === selectedId) ?? ctx.accounts[0];
  const filteredAccounts = rankAccountSearchMatches(ctx.accounts, search);
  const normalizedItemQ = isHybridUi && title === "البحث السريع" ? normalizeArabicSearch(search) : "";
  const matchedCatalogItems = normalizedItemQ
    ? ctx.inventory
        .filter((i) => matchesArabicSearch(`${i.name} ${i.sku ?? ""} ${i.classification ?? ""}`, normalizedItemQ))
        .slice(0, 12)
    : [];

  return (
    <div className="center-modal-layer" data-testid="account-picker-modal">
      <button className="center-modal-backdrop" onClick={close} aria-label="إغلاق اختيار الحساب" />
      <section className="account-picker-modal" role="dialog" aria-modal="true" aria-labelledby="account-picker-title">
        <h2 id="account-picker-title">{title}</h2>
        <div className="account-picker-search-wrap">
          <label className="account-picker-search reference-search" htmlFor="account-picker-search">
            <span>{isHybridUi && title === "البحث السريع" ? "ابحث في الحسابات والأصناف" : "ابحث عن الاسم هنا"}</span>
            <KeyboardInput
              ref={searchInputRef}
              id="account-picker-search"
              aria-label="البحث عن الحساب"
              data-testid="account-picker-search-input"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setOptionsOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && filteredAccounts.length > 0) {
                  event.preventDefault();
                  keyboard.hide();
                  setSearch("");
                  setOptionsOpen(false);
                  if (isHybridUi) {
                    onConfirm(filteredAccounts[0]);
                  } else {
                    setSelectedId(filteredAccounts[0].id);
                  }
                }
              }}
            />
          </label>
          {search ? (
            <button
              type="button"
              className="account-picker-clear"
              aria-label="مسح بحث الحساب"
              onClick={() => setSearch("")}
            >
              <Cross2Icon />
            </button>
          ) : null}
        </div>
        <p>أو حدد الحساب من هنا</p>
        <div className="account-select-wrap">
          <div className="account-select-row">
            <button
              className="account-add"
              onClick={() => {
                keyboard.hide();
                setOptionsOpen(false);
                onAddAccount();
              }}
              aria-label="إضافة حساب"
            >
              <PlusIcon />
            </button>
            <button
              className="account-select"
              onClick={() => {
                keyboard.hide();
                setOptionsOpen((value) => !value);
              }}
              aria-label="اختيار حساب لكشف الحساب"
              aria-expanded={optionsOpen}
            >
              <span>{selected?.name || "لا توجد حسابات"}</span>
              <ChevronDownIcon />
            </button>
          </div>
          {optionsOpen ? (
            <div className="account-options" role="listbox" aria-label="الحسابات">
              {filteredAccounts.length ? (
                filteredAccounts.slice(0, 80).map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    role="option"
                    aria-selected={acc.id === selected?.id}
                    onClick={() => {
                      keyboard.hide();
                      setSearch("");
                      setOptionsOpen(false);
                      if (isHybridUi) {
                        onConfirm(acc);
                      } else {
                        setSelectedId(acc.id);
                      }
                    }}
                  >
                    <span>{acc.name}</span>
                    <small className="account-option-meta">
                      #{acc.codeNumber}
                      {acc.phone ? ` · ${acc.phone}` : ""}
                    </small>
                  </button>
                ))
              ) : matchedCatalogItems.length === 0 ? (
                <p className="account-search-empty" role="status">
                  لا توجد نتائج مطابقة لـ «{search.trim()}»
                </p>
              ) : null}
              {matchedCatalogItems.map((item) => (
                <button
                  key={`item:${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    keyboard.hide();
                    setSearch("");
                    setOptionsOpen(false);
                    onClose();
                    ctx.flowRef.current?.push(itemsScreen("edit", item.id));
                  }}
                >
                  <span>صنف: {item.name}</span>
                  <small className="account-option-meta">
                    {item.sku ? `باركود: ${item.sku}` : item.unit}
                  </small>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="account-picker-actions">
          <button className="cancel" onClick={close}>
            إلغاء
          </button>
          <button
            className="confirm"
            onClick={() => {
              if (!selected) {
                triggerHaptic("warning");
                ctx.showToast("لا توجد حسابات بعد — اضغط + لإضافة حساب جديد");
                return;
              }
              keyboard.hide();
              setOptionsOpen(false);
              setSearch("");
              onConfirm(selected);
            }}
          >
            موافق
          </button>
        </div>
      </section>
    </div>
  );
}

function TransactionModal({
  open,
  initialAccount,
  initialDirection,
  editingEntry,
  onClose,
}: {
  open: boolean;
  initialAccount?: AccountRecord;
  initialDirection?: "debit" | "credit";
  editingEntry?: LedgerEntryRecord;
  onClose: () => void;
}) {
  const ctx = useWorkspace();
  const defaultsRef=useRef(ctx.workspace?.referenceDefaults);
  const referenceAccount=initialAccount ?? ctx.accounts.find(a=>a.id===ctx.workspace?.referenceDefaults?.accountId);
  const referenceCurrency=editingEntry?.currency ?? referenceAccount?.currency ?? ctx.workspace?.defaultCurrency ?? "ريال";
  const initialBox=()=>editingEntry ? editingEntry.cashboxId : resolveCashbox(defaultsRef.current,ctx.cashboxes,referenceCurrency,referenceAccount);
  const manualCashbox=useRef(false);
  const scope = ctx.workspace?.id ?? ctx.uid;
  const [accountId, setAccountId] = useState(
    editingEntry?.accountId ?? referenceAccount?.id ?? "",
  );
  const hybridLocal = import.meta.env.VITE_NASQO_HYBRID === "1";
  const localDraftId = useRef("");
  const [cashboxId, setCashboxId] = useState<number | undefined>(
    initialBox(),
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    referenceCurrency,
  );
  const baseCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const needsRate = !hybridLocal && currency !== baseCurrency;
  const initialRate = editingEntry ? normalizeNumericString(editingEntry.exchangeRate) : "";
  const [rate, setRate] = useState(initialRate);
  const [amount, setAmount] = useState(editingEntry ? String(editingEntry.amount) : "");
  const [note, setNote] = useState(editingEntry?.details ?? "");
  const [payment, setPayment] = useState<"cash" | "balance">(
    editingEntry?.payment === "balance" ? "balance" : "cash",
  );
  const [direction, setDirection] = useState<"debit" | "credit">(editingEntry?.direction ?? initialDirection ?? "debit");
  const [expenseCategory, setExpenseCategory] = useState(editingEntry?.expenseCategory ?? "");
  const [saving, setSaving] = useState(false);
  const saveBusyRef = useRef(false);
  const keyboard = useKeyboard();
  const errorRef = useRef<HTMLDivElement>(null);
  const [txError, setTxError] = useState<{ field?: "account" | "amount" | "rate" | "submit"; message: string } | null>(null);
  useEffect(() => {
    if (txError) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [txError]);
  const amountInputRef = useRef<HTMLInputElement>(null);
  const receiptViewport = useInvoiceViewport(open, ".transaction-fields");
  const [draftReady, setDraftReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const completed = useRef(false);
  const initialFields = useRef("");
  const fields = { accountId, cashboxId, currency, amount, note, payment, direction, expenseCategory };
  const fieldJson = JSON.stringify(fields);
  const dirty = draftReady && (restored || fieldJson !== initialFields.current || (needsRate && rate !== initialRate));
  const draft = { version: 1, entryId: localDraftId.current, editingEntryId: editingEntry?.id ?? "", fields };
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const persistDraft = () => !hybridLocal || (writeUiState(scope, "transaction-draft", latestDraft.current) &&
    writeUiState(scope, "active-form", { kind: "transaction", accountId, editingEntryId: editingEntry?.id }));
  const pendingReceipt = () => {
    if (!hybridLocal || editingEntry || !localDraftId.current) return false;
    try { return new PendingSubmissionStore().has(ctx.uid, localDraftId.current); }
    catch { return true; }
  };
  const discardDraft = () => {
    if (saving || pendingReceipt()) return false;
    const removed = !hybridLocal || (removeUiState(scope, "transaction-draft") && removeUiState(scope, "active-form"));
    if (removed) completed.current = true;
    return removed;
  };
  const finishSave = () => {
    completed.current = true;
    if (hybridLocal) { removeUiState(scope, "transaction-draft"); removeUiState(scope, "active-form"); }
    onClose();
  };
  const leaveGuard = useUnsavedForm({
    active: open, dirty, onClose: () => { keyboard.hide(); onClose(); },
    saveDraft: () => !saving && persistDraft(), discardDraft,
  });
  const requestClose = () => {
    keyboard.hide();
    if (saving) { ctx.showToast("انتظر تأكيد الحفظ قبل إغلاق السند."); return; }
    leaveGuard.requestClose();
  };
  useBackLayer(open && saving, () => { requestClose(); return true; }, 110);

  useEffect(() => {
    if (!open) { setDraftReady(false); return; }
    completed.current = false;
    defaultsRef.current=ctx.workspace?.referenceDefaults;
    const defaults = {
      accountId: editingEntry?.accountId ?? referenceAccount?.id ?? "",
      cashboxId: initialBox(),
      currency: referenceCurrency,
      amount: editingEntry ? String(editingEntry.amount) : "", note: editingEntry?.details ?? "",
      payment: editingEntry?.payment === "balance" ? "balance" as const : "cash" as const,
      direction: editingEntry?.direction ?? initialDirection ?? "debit", expenseCategory: editingEntry?.expenseCategory ?? "",
    };
    const saved = hybridLocal ? readUiState<typeof draft | null>(scope, "transaction-draft", null, (value) => {
      if (!value || typeof value !== "object") return false;
      const candidate = value as typeof draft;
      const f = candidate.fields;
      return candidate.version === 1 && typeof candidate.entryId === "string" && /^voucher_[A-Za-z0-9_]+$/.test(candidate.entryId) &&
        candidate.editingEntryId === (editingEntry?.id ?? "") && Boolean(f) &&
        [f.accountId, f.currency, f.amount, f.note, f.expenseCategory].every((v) => typeof v === "string") &&
        ["cash", "balance"].includes(f.payment) && ["debit", "credit"].includes(f.direction) &&
        (f.cashboxId === undefined || typeof f.cashboxId === "number") &&
        (f.cashboxId === undefined || ctx.cashboxes.some((cashbox) => cashbox.id === f.cashboxId)) &&
        ctx.accounts.some((a) => a.id === f.accountId) && ctx.currencyCodes.includes(f.currency) &&
        (!initialAccount || initialAccount.id === f.accountId) &&
        (!candidate.editingEntryId || ctx.ledger.some((e) => e.id === candidate.editingEntryId && !e.deleted));
    }) : null;
    const next = saved?.fields ?? defaults;
    localDraftId.current = saved?.entryId ?? `voucher_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    initialFields.current = JSON.stringify(defaults);
    manualCashbox.current=Boolean(editingEntry||saved);
    setRestored(Boolean(saved));
    setRate(initialRate);
    setTxError(null); setAccountId(next.accountId); setCashboxId(next.cashboxId); setCurrency(next.currency);
    setAmount(next.amount); setNote(next.note); setPayment(next.payment); setDirection(next.direction);
    setExpenseCategory(next.expenseCategory); setDraftReady(true);
    // Snapshot refreshes must not reset an open user's fields or operation ID.
  }, [open, scope, editingEntry?.id, initialAccount?.id, initialDirection]);

  useEffect(() => {
    if (!hybridLocal || !open || !dirty || completed.current) return;
    persistDraft();
    const checkpoint = () => { if (!completed.current) persistDraft(); };
    window.addEventListener("pagehide", checkpoint);
    window.addEventListener("nasqo:checkpoint", checkpoint);
    document.addEventListener("visibilitychange", checkpoint);
    return () => {
      window.removeEventListener("pagehide", checkpoint);
      window.removeEventListener("nasqo:checkpoint", checkpoint);
      document.removeEventListener("visibilitychange", checkpoint);
    };
  }, [hybridLocal, open, dirty, fieldJson, scope]);

  const chooseCashbox=(id:number|undefined)=>{manualCashbox.current=true;setCashboxId(id);};
  const chooseAccount=(id:string)=>{setAccountId(id);if(!manualCashbox.current)setCashboxId(resolveCashbox(defaultsRef.current,ctx.cashboxes,currency,ctx.accounts.find(a=>a.id===id)));};
  const chooseCurrency = (value: CurrencyCode) => {
    setCurrency(value);
    setRate(value === editingEntry?.currency ? initialRate : "");
    if (txError?.field === "rate") setTxError(null);
    setCashboxId(manualCashbox.current ? eligibleCashbox(ctx.cashboxes, cashboxId, value)
      : resolveCashbox(defaultsRef.current, ctx.cashboxes, value, ctx.accounts.find(a => a.id === accountId)));
  };
  if (!open) return null;

  const voucherAccounts=hybridLocal?ctx.accounts.filter(a=>a.currency===currency&&!a.isCashAccount&&!a.note?.startsWith("nasqo:system:")):ctx.accounts;
  const voucherCashboxes=hybridLocal?ctx.cashboxes.filter(cb=>cb.currencyCode===currency&&cb.isActive!==false&&cb.state!==0):ctx.cashboxes;
  const effectiveCashboxId=eligibleCashbox(ctx.cashboxes,cashboxId,currency);
  const selectedAccount = voucherAccounts.find((a) => a.id === accountId);
  const summary = selectedAccount ? computeAccountSummary(selectedAccount, ctx.ledger, currency) : null;
  const currentTime = new Intl.DateTimeFormat("ar-SA", {
    timeZone: ctx.workspace?.businessProfile?.timezone ?? DEFAULT_BUSINESS_TIME_ZONE,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());

  const save = async (andPrint = false) => {
    if (saving || saveBusyRef.current || !draftReady) return;
    saveBusyRef.current = true;
    try {
    if (hybridLocal && !persistDraft()) {
      setTxError({ field: "submit", message: "تعذر حفظ المسودة محليًا؛ لم يُرسل السند." });
      return;
    }
    if (pendingReceipt()) {
      setSaving(true);
      try {
        await createLedgerEntry(ctx.uid, { id: localDraftId.current, accountId,
          accountName: ctx.accounts.find((account) => account.id === accountId)?.name ?? "" });
        finishSave();
        ctx.showToast("تم التحقق من السند المحفوظ سابقًا دون إعادة ترحيل.");
      } catch (error) {
        setTxError({ field: "submit", message: error instanceof Error ? error.message : "تعذر التحقق من نتيجة الحفظ" });
      } finally { setSaving(false); }
      return;
    }
    if (!selectedAccount) {
      triggerHaptic("warning");
      const msg = "اختر حسابًا أولًا قبل الحفظ.";
      setTxError({ field: "account", message: msg });
      return;
    }
    if (hybridLocal && editingEntry) {
      if(editingEntry.postingStatus!=="posted"||!editingEntry.journalLines?.length||editingEntry.deleted){
        const msg="التعديل الوصفي متاح للسند المحلي المرحّل فقط.";
        setTxError({field:"submit",message:msg});return;
      }
      setSaving(true);
      try{
        await updateLedgerEntry(ctx.uid,editingEntry.id,{accountId:editingEntry.accountId,accountName:editingEntry.accountName,details:note.trim()});
        ctx.showToast("تم حفظ بيان السند دون تغيير القيود.");
        finishSave();
      }catch(err){setTxError({field:"submit",message:arabicFeedback(err,"تعذر حفظ البيان")});}
      finally{setSaving(false);}
      return;
    }
    if(payment==="cash"&&!effectiveCashboxId){setTxError({field:"submit",message:"اختر صندوقًا نقديًا من عملة السند قبل الحفظ."});return;}
    const parsedAmount = formNumber(amount, 2);
    if (parsedAmount === null || parsedAmount <= 0) {
      triggerHaptic("warning");
      const msg = parsedAmount === null ? "أدخل مبلغًا صالحًا حتى منزلتين عشريتين." : "أدخل مبلغًا أكبر من صفر قبل حفظ السند.";
      setTxError({ field: "amount", message: msg });
      amountInputRef.current?.focus();
      return;
    }
    const unchangedRate = editingEntry && currency === editingEntry.currency && rate === initialRate;
    const exchangeRate = needsRate ? formNumber(rate) : 1;
    if (exchangeRate === null || (exchangeRate < 0.0001 && !(unchangedRate && exchangeRate > 0))) {
      setTxError({ field: "rate", message: "أدخل سعر صرف صالحًا لا يقل عن 0.0001." });
      return;
    }
    setTxError(null);
    setSaving(true);
    try {
      const typeLabel = direction === "credit" ? "له (سند)" : "عليه (سند)";
      let targetEntryId = editingEntry?.id ?? "";
      if (editingEntry) {
        await updateLedgerEntry(ctx.uid, editingEntry.id, {
          ...editingEntry,
          accountId: selectedAccount.id,
          accountName: selectedAccount.name,
          ...(cashboxId ? { cashboxId } : {}),
          payment,
          direction,
          typeLabel,
          amount: parsedAmount,
          currency,
          // Preserve metadata-only edits of legacy amounts with finer rates.
          exchangeRate: unchangedRate ? undefined : exchangeRate,
          details: note || typeLabel,
          ...(expenseCategory ? { expenseCategory } : {}),
        });
        triggerHaptic("success");
        ctx.showToast(`تم تعديل السند #${editingEntry.entryNumber}`);
      } else {
        const posted = await createLedgerEntryRecord(ctx.uid, {
          id: localDraftId.current,
          accountId: selectedAccount.id,
          accountName: selectedAccount.name,
          ...(effectiveCashboxId && (!hybridLocal || payment==="cash") ? {cashboxId:effectiveCashboxId} : {}),
          kind: "voucher",
          typeLabel,
          payment,
          direction,
          amount: parsedAmount,
          currency,
          exchangeRate,
          details: note || typeLabel,
          deleted: false,
          entryDate: businessToday(ctx.workspace?.businessProfile?.timezone),
          ...(expenseCategory ? { expenseCategory } : {}),
        });
        targetEntryId = posted.id;
        triggerHaptic("success");
        ctx.showToast(`تم حفظ السند رقم #${posted.entryNumber} بنجاح`);
      }
      finishSave();
      if (andPrint && targetEntryId) {
        ctx.flowRef.current?.push(cashInvoicePreviewScreen(targetEntryId));
      }
    } catch (err) {
      triggerHaptic("warning");
      const msg = err instanceof Error && err.message ? err.message : "تعذر حفظ السند";
      setTxError({ field: "submit", message: msg });
    } finally {
      setSaving(false);
    }
    } finally {
      saveBusyRef.current = false;
    }
  };

  const moveToTrash = async () => {
    if (!editingEntry) return;
    setSaving(true);
    try {
      await setLedgerDeleted(ctx.uid, editingEntry.id, true);
      ctx.showToast(`تم نقل العملية #${editingEntry.entryNumber} إلى سلة المحذوفات`);
      finishSave();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={receiptViewport.ref} className="center-modal-layer" data-testid="transaction-modal"
      style={receiptViewport.height === undefined ? undefined : { "--receipt-height": receiptViewport.height + "px" } as React.CSSProperties}>
      <button className="center-modal-backdrop" onClick={requestClose} aria-label="إغلاق السند" />
      <section className="transaction-modal" role="dialog" aria-modal="true" aria-labelledby="transaction-modal-title">
        <div className="transaction-fields">
        <fieldset disabled={saving || pendingReceipt()} style={{ display: "contents", border: 0 }}>
        <div className="transaction-modal-head-row">
          <h2 id="transaction-modal-title">
            {editingEntry
              ? `تعديل سند #${editingEntry.entryNumber}`
              : hybridLocal
                ? `${direction === "credit" ? "سند قبض" : "سند صرف"}${selectedAccount?.name ? ` - ${selectedAccount.name}` : ""}`
                : selectedAccount?.name
                  ? `سند جديد - ${selectedAccount.name}`
                  : "سند جديد"}
          </h2>
          <div className="transaction-modal-head-tools">
            <time className="transaction-time-chip">{currentTime}</time>
            {editingEntry ? (
              <button
                className="transaction-settings"
                aria-label="حذف السند إلى السلة"
                onClick={moveToTrash}
                title="نقل إلى سلة المحذوفات"
              >
                <TrashIcon />
              </button>
            ) : null}
          </div>
        </div>

        <AccountSelectCombobox
          accounts={voucherAccounts}
          value={selectedAccount?.id ?? ""}
          onChange={(nextId) => {
            if (txError?.field === "account") setTxError(null);
            chooseAccount(nextId);
          }}
          placeholder="اختر حساب السند"
          searchPlaceholder="بحث سريع عن الحساب..."
          ariaLabel="حساب السند"
          searchAriaLabel="البحث عن حساب السند"
          triggerTestId="transaction-account-trigger"
          searchTestId="transaction-account-search"
          listTestId="transaction-account-list"
          invalid={txError?.field === "account"}
          onAddAccount={()=>ctx.openAccountReference(chooseAccount,false,currency)}
          compact
        />
        <div className="transaction-cashbox-row">
          <QuickCreateButton
            variant="pill"
            entityKind="cashbox"
            ariaLabel="إدارة صندوق السند"
            label="صندوق"
            testId="voucher-cashbox-quick-create"
            onClick={() => {
              keyboard.hide();
              ctx.openCashboxReference(chooseCashbox, currency);
            }}
          />
          {payment==="cash" || editingEntry?.cashboxId ? (
            <select
              className="transaction-fund"
              aria-label="صندوق النقد"
              value={effectiveCashboxId ?? ""}
              onChange={(e) => chooseCashbox(e.target.value?Number(e.target.value):undefined)}
            >
              <option value="">غير محدد</option>
              {voucherCashboxes.map((cb) => (
                <option key={cb.id} value={cb.id}>
                  {cb.name}
                </option>
              ))}
              {editingEntry?.cashboxId && !ctx.cashboxes.some((c) => c.id === editingEntry.cashboxId) ? (
                <option value={editingEntry.cashboxId}>
                  صندوق #{editingEntry.cashboxId} (غير نشط)
                </option>
              ) : null}
            </select>
          ) : null}
          <QuickCreateField
            entityKind="currency"
            buttonAriaLabel="إضافة عملة جديدة للسند"
            onQuickCreate={() => {
              keyboard.hide();
              ctx.openCurrencyReference((c) => chooseCurrency(c as CurrencyCode), "nameAr");
            }}
            testId="voucher-currency-quick-create"
          >
            <select
              className="transaction-fund"
              aria-label="عملة السند"
              value={currency}
              onChange={(e) => chooseCurrency(e.target.value as CurrencyCode)}
            >
              {ctx.currencyCodes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </QuickCreateField>
        </div>
        {ctx.cashboxes.length > 0 ? (
          <div className="transaction-cashbox-meta">
            <span>الصناديق النشطة: {ctx.cashboxes.length}</span>
            <span>
              عملة الصندوق:{" "}
              <bdi>{ctx.cashboxes.find((c) => c.id === cashboxId)?.currencyCode ?? currency}</bdi>
            </span>
          </div>
        ) : null}
        <strong
          className={`transaction-balance-strip ${summary?.tone ?? "neutral"}`}
          data-testid="transaction-balance-strip"
        >
          {summary?.tone === "credit"
            ? `الرصيد لكم: ${formatAmount(summary.presentation.netBalance)} ${currency}`
            : summary?.tone === "debit"
              ? `الرصيد عليكم: ${formatAmount(summary.presentation.netBalance)} ${currency}`
              : `الرصيد الحالي: 0 ${currency}`}
        </strong>
        <OutlinedAmountField
          id="new-transaction-amount"
          label="المبلغ"
          testId="transaction-amount"
          inputRef={amountInputRef}
          ariaInvalid={txError?.field === "amount"}
          currency={currency}
          value={amount}
          onChange={(next) => {
            if (txError?.field === "amount" || txError?.field === "submit") setTxError(null);
            setAmount(next);
          }}
        />
        {needsRate && <DocumentRateField currency={currency} base={baseCurrency} value={rate}
          onChange={value => {
            setRate(value);
            if (txError?.field === "rate" || txError?.field === "submit") setTxError(null);
          }} />}
        {txError ? (
          <div ref={errorRef} className="field-inline-error" role="alert" data-testid="transaction-amount-error">
            {arabicFeedback(txError.message).split(/(\d{4}-\d{2}-\d{2})/g).map((part, index) =>
              index % 2 ? <bdi key={index} dir="ltr" style={{ whiteSpace: "nowrap" }}>{part}</bdi> : part
            )}
          </div>
        ) : null}
        <div className="transaction-input">
          {!hybridLocal ? <CameraIcon /> : null}
          <label htmlFor="new-transaction-note">
            <KeyboardInput
              id="new-transaction-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="اكتب البيان"
            />
          </label>
          <button aria-label="مسح البيان" onClick={() => setNote("")}>
            <Cross2Icon />
          </button>
        </div>
        <div className="transaction-radio-row" aria-label="طريقة السداد">
          <label>
            <input
              type="radio"
              name="transaction-payment"
              checked={payment === "cash"}
              onChange={() => setPayment("cash")}
            />{" "}
            {hybridLocal ? "نقدية (صندوق)" : "نقدية"}
          </label>
          <label>
            <input
              type="radio"
              name="transaction-payment"
              checked={payment === "balance"}
              onChange={() => setPayment("balance")}
            />{" "}
            {hybridLocal ? "أرصدة (آجل)" : "أرصدة"}
          </label>
        </div>
        <div className="transaction-radio-row direction-row" aria-label="اتجاه السند">
          <label className="credit">
            <input
              type="radio"
              name="transaction-direction"
              checked={direction === "credit"}
              onChange={() => setDirection("credit")}
            />{" "}
            {hybridLocal ? "سند قبض (له)" : "له"}
          </label>
          <label className="debit">
            <input
              type="radio"
              name="transaction-direction"
              checked={direction === "debit"}
              onChange={() => setDirection("debit")}
            />{" "}
            {hybridLocal ? "سند صرف (عليه)" : "عليه"}
          </label>
        </div>
        {(!hybridLocal || direction === "debit") ? (
          <ExpenseCategorySelector
            value={expenseCategory}
            onChange={setExpenseCategory}
            description={note}
            vendorName={selectedAccount?.name ?? ""}
            accountCategory={selectedAccount?.category}
            amount={amount}
            currency={currency}
            entryType={direction === "credit" ? "سند له" : "سند عليه / مصروف"}
          />
        ) : null}
        </fieldset>
        </div>
        <div className="form-modal-actions form-modal-actions-3">
          <button className="cancel" onClick={requestClose}>
            إلغاء
          </button>
          <button
            type="button"
            className="cancel"
            data-testid="voucher-universal-file-actions"
            onClick={() => {
              const targetId = editingEntry?.id || localDraftId.current || `voucher-${Date.now()}`;
              ctx.openUniversalDocActions({
                title: editingEntry ? `ملفات ومرفقات السند #${editingEntry.entryNumber}` : "ملفات ومرفقات السند",
                sourceKind: "voucher",
                entityType: "voucher",
                entityId: targetId,
                defaultFormatId: "pdf",
                availableFormats: ["pdf", "txt", "json"],
                onOpenFileCenter: (tab) => ctx.openFileCenter(tab || "attachments"),
                onStatus: (msg) => ctx.showToast(msg),
                onBuildBytes: async (formatId) => {
                  const summaryObj = {
                    id: targetId,
                    entryNumber: editingEntry?.entryNumber,
                    account: selectedAccount?.name || accountId,
                    direction: direction === "credit" ? "له (سند)" : "عليه (سند)",
                    payment,
                    amount,
                    currency,
                    note,
                  };
                  const textBody = `سند ${summaryObj.direction}\nالحساب: ${summaryObj.account}\nالمبلغ: ${amount} ${currency}\nطريقة الدفع: ${payment}\nالبيان: ${note || "-"}`;
                  if (formatId === "json") {
                    return { bytes: new TextEncoder().encode(JSON.stringify(summaryObj, null, 2)), fileName: `voucher-${targetId}.json`, mimeType: "application/json" };
                  }
                  if (formatId === "txt") {
                    return { bytes: new TextEncoder().encode(textBody), fileName: `voucher-${targetId}.txt`, mimeType: "text/plain;charset=utf-8" };
                  }
                  return { bytes: buildUniversalTextPdfBytes("مستند السند المالي — NASQO ERP", textBody), fileName: `voucher-${targetId}.pdf`, mimeType: "application/pdf" };
                },
              });
            }}
          >
            ملفات ومرفقات السند
          </button>
          {editingEntry ? (
            <button
              type="button"
              className="save-print save-whatsapp"
              data-testid="voucher-whatsapp-btn"
              disabled={saving}
              onClick={() => {
                if (dirty) {
                  ctx.showToast("احفظ تعديلات السند أو ألغِها أولًا قبل الإرسال عبر واتساب؛ لا تُشارك تعديلات غير محفوظة.");
                  return;
                }
                const targetAcc = selectedAccount ?? ctx.accounts.find((a) => a.id === editingEntry.accountId);
                if (!targetAcc) {
                  ctx.showToast("تعذر العثور على حساب السند للمشاركة");
                  return;
                }
                void shareDocumentViaWhatsApp({
                  account: targetAcc,
                  entry: editingEntry,
                  ledger: ctx.ledger,
                  companyName: ctx.workspace?.companyName,
                  showToast: ctx.showToast,
                });
              }}
            >
              <WhatsAppIcon />
              <span>إرسال واتساب</span>
            </button>
          ) : null}
          <button className="save-print" disabled={saving||(hybridLocal&&Boolean(editingEntry))} onClick={() => void save(true)}>
            حفظ وطباعة
          </button>
          <button className="save" disabled={saving} onClick={() => void save(false)}>
            {saving ? "جارٍ الحفظ..." : pendingReceipt() ? "التحقق من نتيجة الحفظ" : hybridLocal&&editingEntry ? "حفظ البيان فقط" : "حفظ"}
          </button>
        </div>
      </section>
      <UnsavedFormPrompt guard={leaveGuard} />
    </div>
  );
}

function ReferenceAccountManager({cash,currency,onSelect,onClose}:{cash:boolean;currency?:string;onSelect:(id:string)=>void;onClose:()=>void}){
 const ctx=useWorkspace(),keyboard=useKeyboard();const [query,setQuery]=useState("");const [edit,setEdit]=useState<AccountRecord|null|undefined>();const [pendingDelete,setPendingDelete]=useState<AccountRecord|null>(null);const [error,setError]=useState("");const [busy,setBusy]=useState(false);
 const [page,setPage]=useState(0);
 const pageSize=80;
 const back=()=>{if(busy)return;keyboard.hide();setError("");if(pendingDelete)setPendingDelete(null);else onClose();};
 useBackLayer(edit===undefined,()=>{back();return true;},300);
 const rows=ctx.accounts.filter(a=>(!cash||a.isCashAccount)&&(!currency||a.currency===currency)&&(!query.trim()||matchesArabicSearch(a.name,query)));
 const pageCount=Math.max(1,Math.ceil(rows.length/pageSize));
 const currentPage=Math.min(page,pageCount-1);
 const visibleRows=rows.slice(currentPage*pageSize,(currentPage+1)*pageSize);
 const startEdit=(account:AccountRecord|null)=>{keyboard.hide();setError("");setEdit(account);};
 return <div className="reference-account-layer">
 {edit===undefined?<ReferenceManagerDialog title={pendingDelete?"تأكيد حذف الحساب":cash?"حسابات الصناديق":"إدارة الحساب المرجعي"} description="الحفظ هنا لا يرحّل المستند المفتوح." onClose={back} busy={busy} alert={Boolean(pendingDelete)} testId="reference-account-manager" footer={<>
  <button className="reference-button secondary" disabled={busy} onClick={back}>{pendingDelete?"إلغاء الحذف":"إلغاء والعودة"}</button>
  {pendingDelete?<button className="reference-button danger" disabled={busy} onClick={async()=>{setBusy(true);setError("");try{await deleteAccount(ctx.uid,pendingDelete.id);setPendingDelete(null);}catch(e){setError(e instanceof Error?e.message:"تعذر الحذف");}finally{setBusy(false);}}}>تأكيد الحذف</button>:<button className="reference-button primary" onClick={()=>startEdit(null)}>إضافة حساب</button>}
 </>}>
 {pendingDelete?<p>حذف «{pendingDelete.name}»؟ السجل المرتبط بالحركات محمي.</p>:<>
  <label className="reference-field"><span>بحث الحساب المرجعي</span><KeyboardInput aria-label="بحث الحساب المرجعي" placeholder="اكتب اسم الحساب..." value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
  {pageCount>1?<div className="reference-row-actions" role="group" aria-label="صفحات الحسابات المرجعية"><button type="button" className="reference-button secondary" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>السابق</button><span role="status">الصفحة {currentPage+1} من {pageCount} · {rows.length} حسابًا</span><button type="button" className="reference-button secondary" disabled={currentPage+1===pageCount} onClick={()=>setPage(currentPage+1)}>التالي</button></div>:null}
  <div className="reference-manager-list">{visibleRows.map(a=><article className="reference-manager-row" key={a.id}>
   <div className="reference-row-heading"><strong>{a.name}</strong><span>{a.currency}</span></div>
   <div className="reference-row-actions"><button className="reference-button primary" aria-label={`${a.name} — اختيار والعودة`} onClick={()=>{keyboard.hide();onSelect(a.id);}}>اختيار والعودة</button><button className="reference-button secondary" aria-label={`تعديل ${a.name}`} onClick={()=>startEdit(a)}>تعديل</button><button className="reference-button danger" aria-label={`حذف ${a.name}`} onClick={()=>{keyboard.hide();setError("");setPendingDelete(a);}}>حذف</button></div>
  </article>)}{!rows.length?<p className="reference-empty">لا توجد حسابات مطابقة.</p>:null}</div>
 </>}
 {error?<p className="reference-error" role="alert">{arabicFeedback(error,"تعذر إكمال إدارة الحساب؛ لم يُؤكّد التغيير.")}</p>:null}
 </ReferenceManagerDialog>:<AccountCreateModal key={edit?.id??"reference-new"} mode="extended" open initialAccount={edit??undefined} defaultCategory={cash?"shop":"clients"} defaultCash={cash} defaultCurrency={currency} onSaved={onSelect} onClose={()=>setEdit(undefined)}/>}
 </div>;
}

function AccountCreateModal({
  mode,
  open,
  initialAccount,
  defaultCategory = "purchases",
  onClose,onSaved,defaultCash=false,defaultCurrency,
}: {
  onSaved?:(id:string)=>void;defaultCash?:boolean;defaultCurrency?:string;
  mode: AccountCreateMode;
  open: boolean;
  initialAccount?: AccountRecord;
  defaultCategory?: AccountCategory;
  onClose: () => void;
}) {
  const ctx = useWorkspace();
  const accountDialogRef = useModalFocus<HTMLElement>(open);
  const scope = ctx.workspace?.id ?? ctx.uid;
  const draftSlot = `account-draft:${mode}:${initialAccount?.id ?? defaultCategory}`;
  const hybridLocal = import.meta.env.VITE_NASQO_HYBRID === "1";
  const [localCashAccount,setLocalCashAccount] = useState(initialAccount?.isCashAccount ?? defaultCash);
  const [name, setName] = useState(initialAccount?.name ?? "");
  const [category, setCategory] = useState<AccountCategory>(initialAccount?.category ?? defaultCategory);
  const [phone, setPhone] = useState(initialAccount?.phone ?? "");
  const [note, setNote] = useState(initialAccount?.note ?? "");
  const [debtLimit, setDebtLimit] = useState(Boolean(initialAccount?.creditLimit));
  const [openingBalance, setOpeningBalance] = useState(Boolean(initialAccount?.openingBalance));
  const [openingAmount, setOpeningAmount] = useState(
    initialAccount?.openingBalance ? String(initialAccount.openingBalance) : "",
  );
  const [openingDirection, setOpeningDirection] = useState<"debit" | "credit">(
    initialAccount?.openingDirection ?? "debit",
  );
  const [debtAmount, setDebtAmount] = useState(
    initialAccount?.creditLimit ? String(initialAccount.creditLimit) : "",
  );
  const [settlement, setSettlement] = useState(initialAccount?.settlement ?? false);
  const [documentNumber, setDocumentNumber] = useState(initialAccount?.documentNumberRequired ?? false);
  const [accountImage, setAccountImage] = useState<"1" | "2" | "3">(initialAccount?.accountImage ?? "1");
  const [accountCurrency, setAccountCurrency] = useState<CurrencyCode>(initialAccount?.currency ?? (defaultCurrency as CurrencyCode) ?? "ريال");
  const [sortOrder, setSortOrder] = useState(String(initialAccount?.sortOrder ?? ctx.accounts.length + 1));
  const [messageMethod, setMessageMethod] = useState<"sms" | "whatsapp">(initialAccount?.messageMethod ?? "sms");
  const [sendMode, setSendMode] = useState<"auto" | "confirm" | "never">(initialAccount?.sendMode ?? "never");
  const [saving, setSaving] = useState(false);
  const saveBusyRef = useRef(false);
  const keyboard = useKeyboard();
  const [submissionPending, setSubmissionPending] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const completed = useRef(false);
  const initialFields = useRef("");
  const fields = { localCashAccount, name, category, phone, note, debtLimit, openingBalance, openingAmount,
    openingDirection, debtAmount, settlement, documentNumber, accountImage, accountCurrency, sortOrder, messageMethod, sendMode };
  const fieldJson = JSON.stringify(fields);
  const dirty = draftReady && (restored || submissionPending || fieldJson !== initialFields.current);
  const draft = { version: 1, recordId: initialAccount?.id ?? "", submissionPending, fields };
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const persistDraft = () => !hybridLocal || (writeUiState(scope, draftSlot, latestDraft.current) &&
    writeUiState(scope, "active-form", { kind: "account", accountId: initialAccount?.id, mode, defaultCategory }));
  const discardDraft = () => {
    if (saving || submissionPending) return false;
    const removed = !hybridLocal || (removeUiState(scope, draftSlot) && removeUiState(scope, "active-form"));
    if (removed) completed.current = true;
    return removed;
  };
  const leaveGuard = useUnsavedForm({ active: open, dirty,
    onClose: () => { keyboard.hide(); onClose(); }, saveDraft: () => !saving && persistDraft(), discardDraft });
  const close = () => {
    keyboard.hide();
    if (saving) { ctx.showToast("انتظر تأكيد حفظ الحساب."); return; }
    leaveGuard.requestClose();
  };
  useBackLayer(open && saving, () => { close(); return true; }, 110);

  useEffect(() => {
    if (!open) { setDraftReady(false); return; }
    completed.current = false;
    const defaults = {
      localCashAccount: initialAccount?.isCashAccount ?? defaultCash, name: initialAccount?.name ?? "",
      category: initialAccount?.category ?? defaultCategory, phone: initialAccount?.phone ?? "", note: initialAccount?.note ?? "",
      debtLimit: Boolean(initialAccount?.creditLimit), openingBalance: Boolean(initialAccount?.openingBalance),
      openingAmount: initialAccount?.openingBalance ? String(initialAccount.openingBalance) : "",
      openingDirection: initialAccount?.openingDirection ?? "debit", debtAmount: initialAccount?.creditLimit ? String(initialAccount.creditLimit) : "",
      settlement: initialAccount?.settlement ?? false, documentNumber: initialAccount?.documentNumberRequired ?? false,
      accountImage: initialAccount?.accountImage ?? "1", accountCurrency: initialAccount?.currency ?? (defaultCurrency as CurrencyCode) ?? "ريال",
      sortOrder: String(initialAccount?.sortOrder ?? ctx.accounts.length + 1),
      messageMethod: initialAccount?.messageMethod ?? "sms", sendMode: initialAccount?.sendMode ?? "never",
    };
    const saved = hybridLocal ? readUiState<typeof draft | null>(scope, draftSlot, null, (value) => {
      if (!value || typeof value !== "object") return false;
      const candidate = value as typeof draft;
      const f = candidate.fields;
      return candidate.version === 1 && candidate.recordId === (initialAccount?.id ?? "") &&
        typeof candidate.submissionPending === "boolean" && matchesUiShape(f, defaults) &&
        ["purchases", "sales", "clients", "employees", "transfers", "shop"].includes(f.category) &&
        ["debit", "credit"].includes(f.openingDirection) && ["1", "2", "3"].includes(f.accountImage) &&
        ["sms", "whatsapp"].includes(f.messageMethod) && ["auto", "confirm", "never"].includes(f.sendMode) &&
        ctx.currencyCodes.includes(f.accountCurrency) &&
        (!candidate.recordId || ctx.accounts.some((account) => account.id === candidate.recordId));
    }) : null;
    const next = saved?.fields ?? defaults;
    initialFields.current = JSON.stringify(defaults);
    setRestored(Boolean(saved)); setSubmissionPending(saved?.submissionPending ?? false);
    setLocalCashAccount(next.localCashAccount); setName(next.name); setCategory(next.category); setPhone(next.phone); setNote(next.note);
    setDebtLimit(next.debtLimit); setOpeningBalance(next.openingBalance); setOpeningAmount(next.openingAmount);
    setOpeningDirection(next.openingDirection); setDebtAmount(next.debtAmount); setSettlement(next.settlement);
    setDocumentNumber(next.documentNumber); setAccountImage(next.accountImage); setAccountCurrency(next.accountCurrency);
    setSortOrder(next.sortOrder); setMessageMethod(next.messageMethod); setSendMode(next.sendMode); setDraftReady(true);
  }, [open, scope, draftSlot, initialAccount?.id]);

  useEffect(() => {
    if (!hybridLocal || !open || !dirty || completed.current) return;
    persistDraft();
    const checkpoint = () => { if (!completed.current) persistDraft(); };
    window.addEventListener("pagehide", checkpoint);
    window.addEventListener("nasqo:checkpoint", checkpoint);
    document.addEventListener("visibilitychange", checkpoint);
    return () => {
      window.removeEventListener("pagehide", checkpoint);
      window.removeEventListener("nasqo:checkpoint", checkpoint);
      document.removeEventListener("visibilitychange", checkpoint);
    };
  }, [hybridLocal, open, dirty, fieldJson, submissionPending, scope, draftSlot]);

  if (!open) return null;
  const testId = mode === "compact" ? "account-form-compact" : "account-form-extended";

  const submitAccount = async () => {
    keyboard.hide();
    if (saving || saveBusyRef.current || !draftReady || submissionPending) {
      if (submissionPending && !saving && !saveBusyRef.current) ctx.showToast("تأكيد حفظ الحساب السابق غير مكتمل. راجع قائمة الحسابات؛ لم يُعَد إرسال الطلب.");
      return;
    }
    saveBusyRef.current = true;
    try {
    if (!name.trim()) {
      triggerHaptic("warning");
      ctx.showToast("أدخل اسم الحساب أولًا");
      return;
    }
    const limit = debtLimit ? formNumber(debtAmount, 2) : initialAccount?.creditLimit ?? 1000000;
    const opening = openingBalance ? formNumber(openingAmount, 2) : 0;
    if (limit === null || limit < 0 || opening === null || opening < 0) {
      ctx.showToast("راجع مبلغ الرصيد الافتتاحي وحدّ الدين. استخدم قيمة غير سالبة حتى منزلتين عشريتين.");
      return;
    }
    if (hybridLocal && ((settlement && !initialAccount?.settlement) || (documentNumber && !initialAccount?.documentNumberRequired) ||
        (!initialAccount && openingBalance && opening !== 0))) {
      ctx.showToast("بعض الإعدادات أو الرصيد الافتتاحي غير مدعومة في الإصدار المحلي بعد.");
      return;
    }
    if (hybridLocal) {
      latestDraft.current = { ...latestDraft.current, submissionPending: true };
      if (!persistDraft()) { ctx.showToast("تعذر حفظ المسودة محليًا؛ لم يُرسل الحساب."); return; }
      setSubmissionPending(true);
    }
    setSaving(true);
    try {
      const nextCode =
        initialAccount?.codeNumber ?? Math.max(0, ...ctx.accounts.map((a) => a.codeNumber)) + 1;
      const savedAccountId=await createOrUpdateAccount(
        ctx.uid,
        {
          name: name.trim(),
          category,
          phone,
          creditLimit: limit,
          currency: accountCurrency,
          isCashAccount: hybridLocal ? localCashAccount : initialAccount?.isCashAccount ?? defaultCash,
          accountImage,
          sortOrder: parseArabicNumber(sortOrder) || 1,
          settlement,
          documentNumberRequired: documentNumber,
          messageMethod,
          sendMode,
          note,
          openingBalance: opening,
          openingDirection,
          codeNumber: nextCode,
        },
        initialAccount?.id,
      );
      triggerHaptic("success");
      ctx.showToast(initialAccount ? "تم تحديث بيانات الحساب" : "تم إنشاء الحساب وحفظه");
      completed.current = true;
      if (hybridLocal) { removeUiState(scope, draftSlot); removeUiState(scope, "active-form"); }
      setSubmissionPending(false);
      onSaved?.(savedAccountId);
      onClose();
    } catch (err) {
      if (!(err instanceof UncertainWriteError)) {
        setSubmissionPending(false);
        latestDraft.current = { ...latestDraft.current, submissionPending: false };
        if (hybridLocal) persistDraft();
      }
      ctx.showToast(err instanceof Error ? err.message : "تعذر حفظ الحساب");
    } finally {
      setSaving(false);
    }
    } finally {
      saveBusyRef.current = false;
    }
  };

  return (
    <div className="center-modal-layer" data-testid={testId}>
      <button className="center-modal-backdrop" onClick={close} aria-label="إغلاق إضافة الحساب" />
      <section ref={accountDialogRef}
        className={`account-form-modal ${mode}${mode === "extended" && openingBalance ? " has-opening-balance" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${testId}-title`}
      >
        <h2 id={`${testId}-title`}>{initialAccount ? "تعديل بيانات حساب" : "إضافة حساب جديد"}</h2>
        {submissionPending ? <p role="status">تأكيد الحفظ غير مكتمل. راجع قائمة الحسابات قبل إنشاء حساب آخر؛ لم يُعَد إرسال الطلب.</p> : null}
        <fieldset disabled={saving || submissionPending} style={{ display: "contents", border: 0 }}>
        {hybridLocal && <div className="account-check-row">
          <label><input type="checkbox" checked={localCashAccount} disabled={Boolean(initialAccount)}
            onChange={e=>setLocalCashAccount(e.target.checked)}/> حساب صندوق نقدي</label>
          <small>محليًا: بيانات الحساب والصورة والترتيب وتفضيلات الرسائل قابلة للحفظ. الرصيد الافتتاحي والسياسات المحاسبية تحتاج قيدًا معتمدًا.</small>
        </div>}
        {mode === "compact" ? (
          <>
            <label className="underlined-form-field" htmlFor="compact-account-name">
              <KeyboardInput
                id="compact-account-name"
                aria-label="اسم الحساب الجديد"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="أدخل الاسم"
              />
            </label>
            <span className="form-section-label">التصنيف والصورة</span>
            <label className="account-image-row">
              <span className="account-avatar">
                {accountImage === "1" ? <PersonIcon /> : accountImage === "2" ? <HomeIcon /> : <CubeIcon />}
              </span>
              <select
                aria-label="تصنيف الحساب"
                value={category}
                onChange={(e) => setCategory(e.target.value as AccountCategory)}
              >
                <option value="purchases">المشتريات</option>
                <option value="sales">المبيعات</option>
                <option value="clients">العملاء</option>
                <option value="employees">الموظفين</option>
                <option value="transfers">الحوالات</option>
                <option value="shop">المحل</option>
              </select>
              <ChevronDownIcon />
            </label>
            {!hybridLocal ? (
              <div className="account-check-row">
                <label>
                  <input
                    type="checkbox"
                    checked={settlement}
                    onChange={(event) => setSettlement(event.target.checked)}
                  />{" "}
                  قيد تسوية
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={documentNumber}
                    onChange={(event) => setDocumentNumber(event.target.checked)}
                  />{" "}
                  رقم المستند
                </label>
              </div>
            ) : null}
            <span className="form-section-label">حدد العملة الافتراضية للحساب</span>
            <div className="account-currency-row compact-currency-row">
              <div className="compact-currency-selector">
                <button
                  type="button"
                  className="currency-plus"
                  aria-label="تبديل الصورة"
                  onClick={() => setAccountImage((v) => (v === "1" ? "2" : v === "2" ? "3" : "1"))}
                >
                  <PlusIcon />
                </button>
                <QuickCreateField
                  entityKind="currency"
                  buttonAriaLabel="إضافة عملة افتراضية جديدة"
                  onQuickCreate={!ctx.activeQuickCreateStack.includes("currency") ? () => ctx.openCurrencyReference((c) => setAccountCurrency(c as CurrencyCode), "nameAr") : undefined}
                  testId="account-compact-currency-quick-create"
                >
                  <select
                    aria-label="العملة الافتراضية"
                    value={accountCurrency}
                    onChange={(event) => setAccountCurrency(event.target.value as CurrencyCode)}
                  >
                    {ctx.currencyCodes.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </QuickCreateField>
              </div>
              <label htmlFor="account-order">
                <span>الترتيب</span>
                <KeyboardInput
                  id="account-order"
                  aria-label="ترتيب الحساب"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  inputMode="numeric"
                />
              </label>
            </div>
          </>
        ) : (
          <>
            <label className="icon-underlined-field" htmlFor="extended-account-name">
              <PersonIcon />
              <KeyboardInput
                id="extended-account-name"
                aria-label="اسم الحساب"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="أدخل الاسم"
              />
            </label>
            <label className="wide-toggle">
              <span>تصنيف الحساب:</span>
              <select
                aria-label="تصنيف الحساب الموسع"
                value={category}
                onChange={(e) => setCategory(e.target.value as AccountCategory)}
                style={{ border: "1px solid var(--nasqo-line)", borderRadius: 5, padding: "2px 8px" }}
              >
                <option value="purchases">المشتريات</option>
                <option value="sales">المبيعات</option>
                <option value="clients">العملاء</option>
                <option value="employees">الموظفين</option>
                <option value="transfers">الحوالات</option>
                <option value="shop">المحل</option>
              </select>
            </label>
            {hybridLocal ? (
              <details open={Boolean(initialAccount || phone || debtAmount || note)} className="account-optional-details">
                <summary>بيانات إضافية (اختياري)</summary>
                <label className="icon-underlined-field" htmlFor="extended-account-phone">
                  <MobileIcon />
                  <KeyboardInput
                    id="extended-account-phone"
                    aria-label="رقم هاتف الحساب"
                    inputMode="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="أدخل رقم الهاتف"
                  />
                </label>
                <label className="wide-toggle">
                  <span>إضافة سقف مديونية للحساب</span>
                  <input
                    className="account-form-switch"
                    role="switch"
                    type="checkbox"
                    checked={debtLimit}
                    onChange={(event) => {
                      keyboard.hide();
                      setDebtLimit(event.target.checked);
                    }}
                  />
                </label>
                {debtLimit ? (
                  <label className="underlined-form-field account-debt-field">
                    <KeyboardInput
                      aria-label="سقف المديونية"
                      inputMode="decimal"
                      value={debtAmount}
                      onChange={(event) => setDebtAmount(event.target.value)}
                      placeholder="أدخل سقف المديونية"
                    />
                  </label>
                ) : null}
                <label className="icon-underlined-field" htmlFor="extended-account-note">
                  <ChatBubbleIcon />
                  <KeyboardInput
                    id="extended-account-note"
                    aria-label="ملاحظة الحساب"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="اكتب ملاحظة"
                  />
                </label>
              </details>
            ) : (
              <>
                <label className="icon-underlined-field" htmlFor="extended-account-phone">
                  <MobileIcon />
                  <KeyboardInput
                    id="extended-account-phone"
                    aria-label="رقم هاتف الحساب"
                    inputMode="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="أدخل رقم الهاتف"
                  />
                </label>
                <label className="wide-toggle">
                  <span>إضافة سقف مديونية للحساب</span>
                  <input
                    className="account-form-switch"
                    role="switch"
                    type="checkbox"
                    checked={debtLimit}
                    onChange={(event) => {
                      keyboard.hide();
                      setDebtLimit(event.target.checked);
                    }}
                  />
                </label>
                {debtLimit ? (
                  <label className="underlined-form-field account-debt-field">
                    <KeyboardInput
                      aria-label="سقف المديونية"
                      inputMode="decimal"
                      value={debtAmount}
                      onChange={(event) => setDebtAmount(event.target.value)}
                      placeholder="أدخل سقف المديونية"
                    />
                  </label>
                ) : null}
                <label className="icon-underlined-field" htmlFor="extended-account-note">
                  <ChatBubbleIcon />
                  <KeyboardInput
                    id="extended-account-note"
                    aria-label="ملاحظة الحساب"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="اكتب ملاحظة"
                  />
                </label>
                <fieldset className="account-radio-box">
                  <legend>طريقة إرسال الرسائل</legend>
                  <label>
                    <input
                      type="radio"
                      name="message-method"
                      checked={messageMethod === "sms"}
                      onChange={() => setMessageMethod("sms")}
                    />{" "}
                    SMS
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="message-method"
                      checked={messageMethod === "whatsapp"}
                      onChange={() => setMessageMethod("whatsapp")}
                    />{" "}
                    واتساب
                  </label>
                </fieldset>
                <fieldset className="account-radio-box three">
                  <legend>إرسال الرسائل</legend>
                  <label>
                    <input
                      type="radio"
                      name="send-mode"
                      checked={sendMode === "auto"}
                      onChange={() => setSendMode("auto")}
                    />{" "}
                    تلقائي
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="send-mode"
                      checked={sendMode === "confirm"}
                      onChange={() => setSendMode("confirm")}
                    />{" "}
                    بعد التأكيد
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="send-mode"
                      checked={sendMode === "never"}
                      onChange={() => setSendMode("never")}
                    />{" "}
                    لا ترسل
                  </label>
                </fieldset>
                <label className="wide-toggle">
                  <span>إضافة رصيد افتتاحي أو رصيد سابق</span>
                  <input
                    className="account-form-switch"
                    role="switch"
                    type="checkbox"
                    data-testid="opening-balance-toggle"
                    aria-controls="opening-balance-fields"
                    aria-expanded={openingBalance}
                    checked={openingBalance}
                    onChange={(event) => {
                      keyboard.hide();
                      setOpeningBalance(event.target.checked);
                    }}
                  />
                </label>
                {openingBalance ? (
                  <div className="account-opening-fields" id="opening-balance-fields" data-testid="opening-balance-fields">
                    <div className="account-opening-amount-row">
                      <KeyboardInput
                        aria-label="مبلغ الرصيد الافتتاحي"
                        data-testid="opening-balance-amount"
                        inputMode="decimal"
                        value={openingAmount}
                        onChange={(event) => setOpeningAmount(event.target.value)}
                        placeholder="أدخل المبلغ"
                      />
                      <QuickCreateField
                        entityKind="currency"
                        buttonAriaLabel="إضافة عملة للرصيد الافتتاحي"
                        onQuickCreate={!ctx.activeQuickCreateStack.includes("currency") ? () => ctx.openCurrencyReference((c) => setAccountCurrency(c as CurrencyCode), "nameAr") : undefined}
                        testId="account-opening-currency-quick-create"
                      >
                        <select
                          aria-label="عملة الرصيد الافتتاحي"
                          value={accountCurrency}
                          onChange={(event) => setAccountCurrency(event.target.value as CurrencyCode)}
                        >
                          {ctx.currencyCodes.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </QuickCreateField>
                    </div>
                    <div className="transaction-radio-row direction-row" role="group" aria-label="اتجاه الرصيد الافتتاحي">
                      <label className="credit">
                        <input
                          type="radio"
                          name="opening-balance-direction"
                          checked={openingDirection === "credit"}
                          onChange={() => setOpeningDirection("credit")}
                        />{" "}
                        له
                      </label>
                      <label className="debit">
                        <input
                          type="radio"
                          name="opening-balance-direction"
                          checked={openingDirection === "debit"}
                          onChange={() => setOpeningDirection("debit")}
                        />{" "}
                        عليه
                      </label>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </>
        )}
        </fieldset>
        <div className="form-modal-actions">
          <button className="cancel" onClick={close}>
            إلغاء
          </button>
          <button className="save" disabled={saving || submissionPending} onClick={submitAccount}>
            {saving ? "جارٍ الحفظ..." : onSaved?"حفظ واختيار":"حفظ"}
          </button>
        </div>
      </section>
      <UnsavedFormPrompt guard={leaveGuard} />
    </div>
  );
}

function formatSmartReportNumber(value: number, signed = false): string {
  const num = Number.isFinite(value) ? value : 0;
  if (signed) {
    return formatSignedSmartBalance(num);
  }
  const abs = Math.abs(num);
  const rounded = Math.round(abs * 100) / 100;
  return rounded % 1 !== 0
    ? rounded.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : formatAmount(rounded);
}

function TrialBalanceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const defaultCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const [currency, setCurrency] = useState<string>(defaultCurrency);
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!open) setFiltersOpen(false);
  }, [open]);

  const reports = useMemo(() => {
    if (!open) return [];
    const activeFrom = fromDate.trim() || undefined;
    const activeTo = toDate.trim() || undefined;
    if (currency === "الكل" || currency === "جميع العملات بدون مصارفة") {
      return computeTrialBalanceByCurrency(ctx.accounts, ctx.ledger, ctx.inventory, ctx.cashboxes, {
        currencies: ctx.currencyCodes,
        fromDate: activeFrom,
        toDate: activeTo,
      });
    }
    return [
      computeTrialBalanceReport(ctx.accounts, ctx.ledger, ctx.inventory, ctx.cashboxes, {
        currency,
        currencies: ctx.currencies,
        localCurrency: defaultCurrency,
        fromDate: activeFrom,
        toDate: activeTo,
      }),
    ];
  }, [ctx.accounts, ctx.currencies, ctx.ledger, ctx.inventory, ctx.cashboxes, ctx.currencyCodes, currency, defaultCurrency, fromDate, open, toDate]);

  if (!open) return null;

  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFilterCount = countActiveFilters(
    { currency, fromDate, toDate },
    { currency: defaultCurrency, fromDate: "", toDate: "" },
  );

  return (
    <div className="center-modal-layer" data-testid="trial-balance-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق ميزان المراجعة" />
      <section className="trial-balance-modal" role="dialog" aria-modal="true" aria-labelledby="trial-balance-title">
        <header className="smart-modal-header">
          <button type="button" className="smart-modal-close" onClick={onClose} aria-label="إغلاق">
            <Cross2Icon />
          </button>
          <h2 id="trial-balance-title">ميزان المراجعة</h2>
          <span className="smart-modal-spacer" aria-hidden="true" />
        </header>

        <section className="nasqo-search-dock nasqo-summary-filter-dock" dir="rtl">
          <div className="nasqo-search-aux-strip">
            <div className="nasqo-search-toggles" role="toolbar" aria-label="خيارات ميزان المراجعة">
              <button
                type="button"
                data-testid="trial-balance-toggle-filters"
                className={`nasqo-aux-toggle${filtersOpen ? " is-expanded" : ""}`}
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((prev) => !prev)}
              >
                <span>الفلاتر والتاريخ</span>
                {activeFilterCount > 0 ? <em className="nasqo-aux-count">{activeFilterCount}</em> : null}
                <ChevronDownIcon className="nasqo-aux-chevron" aria-hidden="true" />
              </button>
            </div>
            <div className="nasqo-compact-summary">
              <div className="nasqo-summary-inline">
                <span>{currency === "الكل" ? "جميع العملات" : currency}</span>
                <span>
                  {" "}
                  · <bdi>{dateRangeLabel || "كامل السجل"}</bdi>
                </span>
              </div>
            </div>
          </div>
          {filtersOpen ? (
            <div className="nasqo-expanded-panel">
              <div className="reports-hub-filters nasqo-modal-filter-grid" data-testid="trial-balance-filters-panel">
                <label>
                  <span>العملة</span>
                  <select
                    data-testid="trial-balance-currency"
                    aria-label="عملة ميزان المراجعة"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {ctx.currencyCodes.map((c, idx) => (
                      <option key={c} value={c}>
                        {idx === 0 && c === "ريال" ? "ريال (العملة الأساسية)" : c}
                      </option>
                    ))}
                    <option value="الكل">الكل (منفصل لكل عملة)</option>
                    <option value={localReconciliationLabel(defaultCurrency)}>{localReconciliationLabel(defaultCurrency)}</option>
                  </select>
                </label>
                <DateRangeFields
                  fromDate={fromDate}
                  toDate={toDate}
                  onFromDateChange={setFromDate}
                  onToDateChange={setToDate}
                  fromTestId="trial-balance-from-date"
                  toTestId="trial-balance-to-date"
                  clearTestId="trial-balance-clear-dates"
                />
              </div>
            </div>
          ) : null}
        </section>

        <div className="trial-balance-sections">
          {reports.map((report, idx) => (
            <div key={report.currency} className="reports-currency-block">
              <div className="smart-section-band">
                الحسابات — {report.currency}
              </div>
              <div className="trial-balance-rows">
                <div className="trial-balance-row">
                  <span className="trial-row-label">إجمالي المدين (لكم)</span>
                  <strong className="trial-row-val pos" data-testid={idx === 0 ? "trial-total-debit" : undefined}>
                    <bdi>{formatSmartReportNumber(report.totalDebitAccounts)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">إجمالي الدائن (عليكم)</span>
                  <strong className="trial-row-val neg" data-testid={idx === 0 ? "trial-total-credit" : undefined}>
                    <bdi>{formatSmartReportNumber(report.totalCreditAccounts)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">إجمالي النقدية</span>
                  <strong className={`trial-row-val ${report.cashTotal < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-cash-total" : undefined}>
                    <bdi>{formatSmartReportNumber(report.cashTotal, true)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">صافي الرصيد</span>
                  <strong className={`trial-row-val ${report.netBalance < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-net-balance" : undefined}>
                    <bdi>{formatSmartReportNumber(report.netBalance, true)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">النتيجة</span>
                  <strong className={`trial-row-val ${report.netBalance < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-result-label" : undefined}>
                    {report.resultLabel}
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">نسبة السيولة</span>
                  <strong className={`trial-row-val ${report.liquidityRatioPercent < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-liquidity" : undefined}>
                    <bdi>{report.liquidityRatioPercent.toFixed(1)}%</bdi>
                  </strong>
                </div>
              </div>

              <div className="smart-section-band">الفواتير والمخازن — {report.currency}</div>
              <div className="trial-balance-rows">
                <div className="trial-balance-row">
                  <span className="trial-row-label">المبيعات</span>
                  <strong className="trial-row-val pos" data-testid={idx === 0 ? "trial-sales-total" : undefined}>
                    <bdi>{formatSmartReportNumber(report.salesTotal)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">المشتريات</span>
                  <strong className="trial-row-val neg" data-testid={idx === 0 ? "trial-purchases-total" : undefined}>
                    <bdi>{formatSmartReportNumber(report.purchasesTotal)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">قيمة المخزون</span>
                  <strong className="trial-row-val pos" data-testid={idx === 0 ? "trial-inventory-value" : undefined}>
                    <bdi>{formatSmartReportNumber(report.inventoryValue)} {report.currency}</bdi>
                  </strong>
                </div>
                <div className="trial-balance-row">
                  <span className="trial-row-label">صافي الربح التقديري</span>
                  <strong className={`trial-row-val ${report.netProfit < 0 ? "neg" : "pos"}`} data-testid={idx === 0 ? "trial-net-profit" : undefined}>
                    <bdi>{formatSmartReportNumber(report.netProfit, true)} {report.currency}</bdi>
                  </strong>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function AccountGroupsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const [editingGroup, setEditingGroup] = useState<AccountGroupRecord | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<AccountCategory>("shop");
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>("ريال");
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting,setDeleting]=useState<AccountGroupRecord|null>(null);
  const keyboard=useKeyboard();

  const resetForm = () => {
    setEditingGroup(null);
    setName("");
    setCategory("shop");
    setCurrencyCode((ctx.workspace?.defaultCurrency as CurrencyCode) ?? "ريال");
  };

  const filteredGroups = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return ctx.accountGroups;
    return ctx.accountGroups.filter((g) =>
      matchesArabicSearch(`${g.name} ${g.legacyId} ${categoryTitle(g.category)}`, q),
    );
  }, [ctx.accountGroups, query]);

  const countByGroup = useMemo(() => {
    const counts = new Map<number, number>();
    for (const acc of ctx.accounts) {
      if (acc.groupId != null) {
        counts.set(acc.groupId, (counts.get(acc.groupId) ?? 0) + 1);
      }
    }
    return counts;
  }, [ctx.accounts]);

  if (!open) return null;

  const handleSave = async (isUpdate: boolean) => {
    const trimmed = name.trim();
    if (!trimmed) {
      ctx.showToast("أدخل اسم الصندوق أولًا");
      return;
    }
    setSaving(true);
    try {
      await saveAccountGroup(ctx.uid, {
        ...(isUpdate && editingGroup ? { id: editingGroup.id, sortOrder: editingGroup.sortOrder } : {}),
        name: trimmed,
        category,
        currencyCode,
      });
      ctx.showToast(isUpdate && editingGroup ? "تم تعديل الصندوق بنجاح" : "تم حفظ الصندوق الجديد");
      resetForm();
    } catch (err) {
      ctx.showToast(err instanceof Error ? err.message : "تعذر حفظ بيانات الصندوق");
    } finally {
      setSaving(false);
    }
  };

  return (
    <><div className="center-modal-layer" data-testid="account-groups-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق دليل الحسابات" />
      <section className="account-groups-modal" hidden={!!deleting} role="dialog" aria-modal="true" aria-labelledby="account-groups-title">
        <header className="smart-modal-header">
          <button type="button" className="smart-modal-close" onClick={onClose} aria-label="إغلاق">
            <Cross2Icon />
          </button>
          <h2 id="account-groups-title">دليل الحسابات</h2>
          <span className="smart-modal-spacer" aria-hidden="true" />
        </header>

        <fieldset className="account-groups-fieldset">
          <legend>بيانات الصندوق</legend>
          <div className="account-groups-form-grid">
            <label className="account-groups-field">
              <span className="account-groups-tag">اسم الحساب</span>
              <KeyboardInput
                data-testid="account-group-name-input"
                placeholder="اسم الصندوق أو المجموعة"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <label className="account-groups-field">
              <span className="account-groups-tag">العملة الافتراضية</span>
              <select
                aria-label="العملة الافتراضية"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value as CurrencyCode)}
              >
                {ctx.currencyCodes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="account-groups-field">
              <span className="account-groups-tag">التصنيف</span>
              <select
                aria-label="تصنيف الصندوق"
                value={category}
                onChange={(e) => setCategory(e.target.value as AccountCategory)}
              >
                <option value="sales">المبيعات</option>
                <option value="purchases">المشتريات</option>
                <option value="clients">العملاء</option>
                <option value="employees">الموظفين</option>
                <option value="transfers">الحوالات</option>
                <option value="shop">المحل</option>
              </select>
            </label>

            <label className="account-groups-field">
              <span className="account-groups-tag">بحث</span>
              <KeyboardInput
                data-testid="account-group-search-input"
                placeholder="ابحث في الصناديق..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>

          <div className="account-groups-actions">
            <button
              type="button"
              className="ag-btn save"
              disabled={saving}
              onClick={() => void handleSave(false)}
            >
              حفظ جديد
            </button>
            <button
              type="button"
              className="ag-btn edit"
              disabled={saving || !editingGroup}
              onClick={() => void handleSave(true)}
            >
              تعديل
            </button>
            <button type="button" className="ag-btn cancel" disabled={saving||!editingGroup} onClick={()=>{keyboard.hide();setDeleting(editingGroup);}}>حذف المجموعة</button>
            <button type="button" className="ag-btn cancel" onClick={resetForm}>
              إلغاء الأمر
            </button>
          </div>
        </fieldset>

        <div className="account-groups-table-wrap">
          <table className="account-groups-table">
            <thead>
              <tr>
                <th scope="col">الرقم</th>
                <th scope="col">اسم الصندوق</th>
                <th scope="col">التصنيف</th>
                <th scope="col">العملة</th>
                <th scope="col">الحسابات</th>
              </tr>
            </thead>
            <tbody>
              {filteredGroups.map((group) => {
                const isSelected = editingGroup?.id === group.id;
                const count = countByGroup.get(group.id) ?? 0;
                return (
                  <tr
                    key={group.id}
                    data-testid={`account-group-row-${group.legacyId}`}
                    className={isSelected ? "selected" : undefined}
                    onClick={() => {
                      setEditingGroup(group);
                      setName(group.name);
                      setCategory(group.category);
                      setCurrencyCode(group.currencyCode);
                    }}
                  >
                    <td>
                      <bdi>{group.legacyId}</bdi>
                    </td>
                    <td className="ag-name-cell">{group.name}</td>
                    <td>{categoryTitle(group.category)}</td>
                    <td>{group.currencyCode}</td>
                    <td>
                      <bdi>{count}</bdi>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="account-groups-footer">
          <span>انقر على أي صف لتعديله ({filteredGroups.length} / {ctx.accountGroups.length})</span>
          <button type="button" className="ag-btn close" onClick={onClose}>
            إغلاق
          </button>
        </footer>
      </section>
    </div>{deleting&&<DeleteRecordDialog name={deleting.name} onDelete={()=>deleteAccountGroup(ctx.uid,deleting.id)} onClose={()=>setDeleting(null)} onDeleted={()=>{setDeleting(null);resetForm();ctx.showToast("تم حذف المجموعة");}}/>}</>
  );
}

function ChartOfAccountsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const [searchState, setSearchState] = useState(() => createInitialSearchState());
  const [selectedGroupId, setSelectedGroupId] = useState<string>("all");
  const [balanceFilter, setBalanceFilter] = useState<"all" | "with-moves" | "non-zero" | "zero-moves">("all");
  const [sortBy, setSortBy] = useState<"code" | "name" | "balance" | "moves">("code");
  const defaultCurrency = ctx.workspace?.defaultCurrency ?? "ريال";
  const [currencyFilter, setCurrencyFilter] = useState<string>("الكل");
  const query = searchState.query;

  const groupMap = useMemo(
    () => new Map(ctx.accountGroups.map((g) => [g.id, g])),
    [ctx.accountGroups],
  );
  const currencyChoices = useMemo(
    () => collectDistinctCurrencies(ctx.accounts, ctx.ledger, ctx.currencies, defaultCurrency),
    [ctx.accounts, ctx.currencies, ctx.ledger, defaultCurrency],
  );

  const accountRows = useMemo(() => {
    if (!open) return [];
    const byAcc = new Map<string, LedgerEntryRecord[]>();
    for (const e of ctx.ledger) {
      const seen = new Set<string>();
      const push = (id?: string) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const list = byAcc.get(id);
        if (list) list.push(e);
        else byAcc.set(id, [e]);
      };
      push(e.accountId);
      push(e.counterpartAccountId);
      if (e.journalLines?.length) {
        for (const l of e.journalLines) push(l.accountId);
      }
    }
    const mode = getCurrencyReportingMode(currencyFilter);
    return ctx.accounts.map((acc) => {
      const accLedger = byAcc.get(acc.id) ?? [];
      const summary = mode === "all"
        ? computeAccountSummary(acc, accLedger, acc.currency)
        : computeAccountSummary(acc, accLedger, currencyFilter, {
            currencies: ctx.currencies,
            localCurrency: defaultCurrency,
          });
      const perCurrency = mode === "all" ? computeAccountSummaryByCurrency(acc, accLedger) : [];
      const group = acc.groupId != null ? groupMap.get(acc.groupId) : undefined;
      return {
        acc,
        summary,
        perCurrency,
        groupName: group?.name ?? categoryTitle(acc.category),
      };
    });
  }, [ctx.accounts, ctx.currencies, ctx.ledger, currencyFilter, defaultCurrency, groupMap, open]);

  const [visibleCoaCount, setVisibleCoaCount] = useState(80);
  useEffect(() => {
    if (open) setVisibleCoaCount(80);
  }, [open, balanceFilter, currencyFilter, query, selectedGroupId, sortBy]);

  const filtered = useMemo(() => {
    if (!open) return [];
    const q = normalizeArabicSearch(query);
    const mode = getCurrencyReportingMode(currencyFilter);
    const rows = accountRows.filter(({ acc, summary, groupName }) => {
      if (mode === "specific" && acc.currency !== currencyFilter && summary.entryCount === 0) {
        return false;
      }
      if (selectedGroupId !== "all" && String(acc.groupId ?? "") !== selectedGroupId) {
        return false;
      }
      if (balanceFilter === "with-moves" && summary.entryCount === 0) return false;
      if (balanceFilter === "non-zero" && compareAccountSummaryBalance(summary, 0.005) < 0) return false;
      if (balanceFilter === "zero-moves" && summary.entryCount > 0) return false;
      if (!q) return true;
      return matchesArabicSearch(
        `${acc.codeNumber} ${acc.name} ${acc.phone} ${groupName} ${categoryTitle(acc.category)} ${acc.currency} ${acc.note ?? ""}`,
        q,
      );
    });
    rows.sort((a, b) => {
      if (sortBy === "name") return a.acc.name.localeCompare(b.acc.name, "ar");
      if (sortBy === "balance") return compareAccountSummaryBalance(b.summary, a.summary);
      if (sortBy === "moves") return b.summary.entryCount - a.summary.entryCount;
      return a.acc.codeNumber - b.acc.codeNumber || a.acc.sortOrder - b.acc.sortOrder;
    });
    return rows;
  }, [accountRows, balanceFilter, currencyFilter, open, query, selectedGroupId, sortBy]);

  const totals = useMemo(() => {
    if (!open) return { debit: 0, credit: 0, activeMoves: 0, perCurrency: [] as Array<{ currency: string; debit: number; credit: number }> };
    const mode = getCurrencyReportingMode(currencyFilter);
    const activeMoves = filtered.filter((r) => r.summary.entryCount > 0).length;
    if (mode === "all") {
      const byCurr = new Map<string, ReturnType<typeof computeAccountSummary>[]>();
      for (const r of filtered) {
        for (const item of r.perCurrency) {
          if (item.isUnresolvedCurrency) continue;
          const list = byCurr.get(item.currency) ?? [];
          list.push(item.summary);
          byCurr.set(item.currency, list);
        }
      }
      const perCurrency = Array.from(byCurr.entries()).map(([curr, list]) => {
        const comb = combineAccountSummaries(list);
        return { currency: curr, debit: comb.presentation.debitTotal, credit: comb.presentation.creditTotal };
      });
      return { debit: perCurrency[0]?.debit ?? 0, credit: perCurrency[0]?.credit ?? 0, activeMoves, perCurrency };
    }
    const combined = combineAccountSummaries(filtered.map((r) => r.summary));
    return { debit: combined.presentation.debitTotal, credit: combined.presentation.creditTotal, activeMoves, perCurrency: [] as Array<{ currency: string; debit: number; credit: number }> };
  }, [currencyFilter, filtered, open]);

  const activeFiltersCount = countActiveFilters(
    { selectedGroupId, balanceFilter, sortBy, currencyFilter },
    { selectedGroupId: "all", balanceFilter: "all", sortBy: "code", currencyFilter: "الكل" },
  );

  if (!open) return null;

  return (
    <div className="center-modal-layer" data-testid="chart-of-accounts-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق شجرة الحسابات" />
      <section
        className="account-groups-modal chart-of-accounts-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chart-accounts-title"
        style={{ maxHeight: "88vh", display: "flex", flexDirection: "column" }}
      >
        <header className="smart-modal-header smart-modal-header-wide">
          <button type="button" className="smart-modal-close" onClick={onClose} aria-label="إغلاق">
            <Cross2Icon />
          </button>
          <h2 id="chart-accounts-title">
            جميع الحسابات ({filtered.length} / {ctx.accounts.length})
          </h2>
          <button
            type="button"
            className="ag-btn save"
            style={{ fontSize: 11, padding: "4px 10px", whiteSpace: "nowrap" }}
            onClick={() => {
              onClose();
              ctx.openAccountCreate("extended");
            }}
          >
            + حساب جديد
          </button>
        </header>

        <UnifiedSearchFilterBar
          testId="coa-search-bar"
          inputTestId="coa-search-input"
          ariaLabel="بحث في جميع الحسابات"
          placeholder="ابحث بالرقم أو الاسم أو الهاتف..."
          query={query}
          matchedCount={filtered.length}
          totalCount={ctx.accounts.length}
          unitLabel="حساب"
          isFocused={searchState.isFocused}
          onFocus={() => setSearchState((prev) => onSearchFocus(prev))}
          onBlur={() => setSearchState((prev) => onSearchBlur(prev))}
          onQueryChange={(next) => setSearchState((prev) => onSearchQueryChange(prev, next))}
          onClear={() => setSearchState((prev) => onSearchClear(prev))}
          onExitSearch={() => setSearchState(onSearchExit())}
          panelToggles={[
            {
              id: "filters",
              label: "التصفية والفرز",
              activeCount: activeFiltersCount,
              expanded: searchState.activePanel === "filters",
              testId: "coa-toggle-filters",
              onClick: () => setSearchState((prev) => onTogglePanel(prev, "filters")),
            },
          ]}
          expandedPanel={
            searchState.activePanel === "filters" ? (
              <div className="modal-filter-strip nasqo-modal-filter-grid">
                <select
                  aria-label="عملة شجرة الحسابات"
                  value={currencyFilter}
                  onChange={(e) => setCurrencyFilter(e.target.value)}
                >
                  <option value="الكل">الكل (بدون مصارفة)</option>
                  <option value={localReconciliationLabel(defaultCurrency)}>{localReconciliationLabel(defaultCurrency)}</option>
                  {currencyChoices.allSelectable.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="تصفية حسب المجموعة"
                  value={selectedGroupId}
                  onChange={(e) => setSelectedGroupId(e.target.value)}
                >
                  <option value="all">جميع المجموعات ({ctx.accountGroups.length})</option>
                  {ctx.accountGroups.map((g) => (
                    <option key={g.id} value={String(g.id)}>
                      {g.legacyId ? `#${g.legacyId} ` : ""}
                      {g.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="تصفية حسب الحركات"
                  value={balanceFilter}
                  onChange={(e) => setBalanceFilter(e.target.value as typeof balanceFilter)}
                >
                  <option value="all">الكل ({ctx.accounts.length})</option>
                  <option value="with-moves">حسابات لها حركات</option>
                  <option value="non-zero">حسابات برصيد غير صفري</option>
                  <option value="zero-moves">حسابات بلا حركات</option>
                </select>
                <select
                  aria-label="فرز الحسابات"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                >
                  <option value="code">ترتيب: رقم الحساب</option>
                  <option value="name">ترتيب: الاسم</option>
                  <option value="balance">ترتيب: الأعلى رصيدًا</option>
                  <option value="moves">ترتيب: الأكثر حركات</option>
                </select>
                {activeFiltersCount > 0 ? (
                  <button
                    type="button"
                    className="nasqo-reset-search-btn"
                    onClick={() => {
                      setSelectedGroupId("all");
                      setBalanceFilter("all");
                      setSortBy("code");
                    }}
                  >
                    إعادة ضبط
                  </button>
                ) : null}
              </div>
            ) : null
          }
        />

        <div className="account-groups-table-wrap" style={{ flex: 1, overflow: "auto" }}>
          <table className="account-groups-table" style={{ fontSize: 11.5 }}>
            <thead>
              <tr>
                <th>الرقم</th>
                <th>اسم الحساب</th>
                <th>المجموعة / النوع</th>
                <th>العملة</th>
                <th>افتتاحي</th>
                <th>مدين (عليه)</th>
                <th>دائن (له)</th>
                <th>الرصيد الحالي</th>
                <th>حركات</th>
                <th>كشف</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, visibleCoaCount).map(({ acc, summary, groupName }) => (
                <tr key={acc.id}>
                  <td>
                    <bdi>{acc.codeNumber}</bdi>
                  </td>
                  <td className="ag-name-cell">
                    <button
                      type="button"
                      className="modal-link-btn"
                      onClick={() => {
                        onClose();
                        ctx.flowRef.current?.push(supplierScreen(acc.id));
                      }}
                    >
                      {acc.name}
                    </button>
                    {acc.isCashAccount ? (
                      <small className="coa-cash-tag">(نقدي)</small>
                    ) : null}
                  </td>
                  <td>{groupName}</td>
                  <td>{acc.currency}</td>
                  <td>{formatAmount(acc.openingBalance)}</td>
                  <td className="coa-debit-cell">{formatAmount(summary.presentation.debitTotal)}</td>
                  <td className="coa-credit-cell">{formatAmount(summary.presentation.creditTotal)}</td>
                  <td className={`coa-bal-cell ${summary.tone}`}>
                    {formatAmount(summary.presentation.netBalance)}{" "}
                    {summary.tone === "credit" ? "له" : summary.tone === "debit" ? "عليه" : ""}
                  </td>
                  <td>{summary.entryCount}</td>
                  <td className="coa-actions-cell">
                    <button
                      type="button"
                      className="ag-btn edit coa-mini-btn"
                      onClick={() => {
                        onClose();
                        ctx.flowRef.current?.push(supplierScreen(acc.id));
                      }}
                    >
                      كشف
                    </button>
                    <button
                      type="button"
                      className="ag-btn"
                      style={{
                        padding: "2px 7px",
                        fontSize: 10,
                        background: "#f1f5f9",
                        color: "#0f172a",
                        border: "1px solid #cbd5e1",
                      }}
                      aria-label={`تعديل ${acc.name}`}
                      onClick={() => {
                        onClose();
                        ctx.openAccountEdit(acc);
                      }}
                    >
                      تعديل
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length > visibleCoaCount ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: "center", padding: 10 }}>
                    <button
                      type="button"
                      className="load-more-list-btn"
                      onClick={() => setVisibleCoaCount((v) => v + 80)}
                    >
                      عرض المزيد ({visibleCoaCount} من {filtered.length} حساب)
                    </button>
                  </td>
                </tr>
              ) : null}
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: "center", padding: 16, color: "#64748b" }}>
                    لا توجد حسابات مطابقة للتصفية الحالية.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <footer className="account-groups-footer" style={{ flexWrap: "wrap", gap: 8 }}>
          <span style={{ fontSize: 11 }}>
            نشطة بالحركات: <b>{totals.activeMoves}</b> •{" "}
            {totals.perCurrency.length > 1
              ? totals.perCurrency.map((p) => `${p.currency}: مدين ${formatAmount(p.debit)} / دائن ${formatAmount(p.credit)}`).join(" | ")
              : (
                <>
                  إجمالي المدين: <b style={{ color: "#dc2626" }}>{formatAmount(totals.debit)}</b> • إجمالي الدائن:{" "}
                  <b style={{ color: "#059669" }}>{formatAmount(totals.credit)}</b>
                </>
              )}
          </span>
          <button type="button" className="ag-btn close" onClick={onClose}>
            إغلاق
          </button>
        </footer>
      </section>
    </div>
  );
}

function CashboxesReportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const defaultCurrency = ctx.workspace?.defaultCurrency || "ريال";
  const [report, setReport] = useState<Awaited<ReturnType<typeof fetchCashboxesReport>> | null>(null);
  const [currencyFilter, setCurrencyFilter] = useState<string>(defaultCurrency);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) setFiltersOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    void fetchCashboxesReport(ctx.uid, {
      currency: currencyFilter === "الكل" ? undefined : currencyFilter,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
    })
      .then((res) => {
        if (active) setReport(res);
      })
      .catch(() => {
        if (active) setReport(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.uid, ctx.ledger.length, currencyFilter, fromDate, toDate, open]);

  if (!open) return null;
  const cashAccounts = ctx.accounts.filter((a) => a.isCashAccount);
  const dateRangeLabel = formatDateRangeLabel(fromDate, toDate);
  const activeFilterCount = countActiveFilters(
    { currencyFilter, fromDate, toDate },
    { currencyFilter: defaultCurrency, fromDate: "", toDate: "" },
  );

  return (
    <div className="center-modal-layer" data-testid="cashboxes-report-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق تقرير الصناديق" />
      <section
        className="account-groups-modal cashboxes-report-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cashboxes-report-title"
      >
        <header className="smart-modal-header">
          <button type="button" className="smart-modal-close" onClick={onClose} aria-label="إغلاق">
            <Cross2Icon />
          </button>
          <h2 id="cashboxes-report-title">صناديق النقدية والتدفق النقدي</h2>
          <button className="reference-header-action" onClick={()=>ctx.openCashboxReference(undefined,currencyFilter==="الكل"?defaultCurrency:currencyFilter)}>إدارة الصناديق</button>
          <span className="smart-modal-spacer" aria-hidden="true" />
        </header>

        <section className="nasqo-search-dock nasqo-summary-filter-dock" dir="rtl">
          <div className="nasqo-search-aux-strip">
            <div className="nasqo-search-toggles" role="toolbar" aria-label="خيارات تقرير الصناديق">
              <button
                type="button"
                data-testid="cashboxes-toggle-filters"
                className={`nasqo-aux-toggle${filtersOpen ? " is-expanded" : ""}`}
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((prev) => !prev)}
              >
                <span>الفلاتر والتاريخ</span>
                {activeFilterCount > 0 ? <em className="nasqo-aux-count">{activeFilterCount}</em> : null}
                <ChevronDownIcon className="nasqo-aux-chevron" aria-hidden="true" />
              </button>
            </div>
            <div className="nasqo-compact-summary">
              <div className="nasqo-summary-inline">
                <span>{currencyFilter === "الكل" ? "جميع العملات" : currencyFilter}</span>
                <span>
                  {" "}
                  · <bdi>{dateRangeLabel || "كامل السجل"}</bdi>
                </span>
              </div>
            </div>
          </div>
          {filtersOpen ? (
            <div className="nasqo-expanded-panel">
              <div className="reports-hub-filters nasqo-modal-filter-grid" data-testid="cashboxes-filters-panel">
                <label>
                  <span>العملة</span>
                  <select
                    aria-label="عملة تقرير الصناديق"
                    value={currencyFilter}
                    onChange={(e) => setCurrencyFilter(e.target.value)}
                  >
                    {ctx.currencyCodes.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value="الكل">الكل</option>
                  </select>
                </label>
                <DateRangeFields
                  fromDate={fromDate}
                  toDate={toDate}
                  onFromDateChange={setFromDate}
                  onToDateChange={setToDate}
                  fromTestId="cashboxes-from-date"
                  toTestId="cashboxes-to-date"
                  clearTestId="cashboxes-clear-dates"
                />
              </div>
            </div>
          ) : null}
        </section>

        <div className="account-groups-table-wrap cashboxes-table-wrap">
          {import.meta.env.VITE_NASQO_HYBRID === "1" && <p>تقرير الصناديق التاريخية المستوردة؛ حسابات النقدية التشغيلية تظهر منفصلة أدناه. لا يمثل التقرير اعتمادًا نهائيًا للنقدية.</p>}
          {loading ? (
            <NasqoBrandLoader size="sm" label="جارٍ حساب حركة الصناديق..." />
          ) : (
            <>
              <table className="account-groups-table" style={{ fontSize: 12, marginBottom: 12 }}>
                <thead>
                  <tr>
                    <th>الصندوق</th>
                    <th>الحالة</th>
                    <th>العملة</th>
                    <th>وارد</th>
                    <th>صادر</th>
                    <th>الصافي</th>
                    <th>الحركات</th>
                  </tr>
                </thead>
                <tbody>
                  {(report?.cashboxes ?? []).map((cb) => (
                    <tr key={cb.id}>
                      <td className="ag-name-cell">{cb.name}</td>
                      <td>
                        <span className={cb.isActive === false ? "coa-debit-cell" : "coa-credit-cell"} style={{ fontWeight: 700 }}>
                          {cb.isActive === false ? "موقوف" : "نشط"}
                        </span>
                      </td>
                      <td>{cb.currencyCode}</td>
                      <td className="coa-credit-cell">{formatAmount(cb.totalIn)}</td>
                      <td className="coa-debit-cell">{formatAmount(cb.totalOut)}</td>
                      <td style={{ fontWeight: 700 }}>{formatAmount(cb.netBalance)}</td>
                      <td>{cb.entryCount}</td>
                    </tr>
                  ))}
                  {(report?.cashboxes ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="coa-empty-cell">
                        لا توجد صناديق نقدية مسجلة في القاعدة.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>

              {report?.reconciliation ? (
                <div
                  className="cashbox-reconciliation-box"
                  data-testid="cashboxes-report-reconciliation"
                >
                  <strong>تسوية إجمالي النقدية ({report.reconciliation.currencyFilter}):</strong>
                  {currencyFilter === "الكل" && (report.reconciliation.totalsByCurrency?.length ?? 0) > 0 ? (
                    <div className="cashbox-currency-breakdown">
                      {report.reconciliation.totalsByCurrency!.map((ct) => (
                        <div key={ct.currency} className="cashbox-currency-row">
                          <strong>{ct.currency}</strong>
                          <div>
                            صافي الصناديق المربوطة: <b><bdi>{formatAmount(ct.linkedCashboxesNet)} {ct.currency}</bdi></b>
                          </div>
                          <div>
                            نقدية غير مربوطة ({ct.unlinkedCashCount} حركة):{" "}
                            <b><bdi>{formatAmount(ct.unlinkedCashNet)} {ct.currency}</bdi></b>
                          </div>
                          <div>
                            إجمالي صافي النقدية:{" "}
                            <b className="coa-cash-tag"><bdi>{formatAmount(ct.totalCashNet)} {ct.currency}</bdi></b>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div>
                        مجموع صافي الصناديق المربوطة: <b><bdi>{formatAmount(report.reconciliation.linkedCashboxesNet)}</bdi></b>
                      </div>
                      <div>
                        حركات نقدية مسددة بدون ربط صندوق ({report.reconciliation.unlinkedCashCount} حركة):{" "}
                        <b><bdi>{formatAmount(report.reconciliation.unlinkedCashNet)}</bdi></b> (وارد{" "}
                        {formatAmount(report.reconciliation.unlinkedCashIn)} − صادر{" "}
                        {formatAmount(report.reconciliation.unlinkedCashOut)})
                      </div>
                      <div>
                        إجمالي صافي النقدية في نطاق التقرير:{" "}
                        <b className="coa-cash-tag"><bdi>{formatAmount(report.reconciliation.totalCashNet)}</bdi></b>
                      </div>
                    </>
                  )}
                </div>
              ) : null}

              {cashAccounts.length > 0 ? (
                <div className="cashbox-accounts-section">
                  <strong>
                    حسابات الدليل المُعلّمة كنقدية ({cashAccounts.length}) — ليست صناديق خزينة:
                  </strong>
                  <div className="cashbox-accounts-grid">
                    {cashAccounts.map((acc) => {
                      const s = computeAccountSummary(acc, ctx.ledger, currencyFilter === "الكل" ? undefined : currencyFilter);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          className="cashbox-account-card"
                          onClick={() => {
                            onClose();
                            ctx.flowRef.current?.push(supplierScreen(acc.id));
                          }}
                        >
                          <span>
                            <b>{acc.name}</b> ({s.entryCount} حركة)
                          </span>
                          <span>
                            مدين: {formatAmount(s.presentation.debitTotal)} / دائن: {formatAmount(s.presentation.creditTotal)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>

        <footer className="account-groups-footer">
          <span>
            الصناديق النشطة المتاحة للسندات: {ctx.cashboxes.length}
            {report?.reconciliation && report.reconciliation.inactiveCount > 0
              ? ` (موقوف: ${report.reconciliation.inactiveCount})`
              : ""}
          </span>
          <button type="button" className="ag-btn close" onClick={onClose}>
            إغلاق
          </button>
        </footer>
      </section>
    </div>
  );
}

function CurrenciesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingCurrency, setEditingCurrency] = useState<CurrencyRecord | null>(null);
  const [name, setName] = useState("");
  const [sellRate, setSellRate] = useState("1");
  const [buyRate, setBuyRate] = useState("1");
  const [subUnit, setSubUnit] = useState("");
  const [symbol, setSymbol] = useState("");
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<CurrencyRecord | null>(null);

  const currenciesList = useMemo<CurrencyRecord[]>(
    () =>
      ctx.currencies.length > 0
        ? ctx.currencies
        : [
            {
              id: 1,
              code: "ريال",
              name: "ريال",
              symbol: "_",
              ratePrimary: 1,
              rateSecondary: 1,
              nameSecondary: "",
              legacyId: 1,
            },
          ],
    [ctx.currencies],
  );

  useEffect(() => {
    if (!open) return;
    if (selectedId == null && currenciesList.length > 0) {
      setSelectedId(currenciesList[0].id);
    }
  }, [currenciesList, open, selectedId]);

  const filteredCurrencies = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return currenciesList;
    return currenciesList.filter((c) =>
      matchesArabicSearch(`${c.legacyId ?? c.id} ${c.name} ${c.nameSecondary} ${c.symbol}`, q),
    );
  }, [currenciesList, query]);

  const resetForm = useCallback(() => {
    keyboard.hide();
    setEditingCurrency(null);
    setName("");
    setSellRate("1");
    setBuyRate("1");
    setSubUnit("");
    setSymbol("");
  }, [keyboard]);

  const loadRowForEdit = useCallback(
    (c: CurrencyRecord) => {
      setSelectedId(c.id);
      setEditingCurrency(c);
      setName(c.name);
      setSellRate(String(c.ratePrimary ?? 1));
      setBuyRate(String(c.rateSecondary ?? 1));
      setSubUnit(c.nameSecondary ?? "");
      setSymbol(c.symbol ?? "");
    },
    [],
  );

  const handleSave = async (isEditButton: boolean) => {
    keyboard.hide();
    const cleanName = name.trim();
    if (!cleanName) {
      if (isEditButton && selectedId != null) {
        const target = currenciesList.find((c) => c.id === selectedId);
        if (target) {
          loadRowForEdit(target);
          ctx.showToast(`تم تحميل عملة «${target.name}» للتعديل`);
          return;
        }
      }
      triggerHaptic("warning");
      ctx.showToast("يرجى إدخال اسم العملة أولًا");
      return;
    }
    const parsedSell = formNumber(sellRate);
    const parsedBuy = formNumber(buyRate);
    if (parsedSell === null || parsedSell <= 0 || parsedBuy === null || parsedBuy <= 0) {
      ctx.showToast("أدخل سعر شراء وبيع أكبر من صفر.");
      return;
    }
    setSaving(true);
    try {
      const targetId = isEditButton ? (editingCurrency?.id ?? selectedId ?? undefined) : editingCurrency?.id;
      const updated = await saveCurrencyRecord(ctx.uid, {
        id: targetId,
        name: cleanName,
        symbol: symbol.trim() || "_",
        nameSecondary: subUnit.trim(),
        ratePrimary: parsedSell,
        rateSecondary: parsedBuy,
      });
      const savedRow = updated.find((c) => c.name === cleanName) ?? updated[updated.length - 1];
      if (savedRow) setSelectedId(savedRow.id);
      triggerHaptic("success");
      ctx.showToast(targetId ? `تم تعديل العملة: ${cleanName}` : `تم حفظ العملة: ${cleanName}`);
      resetForm();
    } catch (err) {
      triggerHaptic("warning");
      ctx.showToast(err instanceof Error ? err.message : "تعذر حفظ العملة");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSelected = useCallback(async () => {
    keyboard.hide();
    const targetId = editingCurrency?.id ?? selectedId;
    const target = currenciesList.find((c) => c.id === targetId);
    if (!target) {
      ctx.showToast("حدد عملة من الجدول أولًا");
      return;
    }
    setDeleting(target);
  }, [ctx, currenciesList, editingCurrency?.id, keyboard, selectedId]);

  if (!open) return null;

  return (<>
    <div
      className="center-modal-layer"
      data-testid="currencies-modal"
      onKeyDown={(e) => {
        if (e.key === "F2") {
          e.preventDefault();
          const target = currenciesList.find((c) => c.id === selectedId);
          if (target) loadRowForEdit(target);
        } else if (e.key === "Delete" && document.activeElement?.tagName !== "INPUT") {
          e.preventDefault();
          void handleDeleteSelected();
        }
      }}
    >
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق نافذة العملات" />
      <section
        className="currencies-window-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="currencies-window-title"
      >
        <div className="currencies-win-chrome">
          <span className="currencies-win-caption">العملات</span>
          <button
            type="button"
            className="currencies-win-close"
            onClick={onClose}
            aria-label="إغلاق العملات"
          >
            <Cross2Icon />
          </button>
        </div>

        <header className="currencies-blue-banner">
          <h2 id="currencies-window-title">العمـــــــلات</h2>
        </header>

        <div className="currencies-form-wrap">
          <div className="currencies-form-section-title">بيانات العملة</div>
          <div className="currencies-form-box">
            <div className="currencies-form-row row-1">
              <label className="currencies-field">
                <span className="currencies-tag">إسم العملة</span>
                <KeyboardInput
                  data-testid="currency-name-input"
                  aria-label="إسم العملة"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="currencies-field rate">
                <span className="currencies-tag">سعر البيع</span>
                <KeyboardInput
                  data-testid="currency-sell-rate-input"
                  aria-label="سعر البيع"
                  inputMode="decimal"
                  value={sellRate}
                  onChange={(e) => setSellRate(e.target.value)}
                />
              </label>
              <label className="currencies-field rate">
                <span className="currencies-tag">سعر الشراء</span>
                <KeyboardInput
                  data-testid="currency-buy-rate-input"
                  aria-label="سعر الشراء"
                  inputMode="decimal"
                  value={buyRate}
                  onChange={(e) => setBuyRate(e.target.value)}
                />
              </label>
            </div>

            <div className="currencies-form-row row-2">
              <label className="currencies-field">
                <span className="currencies-tag">تجزئة العملة</span>
                <KeyboardInput
                  data-testid="currency-subunit-input"
                  aria-label="تجزئة العملة"
                  value={subUnit}
                  onChange={(e) => setSubUnit(e.target.value)}
                />
              </label>
              <label className="currencies-field wide">
                <span className="currencies-tag">إختصار العملة</span>
                <KeyboardInput
                  data-testid="currency-symbol-input"
                  aria-label="إختصار العملة"
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                />
              </label>
            </div>

            <div className="currencies-form-row row-3">
              <label className="currencies-field search">
                <span className="currencies-tag">بحث</span>
                <KeyboardInput
                  data-testid="currency-search-input"
                  aria-label="بحث العملات"
                  placeholder="ابحث بالاسم أو الرمز..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query ? (
                  <button
                    type="button"
                    className="nasqo-search-clear-btn"
                    aria-label="مسح بحث العملات"
                    onClick={() => setQuery("")}
                  >
                    <Cross2Icon />
                  </button>
                ) : null}
              </label>
              <div className="currencies-actions">
                <button
                  type="button"
                  className="curr-btn save"
                  data-testid="currency-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                >
                  حفظ
                </button>
                <button
                  type="button"
                  className="curr-btn edit"
                  data-testid="currency-edit-btn"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                >
                  تعديل
                </button>
                <button
                  type="button"
                  className="curr-btn cancel"
                  data-testid="currency-cancel-btn"
                  onClick={resetForm}
                >
                  الغاء الأمر
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="currencies-table-area">
          <table className="currencies-grid-table" data-testid="currencies-table">
            <thead>
              <tr>
                <th scope="col" className="col-num">الرقم</th>
                <th scope="col" className="col-name">اسم العملة</th>
                <th scope="col" className="col-sub">تجزئة العملة</th>
                <th scope="col" className="col-sym">رمز العملة</th>
                <th scope="col" className="col-rate">سعر البيع</th>
                <th scope="col" className="col-rate">سعر الشراء</th>
              </tr>
            </thead>
            <tbody>
              {filteredCurrencies.map((c, idx) => {
                const isSelected = selectedId === c.id;
                return (
                  <tr
                    key={c.id}
                    data-testid={`currency-row-${c.name}`}
                    className={isSelected ? "selected" : undefined}
                    onClick={() => loadRowForEdit(c)}
                  >
                    <td>{c.legacyId ?? idx + 1}</td>
                    <td className="curr-name-cell">{c.name}</td>
                    <td>{c.nameSecondary}</td>
                    <td>{c.symbol || "_"}</td>
                    <td>{c.ratePrimary}</td>
                    <td>{c.rateSecondary}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="currencies-footer-bar">
          <button
            type="button"
            className="currencies-footer-hint"
            onClick={() => {
              const target = currenciesList.find((c) => c.id === selectedId);
              if (target) loadRowForEdit(target);
            }}
          >
            تعديل العملة المحددة
          </button>
          <button
            type="button"
            className="currencies-footer-hint"
            data-testid="currency-delete-btn"
            onClick={() => void handleDeleteSelected()}
          >
            حذف العملة المحددة
          </button>

        </footer>
      </section>
    </div>
    {deleting && <DeleteRecordDialog name={deleting.name}
      onDelete={async () => { await deleteCurrencyRecord(ctx.uid, deleting.id); }}
      onClose={() => setDeleting(null)}
      onDeleted={() => { setDeleting(null); setSelectedId(null); resetForm(); ctx.showToast("تم حذف العملة"); }} />}
  </>);
}

function QuotesListModal({ open, onClose, onLegacyDraft, onLegacyAccount }: {
  open: boolean; onClose: () => void; onLegacyDraft: (record: LegacyRecord) => void; onLegacyAccount: (id: string) => void;
}) {
  const ctx = useWorkspace();
  if (!open) return null;
  const quotes = ctx.ledger.filter((entry) => entry.kind === "quote" && !entry.deleted);
  return <div className="center-modal-layer" data-testid="quotes-list-modal">
    <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق عروض الأسعار" />
    <section className="warehouse-modal legacy-destination-modal" role="dialog" aria-modal="true" aria-labelledby="quotes-list-title">
      <h2 id="quotes-list-title">عروض الأسعار</h2>
      <button type="button" className="load-more-list-btn" onClick={() => ctx.openVendorInvoice(ctx.accounts[0], "quote")}>عرض سعر جديد</button>
      <h3>العروض المحلية ({quotes.length})</h3>
      <ul>{quotes.map((entry) => <li key={entry.id}><button type="button" onClick={() => ctx.openInvoiceEdit(entry)}>{entry.accountName} · {entry.entryNumber} · {entry.amount} {entry.currency}</button></li>)}</ul>
      <LegacyRecordsPanel kind="offers" onDraft={onLegacyDraft} onAccount={onLegacyAccount} />
      <div className="form-modal-actions"><button type="button" className="cancel" onClick={onClose}>إغلاق</button></div>
    </section>
  </div>;
}

function TrashModal({ open, onClose, onLegacyDraft, onLegacyAccount }: {
  open: boolean; onClose: () => void; onLegacyDraft: (record: LegacyRecord) => void; onLegacyAccount: (id: string) => void;
}) {
  const ctx = useWorkspace();
  if (!open) return null;
  const deletedEntries = ctx.ledger.filter((e) => e.deleted);

  return (
    <div className="center-modal-layer" data-testid="trash-modal">
      <button className="center-modal-backdrop" onClick={onClose} aria-label="إغلاق سلة المحذوفات" />
      <section className="warehouse-modal legacy-destination-modal" role="dialog" aria-modal="true" aria-labelledby="trash-title">
        <h2 id="trash-title">سلة المحذوفات المحلية ({deletedEntries.length})</h2>
        <LegacyRecordsPanel kind="trash" onDraft={onLegacyDraft} onAccount={onLegacyAccount} />
        {deletedEntries.length === 0 ? (
          <p className="cash-empty">سلة المحذوفات فارغة.</p>
        ) : (
          <div style={{ display: "grid", gap: 8, maxHeight: 280, overflowY: "auto" }}>
            {deletedEntries.map((item) => (
              <div
                key={item.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  border: "1px solid var(--nasqo-line)",
                  borderRadius: 6,
                  fontSize: 12,
                }}
              >
                <div>
                  <strong>
                    #{item.entryNumber} · {item.accountName}
                  </strong>
                  <div style={{ color: "var(--nasqo-muted)" }}>
                    {formatAmount(item.amount)} {item.currency}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    onClick={async () => {
                      try {
                        await setLedgerDeleted(ctx.uid, item.id, false);
                        ctx.showToast("تمت استعادة العملية");
                      }catch(err){ctx.showToast(err instanceof Error?err.message:"تعذرت الاستعادة");}
                    }}
                    style={{
                      padding: "4px 8px",
                      borderRadius: 5,
                      background: "var(--nasqo-home-primary-bg, var(--nasqo-blue, #4338ca))",
                      color: "#fff",
                      fontSize: 11,
                    }}
                  >
                    استعادة
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await permanentlyDeleteLedger(ctx.uid, item.id);
                        ctx.showToast("تم الحذف النهائي");
                      }catch(err){ctx.showToast(err instanceof Error?err.message:"تعذر الحذف");}
                    }}
                    style={{
                      padding: "4px 8px",
                      borderRadius: 5,
                      background: "#c91b08",
                      color: "#fff",
                      fontSize: 11,
                    }}
                  >
                    حذف نهائي
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="form-modal-actions" style={{ gridTemplateColumns: "1fr" }}>
          <button className="cancel" onClick={onClose}>
            إغلاق
          </button>
        </div>
      </section>
    </div>
  );
}

function ResetDatabaseConfirmModal({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const keyboard = useKeyboard();
  const [confirmWord, setConfirmWord] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmWord("");
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  const canConfirm = confirmWord.trim() === "تفريغ";

  const handleClose = () => {
    if (busy) return;
    keyboard.hide();
    onClose();
  };

  const handleConfirm = async () => {
    if (!canConfirm || busy) return;
    keyboard.hide();
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-modal-layer" data-testid="reset-db-confirm-modal">
      <button className="center-modal-backdrop" onClick={handleClose} aria-label="إغلاق تأكيد التفريغ" />
      <section className="warehouse-modal" role="dialog" aria-modal="true" aria-labelledby="reset-db-title">
        <h2 id="reset-db-title">تفريغ البيانات</h2>
        <p style={{ margin: "0 0 10px", fontSize: 13, lineHeight: 1.6, color: "var(--nasqo-muted)" }}>
          سيؤدي هذا الإجراء إلى حذف جميع الحسابات والحركات والأصناف الحالية. تأكد من حفظ نسخة احتياطية أولًا، ثم اكتب كلمة{" "}
          <strong style={{ color: "var(--nasqo-red)" }}>تفريغ</strong> للتأكيد:
        </p>
        <KeyboardInput
          data-testid="reset-db-confirm-input"
          aria-label="اكتب كلمة تفريغ للتأكيد"
          placeholder="اكتب كلمة تفريغ هنا"
          value={confirmWord}
          onChange={(e) => setConfirmWord(e.target.value)}
        />
        <div className="form-modal-actions" style={{ marginTop: 12 }}>
          <button type="button" className="cancel" disabled={busy} onClick={handleClose}>
            إلغاء
          </button>
          <button
            type="button"
            className="save"
            data-testid="reset-db-confirm-submit"
            disabled={!canConfirm || busy}
            style={{ background: canConfirm ? "#c91b08" : undefined }}
            onClick={() => void handleConfirm()}
          >
            {busy ? "جارٍ التفريغ..." : "تأكيد التفريغ"}
          </button>
        </div>
      </section>
    </div>
  );
}

function referenceDefaultsScreen(): FlowScreen {
  const screen: FlowScreen = { id: "reference-defaults", headerHeight: 50,
    header: () => <SimpleAppHeader title="مراجع المستندات الافتراضية" onBack={() => window.dispatchEvent(new Event("nasqo:references-back"))} />,
    render: flow => <ReferenceDefaultsBody flow={flow} active={flow.current.render === screen.render} /> };
  return screen;
}
function ReferenceDefaultsBody({ flow, active }: { flow: FlowControls; active: boolean }) {
  const ctx=useWorkspace(), keyboard=useKeyboard();
  const [draft,setDraft]=useState(()=>ctx.workspace?.referenceDefaults ?? emptyReferenceDefaults());
  const [currency,setCurrency]=useState(()=>ctx.workspace?.defaultCurrency ?? "ريال");
  const [boxCurrency,setBoxCurrency]=useState(currency);
  const [account,setAccount]=useState(""); const [group,setGroup]=useState("");
  const [saving,setSaving]=useState(false), [error,setError]=useState(""), [notice,setNotice]=useState("");
  const [leave,setLeave]=useState(false),[saved,setSaved]=useState(JSON.stringify({draft,currency}));
  const dirty=JSON.stringify({draft,currency})!==saved, allowLeave=useRef(false);
  const source=useRef({uid:ctx.uid,sha:ctx.workspace?.legacySourceSha});
  const selectedAccount=ctx.accounts.find(a=>a.id===account), selectedGroup=ctx.accountGroups.find(g=>String(g.id)===group);
  const back=()=>{keyboard.hide();if(saving)return;if(dirty)setLeave(true);else flow.pop();};
  useBackLayer(active,()=>{if(allowLeave.current)return false;keyboard.hide();if(saving)return true;if(leave)setLeave(false);else if(dirty)setLeave(true);else return false;return true;},30);
  useEffect(()=>{if(!active)return;window.addEventListener("nasqo:references-back",back);return()=>window.removeEventListener("nasqo:references-back",back);});
  const change=(patch:Partial<typeof draft>)=>{setDraft(d=>({...d,...patch}));setNotice("");setError("");};
  const setBox=(key:"systemCashboxes"|"accountCashboxes"|"groupCashboxes",id:string,value:string)=>{
    const next={...draft[key]};if(value)next[id]=Number(value);else delete next[id];change({[key]:next});
  };
  const boxSelect=(label:string,key:"systemCashboxes"|"accountCashboxes"|"groupCashboxes",id:string,c:string)=>{
    const boxes=ctx.cashboxes.filter(b=>eligibleCashbox(ctx.cashboxes,b.id,c)!==undefined),value=draft[key][id];
    return <div className="cashier-settings-card"><span>{label}</span><QuickCreateField entityKind="cashbox" buttonAriaLabel={`إضافة ${label}`} disabled={!id||!c} onQuickCreate={id&&c?()=>ctx.openCashboxReference((boxId)=>setBox(key,id,String(boxId)),c):undefined} testId={`defaults-${key}-quick-create`}><select aria-label={label} value={value??""} disabled={!id} onChange={e=>setBox(key,id,e.target.value)}>
      <option value="">غير محدد — استخدام المستوى التالي</option>{boxes.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
      {value&&!boxes.some(b=>b.id===value)?<option value={value}>اختيار غير متاح — أعد الاختيار</option>:null}
    </select></QuickCreateField></div>;
  };
  const cleaned={...draft,
    warehouseId:ctx.warehouses.some(w=>w.id===draft.warehouseId)?draft.warehouseId:"",
    accountId:ctx.accounts.some(a=>a.id===draft.accountId&&!a.isCashAccount&&a.currency===currency)?draft.accountId:"",
    systemCashboxes:Object.fromEntries(Object.entries(draft.systemCashboxes).filter(([c,b])=>ctx.currencyCodes.includes(c)&&eligibleCashbox(ctx.cashboxes,b,c)!==undefined)),
    accountCashboxes:Object.fromEntries(Object.entries(draft.accountCashboxes).filter(([id,b])=>{const a=ctx.accounts.find(a=>a.id===id);return a&&eligibleCashbox(ctx.cashboxes,b,a.currency)!==undefined;})),
    groupCashboxes:Object.fromEntries(Object.entries(draft.groupCashboxes).filter(([id,b])=>{const g=ctx.accountGroups.find(g=>String(g.id)===id);return g&&eligibleCashbox(ctx.cashboxes,b,g.currencyCode)!==undefined;})),
  };
  const hasUnavailable=JSON.stringify(cleaned)!==JSON.stringify(draft);
  const save=async()=>{
    keyboard.hide();setError("");setNotice("");
    if(!ctx.workspace||source.current.uid!==ctx.uid||source.current.sha!==ctx.workspace.legacySourceSha){setError("تغيرت مساحة العمل. افتح الإعدادات من جديد.");return;}
    setSaving(true);
    try{await saveWorkspaceSettings(ctx.uid,{...ctx.workspace,defaultCurrency:currency,referenceDefaults:draft});setSaved(JSON.stringify({draft,currency}));setNotice("تم حفظ المراجع للمستندات الجديدة. لم يتغير أي مستند أو رصيد.");}
    catch(e){setError(e instanceof Error?e.message:"لم تحفظ الإعدادات.");}finally{setSaving(false);}
  };
  return <MobileScroll className="app-screen"><main className="cashier-settings-page" data-testid="reference-defaults-screen">
    <p>يُختار الصندوق حسب الحساب، ثم تصنيفه، ثم افتراضي النظام من العملة نفسها. اختيارك اليدوي له الأولوية. الكاشير يستخدم صندوقه المخصص قبل افتراضي النظام.</p>
    <p>تطبق على مستند جديد فقط. لا تغيّر مستندًا محفوظًا أو مسودة مفتوحة، ولا تعتمد كمية أو تكلفة.</p>
    <fieldset disabled={saving}>
      <div className="cashier-settings-card"><span>العملة الافتراضية</span><QuickCreateField entityKind="currency" buttonAriaLabel="إضافة عملة افتراضية جديدة" onQuickCreate={()=>ctx.openCurrencyReference((c)=>{setCurrency(c);change({accountId:""});},"nameAr")} testId="defaults-currency-quick-create"><select aria-label="عملة المستندات الافتراضية" value={currency} onChange={e=>{setCurrency(e.target.value);change({accountId:""});}}>{ctx.currencyCodes.map(c=><option key={c}>{c}</option>)}</select></QuickCreateField></div>
      <div className="cashier-settings-card"><span>المخزن الافتراضي</span><QuickCreateField entityKind="warehouse" buttonAriaLabel="إضافة مخزن افتراضي جديد" onQuickCreate={()=>ctx.openWarehouseReference((id)=>change({warehouseId:id}))} testId="defaults-warehouse-quick-create"><select aria-label="مخزن المستندات الافتراضي" value={draft.warehouseId} onChange={e=>change({warehouseId:e.target.value})}><option value="">غير محدد</option>{ctx.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></QuickCreateField></div>
      <section className="cashier-settings-card"><h3>حساب المستند الافتراضي</h3><AccountSelectCombobox accounts={ctx.accounts.filter(a=>!a.isCashAccount&&a.currency===currency)} value={draft.accountId} onChange={id=>change({accountId:id})} onAddAccount={()=>ctx.openAccountReference((id)=>change({accountId:id}),false,currency)} addAccountAriaLabel="إضافة حساب مستند افتراضي" ariaLabel="حساب المستند الافتراضي" placeholder="غير محدد"/><button className="ref-btn" onClick={()=>change({accountId:""})}>إلغاء الحساب الافتراضي</button></section>
      <section className="cashier-settings-card"><h3>صندوق النظام لكل عملة</h3><QuickCreateField entityKind="currency" buttonAriaLabel="إضافة عملة لصندوق النظام" onQuickCreate={()=>ctx.openCurrencyReference((c)=>setBoxCurrency(c),"nameAr")} testId="defaults-box-currency-quick-create"><select aria-label="عملة صندوق النظام" value={boxCurrency} onChange={e=>setBoxCurrency(e.target.value)}>{ctx.currencyCodes.map(c=><option key={c}>{c}</option>)}</select></QuickCreateField>{boxSelect("صندوق النظام","systemCashboxes",boxCurrency,boxCurrency)}</section>
      <section className="cashier-settings-card"><h3>صندوق التصنيف</h3><QuickCreateField entityKind="accountGroup" buttonAriaLabel="إضافة مجموعة حسابات جديدة" onQuickCreate={()=>ctx.openAccountGroupReference((gid)=>setGroup(String(gid)),currency)} testId="defaults-group-quick-create"><select aria-label="تصنيف الحساب الافتراضي" value={group} onChange={e=>setGroup(e.target.value)}><option value="">اختر التصنيف</option>{ctx.accountGroups.map(g=><option key={g.id} value={g.id}>{g.name} — {g.currencyCode}</option>)}</select></QuickCreateField>{boxSelect("الصندوق الخاص بالتصنيف","groupCashboxes",group,selectedGroup?.currencyCode??"")}</section>
      <section className="cashier-settings-card"><h3>صندوق الحساب</h3><AccountSelectCombobox accounts={ctx.accounts} value={account} onChange={setAccount} onAddAccount={()=>ctx.openAccountReference((id)=>setAccount(id),false,currency)} addAccountAriaLabel="إضافة حساب لتخصيص الصندوق" ariaLabel="الحساب لتخصيص الصندوق" placeholder="اختر الحساب"/>{boxSelect("الصندوق الخاص بالحساب","accountCashboxes",account,selectedAccount?.currency??"")}</section>
      {hasUnavailable?<section className="cashier-settings-card"><p role="alert">توجد مراجع محذوفة أو صناديق غير متاحة أو مختلفة العملة. لن تُستخدم تلقائيًا.</p><button className="ref-btn" onClick={()=>change(cleaned)}>إزالة التخصيصات غير المتاحة من النموذج</button><small>يلزم الحفظ لتثبيت الإزالة. لا يُحذف أي حساب أو صندوق.</small></section>:null}
      {error?<p role="alert" className="auth-error">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
      <div className="cashier-settings-actions"><button className="ref-btn green" onClick={()=>void save()}>{saving?"جارٍ الحفظ…":"حفظ مراجع المستندات"}</button><button className="ref-btn" onClick={back}>إلغاء والعودة</button></div>
      {leave?<div role="alert"><p>هناك تعديلات لم تحفظ.</p><button className="ref-btn" onClick={()=>setLeave(false)}>متابعة التعديل</button><button className="ref-btn" onClick={()=>{allowLeave.current=true;flow.pop();}}>تجاهل والعودة</button></div>:null}
    </fieldset>
  </main></MobileScroll>;
}

function cashierSettingsScreen(): FlowScreen {
  const screen: FlowScreen = { id: "cashier-settings", headerHeight: 50,
    header: () => <SimpleAppHeader title="إعدادات الكاشير" onBack={() => window.dispatchEvent(new Event("nasqo:cashier-back"))} />,
    render: flow => <CashierSettingsBody flow={flow} active={flow.current.render === screen.render} /> };
  return screen;
}

function CashierSettingsBody({ flow, active }: { flow: FlowControls; active: boolean }) {
  const ctx = useWorkspace();
  const keyboard = useKeyboard();
  const [draft, setDraft] = useState(() => ctx.workspace?.cashierSettings ?? {
    warehouseId: ctx.warehouses.find(w => w.isDefault)?.id ?? "", cashboxId: null as number | null,
    accountId: "", currency: ctx.workspace?.defaultCurrency ?? "ريال", quickItemIds: [] as string[],
  });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [editingItems, setEditingItems] = useState(false);
  const [clearPrompt, setClearPrompt] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [savedJson, setSavedJson] = useState(JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== savedJson;
  const [leavePrompt, setLeavePrompt] = useState(false);
  const source = useRef({uid:ctx.uid, sha:ctx.workspace?.legacySourceSha});
  const allowLeave = useRef(false);
  useBackLayer(active, () => {
    if (allowLeave.current) return false;
    keyboard.hide();
    if (saving) return true;
    if (clearPrompt) setClearPrompt(false);
    else if (editingItems) setEditingItems(false);
    else if (leavePrompt) setLeavePrompt(false);
    else if (dirty) setLeavePrompt(true);
    else return false;
    return true;
  }, 30);
  const accounts = ctx.accounts.filter(a => !a.isCashAccount && a.currency === draft.currency);
  const boxes = ctx.cashboxes.filter(b => b.currencyCode === draft.currency && b.isActive !== false && b.state !== 0);
  const items = ctx.inventory.filter(i => i.isActive !== false && `${i.name} ${i.sku ?? ""} ${i.legacyId ?? ""}`.includes(search.trim()));
  const update = (patch: Partial<typeof draft>) => { setDraft(d => ({ ...d, ...patch })); setNotice(""); setError(""); };
  const save = async () => {
    keyboard.hide(); setError(""); setNotice("");
    if (!ctx.workspace || (source.current.uid !== ctx.uid || source.current.sha !== ctx.workspace.legacySourceSha)) { setError("تغيرت مساحة العمل. افتح الإعدادات من جديد."); return; }
    if ((draft.warehouseId && !ctx.warehouses.some(w => w.id === draft.warehouseId)) ||
        (draft.accountId && !accounts.some(a => a.id === draft.accountId)) ||
        (draft.cashboxId !== null && !boxes.some(b => b.id === draft.cashboxId)) ||
        !ctx.currencyCodes.includes(draft.currency) ||
        draft.quickItemIds.some(id => !ctx.inventory.some(i => i.id === id && i.isActive !== false))) {
      setError("أحد الاختيارات لم يعد متاحًا أو لا يطابق العملة. راجع المراجع والأصناف قبل الحفظ."); return;
    }
    setSaving(true);
    try {
      await saveWorkspaceSettings(ctx.uid, { ...ctx.workspace, cashierSettings: draft });
      setSavedJson(JSON.stringify(draft)); setNotice("تم حفظ إعدادات الكاشير. تطبق على فاتورة كاشير جديدة فقط.");
    } catch (e) { setError(e instanceof Error ? e.message : "لم تحفظ الإعدادات. حاول مجددًا."); }
    finally { setSaving(false); }
  };
  const requestBack = () => { keyboard.hide(); if (saving) return; if (dirty) setLeavePrompt(true); else flow.pop(); };
  useEffect(() => { if (!active) return; window.addEventListener("nasqo:cashier-back", requestBack); return () => window.removeEventListener("nasqo:cashier-back", requestBack); });
  return <MobileScroll className="app-screen"><main className="cashier-settings-page" data-testid="cashier-settings-screen">
    <p>تهيئة الأصناف السريعة والمخزن والصندوق والعميل والعملة. حفظ الإعدادات لا يرحّل فاتورة ولا يغيّر رصيدًا.</p>
    <fieldset disabled={saving}>
      <section className="cashier-settings-card"><h3>أصناف الكاشير</h3><p>تخصيص الأصناف المعروضة كأزرار سريعة في فاتورة الكاشير</p>
        <strong data-testid="cashier-selected-count">تم تخصيص {draft.quickItemIds.length} صنفًا</strong>
        <div className="cashier-settings-actions"><button className="ref-btn" onClick={() => { keyboard.hide(); setEditingItems(v => !v); }}>تخصيص الأصناف</button>
        <button className="ref-btn" disabled={!draft.quickItemIds.length} onClick={() => { keyboard.hide(); setClearPrompt(true); }}>مسح الأصناف السريعة</button></div>
        {clearPrompt ? <div role="alert"><p>إزالة الاختصارات فقط؟ لن تُحذف الأصناف أو أرصدتها. يلزم حفظ الإعدادات لتثبيت التغيير.</p><button className="ref-btn" onClick={() => { update({quickItemIds: []}); setClearPrompt(false); }}>تأكيد مسح الاختصارات</button><button className="ref-btn" onClick={() => setClearPrompt(false)}>تراجع</button></div> : null}
        {editingItems ? <section data-testid="cashier-item-picker"><QuickCreateField entityKind="inventoryItem" buttonAriaLabel="إضافة صنف سريع للكاشير" onQuickCreate={()=>ctx.openItemReference((newItem)=>update({quickItemIds:[...draft.quickItemIds,newItem.id]}),draft.currency,search.trim())} testId="cashier-item-quick-create"><KeyboardInput aria-label="بحث أصناف الكاشير" placeholder="ابحث بالاسم أو الباركود أو الرقم" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} /></QuickCreateField>
          {items.slice(page * 30, (page + 1) * 30).map(item => <label className="cashier-item-option" key={item.id}><input type="checkbox" checked={draft.quickItemIds.includes(item.id)} onChange={e => update({ quickItemIds: e.target.checked ? [...draft.quickItemIds, item.id] : draft.quickItemIds.filter(id => id !== item.id) })}/><span>{item.name}<small>{item.sku}</small></span></label>)}
          {!items.length ? <p>لا توجد أصناف مطابقة</p> : null}
          <div className="cashier-settings-actions"><button className="ref-btn" disabled={page === 0} onClick={() => setPage(p => p - 1)}>السابق</button><span>{page + 1} / {Math.max(1, Math.ceil(items.length / 30))}</span><button className="ref-btn" disabled={(page + 1) * 30 >= items.length} onClick={() => setPage(p => p + 1)}>التالي</button></div>
          <button className="ref-btn" onClick={() => { keyboard.hide(); setEditingItems(false); }}>إنهاء اختيار الأصناف</button>
        </section> : null}
      </section>
      <div className="cashier-settings-card"><span>المخزن الافتراضي</span><QuickCreateField entityKind="warehouse" buttonAriaLabel="إضافة مخزن سريع للكاشير" onQuickCreate={()=>ctx.openWarehouseReference((id)=>update({warehouseId:id}))} testId="cashier-warehouse-quick-create"><select aria-label="المخزن الافتراضي" value={draft.warehouseId} onChange={e => update({warehouseId:e.target.value})}><option value="">غير محدد</option>{ctx.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></QuickCreateField></div>
      <div className="cashier-settings-card"><span>الصندوق النقدي الافتراضي</span><QuickCreateField entityKind="cashbox" buttonAriaLabel="إضافة صندوق نقدي سريع للكاشير" onQuickCreate={()=>ctx.openCashboxReference((boxId)=>update({cashboxId:boxId}),draft.currency)} testId="cashier-cashbox-quick-create"><select aria-label="الصندوق النقدي الافتراضي" value={draft.cashboxId ?? ""} onChange={e => update({cashboxId:e.target.value ? Number(e.target.value) : null})}><option value="">غير محدد</option>{boxes.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></QuickCreateField></div>
      <div className="cashier-settings-card"><span>حساب العميل الافتراضي</span><QuickCreateField entityKind="account" buttonAriaLabel="إضافة حساب عميل سريع للكاشير" onQuickCreate={()=>ctx.openAccountReference((id)=>update({accountId:id}),false,draft.currency)} testId="cashier-account-quick-create"><select aria-label="حساب العميل الافتراضي" value={draft.accountId} onChange={e => update({accountId:e.target.value})}><option value="">غير محدد</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></QuickCreateField></div>
      <div className="cashier-settings-card"><span>العملة الافتراضية</span><QuickCreateField entityKind="currency" buttonAriaLabel="إضافة عملة سريعة للكاشير" onQuickCreate={()=>ctx.openCurrencyReference((c)=>update({currency:c as CurrencyCode,accountId:"",cashboxId:null}),"nameAr")} testId="cashier-currency-quick-create"><select aria-label="عملة الكاشير" value={draft.currency} onChange={e => update({currency:e.target.value as CurrencyCode, accountId:"", cashboxId:null})}>{ctx.currencyCodes.map(c => <option key={c} value={c}>{c}</option>)}</select></QuickCreateField><small>تغيير العملة يتطلب إعادة اختيار صندوق وحساب مطابقين.</small></div>
      {error ? <p role="alert" className="auth-error">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
      <div className="cashier-settings-actions"><button className="ref-btn green" onClick={() => void save()}>{saving ? "جارٍ الحفظ…" : "حفظ إعدادات الكاشير"}</button><button className="ref-btn" onClick={requestBack}>إلغاء والعودة</button></div>
      <button className="ref-btn" disabled={dirty} onClick={() => { keyboard.hide(); ctx.openCashier(); }}>فتح الكاشير</button>
      {leavePrompt ? <div role="alert"><p>هناك تعديلات لم تحفظ.</p><button className="ref-btn" onClick={() => setLeavePrompt(false)}>متابعة التعديل</button><button className="ref-btn" onClick={() => { allowLeave.current = true; flow.pop(); }}>تجاهل والعودة</button></div> : null}
    </fieldset>
  </main></MobileScroll>;
}

function systemSettingsScreen(): FlowScreen {
  return {
    id: "system-settings",
    headerHeight: 50,
    header: (flow) => <SimpleAppHeader title="الإعدادات" onBack={flow.pop} />,
    render: (flow) => <SystemSettingsScreenBody flow={flow} />,
  };
}

function SystemSettingsScreenBody({ flow }: { flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  return (
    <SystemSettingsPage
      onOpenBusinessSetup={ctx.openBusinessSetup}
      onOpenReferenceDefaults={() => flow.push(referenceDefaultsScreen())}
      onOpenCashierSettings={() => flow.push(cashierSettingsScreen())}
      uid={ctx.uid}
      userEmail={ctx.userEmail}
      workspace={ctx.workspace}
      currencyOptions={ctx.currencyCodes}
      extended={ctx.extendedSettings}
      onChangeExtended={ctx.setExtendedSettings}
      themeMode={ctx.themeMode}
      onChangeThemeMode={ctx.setThemeMode}
      brandColor={ctx.brandColor}
      onChangeBrandColor={ctx.setBrandColor}
      onResetBrandColor={ctx.resetBrandColor}
      hapticsEnabled={ctx.hapticsEnabled}
      onChangeHaptics={ctx.setHapticsEnabled}
      lastBackupIso={ctx.lastBackupIso}
      onOpenBackupModal={ctx.openBackupModal}
      onDownloadSqlite={() => {
        void downloadUnifiedSqliteFile(ctx.uid)
          .then((result) => ctx.showToast(localBackupOutcomeText(result)))
          .catch((err) => {
            triggerHaptic("warning");
            ctx.showToast(
              err instanceof Error && err.message
                ? err.message
                : "تعذر تحميل ملف قاعدة البيانات.",
              6000,
            );
          });
      }}
      onSyncDatabase={() => {
        void refreshWorkspaceFromServer(ctx.uid)
          .then(() => {
            triggerHaptic("success");
            ctx.showToast("تم تحديث البيانات من قاعدة البيانات بنجاح");
          })
          .catch((err) => {
            triggerHaptic("warning");
            ctx.showToast(
              err instanceof Error && err.message
                ? err.message
                : "تعذر تحديث البيانات من القاعدة.",
              6000,
            );
          });
      }}
      onSeedDemoData={usesNativeDocumentOutput()?undefined:() => { void ctx.seedDemoWorkspaceNow(); }}
      onResetDatabase={usesNativeDocumentOutput()?undefined:() => { ctx.resetWorkspaceToEmptyNow(); }}
      onOpenGoogleDrive={ctx.openGoogleDriveModal}
      onOpenFullSqliteImport={ctx.openFullSqliteImport}
      onRestoreJson={ctx.triggerJsonRestore}
      onOpenInvoiceRoles={import.meta.env.VITE_NASQO_HYBRID === "1" ? () => {
        void hybridBridge.invoke("openInvoiceRoles",{workspaceId:ctx.uid})
          .catch(err=>ctx.showToast(err instanceof Error?err.message:"تعذر فتح إعدادات الترحيل."));
      } : undefined}
      onOpenStockReconciliation={import.meta.env.VITE_NASQO_HYBRID === "1" && ctx.inventory.some(i=>i.quantityUnverified||i.costUnverified||i.legacyStockPending) ? () => {
        void hybridBridge.invoke<"openStockReconciliation",{changed?:boolean}>("openStockReconciliation",{workspaceId:ctx.uid})
          .then(async result=>{if(result?.changed)await refreshWorkspaceFromServer(ctx.uid);})
          .catch(err=>ctx.showToast(err instanceof Error?err.message:"تعذر فتح مطابقة المخزون."));
      } : undefined}
      onOpenTrash={ctx.openTrash}
      onSignOut={ctx.handleSignOut}
      onNotify={ctx.showToast}
      onBack={flow.pop}
    />
  );
}

function SheetContent({
  kind,
  setKind,
}: {
  kind: SheetKind;
  setKind: (kind: SheetKind) => void;
}) {
  const ctx = useWorkspace();
  if (kind === "notifications") {
    const overLimit = ctx.accounts.filter((a) => {
      const s = computeAccountSummary(a, ctx.ledger);
      return a.creditLimit > 0 && compareAccountSummaryBalance(s, a.creditLimit) > 0;
    });
    return (
      <div className="filter-sheet">
        {overLimit.length === 0 ? (
          <p className="cash-empty">جميع الحسابات ضمن سقف المديونية المحدد.</p>
        ) : (
          overLimit.map((acc) => {
            const s = computeAccountSummary(acc, ctx.ledger);
            return (
              <div
                key={acc.id}
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "var(--nasqo-warning-bg)",
                  color: "var(--nasqo-red)",
                  fontSize: 12,
                  marginBottom: 6,
                }}
              >
                <strong>تجاوز سقف المديونية: {acc.name}</strong>
                <div>
                  الرصيد: {formatAmount(s.presentation.netBalance)} / السقف: {formatAmount(acc.creditLimit)}
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  }
  if (kind === "filters") {
    const activeEntries = ctx.ledger.filter((e) => !e.deleted);
    const scopedEntries = ctx.activeStatementAccountId
      ? activeEntries.filter(
          (e) =>
            e.accountId === ctx.activeStatementAccountId ||
            e.counterpartAccountId === ctx.activeStatementAccountId,
        )
      : activeEntries;
    const f = ctx.statementFilter;
    return (
      <div className="filter-sheet" data-testid="statement-filters-sheet">
        <span className="sheet-label">
          {ctx.activeStatementAccountId
            ? `عمليات الحساب النشطة: ${scopedEntries.length} (إجمالي الدفتر: ${activeEntries.length})`
            : `العمليات النشطة بالدفتر: ${activeEntries.length}`}
        </span>
        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
          <span>نوع العملية</span>
          <select
            aria-label="تصفية نوع العملية"
            value={f.docKind}
            onChange={(e) =>
              ctx.setStatementFilter((prev) => ({
                ...prev,
                docKind: e.target.value as "all" | "invoice" | "voucher" | "return" | "quote" | "order",
              }))
            }
            style={{ height: 36, border: "1px solid var(--nasqo-line)", borderRadius: 6, padding: "0 8px" }}
          >
            <option value="all">جميع الحركات والفواتير</option>
            <option value="invoice">الفواتير فقط</option>
            <option value="voucher">السندات فقط</option>
            <option value="return">المردودات فقط</option>
            <option value="quote">عروض الأسعار</option>
            <option value="order">الطلبيات</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
          <span>الفترة الزمنية</span>
          <select
            aria-label="تصفية الفترة"
            value={f.period}
            onChange={(e) => {
              const p = e.target.value;
              const bounds = businessDateRange(p, ctx.workspace?.businessProfile?.timezone);
              ctx.setStatementFilter((prev) => ({
                ...prev,
                period: p,
                fromDate: bounds.fromDate,
                toDate: bounds.toDate,
              }));
            }}
            style={{ height: 36, border: "1px solid var(--nasqo-line)", borderRadius: 6, padding: "0 8px" }}
          >
            <option value="الكل">الكل (جميع الفترات)</option>
            <option value="يومي">اليوم</option>
            <option value="شهري">الشهر الحالي</option>
            <option value="سنوي">السنة الحالية</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
          <span>ترتيب العرض</span>
          <select
            aria-label="ترتيب الحركات"
            value={f.sortOrder}
            onChange={(e) =>
              ctx.setStatementFilter((prev) => ({
                ...prev,
                sortOrder: e.target.value === "asc" ? "asc" : "desc",
              }))
            }
            style={{ height: 36, border: "1px solid var(--nasqo-line)", borderRadius: 6, padding: "0 8px" }}
          >
            <option value="desc">الأحدث أولًا (تنازلي)</option>
            <option value="asc">الأقدم أولًا (تصاعدي)</option>
          </select>
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <input
            type="checkbox"
            checked={f.showPreviousBalance ?? false}
            onChange={(e) =>
              ctx.setStatementFilter((prev) => ({ ...prev, showPreviousBalance: e.target.checked }))
            }
          />
          <span>إظهار الرصيد السابق</span>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <button
            type="button"
            className="cancel"
            onClick={() => {
              ctx.setStatementFilter({
                docKind: "all",
                sortOrder: "desc",
                period: "الكل",
                fromDate: "",
                toDate: "",
                showPreviousBalance: null,
              });
              ctx.showToast("تمت إعادة ضبط التصفية");
            }}
          >
            إعادة ضبط
          </button>
          <button
            type="button"
            className="primary full"
            onClick={() => {
              setKind(null);
              ctx.showToast("تم تحديث العرض حسب عوامل التصفية");
            }}
          >
            تطبيق التصفية
          </button>
        </div>
      </div>
    );
  }
  if (kind === "export") {
    return (
      <div className="sheet-action-list">
        <button
          onClick={() => {
            setKind(null);
            triggerPrintWithLoader("جارٍ تجهيز الطباعة...");
          }}
        >
          <span>
            <FileTextIcon />
          </span>
          <div>
            <strong>طباعة / حفظ PDF</strong>
            <small>مستند جاهز للطباعة</small>
          </div>
          <ChevronLeftIcon />
        </button>
      </div>
    );
  }
  return null;
}

function sheetTitle(kind: SheetKind) {
  return (
    ({
      filters: "التصفية والترتيب",
      export: "تصدير كشف الحساب",
      notifications: "تنبيهات الحدود والأرصدة",
    }) as Record<Exclude<SheetKind, null>, string>
  )[kind as Exclude<SheetKind, null>] ?? "";
}

function sheetDescription(kind: SheetKind) {
  if (kind === "export") return "طباعة وتصدير التقارير المالية";
  return undefined;
}

function cashInvoicePreviewScreen(entryId: string): FlowScreen {
  return {
    id: `invoice-preview-${entryId}`,
    headerHeight: 58,
    header: (flow) => <SimpleAppHeader title="معاينة الفاتورة" onBack={flow.pop} />,
    render: (flow) => <CashInvoicePreviewPage entryId={entryId} flow={flow} />,
  };
}

function CashInvoicePreviewPage({ entryId, flow }: { entryId: string; flow: FlowControls }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  const entry = ctx.ledger.find((e) => e.id === entryId || String(e.entryNumber) === entryId);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(373);
  const [zoom, setZoom] = useState<number | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [generatedAt] = useState(() => new Date());
  const [invoiceLines, setInvoiceLines] = useState<UnifiedInvoiceLine[]>([]);
  const [documentHeight, setDocumentHeight] = useState(908);
  const fitScale = Math.min(viewportWidth / 1280, 1);
  const scale = zoom ?? fitScale;

  useEffect(() => {
    if (!entry) {
      setInvoiceLines([]);
      return;
    }
    let active = true;
    void fetchInvoiceDetailWithLines(ctx.uid, entry.id)
      .then((detail) => {
        if (active) setInvoiceLines(detail.lines ?? []);
      })
      .catch(() => {
        if (active) setInvoiceLines([]);
      });
    return () => {
      active = false;
    };
  }, [ctx.uid, entry]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const updateWidth = () => setViewportWidth(viewport.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
  }, [scale]);

  const moveDocument = (direction: -1 | 1) =>
    viewportRef.current?.scrollBy({ left: direction * 240, behavior: "smooth" });

  const handleDownloadPdf = async () => {
    if (!entry || downloadingPdf) return;
    setDownloadingPdf(true);
    triggerHaptic("light");
    try {
      await ctx.runWithLoader("جارٍ إنشاء ملف PDF للفاتورة...", async () => {
        const { generatePrintableInvoicePdfFromDatabase } = await import("./utils/exportPdf");
        const { filename,result } = await generatePrintableInvoicePdfFromDatabase(ctx.uid, entry.id, {
          companyName: ctx.workspace?.companyName || "نسقو برو",
          footerNote: ctx.extendedSettings.salesInvoiceFooterNote,
          fallbackEntry: entry,
        });
        if(result==="cancelled"){ctx.showToast("تم إلغاء حفظ الفاتورة");return;}
        triggerHaptic("success");
        ctx.showToast(`تم حفظ ملخص الفاتورة (${filename})`);
      });
    } catch {
      triggerHaptic("warning");
      ctx.showToast("تعذّر إنشاء ملف PDF للفاتورة");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleUploadPdfToDrive = async () => {
    if (!entry || uploadingDrive) return;
    setUploadingDrive(true);
    triggerHaptic("light");
    try {
      await ctx.runWithLoader("جارٍ رفع الفاتورة إلى Google Drive...", async () => {
        const detail = await fetchInvoiceDetailWithLines(ctx.uid, entry.id);
        if ((detail.entry.invoiceContent === "items" && !detail.lines.length) ||
            (detail.entry.lineCount ?? 0) > detail.lines.length) {
          throw new Error("تفاصيل الأصناف غير متاحة؛ لم يُنشأ مستند ناقص.");
        }
        const { buildInvoicePdfSummaryData, buildInvoiceSummaryPdfBytes } = await import("./utils/exportPdf");
        const summary = buildInvoicePdfSummaryData({ ...detail.entry,
          lines: detail.lines.map((line) => ({ ...line, inventoryItemId: line.inventoryItemId ?? undefined })),
        }, {
          companyName: ctx.workspace?.companyName || "نسقو برو",
          footerNote: ctx.extendedSettings.salesInvoiceFooterNote,
        });
        const { bytes, filename, mimeType } = await buildInvoiceSummaryPdfBytes(summary);
        let token = getGoogleAccessToken();
        if (!token) {
          const authResult = await connectGoogleDrive();
          token = authResult.accessToken;
        }
        try {
          const folder = await findOrCreateDriveFolder(token, "NASQO Pro Invoices");
          await uploadFileToDrive(token, {
            name: filename,
            content: bytes,
            mimeType,
            parentId: folder.id,
            description: `فاتورة ${summary.title} #${summary.entryNumber} - ${summary.accountName}`,
          });
        } catch (err) {
          if (err instanceof DriveAuthExpiredError) {
            const authResult = await connectGoogleDrive();
            const folder = await findOrCreateDriveFolder(authResult.accessToken, "NASQO Pro Invoices");
            await uploadFileToDrive(authResult.accessToken, {
              name: filename,
              content: bytes,
              mimeType,
              parentId: folder.id,
              description: `فاتورة ${summary.title} #${summary.entryNumber} - ${summary.accountName}`,
            });
          } else {
            throw err;
          }
        }
        triggerHaptic("success");
        ctx.showToast(`تم حفظ الفاتورة PDF في Google Drive: ${filename}`);
      });
    } catch (err) {
      triggerHaptic("warning");
      ctx.showToast(
        err instanceof Error
          ? `تعذر رفع الفاتورة إلى Drive: ${err.message}`
          : "تعذر رفع الفاتورة إلى Google Drive",
      );
    } finally {
      setUploadingDrive(false);
    }
  };

  if (!entry) {
    return (
      <MobileScroll className="app-screen">
        <p className="cash-invoice-unavailable">لم يُعثر على المستند المطلوب.</p>
      </MobileScroll>
    );
  }

  return (
    <main className="cash-invoice-preview" data-testid="cash-invoice-screen">
      <div className="cash-invoice-controls" role="group" aria-label="تكبير الفاتورة وتنزيل PDF">
        <button
          data-testid="cash-invoice-zoom-in"
          aria-label="تكبير الفاتورة"
          disabled={scale >= 1.5}
          onClick={() => setZoom(Math.min(1.5, Math.ceil((scale + 0.01) * 4) / 4))}
        >
          +
        </button>
        <output data-testid="cash-invoice-zoom-value" aria-live="polite">
          {Math.round(scale * 100)}%
        </output>
        <button
          data-testid="cash-invoice-zoom-out"
          aria-label="تصغير الفاتورة"
          disabled={scale <= fitScale}
          onClick={() => setZoom(Math.max(fitScale, Math.floor((scale - 0.01) * 4) / 4))}
        >
          −
        </button>
        <button className="cash-invoice-fit" data-testid="cash-invoice-reset" onClick={() => setZoom(null)}>
          ملاءمة العرض
        </button>
        <button className="cash-invoice-actual" data-testid="cash-invoice-actual-size" onClick={() => setZoom(1)}>
          100%
        </button>
        {canManagePrinters() && (
          <button type="button" className="cash-invoice-actual" data-testid="cash-invoice-direct-print"
            onClick={() => void queuePrint("document", entry.id, ctx.showToast)}>
            طباعة مباشرة
          </button>
        )}
        <button
          className="cash-invoice-actual"
          onClick={() => triggerPrintWithLoader("جارٍ تجهيز طباعة الفاتورة...")}
          aria-label="طباعة الفاتورة"
        >
          طباعة PDF
        </button>
        <button
          type="button"
          className="cash-invoice-download"
          data-testid="cash-invoice-whatsapp-btn"
          aria-label="مشاركة الفاتورة عبر واتساب مع الرصيد"
          onClick={() => {
            const targetAcc = ctx.accounts.find((a) => a.id === entry.accountId);
            if (!targetAcc) {
              ctx.showToast("تعذر العثور على حساب المستند للمشاركة");
              return;
            }
            void shareDocumentViaWhatsApp({
              account: targetAcc,
              entry,
              ledger: ctx.ledger,
              companyName: ctx.workspace?.companyName,
              showToast: ctx.showToast,
            });
          }}
        >
          <WhatsAppIcon variant="glyph" />
          <span>واتساب</span>
        </button>
        <button
          type="button"
          className="cash-invoice-download"
          data-testid="cash-invoice-download-pdf"
          aria-label="تنزيل ملخص الفاتورة PDF"
          disabled={downloadingPdf}
          onClick={() => void handleDownloadPdf()}
        >
          <DownloadIcon />
          <span>{downloadingPdf ? "جارٍ الإنشاء..." : "تنزيل PDF"}</span>
        </button>
        <button
          type="button"
          className="cash-invoice-drive"
          data-testid="cash-invoice-upload-drive"
          aria-label="رفع الفاتورة PDF إلى Google Drive"
          disabled={uploadingDrive}
          onClick={() => void handleUploadPdfToDrive()}
        >
          <GlobeIcon />
          <span>{uploadingDrive ? "جارٍ الرفع..." : "حفظ لـ Drive"}</span>
        </button>
        <button
          type="button"
          className="cash-invoice-download"
          data-testid="invoice-universal-file-actions"
          aria-label="مشاركة وملفات ومرفقات الفاتورة"
          onClick={() => {
            ctx.openUniversalDocActions({
              title: `مستندات ومرفقات الفاتورة #${entry.entryNumber}`,
              sourceKind: "invoice",
              entityType: "invoice",
              entityId: entry.id,
              defaultFormatId: "pdf",
              availableFormats: ["pdf", "txt", "json"],
              onOpenFileCenter: (tab) => ctx.openFileCenter(tab || "exports"),
              onStatus: (msg) => ctx.showToast(msg),
              onBuildBytes: async (formatId) => {
                const resolvedEntry = {
                  ...entry,
                  lines: invoiceLines.length
                    ? invoiceLines.map((l) => ({ ...l, inventoryItemId: l.inventoryItemId ?? undefined }))
                    : entry.lines,
                };
                if (formatId === "json") {
                  return {
                    bytes: new TextEncoder().encode(JSON.stringify(resolvedEntry, null, 2)),
                    fileName: `nasqo-invoice-${entry.entryNumber}.json`,
                    mimeType: "application/json",
                  };
                }
                if (formatId === "txt") {
                  const txt = `فاتورة #${entry.entryNumber}\nالحساب: ${entry.accountName}\nالتاريخ: ${entry.entryDate}\nالإجمالي: ${formatAmount(entry.amount)} ${entry.currency}\nالبيان: ${entry.details}`;
                  return {
                    bytes: new TextEncoder().encode(txt),
                    fileName: `nasqo-invoice-${entry.entryNumber}.txt`,
                    mimeType: "text/plain;charset=utf-8",
                  };
                }
                const { buildInvoicePdfSummaryData, buildInvoiceSummaryPdfBytes } = await import("./utils/exportPdf");
                const summary = buildInvoicePdfSummaryData(resolvedEntry, {
                  companyName: ctx.workspace?.companyName || "نسقو برو",
                  footerNote: ctx.extendedSettings.salesInvoiceFooterNote,
                });
                const built = await buildInvoiceSummaryPdfBytes(summary);
                return { bytes: built.bytes, fileName: built.filename, mimeType: built.mimeType };
              },
            });
          }}
        >
          <Share1Icon />
          <span>مشاركة وملفات</span>
        </button>
      </div>
      <div className="cash-invoice-reader-hint">
        {scale > fitScale ? (
          <>
            <button aria-label="تحريك الفاتورة إلى اليمين" onClick={() => moveDocument(1)}>
              <ArrowRightIcon />
            </button>
            <span>مرّر لقراءة بقية المستند</span>
            <button aria-label="تحريك الفاتورة إلى اليسار" onClick={() => moveDocument(-1)}>
              <ArrowLeftIcon />
            </button>
          </>
        ) : (
          <span>
            مستند رقم {entry.entryNumber} · اضغط تنزيل PDF لحفظ ملخص الفاتورة أو طباعة PDF
          </span>
        )}
      </div>
      <MobileScroll className="cash-invoice-scroll">
        <div className="cash-invoice-horizontal" ref={viewportRef} data-testid="cash-invoice-pan" tabIndex={0} aria-label="عرض مستند الفاتورة">
          <div
            className="cash-invoice-sheet-space"
            style={{
              width: 1280 * scale,
              height: Math.max(documentHeight, 908, 600 + Math.max(invoiceLines.length, entry.lineCount ?? 0, 1) * 52) * scale,
              marginInline: "auto",
              direction: "ltr",
            }}
          >
            <CashInvoiceDocument
              companyName={ctx.workspace?.companyName || "نسقو برو"}
              entry={entry}
              generatedAt={generatedAt}
              scale={scale}
              footerNote={ctx.extendedSettings.salesInvoiceFooterNote}
              invoiceLines={invoiceLines}
              onHeightChange={setDocumentHeight}
            />
          </div>
        </div>
      </MobileScroll>
    </main>
  );
}

function CashInvoiceDocument({
  companyName,
  entry,
  generatedAt,
  scale,
  footerNote,
  invoiceLines = [],
  onHeightChange,
}: {
  companyName: string;
  entry: LedgerEntryRecord;
  generatedAt: Date;
  scale: number;
  footerNote?: string;
  invoiceLines?: readonly UnifiedInvoiceLine[];
  onHeightChange?: (height: number) => void;
}) {
  const documentRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const document = documentRef.current;
    if (!document || !onHeightChange) return;
    const measure = () => onHeightChange(document.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document);
    return () => observer.disconnect();
  }, [onHeightChange]);
  const stamp = `${generatedAt.getFullYear()}-${String(generatedAt.getMonth() + 1).padStart(2, "0")}-${String(
    generatedAt.getDate(),
  ).padStart(2, "0")} ${String(generatedAt.getHours()).padStart(2, "0")}:${String(
    generatedAt.getMinutes(),
  ).padStart(2, "0")}`;

  const lines = entry.details
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const totalQuantity =
    invoiceLines.length > 0
      ? invoiceLines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)
      : Math.max(1, lines.length);

  const tafqeetText = amountToArabicWords(entry.amount, entry.currency);

  return (
    <article
      ref={documentRef}
      className="cash-invoice-document cash-invoice-document-flow"
      data-testid="cash-invoice-document"
      dir="rtl"
      aria-label={`مستند رقم ${entry.entryNumber}`}
      style={{
        transform: `scale(${scale})`,
        minHeight: Math.max(908, 600 + Math.max(invoiceLines.length, lines.length, 1) * 52),
      }}
    >
      <div className="cash-invoice-header-band">
        <div className="cash-invoice-merchant arabic">
          <span>{companyName}</span>
          <span>إدارة الحسابات والفواتير</span>
        </div>
        <div className="cash-invoice-center-badge">
          <h1>{entry.typeLabel}</h1>
        </div>
        <div className="cash-invoice-merchant english" lang="en" dir="ltr">
          <span>NASQO PRO</span>
          <span>Business Accounting</span>
        </div>
      </div>
      <div className="cash-invoice-divider-flow" />
      <div className="cash-invoice-meta-pair">
        <p className="cash-invoice-date-flow">
          التاريخ : <bdi>{entry.entryDate}</bdi>
        </p>
        <p className="cash-invoice-number-flow">
          الرقم : <bdi>{entry.entryNumber}</bdi>
        </p>
      </div>
      <div className="cash-invoice-meta-pair">
        <p className="cash-invoice-recipient-flow">الأخ / {entry.accountName}</p>
        <p className="cash-invoice-salutation-flow">المحترم</p>
      </div>
      {entry.sourceReference ? (
        <p className="cash-invoice-description-flow" data-testid="cash-invoice-source-reference" style={{ overflowWrap: "anywhere" }}>
          المرجع / {entry.sourceReference}
        </p>
      ) : null}
      <p className="cash-invoice-description-flow" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        البيان /{entry.warehouseName ? ` (${entry.warehouseName})` : ""}
        {entry.details && entry.details !== entry.typeLabel
          ? ` ${entry.details}`
          : ""}
      </p>
      <table className="cash-invoice-table cash-invoice-table-flow" aria-label="بنود المستند">
        <colgroup>
          <col style={{ width: 538 }} />
          <col style={{ width: 146 }} />
          <col style={{ width: 172 }} />
          <col style={{ width: 134 }} />
          <col style={{ width: 194 }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">الصنف</th>
            <th scope="col">الوحدة</th>
            <th scope="col">سعر الوحدة</th>
            <th scope="col">الكمية</th>
            <th scope="col">المجموع</th>
          </tr>
        </thead>
        <tbody>
          {invoiceLines.length > 0 ? (
            invoiceLines.map((line) => (
              <tr key={line.id}>
                <td>
                  {line.itemName || line.details || entry.typeLabel}
                  <div data-testid={`cash-invoice-line-metadata-${line.id}`} style={{ fontSize: "0.75em", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {line.details && line.details !== line.itemName ? <div>البيان: {line.details}</div> : null}
                    {line.discount != null && line.discount !== 0 ? <div>خصم البند المسجل: {formatAmount(line.discount)}</div> : null}
                    {line.bonus != null && line.bonus !== 0 ? <div>الكمية المجانية: {formatAmount(line.bonus)}</div> : null}
                    {line.expiryDate ? <div>تاريخ الصلاحية: {line.expiryDate}</div> : null}
                  </div>
                </td>
                <td>{line.unit || "حبة"}</td>
                <td className="red">{formatAmount(line.price)}</td>
                <td>{formatQuantity(line.quantity)}</td>
                <td className="blue">{formatAmount(line.total)}</td>
              </tr>
            ))
          ) : lines.length > 1 ? (
            lines.map((line, idx) => (
              <tr key={idx}>
                <td>{line}</td>
                <td>بند</td>
                <td className="red">{idx === 0 ? formatAmount(entry.amount) : "—"}</td>
                <td>1</td>
                <td className="blue">{idx === 0 ? formatAmount(entry.amount) : "—"}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td>{lines[0] || entry.typeLabel}</td>
              <td>عملية</td>
              <td className="red">{formatAmount(entry.amount)}</td>
              <td>1</td>
              <td className="blue">{formatAmount(entry.amount)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="cash-invoice-summary-flow">
        {entry.headerDiscount != null && entry.headerDiscount !== 0 ? (
          <div data-testid="cash-invoice-header-discount">
            <strong>خصم الفاتورة المسجل</strong>
            <bdi>{formatAmount(entry.headerDiscount)}</bdi>
            <small>الإجمالي هو المبلغ الأصلي للمستند</small>
          </div>
        ) : null}
        <div>
          <strong>الكمية</strong>
          <bdi data-testid="cash-invoice-quantity-total">{formatAmount(totalQuantity)}</bdi>
        </div>
        <div>
          <strong>الإجمالي</strong>
          <bdi className="blue" data-testid="cash-invoice-grand-total">
            {formatAmount(entry.amount)}
          </bdi>
        </div>
      </div>
      <p className="cash-invoice-total-words cash-invoice-total-words-flow" data-testid="cash-invoice-tafqeet">
        {tafqeetText}
        {footerNote ? ` — ${footerNote}` : ""}
      </p>
      <footer className="cash-invoice-document-footer cash-invoice-document-footer-flow">
        <time dateTime={generatedAt.toISOString()}>{stamp}</time>
        <span dir="rtl">صفحة 1 | {companyName}</span>
      </footer>
    </article>
  );
}

function fileCenterScreen(initialTab: FileCenterTab = "incoming"): FlowScreen {
  return {
    id: "file-center",
    headerHeight: 58,
    footerHeight: 68,
    header: (flow) => <SimpleAppHeader title="مركز الملفات والمشاركة" onBack={flow.pop} />,
    footer: (flow) => <DashboardBottomNav flow={flow} />,
    render: (flow) => <FileCenterHostPage flow={flow} initialTab={initialTab} />,
  };
}

function FileCenterHostPage({ flow, initialTab }: { flow: FlowControls; initialTab: FileCenterTab }) {
  const ctx = useWorkspace();
  ctx.flowRef.current = flow;
  return (
    <MobileScroll className="app-screen">
      <Suspense fallback={<NasqoBrandLoader size="md" label="جارٍ فتح مركز الملفات..." />}>
      <FileManagementCenter
        initialBucket={initialTab}
        workspaceName={ctx.workspace?.companyName}
        onOpenImportReview={(kind, bytes, fileName) => ctx.openImportReview(kind, bytes, fileName)}
        onTriggerBackupRestore={(bytes, fileName) => {
          void ctx.restoreBackupFromBytes(bytes, fileName);
        }}
        onExportWorkspaceBackup={() => ctx.openBackupModal()}
        onNotify={(msg, duration) => ctx.showToast(msg, duration)}
      />
      </Suspense>
    </MobileScroll>
  );
}
