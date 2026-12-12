import { createRequire } from "node:module";
import { test, expect, type Page } from "@playwright/test";
import { businessToday, defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const cashName = "QA Copper";
const otherName = "QA Indigo";

test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, deviceScaleFactor: 1 });
test.setTimeout(60_000);

async function openDashboard(page: Page) {
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 30_000 });
  await expect(page.getByTestId("dashboard-screen")).toBeVisible();
}

async function openCash(page: Page) {
  await openPurchases(page);
  await page.getByRole("button", { name: "فتح كشف " + cashName, exact: true }).tap();
  await expect(page.getByTestId("cash-statement-screen")).toBeVisible();
  const rows = page.locator(".cash-statement-row");
  await expect(rows).toHaveCount(2);
  return rows;
}

async function post(page: Page, path: string, data: object, expected = 201) {
  const response = await page.request.post(ws + path, { headers, data });
  expect(response.status(), path + " " + (await response.text()).slice(0, 240)).toBe(expected);
  return response.json();
}

async function workspace(page: Page) {
  const response = await page.request.get(ws);
  expect(response.status()).toBe(200);
  return response.json();
}

async function openPurchases(page: Page) {
  await openDashboard(page);
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
}

test.afterEach(async ({ page }) => {
  expect((await page.pageErrors()).map(error => error.message)).toEqual([]);
});

test.describe("Operational Web SQLite", () => {
  test.beforeEach(async ({ page, baseURL }) => {
    // Require the configured Playwright loopback address and its dedicated SQLite path before any write.
    const port = process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174";
    expect(port).toMatch(/^\d+$/);
    expect(baseURL).toBe("http://127.0.0.1:" + port);
    const status = await page.request.get("/api/db/status");
    expect(status.status()).toBe(200);
    expect((await status.json()).dbName).toBe("test-results/playwright-test.sqlite");
    await post(page, "/reset", { confirmation: "RESET:local-erp-workspace" }, 200);
    await post(page, "/setup", {
      companyName: "QA Shop", currency: "ريال", warehouseName: "QA North",
      cashboxName: "QA Box", bankName: "", profile: defaultBusinessProfile(), preferences: defaultUserPreferences(),
    }, 200);
    const { account } = await post(page, "/accounts", { account: {
      name: cashName, category: "purchases", isCashAccount: true, currency: "ريال",
    } });
    expect(account.isCashAccount).toBe(true);
    await post(page, "/accounts", { account: { name: otherName, category: "shop", currency: "ريال" } });
    // Setup scopes Home to the selected warehouse. Free invoices do not inherit that ID.
    const setup = await workspace(page);
    const warehouseId = setup.workspace.userPreferences.defaultWarehouseId;
    expect(warehouseId).toBeTruthy();
    expect(setup.warehouses).toContainEqual(expect.objectContaining({ id: warehouseId, name: "QA North" }));
    for (const [itemName, quantity] of [["FLOW-COPPER", 3], ["FLOW-BRASS", 4]] as const) {
      await post(page, "/ledger", { entry: {
        warehouseId, accountId: account.id, accountName: account.name, kind: "invoice", invoiceContent: "free",
        payment: "cash", direction: "credit", currency: "ريال", details: itemName,
        amount: quantity * 25, entryDate: businessToday("Asia/Aden"),
        lines: [{ lineKind: "free", itemName, quantity, price: 25, unit: "حبة", total: quantity * 25 }],
      } });
    }
  });

  test("OP-01 responsive dashboard and real drawer create a warehouse visible after reload", async ({ page }) => {
    await openDashboard(page);
    const screen = page.getByTestId("device-screen");
    for (const width of [393, 412]) {
      await page.setViewportSize({ width, height: 852 });
      await expect.poll(async () => (await screen.boundingBox())?.width).toBe(width);
      await expect(page.getByTestId("home-kpis").getByRole("button")).toHaveCount(4);
      await expect(page.locator('[data-testid^="home-action-"]')).toHaveCount(5);
      await expect(page.getByTestId("home-kpi-purchases")).toContainText("175");
      await expect(page.getByTestId("home-modules").getByRole("button")).toHaveCount(8);
    }
    const openWarehouses = async () => {
      await page.getByLabel("فتح القائمة", { exact: true }).tap();
      const drawer = page.getByLabel("قائمة نسقو", { exact: true });
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "المخازن", exact: true }).tap();
      await expect(page.getByTestId("warehouses-screen")).toContainText("QA North");
    };
    await openWarehouses();
    await page.getByRole("button", { name: "إضافة مخزن", exact: true }).tap();
    const form = page.getByTestId("warehouse-modal");
    await form.getByLabel("اسم المخزن", { exact: true }).fill("QA South");
    await form.getByRole("button", { name: "حفظ", exact: true }).tap();
    await expect(form).toBeHidden();
    await expect(page.getByTestId("warehouses-screen")).toContainText("QA South");
    await openDashboard(page);
    await openWarehouses();
    await expect(page.getByTestId("warehouses-screen").locator(".warehouse-card").filter({ hasText: "QA South" })).toHaveCount(1);
  });

  test("OP-02 cash statement switches currencies without inventing conversion and searches stored metadata", async ({ page }) => {
    const rows = await openCash(page);
    const trigger = page.getByTestId("cash-currency-trigger");
    const menu = page.getByTestId("cash-currency-menu");
    for (const [currency, expected] of [["دولار", 0], ["ريال", 2]] as const) {
      await trigger.tap();
      await menu.getByRole("option", { name: currency, exact: true }).tap();
      await expect(trigger).toHaveText(currency);
      await expect(rows).toHaveCount(expected);
    }
    await trigger.tap();
    await menu.getByRole("option", { name: "مصارفة الكل بعملة ريال", exact: true }).tap();
    await expect(menu).toBeHidden();
    await expect(trigger).toHaveText("ريال");
    await page.getByRole("button", { name: "بحث", exact: true }).tap();
    const search = page.getByTestId("cash-search-menu");
    const modes = ["الكل", "الرقم", "البيان", "رقم المستند", "اسم المرسل", "اسم المستلم", "اسم الشركة", "المبلغ عليه", "المبلغ له"];
    await expect(search.getByRole("menuitem")).toHaveText(modes.map(mode => "البحث بواسطة " + mode));
    await search.getByRole("menuitem", { name: "البحث بواسطة البيان", exact: true }).tap();
    const input = page.getByTestId("cash-search-input");
    await input.fill("COPPER");
    await input.press("Enter");
    await expect(input).not.toBeFocused();
    await expect(rows).toHaveCount(1);
    await expect(rows.locator(".cash-statement-amount")).toHaveText("75");
    await expect(rows.locator(".cash-statement-balance")).toHaveText("0");
    await page.getByTestId("cash-search-clear").tap();
    await expect(rows).toHaveCount(2);
  });

  test("OP-03 invoice preview reads the selected invoice lines and preserves totals through zoom", async ({ page }) => {
    const rows = await openCash(page);
    await rows.filter({ hasText: "FLOW-COPPER" }).locator(".cash-statement-pdf").tap();
    const doc = page.getByTestId("cash-invoice-document");
    await expect(doc).toContainText("FLOW-COPPER");
    await expect(doc).not.toContainText("FLOW-BRASS");
    await expect(page.getByTestId("cash-invoice-quantity-total")).toHaveText("3");
    await expect(page.getByTestId("cash-invoice-grand-total")).toHaveText("75");
    await page.getByTestId("cash-invoice-actual-size").tap();
    await expect(page.getByTestId("cash-invoice-zoom-value")).toHaveText("100%");
    const pan = page.getByTestId("cash-invoice-pan");
    await expect.poll(() => pan.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    await page.getByTestId("cash-invoice-reset").tap();
    await expect.poll(() => pan.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("cash-invoice-grand-total")).toHaveText("75");
  });

  test("OP-04 journal picker search and swap reject zero without persisting an entry", async ({ page }) => {
    const snapshot = async () => (await workspace(page)).ledger;
    const before = await snapshot();
    expect(before).toHaveLength(2);
    await openDashboard(page);
    await page.getByTestId("home-action-journal").tap();
    const form = page.getByTestId("simple-entry-screen");
    await expect(form).toBeVisible();
    for (const [side, name] of [["from", otherName], ["to", cashName]]) {
      await form.getByTestId("simple-entry-" + side + "-account").tap();
      await page.getByTestId("simple-entry-" + side + "-search").fill(name);
      await page.getByRole("option").filter({ hasText: name }).tap();
    }
    await form.getByTestId("simple-entry-swap").tap();
    await expect(form.getByTestId("simple-entry-from-account")).toContainText(cashName);
    await expect(form.getByTestId("simple-entry-to-account")).toContainText(otherName);
    await form.getByTestId("simple-entry-amount").fill("٠");
    await form.getByTestId("simple-entry-save").tap();
    await expect(form.getByRole("alert")).toContainText("أدخل مبلغًا أكبر من صفر");
    expect(await snapshot()).toEqual(before);
  });

  test("OP-05 quick sheet launches an invoice and the searchable account picker selects only the requested row", async ({ page }) => {
    const before = await workspace(page);
    await openDashboard(page);
    await page.getByTestId("home-nav-center-fab").tap();
    const quick = page.getByTestId("home-quick-sheet");
    await expect(quick).toBeVisible();
    for (const action of ["transfer", "barcode", "invoice", "voucher"]) {
      await expect(quick.getByTestId("home-quick-" + action)).toBeInViewport();
    }
    await quick.getByTestId("home-quick-invoice").tap();
    await expect(quick).toBeHidden();
    const invoice = page.getByTestId("invoice-modal");
    await expect(invoice).toBeVisible();
    const picker = invoice.getByTestId("invoice-account-trigger");
    await picker.tap();
    const search = page.getByTestId("invoice-account-search");
    const options = page.getByTestId("invoice-account-list").getByRole("option");
    await search.fill("QA missing account");
    await expect(options).toHaveCount(0);
    await search.fill(otherName);
    await expect(options).toHaveText([/QA Indigo/]);
    await options.tap();
    await expect(picker).toContainText(otherName);
    await expect(search).toBeHidden();
    expect((await workspace(page)).ledger).toEqual(before.ledger);
  });

  test("OP-06 purchases create menu saves the selected opening amount, currency and side exactly once", async ({ page }) => {
    await openPurchases(page);
    await page.getByRole("button", { name: "إضافة مورد أو عملية", exact: true }).tap();
    const menu = page.getByTestId("purchase-create-menu");
    await expect(menu.getByRole("menuitem")).toHaveText([
      "حساب جديد", "سند جديد", "حوالة جديدة", "فاتورة جديدة", "قيد بسيط", "صرف عملات", "عرض سعر", "طلبية جديدة",
    ]);
    await menu.getByRole("menuitem", { name: "حساب جديد", exact: true }).tap();
    const form = page.getByTestId("account-form-extended");
    const name = "QA Amber";
    await form.getByLabel("اسم الحساب", { exact: true }).fill(name);
    const toggle = form.getByTestId("opening-balance-toggle");
    await expect(toggle).not.toBeChecked();
    await expect(form.getByTestId("opening-balance-fields")).toBeHidden();
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await form.getByTestId("opening-balance-amount").fill("١٢٥٠");
    await expect(form.getByLabel("عملة الرصيد الافتتاحي")).toHaveValue("ريال");
    await form.getByRole("radio", { name: "له", exact: true }).tap();
    await form.getByRole("button", { name: "حفظ", exact: true }).tap();
    await expect(form).toBeHidden();
    await openPurchases(page);
    await expect(page.getByRole("button", { name: "فتح كشف " + name, exact: true })).toBeVisible();
    const saved = await workspace(page);
    expect(saved.accounts.filter((a: { name: string }) => a.name === name)).toEqual([
      expect.objectContaining({ category: "purchases", currency: "ريال", openingDirection: "credit", openingBalance: 1250 }),
    ]);
  });

  test("OP-07 credit statement isolates a posted supplier purchase from settled cash rows", async ({ page }) => {
    const name = "QA Violet";
    const { account } = await post(page, "/accounts", { account: {
      name, category: "purchases", currency: "ريال", isCashAccount: false,
    } });
    await post(page, "/ledger", { entry: {
      accountId: account.id, accountName: name, kind: "invoice", invoiceContent: "free",
      payment: "credit", direction: "credit", amount: 42, currency: "ريال",
      entryDate: businessToday("Asia/Aden"), details: "FLOW-VIOLET",
    } });
    await openPurchases(page);
    await page.getByRole("button", { name: "فتح كشف " + name, exact: true }).tap();
    await expect(page.getByTestId("cash-statement-screen")).toHaveCount(0);
    const rows = page.getByTestId("supplier-screen").locator(".transaction-card");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("FLOW-VIOLET");
    await expect(rows.locator(".transaction-amount")).toHaveText("42");
    await expect(rows.locator(".transaction-balance")).toHaveText("42");
    const cash = await openCash(page);
    await expect(cash.filter({ hasText: "FLOW-VIOLET" })).toHaveCount(0);
    await expect(cash.locator(".cash-statement-balance")).toHaveText(["0", "0"]);
  });

  test("OP-08 supplier actions bind a new purchase to the selected vendor without posting", async ({ page }) => {
    const before = await workspace(page);
    await openPurchases(page);
    await page.getByRole("button", { name: "عمليات " + cashName, exact: true }).tap();
    const menu = page.getByTestId("vendor-operations-menu");
    await expect(menu.getByRole("menuitem")).toHaveText([
      "فاتورة جديدة", "مردود جديد", "سند جديد", "حوالة جديدة", "قيد بسيط", "صرف عملات", "عرض سعر", "طلبية جديدة",
    ]);
    await menu.getByRole("menuitem", { name: "فاتورة جديدة", exact: true }).tap();
    const invoice = page.getByTestId("invoice-modal");
    await expect(invoice.getByTestId("invoice-account-trigger")).toContainText(cashName);
    await expect(invoice.getByRole("radio", { name: "فاتورة شراء", exact: true })).toBeChecked();
    expect((await workspace(page)).ledger).toEqual(before.ledger);
  });

  test("OP-09 purchases Excel contains the committed supplier and excludes other categories", async ({ page }) => {
    await openPurchases(page);
    await page.getByRole("button", { name: "تصدير المشتريات", exact: true }).tap();
    const menu = page.getByTestId("export-menu");
    await expect(menu.getByRole("button").filter({ hasText: /\S/ })).toHaveText([
      "طباعة / حفظ PDF", "مشاركة ملخص الرصيد", "تصدير إلى ملف Excel", "استيراد الحسابات من ملف",
    ]);
    const downloadPromise = page.waitForEvent("download");
    await menu.getByRole("button", { name: "تصدير إلى ملف Excel", exact: true }).tap();
    const download = await downloadPromise;
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
    const book = XLSX.readFile((await download.path())!);
    const rows = book.SheetNames.flatMap(sheet =>
      XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], { header: 1 }));
    const vendorRows = rows.filter(row => row.includes(cashName));
    expect(vendorRows).toHaveLength(1);
    expect(vendorRows[0]).toContain("ريال");
    expect(rows.some(row => row.includes(otherName))).toBe(false);
  });

  test("OP-10 navigation drawer scrolls to its last action and database settings cancel backup safely", async ({ page }) => {
    const before = await workspace(page);
    await openDashboard(page);
    await page.getByLabel("فتح القائمة", { exact: true }).tap();
    const drawer = page.getByLabel("قائمة نسقو", { exact: true });
    await expect(drawer).toContainText("QA Shop");
    const logout = drawer.getByRole("button", { name: "تسجيل الخروج", exact: true });
    await logout.scrollIntoViewIfNeeded();
    await expect(logout).toBeInViewport();
    await drawer.getByRole("button", { name: "الإعدادات", exact: true }).tap();
    const database = page.getByTestId("settings-tab-database");
    await database.tap();
    await expect(database).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("settings-restore-backup-btn")).toBeEnabled();
    await page.getByTestId("settings-backup-modal-btn").tap();
    const modal = page.getByTestId("backup-name-modal");
    await modal.getByTestId("backup-name-input").fill("QA snapshot");
    await expect(modal.getByTestId("backup-save-local-btn")).toBeEnabled();
    await modal.getByRole("button", { name: "إغلاق", exact: true }).tap();
    await expect(modal).toBeHidden();
    const after = await workspace(page);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.accounts).toEqual(before.accounts);
  });
});

test("OP-11 native input remains above the footer edge across compact and restored visual heights", async ({ page }) => {
  await page.goto("/tests/runtime-fixture.html?fixture=keyboard");
  const field = page.getByLabel("Message");
  await field.tap();
  await field.fill("Draft message");
  await expect(field).toBeFocused();
  for (const [width, height] of [[393, 852], [360, 510], [360, 800]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.getByTestId("device-screen").evaluate(el =>
      [el.clientWidth, el.clientHeight])).toEqual([width, height]);
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(field).toHaveValue("Draft message");
    await expect.poll(() => page.getByTestId("flow-fixed-footer").evaluate(footer => {
      const composer = footer.querySelector("input")!.getBoundingClientRect();
      const box = footer.getBoundingClientRect();
      return composer.top >= box.top && composer.bottom <= box.bottom && Math.abs(innerHeight - box.bottom) <= 1;
    })).toBe(true);
  }
  await field.press("Tab");
  await expect(field).not.toBeFocused();
  await expect(field).toHaveValue("Draft message");
});

test("OP-12 FlowStack dismisses focus and exposes one active screen through four native touch levels", async ({ page }) => {
  await page.goto("/tests/runtime-fixture.html?fixture=flow");
  const input = page.getByLabel("Flow message");
  await input.tap();
  await expect(input).toBeFocused();
  const active = page.getByTestId("flow-current");
  const titles = ["Flow root", "Screen stacking works", "Nested view level 3", "Nested view level 4"];
  for (const level of [2, 3, 4]) {
    await active.getByRole("button", { name: "Push level " + level }).tap();
    await expect(active.getByRole("heading")).toHaveText([titles[level - 1]]);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
    await expect(page.getByTestId("flow-fixed-header")).toBeInViewport({ ratio: 1 });
  }
  for (const [label, level] of [["Done", 3], ["‹ Back", 2], ["Done", 1]] as const) {
    await page.getByRole("button", { name: label, exact: true }).tap();
    await expect(active.getByRole("heading")).toHaveText([titles[level - 1]]);
  }
  await expect(input).toBeVisible();
  await expect(input).not.toBeFocused();
});
