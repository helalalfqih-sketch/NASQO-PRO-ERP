import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

test.use({ hasTouch: true, deviceScaleFactor: 1, actionTimeout: 10_000 });
test.setTimeout(90_000);

const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const outDir = "qa-evidence/catalog-editor-rtl";
mkdirSync(outDir, { recursive: true });

async function post(page: Page, path: string, data: object, status = 201) {
  const res = await page.request.post(ws + path, { headers, data });
  expect(res.status(), await res.text()).toBe(status);
  return res.json();
}

async function bundle(page: Page) {
  const res = await page.request.get(ws);
  expect(res.status()).toBe(200);
  return res.json();
}

async function setTheme(page: Page, theme: "light" | "dark") {
  const current = await bundle(page);
  const res = await page.request.put(ws, {
    headers,
    data: {
      userPreferences: { ...current.workspace.userPreferences, theme },
    },
  });
  expect(res.status()).toBe(200);
}

async function openCatalog(page: Page, theme: "light" | "dark" = "light") {
  await setTheme(page, theme);
  await page.emulateMedia({ colorScheme: theme });
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", { timeout: 25_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.getByLabel("فتح القائمة", { exact: true }).tap();
  const drawer = page.getByLabel("قائمة نسقو", { exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "ملف الأصناف", exact: true }).tap();
  await expect(page.getByTestId("items-catalog-screen")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const screen = document.querySelector('[data-testid="device-screen"]')?.getBoundingClientRect();
        const catalog = document.querySelector('[data-testid="items-catalog-screen"]')?.getBoundingClientRect();
        if (!screen || !catalog) return 999;
        return Math.abs(catalog.left - screen.left) + Math.abs(catalog.right - screen.right);
      }),
    )
    .toBeLessThanOrEqual(2);
}

test.beforeEach(async ({ page, baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:" + (process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174"));
  const status = await page.request.get("/api/db/status");
  expect((await status.json()).dbName).toBe("test-results/playwright-test.sqlite");
  await post(page, "/reset", { confirmation: "RESET:local-erp-workspace" }, 200);
  await post(
    page,
    "/setup",
    {
      companyName: "مؤسسة نسقو الاختبارية",
      currency: "ريال",
      warehouseName: "المستودع الرئيسي",
      cashboxName: "الصندوق الرئيسي",
      bankName: "",
      profile: defaultBusinessProfile(),
      preferences: { ...defaultUserPreferences(), theme: "light" },
    },
    200,
  );
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
});

test.afterEach(async ({ page }) => {
  expect((await page.pageErrors()).map((e) => e.message)).toEqual([]);
});

for (const [width, height] of [
  [360, 800],
  [390, 844],
  [412, 915],
  [768, 1024],
] as const) {
  test(`responsive RTL layout, reduced label width, and light/dark contrast at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });

    for (const theme of ["light", "dark"] as const) {
      await openCatalog(page, theme);
      await page.getByTestId("catalog-toggle-form-btn").tap();
      const form = page.getByTestId("catalog-form-card");
      await expect(form).toBeVisible();
      await page.getByTestId("catalog-toggle-unit2").tap();
      await page.getByTestId("catalog-toggle-unit3").tap();
      await expect(page.getByTestId("catalog-unit2-panel")).toBeVisible();
      await expect(page.getByTestId("catalog-unit3-panel")).toBeVisible();

      const metrics = await page.evaluate(() => {
        const screen = document.querySelector<HTMLElement>('[data-testid="device-screen"]');
        const formEl = document.querySelector<HTMLElement>('[data-testid="catalog-form-card"]');
        if (!formEl) throw new Error("Missing catalog-form-card");

        const fields = [...formEl.querySelectorAll<HTMLElement>(".items-catalog-field")].map((field) => {
          const lbl = field.querySelector<HTMLElement>(".items-lbl");
          const input = field.querySelector<HTMLElement>("input");
          const fr = field.getBoundingClientRect();
          const lr = lbl?.getBoundingClientRect();
          const ir = input?.getBoundingClientRect();
          return {
            fieldWidth: fr.width,
            labelWidth: lr?.width ?? 0,
            inputWidth: ir?.width ?? 0,
            ratio: lr && fr.width > 0 ? lr.width / fr.width : 0,
          };
        });

        const boundary = screen?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
        const clipped = [...formEl.querySelectorAll<HTMLElement>("button,input,select")]
          .filter((el) => {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && (r.left < boundary.left - 1 || r.right > boundary.right + 1);
          })
          .map((el) => el.dataset.testid || el.getAttribute("aria-label") || el.tagName);

        const parse = (s: string) => s.match(/[-+]?\d*\.?\d+/g)?.map(Number) ?? null;
        const lum = (c: number[]) => {
          const a = c.slice(0, 3).map((x) => {
            const v = x / 255;
            return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
          });
          return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
        };
        const bgOf = (el: Element): number[] | null => {
          for (let p: Element | null = el; p; p = p.parentElement) {
            const c = getComputedStyle(p);
            const v = parse(c.backgroundColor);
            if (v && (v.length === 3 || v[3] === 1)) return v;
            if (v && v[3] > 0) return null;
          }
          return [255, 255, 255, 1];
        };

        const lowContrast: Array<{ text: string; ratio: number }> = [];
        for (const el of formEl.querySelectorAll<HTMLElement>(".items-lbl, .items-group-caption, .items-unit-help, .items-unit-relation, .items-unit-accordion-title, .items-btn")) {
          const st = getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || el.offsetParent === null) continue;
          const fg = parse(st.color);
          const bg = bgOf(el);
          if (!fg || !bg) continue;
          const l1 = lum(fg);
          const l2 = lum(bg);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          if (ratio < 4.5) {
            lowContrast.push({ text: (el.innerText || "").trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100 });
          }
        }

        return {
          dir: getComputedStyle(formEl).direction,
          docOverflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          deviceOverflow: screen ? Math.max(0, screen.scrollWidth - screen.clientWidth) : 0,
          formOverflow: Math.max(0, formEl.scrollWidth - formEl.clientWidth),
          clipped,
          fields,
          lowContrast,
        };
      });

      expect(metrics.dir).toBe("rtl");
      expect(metrics.docOverflow).toBeLessThanOrEqual(1);
      expect(metrics.deviceOverflow).toBeLessThanOrEqual(1);
      expect(metrics.formOverflow).toBeLessThanOrEqual(1);
      expect(metrics.clipped).toEqual([]);
      expect(metrics.lowContrast).toEqual([]);
      for (const f of metrics.fields) {
        expect(f.ratio).toBeLessThanOrEqual(0.36);
        expect(f.inputWidth).toBeGreaterThanOrEqual(140);
      }

      if (theme === "light" || width === 360 || width === 768) {
        await page.screenshot({ path: `${outDir}/catalog-${width}-${theme}.png` });
      }
    }
  });
}

test("distinguishes calculated inventory cost from editable purchase/selling defaults and preserves accounting", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { account: vendor } = await post(page, "/accounts", {
    account: { name: "مورد اختبار التسعير", category: "purchases", currency: "ريال" },
  });
  const initialBundle = await bundle(page);
  const warehouseId = initialBundle.warehouses[0].id;

  await openCatalog(page, "light");
  await page.getByTestId("catalog-toggle-form-btn").tap();
  const form = page.getByTestId("catalog-form-card");

  const costInput = form.getByTestId("catalog-item-cost");
  await expect(costInput).not.toBeEditable();
  await expect(costInput).toHaveValue("0");
  await expect(form.getByTestId("catalog-calculated-cost-box")).toContainText("محسوب تلقائيًا");

  await form.getByTestId("catalog-item-name").fill("صنف تسعير مستقل");
  await form.getByTestId("catalog-item-purchase-default").fill("2500");
  await form.getByTestId("catalog-item-price1").fill("3500");
  await form.getByTestId("catalog-save-btn").tap();
  await expect(form).toBeHidden();

  const afterSave = await bundle(page);
  expect(afterSave.ledger).toEqual(initialBundle.ledger);
  const created = afterSave.inventory.find((i: { name: string }) => i.name === "صنف تسعير مستقل");
  expect(created).toMatchObject({
    quantity: 0,
    avgCost: 0,
    defaultPurchasePrice: 2500,
    sellingPrice: 3500,
  });

  // Post a real purchase at 2400 (100 units) and verify calculated cost updates while defaults stay 2500 / 3500.
  await post(page, "/ledger", {
    entry: {
      accountId: vendor.id,
      accountName: vendor.name,
      kind: "invoice",
      direction: "credit",
      currency: "ريال",
      payment: "credit",
      entryDate: "2026-12-16",
      invoiceContent: "items",
      warehouseId,
      exchangeRate: 1,
      amount: 240000,
      details: "شراء لتحديث التكلفة المحسوبة",
      lines: [{ inventoryItemId: created.id, itemName: created.name, unit: "حبة", quantity: 100, price: 2400, total: 240000 }],
    },
  });

  await page.reload({ waitUntil: "networkidle" });
  await openCatalog(page, "light");
  await page.getByTestId(`catalog-row-${created.id}`).tap();
  await expect(form).toBeVisible();
  await expect(form.getByTestId("catalog-item-cost")).not.toBeEditable();
  await expect(form.getByTestId("catalog-item-cost")).toHaveValue("2400");
  await expect(form.getByTestId("catalog-item-purchase-default")).toHaveValue("2500");
  await expect(form.getByTestId("catalog-item-price1")).toHaveValue("3500");
});

test("expandable units, live conversion relationships without invented factors, barcode actions, and validation", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const existing = await bundle(page);
  const warehouseId = existing.warehouses[0].id;
  await post(page, "/inventory", {
    item: { name: "صنف باركود مسبق", sku: "DUP-9900", unit: "حبة", warehouseId, quantity: 0, avgCost: 0 },
  });

  await openCatalog(page, "light");
  await page.getByTestId("catalog-toggle-form-btn").tap();
  const form = page.getByTestId("catalog-form-card");

  // Required indicators & collapsed secondary/tertiary sections on start
  await expect(form.getByTestId("catalog-item-name")).toHaveAttribute("aria-required", "true");
  await expect(form.getByTestId("catalog-item-unit1")).toHaveAttribute("aria-required", "true");
  await expect(form.getByTestId("catalog-toggle-unit2")).toHaveAttribute("aria-expanded", "false");
  await expect(form.getByTestId("catalog-toggle-unit3")).toHaveAttribute("aria-expanded", "false");
  await expect(form.getByTestId("catalog-unit2-panel")).toHaveCount(0);
  await expect(form.getByTestId("catalog-unit3-panel")).toHaveCount(0);

  // Barcode generate, clear, and live duplicate warning
  await expect(form.getByTestId("catalog-barcode-clear-btn")).toHaveCount(0);
  await form.getByTestId("catalog-barcode-generate-btn").tap();
  const generated = await form.getByTestId("catalog-item-sku").inputValue();
  expect(generated).toMatch(/^\d{10}$/);
  await expect(form.getByTestId("catalog-barcode-clear-btn")).toBeVisible();
  await form.getByTestId("catalog-barcode-clear-btn").tap();
  await expect(form.getByTestId("catalog-item-sku")).toHaveValue("");

  await form.getByTestId("catalog-item-name").fill("صنف وحدات وعلاقات");
  await form.getByTestId("catalog-item-sku").fill("DUP-9900");
  await expect(form.getByTestId("catalog-barcode-feedback")).toContainText("مستخدم مسبقًا");
  await expect(form.getByTestId("catalog-item-sku")).toHaveAttribute("aria-invalid", "true");
  await form.getByTestId("catalog-save-btn").tap();
  await expect(form.getByTestId("items-catalog-error")).toContainText("DUP-9900");
  await expect(form.getByRole("alert")).toHaveCount(1);

  await form.getByTestId("catalog-barcode-generate-btn").tap();
  await expect(form.getByTestId("catalog-barcode-feedback")).not.toContainText("مستخدم مسبقًا");

  // Expand Unit 2: never invent count=1 when omitted
  await form.getByTestId("catalog-toggle-unit2").tap();
  await form.getByTestId("catalog-item-unit2").fill("درزن");
  await expect(form.getByTestId("catalog-unit2-relation")).toContainText("لا يُفترض 1 تلقائيًا");
  await form.getByTestId("catalog-save-btn").tap();
  await expect(form.getByTestId("items-catalog-error")).toContainText("معامل التحويل للوحدة 2 مطلوب");
  await expect(form.getByTestId("catalog-item-count2")).toHaveAttribute("aria-invalid", "true");

  await form.getByTestId("catalog-item-count2").fill("12");
  await form.getByTestId("catalog-item-price2").fill("1200");
  await expect(form.getByTestId("catalog-unit2-relation")).toContainText("1 درزن = 12 حبة");

  // Expand Unit 3 & validate chain
  await form.getByTestId("catalog-toggle-unit3").tap();
  await form.getByTestId("catalog-item-unit3").fill("كرتون");
  await form.getByTestId("catalog-item-count3").fill("6");
  await form.getByTestId("catalog-item-price3").fill("7000");
  await expect(form.getByTestId("catalog-unit3-relation")).toContainText("1 كرتون = 6 درزن = 72 حبة");

  await form.getByTestId("catalog-save-btn").tap();
  await expect(form).toBeHidden();

  // Reopen created multi-unit item and confirm Unit 2 & Unit 3 auto-expand
  const savedItem = (await bundle(page)).inventory.find((i: { name: string }) => i.name === "صنف وحدات وعلاقات");
  expect(savedItem).toMatchObject({ unit2: "درزن", count2: 12, unit3: "كرتون", count3: 6 });
  await page.getByTestId(`catalog-row-${savedItem.id}`).tap();
  await expect(form.getByTestId("catalog-unit2-panel")).toBeVisible();
  await expect(form.getByTestId("catalog-unit3-panel")).toBeVisible();
  await expect(form.getByTestId("catalog-unit3-relation")).toContainText("1 كرتون = 6 درزن = 72 حبة");
});

test("save controls stay accessible during scrolling and shrunk keyboard viewport", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const existing = await bundle(page);
  const warehouseId = existing.warehouses[0].id;
  for (let i = 1; i <= 10; i += 1) {
    await post(page, "/inventory", {
      item: { name: `صنف تمرير ${i}`, unit: "حبة", warehouseId, quantity: 0, avgCost: 0 },
    });
  }

  await openCatalog(page, "light");
  await page.getByTestId("catalog-toggle-form-btn").tap();
  const form = page.getByTestId("catalog-form-card");
  await form.getByTestId("catalog-toggle-unit2").tap();
  await form.getByTestId("catalog-toggle-unit3").tap();

  // Simulate open mobile soft keyboard (compact height) and focus an inner field
  await page.setViewportSize({ width: 360, height: 420 });
  const priceInput = form.getByTestId("catalog-item-price1");
  await priceInput.tap();
  const saveBtn = form.getByTestId("catalog-save-btn");
  await expect(saveBtn).toBeVisible();
  const saveRect = await saveBtn.boundingBox();
  expect(saveRect).not.toBeNull();
  expect(saveRect!.y).toBeGreaterThanOrEqual(0);
  expect(saveRect!.y + saveRect!.height).toBeLessThanOrEqual(422);

  // Scroll all the way down into the items table; floating dock keeps save/cancel/scroll-top accessible
  await page.getByTestId("items-catalog-screen").getByTestId("mobile-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event("scroll"));
  });
  const dock = page.getByTestId("catalog-floating-dock");
  await expect(dock).toBeVisible();
  await expect(dock.getByTestId("catalog-dock-save-btn")).toBeVisible();
  await expect(dock.getByTestId("catalog-dock-scroll-top-btn")).toBeVisible();
  await dock.getByTestId("catalog-dock-scroll-top-btn").tap();
  await expect(saveBtn).toBeVisible();
});
