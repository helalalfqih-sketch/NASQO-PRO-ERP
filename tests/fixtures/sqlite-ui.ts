import { expect, type Page } from "@playwright/test";

export async function tools(page: Page) {
  if (await page.getByTestId("workspace-tools-screen").isVisible()) return;
  await page.getByRole("button", { name: "المزيد", exact: true }).click();
  await page.getByRole("button", { name: "أدوات العمل الموسعة", exact: true }).click();
  await expect(page.getByTestId("workspace-tools-screen")).toBeVisible();
}

export async function settings(page: Page) {
  await page.getByTestId("home-nav-profile").click();
  await page.getByRole("tab", { name: "قاعدة البيانات", exact: true }).click();
}

export async function restoreFile(page: Page, name: string, buffer: Buffer) {
  await settings(page);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByTestId("settings-restore-backup-btn").click(),
  ]);
  await chooser.setFiles({ name, mimeType: "application/octet-stream", buffer });
}
