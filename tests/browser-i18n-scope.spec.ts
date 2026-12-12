import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

const workspace = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const outputDir = "test-results/browser-i18n-scope";

for (const scenario of [{ width: 320, theme: "light" }, { width: 427, theme: "dark" }] as const) {
  test("I18N-001: ISO dates and currency remain directionally isolated in Arabic Home scope " +
    scenario.width + " " + scenario.theme, async ({ page }) => {
    test.setTimeout(90_000);
    mkdirSync(outputDir, { recursive: true });
    await page.setViewportSize({ width: scenario.width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect((await page.request.post(workspace + "/reset", {
      headers, data: { confirmation: "RESET:local-erp-workspace" }
    })).status()).toBe(200);
    expect((await page.request.post(workspace + "/setup", {
      headers,
      data: {
        companyName: "شركة اختبار الاتجاه",
        currency: "ريال",
        warehouseName: "مخزن قبول",
        cashboxName: "صندوق قبول",
        bankName: "",
        profile: defaultBusinessProfile(),
        preferences: defaultUserPreferences(),
      }
    })).status()).toBe(200);
    const before = await (await page.request.get(workspace)).json();
    await page.goto("/?autostart=1");
    await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 30_000 });
    await page.evaluate(theme => {
      document.documentElement.setAttribute("data-theme", theme);
      document.documentElement.classList.toggle("dark", theme === "dark");
    }, scenario.theme);
    await page.getByRole("button", { name: "النطاق", exact: true }).click();
    await page.getByLabel("من تاريخ", { exact: true }).fill("2026-12-01");
    await page.getByLabel("حتى تاريخ", { exact: true }).fill("2026-12-12");
    const scope = page.locator(".erp-home-scope-label");
    await expect(scope).toContainText("2026-12-01");
    await expect(scope).toContainText("2026-12-12");
    const screenshot = await page.screenshot({
      path: outputDir + "/scope-" + scenario.width + "-" + scenario.theme + ".png",
      animations: "disabled",
    });
    const geometry = await scope.evaluate(el => ({
      direction: getComputedStyle(el).direction,
      width: el.getBoundingClientRect().width,
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
      text: el.textContent,
    }));
    const contrast = await page.getByRole("button", { name: "الفترة المالية الحالية" }).evaluate(el => {
      const style = getComputedStyle(el);
      const rgb = (value: string) => {
        const numbers = value.match(/[\\d.]+/g)?.map(Number) ?? [];
        if (numbers.length < 3 || (value.startsWith("rgba") && numbers[3] === 0))
          throw new Error("Non-opaque color cannot be accepted as visible text contrast: " + value);
        return numbers.slice(0, 3);
      };
      const lum = (value: string) => rgb(value).map(c => {
        const n = c / 255;
        return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
      }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const fg = lum(style.color), bg = lum(style.backgroundColor);
      return { ratio: Number(((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)).toFixed(3)),
        textColor: style.color, backgroundColor: style.backgroundColor };
    });
    writeFileSync(outputDir + "/scope-" + scenario.width + "-" + scenario.theme + ".json",
      JSON.stringify({ candidate: process.env.NASQO_UIUX_SOURCE_SHA ?? "UNVERIFIED",
        scenario, geometry, contrast, screenshotSha256: createHash("sha256").update(screenshot).digest("hex"),
      }, null, 2));
    expect(geometry.direction).toBe("rtl");
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.viewportWidth + 1);
    // This is a measured DOM bidi contract: screen-reader and selection order are
    // not inferred from a static screenshot. The source text must remain unchanged.
    await expect(scope.locator("bdi[dir='auto']")).toHaveCount(1);
    await expect(scope.locator("time[dir='ltr']")).toHaveCount(2);
    await expect(scope.locator("time").first()).toHaveAttribute("datetime", "2026-12-01");
    await expect(scope.locator("time").last()).toHaveAttribute("datetime", "2026-12-12");
    const after = await (await page.request.get(workspace)).json();
    expect(after.ledger).toEqual(before.ledger);
    expect(after.inventory).toEqual(before.inventory);
    // WCAG AA contrast for an operational reset control, not a decorative element.
    expect(contrast.ratio, "Home scope reset button must remain readable in " + scenario.theme)
      .toBeGreaterThanOrEqual(4.5);
  });
}
