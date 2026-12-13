import { test, expect, type Page, type Locator } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { defaultBusinessProfile, defaultUserPreferences } from '../src/utils/businessSetup';

// Real React/server SQLite; not installed Android or independent acceptance.
test.use({ viewport:{width:393,height:852}, hasTouch:true, deviceScaleFactor:1, actionTimeout:7000 });
test.setTimeout(45000);
const ws='/api/db/workspace/local-erp-workspace', headers={'X-NASQO-CSRF':'1'};
const phase=process.env.AUDIT02_PHASE??'current';
const out=`qa-evidence/audit02-presentation/${phase}`;
mkdirSync(out,{recursive:true});
async function post(page:Page,path:string,data:object,status=201){
 const r=await page.request.post(ws+path,{headers,data});expect(r.status(),await r.text()).toBe(status);return r.json();
}
async function bundle(page:Page){const r=await page.request.get(ws);expect(r.status()).toBe(200);return r.json();}
async function home(page:Page){await page.goto('/?autostart=1',{waitUntil:'networkidle'});await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:25000});}
async function walk(page:Page,dialog:Locator){
 for(const key of [...Array(18).fill('Tab'),...Array(18).fill('Shift+Tab')]){
  await page.keyboard.press(key);
  expect(await dialog.evaluate(el=>el.contains(document.activeElement)),`focus escaped on ${key}`).toBe(true);
  expect(await page.evaluate(()=>Boolean(document.activeElement?.closest('[inert],[aria-hidden="true"]')))).toBe(false);
 }
}
test.beforeEach(async({page,baseURL})=>{
 expect(baseURL).toBe('http://127.0.0.1:'+(process.env.MOBILE_RUNTIME_TEST_PORT??'4174'));
 const status=await page.request.get('/api/db/status');expect((await status.json()).dbName).toBe('test-results/playwright-test.sqlite');
 await post(page,'/reset',{confirmation:'RESET:local-erp-workspace'},200);
 await post(page,'/setup',{companyName:'QA AUDIT02',currency:'ريال',warehouseName:'QA Warehouse',cashboxName:'QA Box',bankName:'',profile:defaultBusinessProfile(),preferences:{...defaultUserPreferences(),theme:'light'}},200);
 await page.addInitScript(()=>localStorage.setItem('nasqo-local-session-active','1'));
});
test.afterEach(async({page},info)=>{
 await page.screenshot({path:`${out}/${info.title.replace(/[^a-zA-Z0-9_-]/g,'_')}.png`});
 expect((await page.pageErrors()).map(e=>e.message)).toEqual([]);
});

test('account save waits for SQLite confirmation without inventing cloud storage',async({page})=>{
 await home(page);await page.getByTestId('home-module-purchases').tap();
 await page.getByRole('button',{name:'إضافة مورد أو عملية',exact:true}).tap();
 await page.getByTestId('purchase-create-menu').getByRole('menuitem',{name:'حساب جديد',exact:true}).tap();
 const form=page.getByTestId('account-form-extended');await form.getByLabel('اسم الحساب',{exact:true}).fill('QA Neutral Store');
 await form.getByRole('button',{name:'حفظ',exact:true}).tap();await expect(form).toBeHidden();
 await expect(page.locator('.app-toast')).toContainText('تم إنشاء الحساب');
 await expect(page.locator('.app-toast')).not.toContainText('السحابة');
 expect((await bundle(page)).accounts.filter((a:{name:string})=>a.name==='QA Neutral Store')).toHaveLength(1);
});

test('invoice rejects invalid quantity once inline and retains exact values without a ledger write',async({page})=>{
 const {account}=await post(page,'/accounts',{account:{name:'QA Invoice Account',category:'clients',currency:'ريال'}});
 const before=await bundle(page), warehouseId=before.warehouses[0].id;
 const {item}=await post(page,'/inventory',{item:{name:'QA Invoice Item',warehouseId,quantity:10,avgCost:100,unit:'حبة'}});
 await home(page);await page.getByTestId('home-action-sale').tap();
 const modal=page.getByTestId('invoice-modal');await modal.getByLabel('آجل',{exact:true}).check();
 await modal.getByTestId('invoice-account-trigger').tap();await modal.getByTestId('invoice-account-search').fill(account.name);
 await modal.getByTestId('invoice-account-list').getByRole('option').filter({hasText:account.name}).tap();
 await modal.getByLabel('مخزن الفاتورة').selectOption(warehouseId);
 await modal.getByTestId('invoice-item-search').fill(item.name);
 await modal.getByRole('listbox',{name:'نتائج الأصناف'}).getByRole('option').filter({hasText:item.name}).tap();
 const qty=modal.getByLabel('كمية السطر 1',{exact:true});await qty.fill('٠');
 const price=modal.getByLabel('سعر السطر 1',{exact:true});await price.fill('١٥٠');
 const state=await bundle(page), writes:string[]=[];
 page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname===ws+'/ledger')writes.push(r.url());});
 await modal.getByTestId('invoice-save-btn').tap();
 await expect(modal.getByTestId('invoice-validation-error')).toContainText('كمية');
 await expect(modal.getByRole('alert')).toHaveCount(1);
 await expect(page.locator('.app-toast').filter({hasText:'كمية'})).toHaveCount(0);
 await expect(qty).toHaveValue('٠');await expect(price).toHaveValue('١٥٠');expect(writes).toEqual([]);
 const after=await bundle(page);expect(after.ledger).toEqual(state.ledger);expect(after.inventory).toEqual(state.inventory);
});

test('Home preferences contains forward and reverse keyboard focus',async({page})=>{
 await home(page);const opener=page.getByRole('button',{name:'تفضيلات الرئيسية',exact:true});await opener.focus();await opener.tap();
 const dialog=page.getByRole('dialog',{name:'تفضيلات الرئيسية',exact:true});await expect(dialog).toBeVisible();await walk(page,dialog);
 await dialog.getByRole('button',{name:'إغلاق التفضيلات'}).tap();await expect(dialog).toBeHidden();await expect(opener).toBeFocused();
});

test('invoice contains keyboard focus without submitting or changing persisted records',async({page})=>{
 await home(page);const before=await bundle(page);const opener=page.getByTestId('home-action-purchase');await opener.focus();await opener.tap();
 const dialog=page.getByTestId('invoice-modal').getByRole('dialog');await expect(dialog).toBeVisible();await walk(page,dialog);
 await dialog.getByRole('button',{name:'إغلاق',exact:true}).tap();await expect(dialog).toBeHidden();
 expect((await bundle(page)).ledger).toEqual(before.ledger);await expect(opener).toBeFocused();
});

test('ordinary drawer Add item opens canonical catalog with independent defaults and zero stock',async({page})=>{
 await home(page);const before=await bundle(page);
 await page.getByLabel('فتح القائمة',{exact:true}).tap();const drawer=page.getByLabel('قائمة نسقو',{exact:true});
 await drawer.getByRole('button',{name:'إضافة صنف',exact:true}).tap();
 const form=page.getByTestId('catalog-form-card');await expect(form).toBeVisible();await expect(page.getByRole('heading',{name:'إضافة صنف مخزني',exact:true})).toHaveCount(0);
 await form.getByTestId('catalog-item-name').fill('QA Canonical Item');
 await form.getByTestId('catalog-item-purchase-default').fill('2500');await form.getByTestId('catalog-item-price1').fill('3500');
 await page.getByTestId('catalog-save-btn').tap();await expect(form).toBeHidden();
 const after=await bundle(page), items=after.inventory.filter((x:{name:string})=>x.name==='QA Canonical Item');
 expect(items).toHaveLength(1);expect(items[0]).toMatchObject({quantity:0,avgCost:0,defaultPurchasePrice:2500,sellingPrice:3500});
 expect(after.ledger).toEqual(before.ledger);
 await page.reload({waitUntil:'networkidle'});expect((await bundle(page)).inventory.filter((x:{name:string})=>x.name==='QA Canonical Item')).toHaveLength(1);
});

test('Home normal-size muted text meets contrast without changing the theme',async({page})=>{
 await page.setViewportSize({width:320,height:700});await home(page);
 const ratio=await page.locator('.erp-home-heading p').evaluate(el=>{
  const parse=(s:string)=>s.match(/[\d.]+/g)!.map(Number);
  const luminance=(a:number[])=>a.slice(0,3).map(x=>x/255).map(v=>v<=0.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
  const fg=luminance(parse(getComputedStyle(el).color));let p:Element|null=el,bg:number[]|null=null;
  while(p){const c=parse(getComputedStyle(p).backgroundColor);if(c.length===3||c[3]===1){bg=c;break;}p=p.parentElement;}
  if(!bg)throw Error('No measured opaque background');const b=luminance(bg);return(Math.max(fg,b)+.05)/(Math.min(fg,b)+.05);
 });
 expect(ratio).toBeGreaterThanOrEqual(4.5);await expect(page.locator('html')).toHaveAttribute('data-theme','light');
});

test('V5.6 detail provider failure stays Arabic and retry reads the actual report',async({page})=>{
 await home(page);
 const before=await bundle(page);
 const detailRoute='**/home?*';
 let rejected=0;
 await page.route(detailRoute,async route=>{
  if(new URL(route.request().url()).searchParams.has('detail')){
   rejected++;
   await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'TypeError: token=PRIVATE_SENTINEL'})});
  }else await route.continue();
 });
 await page.getByTestId('home-kpi-sales').tap();
 const detail=page.getByTestId('home-detail');
 await expect(detail).toBeVisible();
 const error=detail.getByRole('alert');
 await expect(error).not.toContainText(/TypeError|token=|PRIVATE_SENTINEL/,{timeout:10000});
 await expect(error).toContainText('تعذر قراءة تفاصيل المؤشر');
 expect(rejected).toBeGreaterThan(0);
 await page.screenshot({path:out+'/v56-detail-error.png'});
 await page.unroute(detailRoute);
 await error.getByRole('button',{name:'إعادة المحاولة'}).tap();
 await expect(detail.getByTestId('home-detail-total')).toBeVisible();
 await expect(error).toHaveCount(0);
 expect((await bundle(page)).ledger).toEqual(before.ledger);
});

test('V5.6 catalog rejection localizes diagnostics, retains prices and retries without posting',async({page})=>{
 await home(page);
 const before=await bundle(page);
 await page.getByLabel('فتح القائمة',{exact:true}).tap();
 await page.getByLabel('قائمة نسقو',{exact:true}).getByRole('button',{name:'إضافة صنف',exact:true}).tap();
 const form=page.getByTestId('catalog-form-card');
 await expect(form).toBeVisible();
 await form.getByTestId('catalog-item-name').fill('QA V56 Rejected Catalog');
 await form.getByTestId('catalog-item-purchase-default').fill('2500');
 await form.getByTestId('catalog-item-price1').fill('3500');
 const inventoryRoute='**/api/db/workspace/local-erp-workspace/inventory';
 let rejected=0;
 await page.route(inventoryRoute,async route=>{
  if(route.request().method()==='POST'){
   rejected++;
   await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'TypeError: token=PRIVATE_SENTINEL'})});
  }else await route.continue();
 });
 await page.getByTestId('catalog-save-btn').tap();
 const error=page.getByTestId('items-catalog-error');
 await expect(error).not.toContainText(/TypeError|token=|PRIVATE_SENTINEL/,{timeout:10000});
 await expect(error).toContainText('تعذر حفظ الصنف');
 expect(rejected).toBe(1);
 await expect(form.getByTestId('catalog-item-name')).toHaveValue('QA V56 Rejected Catalog');
 await expect(form.getByTestId('catalog-item-purchase-default')).toHaveValue('2500');
 await expect(form.getByTestId('catalog-item-price1')).toHaveValue('3500');
 const rejectedState=await bundle(page);
 expect(rejectedState.inventory).toEqual(before.inventory);
 expect(rejectedState.ledger).toEqual(before.ledger);
 await page.screenshot({path:out+'/v56-catalog-error.png'});
 await page.unroute(inventoryRoute);
 await page.getByTestId('catalog-save-btn').tap();
 await expect(form).toBeHidden();
 const after=await bundle(page);
 const items=after.inventory.filter((x:{name:string})=>x.name==='QA V56 Rejected Catalog');
 expect(items).toHaveLength(1);
 expect(items[0]).toMatchObject({quantity:0,avgCost:0,defaultPurchasePrice:2500,sellingPrice:3500});
 expect(after.ledger).toEqual(before.ledger);
});

test('V6.5 dashboard live Add opens canonical master editor, with focus, cancel, rejection and persisted defaults', async({page})=>{
 test.setTimeout(90000);
 await home(page);
 const before=await bundle(page);
 const opener=page.locator('.dashboard-header').getByRole('button',{name:'إضافة وإدارة',exact:true});
 await expect(opener).toBeVisible({timeout:7000});
 await opener.focus();await opener.tap();
 const menu=page.getByTestId('dashboard-add-menu').getByRole('menu');
 await expect(menu).toBeVisible();
 await expect(opener).toHaveAttribute('aria-expanded','true');
 await expect(menu.getByRole('menuitem')).toHaveCount(10);
 await page.keyboard.press('Home');
 await expect(menu.getByRole('menuitem').first()).toBeFocused();
 await page.keyboard.press('End');
 await expect(menu.getByRole('menuitem',{name:'إضافة صنف للمخزن',exact:true})).toBeFocused();
 await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);
 await expect(opener).toBeFocused();await expect(opener).toHaveAttribute('aria-expanded','false');
 expect((await bundle(page)).inventory).toEqual(before.inventory);
 await opener.tap();
 await menu.getByRole('menuitem',{name:'إضافة صنف للمخزن',exact:true}).tap();
 const form=page.getByTestId('catalog-form-card');
 await expect(form).toBeVisible();await expect(menu).toHaveCount(0);
 await expect(page.getByTestId('inventory-item-modal')).toHaveCount(0);
 await form.getByTestId('catalog-item-name').fill('QA V65 Dashboard Master');
 await form.getByTestId('catalog-item-purchase-default').fill('2500');
 await form.getByTestId('catalog-item-price1').fill('-1');
 await page.getByTestId('catalog-save-btn').tap();
 await expect(form.getByTestId('items-catalog-error')).toContainText('سعر البيع');
 expect((await bundle(page)).inventory).toEqual(before.inventory);
 await form.getByTestId('catalog-item-price1').fill('3500');
 await page.getByTestId('catalog-save-btn').tap();await expect(form).toBeHidden();
 const after=await bundle(page),cards=after.inventory.filter((i:any)=>i.name==='QA V65 Dashboard Master');
 expect(cards).toHaveLength(1);
 expect(cards[0]).toMatchObject({quantity:0,avgCost:0,defaultPurchasePrice:2500,sellingPrice:3500});
 expect(cards[0].warehouseId||'').toBe('');
 expect(after.ledger).toEqual(before.ledger);
 await page.reload({waitUntil:'networkidle'});
 const reopened=await bundle(page);
 expect(reopened.inventory.filter((i:any)=>i.id===cards[0].id)).toEqual(cards);
 expect(reopened.ledger).toEqual(before.ledger);
});
