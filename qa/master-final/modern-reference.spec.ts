import { test, expect, type Page } from "@playwright/test";
import { businessToday, defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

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
  await openDashboard(page);
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
  await page.getByRole("button", { name: "فتح كشف " + cashName, exact: true }).tap();
  await expect(page.getByTestId("cash-statement-screen")).toBeVisible();
  const rows = page.locator(".cash-statement-row");
  await expect(rows).toHaveCount(2);
  return rows;
}

test.describe("Actual Web SQLite routes, separate from archived demo assertions", () => {
  test.afterEach(async ({ page }, info) => {
    if (info.status !== info.expectedStatus && !page.isClosed()) {
      console.log("Failure snapshot", await page.locator("body").innerText({ timeout: 2_000 }));
    }
  });

  test.beforeEach(async ({ page, baseURL }) => {
    page.on("pageerror", error => console.error("Page script error", error.message));
    await page.addInitScript(() => {
      for (const event of ["touchstart", "click"]) document.addEventListener(event, e => {
        const button = (e.target as Element)?.closest("button");
        console.info("QA input", event, button?.dataset.testid || button?.getAttribute("aria-label"));
      }, true);
    });
    page.on("console", msg => { if (msg.text().startsWith("QA input")) console.log(msg.text()); });
    // Never write unless Playwright started its own loopback test workspace.
    expect(process.env.MOBILE_RUNTIME_TEST_PORT).toMatch(/^\d+$/);
    expect(baseURL).toBe("http://127.0.0.1:" + process.env.MOBILE_RUNTIME_TEST_PORT);
    const status = await page.request.get("/api/db/status");
    expect(status.status()).toBe(200);
    expect((await status.json()).dbName).toBe("test-results/playwright-test.sqlite");
    const post = async (path: string, data: object, expected = 201) => {
      const response = await page.request.post(ws + path, { headers, data });
      expect(response.status(), path + " " + (await response.text()).slice(0, 240)).toBe(expected);
      return response.json();
    };
    await post("/reset", { confirmation: "RESET:local-erp-workspace" }, 200);
    await post("/setup", {
      companyName: "QA Shop", currency: "ريال", warehouseName: "QA North",
      cashboxName: "QA Box", bankName: "", profile: defaultBusinessProfile(), preferences: defaultUserPreferences(),
    }, 200);
    const { account } = await post("/accounts", { account: {
      name: cashName, category: "purchases", isCashAccount: true, currency: "ريال",
    } });
    expect(account.isCashAccount).toBe(true);
    await post("/accounts", { account: { name: otherName, category: "shop", currency: "ريال" } });
    for (const [itemName, quantity] of [["FLOW-COPPER", 3], ["FLOW-BRASS", 4]] as const) {
      await post("/ledger", { entry: {
        accountId: account.id, accountName: account.name, kind: "invoice", invoiceContent: "free",
        payment: "cash", direction: "credit", currency: "ريال", details: itemName,
        amount: quantity * 25, entryDate: businessToday("Asia/Aden"),
        lines: [{ lineKind: "free", itemName, quantity, price: 25, unit: "حبة", total: quantity * 25 }],
      } });
    }
  });

  test("responsive dashboard and real drawer create a warehouse visible after reload", async ({ page }) => {
    await openDashboard(page);
    const screen = page.getByTestId("device-screen");
    for (const width of [393, 412]) {
      await page.setViewportSize({ width, height: 852 });
      await expect.poll(async () => (await screen.boundingBox())?.width).toBe(width);
      await expect(page.getByTestId("home-kpis").getByRole("button")).toHaveCount(4);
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

  test("cash statement switches currencies without inventing conversion and searches stored metadata", async ({ page }) => {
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

  test("invoice preview reads the selected invoice lines and preserves totals through zoom", async ({ page }) => {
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

  test("journal picker search and swap reject zero without persisting an entry", async ({ page }) => {
    const snapshot = async () => (await (await page.request.get(ws)).json()).ledger;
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
});
