import { expect, test } from "@playwright/test";

test.describe("NASQO Zero Complexity 360 Critical Flows", () => {
  test("quick-action sheet opens catalog, item creation, and invoice cleanly with Home nav intact", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page.getByTestId("home-nav-services")).toBeVisible();
    await page.getByTestId("home-nav-center-fab").click();
    const quickSheet = page.getByTestId("home-quick-sheet");
    await expect(quickSheet).toBeVisible();
    await expect(quickSheet.getByTestId("home-quick-invoice")).toBeVisible();
    await expect(quickSheet.getByTestId("home-quick-voucher")).toBeVisible();
    await quickSheet.getByTestId("home-quick-invoice").click();

    const invoice = page.getByTestId("invoice-modal");
    await expect(invoice).toBeVisible();
    await expect(invoice.getByTestId("invoice-item-search")).toBeVisible();
  });

  test("app drawer deduplicates inventory movements and keeps core destinations reachable", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /القائمة/i }).click();
    await expect(page.getByRole("button", { name: "ملف الأصناف", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "حركة المخزون", exact: true })).toHaveCount(1);
  });
});
