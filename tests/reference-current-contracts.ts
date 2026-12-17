/*
 * Original 18-case browser reference modernization support.
 * Preserve the current authoritative API/SQLite assertions from the already
 * successful operational browser matrix. Old preview-only labels, device
 * pickers and simulated keyboard chrome do not define the live ERP contract.
 * This file does not change production code or remove original case identities.
 * Independent review is still required for every mapping.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { expect, type Page } from "@playwright/test";
import { businessToday, defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";
const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const cashName = "QA Copper";
const otherName = "QA Indigo";
async function openDashboard(page: Page) {
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 30_000 });
  await expect(page.getByTestId("dashboard-screen")).toBeVisible();
  // Independent reference cases can open, but must never post, synthetic invoice
  // drafts. Once the next case has reset its isolated workspace, explicitly
  // discard only a recovery dialog from the previous case, through the real UI.
  // Do not bypass this modal with force-click or clear persisted user state.
  const discard = page.getByRole("button", { name: "تجاهل المسودة صراحةً", exact: true });
  if (await discard.isVisible()) {
    const committedBefore = (await workspace(page)).ledger;
    await discard.click();
    await expect(discard).toBeHidden();
    expect((await workspace(page)).ledger).toEqual(committedBefore);
  }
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

const sqlitePath =  "test-results/playwright-test.sqlite";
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


export async function prepareOperationalReference(page: Page, baseURL: string | undefined) {
  await page.goto("about:blank");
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
}
export async function prepareFinancialReference(page: Page, baseURL: string | undefined) {
  await page.goto("about:blank");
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
}
export async function verifyBrowserNoPageErrors(page: Page) {
  expect((await page.pageErrors()).map(e => e.message)).toEqual([]);
}
// Current authoritative OP-01; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP01(page: Page) {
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
}

// Current authoritative OP-02; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP02(page: Page) {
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
}

// Current authoritative OP-03; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP03(page: Page) {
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
}

// Current authoritative OP-04; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP04(page: Page) {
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
}

// Current authoritative OP-05; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP05(page: Page) {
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
}

// Current authoritative OP-06; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP06(page: Page) {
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
}

// Current authoritative OP-07; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP07(page: Page) {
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
}

// Current authoritative OP-08; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP08(page: Page) {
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
}

// Current authoritative OP-09; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP09(page: Page) {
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
}

// Current authoritative OP-10; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP10(page: Page) {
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
}

// Current authoritative OP-17; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP17(page: Page) {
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
}

// Current authoritative OP-18; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP18(page: Page) {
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
}

// Current authoritative OP-19; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP19(page: Page) {
  const context = page.context();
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
}

// Current authoritative OP-20; source tests/operational-browser.spec.ts @ original owner HEAD.
export async function verifyOP20(page: Page) {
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
}
