import { test, expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

const ws="/api/db/workspace/local-erp-workspace";
const headers={"X-NASQO-CSRF":"1"};
const dir="test-results/uiux-surfaces";
const sha=process.env.NASQO_UIUX_SOURCE_SHA||"UNVERIFIED";
async function prepare(page:Page) {
  expect((await page.request.post(ws+"/reset",{headers,data:{confirmation:"RESET:local-erp-workspace"}})).status()).toBe(200);
  expect((await page.request.post(ws+"/setup",{headers,data:{
    companyName:"شركة فحص الواجهات الاصطناعية",currency:"ريال",
    warehouseName:"مخزن تجريبي",cashboxName:"صندوق تجريبي",bankName:"",
    profile:defaultBusinessProfile(),preferences:defaultUserPreferences()
  }})).status()).toBe(200);
  await page.goto("/?autostart=1");
  await expect(page.getByTestId("dashboard-screen")).toBeVisible({timeout:30000});
  await page.evaluate(async()=>{await document.fonts.ready;});
}
test("real UI critical surfaces: drawer, purchase, accounts, inventory, reports, offline",async({page})=>{
  test.setTimeout(180000);
  mkdirSync(dir,{recursive:true});
  const entries:Array<Record<string,unknown>>=[];
  async function snap(name:string,shotPage:Page=page) {
    // FlowStack uses a 160 ms transition; capture only after the outgoing frame settles.
    await shotPage.waitForTimeout(240);
    const dimensions=await shotPage.evaluate(()=>({
      width:innerWidth,
      documentScrollWidth:document.documentElement.scrollWidth,
      direction:getComputedStyle(document.documentElement).direction,
      reducedMotion:matchMedia("(prefers-reduced-motion: reduce)").matches,
      activeElement:(document.activeElement as HTMLElement)?.tagName||null
    }));
    expect(dimensions.documentScrollWidth, "page horizontal overflow at "+name).toBeLessThanOrEqual(dimensions.width+1);
    const image=await shotPage.screenshot({path:dir+"/"+name+".png",animations:"disabled"});
    entries.push({name,sha256:createHash("sha256").update(image).digest("hex"),bytes:image.length,dimensions});
  }
  await prepare(page);
  await page.setViewportSize({width:427,height:900});
  await page.emulateMedia({reducedMotion:"reduce"});
  const original=await(await page.request.get(ws)).json();
  expect(original.ledger).toHaveLength(0);
  await snap("home-empty-427-rtl");

  await page.getByRole("button",{name:"المزيد",exact:true}).click();
  await expect(page.getByRole("button",{name:"أدوات العمل الموسعة",exact:true})).toBeVisible();
  await snap("more-navigation-427-rtl");

  await page.reload();
  await page.getByTestId("home-action-purchase").click();
  await expect(page.getByTestId("invoice-modal")).toBeVisible();
  await snap("purchase-invoice-427-rtl");
  await page.getByTestId("invoice-modal").getByLabel("بيان الفاتورة").fill("مسودة شراء بصريّة");
  await expect(page.getByTestId("invoice-draft-status")).toContainText("حُفظت المسودة");
  await snap("purchase-draft-focused-427-rtl");

  // A new browser context preserves the genuine saved purchase draft in the
  // first session. Accessing Home beneath a resumed invoice dialog is invalid.
  await page.reload();
  await expect(page.getByTestId("invoice-modal")).toBeVisible();
  await expect(page.getByTestId("invoice-modal").getByLabel("بيان الفاتورة"))
    .toHaveValue("مسودة شراء بصريّة");
  const alternateContext=await page.context().browser()!.newContext({viewport:{width:427,height:900},reducedMotion:"reduce"});
  const other=await alternateContext.newPage();
  await other.goto("/?autostart=1");
  await expect(other.getByTestId("dashboard-screen")).toBeVisible({timeout:30000});
  await other.getByTestId("home-module-accounts").click();
  await expect(other.getByTestId("chart-of-accounts-modal")).toBeVisible();
  await snap("accounts-427-rtl",other);

  await other.reload();
  await other.getByTestId("home-module-inventory").click();
  await expect(other.getByTestId("inventory-report-screen")).toBeVisible();
  await snap("inventory-427-rtl",other);

  await other.reload();
  await other.getByTestId("home-module-reports").click();
  await expect(other.getByTestId("reports-hub-modal")).toBeVisible();
  await snap("reports-427-rtl",other);

  await other.reload();
  await other.route("**/home?*",r=>r.abort());
  await other.getByRole("button",{name:"تحديث الرئيسية",exact:true}).click();
  await expect(other.getByTestId("home-freshness")).toContainText("نسخة محفوظة");
  await snap("offline-home-427-rtl",other);
  const actual=await(await other.request.get(ws)).json();
  expect(actual.ledger).toEqual(original.ledger);
  writeFileSync(dir+"/manifest.json",JSON.stringify({sourceSha:sha,scope:"Browser RTL only; no Android or translated LTR assertion",entries},null,2));
  expect(entries).toHaveLength(8);
  await alternateContext.close();
});
