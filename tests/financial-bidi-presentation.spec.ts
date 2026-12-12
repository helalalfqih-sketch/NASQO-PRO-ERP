import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const output = "test-results/financial-bidi";
const cases = [
  { dir: "rtl", width: 320, theme: "light" },
  { dir: "ltr", width: 427, theme: "dark" },
  { dir: "rtl", width: 427, theme: "dark" },
  { dir: "ltr", width: 320, theme: "light" },
] as const;

for (const item of cases) {
  test(`I18N-001: historical financial invoice isolates identifiers dates currency and values in ${item.dir} ${item.width}px ${item.theme}`, async ({ page }) => {
    test.setTimeout(70_000);
    mkdirSync(output, { recursive: true });
    await page.setViewportSize({ width: item.width, height: 950 });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: item.theme });
    await page.goto(`/tests/financial-bidi-fixture.html?dir=${item.dir}`);
    const scope = page.getByTestId("financial-bidi-acceptance");
    const preview = scope.getByTestId("historical-financial-bidi");
    await expect(preview).toBeVisible();

    // Capture failing-before evidence as well as successful rendering.
    const screenshot = await page.screenshot({ fullPage: true });
    writeFileSync(`${output}/invoice-${item.dir}-${item.width}-${item.theme}.png`, screenshot);
    const checksum = createHash("sha256").update(screenshot).digest("hex");

    // No stored or parsed monetary fields are changed by the display markup.
    const original = await page.evaluate(() => (window as typeof window & {
      __nasqoBidiFixture?: {
        documentNumber: string; date: string; currency: string;
        headerDain: number; headerMadin: number;
        quantity: number; unitPrice: number; sourceReference: string;
      };
    }).__nasqoBidiFixture);
    expect(original).toBeTruthy();
    expect(original!.headerDain).toBe(2468.5);
    expect(original!.headerMadin).toBe(0);
    expect(original!.quantity! * original!.unitPrice).toBe(original!.headerDain);
    expect(original!.documentNumber).toBe("INV-2026/AR-٠١٢");

    // These markers must exist on the *actual invoice view*, not only a test demo.
    const docId = preview.locator('bdi[data-financial-bidi="document"]').first();
    await expect(docId).toHaveAttribute("dir", "ltr");
    await expect(docId).toHaveText(original!.documentNumber);
    const isoDate = preview.locator('time[data-financial-bidi="iso-date"]').first();
    await expect(isoDate).toHaveAttribute("dir", "ltr");
    await expect(isoDate).toHaveAttribute("datetime", original!.date);
    await expect(isoDate).toHaveText(original!.date);
    const currency = preview.locator('bdi[data-financial-bidi="currency"]').first();
    await expect(currency).toHaveAttribute("dir", "auto");
    await expect(currency).toHaveText(original!.currency);
    const value = preview.locator('bdi[data-financial-bidi="amount"]').first();
    await expect(value).toHaveAttribute("dir", "ltr");
    expect(await value.textContent()).toMatch(/^[-+]?\d[\d,.]*$/);

    // The native DOM selection must remain the same raw token, without LRM/RLM chars.
    const selected = await docId.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const text = selection.toString();
      selection.removeAllRanges();
      return text;
    });
    expect(selected).toBe(original!.documentNumber);
    expect(selected).not.toMatch(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/);

    await preview.locator("tbody tr").first().getByRole("button").click();
    const selectedLine = preview.getByTestId("legacy-invoice-line-info");
    await expect(selectedLine.locator('time[data-financial-bidi="iso-date"]')).toHaveText("2027-01-31");
    const bounds = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(bounds.page).toBeLessThanOrEqual(bounds.viewport + 2);
    writeFileSync(`${output}/invoice-${item.dir}-${item.width}-${item.theme}.json`,
      JSON.stringify({ ...item, screenshotSha256: checksum, source: "synthetic", original, bounds }, null, 2));
  });
}

test("I18N-001: exported read-only invoice keeps original document, decimal, currency and ISO date bytes", async ({ page }) => {
  test.setTimeout(45_000);
  mkdirSync(output, { recursive: true });
  await page.setViewportSize({ width: 427, height: 950 });
  await page.goto("/tests/financial-bidi-fixture.html?dir=rtl");
  const preview = page.getByTestId("historical-financial-bidi");
  await expect(preview).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    preview.getByRole("button", { name: "حفظ نسخة قراءة من الفاتورة" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("nasqo-historical-input_move-127.txt");
  const saved = readFileSync(await download.path()!, "utf8");
  expect(saved).toContain("رقم المستند في المصدر: INV-2026/AR-٠١٢");
  expect(saved).toContain("التاريخ: 2026-12-12");
  expect(saved).toContain("العملة: USD دولار");
  expect(saved).toContain("مجموع الرأس المطابق: 2,468.5");
  expect(saved).toContain("المرجع: SRC-INV-127/تجريبي");
  expect(saved).not.toMatch(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
  writeFileSync(`${output}/synthetic-readonly-export-sha256.txt`,
    `${createHash("sha256").update(saved, "utf8").digest("hex")}  nasqo-historical-input_move-127.txt\n`);
});
