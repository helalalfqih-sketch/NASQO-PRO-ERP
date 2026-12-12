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
    writeFileSync(outputDir + "/scope-" + scenario.width + "-" + scenario.theme + ".json",
      JSON.stringify({ candidate: process.env.NASQO_UIUX_SOURCE_SHA ?? "UNVERIFIED",
        scenario, geometry, screenshotSha256: createHash("sha256").update(screenshot).digest("hex"),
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
  });
}
