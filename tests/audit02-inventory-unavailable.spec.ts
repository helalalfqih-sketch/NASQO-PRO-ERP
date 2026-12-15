import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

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
    return Object.fromEntries(["inventory_items", "ledger_entries", "journal_entries", "journal_entry_lines"]
      .map(table => [table, db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all()]));
  } finally {
    db.close();
  }
}

test.beforeEach(async ({ page, baseURL }) => {
  const port = process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174";
  expect(port).toMatch(/^\d+$/);
  expect(baseURL).toBe("http://127.0.0.1:" + port);
  const status = await page.request.get("/api/db/status");
  expect(status.status()).toBe(200);
  expect((await status.json()).dbName).toBe(database);
  const post = async (path: string, data: object, status = 200) => {
    const response = await page.request.post(workspace + path, { headers: { "X-NASQO-CSRF": "1" }, data });
    expect(response.status(), await response.text()).toBe(status);
    return response.json();
  };
  await post("/reset", { confirmation: "RESET:local-erp-workspace" });
  const { bundle } = await post("/setup", {
    companyName: "QA Reports", currency: "ريال", warehouseName: "QA East", cashboxName: "QA Box", bankName: "",
    profile: { ...defaultBusinessProfile(), timezone: "Asia/Aden" }, preferences: defaultUserPreferences(),
  });
  // The opening is journalled in SQLite. Its count is not an invoice in the client ledger.
  await post("/inventory", { item: {
    warehouseId: bundle.warehouses[0].id, name: itemName, quantity: 1.025, avgCost: 100, unit: "كجم",
  } }, 201);
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
});

async function home(page: Page, projection: "complete" | "missing-history" | "rejected-value" = "complete") {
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
