import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { computeAccountSummary, matchesArabicSearch } from "../src/accounting";
import { buildHomeSnapshot } from "../src/dashboard/model";
import { HYBRID_ALLOWED_COMMANDS } from "../src/hybrid/contracts";
import { HYBRID_ROUTES } from "../src/hybrid/routes";
import { applyHybridSnapshot, LOCAL_WORKSPACE_UID } from "../src/hybrid/serviceAdapter";
import { searchInvoiceItems } from "../src/utils/invoiceSearch";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "qa-evidence", "zero-complexity-360");
fs.mkdirSync(OUT_DIR, { recursive: true });

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function findLine(src, pattern) {
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (typeof pattern === "string" ? lines[i].includes(pattern) : pattern.test(lines[i])) {
      return i + 1;
    }
  }
  return null;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(3));
}

async function bench(maxRuns, fn) {
  await fn();
  const samples = [];
  const started = performance.now();
  for (let i = 0; i < maxRuns; i++) {
    const t0 = performance.now();
    await fn();
    const dt = Number((performance.now() - t0).toFixed(3));
    samples.push(dt);
    if (i >= 4 && performance.now() - started > 2500) break;
  }
  return {
    iterations: samples.length,
    p50Ms: percentile(samples, 50),
    p95Ms: percentile(samples, 95),
    maxMs: Number(Math.max(...samples).toFixed(3)),
    samples,
  };
}

function buildSynthetic(accountCount, itemCount, ledgerCount) {
  const accounts = Array.from({ length: accountCount }, (_, i) => ({
    id: `acc_${i}`,
    ownerId: LOCAL_WORKSPACE_UID,
    codeNumber: 1000 + i,
    name: `حساب اصطناعي ${i}`,
    category: (["purchases", "sales", "clients", "employees", "transfers", "shop"])[i % 6],
    phone: `77000${String(i).padStart(4, "0")}`,
    currency: "ريال",
    creditLimit: 50000,
    openingBalance: 0,
    openingDirection: "debit",
  }));
  const warehouses = [
    { id: "w_main", ownerId: LOCAL_WORKSPACE_UID, name: "المخزن الرئيسي", details: "مركز", isDefault: true, codeNumber: 1 },
    { id: "w_branch", ownerId: LOCAL_WORKSPACE_UID, name: "مخزن الفرع", details: "فرع", isDefault: false, codeNumber: 2 },
  ];
  const inventory = Array.from({ length: itemCount }, (_, i) => ({
    id: `item_${i}`,
    ownerId: LOCAL_WORKSPACE_UID,
    name: `صنف اختباري ${i} إلكترونيات`,
    sku: `SKU-${String(i).padStart(6, "0")}`,
    unit: "حبة",
    unit2: i % 3 === 0 ? "كرتون" : "",
    count2: i % 3 === 0 ? 12 : undefined,
    quantity: (i % 50) + 1,
    avgCost: 100 + (i % 25),
    sellingPrice: 140 + (i % 30),
    defaultPurchasePrice: 100 + (i % 25),
    warehouseId: i % 2 === 0 ? "w_main" : "w_branch",
    catalogSourceItemId: `item_${Math.floor(i / 2) * 2}`,
    currencyCode: "ريال",
    isActive: true,
    minThreshold: 5,
  }));
  const ledger = Array.from({ length: ledgerCount }, (_, i) => {
    const acc = accounts[i % accountCount];
    return {
      id: `led_${i}`,
      ownerId: LOCAL_WORKSPACE_UID,
      entryNumber: i + 1,
      accountId: acc.id,
      accountName: acc.name,
      kind: i % 3 === 0 ? "invoice" : "voucher",
      typeLabel: i % 3 === 0 ? "ف.مبيعات نقدية" : "سند قبض",
      payment: i % 2 === 0 ? "cash" : "credit",
      direction: i % 2 === 0 ? "credit" : "debit",
      amount: 250 + (i % 400),
      currency: "ريال",
      cashboxId: i % 2 === 0 ? 1 : undefined,
      warehouseId: i % 2 === 0 ? "w_main" : "w_branch",
      postingStatus: "posted",
      entryDate: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
      details: `حركة ${i}`,
      createdAtMs: 1763000000000 + i,
    };
  });
  return {
    workspaceId: LOCAL_WORKSPACE_UID,
    workspace: {
      id: LOCAL_WORKSPACE_UID,
      ownerEmail: "owner@nasqo.local",
      companyName: "شركة التحقق المرجعي",
      defaultCurrency: "ريال",
      whatsappPhone: "",
      lastBackupAt: "",
      themeMode: "light",
      brandColor: "#0e80d8",
    },
    currencies: [{ id: "cur_yer", ownerId: LOCAL_WORKSPACE_UID, code: "YER", name: "ريال", symbol: "ر.ي", ratePrimary: 1, rateSecondary: 1 }],
    accountGroups: [],
    accounts,
    cashboxes: [{ id: 1, ownerId: LOCAL_WORKSPACE_UID, codeNumber: 1, name: "الصندوق الرئيسي", currencyCode: "ريال", isDefault: true, isActive: true, state: 1 }],
    ledger,
    warehouses,
    inventory,
    capabilities: { offlineReady: true, readOnlyFinancial: false, localAccountCreation: true, localDocumentPosting: true },
  };
}

const headSha = execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
const prototypeSrc = readText("src/Prototype.tsx");
const settingsSrc = readText("src/components/SystemSettingsPage.tsx");
const quickCreateSrc = readText("src/components/QuickCreateSystem.tsx");
const manifestSrc = readText("flutter_app/android/app/src/main/AndroidManifest.xml");
const gradleSrc = readText("flutter_app/android/app/build.gradle.kts");
const pubspecSrc = readText("flutter_app/pubspec.yaml");
const kotlinViewSrc = readText("flutter_app/android/app/src/main/kotlin/com/indexesstore/nasqo_pro_erp/OfflineHybridView.kt");
const packageJson = JSON.parse(readText("package.json"));

// 1. Android Control & Route Inventory
const controls = [
  {
    id: "CTRL-HOME-QUICK-SHEET",
    arabicLabel: "الإجراءات السريعة (6 إجراءات مباشرة: فاتورة بيع، فاتورة شراء، سند قبض، سند صرف، مسح باركود، حوالة جديدة)",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "id: \"sale-invoice\""),
    entryPoint: "DashboardBottomNav -> home-nav-center-fab",
    destinationOrAction: "فتح المستندات الأساسية والباركود والحوالة مباشرة",
    persistenceEffect: "none_until_user_save",
    justification: "user_task",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "KEEP_SIMPLIFIED_BOUNDED_4_TO_6",
  },
  {
    id: "CTRL-HOME-NAV-SERVICES",
    arabicLabel: "الإدارة",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "data-testid=\"home-nav-services\""),
    entryPoint: "DashboardBottomNav",
    destinationOrAction: "erpModuleScreen('erp-hub')",
    persistenceEffect: "navigation_only",
    justification: "user_task",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "KEEP_CONTRACT_PRESERVED",
  },
  {
    id: "CTRL-PURCHASES-PRIMARY-INVOICE",
    arabicLabel: "فاتورة جديدة",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "data-testid=\"purchases-primary-invoice-btn\""),
    entryPoint: "PurchasesPage primary bar (Hybrid)",
    destinationOrAction: "ctx.openInvoice(category)",
    persistenceEffect: "opens_draft_invoice_no_post",
    justification: "accounting",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "PROMOTED_PRIMARY_ACTION",
  },
  {
    id: "CTRL-PURCHASES-MORE-MENU",
    arabicLabel: "المزيد",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "data-testid=\"purchases-more-actions-btn\""),
    entryPoint: "PurchasesPage secondary menu toggle (Hybrid)",
    destinationOrAction: "قائمة عمليات ثانوية (سند، حوالة، قيد بسيط، صرف، عرض سعر، طلبية، حساب)",
    persistenceEffect: "opens_contextual_menu_only",
    justification: "user_task",
    frequencyClass: "secondary",
    duplicates: [],
    justified: true,
    statusAfterFix: "MOVED_TO_PROGRESSIVE_DISCLOSURE",
  },
  {
    id: "CTRL-PURCHASES-EMPTY-ACCOUNT",
    arabicLabel: "إضافة حساب جديد (سياقي)",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "data-testid=\"purchases-empty-create-account\""),
    entryPoint: "PurchasesPage empty/no-search-match state (Hybrid)",
    destinationOrAction: "ctx.openAccountCreate('extended', category)",
    persistenceEffect: "none_until_save",
    justification: "user_task",
    frequencyClass: "secondary",
    duplicates: [],
    justified: true,
    statusAfterFix: "CONTEXTUAL_EMPTY_SEARCH_CTA",
  },
  {
    id: "CTRL-ITEMS-MASTER-CREATE",
    arabicLabel: "إضافة بطاقة صنف",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "if (canonicalMasterRouteFor(\"ordinary-add-item\")"),
    entryPoint: "openInventoryAdd -> CANONICAL_ITEM_MASTER_ROUTE ('items-catalog')",
    destinationOrAction: "itemsScreen('create') + assertMasterOnlyItemCandidate",
    persistenceEffect: "item_master_only_zero_stock_zero_journal",
    justification: "accounting",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "CANONICAL_SINGLE_WORKFLOW",
  },
  {
    id: "CTRL-CATALOG-HEADER-SAVE",
    arabicLabel: "حفظ / حفظ التعديل (علوي)",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "data-testid=\"catalog-header-save-btn\""),
    entryPoint: "ItemsCatalogPage header",
    destinationOrAction: "handleSaveNew / handleUpdateSelected",
    persistenceEffect: "writes_catalog_item_only",
    justification: "user_task",
    frequencyClass: "primary",
    duplicates: ["bottom-save-in-long-scroll"],
    justified: true,
    statusAfterFix: "REDUCES_SCROLL_FOR_SAVE",
  },
  {
    id: "CTRL-REF-ACCOUNT-MANAGER",
    arabicLabel: "إدارة الحساب المرجعي",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "function ReferenceAccountManager"),
    entryPoint: "InvoiceModal / TransactionModal / Reference defaults",
    destinationOrAction: "صفحة 80 سطرًا + بحث مع تجاوز المسح عند خلو البحث",
    persistenceEffect: "selects_id_or_saves_master_account_no_posting",
    justification: "user_task",
    frequencyClass: "secondary",
    duplicates: [],
    justified: true,
    statusAfterFix: "PAGED_80_EMPTY_FASTPATH",
  },
  {
    id: "CTRL-ACCOUNT-PICKER-SEARCH",
    arabicLabel: "البحث السريع / اختيار الحساب",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "function AccountPickerModal"),
    entryPoint: "AppHeader / Dashboard quick search",
    destinationOrAction: "تركيز تلقائي + تأكيد بنقرة واحدة في Hybrid + بحث الأصناف",
    persistenceEffect: "navigation_only",
    justification: "user_task",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "ONE_TAP_CONFIRM_HYBRID",
  },
  {
    id: "CTRL-VOUCHER-MODAL",
    arabicLabel: "سند قبض / سند صرف",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "function TransactionModal"),
    entryPoint: "Home / Purchases / Statement",
    destinationOrAction: "ترحيل سند مالي ذري مع إخفاء مصروفات القبض والكاميرا الميتة في Hybrid",
    persistenceEffect: "sqlite_atomic_ledger_and_journal_with_idempotency",
    justification: "accounting",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "CLEANED_DEAD_CONTROLS",
  },
  {
    id: "CTRL-ACCOUNT-CREATE-EXTENDED",
    arabicLabel: "إضافة حساب جديد",
    file: "src/Prototype.tsx",
    line: findLine(prototypeSrc, "function AccountCreateModal"),
    entryPoint: "Purchases / AccountPicker / QuickCreate",
    destinationOrAction: "الاسم والتصنيف مباشرة + طي الحقول الاختيارية وإخفاء مفاتيح الرسائل والرصيد الوهمية في Hybrid",
    persistenceEffect: "creates_account_record_via_flutter_bridge",
    justification: "accounting",
    frequencyClass: "primary",
    duplicates: [],
    justified: true,
    statusAfterFix: "PROGRESSIVE_DISCLOSURE_APPLIED",
  },
  {
    id: "CTRL-BACKUP-EXPORT-NATIVE",
    arabicLabel: "نسخة احتياطية",
    file: "src/components/SystemSettingsPage.tsx",
    line: findLine(settingsSrc, "data-testid=\"settings-backup-modal-btn\""),
    entryPoint: "SystemSettingsPage -> تبويب قاعدة البيانات",
    destinationOrAction: "BackupNameModal -> exportBackup (نسخة عادية مباشرة دون مفتاح إلزامي)",
    persistenceEffect: "exports_verified_backup_file_read_only_snapshot",
    justification: "security",
    frequencyClass: "secondary",
    duplicates: [],
    justified: true,
    statusAfterFix: "ORDINARY_BACKUP_DIRECT_CR_BKP_001",
  },
  {
    id: "CTRL-BACKUP-RESTORE-NATIVE",
    arabicLabel: "استعادة نسخة من ملف",
    file: "src/components/SystemSettingsPage.tsx",
    line: findLine(settingsSrc, "data-testid=\"settings-restore-backup-btn\""),
    entryPoint: "SystemSettingsPage -> تبويب قاعدة البيانات",
    destinationOrAction: "pickBackup -> inspect header -> key only if encrypted -> safety confirmation -> atomic restore",
    persistenceEffect: "replaces_workspace_after_safety_snapshot_and_cas_sha",
    justification: "security",
    frequencyClass: "secondary",
    duplicates: [],
    justified: true,
    statusAfterFix: "PROTECTED_RESTORE_PRESERVED",
  },
  {
    id: "CTRL-QUICK-CREATE-DIALOGS",
    arabicLabel: "نوافذ الإنشاء السريع (مخزن، عملة، مجموعة، صنف، وحدة، تصنيف)",
    file: "src/components/QuickCreateSystem.tsx",
    line: findLine(quickCreateSrc, "export function ReferenceWarehouseDialog"),
    entryPoint: "QuickCreateButton (+)",
    destinationOrAction: "حفظ مرجع جديد والعودة مباشرة للمستند مع التركيز التلقائي في Hybrid",
    persistenceEffect: "writes_master_reference_no_ledger_effect",
    justification: "user_task",
    frequencyClass: "secondary",
    duplicates: [],
    justified: true,
    statusAfterFix: "AUTOFOCUS_HYBRID",
  },
];

const inventoryReport = {
  generatedAtIso: new Date().toISOString(),
  headSha,
  scope: "android_only_plus_embedded_react_webview",
  hybridRoutesCount: HYBRID_ROUTES.length,
  hybridRoutes: HYBRID_ROUTES,
  allowedBridgeCommandsCount: HYBRID_ALLOWED_COMMANDS.length,
  allowedBridgeCommands: HYBRID_ALLOWED_COMMANDS,
  auditedControls: controls,
};
fs.writeFileSync(path.join(OUT_DIR, "android-control-inventory.json"), JSON.stringify(inventoryReport, null, 2));

// 2. Friction Register (all 11 classification tags covered)
const frictionRegister = {
  generatedAtIso: new Date().toISOString(),
  headSha,
  classificationsUsed: [
    "OBSERVED_DEFECT",
    "OWNER_REPORTED_UNREPRODUCED",
    "PERFORMANCE_HYPOTHESIS",
    "REDUNDANT_CONTROL",
    "UNNECESSARY_STEP",
    "CONFUSING_LABEL",
    "EXCESSIVE_DIALOG",
    "BLOCKING_OPERATION",
    "ACCESSIBILITY_DEFECT",
    "DEAD_OR_MISLEADING_ACTION",
    "REQUIRED_FINANCIAL_CONTROL",
  ],
  items: [
    { id: "SRC-001", priority: "P0", category: "OBSERVED_DEFECT", title: "اختلاف minSdk في Gradle (23 فعليًا مقابل 24 موثقًا)", file: "flutter_app/android/app/build.gradle.kts", line: findLine(gradleSrc, "minSdk ="), status: "OPEN_NEEDS_PRODUCT_DECISION" },
    { id: "QA-001", priority: "P0", category: "OBSERVED_DEFECT", title: "توقيع Debug في كتلة release وعدم تنفيذ اختبار APK على API 24/30/36", file: "flutter_app/android/app/build.gradle.kts", line: findLine(gradleSrc, "signingConfig ="), status: "BLOCKED_IN_CONTAINER" },
    { id: "UX-001", priority: "P0", category: "OWNER_REPORTED_UNREPRODUCED", title: "تجمد Android المبلّغ عنه في ReferenceAccountManager (#52)", file: "src/Prototype.tsx", line: findLine(prototypeSrc, "function ReferenceAccountManager"), status: "MITIGATED_BOUNDED_80_NEEDS_DEVICE_TRACE" },
    { id: "CAT-001", priority: "P0", category: "REQUIRED_FINANCIAL_CONTROL", title: "توحيد مسار Add Item تحت CANONICAL_ITEM_MASTER_ROUTE وassertMasterOnlyItemCandidate (#50)", file: "src/utils/catalogEntryContract.ts", line: 10, status: "RESOLVED_IN_SOURCE" },
    { id: "SEC-001", priority: "P0", category: "OBSERVED_DEFECT", title: "سياسة Android Auto Backup كانت غير مستبعدة صراحةً في Manifest", file: "flutter_app/android/app/src/main/AndroidManifest.xml", line: findLine(manifestSrc, "android:allowBackup"), status: "RESOLVED_IN_SOURCE" },
    { id: "UX-002", priority: "P1", category: "REDUNDANT_CONTROL", title: "تكرار حركة المخزون وواتساب في AppDrawer وتكرار أزرار Drive بالإعدادات", file: "src/Prototype.tsx", line: findLine(prototypeSrc, "function AppDrawer"), status: "RESOLVED_IN_HYBRID" },
    { id: "UX-003", priority: "P1", category: "UNNECESSARY_STEP", title: "نقرة موافق زائدة في AccountPickerModal وصعوبة الوصول لزر حفظ الصنف", file: "src/Prototype.tsx", line: findLine(prototypeSrc, "function AccountPickerModal"), status: "RESOLVED_IN_HYBRID" },
    { id: "UX-004", priority: "P1", category: "CONFUSING_LABEL", title: "عرض قائمة إنشاء من 8 خيارات دون إجراء أساسي واضح في PurchasesPage", file: "src/Prototype.tsx", line: findLine(prototypeSrc, "data-testid=\"purchases-primary-actions\""), status: "RESOLVED_IN_HYBRID" },
    { id: "UX-005", priority: "P1", category: "EXCESSIVE_DIALOG", title: "مربع حوار حاجب بعد نجاح التصدير/الاستعادة في HybridReactPreviewScreen", file: "flutter_app/lib/hybrid/hybrid_react_preview_screen.dart", line: 709, status: "RESOLVED_IN_DART" },
    { id: "PERF-001", priority: "P0", category: "PERFORMANCE_HYPOTHESIS", title: "غياب فهارس SQLite واستعلامات LIKE ومسابر القوائم التربيعية في الحسابات والتقارير", file: "flutter_app/lib/services/local_schema_integrity.dart", line: 124, status: "MITIGATED_INDEXED_NEEDS_DEVICE_MACROBENCHMARK" },
    { id: "UX-006", priority: "P1", category: "DEAD_OR_MISLEADING_ACTION", title: "أيقونة كاميرا ميتة وإعدادات صورية غير مقروءة ورقم 771370740 ثابت ومفاتيح معطلة", file: "src/components/SystemSettingsPage.tsx", line: findLine(settingsSrc, "771370740"), status: "RESOLVED_IN_HYBRID" },
    { id: "BKP-001", priority: "P0", category: "BLOCKING_OPERATION", title: "حجب إنشاء AndroidView حتى اكتمال فحص الجاهزية وتكرار isEmpty بـ 21 جدولًا", file: "flutter_app/lib/hybrid/hybrid_react_preview_screen.dart", line: 234, status: "RESOLVED_IN_DART" },
    { id: "A11Y-001", priority: "P1", category: "ACCESSIBILITY_DEFECT", title: "تحقق TalkBack وأهداف اللمس 48dp وtext scaling غير منفذ على جهاز فعلي", file: "flutter_app/lib/main.dart", line: 1, status: "BLOCKED_IN_CONTAINER" },
    { id: "MAINT-001", priority: "P2", category: "PERFORMANCE_HYPOTHESIS", title: "حجم src/Prototype.tsx (> 17 ألف سطر) رغم استخراج المكونات والتحميل الكسول", file: "src/Prototype.tsx", line: 1, status: "PARTIALLY_MITIGATED_LAZY_LOADING" },
  ],
};
fs.writeFileSync(path.join(OUT_DIR, "friction-register.json"), JSON.stringify(frictionRegister, null, 2));

// 3. Synthetic Benchmarks: ReferenceAccountManager Scaling + S/M/L Tiers
const refScaling = {};
for (const count of [0, 1, 100, 1000, 10000]) {
  const accs = Array.from({ length: count }, (_, i) => ({
    id: `acc_${i}`, name: `مؤسسة التجارة ${i}`, currency: "ريال", isCashAccount: i % 4 === 0,
  }));
  const emptyRes = await bench(20, () => {
    const q = "";
    const filtered = accs.filter((a) => (!q.trim() || matchesArabicSearch(a.name, q)));
    return filtered.slice(0, 80);
  });
  const searchRes = await bench(20, () => {
    const q = "99";
    const filtered = accs.filter((a) => (!q.trim() || matchesArabicSearch(a.name, q)));
    return filtered.slice(0, 80);
  });
  refScaling[`accounts_${count}`] = { emptyQuerySlice80: emptyRes, arabicSearchSlice80: searchRes };
}

const tierSpecs = {
  S: { accounts: 500, items: 1000, ledger: 5000, maxRuns: 20 },
  M: { accounts: 2500, items: 5000, ledger: 50000, maxRuns: 20 },
  L: { accounts: 10000, items: 10000, ledger: 250000, maxRuns: 10 },
};

const tierResults = {};
for (const [tier, cfg] of Object.entries(tierSpecs)) {
  const snap = buildSynthetic(cfg.accounts, cfg.items, cfg.ledger);
  // Warm WeakMap search index once separately from steady-state measurement
  await searchInvoiceItems(snap.inventory, "صنف", "w_main", true);
  const coldStartIndexFirstCallMs = await (async () => {
    const freshInv = snap.inventory.slice();
    const t0 = performance.now();
    await searchInvoiceItems(freshInv, "SKU-000100", "w_main", true);
    return Number((performance.now() - t0).toFixed(3));
  })();

  const warmSearch = await bench(cfg.maxRuns, async () => {
    await searchInvoiceItems(snap.inventory, "SKU-000250", "w_main", true);
  });
  const snapshotApply = await bench(cfg.maxRuns, () => {
    applyHybridSnapshot(snap);
  });
  const homeScope = { currency: "ريال", warehouseId: "", branchId: "main", fromDate: "2026-01-01", toDate: "2026-12-17" };
  const cashReport = { cashboxes: snap.cashboxes.map((b) => ({ ...b, netBalance: 5000, totalIn: 6000, totalOut: 1000 })) };
  const principal = { id: "u1", workspaceId: LOCAL_WORKSPACE_UID, role: "manager" };
  const homeSnapshot = await bench(cfg.maxRuns, async () => {
    await buildHomeSnapshot(
      { workspace: snap.workspace, accounts: snap.accounts, cashboxes: snap.cashboxes, ledger: snap.ledger, warehouses: snap.warehouses, inventory: snap.inventory, currencies: snap.currencies },
      homeScope,
      cashReport,
      principal,
    );
  });
  const top60 = snap.accounts.slice(0, 60);
  const byAccIndexSummary = await bench(cfg.maxRuns, () => {
    const byAcc = new Map();
    for (const e of snap.ledger) {
      const arr = byAcc.get(e.accountId);
      if (arr) arr.push(e);
      else byAcc.set(e.accountId, [e]);
    }
    return top60.map((a) => computeAccountSummary(a, byAcc.get(a.id) ?? [], "ريال"));
  });

  tierResults[tier] = {
    counts: { accounts: cfg.accounts, items: cfg.items, ledger: cfg.ledger },
    coldStartSearchIndexBuildMs: coldStartIndexFirstCallMs,
    warmSearchInvoiceItems: warmSearch,
    applyHybridSnapshot: snapshotApply,
    buildHomeSnapshot: homeSnapshot,
    indexedTop60AccountSummaries: byAccIndexSummary,
  };
}

fs.writeFileSync(
  path.join(OUT_DIR, "benchmark-tiers-results.json"),
  JSON.stringify({ generatedAtIso: new Date().toISOString(), headSha, runtime: `Node ${process.version}`, referenceAccountManagerScaling: refScaling, tiers: tierResults }, null, 2),
);

// 4. Dependency, Security & Capability Audit
const depAudit = {
  generatedAtIso: new Date().toISOString(),
  headSha,
  gradleConfig: {
    minSdkObservedInBuildGradleKts: gradleSrc.match(/minSdk\s*=\s*([^\r\n]+)/)?.[1]?.trim() ?? null,
    targetSdkObservedInBuildGradleKts: gradleSrc.match(/targetSdk\s*=\s*([^\r\n]+)/)?.[1]?.trim() ?? null,
    releaseSigningConfigObserved: gradleSrc.match(/signingConfig\s*=\s*([^\r\n]+)/)?.[1]?.trim() ?? null,
    nativeDependencies: ["androidx.webkit:webkit:1.12.1", "com.google.zxing:core:3.5.3"],
  },
  manifestSecurity: {
    allowBackupFalse: /android:allowBackup="false"/.test(manifestSrc),
    fullBackupContentConfigured: /android:fullBackupContent="@xml\/nasqo_backup_rules"/.test(manifestSrc),
    dataExtractionRulesConfigured: /android:dataExtractionRules="@xml\/nasqo_data_extraction_rules"/.test(manifestSrc),
    fileProviderExportedFalse: /FileProvider[\s\S]*android:exported="false"/.test(manifestSrc),
    permissions: Array.from(manifestSrc.matchAll(/uses-permission[^>]*android:name="([^"]+)"/g)).map((m) => m[1]),
  },
  webViewSecurity: {
    debuggableGated: /FLAG_DEBUGGABLE/.test(kotlinViewSrc),
    blockNetworkLoadsTrue: /blockNetworkLoads\s*=\s*true/.test(kotlinViewSrc),
    allowFileAccessFalse: /allowFileAccess\s*=\s*false/.test(kotlinViewSrc),
    allowContentAccessFalse: /allowContentAccess\s*=\s*false/.test(kotlinViewSrc),
    javaScriptReplyProxyEnabled: /JavaScriptReplyProxy/.test(kotlinViewSrc),
  },
  flutterPubspecDependencies: Array.from(pubspecSrc.matchAll(/^\s{2}([a-z_]+):\s*(.+)$/gm)).map((m) => ({ name: m[1], constraint: m[2].trim() })),
  hybridBundleIsolation: {
    isolatedInViteHybridConfig: ["firebase/auth -> firebaseAuthStub", "firebase.ts -> serviceAdapter", "mobile -> mobileAdapter", "googleDrive -> googleDriveAdapter", "appBrand -> brandAssetAdapter"],
    packageDependenciesTotal: Object.keys(packageJson.dependencies ?? {}).length,
    dynamicImportAppliedTo: ["exportPdf (jspdf)", "DashboardScreen", "FileManagementCenter", "UniversalDocumentActionsModal", "DataImportReview", "RestoreReviewDialog"],
    fontSubsetsRestrictedTo: ["arabic", "latin"],
  },
  capabilityMatrix: [
    { capability: "Android hybrid bridge contracts & idempotency", status: "VERIFIED_IN_NODE_AND_SOURCE" },
    { capability: "Item-master vs inventory separation (assertMasterOnlyItemCandidate + canonical route)", status: "VERIFIED_IN_NODE_AND_SOURCE" },
    { capability: "SQLite performance indexes & EXPLAIN QUERY PLAN", status: "VERIFIED_IN_NODE_SQLITE_AND_DART_SOURCE" },
    { capability: "AndroidManifest allowBackup=false & dataExtractionRules", status: "VERIFIED_IN_SOURCE" },
    { capability: "Backup ordinary export default (CR-BKP-001) & non-blocking SnackBar", status: "VERIFIED_IN_NODE_AND_DART_SOURCE" },
    { capability: "PurchasesPage one-primary-action + progressive disclosure", status: "VERIFIED_IN_SOURCE_NEEDS_APK_UI_CHECK" },
    { capability: "Flutter unit/widget suite (flutter test)", status: "BLOCKED_NO_FLUTTER_SDK_IN_CONTAINER" },
    { capability: "Android APK release build, signing & Macrobenchmark (API 24/30/33/35/36)", status: "BLOCKED_NO_ANDROID_SDK_DEVICE_IN_CONTAINER" },
    { capability: "USB / Bluetooth / Wi-Fi LAN physical printing", status: "BLOCKED_NO_HARDWARE_IN_CONTAINER" },
    { capability: "TalkBack accessibility & 12-15 user UAT", status: "BLOCKED_NO_DEVICE_OR_USERS_IN_CONTAINER" },
  ],
};
fs.writeFileSync(path.join(OUT_DIR, "dependency-and-security-audit.json"), JSON.stringify(depAudit, null, 2));
console.log("Generated qa-evidence/zero-complexity-360/*.json at HEAD", headSha);
