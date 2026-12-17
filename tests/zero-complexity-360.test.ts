import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { performance } from "node:perf_hooks";
import { HYBRID_ALLOWED_COMMANDS, HYBRID_PROTOCOL_VERSION, validateHybridRequestEnvelope, type HybridWorkspaceSnapshot } from "../src/hybrid/contracts";
import { assertMasterOnlyItemCandidate, canonicalMasterRouteFor } from "../src/utils/catalogEntryContract";
import { hybridRequestLengthLimit } from "../src/hybrid/messageLimits";
import {
  applyHybridSnapshot,
  fetchHomeDashboard,
  fetchHomeDetail,
  LOCAL_WORKSPACE_UID,
  recordRecentAction,
} from "../src/hybrid/serviceAdapter";
import { buildHomeSnapshot } from "../src/dashboard/model";
import { readUiState, removeUiState, writeUiState, type StoragePort } from "../src/hybrid/resumeState";
import { aggregateCatalogItemSummary } from "../src/utils/invoiceCatalog";
import { searchInvoiceItems } from "../src/utils/invoiceSearch";
import { hybridBridge, NasqoHybridBridge } from "../src/hybrid/bridge";

const ROOT = path.resolve(import.meta.dirname, "..");

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number((sorted[idx] ?? 0).toFixed(3));
}

function createSyntheticDataset(accountCount = 600, itemCount = 5000, ledgerCount = 10000): HybridWorkspaceSnapshot {
  const accounts = Array.from({ length: accountCount }, (_, i) => ({
    id: `acc_${i}`,
    ownerId: LOCAL_WORKSPACE_UID,
    codeNumber: 1000 + i,
    name: `حساب تجريبي ${i}`,
    category: (["purchases", "sales", "clients", "employees", "transfers", "shop"] as const)[i % 6],
    phone: `77000${String(i).padStart(4, "0")}`,
    currency: "ريال",
    creditLimit: 50000,
    openingBalance: 0,
    openingDirection: "debit" as const,
  }));
  const warehouses = [
    { id: "w_main", ownerId: LOCAL_WORKSPACE_UID, name: "المخزن الرئيسي", details: "مركز", isDefault: true, codeNumber: 1 },
    { id: "w_branch", ownerId: LOCAL_WORKSPACE_UID, name: "مخزن الفرع", details: "فرع", isDefault: false, codeNumber: 2 },
  ];
  const inventory = Array.from({ length: itemCount }, (_, i) => ({
    id: `item_${i}`,
    ownerId: LOCAL_WORKSPACE_UID,
    name: `صنف اختباري رقم ${i} إلكترونيات`,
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
      kind: (i % 3 === 0 ? "invoice" : "voucher") as "invoice" | "voucher",
      typeLabel: i % 3 === 0 ? "ف.مبيعات نقدية" : "سند قبض",
      payment: (i % 2 === 0 ? "cash" : "credit") as "cash" | "credit",
      direction: (i % 2 === 0 ? "credit" : "debit") as "credit" | "debit",
      amount: 250 + (i % 400),
      currency: "ريال",
      cashboxId: i % 2 === 0 ? 1 : undefined,
      warehouseId: i % 2 === 0 ? "w_main" : "w_branch",
      postingStatus: "posted" as const,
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

async function measureAsync(runs: number, fn: () => void | Promise<void>): Promise<{ p50Ms: number; p95Ms: number }> {
  await fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  return { p50Ms: percentile(times, 50), p95Ms: percentile(times, 95) };
}

describe("NASQO ZERO COMPLEXITY 360 Verification", () => {
  afterEach(() => {
    hybridBridge.resetForTesting();
  });

  it("extracts and verifies SQLite performance indexes eliminate full table scans", () => {
    const schemaIntegrityPath = path.join(ROOT, "flutter_app/lib/services/local_schema_integrity.dart");
    const source = fs.readFileSync(schemaIntegrityPath, "utf8");
    const perfBlockMatch = source.match(/const perfIndexes = \{([\s\S]*?)\};/);
    assert.ok(perfBlockMatch, "installPerformanceIndexes must define perfIndexes map");

    const indexEntries = Array.from(perfBlockMatch[1].matchAll(/'([^']+)'\s*:\s*'([^']+)'/g));
    assert.ok(indexEntries.length >= 8, "Expected at least 8 SQLite performance indexes");

    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, codeNumber INTEGER NOT NULL);
      CREATE TABLE inventory_items (id TEXT PRIMARY KEY, name TEXT NOT NULL, sku TEXT NOT NULL, warehouseId TEXT NOT NULL);
      CREATE TABLE ledger_entries (id TEXT PRIMARY KEY, entryNumber INTEGER NOT NULL);
      CREATE TABLE journal_lines (id TEXT PRIMARY KEY, journal_id TEXT NOT NULL, account_id TEXT NOT NULL);
      CREATE TABLE stock_posting_lines (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, item_id TEXT NOT NULL);
      CREATE TABLE erp_state (stateKey TEXT PRIMARY KEY, payloadJson TEXT NOT NULL, updatedAt TEXT NOT NULL);
    `);

    const queries = [
      "SELECT * FROM journal_lines WHERE journal_id = 'j_1'",
      "SELECT * FROM journal_lines WHERE account_id = 'a_1'",
      "SELECT * FROM stock_posting_lines WHERE document_id = 'd_1'",
      "SELECT * FROM inventory_items WHERE sku = 'SKU-000100'",
      "SELECT * FROM accounts WHERE category = 'purchases' ORDER BY name",
      "SELECT stateKey, payloadJson FROM erp_state WHERE stateKey GLOB 'nasqo:draft_doc:*'",
    ];

    const beforePlans = queries.map((sql) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((r) => r.detail).join(" | "),
    );
    for (const plan of beforePlans.slice(0, 5)) {
      assert.match(plan, /\bSCAN\b/i);
    }

    for (const [, name, target] of indexEntries) {
      db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${target}`);
    }

    const afterPlans = queries.map((sql) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((r) => r.detail).join(" | "),
    );
    for (const plan of afterPlans) {
      assert.match(plan, /\bSEARCH\b.*\bUSING\b.*INDEX/i, `Expected indexed SEARCH plan, got: ${plan}`);
      assert.doesNotMatch(plan, /\bSCAN\b/i, `Unexpected full table SCAN in plan: ${plan}`);
    }

    // Verify all erp_state prefix queries in Dart services switched from LIKE to GLOB
    const dartFiles = [
      "flutter_app/lib/services/local_invoice_roles.dart",
      "flutter_app/lib/services/local_master_catalog.dart",
      "flutter_app/lib/services/local_document_lifecycle.dart",
      "flutter_app/lib/services/local_erp_records.dart",
      "flutter_app/lib/services/legacy_archive_records.dart",
      "flutter_app/lib/services/local_reference_guards.dart",
    ];
    for (const rel of dartFiles) {
      const dart = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.doesNotMatch(dart, /stateKey LIKE '/, `${rel} still contains stateKey LIKE prefix query`);
      assert.match(dart, /stateKey GLOB [`'"?]/, `${rel} must use indexed stateKey GLOB prefix query`);
    }
    db.close();
  });

  it("validates larger bridge chunk limits, omitSnapshot reuse, and lightweight telemetry", async () => {
    assert.equal(hybridRequestLengthLimit("appendDocumentExport"), 320 * 1024);
    assert.equal(hybridRequestLengthLimit("appendFileUpload"), 320 * 1024);
    assert.equal(hybridRequestLengthLimit("fileEngineAction"), 320 * 1024);
    const docOutputSrc = fs.readFileSync(path.join(ROOT, "src/hybrid/documentOutput.ts"), "utf8");
    assert.match(docOutputSrc, /const CHUNK = 192 \* 1024;/);

    const validatedChunkReq = validateHybridRequestEnvelope({
      protocolVersion: HYBRID_PROTOCOL_VERSION,
      kind: "request",
      requestId: "req-chunk-1",
      action: "appendDocumentExport",
      payload: {
        workspaceId: LOCAL_WORKSPACE_UID,
        exportId: "exp_1",
        offset: 0,
        base64: "A".repeat(256 * 1024),
      },
    });
    assert.equal(validatedChunkReq.valid, true);
    if (validatedChunkReq.valid) {
      assert.equal(validatedChunkReq.value.action, "appendDocumentExport");
    }

    const validatedOmit = validateHybridRequestEnvelope({
      protocolVersion: HYBRID_PROTOCOL_VERSION,
      kind: "request",
      requestId: "req-home-1",
      action: "getHomeDashboardInput",
      payload: {
        workspaceId: LOCAL_WORKSPACE_UID,
        options: { currency: "ريال" },
        omitSnapshot: true,
      },
    });
    assert.equal(validatedOmit.valid, true);
    if (validatedOmit.valid) {
      assert.equal((validatedOmit.value.payload as { omitSnapshot?: boolean }).omitSnapshot, true);
    }

    const sampleSnap = createSyntheticDataset(20, 40, 60);
    const actions: string[] = [];
    const omitFlags: Array<unknown> = [];

    hybridBridge.setTransportForTesting({
      postMessage: (raw) => {
        const req = JSON.parse(raw) as {
          requestId: string;
          action: string;
          payload: Record<string, unknown>;
        };
        actions.push(req.action);
        queueMicrotask(() => {
          if (req.action === "getHomeDashboardInput") {
            omitFlags.push(req.payload.omitSnapshot);
            hybridBridge.handleInbound({
              protocolVersion: HYBRID_PROTOCOL_VERSION,
              kind: "response",
              requestId: req.requestId,
              ok: true,
              data: {
                currency: "ريال",
                snapshot: req.payload.omitSnapshot ? undefined : sampleSnap,
                cash: {
                  cashboxes: [
                    {
                      id: 1,
                      ownerId: LOCAL_WORKSPACE_UID,
                      codeNumber: 1,
                      name: "الصندوق الرئيسي",
                      currencyCode: "ريال",
                      isDefault: true,
                      isActive: true,
                      state: 1,
                      totalIn: 100,
                      totalOut: 0,
                      netBalance: 100,
                    },
                  ],
                },
              },
            });
          } else if (req.action === "recordRecentAction") {
            hybridBridge.handleInbound({
              protocolVersion: HYBRID_PROTOCOL_VERSION,
              kind: "response",
              requestId: req.requestId,
              ok: true,
              data: { saved: true },
            });
          } else {
            hybridBridge.handleInbound({
              protocolVersion: HYBRID_PROTOCOL_VERSION,
              kind: "response",
              requestId: req.requestId,
              ok: true,
              data: { snapshot: sampleSnap },
            });
          }
        });
      },
    });

    applyHybridSnapshot(sampleSnap);
    const scope = { currency: "ريال", warehouseId: "", branchId: "main" as const, fromDate: "2026-01-01", toDate: "2026-12-17" };
    await fetchHomeDashboard(LOCAL_WORKSPACE_UID, scope);
    await fetchHomeDetail(LOCAL_WORKSPACE_UID, scope, "cash");
    await recordRecentAction(LOCAL_WORKSPACE_UID, "sale");

    assert.equal(omitFlags[0], true, "fetchHomeDashboard must reuse fresh cached snapshot via omitSnapshot: true");
    assert.equal(omitFlags[1], true, "fetchHomeDetail must reuse fresh cached snapshot via omitSnapshot: true");
    assert.equal(
      actions.filter((a) => a === "getWorkspaceSnapshot").length,
      0,
      "recordRecentAction and fresh fetchHomeDashboard must not trigger full getWorkspaceSnapshot reloads",
    );
  });

  it("caches writeUiState serialization and invalidates cache on mutation or removal", () => {
    const writes: Array<[string, string]> = [];
    const mem = new Map<string, string>();
    const storage: StoragePort = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        writes.push([k, v]);
        mem.set(k, v);
      },
      removeItem: (k) => {
        mem.delete(k);
      },
    };
    const orig = (globalThis as { window?: { localStorage?: StoragePort } }).window;
    (globalThis as { window: { localStorage: StoragePort } }).window = { localStorage: storage };
    try {
      assert.equal(writeUiState("u1", "slot-cache", { q: "شاي", page: 1 }), true);
      assert.equal(writeUiState("u1", "slot-cache", { q: "شاي", page: 1 }), true);
      assert.equal(writes.length, 1, "Unchanged payload should hit serialization cache without duplicate storage write");

      assert.equal(writeUiState("u1", "slot-cache", { q: "قهوة", page: 1 }), true);
      assert.equal(writes.length, 2, "Modified payload must flush to storage immediately");

      assert.equal(removeUiState("u1", "slot-cache"), true);
      assert.equal(readUiState("u1", "slot-cache", null), null);
      assert.equal(writeUiState("u1", "slot-cache", { q: "قهوة", page: 1 }), true);
      assert.equal(writes.length, 3, "Writing after removeUiState must not be skipped by stale cache");
    } finally {
      if (orig === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = orig;
    }
  });

  it("meets latency targets on synthetic 600-account / 5,000-item / 10,000-ledger dataset", async () => {
    const snap = createSyntheticDataset(600, 5000, 10000);

    await searchInvoiceItems(snap.inventory, "صنف", "w_main", true);
    const searchTimes: number[] = [];
    for (let i = 0; i < 8; i++) {
      const t0 = performance.now();
      const hits = await searchInvoiceItems(snap.inventory, `SKU-${String(i * 100).padStart(6, "0")}`, "w_main", true);
      searchTimes.push(performance.now() - t0);
      assert.ok(hits.length >= 1);
    }
    const searchP50 = percentile(searchTimes, 50);
    const searchP95 = percentile(searchTimes, 95);

    const catalogStats = await measureAsync(8, () => {
      aggregateCatalogItemSummary(snap.inventory);
    });
    const applyStats = await measureAsync(8, () => {
      applyHybridSnapshot(snap);
    });
    const homeStats = await measureAsync(6, async () => {
      const res = await buildHomeSnapshot(
        {
          workspace: snap.workspace!,
          accounts: snap.accounts,
          cashboxes: snap.cashboxes,
          ledger: snap.ledger,
          warehouses: snap.warehouses,
          inventory: snap.inventory,
          currencies: snap.currencies,
        },
        { currency: "ريال", warehouseId: "", branchId: "main", fromDate: "2026-01-01", toDate: "2026-12-17" },
        { cashboxes: snap.cashboxes.map((b) => ({ ...b, netBalance: 1000, totalIn: 1000, totalOut: 0 })) },
        { id: "u1", workspaceId: LOCAL_WORKSPACE_UID, role: "manager" },
      );
      assert.equal(res.scope.currency, "ريال");
    });

    console.info(
      JSON.stringify({
        benchmark: "zero-complexity-360-post",
        searchInvoiceItems_5k: { p50Ms: searchP50, p95Ms: searchP95 },
        aggregateCatalogSummary_5k: catalogStats,
        applyHybridSnapshot_600_5k_10k: applyStats,
        buildHomeSnapshot_10k: homeStats,
      }),
    );

    assert.ok(searchP95 <= 100, `searchInvoiceItems p95 too high: ${searchP95}`);
    assert.ok(catalogStats.p95Ms <= 120, `aggregateCatalogSummary p95 too high: ${catalogStats.p95Ms}`);
    assert.ok(applyStats.p95Ms <= 150, `applyHybridSnapshot p95 too high: ${applyStats.p95Ms}`);
    assert.ok(homeStats.p95Ms <= 600, `buildHomeSnapshot p95 too high: ${homeStats.p95Ms}`);
  });

  it("preserves native safety contracts, startup optimizations, and UI route invariants", () => {
    const mainDart = fs.readFileSync(path.join(ROOT, "flutter_app/lib/main.dart"), "utf8");
    assert.match(mainDart, /autoInitDb:\s*kIsWeb\s*\|\|\s*defaultTargetPlatform\s*!=\s*TargetPlatform\.android/);

    const kotlinView = fs.readFileSync(
      path.join(ROOT, "flutter_app/android/app/src/main/kotlin/com/indexesstore/nasqo_pro_erp/OfflineHybridView.kt"),
      "utf8",
    );
    assert.match(kotlinView, /JavaScriptReplyProxy/);
    assert.match(kotlinView, /reply\.postMessage\(response\)/);

    const previewScreen = fs.readFileSync(
      path.join(ROOT, "flutter_app/lib/hybrid/hybrid_react_preview_screen.dart"),
      "utf8",
    );
    assert.match(previewScreen, /_sessionPrepared\s*=\s*false;/);
    assert.match(previewScreen, /showSnackBar\(\s*const SnackBar\(content:\s*Text\(/);
    assert.match(previewScreen, /_chooseEncryption\(safety:\s*true\)/);

    const prototype = fs.readFileSync(path.join(ROOT, "src/Prototype.tsx"), "utf8");
    assert.match(prototype, /data-testid="home-nav-services"[\s\S]{0,600}<span>الإدارة<\/span>/);
    assert.match(prototype, /id:\s*"purchase-invoice"[\s\S]{0,80}testId:\s*"home-quick-purchase-invoice"/);
    assert.match(prototype, /data-testid="catalog-header-save-btn"/);
    assert.match(prototype, /await import\("\.\/utils\/exportPdf"\)/);

    const hybridEntry = fs.readFileSync(path.join(ROOT, "src/hybrid/entry.tsx"), "utf8");
    assert.match(hybridEntry, /@fontsource\/ibm-plex-sans-arabic\/arabic-400\.css/);
    assert.doesNotMatch(hybridEntry, /@fontsource\/ibm-plex-sans-arabic\/400\.css/);
    assert.doesNotMatch(hybridEntry, /@fontsource\/cairo\/600\.css/);

    // CAT-001 (#50): Canonical ordinary item creation contract wired across callers
    assert.equal(canonicalMasterRouteFor("ordinary-add-item"), "items-catalog");
    assert.equal(canonicalMasterRouteFor("opening-stock"), null);
    assert.throws(() => assertMasterOnlyItemCandidate({ name: "صنف", quantity: 5 }), /كمية مخزون/);
    assert.throws(() => assertMasterOnlyItemCandidate({ name: "صنف", openingStock: 5 } as never), /تعليمات الترحيل/);
    assert.match(prototype, /openInventoryAdd:[\s\S]{0,250}canonicalMasterRouteFor\("ordinary-add-item"\)/);

    // P0-D & P0-E: 6 quick actions on Hybrid bottom sheet + single primary action & More menu in PurchasesPage
    assert.match(prototype, /id:\s*"sale-invoice"[\s\S]*?testId:\s*"home-quick-invoice"[\s\S]*?testId:\s*"home-quick-purchase-invoice"[\s\S]*?testId:\s*"home-quick-voucher"[\s\S]*?testId:\s*"home-quick-payment"[\s\S]*?testId:\s*"home-quick-barcode"[\s\S]*?testId:\s*"home-quick-transfer"/);
    assert.match(prototype, /data-testid="purchases-primary-invoice-btn"/);
    assert.match(prototype, /data-testid="purchases-more-actions-btn"/);
    assert.match(prototype, /data-testid="purchases-empty-create-account"/);

    // UX-001 (#52): ReferenceAccountManager skips filter work on empty query and bounds to pageSize=80
    assert.match(prototype, /function ReferenceAccountManager[\s\S]{0,1200}\(!query\.trim\(\)\|\|matchesArabicSearch\(a\.name,query\)\)/);

    // SEC-001: Explicit Android Auto Backup exclusion & WebView isolation flags
    const manifestXml = fs.readFileSync(
      path.join(ROOT, "flutter_app/android/app/src/main/AndroidManifest.xml"),
      "utf8",
    );
    assert.match(manifestXml, /android:allowBackup="false"/);
    assert.match(manifestXml, /android:fullBackupContent="@xml\/nasqo_backup_rules"/);
    assert.match(manifestXml, /android:dataExtractionRules="@xml\/nasqo_data_extraction_rules"/);
    assert.match(manifestXml, /FileProvider[\s\S]*?android:exported="false"/);
    assert.match(kotlinView, /FLAG_DEBUGGABLE/);
    assert.match(kotlinView, /blockNetworkLoads\s*=\s*true/);
    assert.match(kotlinView, /allowFileAccess\s*=\s*false/);
    assert.match(kotlinView, /allowContentAccess\s*=\s*false/);
    assert.ok(HYBRID_ALLOWED_COMMANDS.includes("getHomeDashboardInput"));
  });
});
