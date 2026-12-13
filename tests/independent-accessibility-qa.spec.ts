import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { defaultBusinessProfile, defaultUserPreferences } from "../src/utils/businessSetup";

/**
 * Independent acceptance on the real React/SQLite presentation.
 * Source base: 7bbc553463d089e9a20841448ead077b9b8c2f5a.
 * Non-destructive isolated SQLite fixture via playwright.config.ts.
 * This is browser/WebView evidence, NOT native Android IME evidence.
 */
test.use({ hasTouch: true, deviceScaleFactor: 1, actionTimeout: 7000 });
const widths = [
  [320, 700], [360, 800], [393, 852],
  [412, 915], [427, 952], [768, 1024],
] as const;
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

async function scan(page: Page, stage: string, theme: string, motion: string): Promise<Scan> {
  return page.evaluate(({stage,theme,motion}) => {
    const screen = document.querySelector<HTMLElement>('[data-testid="device-screen"]');
    const root = (document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]') ??
      document.querySelector<HTMLElement>('[data-flow-current="true"]') ??
      document.querySelector<HTMLElement>('.nasqo-app') ?? document.body);
    const visible = (el: Element) => {
      const e = el as HTMLElement, c = getComputedStyle(e), r=e.getBoundingClientRect();
      return c.display !== "none" && c.visibility !== "hidden" && Number(c.opacity) > 0 &&
        r.width > 0 && r.height > 0 && !e.closest('[aria-hidden="true"],[inert]');
    };
    const controls = [...root.querySelectorAll<HTMLElement>('button,input,select,textarea,[role="button"],[role="link"]')]
      .filter(e => visible(e) && !e.matches(':disabled,[aria-disabled="true"]'));
    const clean = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 100);
    const unnamed = controls.filter(e => !(e.getAttribute("aria-label")?.trim() ||
      e.getAttribute("aria-labelledby")?.trim() || e.getAttribute("title")?.trim() ||
      e.getAttribute("placeholder")?.trim() || e.getAttribute("value")?.trim() ||
      (e as HTMLInputElement).labels?.length || clean(e.innerText ?? "")))
      .map(e => e.tagName.toLowerCase() + ":" + (e.dataset.testid || e.className.toString().slice(0,55))).slice(0, 40);
    const clipped = controls.filter(e => {
      const r=e.getBoundingClientRect();
      const boundary=screen?.getBoundingClientRect();
      return Boolean(boundary && r.width>1 && (r.left < boundary.left-1 || r.right > boundary.right+1) &&
        r.bottom > boundary.top && r.top < boundary.bottom);
    }).map(e=>e.dataset.testid || e.getAttribute("aria-label") || clean(e.innerText ?? "")).slice(0,35);

    function parse(s: string): [number,number,number,number] | null {
      const parts=s.match(/[-+]?\d*\.?\d+/g)?.map(Number);
      if (!parts || parts.length<3) return null;
      return [parts[0],parts[1],parts[2],parts[3]??1];
    }
    function luminance(c: [number,number,number,number]): number {
      const a=c.slice(0,3).map(x=>{const v=x/255;return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)});
      return .2126*a[0]+.7152*a[1]+.0722*a[2];
    }
    function background(el: Element): [number,number,number,number] | null {
      // Only accept a solid opaque painted layer: gradients/translucency are
      // INDETERMINATE, not falsely claimed as passing WCAG.
      for (let p: Element|null=el; p; p=p.parentElement) {
        const c=getComputedStyle(p);
        if (c.backgroundImage!=="none") return null;
        const v=parse(c.backgroundColor);
        if (v && v[3]===1) return v;
        if (v && v[3]>0) return null;
      }
      return [255,255,255,1];
    }
    const entries: Scan["sampledContrast"] = [];
    let indeterminate=0;
    const nodes=[...root.querySelectorAll<HTMLElement>('h1,h2,h3,p,label,button,small,th,td,[role="alert"],.exec-kpi-label,.exec-kpi-value')];
    for (const el of nodes) {
      if (entries.length >= 70) break;
      if (!visible(el) || el.matches(':disabled,[aria-disabled="true"]')) continue;
      if (![...el.childNodes].some(node=>node.nodeType===Node.TEXT_NODE && node.textContent?.trim())) continue;
      const text=clean([...el.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join(" "));
      if (!text) continue;
      const c=getComputedStyle(el),fg=parse(c.color),bg=background(el);
      if (!fg || !bg || fg[3]!==1) { indeterminate++; continue; }
      const L1=luminance(fg),L2=luminance(bg);
      const ratio=(Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05);
      const large=parseFloat(c.fontSize)>=24 || (parseFloat(c.fontSize)>=18.66 && Number(c.fontWeight)>=700);
      entries.push({text, ratio:Math.round(ratio*100)/100, minimum:large?3:4.5,
        tag:el.tagName.toLowerCase(), color:c.color, background:`rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`});
    }
    return {
      stage,width:innerWidth,height:innerHeight,theme,motion,
      documentOverflowPx:Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth),
      deviceOverflowPx:screen?Math.max(0,screen.scrollWidth-screen.clientWidth):-1,
      unnamedControls:unnamed,horizontallyClipped:clipped,
      sampledContrast:entries, lowContrast:entries.filter(e=>e.ratio+0.005 < e.minimum),
      indeterminate,
    };
  }, {stage,theme,motion});
}

async function keyboardFocusCheck(page: Page) {
  await page.keyboard.press("Tab");
  return page.evaluate(() => {
    const el=document.activeElement as HTMLElement | null;
    if (!el || el===document.body) return {focus:"none",name:"",hidden:false,indicator:false};
    const c=getComputedStyle(el),name=el.getAttribute("aria-label") || el.getAttribute("title") ||
      (el.innerText||"").trim().replace(/\s+/g," ").slice(0,60) || (el as HTMLInputElement).labels?.[0]?.textContent?.trim() || "";
    return {focus:el.dataset.testid || el.tagName, name,
      hidden:Boolean(el.closest('[inert],[aria-hidden="true"]')),
      indicator:(c.outlineStyle!=="none" && parseFloat(c.outlineWidth)>0) ||
        (c.boxShadow!=="none") || (c.borderStyle!=="none" && parseFloat(c.borderWidth)>0)};
  });
}

for (const [width,height] of widths) {
  test(`real UI accessibility, focus and responsive surfaces at ${width}px`, async ({page,baseURL}, info) => {
    test.setTimeout(150_000);
    await page.setViewportSize({width,height});
    await setup(page,baseURL);
    const samples: Scan[]=[];
    const failures: string[]=[];
    const keyState: unknown[]=[];
    for (const theme of ["light","dark"] as const) {
      await setTheme(page,theme);
      for (const motion of ["no-preference","reduce"] as const) {
        const label=`${width}-${theme}-${motion==="reduce"?"reduced":"normal"}`;
        try {
          await openHome(page,theme,motion);
          // Assert actual viewport, not a fabricated fallback screen.
          expect(await page.getByTestId("device-screen").isVisible()).toBe(true);
          const home=await scan(page,"home",theme,motion);
          samples.push(home);
          const focus=await keyboardFocusCheck(page);
          keyState.push({label,...focus});
          if (focus.hidden) failures.push(`${label}: focus entered a parked/hidden scene`);
          await page.screenshot({path:`${output}/screens/${label}-home.png`,fullPage:false});

          // Supplement the already accepted Home-only screenshots with a
          // different interactive surface for each theme/motion pair.
          if (theme==="light" && motion==="no-preference") {
            await page.getByTestId("user-action-shortcuts").getByRole("button",{name:"فاتورة شراء",exact:true}).tap();
            const invoice=page.getByTestId("invoice-modal");
            await expect(invoice.getByRole("dialog")).toBeVisible();
            await expect(invoice.getByTestId("invoice-item-search")).toBeVisible();
            samples.push(await scan(page,"invoice-dialog",theme,motion));
            await page.screenshot({path:`${output}/screens/${label}-invoice.png`});
            await invoice.getByRole("button",{name:"إغلاق",exact:true}).tap();
            await expect(invoice).toBeHidden();
          } else if (theme==="dark" && motion==="no-preference") {
            await page.getByLabel("فتح القائمة",{exact:true}).tap();
            const drawer=page.getByLabel("قائمة نسقو",{exact:true});
            await expect(drawer).toBeVisible();
            samples.push(await scan(page,"drawer",theme,motion));
            await page.screenshot({path:`${output}/screens/${label}-drawer.png`});
          } else if (theme==="light" && motion==="reduce") {
            await page.getByRole("button",{name:"تفضيلات الرئيسية"}).tap();
            const dialog=page.getByRole("dialog",{name:"تفضيلات الرئيسية"});
            await expect(dialog).toBeVisible();
            samples.push(await scan(page,"preferences-dialog",theme,motion));
            await page.screenshot({path:`${output}/screens/${label}-preferences.png`});
            await page.getByRole("button",{name:"إغلاق التفضيلات"}).tap();
            await expect(dialog).toBeHidden();
          } else {
            await page.getByTestId("home-nav-services").tap();
            await page.getByTestId("erp-mod-btn-erp-finance").tap();
            await expect(page.getByTestId("erp-trial-balance-card")).toBeVisible({timeout:20_000});
            samples.push(await scan(page,"financial-report",theme,motion));
            await page.screenshot({path:`${output}/screens/${label}-report.png`});
            await page.route("**/reports/trial-balance?**",route=>route.fulfill({
              status:503,contentType:"application/json",body:JSON.stringify({error:"عطل اصطناعي في التقرير"}),
            }));
            await page.getByTestId("erp-finance-period-select").selectOption("monthly");
            await expect(page.getByRole("button",{name:"إعادة المحاولة",exact:true})).toBeVisible();
            samples.push(await scan(page,"report-error",theme,motion));
            await page.screenshot({path:`${output}/screens/${label}-error.png`});
            await page.unroute("**/reports/trial-balance?**");
          }
        } catch(error) {
          failures.push(`${label}: ${error instanceof Error?error.message:String(error)}`);
          await page.screenshot({path:`${output}/screens/${label}-failure.png`}).catch(()=>undefined);
        }
      }
    }
    for (const s of samples) {
      if(s.documentOverflowPx>1 || s.deviceOverflowPx>1)
        failures.push(`${s.width}/${s.stage}/${s.theme}/${s.motion}: page overflow ${s.documentOverflowPx}px, device overflow ${s.deviceOverflowPx}px`);
      if(s.unnamedControls.length)
        failures.push(`${s.width}/${s.stage}/${s.theme}: ${s.unnamedControls.length} unnamed controls: ${s.unnamedControls.slice(0,5).join(",")}`);
      if(s.horizontallyClipped.length)
        failures.push(`${s.width}/${s.stage}/${s.theme}: controls horizontally clipped: ${s.horizontallyClipped.slice(0,5).join(",")}`);
      if(s.lowContrast.length)
        failures.push(`${s.width}/${s.stage}/${s.theme}: ${s.lowContrast.length} low-contrast text samples, first=${JSON.stringify(s.lowContrast[0])}`);
    }
    const result={historicalBase:"7bbc553463d089e9a20841448ead077b9b8c2f5a",sourceBase:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),width,height,
      platform:"React Web/Browser; not native IME",supportedDirections:["ar-RTL"],embeddedBilingualLtr:"SEPARATE_FINANCIAL_BIDI_SUITE",
      englishWorkspaceLocale:"UNSUPPORTED_NOT_ACCEPTED",samples,focus:keyState,failures};
    writeFileSync(`${output}/acceptance-${width}.json`,JSON.stringify(result,null,2));
    await info.attach(`accessibility-${width}`,{body:Buffer.from(JSON.stringify(result,null,2)),contentType:"application/json"});
    expect(failures, "Actionable accessibility and responsive findings are in acceptance JSON/screenshots").toEqual([]);
  });
}
