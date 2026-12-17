/**
 * Real Browser End-to-End Acceptance for NASQO Catalog Import Recovery Workflow.
 * Exercises the production Vite Web build (dist/client) backed by an isolated
 * temporary SQLite database, plus responsive Arabic RTL widths (320..768 px).
 * Never touches user operational databases.
 */
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";
import * as XLSX from "xlsx";
import { mountSqliteApi } from "../server/sqliteApi.ts";
import { mountSyncApi } from "../server/syncApi.ts";
import { closeSqliteDb, getSqliteDb } from "../server/sqliteDb.ts";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup.ts";
import { readImportWorkbook, workbookRows } from "../src/utils/tabularImport.ts";

const outDir = path.resolve("deliverables", "import-recovery-412", "web");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync("test-results", { recursive: true });

const dbPath = path.resolve("test-results", "import-recovery-412.sqlite");
for (const suffix of ["", "-wal", "-shm", "-journal"]) {
  if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix, { force: true });
}
process.env.NASQO_SQLITE_PATH = dbPath;
process.env.NASQO_SKIP_AUTO_SQL_IMPORT = "1";

const clientDir = path.resolve("dist/client");
if (!fs.existsSync(path.join(clientDir, "index.html"))) {
  throw new Error("Missing dist/client/index.html. Run `npm run build` first.");
}

function buildSynthetic412WorkbookPath(targetPath: string) {
  const rows: unknown[][] = [
    ["", "", "الاصناف", "", "", "", "", "", "", "", "", "", ""],
    ["الرقم", "الباركود", "اسم الصنف", "الوحدة1", "التكلفة", "سعر البيع1", "الوحدة2", "سعر البيع2", "الوحدة3", "سعر البيع3", "العملة", "الحالة", "الوحدة الافتراضية"],
  ];
  for (let i = 1; i <= 1472; i++) {
    const rn = i + 2;
    let unit1 = "حبة";
    let unit2 = "";
    let sprice2: string | number = "0";
    let unit3 = "";
    let sprice3: string | number = "0";
    let purchase = 1000;
    let sell1 = 1500;
    let defUnit = "حبة";
    if (rn >= 6 && rn <= 15) {
      unit2 = "درزن";
      sprice2 = 9000;
      unit3 = "كرتون";
      sprice3 = 18000;
    } else if (rn === 75) {
      unit1 = "باكت";
      defUnit = "باكت";
      unit2 = "درزن";
      sprice2 = 12000;
    } else if (rn === 1467) {
      unit2 = "باكت";
      sprice2 = 24000;
    } else if (rn === 87 || rn === 973 || rn === 1261) {
      unit2 = "حبة";
      sprice2 = 0;
    } else if (rn === 892) {
      unit1 = "علبة";
      defUnit = "علبة";
      purchase = 1500;
      sell1 = 2500;
      unit3 = "كرتون";
    } else if (rn === 1321) {
      purchase = 31000;
      sell1 = 33000;
      sprice2 = 33000;
      unit3 = "124000";
    }
    rows.push([
      String(i),
      `${i}290342${String(i).padStart(4, "0")}`,
      `صنف اختبار الاسترداد ${i}`,
      unit1,
      String(purchase),
      String(sell1),
      unit2,
      String(sprice2),
      unit3,
      String(sprice3),
      "ريال",
      "نشط",
      defUnit,
    ]);
  }
  let countHabaDozen = 10;
  for (let idx = 2; idx < rows.length && countHabaDozen < 395; idx++) {
    const rn = idx + 1;
    if ((rn >= 6 && rn <= 15) || rn === 75 || rn === 1467 || rn === 87 || rn === 973 || rn === 1261 || rn === 892 || rn === 1321) {
      continue;
    }
    rows[idx][6] = "درزن";
    rows[idx][7] = "9000";
    countHabaDozen += 1;
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "الاصناف");
  fs.writeFileSync(targetPath, Buffer.from(XLSX.write(book, { type: "buffer", bookType: "xls" })));
}

function buildMissingCurrencyXlsxPath(targetPath: string) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["رقم الصنف", "اسم الصنف", "الباركود", "الوحدة", "سعر الشراء", "سعر البيع", "العملة"],
      [9001, "صنف عملة جديدة", "CURR-9001", "حبة", 12, 18, "درهم"],
    ]),
    "بطاقات الأصناف",
  );
  fs.writeFileSync(targetPath, Buffer.from(XLSX.write(book, { type: "buffer", bookType: "xlsx" })));
}

async function startServer() {
  const app = express();
  mountSyncApi(app);
  mountSqliteApi(app);
  app.use(express.static(clientDir));
  app.use((_req, res) => res.sendFile(path.join(clientDir, "index.html")));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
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
  assert.equal(resetRes.status, 200);

  const setupRes = await fetch(`${ws}/setup`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      companyName: "Catalog Recovery QA",
      currency: "ريال",
      warehouseName: "المستودع الرئيسي",
      cashboxName: "الصندوق الرئيسي",
      bankName: "",
      profile: defaultBusinessProfile(),
      preferences: { ...defaultUserPreferences(), theme: "light" },
    }),
  });
  assert.equal(setupRes.status, 200);
}

async function run() {
  const xls412Path = path.resolve("test-results", "synthetic-412.xls");
  const missingCurrPath = path.resolve("test-results", "missing-currency.xlsx");
  buildSynthetic412WorkbookPath(xls412Path);
  buildMissingCurrencyXlsxPath(missingCurrPath);

  const { server, baseUrl } = await startServer();
  await setupWorkspace(baseUrl);

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const responsiveChecks: Array<{ width: number; docOverflowPx: number; dialogOverflowPx: number }> = [];
  const steps: string[] = [];

  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      acceptDownloads: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => pageErrors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") {
        const text = m.text();
        if (text === "Failed to load resource: net::ERR_FAILED") return;
        consoleErrors.push(text);
      }
    });
    await page.addInitScript(() => {
      localStorage.setItem("nasqo-local-session-active", "1");
    });
    await page.route("**/*", (r) =>
      r.request().url().startsWith(baseUrl) || !/^https?:/.test(r.request().url())
        ? r.continue()
        : r.abort(),
    );

    await page.goto(`${baseUrl}/?autostart=1`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("dashboard-screen").waitFor({ state: "visible" });
    await page.getByTestId("home-freshness").filter({ hasText: "محدّث من السجلات" }).waitFor();

    // Navigate to Items Catalog & open Import dialog
    await page.getByLabel("فتح القائمة", { exact: true }).click();
    await page.getByLabel("قائمة نسقو", { exact: true }).getByRole("button", { name: "ملف الأصناف", exact: true }).click();
    await page.getByTestId("items-catalog-screen").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "خيارات بطاقات الأصناف", exact: true }).click();
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("items-import-btn").click(),
    ]);
    await chooser.setFiles(xls412Path);

    const dialog = page.getByRole("dialog", { name: "مراجعة الاستيراد", exact: true });
    await dialog.waitFor({ state: "visible" });

    // Verify 412 initial classification and exact reconciliation
    await dialog.getByTestId("import-reconciliation-equation").filter({ hasText: "1472 صف = 1073 صالحة + 0 موجودة + 399 مرفوضة" }).waitFor();
    await dialog.getByText("إجمالي الأخطاء: 412").waitFor();
    await page.screenshot({ path: path.join(outDir, "01-initial-412-errors.png") });
    steps.push("Initial 412-error reconciliation (1472 = 1073 valid + 399 invalid)");

    // Responsive RTL layout checks across 320, 360, 390, 412, 432, 768 px
    for (const width of [320, 360, 390, 412, 432, 768]) {
      await page.setViewportSize({ width, height: 844 });
      const scan = await page.evaluate(() => {
        const card = document.querySelector<HTMLElement>(".data-import-review > .ref-dialog-card");
        const scroller = document.querySelector<HTMLElement>(".data-import-review .mobile-scroll");
        return {
          docOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          dialogOverflowPx: Math.max(
            0,
            card ? card.scrollWidth - card.clientWidth : 0,
            scroller ? scroller.scrollWidth - scroller.clientWidth : 0,
          ),
        };
      });
      responsiveChecks.push({ width, ...scan });
      assert.equal(scan.docOverflowPx, 0, `width ${width} document horizontal overflow`);
      assert.equal(scan.dialogOverflowPx, 0, `width ${width} dialog horizontal overflow`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    steps.push("Zero horizontal overflow across 320, 360, 390, 412, 432, 768 px RTL");

    // Bulk unit mapping for the 4 pairs
    const unitMappings: Array<[string, string]> = [
      ["معامل حبة إلى درزن", "6"],
      ["معامل درزن إلى كرتون", "2"],
      ["معامل باكت إلى درزن", "12"],
      ["معامل حبة إلى باكت", "200"],
    ];
    for (const [label, val] of unitMappings) {
      await dialog.getByLabel(label, { exact: true }).fill(val);
    }
    await dialog.getByTestId("apply-all-unit-mappings-btn").click();
    await dialog.getByTestId("import-reconciliation-equation").filter({ hasText: "1472 صف = 1470 صالحة + 0 موجودة + 2 مرفوضة" }).waitFor();
    await page.screenshot({ path: path.join(outDir, "02-after-unit-mapping-1470-valid.png") });
    steps.push("Bulk unit conversion mapping yields 1470 valid + 2 rejected (rows 892 & 1321)");

    // Filter by invalid rows and verify row-level field/value/guidance
    await dialog.getByTestId("filter-invalid-rows").click();
    await dialog.getByTestId("import-row-892").waitFor({ state: "visible" });
    await dialog.getByTestId("import-row-1321").waitFor({ state: "visible" });

    // Export rejected rows XLSX and verify exported workbook contents
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByTestId("export-rejected-rows-btn").click(),
    ]);
    const exportedPath = path.join(outDir, "rejected-rows-export.xlsx");
    await download.saveAs(exportedPath);
    const exportedBook = readImportWorkbook(new Uint8Array(fs.readFileSync(exportedPath)));
    assert.deepEqual(exportedBook.SheetNames, ["بطاقات الأصناف", "تفاصيل الأخطاء"]);
    assert.equal(workbookRows(exportedBook, "تفاصيل الأخطاء").rows.length, 6);
    steps.push("Rejected rows XLSX exported with 2 cards and 5 validation detail rows");

    // Authorize valid-only import of the 1,470 valid cards in Transaction #1
    await dialog.getByTestId("enable-valid-only-mode-btn").click();
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "استيراد الصفوف الصالحة فقط (1470)", exact: true }).click();
    await dialog.getByTestId("import-partial-commit-banner").waitFor({ state: "visible" });
    await dialog.getByTestId("import-reconciliation-equation").filter({ hasText: "1472 صف = 0 صالحة + 1470 موجودة + 2 مرفوضة" }).waitFor();
    await page.screenshot({ path: path.join(outDir, "03-after-valid-only-tx1.png") });
    steps.push("Authorized valid-only import persisted 1470 rows while preserving 2 rejected rows");

    // Inline-edit rows 892 & 1321 to recover them cleanly
    await dialog.getByTestId("toggle-edit-row-892").click();
    await dialog.getByTestId("import-row-editor-892").getByRole("button", { name: "نقل الوحدة 3 إلى الوحدة 2" }).click();
    await dialog.getByLabel("معامل الوحدة الثانية صف 892").fill("12");

    await dialog.getByTestId("toggle-edit-row-1321").click();
    await dialog.getByTestId("row-collapse-units-1321").click();

    await dialog.getByTestId("import-reconciliation-equation").filter({ hasText: "1472 صف = 2 صالحة + 1470 موجودة + 0 مرفوضة" }).waitFor();
    await page.screenshot({ path: path.join(outDir, "04-after-inline-row-recovery.png") });

    // Commit Transaction #2 (only the 2 recovered cards)
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "استيراد البطاقات", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    steps.push("Inline row editing recovered rows 892 & 1321 and committed Transaction #2");

    // Contextual (+) quick-create for missing currency ("درهم")
    await page.getByRole("button", { name: "خيارات بطاقات الأصناف", exact: true }).click();
    const [chooser2] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("items-import-btn").click(),
    ]);
    await chooser2.setFiles(missingCurrPath);
    await dialog.waitFor({ state: "visible" });
    await dialog.getByTestId("quick-create-currency-درهم").click();
    const currModal = page.getByTestId("currency-reference-manager");
    await currModal.waitFor({ state: "visible" });
    await currModal.getByTestId("qc-currency-save-btn").click();
    await currModal.waitFor({ state: "hidden" });
    await dialog.getByTestId("import-reconciliation-equation").filter({ hasText: "1 صف = 1 صالحة + 0 موجودة + 0 مرفوضة" }).waitFor();
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "استيراد البطاقات", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    steps.push("Contextual (+) currency quick-create resolved missing currency and imported row");

    // Verify exact SQLite database state (1472 + 1 = 1473 items, 0 stock, 0 ledger, 0 journal)
    const db = getSqliteDb(dbPath);
    const itemCount = (db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE workspace_id = ?").get("local-erp-workspace") as { n: number }).n;
    const journalCount = (db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id = ?").get("local-erp-workspace") as { n: number }).n;
    const ledgerCount = (db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE workspace_id = ?").get("local-erp-workspace") as { n: number }).n;
    const nonzeroStock = (db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE workspace_id = ? AND (quantity <> 0 OR avg_cost <> 0 OR warehouse_id IS NOT NULL)").get("local-erp-workspace") as { n: number }).n;
    assert.equal(itemCount, 1473);
    assert.equal(journalCount, 0);
    assert.equal(ledgerCount, 0);
    assert.equal(nonzeroStock, 0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);

    assert.deepEqual(pageErrors, []);
    assert.deepEqual(consoleErrors, []);

    const summary = {
      status: "PASS",
      steps,
      responsiveChecks,
      sqliteCounts: { itemCount, journalCount, ledgerCount, nonzeroStock },
      consoleErrors,
      pageErrors,
    };
    fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    await ctx.close();
  } finally {
    await browser.close();
    await new Promise<void>((r) => server.close(() => r()));
    closeSqliteDb();
  }
}

void run();
