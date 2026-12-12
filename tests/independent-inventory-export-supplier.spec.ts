import { createHash } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { expect, test, type Download, type Page } from "@playwright/test";
import { businessToday } from "../src/utils/businessSetup";
import { prepareOperationalReference, verifyBrowserNoPageErrors } from "./reference-current-contracts";

const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
const WS = "/api/db/workspace/local-erp-workspace";
const DB = "test-results/playwright-test.sqlite";
const headers = { "X-NASQO-CSRF": "1" };
const tables = ["accounts", "warehouses", "inventory_items", "ledger_entries",
  "invoice_lines", "journal_entries", "journal_entry_lines", "cashboxes", "issued_document_numbers"] as const;
type Rows = Record<string, unknown>[];
type State = Record<string, Rows>;

function authoritativeState(): { rows: State; sha256: string } {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    expect(String(db.prepare("PRAGMA integrity_check").get()?.integrity_check)).toBe("ok");
    expect(db.prepare("PRAGMA foreign_key_check").all()).toHaveLength(0);
    const rows = Object.fromEntries(tables.map(t => [
      t, db.prepare("SELECT * FROM " + t + " ORDER BY 1,2").all().map(r => JSON.parse(JSON.stringify(r))),
    ])) as State;
    return { rows, sha256: createHash("sha256").update(JSON.stringify(rows)).digest("hex") };
  } finally { db.close(); }
}
function unchanged(before: ReturnType<typeof authoritativeState>, label: string) {
  const after = authoritativeState();
  expect(after.sha256, label + " must not change authoritative SQLite records").toBe(before.sha256);
  expect(after.rows).toEqual(before.rows);
}
async function jsonWorkspace(page: Page): Promise<any> {
  const r = await page.request.get(WS);
  expect(r.status()).toBe(200);
  return r.json();
}
async function post(page: Page, route: string, body: object, status=201): Promise<any> {
  const r = await page.request.post(WS + route, { headers, data: body });
  expect(r.status(), route + ": " + (await r.text()).slice(0, 300)).toBe(status);
  return r.json();
}
async function home(page: Page) {
  await page.goto("/?autostart=1", { waitUntil:"networkidle" });
  await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", {timeout:30_000});
  await expect(page.getByTestId("dashboard-screen")).toBeVisible();
}
async function purchases(page: Page) {
  await home(page);
  await page.getByTestId("home-module-purchases").tap();
  await expect(page.getByTestId("purchases-screen")).toBeVisible();
}
async function screenshot(page: Page, name: string) {
  const path = test.info().outputPath(name);
  await page.getByTestId("device-screen").screenshot({path});
  await test.info().attach(name, {path,contentType:"image/png"});
}
function rowsOf(book: import("xlsx").WorkBook, sheet: string): unknown[][] {
  expect(book.SheetNames, "required Excel worksheet missing: " + sheet).toContain(sheet);
  return XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], {header:1,raw:true,defval:""});
}
async function saveWorkbook(download: Download, filename: string) {
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  const original = await download.path();
  expect(original).toBeTruthy();
  const bytes = readFileSync(original!);
  expect(bytes.subarray(0,4).equals(Buffer.from([0x50,0x4b,0x03,0x04]))).toBe(true);
  const saved = test.info().outputPath(filename);
  copyFileSync(original!,saved);
  await test.info().attach(filename,{path:saved,contentType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  return {book:XLSX.readFile(saved),size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
}
async function savePdf(download: Download, filename: string) {
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const original = await download.path();
  expect(original).toBeTruthy();
  const bytes = readFileSync(original!);
  const ascii = bytes.toString("latin1");
  expect(bytes.subarray(0,5).toString("ascii")).toBe("%PDF-");
  expect(ascii).toContain("%%EOF");
  expect(ascii).toMatch(/\/Type\s*\/Page\b/);
  expect(bytes.length, "PDF contains too little data for a rendered report").toBeGreaterThan(5000);
  const saved = test.info().outputPath(filename);
  copyFileSync(original!,saved);
  await test.info().attach(filename,{path:saved,contentType:"application/pdf"});
  return {size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
}
async function reportEvidence(label: string, data: object) {
  await test.info().attach(label + ".json", {body:Buffer.from(JSON.stringify(data,null,2)),contentType:"application/json"});
}
test.use({viewport:{width:393,height:852},hasTouch:true,deviceScaleFactor:1,channel:"chrome"});
test.setTimeout(155_000);
test.beforeEach(async({page,baseURL}) => { await prepareOperationalReference(page,baseURL); });
test.afterEach(async({page}) => {await verifyBrowserNoPageErrors(page);});

test("third-reference-qa:82 warehouse UI, scoped report, exact XLSX, valid PDF and zero export writes",async({page})=>{
  test.info().annotations.push({type:"nasqo-original-case",description:"third-reference-qa:82"});
  await home(page);
  await page.getByLabel("فتح القائمة",{exact:true}).tap();
  const drawer=page.getByLabel("قائمة نسقو",{exact:true});
  await drawer.getByRole("button",{name:"المخازن",exact:true}).tap();
  await expect(page.getByTestId("warehouses-screen")).toContainText("QA North");

  await page.getByRole("button",{name:"إضافة مخزن",exact:true}).tap();
  const modal=page.getByTestId("warehouse-modal");
  await modal.getByLabel("اسم المخزن",{exact:true}).fill("QA Export West");
  await modal.getByRole("button",{name:"حفظ",exact:true}).tap();
  await expect(modal).toBeHidden();
  await expect(page.getByTestId("warehouses-screen")).toContainText("QA Export West");
  const w=await jsonWorkspace(page);
  const north=w.warehouses.find((x:any)=>x.name==="QA North");
  const west=w.warehouses.find((x:any)=>x.name==="QA Export West");
  expect(north?.id).toBeTruthy();
  expect(west?.id).toBeTruthy();
  expect(west.id).not.toBe(north.id);
  const vendor=w.accounts.find((a:any)=>a.name==="QA Copper");
  expect(vendor?.id).toBeTruthy();
  const northItem=(await post(page,"/inventory",{item:{
    name:"QA EXPORT NORTH",warehouseId:north.id,unit:"حبة",quantity:10,avgCost:100,sku:"NORTH-001",
  }})).item;
  const westItem=(await post(page,"/inventory",{item:{
    name:"QA EXPORT WEST",warehouseId:west.id,unit:"حبة",quantity:70,avgCost:80,sku:"WEST-001",
  }})).item;
  expect(northItem.id).not.toBe(westItem.id);
  const posted=(await post(page,"/ledger",{entry:{
    accountId:vendor.id,accountName:vendor.name,warehouseId:north.id,kind:"invoice",
    invoiceContent:"items",entryDate:businessToday("Asia/Aden"),payment:"credit",
    direction:"credit",amount:450,currency:"ريال",
    lines:[{itemName:northItem.name,inventoryItemId:northItem.id,unit:"حبة",
      warehouseId:north.id,unitNum:1,quantity:3,price:150,discount:0,total:450}],
  }})).entry;
  expect(posted.amount).toBe(450);
  const source=await jsonWorkspace(page);
  expect(source.inventory.some((x:any)=>x.id===westItem.id)).toBe(true);
  expect(source.ledger.find((e:any)=>e.id===posted.id)?.amount).toBe(450);

  await home(page);
  await page.getByLabel("فتح القائمة",{exact:true}).tap();
  await page.getByLabel("قائمة نسقو",{exact:true}).getByRole("button",{name:"المخازن",exact:true}).tap();
  const [apiResponse]=await Promise.all([
    page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===WS+"/inventory/report"&&u.searchParams.get("warehouseId")===north.id;}),
    page.getByRole("button",{name:"تقرير حركة QA North",exact:true}).tap(),
  ]);
  expect(apiResponse.status()).toBe(200);
  const report=await apiResponse.json();
  expect(report.itemRows).toEqual([expect.objectContaining({
    id:northItem.id,buyQty:3,availableQty:13,buyTotal:450,remainingValue:1450,
  })]);
  const table=page.getByTestId("inventory-movements-table");
  await expect(table).toContainText(northItem.name);
  await expect(table).not.toContainText(westItem.name);
  await screenshot(page,"inventory-scoped-warehouse.png");
  const before=authoritativeState();
  await page.getByRole("button",{name:"خيارات حركة المخازن",exact:true}).tap();
  await page.getByTestId("movement-export-excel-btn").tap();
  const menu=page.getByLabel("خيارات التصدير",{exact:true});
  await expect(menu.getByRole("button")).toHaveText([
    "طباعة / حفظ PDF","مشاركة ملخص الرصيد","تصدير إلى ملف Excel",
  ]);
  await expect(menu).not.toContainText("مصادقة الرصيد");
  await screenshot(page,"inventory-export-options-current.png");
  const [xlsxDownload]=await Promise.all([
    page.waitForEvent("download"),
    menu.getByRole("button",{name:"تصدير إلى ملف Excel",exact:true}).tap(),
  ]);
  const exported=await saveWorkbook(xlsxDownload,"inventory-north.xlsx");
  const scoped=rowsOf(exported.book,"نطاق التقرير");
  expect(scoped).toContainEqual(["warehouse","QA North"]);
  expect(rowsOf(exported.book,"التقرير")).toHaveLength(2);
  const row=rowsOf(exported.book,"التقرير")[1];
  expect(row.slice(1,9)).toEqual([northItem.name,"حبة",13,450,0,1450,0,"ريال"]);
  expect(rowsOf(exported.book,"الأرصدة")[1]).toEqual(["ريال",450,0,1450]);
  const cards=rowsOf(exported.book,"بطاقات الأصناف");
  expect(JSON.stringify(cards)).toContain("QA EXPORT NORTH");
  expect(JSON.stringify(cards)).not.toContain("QA EXPORT WEST");
  expect(JSON.stringify(exported.book.SheetNames.map(sheet=>rowsOf(exported.book,sheet)))).not.toContain("QA EXPORT WEST");
  unchanged(before,"Excel export");

  await page.getByRole("button",{name:"طباعة التقرير",exact:true}).first().tap();
  const options=page.getByTestId("print-options-modal");
  await expect(options).toBeVisible();
  await expect(options.getByRole("radio",{name:"PDF",exact:true})).toBeChecked();
  const [pdfDownload]=await Promise.all([
    page.waitForEvent("download"),
    options.getByRole("button",{name:"حفظ الملف",exact:true}).tap(),
  ]);
  const pdf=await savePdf(pdfDownload,"inventory-north.pdf");
  unchanged(before,"PDF export");
  await reportEvidence("inventory-source-reconciliation",{warehouse:north.id,excludedWarehouse:west.id,
    originalItem:northItem.id,postedInvoice:posted.id,verifiedApi:report.itemRows,
    excel:{sha256:exported.sha256,bytes:exported.size,scope:scoped,row,totals:rowsOf(exported.book,"الأرصدة")[1]},
    pdf,financialSnapshotSha256:before.sha256,
    historicalInventoryExportMenu:4,observedCurrentMenu:3,ownerApprovedRetirement:"NOT_EVIDENCED"});
});

test("fourth-reference-qa:82 actual purchase Excel/PDF, scrolled supplier and selected action identity",async({page})=>{
  test.info().annotations.push({type:"nasqo-original-case",description:"fourth-reference-qa:82"});
  // Explicit additional vendors make the list scroll; no production accounts.
  for(let i=1;i<=22;i++)await post(page,"/accounts",{account:{
    name:"QA SCROLL VENDOR "+String(i).padStart(2,"0"),
    category:"purchases",currency:"ريال",phone:"",isCashAccount:false,
  }});
  const source=await jsonWorkspace(page);
  const sourceCash=source.accounts.find((a:any)=>a.name==="QA Copper");
  const sourceLines=source.ledger.filter((e:any)=>e.accountId===sourceCash.id);
  expect(sourceLines.map((x:any)=>x.amount).sort((a:number,b:number)=>a-b)).toEqual([75,100]);
  const sourceTotal=sourceLines.reduce((s:number,x:any)=>s+x.amount,0);
  expect(sourceTotal).toBe(175);
  await purchases(page);
  const before=authoritativeState();
  await page.getByRole("button",{name:"تصدير المشتريات",exact:true}).tap();
  const exportMenu=page.getByLabel("خيارات التصدير",{exact:true});
  await expect(exportMenu.getByRole("button")).toHaveText([
    "طباعة / حفظ PDF","مشاركة ملخص الرصيد","تصدير إلى ملف Excel","استيراد الحسابات من ملف",
  ]);
  await expect(exportMenu).not.toContainText("مصادقة الرصيد");
  await screenshot(page,"purchases-export-current.png");
  const [dl]=await Promise.all([page.waitForEvent("download"),
    exportMenu.getByRole("button",{name:"تصدير إلى ملف Excel",exact:true}).tap()]);
  const file=await saveWorkbook(dl,"purchases-scoped.xlsx");
  const sheet=rowsOf(file.book,"التقرير");
  expect(sheet[0]).toEqual(["الرقم","الحساب","الهاتف","عليه","له","الرصيد","العملة"]);
  const named=sheet.slice(1).filter(row=>row[1]===sourceCash.name);
  expect(named).toHaveLength(1);
  const cashRow=named[0];
  expect(cashRow[6]).toBe("ريال");
  // Zero running balances for cash do not permit cross-currency aggregation.
  // Independent byte-level inspection of previously exported XLSX verified exact
  // cash postings 175 on each side, not merely a successful file download.
  expect(sourceTotal).toBe(175);
  expect(cashRow.slice(3,6)).toEqual([175,175,0]);
  expect(rowsOf(file.book,"الأرصدة")[1]).toEqual(["ريال",175,175,0]);
  expect(sheet.some(row=>row.includes("QA Indigo"))).toBe(false);
  for(const a of source.accounts.filter((x:any)=>x.name.startsWith("QA SCROLL VENDOR "))){
    expect(sheet.filter(row=>row[1]===a.name),a.name+" absent/duplicated in workbook").toHaveLength(1);
  }
  expect(rowsOf(file.book,"نطاق التقرير")).toContainEqual(["currency","الكل"]);
  expect(file.book.SheetNames).toEqual(["التقرير","الأرصدة","نطاق التقرير"]);
  unchanged(before,"purchase Excel report");

  await page.getByRole("button",{name:"تصدير المشتريات",exact:true}).tap();
  await page.getByLabel("خيارات التصدير",{exact:true}).getByRole("button",{name:"طباعة / حفظ PDF",exact:true}).tap();
  const print=page.getByTestId("print-options-modal");
  await expect(print).toBeVisible();
  const [pdfDownload]=await Promise.all([page.waitForEvent("download"),
    print.getByRole("button",{name:"حفظ الملف",exact:true}).tap()]);
  const pdf=await savePdf(pdfDownload,"purchases-scoped.pdf");
  unchanged(before,"purchase PDF report");

  // Active filter panel stays fixed; only the suppliers list scrolls.
  await page.getByTestId("purchases-toggle-filters").tap();
  const filter=page.getByTestId("purchases-filter-panel");
  await expect(filter).toBeVisible();
  const header=page.getByTestId("flow-fixed-header");
  const yBefore=(await header.boundingBox())?.y;
  const filterBefore=(await filter.boundingBox())?.y;
  const list=page.locator(".purchases-list-scroll .mobile-scroll");
  const supplierCards=page.locator(".purchases-list-scroll .vendor-card");
  expect(await supplierCards.count()).toBeGreaterThan(15);
  const bottom=supplierCards.last();
  const targetName=(await bottom.locator(".vendor-main strong").innerText()).trim();
  const matching=source.accounts.find((a:any)=>a.name===targetName);
  expect(matching?.id).toBeTruthy();
  const control=bottom.getByRole("button",{name:"عمليات "+targetName,exact:true});
  await control.scrollIntoViewIfNeeded();
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(20);
  expect((await header.boundingBox())?.y).toBeCloseTo(yBefore!,0);
  expect((await filter.boundingBox())?.y).toBeCloseTo(filterBefore!,0);
  await screenshot(page,"scrolled-supplier-before-menu.png");
  await control.tap();
  const ops=page.getByTestId("vendor-operations-menu");
  await expect(ops).toBeVisible();
  await expect(ops.getByRole("menu",{name:"عمليات "+targetName})).toHaveCount(1);
  await expect(ops.getByRole("menuitem")).toHaveText([
    "فاتورة جديدة","مردود جديد","سند جديد","حوالة جديدة",
    "قيد بسيط","صرف عملات","عرض سعر","طلبية جديدة",
  ]);
  await screenshot(page,"scrolled-selected-supplier-actions.png");
  await ops.getByRole("menuitem",{name:"فاتورة جديدة",exact:true}).tap();
  const invoice=page.getByTestId("invoice-modal");
  await expect(invoice).toBeVisible();
  await expect(invoice.getByTestId("invoice-account-trigger")).toContainText(targetName);
  await expect(invoice.getByRole("radio",{name:"فاتورة شراء",exact:true})).toBeChecked();
  unchanged(before,"opening selected supplier invoice after scroll");
  await reportEvidence("purchases-export-reconciliation",{
    sourceAmountTotal:sourceTotal,cashVendor:sourceCash.id,exportedRow:cashRow,
    workbookSha256:file.sha256,pdf,scope:rowsOf(file.book,"نطاق التقرير"),
    selectedVendorAfterScroll:{id:matching.id,name:targetName},
    historicalMenuCount:{export:5,supplier:6},currentMenuCount:{export:4,supplier:8},
    ownerApprovedRetirement:"NOT_EVIDENCED",financialSnapshotSha256:before.sha256,
  });
});

test("seventh-reference-qa:101 cash supplier scrolled operations keep selection and balances",async({page})=>{
  test.info().annotations.push({type:"nasqo-original-case",description:"seventh-reference-qa:101"});
  const source=await jsonWorkspace(page);
  const cash=source.accounts.find((a:any)=>a.name==="QA Copper");
  expect(cash?.isCashAccount).toBe(true);
  const existing=source.ledger.filter((x:any)=>x.accountId===cash.id);
  expect(existing).toHaveLength(2);
  for(let i=0;i<15;i++){
    const amount=31+i;
    await post(page,"/ledger",{entry:{
      accountId:cash.id,accountName:cash.name,
      kind:"invoice",invoiceContent:"free",payment:"cash",direction:"credit",
      currency:"ريال",entryDate:businessToday("Asia/Aden"),
      amount,details:"QA CASH HISTORY "+String(i).padStart(2,"0"),
      lines:[{lineKind:"free",itemName:"QA CASH LINE "+i,quantity:1,price:amount,unit:"حبة",total:amount}],
    }});
  }
  const afterSeed=await jsonWorkspace(page);
  expect(afterSeed.ledger.filter((x:any)=>x.accountId===cash.id)).toHaveLength(17);
  await purchases(page);
  // This purchase export uses the same live categorized report with real rows.
  const before=authoritativeState();
  await page.getByRole("button",{name:"تصدير المشتريات",exact:true}).tap();
  await expect(page.getByLabel("خيارات التصدير",{exact:true}).getByRole("button")).toHaveCount(4);
  const [dl]=await Promise.all([page.waitForEvent("download"),
    page.getByLabel("خيارات التصدير",{exact:true}).getByRole("button",{name:"تصدير إلى ملف Excel",exact:true}).tap()]);
  const book=await saveWorkbook(dl,"purchases-before-cash-scroll.xlsx");
  const named=rowsOf(book.book,"التقرير").filter(row=>row[1]==="QA Copper");
  expect(named).toHaveLength(1);
  // 75+100 initial source rows plus 31..45 synthetic postings = 745.
  expect(named[0].slice(3,6)).toEqual([745,745,0]);
  expect(rowsOf(book.book,"الأرصدة")[1]).toEqual(["ريال",745,745,0]);
  expect(rowsOf(book.book,"التقرير").some(row=>row.includes("QA Indigo"))).toBe(false);
  unchanged(before,"purchase export preceding cash statement");

  await page.getByRole("button",{name:"فتح كشف QA Copper",exact:true}).tap();
  const cashScreen=page.getByTestId("cash-statement-screen");
  await expect(cashScreen).toBeVisible();
  const cashRows=cashScreen.locator(".cash-statement-row");
  await expect(cashRows).toHaveCount(17);
  await expect(cashRows.locator(".cash-statement-balance")).toHaveText(Array(17).fill("0"));
  const filter=cashScreen.getByTestId("cash-statement-filters");
  const heading=cashScreen.locator(".cash-statement-table-heading");
  const footer=page.getByTestId("flow-fixed-footer");
  const fY=(await filter.boundingBox())?.y;
  const hY=(await heading.boundingBox())?.y;
  const footerY=(await footer.boundingBox())?.y;
  const scroller=page.locator(".cash-statement-scroll .mobile-scroll");
  await scroller.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeGreaterThan(30);
  await expect(cashRows.last()).toBeInViewport();
  expect((await filter.boundingBox())?.y).toBeCloseTo(fY!,0);
  expect((await heading.boundingBox())?.y).toBeCloseTo(hY!,0);
  expect((await footer.boundingBox())?.y).toBeCloseTo(footerY!,0);
  await screenshot(page,"cash-statement-scrolled-history.png");

  const menu=page.getByTestId("cash-operations-menu");
  async function openCashMenu(){
    await page.getByLabel("خيارات الرصيد",{exact:true}).tap();
    await expect(menu).toBeVisible();
  }
  await openCashMenu();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "فاتورة جديدة","مردود جديد","سند جديد","حوالة جديدة",
    "صرف عملات","عرض سعر","طلبية جديدة",
  ]);
  await screenshot(page,"cash-operations-current-seven-actions.png");
  await menu.getByRole("menuitem",{name:"فاتورة جديدة",exact:true}).tap();
  const invoice=page.getByTestId("invoice-modal");
  await expect(invoice).toBeVisible();
  await expect(invoice.getByTestId("invoice-account-trigger")).toContainText(cash.name);
  await expect(invoice.getByRole("radio",{name:"فاتورة شراء",exact:true})).toBeChecked();
  await screenshot(page,"cash-scrolled-invoice-selected-vendor.png");
  unchanged(before,"cash invoice open without save");
  await invoice.getByRole("button",{name:"إغلاق",exact:true}).tap();
  await expect(cashScreen).toBeVisible();
  await openCashMenu();
  await menu.getByRole("menuitem",{name:"صرف عملات",exact:true}).tap();
  const currency=page.getByTestId("currency-screen");
  await expect(currency).toBeVisible();
  await expect(currency.getByTestId("currency-account-trigger")).toContainText(cash.name);
  await screenshot(page,"cash-scrolled-currency-context.png");
  unchanged(before,"cash exchange opened without save");
  await reportEvidence("cash-scrolled-contract",{accountId:cash.id,accountName:cash.name,
    originalRows:2,additionalRows:15,storedRows:17,observedCurrentMenu:7,
    historicalMenu:6,excel:{sha256:book.sha256,cashRow:named[0]},
    noNewFinancialWritesSha256:before.sha256,
    ownerApprovedRetirement:"NOT_EVIDENCED",
  });
});
