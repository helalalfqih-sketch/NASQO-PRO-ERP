import { test, expect, type Page, type Locator, type TestInfo } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { defaultBusinessProfile, defaultUserPreferences, businessToday } from '../src/utils/businessSetup';

const ws = '/api/db/workspace/local-erp-workspace';
const headers = {'X-NASQO-CSRF':'1'};
const dbPath = 'test-results/playwright-test.sqlite';
const sha = process.env.QA_SOURCE_SHA!;
const customerName = 'عميل اختبار 427';
test.use({ viewport:{width:427,height:952}, deviceScaleFactor:1, locale:'ar-YE', timezoneId:'Asia/Aden', colorScheme:'dark', reducedMotion:'reduce', hasTouch:false });
test.setTimeout(100_000);

const required = ['accounts','warehouses','inventory_items','ledger_entries','invoice_lines','journal_entries','journal_entry_lines'];
function dbEvidence() {
  const db = new DatabaseSync(dbPath,{readOnly:true});
  try {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(x=>String(x.name));
    for (const name of required) expect(names).toContain(name);
    const tables = names.filter(n=>required.includes(n)||/^(stock_|inventory_movements|issued_document_numbers)/.test(n));
    const protectedTables: Record<string,{count:number,sha256:string}>={};
    for(const name of tables){
      const rows=db.prepare('SELECT * FROM "'+name.replaceAll('"','""')+'"').all().map(x=>JSON.stringify(x)).sort();
      protectedTables[name]={count:rows.length,sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
    }
    return {protectedTables,integrity:db.prepare('PRAGMA integrity_check').all(),foreignKeys:db.prepare('PRAGMA foreign_key_check').all()};
  } finally { db.close(); }
}
function intact(snapshot:ReturnType<typeof dbEvidence>) {
  expect(snapshot.integrity).toEqual([{integrity_check:'ok'}]);
  expect(snapshot.foreignKeys).toEqual([]);
}
async function get(page:Page) {
  const r=await page.request.get(ws);expect(r.status()).toBe(200);return r.json();
}
async function post(page:Page,path:string,data:object,status=201) {
  const r=await page.request.post(ws+path,{headers,data});
  expect(r.status(),path+' '+(await r.text()).slice(0,400)).toBe(status);
  return r.json();
}
async function profile(page:Page,root:Locator,info:TestInfo,name:string) {
  await expect(root).toBeVisible();
  await page.evaluate(()=>document.fonts.ready);
  const meta=await page.evaluate(()=>{
    const html=document.documentElement, a=document.activeElement;
    return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,
      locale:navigator.language,lang:html.lang,dir:html.dir,theme:html.dataset.theme,
      dark:matchMedia('(prefers-color-scheme: dark)').matches,
      reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,
      documentWidth:html.clientWidth,documentScroll:html.scrollWidth,
      bodyWidth:document.body.clientWidth,bodyScroll:document.body.scrollWidth,
      focus:{tag:a?.tagName,label:a?.getAttribute('aria-label'),inert:!!a?.closest('[inert],[aria-hidden="true"]')},
      animationStates:document.getAnimations().map(x=>({state:x.playState,rate:x.playbackRate,duration:x.effect?.getComputedTiming().duration}))};
  });
  const geometry=await root.evaluate(e=>{
    const r=e.getBoundingClientRect();
    return {x:r.x,right:r.right,width:r.width,height:r.height,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,direction:getComputedStyle(e).direction,overflowX:getComputedStyle(e).overflowX};
  });
  const screen=await page.getByTestId('device-screen').boundingBox();
  const screenshot=info.outputPath(name+'.png');
  await page.screenshot({path:screenshot,fullPage:false});
  writeFileSync(info.outputPath(name+'.json'),JSON.stringify({source:sha,meta,geometry,screen},null,2));
  writeFileSync(info.outputPath(name+'.aria.txt'),await root.ariaSnapshot());
  expect.soft(meta.width,name+' actual viewport').toBe(427);
  expect.soft(meta.height).toBe(952);
  expect.soft(meta.locale).toBe('ar-YE');
  expect.soft(meta.lang).toMatch(/^ar(?:-|$)/);
  expect.soft(meta.dir).toBe('rtl');
  expect.soft(meta.theme).toBe('dark');
  expect.soft(meta.dark).toBe(true);
  expect.soft(meta.reduce).toBe(true);
  expect.soft(geometry.direction).toBe('rtl');
  expect.soft(screen?.width).toBe(427);
  expect.soft(meta.documentScroll).toBeLessThanOrEqual(meta.documentWidth+1);
  expect.soft(meta.bodyScroll).toBeLessThanOrEqual(meta.bodyWidth+1);
  expect.soft(geometry.scrollWidth,name+' root horizontal overflow').toBeLessThanOrEqual(geometry.clientWidth+1);
  expect.soft(geometry.x).toBeGreaterThanOrEqual(-1);
  expect.soft(geometry.right).toBeLessThanOrEqual(428);
  expect.soft(meta.focus.inert,name+' focus in hidden/inert scene').toBe(false);
}
async function openHome(page:Page) {
  await page.goto('/?autostart=1',{waitUntil:'networkidle'});
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:30_000});
  await expect(page.getByTestId('dashboard-screen')).toBeVisible();
}
test.beforeEach(async({page,baseURL},info)=>{
  expect(process.env.QA_ISOLATED).toBe('1');
  expect(baseURL).toBe('http://127.0.0.1:4187');
  expect(sha).toMatch(/^[a-f0-9]{40}$/);
  // The first-run trace showed reducedMotion was absent from browser context options.
  // Verify the actual browser media preference before loading application code.
  await page.goto('about:blank');
  const readMedia=()=>page.evaluate(()=>({reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,dark:matchMedia('(prefers-color-scheme: dark)').matches}));
  const initial=await readMedia();
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  const configured=await readMedia();
  writeFileSync(info.outputPath('media-preflight.json'),JSON.stringify({initial,configured},null,2));
  expect(configured).toEqual({reduce:true,dark:true});
  const status=await page.request.get('/api/db/status');
  expect(status.status()).toBe(200);
  expect((await status.json()).dbName).toBe(dbPath);
  const errors:string[]=[];
  page.on('pageerror',error=>{errors.push(error.message);writeFileSync(info.outputPath('page-errors.json'),JSON.stringify(errors,null,2));});
  writeFileSync(info.outputPath('page-errors.json'),'[]');
  await post(page,'/reset',{confirmation:'RESET:local-erp-workspace'},200);
  await post(page,'/setup',{companyName:'شركة قبول 427 الاصطناعية',currency:'ريال',warehouseName:'مخزن قبول 427',cashboxName:'صندوق قبول 427',bankName:'',profile:{...defaultBusinessProfile(),language:'ar',timezone:'Asia/Aden'},preferences:{...defaultUserPreferences(),theme:'dark'}},200);
  const {account}=await post(page,'/accounts',{account:{name:customerName,category:'clients',currency:'ريال'}});
  const bundle=await get(page),supplier=bundle.accounts.find((a:any)=>a.category==='purchases');
  expect(supplier).toBeTruthy();
  const today=businessToday('Asia/Aden');
  for(const e of [{account,amount:320,direction:'debit'},{account:supplier,amount:120,direction:'credit'}]) {
    await post(page,'/ledger',{entry:{accountId:e.account.id,accountName:e.account.name,kind:'invoice',invoiceContent:'free',warehouseId:bundle.warehouses[0].id,payment:'credit',direction:e.direction,amount:e.amount,currency:'ريال',entryDate:today}});
  }
  await openHome(page);
});
test.afterEach(async({page},info)=>{
  if(!page.isClosed()){
    await page.screenshot({path:info.outputPath('final-state.png'),fullPage:false}).catch(e=>{writeFileSync(info.outputPath('screenshot-error.txt'),String(e));});
    await page.locator('body').ariaSnapshot().then(s=>writeFileSync(info.outputPath('final-state.aria.txt'),s)).catch(()=>{});
  }
  const result={source:sha,test:info.title,status:info.status,expected:info.expectedStatus,errors:info.errors.map(e=>({message:e.message,stack:e.stack}))};
  writeFileSync(info.outputPath('test-result.json'),JSON.stringify(result,null,2));
});

test('Home, preferences, navigation and accessible keyboard controls at exact 427 dark RTL reduce',async({page},info)=>{
  const home=page.getByTestId('dashboard-screen'),before=dbEvidence(),original=await get(page);intact(before);
  writeFileSync(info.outputPath('db-before.json'),JSON.stringify(before,null,2));
  await test.step('Home actual rendering, totals, geometry, accessible labels',async()=>{
    await profile(page,home,info,'01-home');
    await expect(home.getByTestId('home-kpis').getByRole('button')).toHaveCount(4);
    await expect(home.locator('[data-testid^="home-action-"]')).toHaveCount(5);
    await expect(home.getByTestId('home-modules').getByRole('button')).toHaveCount(8);
    await expect(home.getByTestId('home-kpi-sales')).toContainText('320');
    await expect(home.getByTestId('home-kpi-purchases')).toContainText('120');
  });
  await test.step('Preferences real save, failure retention, readback, no accounting mutation',async()=>{
    const button=page.getByRole('button',{name:'تفضيلات الرئيسية',exact:true});
    await button.focus();await expect(button).toBeFocused();await button.press('Enter');
    const layer=page.getByTestId('home-preferences'),dialog=layer.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await profile(page,dialog,info,'02-preferences');
    const theme=dialog.getByRole('combobox',{name:'المظهر',exact:true}),columns=dialog.getByRole('combobox',{name:'تخطيط البطاقات',exact:true});
    await expect(theme).toHaveValue('dark');await columns.selectOption('1');
    const save=dialog.getByRole('button',{name:'حفظ التفضيلات',exact:true});
    await save.scrollIntoViewIfNeeded();
    await expect.poll(()=>save.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
    await page.route('**/personal-preferences',r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":"فشل حفظ اختباري"}'}));
    try {
      await save.click();await expect(dialog.getByRole('alert')).toContainText('فشل حفظ اختباري');
      await expect(columns).toHaveValue('1');await expect(theme).toHaveValue('dark');
      expect(dbEvidence()).toEqual(before);
      await profile(page,dialog,info,'03-preferences-rejected');
    } finally {await page.unroute('**/personal-preferences');}
    await save.click();await expect(layer).toBeHidden({timeout:30_000});await openHome(page);
    await expect(home).toHaveAttribute('data-columns','1');
    const after=await get(page);expect(after.workspace.businessProfile).toEqual(original.workspace.businessProfile);
    expect(after.ledger).toEqual(original.ledger);
    expect(dbEvidence()).toEqual(before);
    await profile(page,home,info,'04-preferences-persisted');
  });
  await test.step('Keyboard activation and detail Back do not post or expose parked focus',async()=>{
    const kpi=home.getByTestId('home-kpi-sales');
    await kpi.focus();await expect(kpi).toBeFocused();await kpi.press('Enter');
    const detail=page.getByTestId('home-detail');await expect(detail).toBeVisible();
    await expect(page.getByTestId('home-detail-total')).toContainText('320');
    await profile(page,detail,info,'05-detail');
    const back=page.getByRole('button',{name:'رجوع',exact:true}).last();await back.focus();await expect(back).toBeFocused();await back.press('Enter');
    await expect(home).toBeVisible();await expect(detail).toBeHidden();await profile(page,home,info,'06-back-home');
  });
  const after=dbEvidence();intact(after);expect(after).toEqual(before);
  writeFileSync(info.outputPath('db-after.json'),JSON.stringify(after,null,2));
});

test('Invoice actual rendered editor, keyboard and invalid FX atomic rejection, valid stock and journal posting',async({page},info)=>{
  const bundle=await get(page),account=bundle.accounts.find((a:any)=>a.name===customerName),warehouse=bundle.warehouses[0];
  expect(account).toBeTruthy();
  const {item}=await post(page,'/inventory',{item:{name:'صنف قبول 427',warehouseId:warehouse.id,unit:'حبة',quantity:10,avgCost:100}});
  await openHome(page);
  const before=dbEvidence();intact(before);
  writeFileSync(info.outputPath('db-before.json'),JSON.stringify(before,null,2));
  const writes:string[]=[];
  page.on('request',req=>{if(['POST','PATCH','DELETE'].includes(req.method())&&new URL(req.url()).pathname.startsWith(ws+'/ledger'))writes.push(req.method()+' '+new URL(req.url()).pathname);});
  await page.getByTestId('home-action-sale').click();
  const form=page.getByTestId('invoice-modal'),dialog=form.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(form.getByRole('radio',{name:'فاتورة بيع',exact:true})).toBeChecked();
  await profile(page,dialog,info,'07-invoice');
  await form.getByLabel('آجل',{exact:true}).check();
  await form.getByTestId('invoice-account-trigger').click();
  const search=form.getByTestId('invoice-account-search');
  await search.focus();await search.pressSequentially(customerName);await expect(search).toBeFocused();
  await form.getByTestId('invoice-account-list').getByRole('option').filter({hasText:customerName}).click();
  await form.getByLabel('مخزن الفاتورة').selectOption(warehouse.id);
  await form.getByTestId('invoice-item-search').fill(item.name);
  await form.getByRole('listbox',{name:'نتائج الأصناف'}).getByRole('option').filter({hasText:item.name}).click();
  await form.getByLabel('كمية السطر 1',{exact:true}).fill('2');
  await form.getByLabel('سعر السطر 1',{exact:true}).fill('150');
  const rate=form.getByLabel('سعر صرف الفاتورة',{exact:true});await expect(rate).toHaveValue('1');
  await rate.fill('٠');await form.getByTestId('invoice-save-btn').click();
  await expect(form.getByRole('alert')).toContainText('سعر صرف');
  await expect(rate).toHaveAttribute('aria-invalid','true');await expect(rate).toBeFocused();await expect(rate).toHaveValue('٠');
  expect(writes).toEqual([]);expect(dbEvidence()).toEqual(before);
  await profile(page,dialog,info,'08-invoice-rejection');
  await rate.fill('1');await profile(page,dialog,info,'09-invoice-valid');
  const [saved]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===ws+'/ledger'),form.getByTestId('invoice-save-btn').click()]);
  expect(saved.status()).toBe(201);const {entry}=await saved.json();
  expect(entry.exchangeRate).toBe(1);await expect(form).toHaveCount(0);
  expect(writes).toHaveLength(1);
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    const journals=db.prepare('SELECT id,total_debit_minor,total_credit_minor FROM journal_entries WHERE source_ledger_id=?').all(entry.id);
    expect(journals).toHaveLength(1);expect(journals[0]).toMatchObject({total_debit_minor:50000,total_credit_minor:50000});
    const legs=db.prepare('SELECT debit_minor,credit_minor FROM journal_entry_lines WHERE journal_id=? ORDER BY debit_minor,credit_minor').all(journals[0].id);
    expect(legs.map(l=>[l.debit_minor,l.credit_minor])).toEqual([[0,20000],[0,30000],[20000,0],[30000,0]]);
    const inventory=db.prepare('SELECT quantity FROM inventory_items WHERE id=?').get(item.id);
    expect(inventory?.quantity).toBe(8);
    writeFileSync(info.outputPath('financial-reconciliation.json'),JSON.stringify({source:sha,entry,journals,legs,inventory},null,2));
  }finally{db.close();}
  const after=dbEvidence();intact(after);await openHome(page);
  expect(dbEvidence()).toEqual(after);
  await profile(page,page.getByTestId('dashboard-screen'),info,'10-after-sale');
  writeFileSync(info.outputPath('db-after.json'),JSON.stringify(after,null,2));
});
