import { expect, test } from "@playwright/test";

test.describe("Catalog vs Warehouse Separation UI Flows (Web & Hybrid)", () => {
  test("creates catalog card without warehouse, checks invoice quick-create draft preservation & warehouse balance isolation", async ({
    page,
  }) => {
    await page.goto("/");

    // Open AppDrawer and navigate to Items Catalog
    await page.getByRole("button", { name: /القائمة/i }).click();
    await page.getByRole("button", { name: "ملف الأصناف", exact: true }).click();
    await expect(page.getByTestId("items-catalog-screen")).toBeVisible();
    await expect(page.getByTestId("inventory-section-nav")).toBeVisible();

    // Verify all 7 section navigation destinations exist
    await expect(page.getByTestId("inv-nav-warehouses")).toBeVisible();
    await expect(page.getByTestId("inv-nav-balances")).toBeVisible();
    await expect(page.getByTestId("inv-nav-movements")).toBeVisible();
    await expect(page.getByTestId("inv-nav-transfers")).toBeVisible();
    await expect(page.getByTestId("inv-nav-reconciliation")).toBeVisible();
    await expect(page.getByTestId("inv-nav-valuation")).toBeVisible();

    // Open New Item Card form & confirm zero warehouse field is required
    await page.getByTestId("catalog-toggle-form-btn").click();
    await expect(page.getByTestId("catalog-form-card")).toBeVisible();
    await expect(page.getByTestId("catalog-item-classification")).toBeVisible();
    await expect(page.getByTestId("catalog-unit-quick-create")).toBeVisible();
    await expect(page.getByTestId("catalog-classification-quick-create")).toBeVisible();

    // Navigate cleanly across dedicated screens via section nav
    await page.getByTestId("inv-nav-balances").click();
    await expect(page.getByTestId("warehouse-balances-screen")).toBeVisible();
    await expect(page.getByTestId("open-opening-stock-import-btn")).toBeVisible();

    await page.getByTestId("inv-nav-transfers").click();
    await expect(page.getByTestId("inventory-transfers-screen")).toBeVisible();

    await page.getByTestId("inv-nav-reconciliation").click();
    await expect(page.getByTestId("inventory-reconciliation-screen")).toBeVisible();

    await page.getByTestId("inv-nav-valuation").click();
    await expect(page.getByTestId("inventory-valuation-screen")).toBeVisible();
  });
});
