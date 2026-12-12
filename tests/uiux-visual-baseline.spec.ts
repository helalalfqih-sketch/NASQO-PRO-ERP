import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

// Snapshot setup is confined to playwright.config.ts's synthetic SQLite database.
// Never point this test at a user or production database.
const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const out = "test-results/uiux-baseline";
const sha = process.env.NASQO_UIUX_SOURCE_SHA || "UNVERIFIED";
const widths = [320, 360, 393, 412, 427, 768] as const;

async function seed(page: Page) {
  const reset = await page.request.post(ws + "/reset", {
    headers, data: { confirmation: "RESET:local-erp-workspace" }
  });
  expect(reset.status(), "synthetic workspace reset").toBe(200);
  const setup = await page.request.post(ws + "/setup", {
    headers,
    data: {
      companyName: "شركة تدقيق العرض الاصطناعي",
      currency: "ريال",
      warehouseName: "مخزن تدقيق",
      cashboxName: "صندوق تدقيق",
      bankName: "",
      profile: defaultBusinessProfile(),
      preferences: defaultUserPreferences(),
    },
  });
  expect(setup.status(), "synthetic workspace setup").toBe(200);
  await page.goto("/?autostart=1");
  await expect(page.getByTestId("dashboard-screen")).toBeVisible({ timeout: 30_000 });
  // A visible shell is not proof that committed SQLite projections have finished.
  // Hold every baseline at the same confirmed data-loaded state.
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 30_000 });
  await expect(page.getByTestId("home-kpis").getByRole("button")).toHaveCount(4);
  await page.evaluate(async () => { await document.fonts.ready; });
}
function saveScreenshot(name: string, body: Buffer, extra: Record<string, unknown>) {
  return { name, sha256: createHash("sha256").update(body).digest("hex"),
    sizeBytes: body.length, sourceSha: sha, ...extra };
}

test("read-only visual Home matrix: six widths, two themes, two motion settings, Arabic RTL", async ({ page }) => {
  test.setTimeout(300_000);
  mkdirSync(out, { recursive: true });
  await seed(page);
  const captured: Record<string, unknown>[] = [];
  for (const width of widths) for (const theme of ["light", "dark"] as const)
  for (const motion of ["no-preference", "reduce"] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: motion });
    await page.evaluate((value) => {
      document.documentElement.setAttribute("data-theme", value);
      document.documentElement.classList.toggle("dark", value === "dark");
    }, theme);
    await expect(page.getByTestId("dashboard-screen")).toBeVisible();
    const metrics = await page.getByTestId("dashboard-screen").evaluate((root) => {
      const elt = root as HTMLElement;
      return {
        clientWidth: elt.clientWidth, scrollWidth: elt.scrollWidth,
        direction: getComputedStyle(elt).direction,
        activeFlowScenes: document.querySelectorAll('[data-flow-current="true"]').length,
        documentScrollWidth: document.documentElement.scrollWidth,
        documentWidth: document.documentElement.clientWidth,
        userAgent: navigator.userAgent,
        navigationMs: performance.getEntriesByType("navigation").map(p => p.duration)[0] ?? null,
      };
    });
    const filename = "home-ar-rtl-" + width + "-" + theme + "-" + motion + ".png";
    const file = await page.screenshot({ path: out + "/" + filename, animations: "disabled" });
    captured.push(saveScreenshot(filename, file, { width, theme, motion,
      locale: "ar-RTL", metrics }));
  }
  writeFileSync(out + "/home-manifest.json", JSON.stringify({
    sourceSha: sha, note: "Visual evidence only; not approved visual regression golden images",
    captured, execution: "actual browser rendering against isolated test workspace",
  }, null, 2));
  for (const item of captured) {
    const metrics = item.metrics as { clientWidth:number; scrollWidth:number; direction:string };
    expect(metrics.scrollWidth, "unexpected Home overflow at " + item.name)
      .toBeLessThanOrEqual(metrics.clientWidth + 1);
    expect(metrics.direction, "Arabic RTL must be preserved").toBe("rtl");
  }
  expect(captured).toHaveLength(24);
});

test("read-only preferences and invoice draft evidence; no posting or ledger mutation", async ({ page }) => {
  test.setTimeout(150_000);
  mkdirSync(out, { recursive: true });
  await seed(page);
  await page.setViewportSize({ width: 427, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const before = await (await page.request.get(ws)).json();
  await page.getByRole("button", { name: "تفضيلات الرئيسية", exact: true }).click();
  const prefs = page.getByTestId("home-preferences");
  await expect(prefs.getByRole("dialog")).toBeVisible();
  await prefs.getByRole("combobox", { name: "المظهر", exact: true }).selectOption("dark");
  const prefsImage = await page.screenshot({ path: out + "/preferences-427-dark-reduce.png", animations: "disabled" });
  await prefs.getByRole("button", { name: "حفظ التفضيلات" }).click();
  await expect(prefs).toBeHidden();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const afterPreferences = await (await page.request.get(ws)).json();
  expect(afterPreferences.ledger).toEqual(before.ledger);
  expect(afterPreferences.workspace.companyName).toBe(before.workspace.companyName);

  await page.setViewportSize({ width: 393, height: 850 });
  await page.getByTestId("home-action-sale").click();
  const modal = page.getByTestId("invoice-modal");
  await expect(modal).toBeVisible();
  await modal.getByLabel("بيان الفاتورة").fill("مسودة مرئية بدون ترحيل");
  await expect(page.getByTestId("invoice-draft-status")).toContainText("حُفظت المسودة");
  const invoiceImage = await page.screenshot({ path: out + "/invoice-393-dark-reduce.png", animations: "disabled" });
  await page.reload();
  await expect(modal).toBeVisible();
  await expect(modal.getByLabel("بيان الفاتورة")).toHaveValue("مسودة مرئية بدون ترحيل");
  const after = await (await page.request.get(ws)).json();
  expect(after.ledger).toEqual(before.ledger);
  writeFileSync(out + "/forms-manifest.json", JSON.stringify({
    sourceSha: sha, confirmedNoLedgerMutation: true,
    screenshots: [
      saveScreenshot("preferences-427-dark-reduce.png", prefsImage, { width:427, locale:"ar-RTL", theme:"dark", motion:"reduce" }),
      saveScreenshot("invoice-393-dark-reduce.png", invoiceImage, { width:393, locale:"ar-RTL", theme:"dark", motion:"reduce" })
    ]
  }, null, 2));
});
