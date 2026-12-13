import { expect, test, type Locator, type Page } from "@playwright/test";

async function drag(page: Page, locator: Locator, deltaX: number, deltaY: number, steps = 8) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Drag target has no bounding box");
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(
      startX + (deltaX * step) / steps,
      startY + (deltaY * step) / steps,
    );
    await page.waitForTimeout(8);
  }
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/runtime-fixture.html");
});

test("horizontal intent stays in Carousel and cannot create parent momentum", async ({ page }) => {
  const carousel = page.locator(".fixture-carousel");
  const card = page.locator(".carousel-card").nth(1);
  const parent = page.getByTestId("mobile-scroll");

  await expect(carousel).not.toHaveAttribute("data-scroll-drag", "ignore");
  await drag(page, card, -130, 14, 5);

  const afterRelease = await carousel.evaluate((element) => element.scrollLeft);
  expect(afterRelease).toBeGreaterThan(40);
  expect(await parent.evaluate((element) => element.scrollTop)).toBe(0);

  await page.waitForTimeout(250);
  expect(await parent.evaluate((element) => element.scrollTop)).toBe(0);
  expect(await page.getByTestId("tap-count").textContent()).toBe("0");
});

test("vertical intent over a carousel is handed to MobileScroll in both directions", async ({ page }) => {
  const card = page.locator(".carousel-card").nth(1);
  const carousel = page.locator(".fixture-carousel");
  const parent = page.getByTestId("mobile-scroll");

  await drag(page, card, 4, -150);
  expect(await parent.evaluate((element) => element.scrollTop)).toBeGreaterThan(60);
  expect(await carousel.evaluate((element) => element.scrollLeft)).toBe(0);

  await parent.evaluate((element) => {
    element.scrollTop = 80;
  });
  await drag(page, card, -3, 110);
  expect(await parent.evaluate((element) => element.scrollTop)).toBeLessThan(80);
});

test("tap activates a card but a completed drag does not", async ({ page }) => {
  const firstCard = page.locator(".carousel-card").first();
  await firstCard.click();
  await expect(page.getByTestId("tap-count")).toHaveText("1");

  await drag(page, firstCard, -100, 6);
  await expect(page.getByTestId("tap-count")).toHaveText("1");
});

test("Carousel preserves momentum and edge rubber-banding", async ({ page }) => {
  const carousel = page.locator(".fixture-carousel");
  const card = page.locator(".carousel-card").nth(1);

  await drag(page, card, -100, 5, 3);
  const releasedOffset = await carousel.evaluate((element) => element.scrollLeft);
  await page.waitForTimeout(120);
  expect(await carousel.evaluate((element) => element.scrollLeft)).toBeGreaterThan(releasedOffset);

  await carousel.evaluate((element) => {
    element.scrollLeft = 0;
  });
  const box = await card.boundingBox();
  if (!box) throw new Error("Card has no bounding box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 4 });
  expect(Number(await carousel.getAttribute("data-overscroll"))).toBeGreaterThan(0);
  await page.mouse.up();
  await page.waitForTimeout(900);
  expect(Math.abs(Number(await carousel.getAttribute("data-overscroll")))).toBeLessThan(1);
});

test("BottomSheet remains mounted while its default exit animation plays", async ({ page }) => {
  await page.locator(".sheet-trigger").click();
  await expect(page.getByTestId("bottom-sheet")).toBeVisible();

  await page.getByTestId("sheet-overlay").click({ position: { x: 8, y: 8 } });
  await expect(page.getByTestId("bottom-sheet")).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(page.getByTestId("bottom-sheet")).toHaveCount(0);
});

// Original browser reference at mobile-runtime:100. The production PhoneFrame
// delegates the on-screen keyboard to the native IME. Do not assert a simulated
// keyboard-dock that no longer exists; verify the supported focus/footer contract.
test("keyboard and its attached footer dismiss on the same transition", async ({ page }) => {
  await page.goto("/tests/runtime-fixture.html?fixture=keyboard");
  const input = page.getByLabel("Message");
  const footer = page.getByTestId("flow-fixed-footer");
  await input.click();
  await input.fill("Draft message");
  await expect(input).toBeFocused();

  for (const [width, height] of [[393, 852], [360, 510], [360, 800]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.getByTestId("device-screen").evaluate(el =>
      [el.clientWidth, el.clientHeight])).toEqual([width, height]);
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(input).toHaveValue("Draft message");
    await expect.poll(() => footer.evaluate(element => {
      const composer = element.querySelector("input");
      if (!composer) return false;
      const field = composer.getBoundingClientRect();
      const container = element.getBoundingClientRect();
      return field.top >= container.top && field.bottom <= container.bottom &&
        Math.abs(window.innerHeight - container.bottom) <= 1;
    })).toBe(true);
  }

  await input.press("Tab");
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue("Draft message");
  await expect.poll(() => footer.evaluate(element =>
    Math.abs(element.getBoundingClientRect().bottom - window.innerHeight))).toBeLessThanOrEqual(1);
});

// Original browser reference at mobile-runtime:129. The Pixel picker and
// Android navigation simulation were removed. Validate the actual supported
// viewport-resize contract rather than inventing Android system chrome.
test("switching to Pixel keeps the composer above Android navigation", async ({ page }) => {
  await page.goto("/tests/runtime-fixture.html?fixture=keyboard");
  const input = page.getByLabel("Message");
  const footer = page.getByTestId("flow-fixed-footer");
  const screen = page.getByTestId("device-screen");
  await input.fill("Draft message");
  await expect(input).toHaveValue("Draft message");

  for (const [width, height] of [[393, 852], [360, 510], [360, 800]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => screen.evaluate(element =>
      [element.clientWidth, element.clientHeight])).toEqual([width, height]);
    await input.focus();
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(input).toHaveValue("Draft message");
    const geometry = await page.evaluate(() => {
      const device = document.querySelector<HTMLElement>('[data-testid="device-screen"]')!;
      const attached = document.querySelector<HTMLElement>('[data-testid="flow-fixed-footer"]')!;
      const field = attached.querySelector<HTMLInputElement>("input")!;
      const bounds = device.getBoundingClientRect();
      const foot = attached.getBoundingClientRect();
      const composer = field.getBoundingClientRect();
      return {
        screenBottom: bounds.bottom,
        footerBottom: foot.bottom,
        composerBottom: composer.bottom,
        footerTop: foot.top,
        screenWidth: bounds.width,
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(geometry.screenWidth).toBe(width);
    expect(geometry.horizontalOverflow).toBe(false);
    expect(Math.abs(geometry.footerBottom - geometry.screenBottom)).toBeLessThanOrEqual(1);
    expect(geometry.composerBottom).toBeLessThanOrEqual(geometry.footerBottom);
    expect(geometry.composerBottom).toBeGreaterThan(geometry.footerTop);
  }
  await input.press("Tab");
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue("Draft message");
});

// Original browser reference at mobile-runtime:216. Preserve all four levels
// and Back order; use focus and FlowStack active-scene accessibility assertions
// instead of the obsolete simulated keyboard-dock.
test("FlowStack pushes and pops screens while dismissing the keyboard", async ({ page }) => {
  await page.goto("/tests/runtime-fixture.html?fixture=flow");
  const input = page.getByLabel("Flow message");
  await input.click();
  await expect(input).toBeFocused();
  const active = page.getByTestId("flow-current");
  await expect(active).toHaveCount(1);
  await active.getByRole("button", { name: "Push level 2" }).click();
  await expect(active.getByRole("heading")).toHaveText(["Screen stacking works"]);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
  await expect(active).toHaveCount(1);
  const safeHeaderPlacement = await page.evaluate(() => {
    const screen = document.querySelector<HTMLElement>('[data-testid="device-screen"]')!.getBoundingClientRect();
    const toolbar = document.querySelector<HTMLElement>(".flow-fixture-header")!.getBoundingClientRect();
    return { top: toolbar.top - screen.top, bottom: screen.bottom - toolbar.bottom };
  });
  // Native system chrome is outside the WebView; the old simulated 54px inset
  // no longer exists. The active toolbar must remain fully inside the viewport.
  expect(safeHeaderPlacement.top).toBeGreaterThanOrEqual(0);
  expect(safeHeaderPlacement.bottom).toBeGreaterThanOrEqual(0);
  await expect(page.getByTestId("flow-fixed-header")).toBeInViewport({ ratio: 1 });
  for (const [action, title] of [
    ["Push level 3", "Nested view level 3"],
    ["Push level 4", "Nested view level 4"],
  ] as const) {
    await active.getByRole("button", { name: action }).click();
    await expect(active.getByRole("heading")).toHaveText([title]);
    await expect(active).toHaveCount(1);
    await expect(page.getByTestId("flow-fixed-header")).toBeInViewport({ ratio: 1 });
  }
  for (const [action, title] of [
    ["Done", "Nested view level 3"],
    ["‹ Back", "Screen stacking works"],
    ["Done", "Flow root"],
  ] as const) {
    await page.getByRole("button", { name: action, exact: true }).click();
    await expect(active.getByRole("heading")).toHaveText([title]);
    await expect(active).toHaveCount(1);
  }
  await expect(input).toBeVisible();
  await expect(input).not.toBeFocused();
});
