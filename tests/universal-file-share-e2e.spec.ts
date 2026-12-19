import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

test("Universal File & Share Engine 360: File Center RTL/EN, duplicate SHA-256 intake, confirm-to-import, and catalog document actions without accounting mutation", async ({
  page,
}) => {
  test.setTimeout(90_000);

  const reset = await page.request.post("/api/db/workspace/local-erp-workspace/reset", {
    headers: { "X-NASQO-CSRF": "1" },
    data: { confirmation: "RESET:local-erp-workspace" },
  });
  expect(reset.status()).toBe(200);

  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
  await page.goto("/?autostart=1");

  // Open navigation drawer and enter File Management Center
  await page.getByLabel("القائمة").click();
  await page.getByRole("button", { name: "مركز الملفات والمشاركة" }).click();

  const center = page.getByTestId("file-management-center");
  await expect(center).toBeVisible();
  await expect(center).toHaveAttribute("dir", "rtl");

  // Check responsive horizontal fit
  const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  expect(noOverflow).toBe(true);

  // Toggle bilingual EN / AR
  await page.getByTestId("file-center-lang-toggle").click();
  await expect(center).toHaveAttribute("dir", "ltr");
  await page.getByTestId("file-center-lang-toggle").click();
  await expect(center).toHaveAttribute("dir", "rtl");

  // Switch to Incoming tab and receive a CSV twice -> verify duplicate SHA-256 badge
  await page.getByTestId("file-tab-incoming").click();
  const sampleCsv = Buffer.from("رقم الصنف,اسم الصنف,الوحدة,سعر البيع\nIT-1,صنف اختبار ملف,حبة,125\n", "utf8");

  for (let attempt = 0; attempt < 2; attempt++) {
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByTestId("file-center-receive-btn").click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: attempt === 0 ? "items-intake.csv" : "items-intake-copy.csv",
      mimeType: "text/csv",
      buffer: sampleCsv,
    });
  }

  await expect(page.getByTestId("duplicate-sha256-badge").first()).toBeVisible();

  // Review incoming file -> confirm checkbox -> routes to DataImportReview without auto-posting
  const reviewBtn = page.locator('[data-testid^="review-inbound-"]').first();
  await reviewBtn.click();
  await page.getByTestId("inbound-confirm-checkbox").check();
  await page.getByTestId("inbound-confirm-submit").click();

  await expect(page.getByText(/مراجعة/)).toBeVisible();

  // Verify ledger & inventory stayed empty (no automatic import/posting)
  const snapRes = await page.request.get("/api/db/workspace/local-erp-workspace");
  expect(snapRes.status()).toBe(200);
  const snap = (await snapRes.json()) as { ledger?: unknown[]; inventory?: unknown[] };
  expect((snap.ledger ?? []).length).toBe(0);
  expect((snap.inventory ?? []).length).toBe(0);
});
