import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { prepareOperationalReference, prepareFinancialReference, verifyOP18, verifyOP09 } from "./reference-current-contracts";
import { businessToday } from "../src/utils/businessSetup";

test.use({viewport:{width:393,height:852},deviceScaleFactor:1,hasTouch:true,channel:"chrome"});
test.setTimeout(120000);
const ws="/api/db/workspace/local-erp-workspace";
const headers={"X-NASQO-CSRF":"1"};
const active=(p:Page)=>p.getByTestId("flow-current");
const drawer=(p:Page)=>p.getByLabel("قائمة نسقو",{exact:true});
const btn=(p:Page,name:string)=>drawer(p).getByRole("button",{name,exact:true});

async function snapshot(p:Page){
  const s=await p.request.get("/api/db/status");expect(s.status()).toBe(200);
  expect((await s.json()).dbName).toBe("test-results/playwright-test.sqlite");
  const db=new DatabaseSync("test-results/playwright-test.sqlite",{readOnly:true});
  try{
    expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{integrity_check:"ok"}]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    const tables=["accounts","inventory_items","warehouses","ledger_entries","invoice_lines","journal_entries","journal_entry_lines","cashboxes","issued_document_numbers"];
    return Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT * FROM "+t+" ORDER BY 1,2").all()]));
  }finally{db.close();}
}
async function boot(p:Page){
  await p.goto("/?autostart=1",{waitUntil:"networkidle"});
  await expect(active(p).getByTestId("dashboard-screen")).toBeVisible();
  await expect(p.getByTestId("home-freshness")).toContainText("محدّث من السجلات",{timeout:30000});
}
async function back(p:Page){
  await p.getByTestId("flow-fixed-header").getByRole("button",{name:"رجوع",exact:true}).tap();
}
async function openDrawer(p:Page){
  await p.getByLabel("فتح القائمة",{exact:true}).tap();
  await expect(drawer(p)).toBeVisible();
}
async function navigate(p:Page,name:string){
  await openDrawer(p);
  await btn(p,name).scrollIntoViewIfNeeded();await btn(p,name).tap();
  await expect(drawer(p)).toBeHidden();
}
async function tools(p:Page){
  await p.getByRole("button",{name:"المزيد",exact:true}).tap();
  await expect(drawer(p)).toBeVisible();
  await btn(p,"أدوات العمل الموسعة").tap();
  await expect(active(p).getByTestId("workspace-tools-screen")).toBeVisible();
}
async function shot(p:Page,info:TestInfo,name:string){
  const file=info.outputPath(name+".png");
  await p.screenshot({path:file,animations:"disabled"});
  await info.attach(name,{path:file,contentType:"image/png"});
}
function observe(p:Page){
  const external:string[]=[],errors:string[]=[],downloads:string[]=[],writes:string[]=[];
  let fileChoosers=0,popups=0;
  p.on("pageerror",e=>errors.push(e.message));
  p.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
  p.on("download",d=>downloads.push(d.suggestedFilename()));
  p.on("filechooser",()=>fileChoosers++);
  p.on("popup",()=>popups++);
  p.on("request",q=>{if(!["GET","HEAD","OPTIONS"].includes(q.method()))writes.push(q.method()+" "+new URL(q.url()).pathname);});
  const install=()=>p.context().route(/^https?:\/\//,route=>{
    const u=new URL(route.request().url());
    if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return route.continue();
    external.push(u.origin);return route.abort();
  });
  return {install,external,errors,downloads,writes,get fileChoosers(){return fileChoosers},get popups(){return popups},
    assertSafe(expectedDownloads=0,expectedChoosers=0){
      expect(external).toEqual([]);expect(errors).toEqual([]);
      expect(downloads).toHaveLength(expectedDownloads);expect(fileChoosers).toBe(expectedChoosers);
      expect(popups).toBe(0);
    }};
}
async function saveEvidence(info:TestInfo,name:string,data:unknown){
  await info.attach(name,{body:JSON.stringify(data,null,2),contentType:"application/json"});
}
async function seed(p:Page,url:string|undefined){await prepareOperationalReference(p,url);await boot(p);}
async function drawerInventory(p:Page){
  return {buttons:await drawer(p).locator(".drawer-sections button").allTextContents(),groups:await drawer(p).locator(".drawer-sections h3").allTextContents()};
}

test("design-qa:8 — supplemental primary account, purchase, currency and local settings flow",async({page,baseURL},info)=>{
  info.annotations.push({type:"nasqo-original-case",description:"design-qa:8"});
  await prepareOperationalReference(page,baseURL);
  const current=await (await page.request.get(ws)).json();
  const warehouseId=current.workspace.userPreferences.defaultWarehouseId;
  const response=await page.request.post(ws+"/accounts",{headers,data:{account:{name:"QA Home Credit",category:"purchases",currency:"ريال",isCashAccount:false}}});
  expect(response.status()).toBe(201);const {account}=await response.json();
  const invoice=await page.request.post(ws+"/ledger",{headers,data:{entry:{warehouseId,accountId:account.id,accountName:account.name,kind:"invoice",invoiceContent:"free",payment:"credit",direction:"credit",currency:"ريال",exchangeRate:1,amount:30,entryDate:businessToday("Asia/Aden"),details:"QA Home Credit invoice"}}});
  expect(invoice.status()).toBe(201);
  const before=await snapshot(page);const ob=observe(page);await ob.install();
  await boot(page);
  const box=await page.getByTestId("device-screen").boundingBox();expect(box?.width).toBe(393);expect(box?.height).toBe(852);
  await shot(page,info,"design-home");
  await tools(page);
  await active(page).getByRole("button",{name:"كشف حساب",exact:true}).tap();
  const picker=page.getByTestId("account-picker-modal");await expect(picker).toBeVisible();
  await shot(page,info,"design-picker");
  await picker.getByRole("button",{name:"إلغاء",exact:true}).tap();await expect(picker).toBeHidden();
  await active(page).getByRole("button",{name:"كشف حساب",exact:true}).tap();
  await picker.getByRole("button",{name:"إضافة حساب",exact:true}).tap();
  const compact=page.getByTestId("account-form-compact");await expect(compact).toBeVisible();
  await shot(page,info,"design-compact-account");
  await compact.getByRole("button",{name:"إلغاء",exact:true}).tap();await expect(compact).toBeHidden();
  await boot(page);
  await page.getByTestId("home-module-purchases").tap();
  await expect(active(page).getByTestId("purchases-screen")).toBeVisible();
  const fab=active(page).getByLabel("إضافة مورد أو عملية",{exact:true});await fab.tap();
  const menu=page.getByTestId("purchase-create-menu");await expect(menu).toBeVisible();await shot(page,info,"design-purchases-create");
  await fab.tap();await expect(menu).toBeHidden();
  const daily=active(page).getByRole("button",{name:"يومي",exact:true});await daily.tap();await expect(daily).toHaveAttribute("aria-pressed","true");
  const vendor=active(page).getByRole("button",{name:"فتح كشف QA Home Credit",exact:true});
  await vendor.tap();await expect(active(page).getByTestId("supplier-screen")).toBeVisible();
  await shot(page,info,"design-supplier");
  await page.getByLabel("إضافة سند",{exact:true}).tap();
  const voucher=page.getByTestId("transaction-modal");await expect(voucher).toBeVisible();
  await shot(page,info,"design-voucher");await voucher.getByRole("button",{name:"إلغاء",exact:true}).tap();await expect(voucher).toBeHidden();
  await page.getByLabel("تصدير",{exact:true}).tap();await expect(page.getByTestId("export-menu")).toBeVisible();
  await shot(page,info,"design-export");await page.getByLabel("إغلاق قائمة التصدير",{exact:true}).tap({position:{x:360,y:700}});await expect(page.getByTestId("export-menu")).toBeHidden();
  await back(page);await expect(active(page).getByTestId("purchases-screen")).toBeVisible();
  await back(page);await expect(active(page).getByTestId("dashboard-screen")).toBeVisible();
  await navigate(page,"صرف عملات");await expect(active(page).getByTestId("currency-screen")).toBeVisible();
  await shot(page,info,"design-currency");
  await page.getByTestId("currency-account-add").tap();const extended=page.getByTestId("account-form-extended");
  await expect(extended).toBeVisible();await shot(page,info,"design-extended-account");
  await extended.getByRole("button",{name:"إلغاء",exact:true}).tap();await expect(extended).toBeHidden();
  await boot(page);await navigate(page,"الرسائل الفورية واتساب");
  const wa=page.getByTestId("whatsapp-settings-screen");await expect(wa).toBeVisible();
  const state=await (await page.request.get(ws)).json();
  await wa.getByTestId("whatsapp-phone").fill("000000");await expect(wa.getByTestId("whatsapp-phone")).toBeFocused();
  await wa.getByRole("button",{name:"رجوع",exact:true}).tap();
  await expect(active(page).getByTestId("dashboard-screen")).toBeVisible();
  await navigate(page,"الرسائل الفورية واتساب");
  await expect(wa.getByTestId("whatsapp-phone")).toHaveValue(state.workspace.whatsappPhone??"");
  await shot(page,info,"design-whatsapp");
  expect(await snapshot(page)).toEqual(before);ob.assertSafe();
  await saveEvidence(info,"safety",{external:ob.external,errors:ob.errors,downloads:ob.downloads,mutationRequests:ob.writes,financialTablesUnchanged:true});
});

test("fifth-reference-qa:31 — owner approved fixed Home and secondary shop/account group",async({page,baseURL},info)=>{
  info.annotations.push({type:"nasqo-original-case",description:"fifth-reference-qa:31"});
  await prepareOperationalReference(page,baseURL);const before=await snapshot(page);const ob=observe(page);await ob.install();await boot(page);
  const home=active(page).getByTestId("dashboard-screen");
  const ids=["home-kpis","user-action-shortcuts","home-modules","home-alerts","home-recent"];
  const order=await home.evaluate((el,ids)=>ids.map(id=>Array.from(el.querySelectorAll("[data-testid]")).indexOf(el.querySelector('[data-testid="'+id+'"]')!)),ids);
  expect(order.every((n,i)=>n>=0&&(i===0||n>order[i-1]))).toBe(true);
  await expect(home.getByTestId("home-kpis").getByRole("button")).toHaveCount(4);
  await expect(home.locator('[data-testid^="home-action-"]')).toHaveCount(5);
  await expect(home.getByTestId("home-modules").getByRole("button")).toHaveCount(8);
  expect(await home.getByTestId("home-alerts").getByRole("button").count()).toBeLessThanOrEqual(5);
  expect(await home.getByTestId("home-recent").getByRole("button").count()).toBeLessThanOrEqual(5);
  await expect(home.getByTestId("home-kpi-purchases")).toContainText("175");
  for(const width of [393,412]){
    await page.setViewportSize({width,height:852});
    const g=await home.evaluate(el=>({w:el.clientWidth,scroll:el.scrollWidth,dir:getComputedStyle(el).direction}));
    expect(g.dir).toBe("rtl");expect(g.scroll).toBeLessThanOrEqual(g.w+1);
    await expect.poll(async()=>(await page.getByTestId("device-screen").boundingBox())?.width).toBe(width);
    await shot(page,info,"fixed-home-"+width);
  }
  await page.setViewportSize({width:393,height:852});
  await page.getByTestId("home-action-sale").tap();const invoice=page.getByTestId("invoice-modal");
  await expect(invoice).toBeVisible();await invoice.getByRole("button",{name:"إغلاق",exact:true}).tap();await expect(invoice).toBeHidden();
  await page.getByTestId("home-nav-center-fab").tap();const sheet=page.getByTestId("home-quick-sheet");
  await expect(sheet).toBeVisible();
  for(const id of ["transfer","barcode","invoice","voucher"])await expect(sheet.getByTestId("home-quick-"+id)).toBeInViewport();
  await shot(page,info,"current-quick-sheet");await page.getByTestId("home-nav-center-fab").tap();await expect(sheet).toBeHidden();
  await tools(page);
  // Original action semantics are relocated, not merely renamed.
  const workbench=active(page).getByTestId("workspace-tools-screen");
  const relocated=["سند جديد","حوالة جديدة","كشف حساب","قيد بسيط","الحركة اليومية","صناديق النقدية","فاتورة جديدة","صرف عملات"];
  for(const label of relocated){const action=workbench.getByRole("button",{name:label,exact:true});await expect(action).toHaveCount(1);await action.scrollIntoViewIfNeeded();await expect(action).toBeInViewport();}
  await back(page);await expect(active(page).getByTestId("dashboard-screen")).toBeVisible();
  await page.getByTestId("flow-fixed-header").getByRole("button",{name:"بحث",exact:true}).tap();
  const searchPicker=page.getByTestId("account-picker-modal");await expect(searchPicker).toBeVisible();await searchPicker.getByRole("button",{name:"إلغاء",exact:true}).tap();
  await tools(page);
  const shop=active(page).getByTestId("account-groups-table").getByRole("button",{name:/المحل/}).first();
  await shop.tap();
  await expect(active(page).getByTestId("purchases-screen")).toContainText("QA Indigo");
  await shot(page,info,"shop-current-group");
  await back(page);await expect(active(page).getByTestId("workspace-tools-screen")).toBeVisible();
  await back(page);await expect(active(page).getByTestId("dashboard-screen")).toBeVisible();
  expect(await snapshot(page)).toEqual(before);ob.assertSafe();
  await saveEvidence(info,"safety",{financialTablesUnchanged:true,external:ob.external,order});
});

test("fifth-reference-qa:85 — current drawer geometry, dismissal, scroll, WhatsApp and warehouses",async({page,baseURL},info)=>{
  info.annotations.push({type:"nasqo-original-case",description:"fifth-reference-qa:85"});
  await prepareOperationalReference(page,baseURL);const before=await snapshot(page);const ob=observe(page);await ob.install();await boot(page);await openDrawer(page);
  await expect(drawer(page).locator(".drawer-brand-hero")).toContainText("QA Shop");
  await expect(drawer(page).locator(".drawer-brand-hero img")).toHaveAttribute("alt","شعار نسقو برو");
  const d=await drawer(page).boundingBox(),s=await page.getByTestId("device-screen").boundingBox(),h=await page.getByTestId("flow-fixed-header").boundingBox();
  expect(d).not.toBeNull();expect(s).not.toBeNull();expect(h).not.toBeNull();
  // Owner UIUX-AUTONOMY-20261212 expressly supersedes exact legacy geometry.
  expect(d!.width).toBeGreaterThan(0);expect(d!.width).toBeLessThanOrEqual(s!.width+1);
  expect(d!.x+d!.width).toBeCloseTo(s!.x+s!.width,0);
  const inventory=await drawerInventory(page);
  await shot(page,info,"drawer-top");
  await page.getByLabel("إغلاق القائمة",{exact:true}).tap({position:{x:20,y:250}});await expect(drawer(page)).toBeHidden();
  await navigate(page,"الرسائل الفورية واتساب");
  await expect(page.getByTestId("whatsapp-settings-screen")).toBeVisible();
  await page.getByTestId("whatsapp-settings-screen").getByRole("button",{name:"رجوع",exact:true}).tap();await expect(active(page).getByTestId("dashboard-screen")).toBeVisible();
  await openDrawer(page);
  const scroll=drawer(page).locator(".drawer-scroll .mobile-scroll");
  const sb=await scroll.boundingBox();expect(sb).not.toBeNull();
  await btn(page,"تسجيل الخروج").scrollIntoViewIfNeeded();
  await expect.poll(()=>scroll.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
  await btn(page,"المخازن").scrollIntoViewIfNeeded();await expect(btn(page,"المخازن")).toBeInViewport();
  expect((await page.getByTestId("flow-fixed-header").boundingBox())?.y).toBeCloseTo(h!.y,0);
  await shot(page,info,"drawer-scrolled");
  await btn(page,"المخازن").tap();await expect(drawer(page)).toBeHidden();
  await expect(active(page).getByTestId("warehouses-screen")).toContainText("QA North");
  expect(await snapshot(page)).toEqual(before);ob.assertSafe();
  await saveEvidence(info,"drawer-geometry-and-inventory",{drawer:d,screen:s,header:h,ratio:d!.width/s!.width,startsBelowHeader:d!.y>=h!.y+h!.height-1,inventory,financialTablesUnchanged:true});
});

test("sixth-reference-qa:81 — real lower account destinations and explicit import cancellation",async({page,baseURL},info)=>{
  info.annotations.push({type:"nasqo-original-case",description:"sixth-reference-qa:81"});
  await prepareOperationalReference(page,baseURL);const before=await snapshot(page);const ob=observe(page);await ob.install();await boot(page);
  await openDrawer(page);
  const inventory=await drawerInventory(page);
  for(const label of ["دليل الحسابات","إدارة العملات","استيراد الحسابات من ملف","تسجيل الخروج"]){
    await btn(page,label).scrollIntoViewIfNeeded();await expect(btn(page,label)).toBeInViewport();
  }
  await shot(page,info,"drawer-lower");
  await btn(page,"دليل الحسابات").tap();const groups=page.getByTestId("account-groups-modal");await expect(groups).toBeVisible();
  await shot(page,info,"account-groups");await groups.getByRole("button",{name:"إغلاق",exact:true}).tap();await expect(groups).toBeHidden();
  await boot(page);await navigate(page,"إدارة العملات");const currencies=page.getByTestId("currencies-modal");await expect(currencies).toBeVisible();
  await shot(page,info,"currencies");await currencies.getByRole("button",{name:"إغلاق العملات",exact:true}).tap();
  await boot(page);await openDrawer(page);expect(ob.fileChoosers).toBe(0);
  const chooser=page.waitForEvent("filechooser");await btn(page,"استيراد الحسابات من ملف").tap();await chooser;
  await expect(drawer(page)).toBeHidden(); // Do not choose a file; explicit action alone must not write.
  expect(await snapshot(page)).toEqual(before);ob.assertSafe(0,1);
  await saveEvidence(info,"lower-destinations",{inventory,explicitChooser:ob.fileChoosers,financialTablesUnchanged:true});
});

test("seventh-reference-qa:65 — real backup/settings help, cancellation and export evidence",async({page,baseURL},info)=>{
  info.annotations.push({type:"nasqo-original-case",description:"seventh-reference-qa:65"});
  await prepareFinancialReference(page,baseURL);const before=await snapshot(page);const ob=observe(page);await ob.install();await boot(page);
  await navigate(page,"الإعدادات");await page.getByTestId("settings-tab-database").tap();
  const panel=page.getByTestId("settings-panel-database");await expect(panel).toBeVisible();
  await expect(page.getByTestId("settings-restore-backup-btn")).toBeEnabled();
  await shot(page,info,"backup-current-settings");
  await page.getByTestId("settings-backup-modal-btn").tap();
  const modal=page.getByTestId("backup-name-modal");await expect(modal).toBeVisible();
  await modal.getByTestId("backup-name-input").fill("QA-cancelled");
  await expect(modal.getByTestId("backup-save-local-btn")).toBeEnabled();await shot(page,info,"backup-cancel");
  await modal.getByRole("button",{name:"إغلاق",exact:true}).tap();await expect(modal).toBeHidden();
  const help=panel.getByRole("button",{name:"إرشادات النسخ الاحتياطي والحفظ",exact:true});
  await help.scrollIntoViewIfNeeded();await help.tap();
  await expect(panel).toContainText("أبرز الإرشادات");await expect(panel).toContainText("SQLite");
  await shot(page,info,"current-help");
  expect(await snapshot(page)).toEqual(before);ob.assertSafe();
  // Reuse the existing pinned real export acceptance, not a preview assertion.
  await verifyOP18(page);
  await shot(page,info,"backup-explicit-download");
  ob.assertSafe(1,0);
  await saveEvidence(info,"backup-evidence",{cancelAndHelpUnchanged:true,explicitDownloads:ob.downloads,manifestChecksumAndFinancialRowsVerifiedBy:"unchanged verifyOP18"});
});

test("unresolved original drawer assertions — explicit owner disposition gate",async({page,baseURL},info)=>{
  info.annotations.push({type:"nasqo-original-case",description:"design-qa:8; fifth-reference-qa:85; sixth-reference-qa:81; seventh-reference-qa:65"});
  await seed(page,baseURL);const before=await snapshot(page);const ob=observe(page);await ob.install();await openDrawer(page);
  const inv=await drawerInventory(page);
  const originalOrder=["اللغة ومظهر التطبيق","الإشعارات","الرسائل الفورية SMS","الرسائل الفورية واتساب","التقارير","عروض الأسعار","الطلبيات","سلة المحذوفات","الإعدادات"];
  const originalGroups=["المخازن","الحسابات","النسخ الاحتياطي","جوجل درايف","ملفات الصور المرفقة","أخرى","عن التطبيق"];
  const oldControls=["التفعيل","حفظ نسخة احتياطية على التليجرام","نسخ مجلد الصور إلى جوجل درايف","استعادة الصور من جوجل درايف","مشاركة مجلد الصور","شرح عن التطبيق على اليوتيوب","شروط الخدمة","سياسة الخصوصية","تواصل معنا","تحديث التطبيق","مشاركة التطبيق","عن التطبيق","قيم التطبيق"];
  const missing=oldControls.filter(label=>!inv.buttons.map(x=>x.trim()).includes(label));
  await shot(page,info,"residual-drawer-top");
  await btn(page,"تسجيل الخروج").scrollIntoViewIfNeeded();await shot(page,info,"residual-drawer-bottom");
  const d=await drawer(page).boundingBox(),h=await page.getByTestId("flow-fixed-header").boundingBox();
  await saveEvidence(info,"unapproved-residuals",{originalOrder,observedOrder:inv.buttons,originalGroups,observedGroups:inv.groups,missing,drawer:d,header:h,scope:"absence in the actual drawer, not proof of absence everywhere; owner disposition required"});
  expect(await snapshot(page)).toEqual(before);ob.assertSafe();
  // Keep the original assertions visible as unresolved. These are not a request
  // to resurrect preview-only functionality or make real activation/cloud calls.
  // Exact legacy order, grouping and pixel geometry are superseded by the
  // owner's UIUX-AUTONOMY directive (PR15 comment 7652922343). Missing functional
  // coverage is NOT automatically superseded by that visual authorization.
  expect.soft(missing,"original activation/about/photo/Telegram controls lacking exact drawer evidence or approved disposition").toEqual([]);
});
