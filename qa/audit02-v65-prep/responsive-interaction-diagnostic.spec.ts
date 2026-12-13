import { test, expect, type Page, type Locator } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";
// Supplemental observation-only probe. Original spec never modified.
// Reuse the original isolated DB setup, theme and Home readiness functions.
const ws = "/api/db/workspace/local-erp-workspace";
const headers = { "X-NASQO-CSRF": "1" };
const output = "qa-evidence/accessibility";
mkdirSync(output + "/screens", { recursive: true });

type Scan = {
  stage: string; width: number; height: number; theme: string; motion: string;
  documentOverflowPx: number; deviceOverflowPx: number;
  unnamedControls: string[]; horizontallyClipped: string[];
  sampledContrast: Array<{text: string; ratio: number; minimum: number; tag: string; color: string; background: string}>;
  lowContrast: Array<{text: string; ratio: number; minimum: number; tag: string; color: string; background: string}>;
  indeterminate: number;
};
async function setup(page: Page, baseURL: string | undefined) {
  const port = process.env.MOBILE_RUNTIME_TEST_PORT ?? "4174";
  expect(baseURL).toBe("http://127.0.0.1:" + port);
  const status = await page.request.get("/api/db/status");
  expect(status.status()).toBe(200);
  expect((await status.json()).dbName).toBe("test-results/playwright-test.sqlite");
  const reset = await page.request.post(ws + "/reset", {
    headers, data: { confirmation: "RESET:local-erp-workspace" },
  });
  expect(reset.status()).toBe(200);
  const prepared = await page.request.post(ws + "/setup", { headers, data: {
    companyName: "QA Accessibility", currency: "ريال",
    warehouseName: "QA Warehouse", cashboxName: "QA Cashbox",
    bankName: "", profile: defaultBusinessProfile(), preferences: defaultUserPreferences(),
  } });
  expect(prepared.status()).toBe(200);
  await page.addInitScript(() => localStorage.setItem("nasqo-local-session-active", "1"));
}
async function setTheme(page: Page, theme: "light" | "dark") {
  const response = await page.request.get(ws);
  expect(response.status()).toBe(200);
  const bundle = await response.json();
  const result = await page.request.put(ws, { headers, data: {
    userPreferences: { ...bundle.workspace.userPreferences, theme },
  } });
  expect(result.status()).toBe(200);
}
async function openHome(page: Page, theme: "light"|"dark", motion: "reduce"|"no-preference") {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: motion });
  await page.goto("/?autostart=1", { waitUntil: "networkidle" });
  await expect(page.getByTestId("dashboard-screen")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches))
    .toBe(motion === "reduce");
}


type Mode={name:string;channel?:"chrome";hasTouch:boolean;action:"click"|"tap"|"keyboard";tab:boolean};
const modes:Mode[]=[
 {name:"original-chrome-click-touch-tab",channel:"chrome",hasTouch:true,action:"click",tab:true},
 {name:"chromium-click-touch-tab",hasTouch:true,action:"click",tab:true},
 {name:"chrome-tap-touch-tab",channel:"chrome",hasTouch:true,action:"tap",tab:true},
 {name:"chrome-click-no-touch-tab",channel:"chrome",hasTouch:false,action:"click",tab:true},
 {name:"chrome-keyboard-touch-tab",channel:"chrome",hasTouch:true,action:"keyboard",tab:true},
 {name:"chrome-click-touch-no-tab",channel:"chrome",hasTouch:true,action:"click",tab:false},
];
const out="qa-evidence/v77-interaction";
mkdirSync(out,{recursive:true});
const sha=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
async function observe(page:Page){
 await page.addInitScript(()=>{
  const w=window as any;
  w.__v77Observed=[];
  const describe=(target:EventTarget|null)=>{
   if(!(target instanceof Element))return String(target);
   const c=getComputedStyle(target),r=target.getBoundingClientRect();
   return {tag:target.tagName,id:target.id,testid:target.getAttribute("data-testid"),label:target.getAttribute("aria-label"),className:target.getAttribute("class"),pointerEvents:c.pointerEvents,visibility:c.visibility,display:c.display,inert:!!target.closest('[inert],[aria-hidden="true"]'),rect:[r.x,r.y,r.width,r.height]};
  };
  for(const type of ["pointerdown","pointerup","pointercancel","gotpointercapture","lostpointercapture","mousedown","mouseup","touchstart","touchend","click","keydown","keyup","focusin","focusout"]){
    document.addEventListener(type,event=>{
      const e=event as PointerEvent;
      const receipt:any={type,time:performance.now(),trusted:event.isTrusted,target:describe(event.target),path:event.composedPath().filter(x=>x instanceof Element).slice(0,6).map(describe),pointerType:e.pointerType??null,button:e.button??null,key:(event as KeyboardEvent).key??null,active:describe(document.activeElement),defaultPreventedAtCapture:event.defaultPrevented};
      if(typeof e.clientX==="number")receipt.point=[e.clientX,e.clientY];
      w.__v77Observed.push(receipt);
      queueMicrotask(()=>{receipt.defaultPreventedAfterDispatch=event.defaultPrevented;});
    },{capture:true,passive:true});
  }
  document.addEventListener("click",event=>w.__v77Observed.push({type:"click-document-bubble",target:describe(event.target),defaultPrevented:event.defaultPrevented}),{passive:true});
 });
}
async function inspect(page:Page,locator:Locator){
 return locator.evaluate(el=>{
  const r=el.getBoundingClientRect(),c=getComputedStyle(el);
  const describe=(e:Element|null)=>e?{tag:e.tagName,testid:e.getAttribute("data-testid"),label:e.getAttribute("aria-label"),className:e.getAttribute("class"),inert:!!e.closest('[inert],[aria-hidden="true"]'),pointerEvents:getComputedStyle(e).pointerEvents,visibility:getComputedStyle(e).visibility}:null;
  return {element:describe(el),rect:[r.x,r.y,r.width,r.height],hit:describe(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),active:describe(document.activeElement),ancestor:[...(()=>{const a:Element[]=[];for(let p:Element|null=el;p;p=p.parentElement)a.push(p);return a;})()].map(describe),touch:navigator.maxTouchPoints,coarse:matchMedia("(pointer:coarse)").matches,hover:matchMedia("(hover:hover)").matches,opacity:c.opacity};
 });
}
async function action(locator:Locator,mode:Mode){
 if(mode.action==="keyboard"){await locator.focus();await locator.press("Enter",{timeout:7000});}
 else if(mode.action==="tap")await locator.tap({timeout:7000});
 else await locator.click({timeout:7000});
}
const scenarios=[{id:"invoice",theme:"light",motion:"no-preference"},{id:"preferences",theme:"light",motion:"reduce"},{id:"drawer",theme:"dark",motion:"no-preference"},{id:"services",theme:"dark",motion:"reduce"}] as const;
const mode = modes.find(m=>m.name===process.env.V77_MODE);
if (!mode) throw new Error("V77_MODE must select one existing mode");
test.use({channel:mode.channel,hasTouch:mode.hasTouch,deviceScaleFactor:1});
  test("record original four operational activations at 393px",async({page,baseURL,browser},info)=>{
   test.setTimeout(180000);
   await page.setViewportSize({width:393,height:852});
   await observe(page);
   await setup(page,baseURL);
   const receipts:any[]=[];
   try{
    for(const scenario of scenarios){
     const result:any={scenario,mode:mode.name,product:sha,browser:browser.version(),passed:false};
     try{
      await setTheme(page,scenario.theme);
      await openHome(page,scenario.theme,scenario.motion);
      if(mode.tab)await page.keyboard.press("Tab");
      const target=scenario.id==="invoice"?page.getByTestId("user-action-shortcuts").getByRole("button",{name:"فاتورة شراء",exact:true}):scenario.id==="preferences"?page.getByRole("button",{name:"تفضيلات الرئيسية"}):scenario.id==="drawer"?page.getByLabel("فتح القائمة",{exact:true}):page.getByTestId("home-nav-services");
      await expect(target).toBeVisible({timeout:7000});
      result.before=await inspect(page,target);
      result.eventOffset=await page.evaluate(()=>(window as any).__v77Observed.length);
      await action(target,mode);
      if(scenario.id==="invoice"){await expect(page.getByTestId("invoice-modal").getByRole("dialog")).toBeVisible();await expect(page.getByTestId("invoice-item-search")).toBeVisible();}
      else if(scenario.id==="preferences")await expect(page.getByRole("dialog",{name:"تفضيلات الرئيسية"})).toBeVisible();
      else if(scenario.id==="drawer")await expect(page.getByLabel("قائمة نسقو",{exact:true})).toBeVisible();
      else {const finance=page.getByTestId("erp-mod-btn-erp-finance");await expect(finance).toBeVisible();result.financeBefore=await inspect(page,finance);await action(finance,mode);await expect(page.getByTestId("erp-trial-balance-card")).toBeVisible({timeout:20000});}
      result.passed=true;
     }catch(e){result.error=String(e);}
     result.after=await page.evaluate(()=>({active:document.activeElement?.outerHTML.slice(0,400),currentScene:document.querySelector('[data-flow-current="true"]')?.getAttribute("class"),dialogs:[...document.querySelectorAll('[role="dialog"]')].map(e=>({name:e.getAttribute("aria-label"),labelledby:e.getAttribute("aria-labelledby"),rect:e.getBoundingClientRect().toJSON(),hidden:!!e.closest('[aria-hidden="true"],[inert]')})),drawer:document.querySelector('.app-drawer')?.getAttribute("class"),events:(window as any).__v77Observed??[]})).catch(e=>({captureError:String(e)}));
     await page.screenshot({path:out+"/"+mode.name+"-"+scenario.id+".png"}).catch(()=>undefined);
     receipts.push(result);
     console.log("V77_ACTION",JSON.stringify({mode:mode.name,scenario:scenario.id,passed:result.passed,error:result.error,before:result.before,events:result.after?.events?.slice(result.eventOffset).map((e:any)=>({type:e.type,prevented:e.defaultPreventedAfterDispatch,pointerType:e.pointerType,target:e.target}))}));
    }
   }finally{
    writeFileSync(out+"/"+mode.name+".json",JSON.stringify({sha,mode,receipts},null,2));
    await info.attach(mode.name,{body:Buffer.from(JSON.stringify(receipts)),contentType:"application/json"});
   }
   // Diagnostic observations remain red where original interactions fail.
   expect(receipts.map(r=>r.passed), "Original activation outcomes; see observation receipts").toEqual([true,true,true,true]);
  });
