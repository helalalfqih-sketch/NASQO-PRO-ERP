/**
 * NASQO MOBILE UX 360 — Reproducible Baseline & Post-Implementation Acceptance Harness.
 * Uses an isolated SQLite database (test-results/ux360-<phase>.sqlite) and serves the
 * production Vite build (dist/client) so measurements reflect release bundle behavior.
 * Never modifies production databases or user data.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { mountSqliteApi } from "../server/sqliteApi.ts";
import { mountSyncApi } from "../server/syncApi.ts";
import { closeSqliteDb } from "../server/sqliteDb.ts";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup.ts";
import { rankAccountSearchMatches } from "../src/accounting.ts";
import type { AccountRecord } from "../src/types.ts";

const phase = process.env.UX360_PHASE || "baseline";
const outDir = path.resolve("qa-evidence", "ux360");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync("test-results", { recursive: true });

const dbPath = path.resolve("test-results", `ux360-${phase}.sqlite`);
for (const suffix of ["", "-wal", "-shm", "-journal"]) {
  if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix, { force: true });
}
process.env.NASQO_SQLITE_PATH = dbPath;
process.env.NASQO_SKIP_AUTO_SQL_IMPORT = "1";

const clientDir = path.resolve("dist/client");
if (!fs.existsSync(path.join(clientDir, "index.html"))) {
  throw new Error("Missing dist/client/index.html. Run `npm run build` before UX360 benchmark.");
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(values: number[]) {
  if (values.length === 0) return { count: 0, p50: 0, p95: 0, max: 0, min: 0 };
  return {
    count: values.length,
    min: Number(Math.min(...values).toFixed(2)),
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: Number(Math.max(...values).toFixed(2)),
  };
}

function buildSyntheticItems1472() {
  const arabicSpecials = [
    { name: "أقلام حبر زرقاء مكتبة", sku: "AR-0001", unit: "حبة" },
    { name: "إبرة خياطة رفيعة", sku: "AR-0002", unit: "علبة" },
    { name: "آلة حاسبة مكتبية", sku: "AR-0003", unit: "حبة" },
  ];
  return Array.from({ length: 1472 }, (_, idx) => {
    const seq = idx + 1;
    const special = idx < arabicSpecials.length ? arabicSpecials[idx] : null;
    return {
      legacyId: seq,
      name: special ? special.name : `صنف اختبار شامل رقم ${seq}`,
      sku: special ? special.sku : String(seq).padStart(7, "0"),
      unit: special ? special.unit : "حبة",
      quantity: 0,
      avgCost: 0,
      defaultPurchasePrice: 100,
      sellingPrice: 125 + (idx % 20),
      ...(idx % 3 === 0 ? { unit2: "درزن", count2: 12, sprice2: 1450 } : {}),
      currencyCode: "ريال",
      isActive: true,
    };
  });
}

function buildSyntheticAccounts1472() {
  const cats = ["clients", "purchases", "sales", "employees", "transfers", "shop"] as const;
  return Array.from({ length: 1472 }, (_, idx) => {
    const seq = idx + 1;
    return {
      name: `عميل اختبار ${seq}`,
      category: cats[idx % cats.length],
      phone: `777${String(seq).padStart(6, "0")}`,
      currency: "ريال",
      openingBalance: 0,
      openingDirection: "credit",
    };
  });
}

async function startServer() {
  const app = express();
  mountSyncApi(app);
  mountSqliteApi(app);
  app.use(express.static(clientDir));
  app.use((_req, res) => {
    res.sendFile(path.join(clientDir, "index.html"));
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function setupWorkspace(baseUrl: string) {
  const ws = `${baseUrl}/api/db/workspace/local-erp-workspace`;
  const headers = { "Content-Type": "application/json", "X-NASQO-CSRF": "1" };

  const resetRes = await fetch(`${ws}/reset`, {
    method: "POST",
    headers,
    body: JSON.stringify({ confirmation: "RESET:local-erp-workspace" }),
  });
  assert.equal(resetRes.status, 200, "workspace reset failed");

  const setupRes = await fetch(`${ws}/setup`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      companyName: "UX360 Benchmark",
      currency: "ريال",
      warehouseName: "المستودع الرئيسي",
      cashboxName: "الصندوق الرئيسي",
      bankName: "",
      profile: defaultBusinessProfile(),
      preferences: { ...defaultUserPreferences(), theme: "light" },
    }),
  });
  assert.equal(setupRes.status, 200, "workspace setup failed");

  const itemsRes = await fetch(`${ws}/inventory/import`, {
    method: "POST",
    headers,
    body: JSON.stringify({ items: buildSyntheticItems1472(), mode: "upsert" }),
  });
  assert.equal(itemsRes.status, 201, "inventory import failed");

  const accountsRes = await fetch(`${ws}/accounts/import`, {
    method: "POST",
    headers,
    body: JSON.stringify({ accounts: buildSyntheticAccounts1472() }),
  });
  assert.equal(accountsRes.status, 200, "accounts import failed");
}

async function attachOfflineAndSession(page: Page, baseUrl: string) {
  await page.addInitScript(() => {
    localStorage.setItem("nasqo-local-session-active", "1");
    (window as unknown as Record<string, unknown>).__name = (fn: unknown) => fn;
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(baseUrl) || !/^https?:/.test(url)) return route.continue();
    return route.abort();
  });
}

async function run() {
  const { server, baseUrl } = await startServer();
  await setupWorkspace(baseUrl);

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    // 1. Cold & Warm Startup (5 samples each)
    const coldMs: number[] = [];
    const warmMs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await attachOfflineAndSession(page, baseUrl);
      const t0 = performance.now();
      await page.goto(`${baseUrl}/?autostart=1`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("dashboard-screen").waitFor({ state: "visible", timeout: 20_000 });
      await page.getByTestId("home-freshness").filter({ hasText: "محدّث من السجلات" }).waitFor({ timeout: 20_000 });
      coldMs.push(performance.now() - t0);

      const t1 = performance.now();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByTestId("dashboard-screen").waitFor({ state: "visible", timeout: 20_000 });
      await page.getByTestId("home-freshness").filter({ hasText: "محدّث من السجلات" }).waitFor({ timeout: 20_000 });
      warmMs.push(performance.now() - t1);
      await ctx.close();
    }

    // Main interactive context
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    await attachOfflineAndSession(page, baseUrl);
    await page.goto(`${baseUrl}/?autostart=1`, { waitUntil: "networkidle" });
    await page.getByTestId("home-freshness").filter({ hasText: "محدّث من السجلات" }).waitFor({ timeout: 20_000 });

    // 2. Navigation latency across screens
    const navLatencies: Record<string, number> = {};
    const navAll: number[] = [];

    async function measureNav(name: string, trigger: () => Promise<void>, waitVisible: () => Promise<void>, back: () => Promise<void>) {
      const t0 = performance.now();
      await trigger();
      await waitVisible();
      const dt = performance.now() - t0;
      navLatencies[name] = Number(dt.toFixed(2));
      navAll.push(dt);
      await back();
    }

    await measureNav(
      "purchases",
      () => page.getByTestId("home-module-purchases").tap(),
      () => page.getByTestId("purchases-screen").waitFor({ state: "visible" }),
      () => page.getByLabel("رجوع", { exact: true }).first().tap(),
    );
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });

    await measureNav(
      "invoice-modal",
      () => page.getByTestId("home-action-sale").tap(),
      () => page.getByTestId("invoice-modal").waitFor({ state: "visible" }),
      () => page.getByTestId("invoice-modal").getByRole("button", { name: "إغلاق", exact: true }).tap(),
    );

    await measureNav(
      "simple-entry",
      () => page.getByTestId("home-action-journal").tap(),
      () => page.getByTestId("simple-entry-screen").waitFor({ state: "visible" }),
      () => page.getByTestId("simple-entry-cancel").tap(),
    );
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });

    await measureNav(
      "erp-hub",
      () => page.getByTestId("home-nav-services").tap(),
      () => page.getByTestId("erp-mod-btn-erp-finance").waitFor({ state: "visible" }),
      () => page.getByLabel("رجوع", { exact: true }).first().tap(),
    );
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });

    await measureNav(
      "items-catalog",
      async () => {
        await page.getByLabel("فتح القائمة", { exact: true }).tap();
        await page.getByLabel("قائمة نسقو", { exact: true }).getByRole("button", { name: "ملف الأصناف", exact: true }).tap();
      },
      () => page.getByTestId("items-catalog-screen").waitFor({ state: "visible" }),
      () => page.getByLabel("رجوع", { exact: true }).first().tap(),
    );
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });

    await measureNav(
      "settings",
      () => page.getByTestId("home-nav-profile").tap(),
      () => page.getByRole("tab", { name: "المظهر", exact: true }).waitFor({ state: "visible" }),
      () => page.getByLabel("رجوع", { exact: true }).first().tap(),
    );
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });

    // 3. Button feedback latency (both immediate press feedback and quick-sheet visibility after tap)
    const buttonFeedbackMs: number[] = [];
    const pressFeedbackMs: number[] = [];
    for (let i = 0; i < 6; i++) {
      const fab = page.getByTestId("home-nav-center-fab");
      const immediateMs = await fab.evaluate(async (btn) => {
        const start = performance.now();
        btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch" }));
        btn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        const elapsed = performance.now() - start;
        btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
        btn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        return Number(elapsed.toFixed(2));
      });
      pressFeedbackMs.push(immediateMs);
      const t0 = performance.now();
      await fab.tap();
      await page.getByTestId("home-quick-sheet").waitFor({ state: "visible" });
      buttonFeedbackMs.push(performance.now() - t0);
      await fab.tap();
      await page.getByTestId("home-quick-sheet").waitFor({ state: "hidden" });
    }

    // 4. Local Catalog Search across 1,472 items
    await page.getByTestId("home-action-sale").tap();
    const invoiceModal = page.getByTestId("invoice-modal");
    await invoiceModal.waitFor({ state: "visible" });
    const itemSearch = invoiceModal.getByTestId("invoice-item-search");

    const catalogQueries: Array<{ query: string; expectedSubstring: string; exactCheck?: boolean }> = [
      { query: "0000005", expectedSubstring: "صنف اختبار شامل رقم 5", exactCheck: true },
      { query: "0000736", expectedSubstring: "صنف اختبار شامل رقم 736", exactCheck: true },
      { query: "0001472", expectedSubstring: "صنف اختبار شامل رقم 1472", exactCheck: true },
      { query: "  0000500  ", expectedSubstring: "صنف اختبار شامل رقم 500", exactCheck: true },
      { query: "AR-0001", expectedSubstring: "أقلام حبر زرقاء مكتبة", exactCheck: true },
      { query: "AR-0002", expectedSubstring: "إبرة خياطة رفيعة", exactCheck: true },
      { query: "AR-0003", expectedSubstring: "آلة حاسبة مكتبية", exactCheck: true },
      { query: "٠٧٣٦", expectedSubstring: "صنف اختبار شامل رقم 736", exactCheck: true },
      { query: "١٤٧٢", expectedSubstring: "صنف اختبار شامل رقم 1472", exactCheck: true },
      { query: "اقلام حبر", expectedSubstring: "أقلام حبر زرقاء مكتبة" },
      { query: "ابره خياطه", expectedSubstring: "إبرة خياطة رفيعة" },
      { query: "اله حاسبه مكتبيه", expectedSubstring: "آلة حاسبة مكتبية" },
      { query: "المكتبة", expectedSubstring: "أقلام حبر زرقاء مكتبة" },
      { query: "صنف اختبار شامل 1200", expectedSubstring: "صنف اختبار شامل رقم 1200" },
      { query: "شامل ١٤٠٠", expectedSubstring: "صنف اختبار شامل رقم 1400" },
      { query: "0000999", expectedSubstring: "صنف اختبار شامل رقم 999", exactCheck: true },
      { query: "0000333", expectedSubstring: "صنف اختبار شامل رقم 333", exactCheck: true },
      { query: "0001111", expectedSubstring: "صنف اختبار شامل رقم 1111", exactCheck: true },
      { query: "0000010", expectedSubstring: "صنف اختبار شامل رقم 10", exactCheck: true },
      { query: "0001450", expectedSubstring: "صنف اختبار شامل رقم 1450", exactCheck: true },
    ];

    const catalogSearchMs: number[] = [];
    let catalogExactPassed = 0;
    let catalogExactTotal = 0;
    const catalogFailures: string[] = [];

    for (const testCase of catalogQueries) {
      await itemSearch.fill("");
      const t0 = performance.now();
      await itemSearch.fill(testCase.query);
      try {
        const firstOption = invoiceModal.locator("#invoice-search-option-0");
        await firstOption.waitFor({ state: "visible", timeout: 4000 });
        const txt = await firstOption.innerText();
        const dt = performance.now() - t0;
        catalogSearchMs.push(dt);
        if (testCase.exactCheck) {
          catalogExactTotal++;
          if (txt.includes(testCase.expectedSubstring)) catalogExactPassed++;
          else catalogFailures.push(`query="${testCase.query}" got="${txt.slice(0, 60)}" expected="${testCase.expectedSubstring}"`);
        } else if (!txt.includes(testCase.expectedSubstring)) {
          catalogFailures.push(`query="${testCase.query}" got="${txt.slice(0, 60)}" expected="${testCase.expectedSubstring}"`);
        }
      } catch (err) {
        catalogSearchMs.push(performance.now() - t0);
        if (testCase.exactCheck) catalogExactTotal++;
        catalogFailures.push(`query="${testCase.query}" error=${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Stale-result cancellation + empty-state + clear button
    await itemSearch.fill("0000005");
    await itemSearch.fill("0001472");
    await invoiceModal.locator("#invoice-search-option-0").filter({ hasText: "1472" }).waitFor({ state: "visible", timeout: 3000 });
    await itemSearch.fill("صنف_غير_موجود_ابدا_99999");
    await invoiceModal.locator("#invoice-search-results").filter({ hasText: "لا توجد أصناف مطابقة" }).waitFor({ state: "visible", timeout: 3000 });
    await invoiceModal.getByLabel("مسح بحث الصنف", { exact: true }).tap();
    assert.equal(await itemSearch.inputValue(), "");

    // 5. Account Combobox search across 1,472 accounts
    await invoiceModal.getByLabel("آجل", { exact: true }).check();
    const accTrigger = invoiceModal.getByTestId("invoice-account-trigger");
    const accOpenT0 = performance.now();
    await accTrigger.tap();
    const accSearch = invoiceModal.getByTestId("invoice-account-search");
    await accSearch.waitFor({ state: "visible" });
    const accOpenMs = performance.now() - accOpenT0;

    const accountQueries = ["عميل اختبار 1472", "777001000", "  500  ", "عميل اختبار 123", "777000777"];
    const accountSearchMs: number[] = [];
    for (const q of accountQueries) {
      const t0 = performance.now();
      await accSearch.fill(q);
      await invoiceModal.getByTestId("invoice-account-list").locator("[role='option']").first().waitFor({ state: "visible", timeout: 4000 });
      accountSearchMs.push(performance.now() - t0);
    }
    await invoiceModal.getByRole("button", { name: "إغلاق", exact: true }).first().tap();
    const discardBtn = page.getByRole("button", { name: "تجاهل التعديلات", exact: true });
    if (await discardBtn.isVisible().catch(() => false)) {
      await discardBtn.tap();
    }
    await invoiceModal.waitFor({ state: "hidden" });

    // Pure JS 10,000-account search benchmark
    const accounts10k: AccountRecord[] = Array.from({ length: 10000 }, (_, i) => ({
      id: `acc-${i}`,
      ownerId: "local-erp-workspace",
      name: `عميل تجريبي ${10000 - i}`,
      category: i % 2 === 0 ? "clients" : "purchases",
      phone: `777${String(i).padStart(6, "0")}`,
      currency: "ريال",
      codeNumber: 1,
      createdAtMs: 0,
    }));
    const rank10kMs: number[] = [];
    for (const q of ["", "عميل تجريبي 9999", "777005555", "عميل", "تجريبي 1234"]) {
      const t0 = performance.now();
      rankAccountSearchMatches(accounts10k, q, "clients");
      rank10kMs.push(performance.now() - t0);
    }

    // 6. Frame budget measurement during scroll & overlay transition
    await page.getByLabel("فتح القائمة", { exact: true }).tap();
    await page.getByLabel("قائمة نسقو", { exact: true }).getByRole("button", { name: "ملف الأصناف", exact: true }).tap();
    await page.getByTestId("items-catalog-screen").waitFor({ state: "visible" });

    const frameStats = await page.evaluate(async () => {
      const scroller = document.querySelector<HTMLElement>('[data-testid="items-catalog-screen"] [data-testid="mobile-scroll"]');
      const deltas: number[] = [];
      let last = performance.now();
      let running = true;
      await new Promise<void>((resolve) => {
        let step = 0;
        const tick = (now: number) => {
          deltas.push(now - last);
          last = now;
          if (scroller && step % 2 === 0) {
            scroller.scrollTop += 140;
          }
          step++;
          if (step >= 65) {
            running = false;
            resolve();
            return;
          }
          if (running) requestAnimationFrame(tick);
        };
        requestAnimationFrame((now) => {
          last = now;
          requestAnimationFrame(tick);
        });
      });
      const valid = deltas.slice(1);
      const within16 = valid.filter((d) => d <= 16.67).length;
      const withinQuantized = valid.filter((d) => d <= 17.5).length;
      const totalMs = valid.reduce((a, b) => a + b, 0);
      return {
        frameCount: valid.length,
        withinBudgetPct: valid.length ? Number(((within16 / valid.length) * 100).toFixed(2)) : 0,
        withinQuantized60HzPct: valid.length ? Number(((withinQuantized / valid.length) * 100).toFixed(2)) : 0,
        fps: totalMs > 0 ? Number(((valid.length / totalMs) * 1000).toFixed(2)) : 0,
        deltas: valid.map((d) => Number(d.toFixed(2))),
      };
    });
    await page.getByLabel("رجوع", { exact: true }).first().tap();
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });

    // 7. 100 repeated navigation / modal / drawer open-close cycles + retained heap growth
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("HeapProfiler.enable");
    const getHeapMb = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      const m = await cdp.send("Performance.getMetrics");
      const metric = m.metrics.find((x) => x.name === "JSHeapUsedSize");
      return metric ? metric.value / (1024 * 1024) : 0;
    };
    await cdp.send("Performance.enable");

    let baselineHeapMb = 0;
    let cycleFailures = 0;
    for (let c = 0; c < 100; c++) {
      try {
        if (c === 10) baselineHeapMb = await getHeapMb();
        if (c % 3 === 0) {
          await page.getByTestId("home-nav-center-fab").tap();
          await page.getByTestId("home-quick-sheet").waitFor({ state: "visible" });
          await page.getByTestId("home-nav-center-fab").tap();
          await page.getByTestId("home-quick-sheet").waitFor({ state: "hidden" });
        } else if (c % 3 === 1) {
          await page.getByRole("button", { name: "تفضيلات الرئيسية", exact: true }).tap();
          await page.getByRole("dialog", { name: "تفضيلات الرئيسية", exact: true }).waitFor({ state: "visible" });
          await page.getByRole("button", { name: "إغلاق التفضيلات", exact: true }).tap();
          await page.getByRole("dialog", { name: "تفضيلات الرئيسية", exact: true }).waitFor({ state: "hidden" });
        } else {
          await page.getByTestId("home-action-sale").tap();
          await page.getByTestId("invoice-modal").waitFor({ state: "visible" });
          await page.getByTestId("invoice-modal").getByRole("button", { name: "إغلاق", exact: true }).tap();
          await page.getByTestId("invoice-modal").waitFor({ state: "hidden" });
        }
      } catch {
        cycleFailures++;
      }
    }
    const finalHeapMb = await getHeapMb();
    const heapGrowthPct = baselineHeapMb > 0 ? Number((((finalHeapMb - baselineHeapMb) / baselineHeapMb) * 100).toFixed(2)) : 0;

    // 8. 100 rapid-tap duplicate submission guard test
    let ledgerPostCount = 0;
    await page.route("**/api/db/workspace/local-erp-workspace/ledger", async (route) => {
      if (route.request().method() === "POST") {
        ledgerPostCount++;
        await new Promise((r) => setTimeout(r, 120));
      }
      await route.continue();
    });
    await page.getByTestId("home-action-purchase").tap();
    await invoiceModal.waitFor({ state: "visible" });
    await itemSearch.fill("0000005");
    await invoiceModal.locator("#invoice-search-option-0").waitFor({ state: "visible" });
    await invoiceModal.locator("#invoice-search-option-0").tap();
    const saveBtn = invoiceModal.getByTestId("invoice-save-btn");
    await saveBtn.evaluate((el) => {
      for (let i = 0; i < 100; i++) (el as HTMLButtonElement).click();
    });
    await invoiceModal.waitFor({ state: "hidden", timeout: 10_000 });
    await page.unroute("**/api/db/workspace/local-erp-workspace/ledger");

    // 9. Responsive widths (320, 360, 390, 412, 432, 768) & text scaling (100%, 150%, 200%)
    const responsiveResults: Array<{
      width: number;
      scalePct: number;
      docOverflowPx: number;
      deviceOverflowPx: number;
      clippedActions: string[];
    }> = [];
    for (const width of [320, 360, 390, 412, 432, 768]) {
      await page.setViewportSize({ width, height: 844 });
      for (const scalePct of [100, 150, 200]) {
        await page.evaluate((pct) => {
          document.documentElement.style.fontSize = `${pct}%`;
        }, scalePct);
        const scan = await page.evaluate(() => {
          const screen = document.querySelector<HTMLElement>('[data-testid="device-screen"]');
          const boundary = screen?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
          const clipped = [...document.querySelectorAll<HTMLElement>('.erp-home button, .home-bottom-nav button')]
            .filter((el) => {
              const st = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && (r.left < boundary.left - 1 || r.right > boundary.right + 1);
            })
            .map((el) => el.dataset.testid || el.getAttribute("aria-label") || (el.innerText || "").trim().slice(0, 30));
          return {
            docOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
            deviceOverflowPx: screen ? Math.max(0, screen.scrollWidth - screen.clientWidth) : 0,
            clippedActions: clipped,
          };
        });
        responsiveResults.push({ width, scalePct, ...scan });
      }
    }
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "";
    });

    const report = {
      phase,
      commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      timestamp: new Date().toISOString(),
      environment: {
        browser: "Playwright Headless Chromium (Release dist/client bundle)",
        dataset: { items: 1472, accounts: 1472, syntheticAccountBench: 10000 },
      },
      metrics: {
        coldStartupMs: summarize(coldMs),
        warmStartupMs: summarize(warmMs),
        navigationMs: { routes: navLatencies, summary: summarize(navAll) },
        buttonFeedbackMs: summarize(buttonFeedbackMs),
        pressFeedbackMs: summarize(pressFeedbackMs),
        catalogSearch1472Ms: summarize(catalogSearchMs),
        catalogExactMatch: { passed: catalogExactPassed, total: catalogExactTotal, failures: catalogFailures },
        accountCombobox1472: { openMs: Number(accOpenMs.toFixed(2)), searchMs: summarize(accountSearchMs) },
        accountRank10kMs: summarize(rank10kMs),
        frameBudget: {
          frameCount: frameStats.frameCount,
          within16_67msPct: frameStats.withinBudgetPct,
          withinQuantized60HzPct: frameStats.withinQuantized60HzPct,
          effectiveFps: frameStats.fps,
          summaryMs: summarize(frameStats.deltas),
        },
        stress100Cycles: {
          cycles: 100,
          failures: cycleFailures,
          baselineHeapMb: Number(baselineHeapMb.toFixed(2)),
          finalHeapMb: Number(finalHeapMb.toFixed(2)),
          heapGrowthPct,
        },
        rapidTap100: {
          ledgerPostCount,
          passed: ledgerPostCount === 1,
        },
        responsiveRtlTextScale: {
          totalChecks: responsiveResults.length,
          overflowFailures: responsiveResults.filter((r) => r.docOverflowPx > 1 || r.deviceOverflowPx > 1 || r.clippedActions.length > 0),
        },
        consoleErrors,
        pageErrors,
      },
    };

    const outPath = path.join(outDir, `${phase}-metrics.json`);
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await ctx.close();
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeSqliteDb();
  }
}

void run();
