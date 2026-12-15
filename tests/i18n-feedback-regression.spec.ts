import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { businessToday, defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

const workspace = "/api/db/workspace/local-erp-workspace";
const database = "test-results/playwright-test.sqlite";
const accountName = "QA 42 عميل";
const details = "TEST-١٢٣";
test.use({ hasTouch: true, viewport: { width: 393, height: 852 }, reducedMotion: "reduce", locale: "en-US" });
test.setTimeout(60_000);

async function post(page: Page, path: string, data: object, status = 201) {
  const response = await page.request.post(workspace + path, { headers: { "X-NASQO-CSRF": "1" }, data });
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

function persistedRecords() {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    const tables = ["ledger_entries", "invoice_lines", "journal_entries", "journal_entry_lines",
      "inventory_items", "accounts", "cashboxes", "issued_document_numbers"];
    return Object.fromEntries(tables.map(name => [name, db.prepare("SELECT * FROM " + name + " ORDER BY 1,2").all()]));
  } finally {
    db.close();
  }
}

async function seed(page: Page, theme: "light" | "dark") {
  await post(page, "/reset", { confirmation: "RESET:local-erp-workspace" }, 200);
  const { bundle } = await post(page, "/setup", {
    companyName: "QA I18N", currency: "ريال", warehouseName: "QA East", cashboxName: "QA Box", bankName: "",
    profile: { ...defaultBusinessProfile(), timezone: "Asia/Aden" }, preferences: { ...defaultUserPreferences(), theme },
  }, 200);
  const { account } = await post(page, "/accounts", { account: { name: accountName, category: "clients", currency: "ريال" } });
  return {
    cashboxId: bundle.cashboxes[0].id,
    entry: {
      accountId: account.id, accountName: account.name, warehouseId: bundle.warehouses[0].id,
      entryDate: businessToday("Asia/Aden"), currency: "ريال", details,
    },
  };
}

async function home(page: Page) {
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 25_000 });
  await expect(page.getByTestId("dashboard-screen")).toHaveCSS("direction", "rtl");
}

test.beforeEach(async ({ page, baseURL }) => {
  const port = process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174";
  expect(port).toMatch(/^\d+$/);
  expect(baseURL).toBe("http://127.0.0.1:" + port);
  const status = await page.request.get("/api/db/status");
  expect(status.status()).toBe(200);
  expect((await status.json()).dbName).toBe(database);
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
});

test.afterEach(async ({ page }, info) => {
  await page.screenshot({ path: info.outputPath("i18n.png") });
  expect((await page.pageErrors()).map(error => error.message)).toEqual([]);
});

test("posted receipt deletion preserves exact SQLite rejection, form and journal", async ({ page }) => {
  const { entry, cashboxId } = await seed(page, "dark");
  const result = await post(page, "/ledger", { entry: {
    ...entry, kind: "voucher", typeLabel: "سند قبض", cashboxId, payment: "cash", direction: "credit", amount: 1234.56,
  } });
  await home(page);
  await page.getByTestId("home-recent").getByRole("button").filter({ hasText: accountName }).tap();
  const modal = page.getByTestId("transaction-modal");
  const remove = modal.getByRole("button", { name: "حذف السند إلى السلة" });
  await expect(remove).toBeEnabled();
  const before = persistedRecords();
  expect(before.journal_entries).toEqual([expect.objectContaining({ total_debit_minor: 123456, total_credit_minor: 123456 })]);
  const path = workspace + "/ledger/" + result.entry.id + "/deleted";
  const requests: unknown[] = [];
  page.on("request", request => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname === path) requests.push(request.postDataJSON());
  });
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === "PATCH"),
    remove.tap(),
  ]);
  expect(response.status()).toBe(400);
  const { error } = await response.json();
  expect(error).toContain("القيد العكسي");
  expect(persistedRecords()).toEqual(before);
  await expect(modal.getByRole("alert")).toHaveText(error);
  await expect(modal.getByTestId("transaction-amount")).toHaveValue("1234.56");
  await expect(modal.locator("#new-transaction-note")).toHaveValue(details);
  await expect(remove).toBeEnabled();
  expect(await page.locator(".app-toast").count()).toBe(0);
  expect(requests).toEqual([{ deleted: true }]);
  expect(persistedRecords()).toEqual(before);
});

test("a mixed-language provider rejection stays private and retains the Arabic decimal draft", async ({ page }) => {
  await seed(page, "light");
  await home(page);
  await page.getByTestId("home-action-receipt").tap();
  const modal = page.getByTestId("transaction-modal");
  await modal.getByTestId("transaction-account-trigger").tap();
  await modal.getByTestId("transaction-account-search").fill(accountName);
  await modal.getByTestId("transaction-account-list").getByRole("option").filter({ hasText: accountName }).tap();
  const amount = modal.getByTestId("transaction-amount");
  await amount.fill("١٬٢٣٤٫٥٦");
  const before = persistedRecords();
  let attempts = 0;
  await page.route("**" + workspace + "/ledger", async route => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    await route.fulfill({ status: 503, json: { error: "تعذر الحفظ: UNIQUE constraint failed: PRIVATE_SENTINEL" } });
  });
  await modal.getByRole("button", { name: "حفظ", exact: true }).tap();
  const alert = modal.getByRole("alert");
  await expect(alert).toBeVisible();
  expect(attempts).toBe(1);
  expect(persistedRecords()).toEqual(before);
  await expect(amount).toHaveValue("١٬٢٣٤٫٥٦");
  expect(await alert.textContent()).toMatch(/[ء-ي]/);
  expect(await alert.textContent()).not.toMatch(/UNIQUE|constraint|PRIVATE_SENTINEL/);
  expect(await page.locator(".app-toast").count()).toBe(0);
});

test("RTL invoice preview isolates dates, names and financial tokens without rounding stock to cents", async ({ page }) => {
  const { entry } = await seed(page, "light");
  const itemName = "QA-ABC-٠١";
  await post(page, "/ledger", { entry: {
    ...entry, typeLabel: "فاتورة بيع", kind: "invoice", invoiceContent: "free", payment: "credit", direction: "debit",
    amount: 102.5, lines: [{ lineKind: "free", itemName, quantity: 1.025, price: 100, unit: "كجم", total: 102.5 }],
  } });
  const before = persistedRecords();
  expect(before.invoice_lines).toEqual([expect.objectContaining({ quantity: 1.025, price: 100, total: 102.5 })]);
  expect(before.journal_entries).toEqual([expect.objectContaining({ total_debit_minor: 10250, total_credit_minor: 10250 })]);
  await home(page);
  await page.getByTestId("home-recent").getByRole("button").filter({ hasText: accountName }).tap();
  const preview = page.getByTestId("cash-invoice-document");
  await expect(preview).toBeVisible();
  await expect(preview.getByTestId("cash-invoice-grand-total")).toHaveText("102.5");
  await expect(preview.getByTestId("cash-invoice-quantity-total")).toHaveText("1.025");
  await expect(preview.locator('time[dir="ltr"][data-financial-bidi="iso-date"]')).toHaveText(entry.entryDate);
  await expect(preview.locator('bdi[dir="auto"]').filter({ hasText: accountName })).toHaveText(accountName);
  await expect(preview.locator('tbody bdi[dir="ltr"]')).toHaveText(["100", "1.025", "102.5"]);
  await expect(preview.locator('tbody bdi[dir="auto"]').filter({ hasText: itemName })).toHaveText(itemName);
  for (const width of [320, 360, 393, 412, 427, 768]) {
    await page.setViewportSize({ width, height: 852 });
    await expect(preview.getByTestId("cash-invoice-quantity-total")).toHaveCSS("direction", "ltr");
    expect(await preview.innerText()).not.toMatch(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
  }
  expect(persistedRecords()).toEqual(before);
});

test("remaining stock and drill-down both retain thousandths beside two-place values", async ({ page }) => {
  const { entry } = await seed(page, "dark");
  const name = "QA ١٢٣ دقيق";
  await post(page, "/inventory", { item: { warehouseId: entry.warehouseId, name, quantity: 1.025, avgCost: 100, unit: "كجم" } });
  const before = persistedRecords();
  expect(before.inventory_items).toEqual([expect.objectContaining({ quantity: 1.025, valuation_minor: 10250 })]);
  await home(page);
  await page.getByTestId("home-module-reports").tap();
  await page.getByTestId("reports-hub-menu").getByRole("button", { name: "المخزون المتبقي", exact: true }).tap();
  const report = page.getByTestId("report-stock-remaining");
  const item = report.getByRole("row").filter({ hasText: name });
  await expect(item.getByRole("cell").nth(4)).toContainText("102.5");
  await expect(item.getByRole("cell").nth(3)).toHaveText("1.025");
  await expect(report.locator(".trial-balance-rows")).toContainText("1.025");
  await item.getByRole("button").tap();
  await expect(page.getByTestId("stock-item-detail").locator(".stock-item-hero-qty")).toContainText("1.025");
  expect(persistedRecords()).toEqual(before);
});
