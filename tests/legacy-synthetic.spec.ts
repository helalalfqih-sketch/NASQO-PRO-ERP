import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { restoreFile, tools } from "./fixtures/sqlite-ui";
import { syntheticLegacy } from "./fixtures/synthetic-legacy";

const workspace = "/api/db/workspace/local-erp-workspace";

async function readImport(page: Page, sourceSha256: string) {
  const status = await page.request.get("/api/db/status");
  expect(status.status()).toBe(200);
  const stats = await status.json();
  expect(stats).toMatchObject({
    accountsCount: 125, warehousesCount: 5, inventoryCount: 1402,
    ledgerCount: 8703, invoiceLinesCount: 13794, archivedCount: 172,
    transfersCount: 25, offersCount: 4,
    imports: [{ sourceSha256, tablesCount: 22, totalRows: 26001 }],
  });
  const response = await page.request.get(workspace + "/invoices/1");
  expect(response.status()).toBe(200);
  const invoice = await response.json();
  expect(invoice).toMatchObject({
    entry: { accountName: "عميل تجريبي 1", documentNumber: "SYN-1", amount: 35, lineCount: 4 },
    lines: [
      { lineKind: "item", sku: "NASQO-SYN-1", total: 10 },
      { lineKind: "item", sku: "NASQO-SYN-1107", total: 10 },
      { lineKind: "item", sku: "NASQO-SYN-811", total: 10 },
      { lineKind: "free", itemName: "خدمة تجريبية 1", total: 5 },
    ],
  });
  return { imports: stats.imports, invoice };
}

test("synthetic legacy backup: review, restore, reload and display a four-line historical invoice", async ({ page, baseURL }) => {
  test.setTimeout(240_000);
  // Only reset the throwaway database started by playwright.config.ts.
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const status = await page.request.get("/api/db/status");
  expect((await status.json()).dbName).toBe("test-results/playwright-test.sqlite");
  const reset = await page.request.post(workspace + "/reset", {
    headers: { "X-NASQO-CSRF": "1" }, data: { confirmation: "RESET:local-erp-workspace" },
  });
  expect(reset.status()).toBe(200);
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
  await page.goto("/?autostart=1");
  await expect(page.getByTestId("business-setup-modal")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "إغلاق التهيئة", exact: true }).click();

  const bytes = syntheticLegacy();
  const sha = createHash("sha256").update(bytes).digest("hex");
  await restoreFile(page, "synthetic.back", bytes);
  const review = page.getByRole("dialog", { name: "تأكيد استبدال بيانات العمل" });
  await expect(review).toBeVisible({ timeout: 30_000 });
  const confirm = review.getByRole("button", { name: "تأكيد الاستبدال" });
  await expect(confirm).toBeDisabled();
  expect((await (await page.request.get("/api/db/status")).json()).ledgerCount).toBe(0);
  await review.getByRole("checkbox").check();
  const [restore] = await Promise.all([
    page.waitForResponse("**/import/sqlite-legacy", { timeout: 90_000 }),
    confirm.click(),
  ]);
  expect(restore.status()).toBe(200);
  expect((await restore.json()).result.integrity).toBe("ok");
  const initial = await readImport(page, sha);

  await page.reload();
  await expect(page.getByTestId("dashboard-screen")).toBeVisible({ timeout: 30_000 });
  expect(await readImport(page, sha)).toEqual(initial);
  await tools(page);
  await page.getByRole("button", { name: "كشف حساب", exact: true }).click();
  const picker = page.getByTestId("account-picker-modal");
  await picker.getByLabel("البحث عن الحساب").fill("عميل تجريبي 1");
  await picker.getByRole("option").filter({ has: page.getByText("عميل تجريبي 1", { exact: true }) }).click();
  await picker.getByRole("button", { name: "موافق", exact: true }).click();
  await page.getByRole("button", { name: "ملف PDF للعملية #1", exact: true }).click();
  const preview = page.getByTestId("cash-invoice-document");
  const rows = preview.getByRole("table", { name: "بنود المستند" }).locator("tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(rows).toContainText(["صنف تجريبي 1", "صنف تجريبي 1107", "صنف تجريبي 811", "خدمة تجريبية 1"]);
  await expect(preview.getByTestId("cash-invoice-grand-total")).toHaveText("35");
});
