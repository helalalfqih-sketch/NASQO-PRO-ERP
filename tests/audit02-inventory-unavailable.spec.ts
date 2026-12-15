import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { businessToday, defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

const workspace = "/api/db/workspace/local-erp-workspace";
const database = "test-results/playwright-test.sqlite";
const cutoff = "2020-01-01";
const itemName = "QA ١٢٣ دقيق";
const amount = /102\.5/;
const unavailable = "غير متاح";

test.use({ hasTouch: true, viewport: { width: 393, height: 852 }, reducedMotion: "reduce" });
test.setTimeout(60_000);

function records() {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    return Object.fromEntries(["inventory_items", "ledger_entries", "invoice_lines", "journal_entries", "journal_entry_lines"]
      .map(table => [table, db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all()]));
  } finally {
    db.close();
  }
}

async function post(page: Page, path: string, data: object, status = 200) {
  const response = await page.request.post(workspace + path, { headers: { "X-NASQO-CSRF": "1" }, data });
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

test.beforeEach(async ({ page, baseURL }) => {
  const port = process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174";
  expect(port).toMatch(/^\d+$/);
  expect(baseURL).toBe("http://127.0.0.1:" + port);
  const status = await page.request.get("/api/db/status");
  expect(status.status()).toBe(200);
  expect((await status.json()).dbName).toBe(database);
  await post(page, "/reset", { confirmation: "RESET:local-erp-workspace" });
  await post(page, "/setup", {
    companyName: "QA Reports", currency: "ريال", warehouseName: "QA East", cashboxName: "QA Box", bankName: "",
    profile: { ...defaultBusinessProfile(), timezone: "Asia/Aden" }, preferences: defaultUserPreferences(),
  });
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
});

async function opening(page: Page, name = itemName, quantity = 1.025, avgCost = 100) {
  // Use the workspace default warehouse. The opening has a journal but is not an invoice.
  const { item } = await post(page, "/inventory", { item: { name, quantity, avgCost, unit: "كجم" } }, 201);
  return item;
}

async function home(page: Page, projection: "complete" | "missing-history" | "rejected-value" = "complete") {
  await opening(page);
  let projected = false;
  if (projection !== "complete") {
    // Model unavailable proof in the workspace read projection. No damaged record is written.
    await page.route(url => url.pathname === workspace, async route => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const bundle = await response.json();
      if (projection === "missing-history") {
        for (const account of bundle.accounts) delete account.inventoryMovements;
      } else {
        delete bundle.inventory[0].carryingValueMinor;
        bundle.inventory[0].carryingValueUnavailable = true;
      }
      projected = true;
      await route.fulfill({ response, json: bundle });
    });
  }
  const before = records();
  expect(before.inventory_items).toEqual([expect.objectContaining({ quantity: 1.025, valuation_minor: 10250 })]);
  expect(before.journal_entries).toEqual([expect.objectContaining({ total_debit_minor: 10250, total_credit_minor: 10250 })]);
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 25_000 });
  if (projection !== "complete") expect(projected).toBe(true);
  return before;
}

test.afterEach(async ({ page }, info) => {
  await page.screenshot({ path: info.outputPath("inventory.png") });
  expect((await page.pageErrors()).map(error => error.message)).toEqual([]);
});

test("a proven zero balance before an opening is distinct from missing history", async ({ page }) => {
  const before = await home(page);
  await page.getByTestId("home-nav-reports").tap();
  await page.getByTestId("reports-hub-menu").getByRole("button", { name: "ميزان المراجعة", exact: true }).tap();
  const inventory = page.getByTestId("trial-inventory-value");
  await expect(inventory).toContainText(amount);
  await page.getByTestId("trial-balance-toggle-filters").tap();
  await page.getByTestId("trial-balance-to-date").fill(cutoff);
  await expect(inventory).toHaveText(/^0\s*ريال$/);
  await page.getByTestId("trial-balance-clear-dates").tap();
  await expect(inventory).toContainText(amount);
  expect(records()).toEqual(before);
});

for (const [title, reportId, fields, toggle] of [
  ["ميزان المراجعة", "trial-balance-modal", "trial-balance", "trial-balance-toggle-filters"],
  ["تقرير الحسابات الختامية", "report-closing", "reports", "reports-summary-toggle-filters"],
] as const) {
  test(title + " keeps unproven dated inventory and dependent profit distinct from zero", async ({ page }, info) => {
    const before = await home(page, "missing-history");
    await page.getByTestId("home-nav-reports").tap();
    await page.getByTestId("reports-hub-menu").getByRole("button", { name: title, exact: true }).tap();
    const report = page.getByTestId(reportId);
    const value = (text: string) => report.locator(".trial-balance-row").filter({ hasText: text }).locator(".trial-row-val");
    const inventory = value("قيمة المخزون");
    const profit = value("صافي الربح التقديري");
    await expect(inventory).toContainText(amount);
    await page.getByTestId(toggle).tap();
    await page.getByTestId(fields + "-to-date").fill(cutoff);
    await expect(inventory).toHaveText(unavailable);
    await expect(profit).toHaveText(unavailable);
    await expect(profit).not.toHaveClass(/\b(pos|neg)\b/);
    await expect(value("المبيعات")).toHaveText(/^0\s*ريال$/);
    await expect(report.getByRole("status")).toContainText("تعذّر التحقق من قيمة المخزون");
    await page.screenshot({ path: info.outputPath("dated.png") });
    await page.getByTestId(fields + "-clear-dates").tap();
    await expect(inventory).toContainText(amount);
    expect(records()).toEqual(before);
  });
}

test("balance sheet withholds only stock-dependent amounts and keeps cash reconciliation", async ({ page }, info) => {
  const before = await home(page, "missing-history");
  await page.getByTestId("home-nav-services").tap();
  await page.getByTestId("erp-mod-btn-erp-finance").tap();
  const finance = page.getByTestId("erp-finance-screen");
  await finance.getByRole("tab", { name: "الميزانية" }).tap();
  const statement = finance.getByTestId("erp-balance-sheet-card");
  const value = (text: string) => statement.locator(".erp-stmt-list .erp-stmt-row").filter({ hasText: text }).locator("strong");
  await expect(value("المخزون السلعي")).toContainText(amount);
  const period = finance.getByTestId("erp-finance-period-select");
  await period.selectOption("custom");
  await finance.getByLabel("من تاريخ القوائم المالية").fill("2019-01-01");
  await finance.getByLabel("إلى تاريخ القوائم المالية").fill(cutoff);
  for (const label of ["المخزون السلعي", "إجمالي الأصول", "صافي حقوق الملكية", "إجمالي الخصوم وحقوق الملكية"]) {
    await expect(value(label)).toHaveText(unavailable);
  }
  await expect(value("أرباح / خسائر الفترة")).toHaveText("0");
  const reconciliation = finance.getByTestId("erp-balance-reconciliation");
  await expect(reconciliation).toContainText("تسوية النقدية");
  await expect(reconciliation).not.toContainText(amount);
  await expect(reconciliation).toContainText("تسوية المخزون غير متاحة");
  await page.screenshot({ path: info.outputPath("dated.png") });
  await period.selectOption("all");
  await expect(value("إجمالي الأصول")).toContainText(amount);
  expect(records()).toEqual(before);
});

test("a rejected carrying basis cannot crash the services dashboard or display a guessed amount", async ({ page }) => {
  const before = await home(page, "rejected-value");
  await page.getByTestId("home-nav-services").tap();
  const stock = page.getByTestId("erp-hub-screen").locator(".erp-kpi-card").filter({ hasText: "قيمة المخزون الحالية" });
  await expect(stock.locator("strong")).toHaveText(unavailable);
  expect(records()).toEqual(before);
});

async function datedReport(page: Page, input: string, toDate: string) {
  const [response] = await Promise.all([
    page.waitForResponse(r => {
      const url = new URL(r.url());
      return url.pathname === workspace + "/inventory/report" && url.searchParams.get("toDate") === toDate;
    }),
    page.getByTestId(input).fill(toDate),
  ]);
  expect(response.status()).toBe(200);
  const { itemRows } = await response.json();
  expect(itemRows).toEqual([expect.objectContaining({
    costAvailability: "unavailable", actualUnitCost: null, actualRemainingValue: null, actualProfit: null,
  })]);
  return itemRows[0];
}

test("a legacy estimate cannot become approved stock in the list, total or detail", async ({ page }) => {
  const before = await home(page);
  await page.getByTestId("home-nav-reports").tap();
  await page.getByTestId("reports-hub-menu").getByRole("button", { name: "المخزون المتبقي", exact: true }).tap();
  const report = page.getByTestId("report-stock-remaining");
  const item = report.getByRole("row").filter({ hasText: itemName });
  await expect(item.getByRole("cell").last()).toContainText(amount);
  await page.getByTestId("reports-stock-toggle-filters").tap();
  expect((await datedReport(page, "reports-to-date", cutoff)).remainingValue).toBe(102.5);
  await expect(item.getByRole("cell").last()).toHaveText(unavailable);
  const total = report.locator(".trial-balance-row").filter({ hasText: "قيمة المخزون" });
  await expect(total.locator(".trial-row-val")).toHaveText(unavailable);
  await item.getByRole("button").tap();
  const detail = page.getByTestId("stock-item-detail");
  await expect(detail.getByTestId("stock-item-scope-summary")).toBeVisible();
  for (const text of ["قيمة المتبقي", "متوسط التكلفة"]) {
    await expect(detail.locator(".stock-item-spec").filter({ hasText: text }).locator("strong")).toHaveText(unavailable);
  }
  expect(records()).toEqual(before);
});

async function exportInventoryRows(page: Page) {
  await page.getByRole("button", { name: "خيارات حركة المخازن", exact: true }).tap();
  await page.getByTestId("movement-export-excel-btn").tap();
  const menu = page.getByLabel("خيارات التصدير", { exact: true });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    menu.getByRole("button", { name: "تصدير إلى ملف Excel", exact: true }).tap(),
  ]);
  const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
  const workbook = XLSX.readFile((await download.path())!);
  return (name: string) => XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1 });
}

test("movement totals and Excel omit unsupported balances while keeping item rows", async ({ page }) => {
  const before = await home(page);
  await page.getByTestId("home-module-inventory").tap();
  const table = page.getByTestId("inventory-movements-table");
  const item = table.getByRole("row").filter({ hasText: itemName });
  await expect(item).toContainText(amount);
  await page.getByTestId("inventory-toggle-filters").tap();
  await datedReport(page, "inventory-to-date", cutoff);
  await expect(item.getByRole("cell").filter({ hasText: unavailable })).toHaveCount(2);
  await expect(page.getByTestId("inventory-compact-totals")).toContainText(unavailable);
  await page.getByTestId("inventory-toggle-filters").tap();
  await expect(page.getByTestId("inventory-movements-footer")).toContainText(unavailable);
  const rows = await exportInventoryRows(page);
  expect(rows("التقرير")[1].slice(1, 9)).toEqual([itemName, "كجم", 1.025, 0, 0, unavailable, unavailable, "ريال"]);
  expect(rows("الأرصدة")).toHaveLength(1);
  expect(rows("نطاق التقرير")).toContainEqual(["الأرصدة غير المتاحة", "ريال"]);
  expect(records()).toEqual(before);
});

test("invoice profit keeps known sales and suppresses an unproven historical margin", async ({ page }) => {
  const { account } = await post(page, "/accounts", { account: { name: "QA customer عميل", category: "clients", currency: "ريال" } }, 201);
  const item = await opening(page);
  const entryDate = businessToday("Asia/Aden");
  await post(page, "/ledger", { entry: {
    accountId: account.id, accountName: account.name, warehouseId: item.warehouseId, kind: "invoice", invoiceContent: "items",
    entryDate, typeLabel: "فاتورة بيع", payment: "credit", direction: "debit", amount: 200, currency: "ريال",
    lines: [{ inventoryItemId: item.id, itemName, warehouseId: item.warehouseId, unit: "كجم", unitNum: 1,
      quantity: 1, price: 200, discount: 0, total: 200 }],
  } }, 201);
  const before = records();
  expect(before.inventory_items).toEqual([expect.objectContaining({ valuation_minor: 250 })]);
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 25_000 });
  await page.getByTestId("home-nav-reports").tap();
  await page.getByTestId("reports-hub-menu").getByRole("button", { name: "أرباح الفواتير", exact: true }).tap();
  const report = page.getByTestId("report-invoice-profit");
  const cells = report.getByRole("row").filter({ hasText: itemName }).getByRole("cell");
  await expect(cells.last()).toContainText("100");
  await page.getByTestId("reports-stock-toggle-filters").tap();
  const row = await datedReport(page, "reports-to-date", entryDate);
  expect(row.profit).toBe(100);
  await expect(cells.last()).toHaveText(unavailable);
  await expect(cells.nth(2)).toContainText("200");
  await expect(report.locator(".trial-balance-row").filter({ hasText: "إجمالي الأرباح" })).toContainText(unavailable);
  expect(records()).toEqual(before);
});

test("a large stock amount followed by four cents stays exact through the footer and Excel", async ({ page }) => {
  await opening(page, "Z", 100, 450359962737.045);
  for (const name of ["B", "C", "D", "E"]) await opening(page, name, 1, 0.01);
  const before = records();
  expect(before.inventory_items.reduce((sum, row) => sum + Number(row.valuation_minor), 0)).toBe(4503599627370454);
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 25_000 });
  await page.getByTestId("home-module-inventory").tap();
  const table = page.getByTestId("inventory-movements-table");
  await expect(table.locator("tbody .inv-name-col")).toHaveText(["Z", "E", "D", "C", "B"]);
  const footer = page.getByTestId("inventory-movements-footer");
  await expect(footer).toContainText("45,035,996,273,704.54");
  const rows = await exportInventoryRows(page);
  expect(rows("الأرصدة")[1]).toEqual(["ريال", 0, 0, 45035996273704.54]);
  expect(records()).toEqual(before);
});
