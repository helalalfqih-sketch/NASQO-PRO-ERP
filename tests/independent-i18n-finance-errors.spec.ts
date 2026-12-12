import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

// Independent I18N-001 regression: production finance UI and synthetic SQLite.
// Technical server messages must never reach Arabic users.
const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const output = "qa-evidence/independent-i18n";
const sentinel = "QA_PRIVATE_TECHNICAL_SENTINEL";
test.describe.configure({ mode: "serial" });

for (const scenario of [
  { width: 360, theme: "light" },
  { width: 427, theme: "dark" },
] as const) {
  test("finance report error remains Arabic and non-sensitive " + scenario.width + "/" + scenario.theme, async ({ page }) => {
    test.setTimeout(100_000);
    mkdirSync(output, { recursive: true });
    await page.setViewportSize({ width: scenario.width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect((await page.request.post(ws + "/reset", {
      headers, data: { confirmation: "RESET:local-erp-workspace" },
    })).status()).toBe(200);

    const accounts: Array<{ id: string | number; name: string }> = [];
    for (const name of ["مدين اختبارات التعريب", "دائن اختبارات التعريب"]) {
      const response = await page.request.post(ws + "/accounts", {
        headers, data: { account: { name, category: "shop", currency: "ريال" } },
      });
      expect(response.status()).toBe(201);
      accounts.push((await response.json()).account);
    }
    const posting = await page.request.post(ws + "/journals", {
      headers, data: {
        entryDate: "2026-11-01", currency: "ريال",
        idempotencyKey: "i18n-finance-synthetic-" + scenario.width,
        lines: [{ accountId: accounts[0].id, debit: 500 },
                { accountId: accounts[1].id, credit: 500 }],
      },
    });
    expect(posting.status()).toBe(201);

    const before = await (await page.request.get(ws)).json();
    await page.addInitScript(() => {
      localStorage.setItem("nasqo-local-session-active", "1");
    });
    await page.goto("/?autostart=1");
    await expect(page.getByTestId("dashboard-screen")).toBeVisible({ timeout: 30_000 });
    await page.evaluate(theme => {
      document.documentElement.setAttribute("data-theme", theme);
      document.documentElement.classList.toggle("dark", theme === "dark");
    }, scenario.theme);

    await page.getByTestId("home-nav-services").click();
    await page.getByTestId("erp-mod-btn-erp-finance").click();
    const trial = page.getByTestId("erp-trial-balance-card");
    await expect(trial).toBeVisible();
    await expect(trial.getByRole("row").filter({ hasText: accounts[0].name }))
      .toContainText("500");

    await page.route("**/reports/trial-balance?**", route => route.fulfill({
      status: 503, contentType: "application/json",
      body: JSON.stringify({ error: "StateError: SQLITE_CONSTRAINT " + sentinel }),
    }));
    await page.getByTestId("erp-finance-period-select").selectOption("monthly");
    const retry = page.getByRole("button", { name: "إعادة المحاولة", exact: true });
    await expect(retry).toBeVisible();
    const alert = page.locator("section.erp-card[role='alert']")
      .filter({ has: retry });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/[ء-ي]/);
    await expect(alert).not.toContainText(/StateError|SQLITE_|QA_PRIVATE_TECHNICAL_SENTINEL/);

    const screenshot = await page.screenshot({
      path: output + "/finance-technical-error-" + scenario.width + "-" + scenario.theme + ".png",
      animations: "disabled",
    });
    const geometry = await alert.evaluate(node => ({
      alertText: node.textContent,
      direction: getComputedStyle(node).direction,
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      ariaRole: node.getAttribute("role"),
    }));
    expect(geometry.direction).toBe("rtl");
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
    await page.unroute("**/reports/trial-balance?**");
    await retry.click();
    await expect(trial).toBeVisible();
    const after = await (await page.request.get(ws)).json();
    expect(after.ledger).toEqual(before.ledger);
    expect(after.inventory).toEqual(before.inventory);

    writeFileSync(output + "/finance-" + scenario.width + "-" + scenario.theme + ".json",
      JSON.stringify({
        candidateSha: process.env.NASQO_SOURCE_SHA ?? "UNVERIFIED",
        scenario,
        screenshotSha256: createHash("sha256").update(screenshot).digest("hex"),
        geometry,
        syntheticLedgerUnchanged: true,
        syntheticInventoryUnchanged: true,
        result: "PASS_ONLY_FOR_TESTED_REPORT_ERROR_AND_RETRY",
      }, null, 2));
  });
}
