import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 393, height: 852 }, actionTimeout: 7000, trace: "on", screenshot: "only-on-failure" });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const haptics: unknown[] = [];
    Object.assign(window, { audit02Haptics: haptics });
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern: unknown) => { haptics.push(pattern); return true; } });
  });
  await page.goto("/tests/audit02-backup-fixture.html", { waitUntil: "networkidle" });
  await expect(page.getByRole("dialog")).toBeVisible();
});
test.afterEach(async ({ page }, info) => {
  await info.attach("backup-lifecycle-state", { body: Buffer.from(JSON.stringify(await page.evaluate(() => {
    const w = window as unknown as { audit02Backup: { attempts: unknown[]; closes: number }; audit02Haptics: unknown[] };
    return { attempts: w.audit02Backup.attempts, closes: w.audit02Backup.closes, haptics: w.audit02Haptics };
  }))), contentType: "application/json" });
  await info.attach("backup-screen", { body: await page.screenshot(), contentType: "image/png" });
});
const local = (page: Page) => page.getByTestId("backup-save-local-btn");
const cloud = (page: Page) => page.getByTestId("backup-save-google-btn");
async function resolve(page: Page, value: unknown, index = 0) {
  await page.evaluate(({value,index}) => (window as unknown as {audit02Backup:{resolve:(i:number,v:unknown)=>void}}).audit02Backup.resolve(index,value), {value,index});
}
async function successes(page: Page) {
  return page.evaluate(() => (window as unknown as {audit02Haptics:unknown[]}).audit02Haptics.filter(x=>JSON.stringify(x)==="[16,40,22]").length);
}

test("ordinary backup requests no protection and closes only after saved acknowledgment", async ({ page }) => {
  await local(page).click();
  await expect(page.getByTestId("attempts")).toHaveText("1");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(cloud(page)).toBeDisabled();
  expect(await successes(page)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as {audit02Backup:{attempts:{protection:boolean}[]}}).audit02Backup.attempts[0].protection)).toBe(false);
  await resolve(page,"saved");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByTestId("closed-count")).toHaveText("1");
  expect(await successes(page)).toBe(1);
});

test("pending local save labels the local action, not Google Drive", async ({ page }) => {
  await local(page).click();
  await expect(local(page)).toContainText("جارٍ");
  await expect(cloud(page)).toHaveText("حفظ إلى جوجل");
  await expect(page.getByTestId("backup-name-input")).toBeDisabled();
});

test("failed save retains name, reports a safe Arabic error, and explicit retry succeeds once", async ({ page }) => {
  await page.getByTestId("backup-name-input").fill("QA retained backup");
  await local(page).click();
  await page.evaluate(() => (window as unknown as {audit02Backup:{reject:(i:number,m:string)=>void}}).audit02Backup.reject(0,"TypeError: token=PRIVATE_SENTINEL"));
  await expect(page.getByTestId("backup-save-error")).toContainText("لم يكتمل الحفظ");
  await expect(page.getByRole("dialog")).not.toContainText("PRIVATE_SENTINEL");
  await expect(page.getByTestId("backup-name-input")).toHaveValue("QA retained backup");
  expect(await successes(page)).toBe(0);
  await local(page).click();
  await expect(page.getByTestId("attempts")).toHaveText("2");
  await resolve(page,"saved",1);
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await successes(page)).toBe(1);
});

for (const target of ["local","cloud"] as const) {
  test(target+" cancellation is not a save and preserves the open dialog for deliberate retry", async ({page}) => {
    await (target==="local"?local(page):cloud(page)).click();
    await resolve(page,"cancelled");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByTestId("closed-count")).toHaveText("0");
    expect(await successes(page)).toBe(0);
    await expect(local(page)).toBeEnabled();
  });
  test(target+" missing acknowledgment is uncertain, never success or automatic retry", async ({page}) => {
    await (target==="local"?local(page):cloud(page)).click();
    await resolve(page,null);
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByTestId("backup-save-error")).toContainText("لم يُؤكَّد");
    await expect(page.getByTestId("attempts")).toHaveText("1");
    expect(await successes(page)).toBe(0);
  });
}

test("a browser download request is not reported as confirmed save", async ({page}) => {
  await local(page).click();
  await resolve(page,"requested");
  expect(await successes(page)).toBe(0);
  await expect(page.getByTestId("attempts")).toHaveText("1");
});

test("two immediate activation events issue one provider request", async ({page}) => {
  await local(page).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect(page.getByTestId("attempts")).toHaveText("1");
  await resolve(page,"saved");
  await expect(page.getByTestId("closed-count")).toHaveText("1");
});

test("a late completion cannot close a reopened backup dialog", async ({page}) => {
  await local(page).click();
  await page.evaluate(() => (window as unknown as {audit02Backup:{reopen:()=>void}}).audit02Backup.reopen());
  await page.getByTestId("backup-name-input").fill("NEW SESSION");
  await resolve(page,"saved");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByTestId("backup-name-input")).toHaveValue("NEW SESSION");
  await expect(page.getByTestId("closed-count")).toHaveText("0");
});

test("CR-BKP-001: manual encrypted-export action is absent and local backup is identified as unencrypted", async ({page}) => {
  await expect(page.getByTestId("backup-save-protection-btn")).toHaveCount(0);
  await expect(page.getByTestId("backup-unencrypted-notice")).toBeVisible();
  await expect(page.getByTestId("backup-unencrypted-notice")).toContainText("غير مشفّر");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("forward and reverse keyboard traversal remains inside the active backup dialog", async ({page}) => {
  const dialog=page.getByRole("dialog");
  await dialog.getByTestId("backup-name-input").focus();
  for (const key of [...Array(9).fill("Tab"),...Array(9).fill("Shift+Tab")]) {
    await page.keyboard.press(key);
    expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true);
  }
});
