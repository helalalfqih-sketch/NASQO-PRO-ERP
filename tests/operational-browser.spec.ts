import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Locator } from "@playwright/test";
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
    await expect(trigger).toHaveText("مصارفة الكل بعملة ريال");
    await expect(rows).toHaveCount(2);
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

const sqlitePath = "test-results/playwright-test.sqlite";
const clientName = "QA Cedar";

function readFinancialState() {
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    const tables = ["ledger_entries", "invoice_lines", "journal_entries", "journal_entry_lines",
      "inventory_items", "accounts", "cashboxes", "issued_document_numbers"] as const;
    return Object.fromEntries(tables.map(table => [
      table, db.prepare("SELECT * FROM " + table + " ORDER BY 1,2").all(),
    ]));
  } finally {
    db.close();
  }
}

function ledgerRequests(page: Page) {
  const writes: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method()) && path.startsWith(ws + "/ledger")) {
      writes.push(request.method() + " " + path);
    }
  });
  return writes;
}

async function submitLedger(page: Page, button: Locator, status: number) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === ws + "/ledger"),
    button.tap(),
  ]);
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

async function openReceipt(page: Page) {
  await openDashboard(page);
  await page.getByTestId("home-action-receipt").tap();
  const modal = page.getByTestId("transaction-modal");
  await expect(modal.getByRole("radio", { name: "له", exact: true })).toBeChecked();
  await expect(modal.getByRole("radio", { name: "نقدية", exact: true })).toBeChecked();
  await modal.getByTestId("transaction-account-trigger").tap();
  await modal.getByTestId("transaction-account-search").fill(clientName);
  await modal.getByTestId("transaction-account-list").getByRole("option").filter({ hasText: clientName }).tap();
  await expect(modal.getByTestId("transaction-account-trigger")).toContainText(clientName);
  await expect(modal.getByLabel("صندوق النقد", { exact: true })).not.toHaveValue("");
  await modal.locator("#new-transaction-note").fill("QA receipt");
  return {
    modal, amount: modal.getByTestId("transaction-amount"), error: modal.getByTestId("transaction-amount-error"),
    save: modal.getByRole("button", { name: "حفظ", exact: true }),
  };
}

async function checkReceiptError(page: Page, form: Awaited<ReturnType<typeof openReceipt>>, raw: string) {
  await expect(form.error).toBeVisible();
  await expect(form.error).toContainText(/[ء-ي]/);
  await expect(form.modal.getByRole("alert")).toHaveCount(1);
  await expect(form.amount).toHaveValue(raw);
  // Sample immediately while the inline error is shown. Do not wait for a duplicate toast to expire.
  expect(await page.locator(".app-toast").count()).toBe(0);
  await expect(form.save).toBeEnabled();
  await expect(form.save).toBeInViewport({ ratio: 1 });
  await expect.poll(() => form.save.evaluate(button => {
    const r = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
}

test.describe("Financial controls and first rendered frames", () => {
  test.use({ viewport: { width: 427, height: 952 }, locale: "ar-YE", timezoneId: "Asia/Aden" });

  test.beforeEach(async ({ page, baseURL }) => {
    const port = process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174";
    expect(port).toMatch(/^\d+$/);
    expect(baseURL).toBe("http://127.0.0.1:" + port);
    const status = await page.request.get("/api/db/status");
    expect(status.status()).toBe(200);
    expect((await status.json()).dbName).toBe(sqlitePath);
    await post(page, "/reset", { confirmation: "RESET:local-erp-workspace" }, 200);
    await post(page, "/setup", {
      companyName: "QA validation", currency: "ريال", warehouseName: "QA East", cashboxName: "QA Box", bankName: "",
      profile: { ...defaultBusinessProfile(), taxRateBps: 500, timezone: "Asia/Aden" },
      preferences: { ...defaultUserPreferences(), theme: "dark" },
    }, 200);
    await post(page, "/accounts", { account: { name: clientName, category: "clients", currency: "ريال" } });
  });

  test("OP-13 malformed receipt inputs never post and an Arabic decimal produces one balanced voucher", async ({ page }) => {
    const form = await openReceipt(page);
    const before = readFinancialState();
    const writes = ledgerRequests(page);
    for (const raw of ["1,2", "١٬٢", "0.001", "٠", "-٣"]) {
      await form.amount.fill(raw);
      await expect(form.error).toBeHidden();
      await form.save.tap();
      await checkReceiptError(page, form, raw);
      await expect(form.amount).toHaveAttribute("aria-invalid", "true");
      await expect(form.amount).toBeFocused();
      expect(writes).toEqual([]);
      expect(readFinancialState()).toEqual(before);
    }
    await form.amount.fill("١٬٢٣٤٫٥٦");
    await expect(form.error).toBeHidden();
    const { entry } = await submitLedger(page, form.save, 201);
    await expect(form.modal).toBeHidden();
    expect(writes).toEqual(["POST " + ws + "/ledger"]);
    expect(entry).toMatchObject({ amount: 1234.56, direction: "credit", payment: "cash", kind: "voucher" });
    const after = readFinancialState();
    expect(after.ledger_entries).toEqual([expect.objectContaining({
      id: entry.id, amount: 1234.56, posting_status: "posted", account_name: clientName,
    })]);
    expect(after.journal_entries).toEqual([expect.objectContaining({
      source_ledger_id: entry.id, total_debit_minor: 123456, total_credit_minor: 123456,
    })]);
    expect(after.journal_entry_lines).toHaveLength(2);
    await openDashboard(page);
    expect(readFinancialState()).toEqual(after);
  });

  test("OP-21 receipts and simple entries require an explicit foreign rate before both journal legs post", async ({ page }) => {
    test.setTimeout(100_000);
    const currency = "دولار";
    const names = ["QA Foreign Alpha", "QA Foreign Beta"];
    await post(page, "/currencies", { currency: { name: currency, ratePrimary: 6, rateSecondary: 7 } });
    for (const name of names) {
      await post(page, "/accounts", { account: { name, category: "clients", currency } });
    }
    const { cashbox } = await post(page, "/cashboxes", { payload: { name: "QA Foreign Box", currencyCode: currency } }, 200);

    for (const kind of ["voucher", "simple-entry"]) {
      const voucher = kind === "voucher";
      await openDashboard(page);
      await page.getByTestId(voucher ? "home-action-receipt" : "home-action-journal").tap();
      const form = page.getByTestId(voucher ? "transaction-modal" : "simple-entry-screen");
      const rate = form.getByLabel("سعر صرف المستند", { exact: true });
      const selector = form.getByLabel(voucher ? "عملة السند" : "عملة القيد", { exact: true });
      await expect(rate).toHaveCount(0);
      await selector.selectOption(currency);
      await expect(rate).toHaveValue("");
      await rate.fill("99");
      await selector.selectOption("ريال");
      await expect(rate).toHaveCount(0);
      await selector.selectOption(currency);
      await expect(rate).toHaveValue("");

      if (voucher) {
        await form.getByTestId("transaction-account-trigger").tap();
        await form.getByTestId("transaction-account-search").fill(names[0]);
        await form.getByTestId("transaction-account-list").getByRole("option").filter({ hasText: names[0] }).tap();
        await form.getByLabel("صندوق النقد", { exact: true }).selectOption(String(cashbox.id));
      } else {
        for (const [side, name] of [["from", names[0]], ["to", names[1]]]) {
          await form.getByTestId("simple-entry-" + side + "-account").tap();
          await page.getByTestId("simple-entry-" + side + "-search").fill(name);
          await page.getByRole("option").filter({ hasText: name }).tap();
        }
      }
      const amount = form.getByTestId(voucher ? "transaction-amount" : "simple-entry-amount");
      const save = voucher ? form.getByRole("button", { name: "حفظ", exact: true }) : form.getByTestId("simple-entry-save");
      await amount.fill("٢٠");
      const before = readFinancialState();
      const writes = ledgerRequests(page);
      for (const bad of ["", "٠", "-2", "1,2", "0.00001"]) {
        await rate.fill(bad);
        await save.tap();
        await expect(form.getByRole("alert")).toContainText("سعر صرف");
        await expect(rate).toHaveValue(bad);
        await expect(amount).toHaveValue("٢٠");
        expect(writes).toEqual([]);
        expect(readFinancialState()).toEqual(before);
      }
      const expectedRate = voucher ? 3.75 : 1;
      await rate.fill(voucher ? "٣٫٧٥" : "1");
      const { entry } = await submitLedger(page, save, 201);
      await expect(form).toBeHidden();
      expect(writes).toEqual(["POST " + ws + "/ledger"]);
      expect(entry).toMatchObject({ currency, amount: 20, kind, exchangeRate: expectedRate });
      const after = readFinancialState();
      expect(after.ledger_entries).toHaveLength(before.ledger_entries.length + 1);
      expect(after.ledger_entries).toContainEqual(expect.objectContaining({ id: entry.id, exchange_rate: expectedRate, currency }));
      expect(after.journal_entries).toHaveLength(before.journal_entries.length + 1);
      expect(after.journal_entries).toContainEqual(expect.objectContaining({
        source_ledger_id: entry.id, currency, exchange_rate: expectedRate, total_debit_minor: 2000, total_credit_minor: 2000,
      }));
      expect(after.journal_entry_lines).toHaveLength(before.journal_entry_lines.length + 2);
      await openDashboard(page);
      expect(readFinancialState()).toEqual(after);
    }
  });

  test("OP-14 a closed-period receipt reaches the server, preserves data and shows one readable inline failure", async ({ page }) => {
    const today = businessToday("Asia/Aden");
    const lock = await page.request.put(ws + "/fiscal-lock", { headers, data: { closedUntilDate: today } });
    expect(lock.status()).toBe(200);
    expect((await lock.json()).workspace.closedUntilDate).toBe(today);
    const form = await openReceipt(page);
    const writes = ledgerRequests(page);
    const before = readFinancialState();
    await form.amount.fill("١٢٥");
    const response = await submitLedger(page, form.save, 400);
    expect(response.error).toContain("مغلقة");
    await checkReceiptError(page, form, "١٢٥");
    await expect(form.error).toContainText("مغلقة");
    await expect(form.error.locator('bdi[dir="ltr"]')).toHaveText([today, today]);
    await expect(form.modal.locator("#new-transaction-note")).toHaveValue("QA receipt");
    // Simulate the resized viewport after rejection without scrolling Save into view.
    await form.amount.focus();
    for (const [width, height] of [[393, 546], [320, 402], [427, 952]]) {
      await page.setViewportSize({ width, height });
      await expect(form.amount).toBeFocused();
      await expect(form.amount).toBeInViewport({ ratio: 1 });
      await checkReceiptError(page, form, "١٢٥");
    }
    expect(writes).toEqual(["POST " + ws + "/ledger"]);
    expect(readFinancialState()).toEqual(before);
    expect((await workspace(page)).workspace.closedUntilDate).toBe(today);
  });

  test("OP-15 invalid invoice quantity, discount, tax and FX retain the draft, then one corrected sale posts", async ({ page }) => {
    test.setTimeout(100_000);
    const warehouseId = (await workspace(page)).workspace.userPreferences.defaultWarehouseId;
    const { item } = await post(page, "/inventory", { item: {
      name: "QA stock", warehouseId, quantity: 10, avgCost: 100, unit: "حبة",
    } });
    await openDashboard(page);
    await page.getByTestId("home-action-sale").tap();
    const invoice = page.getByTestId("invoice-modal");
    await invoice.getByLabel("آجل", { exact: true }).check();
    await invoice.getByTestId("invoice-account-trigger").tap();
    await invoice.getByTestId("invoice-account-search").fill(clientName);
    await invoice.getByTestId("invoice-account-list").getByRole("option").filter({ hasText: clientName }).tap();
    await invoice.getByLabel("مخزن الفاتورة").selectOption(warehouseId);
    await invoice.getByTestId("invoice-item-search").fill(item.name);
    await invoice.getByRole("listbox", { name: "نتائج الأصناف" }).getByRole("option").filter({ hasText: item.name }).tap();
    const qty = invoice.getByLabel("كمية السطر 1", { exact: true });
    const price = invoice.getByLabel("سعر السطر 1", { exact: true });
    await qty.fill("2");
    await price.fill("150");
    await invoice.getByTestId("invoice-toggle-discount").tap();
    const discount = invoice.getByLabel("خصم السطر 1", { exact: true });
    await discount.fill("5");
    await invoice.locator("summary").filter({ hasText: "الضريبة" }).tap();
    const mode = invoice.getByLabel("طريقة الضريبة", { exact: true });
    const tax = invoice.getByLabel("قيمة ضريبة الفاتورة", { exact: true });
    await expect(mode).toHaveValue("rate");
    const fx = invoice.getByLabel("سعر صرف الفاتورة", { exact: true });
    await expect(fx).toHaveValue("1");
    const save = invoice.getByTestId("invoice-save-btn");
    const before = readFinancialState();
    const writes = ledgerRequests(page);
    const reject = async (field: Locator, invalid: string[], restored: string) => {
      for (const raw of invalid) {
        // Clear any prior validation by editing the line and restoring its original price.
        await price.fill("151");
        await price.fill("150");
        await field.fill(raw);
        const error = invoice.getByTestId("invoice-validation-error");
        await expect(error).toBeHidden();
        await save.tap();
        await expect(error).toContainText(/[ء-ي]/);
        await expect(field).toHaveValue(raw);
        await expect(invoice.getByTestId("invoice-account-trigger")).toContainText(clientName);
        expect(await page.locator(".app-toast").filter({ hasText: /تم (حفظ|تعديل)/ }).count()).toBe(0);
        expect(writes).toEqual([]);
        expect(readFinancialState()).toEqual(before);
      }
      await field.fill(restored);
    };
    await reject(qty, ["٠", "1,2", "1.00001"], "2");
    await reject(discount, ["1,2", "0.001", "-1", "301"], "5");
    await reject(tax, ["1,2", "100.01"], "5");
    await mode.selectOption("amount");
    await reject(tax, ["٠٫٠٠١", "-1"], "10");
    await reject(fx, ["٠", "1,2"], "1");
    const { entry } = await submitLedger(page, save, 201);
    await expect(invoice).toBeHidden();
    expect(writes).toEqual(["POST " + ws + "/ledger"]);
    expect(entry).toMatchObject({ amount: 305, exchangeRate: 1, taxAmount: 10 });
    const after = readFinancialState();
    expect(after.invoice_lines).toEqual([expect.objectContaining({ quantity: 2, price: 150, discount: 5 })]);
    expect(after.inventory_items).toEqual([expect.objectContaining({ id: item.id, quantity: 8 })]);
    expect(before.journal_entries).toEqual([expect.objectContaining({
      source_ledger_id: null, total_debit_minor: 100000, total_credit_minor: 100000,
    })]);
    expect(after.journal_entries).toHaveLength(2);
    expect(after.journal_entries).toContainEqual(before.journal_entries[0]);
    expect(after.journal_entries.filter(row => row.source_ledger_id != null)).toEqual([expect.objectContaining({
      source_ledger_id: entry.id, total_debit_minor: 50500, total_credit_minor: 50500,
    })]);
  });

  test("OP-16 reduced motion has no displaced first frame on Home detail push or Back at 427px", async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openDashboard(page);
    expect(await page.evaluate(() => ({
      width: innerWidth, height: innerHeight, reduce: matchMedia("(prefers-reduced-motion: reduce)").matches,
      dark: document.documentElement.dataset.theme, rtl: document.documentElement.dir,
    }))).toEqual({ width: 427, height: 952, reduce: true, dark: "dark", rtl: "rtl" });
    const before = readFinancialState();
    for (const target of ["home-detail", "dashboard-screen"]) {
      await page.evaluate(target => {
        const root = document.querySelector(".nasqo-app .flow-scenes")!;
        const samples: object[] = [];
        (window as any).__qaMotion = samples;
        const snapshot = () => {
          const active = root.querySelectorAll<HTMLElement>('.flow-screen[data-flow-current="true"]');
          const box = active[0].getBoundingClientRect();
          const css = getComputedStyle(active[0]);
          samples.push({
            active: active.length, x: box.x, right: box.right, opacity: css.opacity, visibility: css.visibility,
            target: Boolean(active[0].querySelector('[data-testid="' + target + '"]')),
          });
        };
        const observer = new MutationObserver(() => {
          if (!root.querySelector('.flow-screen[data-flow-current="true"] [data-testid="' + target + '"]')) return;
          observer.disconnect();
          snapshot();
          const frame = () => { snapshot(); if (samples.length < 12) requestAnimationFrame(frame); };
          requestAnimationFrame(frame);
        });
        observer.observe(root, { childList: true, subtree: true, attributes: true });
      }, target);
      const button = target === "home-detail"
        ? page.getByTestId("home-kpi-sales") : page.getByRole("button", { name: "رجوع", exact: true }).last();
      await button.press("Enter");
      await expect(page.getByTestId("flow-current").getByTestId(target)).toBeVisible();
      await expect.poll(() => page.evaluate(() => (window as any).__qaMotion.length)).toBe(12);
      const frames = await page.evaluate(() => (window as any).__qaMotion);
      await info.attach(target + "-frames", { body: JSON.stringify(frames), contentType: "application/json" });
      for (const frame of frames) {
        expect(frame).toMatchObject({ active: 1, target: true, opacity: "1", visibility: "visible" });
        expect(Math.abs(frame.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(frame.right - 427)).toBeLessThanOrEqual(1);
      }
    }
    expect(readFinancialState()).toEqual(before);
  });

  test("OP-17 warehouse export reconciles the posted movement and excludes out-of-scope products", async ({ page }) => {
    const setup = await workspace(page);
    const warehouseId = setup.workspace.userPreferences.defaultWarehouseId;
    const supplier = setup.accounts.find((a: { category: string }) => a.category === "purchases");
    const { warehouse: other } = await post(page, "/warehouses", { warehouse: { name: "QA West" } });
    const { item } = await post(page, "/inventory", { item: {
      name: "QA East stock", warehouseId, unit: "حبة", quantity: 10, avgCost: 100,
    } });
    await post(page, "/inventory", { item: {
      name: "QA West stock", warehouseId: other.id, unit: "حبة", quantity: 70, avgCost: 80,
    } });
    await post(page, "/ledger", { entry: {
      accountId: supplier.id, accountName: supplier.name, warehouseId, kind: "invoice", invoiceContent: "items",
      entryDate: businessToday("Asia/Aden"), payment: "credit", direction: "credit", amount: 450, currency: "ريال",
      lines: [{ itemName: item.name, inventoryItemId: item.id, unit: "حبة", warehouseId,
        unitNum: 1, quantity: 3, price: 150, discount: 0, total: 450 }],
    } });
    await openDashboard(page);
    const before = readFinancialState();
    await page.getByLabel("فتح القائمة", { exact: true }).tap();
    await page.getByLabel("قائمة نسقو", { exact: true }).getByRole("button", { name: "المخازن", exact: true }).tap();
    const [report] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === ws + "/inventory/report" && url.searchParams.get("warehouseId") === warehouseId;
      }),
      page.getByRole("button", { name: "تقرير حركة QA East", exact: true }).tap(),
    ]);
    expect(report.status()).toBe(200);
    expect((await report.json()).itemRows).toEqual([expect.objectContaining({
      id: item.id, buyQty: 3, availableQty: 13, buyTotal: 450, remainingValue: 1450,
    })]);
    const table = page.getByTestId("inventory-movements-table");
    await expect(table).toContainText(item.name);
    await expect(table).not.toContainText("QA West stock");
    await page.getByRole("button", { name: "خيارات حركة المخازن", exact: true }).tap();
    await page.getByTestId("movement-export-excel-btn").tap();
    const menu = page.getByLabel("خيارات التصدير", { exact: true });
    await expect(menu.getByRole("button")).toHaveText(["طباعة / حفظ PDF", "مشاركة ملخص الرصيد", "تصدير إلى ملف Excel"]);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      menu.getByRole("button", { name: "تصدير إلى ملف Excel", exact: true }).tap(),
    ]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
    const book = XLSX.readFile((await download.path())!);
    const sheet = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1 });
    expect(sheet("نطاق التقرير")).toContainEqual(["warehouse", "QA East"]);
    const rows = sheet("التقرير");
    expect(rows).toHaveLength(2);
    expect(rows[1].slice(1, 9)).toEqual([item.name, "حبة", 13, 450, 0, 1450, 0, "ريال"]);
    expect(sheet("الأرصدة")[1]).toEqual(["ريال", 450, 0, 1450]);
    expect(JSON.stringify(sheet("بطاقات الأصناف"))).toContain(item.name);
    expect(JSON.stringify(book.SheetNames.map(sheet))).not.toContain("QA West stock");
    await page.getByRole("button", { name: "رجوع", exact: true }).last().tap();
    await expect(page.getByTestId("flow-current").getByTestId("warehouses-screen")).toBeVisible();
    expect(readFinancialState()).toEqual(before);
  });

  test("OP-18 named local backup preserves the posted voucher, journal, numbering and manifest checksum", async ({ page }) => {
    const setup = await workspace(page);
    const account = setup.accounts.find((a: { name: string }) => a.name === clientName);
    const { entry } = await post(page, "/ledger", { entry: {
      accountId: account.id, accountName: account.name, kind: "voucher", entryDate: businessToday("Asia/Aden"),
      cashboxId: setup.workspace.userPreferences.defaultCashboxId, payment: "cash", direction: "credit",
      amount: 126.75, currency: "ريال", exchangeRate: 1, details: "QA receipt backup",
    } });
    await openDashboard(page);
    const before = readFinancialState();
    expect(before.issued_document_numbers.length).toBeGreaterThan(0);
    await page.getByTestId("home-nav-profile").tap();
    await page.getByTestId("settings-tab-database").tap();
    await page.getByTestId("settings-backup-modal-btn").tap();
    await page.getByTestId("backup-name-input").fill("QA-copy");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("backup-save-local-btn").tap(),
    ]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toBe("QA-copy.back");
    const exported = JSON.parse(readFileSync((await download.path())!, "utf8").replace(/^\uFEFF/, ""));
    expect(exported.name).toBe("QA-copy");
    const { sha256, ...manifest } = exported.sqliteSnapshot;
    expect(manifest.format).toBe("nasqo-workspace-tables-v1");
    expect(createHash("sha256").update(JSON.stringify(manifest)).digest("hex")).toBe(sha256);
    expect(manifest.tables.ledger_entries).toEqual(before.ledger_entries);
    expect(manifest.tables.journal_entries).toEqual([expect.objectContaining({
      source_ledger_id: entry.id, total_debit_minor: 12675, total_credit_minor: 12675,
    })]);
    expect(manifest.tables.journal_entry_lines).toHaveLength(2);
    expect(manifest.tables.journal_entry_lines).toEqual(expect.arrayContaining(before.journal_entry_lines));
    expect(manifest.issuedNumbers).toEqual(expect.arrayContaining(before.issued_document_numbers.map(
      ({ workspace_id, book, number }) => ({ workspace_id, book, number }),
    )));
    expect(readFinancialState()).toEqual(before);
  });

  test("OP-19 drawer opens WhatsApp settings locally and Back discards an unsaved phone edit", async ({ page, context }) => {
    await openDashboard(page);
    const before = await workspace(page);
    const external: string[] = [];
    await context.route(/^https?:\/\//, route => {
      const url = new URL(route.request().url());
      if (url.hostname === "127.0.0.1") return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    const openSettings = async () => {
      await page.getByLabel("فتح القائمة", { exact: true }).tap();
      const drawer = page.getByLabel("قائمة نسقو", { exact: true });
      await drawer.getByRole("button", { name: "الرسائل الفورية واتساب", exact: true }).tap();
      await expect(drawer).toBeHidden();
      const settings = page.getByTestId("whatsapp-settings-screen");
      await expect(settings).toContainText("QA validation");
      await expect(settings.getByRole("checkbox")).not.toBeChecked();
      return settings;
    };
    const settings = await openSettings();
    const phone = settings.getByTestId("whatsapp-phone");
    await phone.tap();
    await expect(phone).toBeFocused();
    await phone.fill("000000");
    await phone.press("Tab");
    await expect(phone).not.toBeFocused();
    await expect(phone).toHaveValue("000000");
    await settings.getByRole("button", { name: "رجوع", exact: true }).tap();
    await expect(page.getByTestId("flow-current").getByTestId("dashboard-screen")).toBeVisible();
    await expect(settings).toHaveCount(0);
    await openSettings();
    await expect(phone).toHaveValue(before.workspace.whatsappPhone ?? "");
    const after = await workspace(page);
    expect(after.workspace.whatsappPhone).toBe(before.workspace.whatsappPhone);
    expect(after.workspace.whatsappInstantEnabled).toBe(before.workspace.whatsappInstantEnabled);
    expect(external).toEqual([]);
    expect(context.pages()).toHaveLength(1);
  });

  test("OP-20 cash search applies all nine modes without leaking unrelated fields", async ({ page }) => {
    const { account } = await post(page, "/accounts", { account: {
      name: cashName, category: "purchases", isCashAccount: true, currency: "ريال",
    } });
    const warehouseId = (await workspace(page)).workspace.userPreferences.defaultWarehouseId;
    const record = async (amount: number, details: string, documentNumber: string) =>
      (await post(page, "/ledger", { entry: {
        accountId: account.id, accountName: cashName, kind: "invoice", invoiceContent: "free",
        payment: "cash", direction: "credit", amount, details, documentNumber, warehouseId, warehouseName: "QA East",
        currency: "ريال", entryDate: businessToday("Asia/Aden"),
      } })).entry;
    const first = await record(75, "FLOW-COPPER", "QC73");
    await record(100, "FLOW-BRASS", "QB41");
    const rows = await openCash(page);
    const before = readFinancialState();
    const input = page.getByTestId("cash-search-input");
    for (const [mode, query, count] of [
      ["الكل", "٧٥", 1], ["الرقم", String(first.entryNumber), 1], ["البيان", "COPPER", 1],
      ["رقم المستند", "QC73", 1], ["اسم المرسل", cashName, 0], ["اسم المستلم", cashName, 2],
      ["اسم الشركة", "QA East", 2], ["المبلغ عليه", "75", 0], ["المبلغ له", "٧٥", 1],
    ] as const) {
      await page.getByRole("button", { name: "بحث", exact: true }).tap();
      await page.getByTestId("cash-search-menu").getByRole("menuitem", { name: "البحث بواسطة " + mode, exact: true }).tap();
      await expect(input).toHaveValue("");
      await input.fill(query);
      await input.press("Enter");
      await expect(input).not.toBeFocused();
      await expect(rows).toHaveCount(count);
      if (count === 1) await expect(rows).toHaveAttribute("data-transaction-id", String(first.entryNumber));
      await page.getByTestId("cash-search-close").tap();
      await expect(input).toBeHidden();
      await expect(rows).toHaveCount(2);
    }
    expect(readFinancialState()).toEqual(before);
  });
});
