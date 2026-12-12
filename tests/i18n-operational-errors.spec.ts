import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 393, height: 852 }, locale: "en-US" });

test("Arabic backup error is accessible and never closes or reports success for a failed save", async ({ page }) => {
  await page.goto("/tests/i18n-error-fixture.html", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  const modal = page.getByTestId("backup-name-modal");
  await expect(modal).toBeVisible();

  await modal.getByTestId("backup-save-local-btn").click();
  const error = modal.getByRole("alert");
  await expect(error).toContainText("الإعدادات");
  await expect(error).not.toContainText("Error: Invalid settings");
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("i18n-saved-count")).toHaveText("0");
  await page.screenshot({ path: "qa-evidence/i18n/backup-local-error.png" });

  await modal.getByTestId("backup-save-google-btn").click();
  await expect(error).toContainText("Google Drive");
  await expect(error).not.toContainText(/TypeError|token=|SECRET|PRIVATE_SENTINEL/);
  await expect(modal).toBeVisible();
  await expect(page.getByTestId("i18n-saved-count")).toHaveText("0");
  await expect(page.getByTestId("i18n-save-attempts")).toHaveText("2");
  await page.screenshot({ path: "qa-evidence/i18n/backup-drive-error.png" });

  await modal.getByTestId("backup-name-input").fill("NASQO-VALID");
  await modal.getByTestId("backup-save-local-btn").click();
  await expect(page.getByTestId("i18n-backup-closed")).toBeVisible();
  await expect(page.getByTestId("i18n-saved-count")).toHaveText("1");
  await expect(page.getByTestId("i18n-save-attempts")).toHaveText("3");
});

test("English browser locale cannot silently switch the Arabic-only application contract", async ({ page }) => {
  await page.goto("/tests/i18n-error-fixture.html", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "اسم النسخة الاحتياطية" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByTestId("backup-save-local-btn")).toHaveText("حفظ");
});
