import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

test.use({ channel: "chrome", hasTouch: true, deviceScaleFactor: 1, actionTimeout: 8_000 });
const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const out = "qa-evidence/focus";
mkdirSync(out + "/screens", { recursive: true });

async function configure(page: Page, baseURL: string | undefined) {
  expect(baseURL).toBe("http://127.0.0.1:" + (process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174"));
  const status = await page.request.get("/api/db/status");
  expect(status.status()).toBe(200);
  expect((await status.json()).dbName).toBe("test-results/playwright-test.sqlite");
  expect((await page.request.post(ws + "/reset", { headers,
    data: { confirmation: "RESET:local-erp-workspace" } })).status()).toBe(200);
  expect((await page.request.post(ws + "/setup", { headers, data: {
    companyName: "QA Keyboard Focus", currency: "ريال",
    warehouseName: "QA Local", cashboxName: "QA Cashbox", bankName: "",
    profile: defaultBusinessProfile(), preferences: defaultUserPreferences(),
  } })).status()).toBe(200);
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
}

async function theme(page: Page, value: "light"|"dark") {
  const r=await page.request.get(ws);expect(r.status()).toBe(200);
  const bundle=await r.json();
  expect((await page.request.put(ws,{headers,data:{
    userPreferences:{...bundle.workspace.userPreferences,theme:value},
  }})).status()).toBe(200);
}
type Focus = {
  element: string; name: string; hidden: boolean; visible: boolean;
  withinDialog: boolean; withinCurrentScene: boolean;
  focusVisible: boolean; outline: string; shadow: string;
};
async function active(page: Page): Promise<Focus> {
  return page.evaluate(() => {
    const el=document.activeElement as HTMLElement | null;
    if (!el) return {element:"NONE",name:"",hidden:true,visible:false,withinDialog:false,
      withinCurrentScene:false,focusVisible:false,outline:"",shadow:""};
    const label=(el.getAttribute("aria-label")||"").trim();
    const by=(el.getAttribute("aria-labelledby")||"").split(/\s+/).filter(Boolean)
      .map(id=>document.getElementById(id)?.textContent||"").join(" ").trim();
    const text=(el.innerText||"").trim().replace(/\s+/g," ").slice(0,100);
    const labels=(el as HTMLInputElement).labels;
    const name=label||by||(labels && labels.length? labels[0].textContent?.trim()||"":"")||
      text||el.getAttribute("title")||"";
    const c=getComputedStyle(el),r=el.getBoundingClientRect();
    return {element:(el.dataset.testid||el.id||el.tagName)+" ("+el.tagName+")",
      name,hidden:Boolean(el.closest('[inert],[aria-hidden="true"]')),
      visible:r.width>0&&r.height>0&&c.display!=="none"&&c.visibility!=="hidden",
      withinDialog:Boolean(el.closest('[role="dialog"][aria-modal="true"]')),
      withinCurrentScene:Boolean(el.closest('[data-flow-current="true"]')),
      focusVisible:el.matches(":focus-visible"),outline:c.outline,shadow:c.boxShadow};
  });
}
async function walk(page:Page,stage:string,count:number,requireDialog=false) {
  const captures: Focus[]=[];
  const failures:string[]=[];
  for(let i=0;i<count;i++){
    await page.keyboard.press("Tab");
    const f=await active(page);
    captures.push(f);
    if(!f.name) failures.push(stage+": Tab "+(i+1)+" lacks accessible name: "+f.element);
    if(f.hidden||!f.visible) failures.push(stage+": Tab "+(i+1)+" hidden/inert: "+f.element);
    if(requireDialog&&!f.withinDialog) failures.push(stage+": Tab "+(i+1)+" leaves modal dialog: "+f.element);
  }
  return {stage,captures,failures};
}
for(const width of [320,427] as const){
 test("operational keyboard focus order, names and modal scope "+width+"px",async({page,baseURL})=>{
  test.setTimeout(180_000);
  await page.setViewportSize({width,height:width===320?700:952});
  await configure(page,baseURL);
  const findings: string[]=[];
  const states: unknown[]=[];
  for(const scheme of ["light","dark"] as const){
    await theme(page,scheme);
    const motion=scheme==="dark"?"reduce":"no-preference";
    await page.emulateMedia({colorScheme:scheme,reducedMotion:motion});
    await page.goto("/?autostart=1",{waitUntil:"networkidle"});
    await expect(page.getByTestId("dashboard-screen")).toBeVisible({timeout:30_000});
    const home=await walk(page,scheme+" home",12);
    states.push(home);findings.push(...home.failures);
    await page.screenshot({path:out+"/screens/"+width+"-"+scheme+"-home-focused.png"});
    // Trigger the real settings dialog, not a fixture overlay.
    await page.getByRole("button",{name:"تفضيلات الرئيسية"}).tap();
    const preferences=page.getByRole("dialog",{name:"تفضيلات الرئيسية"});
    await expect(preferences).toBeVisible();
    const pref=await walk(page,scheme+" preferences",10,true);
    states.push(pref);findings.push(...pref.failures);
    await page.screenshot({path:out+"/screens/"+width+"-"+scheme+"-preferences-focused.png"});
    await page.getByRole("button",{name:"إغلاق التفضيلات"}).tap();
    await expect(preferences).toBeHidden();
    // Invoice modal, with no financial posting.
    await page.getByTestId("user-action-shortcuts").getByRole("button",
      {name:"فاتورة شراء",exact:true}).tap();
    const invoice=page.getByTestId("invoice-modal").getByRole("dialog");
    await expect(invoice).toBeVisible();
    const inv=await walk(page,scheme+" invoice",10,true);
    states.push(inv);findings.push(...inv.failures);
    await page.screenshot({path:out+"/screens/"+width+"-"+scheme+"-invoice-focused.png"});
    await invoice.getByRole("button",{name:"إغلاق",exact:true}).tap();
    await expect(invoice).toBeHidden();
  }
  const result={sourceBase:"7bbc553463d089e9a20841448ead077b9b8c2f5a",
    platform:"React real isolated SQLite browser; not native Android IME",
    width,states,failures:findings};
  writeFileSync(out+"/focus-"+width+".json",JSON.stringify(result,null,2));
  expect(findings,"Raw focus order and names are in focus JSON and screenshots").toEqual([]);
 });
}
