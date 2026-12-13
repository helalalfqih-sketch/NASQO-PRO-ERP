/** Real bundled React -> Android bridge -> SQLite acceptance on a fresh CI emulator. */
import { _android, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { discoverNasqoPage } from '../qa/audit05-v55/discover-nasqo-webview.ts';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Isolated CI emulator only');
const pkg = 'com.indexesstore.nasqo_pro_erp', out = 'home-android-evidence';
fs.mkdirSync(out, {recursive:true});
const adb = (...args:string[]) => execFileSync('adb',args,{timeout:30000}).toString().trim();
assert.match(adb('get-serialno'), /^emulator-/);
const sdk = adb('shell','getprop','ro.build.version.sdk');
const webview = adb('shell','dumpsys','webviewupdate');
fs.writeFileSync(`${out}/webview.txt`,webview);
if(sdk==='30') assert.match(webview,/Current WebView package.*83\./, 'API 30 must exercise WebView 83, not a newer substitute');
adb('shell','svc','wifi','disable'); adb('shell','svc','data','disable');
adb('shell','am','start','-W','-n',`${pkg}/.MainActivity`);
function diagnostics() {
  for (const [name, args] of [
    ['activity.txt', ['shell', 'dumpsys', 'activity', 'activities']],
    ['logcat.txt', ['logcat', '-d', '-t', '1500']],
    ['sockets.txt', ['shell', 'cat', '/proc/net/unix']],
    ['ps.txt', ['shell', 'ps', '-A']],
    ['pidof-nasqo.txt', ['shell', 'pidof', pkg]],
  ] as const) {
    try { fs.writeFileSync(`${out}/${name}`, execFileSync('adb', [...args], {timeout:15000,maxBuffer:8*1024*1024})); } catch { /* Best-effort diagnostics on this synthetic emulator. */ }
  }
  try { fs.writeFileSync(`${out}/device.png`,execFileSync('adb',['exec-out','screencap','-p'],{timeout:15000,maxBuffer:8*1024*1024})); } catch { /* Emulator may already have exited. */ }
}
async function connect() {
  // WebView exposes an Android DevTools socket, not Chrome's HTTP browser endpoint.
  const [device] = await _android.devices({omitDriverInstall:true});
  assert(device, 'The isolated Android emulator must be attached');
  try {
    const page=await discoverNasqoPage(device,pkg,out);
    page.setDefaultTimeout(20000);
    await page.waitForURL(/appassets\.androidplatform\.net/, {timeout:30000});
    return {browser:{close:()=>device.close()},page};
  } catch(error) { diagnostics();await device.close();throw error; }
}
async function command(page:Page,action:string,payload:unknown) {
  return page.evaluate(({action,payload})=>new Promise<any>((resolve,reject)=>{
    const w=window as any, prior=w.__nasqoHybridReceive, id=`home-qa-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error(`Native timeout: ${action}`));},20000);
    w.__nasqoHybridReceive=(raw:unknown)=>{
      const r=typeof raw==='string'?JSON.parse(raw):raw as any;
      if(r.requestId===id) {clearTimeout(timer);w.__nasqoHybridReceive=prior;r.ok?resolve(r.data):reject(new Error(JSON.stringify(r.error)));return true;}
      return prior(raw);
    };
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId:id,action,payload,idempotencyKey:id}));
  }),{action,payload});
}
// Loading the local SQLite bridge after WebView reload can take more than
// Playwright's default five seconds on a cold CI emulator. Wait for a fresh
// projection, not a cached number or a fixed sleep, before inspecting values.
async function expectFreshHome(page: Page) {
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({timeout:30000});
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:30000});
}
const workspaceId='local-erp-workspace';
let {browser,page}=await connect();
const errors:string[]=[]; page.on('pageerror',e=>errors.push(e.message));
try {
  const setup=page.getByTestId('business-setup-modal');
  await expect(setup).toBeVisible({timeout:60000});
  await setup.getByLabel('اسم المنشأة',{exact:true}).fill('QA Home Android');
  const next = setup.getByRole('button',{name:'التالي',exact:true});
  for (const heading of ['إعداد التشغيل', 'تفضيلاتي', 'المراجعة']) {
    await next.click();
    await expect(setup.locator('header small')).toContainText(heading);
  }
  await setup.getByRole('button',{name:'إكمال التهيئة',exact:true}).click();
  await expect(setup).toBeHidden({timeout:30000});
  await expectFreshHome(page);
  const initial=await command(page,'getSnapshot',{workspaceId});
  assert.notEqual(initial.workspace.userPreferences?.theme,'dark','Start without a saved dark theme so persistence must come from the UI action');
  assert.equal(initial.ledger.length,0,'Only a new synthetic workspace is permitted');
  assert.equal(initial.inventory.length,0);
  const customerResult=await command(page,'saveAccount',{workspaceId,payload:{name:'QA Home Customer',category:'clients',currency:'ريال',isCashAccount:false}});
  const customer=customerResult.snapshot.accounts.find((a:any)=>a.name==='QA Home Customer'); assert(customer);
  const vendorResult=await command(page,'saveAccount',{workspaceId,payload:{name:'QA Home Vendor',category:'purchases',currency:'ريال',isCashAccount:false}});
  const vendor=vendorResult.snapshot.accounts.find((a:any)=>a.name==='QA Home Vendor'); assert(vendor);
  const warehouseId = initial.warehouses[0]?.id;
  assert(warehouseId, 'First-run setup must create a warehouse');
  const alertItemName = 'QA Home Bolts';
  for (const [name, sku, minThreshold] of [
    [alertItemName, 'QA-S', 3],
    [alertItemName + ' Large', 'QA-L', 0],
  ] as const) {
    await command(page, 'createInventoryItem', {
      workspaceId, payload: {name, sku, warehouseId, unit: 'حبة', quantity: 0, avgCost: 0, minThreshold},
    });
  }
  const today=await page.evaluate(()=>{
    const parts = new Intl.DateTimeFormat('en', {timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    return ['year','month','day'].map(type=>parts.find(part=>part.type===type)!.value).join('-');
  });
  assert.match(today,/^\d{4}-\d{2}-\d{2}$/);
  // The native document command requires a unique positive integer entryNumber.
  // A textual documentNumber is a reference, not a substitute for entryNumber.
  for(const [account,amount,direction,entryNumber] of [[customer,320,'debit',1001],[vendor,120,'credit',1002]] as const) {
    const id = `home-qa-${direction}`;
    const saved = await command(page,'createLedgerEntry',{workspaceId,payload:{id,accountId:account.id,accountName:account.name,kind:'invoice',invoiceContent:'free',payment:'credit',direction,currency:'ريال',amount,entryDate:today,entryNumber,documentNumber:`QA-HOME-${entryNumber}`,warehouseId:'',lines:[{itemName:'QA service',unit:'خدمة',quantity:1,price:amount,total:amount}]}});
    assert.equal(saved.entry.id,id);
    assert.equal(saved.entry.entryNumber,entryNumber);
    assert.equal(saved.entry.amount,amount);
  }
  await command(page,'saveWorkspaceSettings',{workspaceId,updates:{userPreferences:{...initial.workspace.userPreferences,defaultWarehouseId:''}}});
  await page.reload();
  await expectFreshHome(page);
  await expect(page.getByTestId('home-kpi-sales')).toContainText('320');
  await expect(page.getByTestId('home-kpi-purchases')).toContainText('120');
  await expect(page.getByTestId('home-kpi-receivables')).toContainText('320');
  await expect(page.getByTestId('home-kpis').getByRole('button')).toHaveCount(4);
  await expect(page.getByTestId('home-modules').getByRole('button')).toHaveCount(8);
  await page.getByTestId('home-alerts').getByRole('button', {name: /مخزون منخفض.*QA Home Bolts/}).click();
  const alertRows = page.getByTestId('inventory-movements-table').locator('tbody .inv-name-col');
  await expect(alertRows).toHaveCount(1, {timeout: 20000});
  await expect(alertRows.first()).toContainText('QA-S');
  await page.getByRole('button', {name: 'رجوع', exact: true}).last().click();
  await expectFreshHome(page);
  for(const [action,type] of [['sale','فاتورة بيع'],['purchase','فاتورة شراء']]) {
    await page.getByTestId(`home-action-${action}`).click();
    const modal=page.getByTestId('invoice-modal');await expect(modal.getByRole('radio',{name:type,exact:true})).toBeChecked();
    await modal.getByRole('button',{name:'إغلاق',exact:true}).click();
  }
  for(const [action,side] of [['receipt','له'],['payment','عليه']]) {
    await page.getByTestId(`home-action-${action}`).click();
    const modal=page.getByTestId('transaction-modal');await expect(modal.getByRole('radio',{name:side,exact:true})).toBeChecked();
    await modal.getByRole('button',{name:'إلغاء',exact:true}).click();
  }
  await page.getByTestId('home-action-journal').click();await expect(page.getByTestId('simple-entry-screen')).toBeVisible();
  await page.getByRole('button',{name:'رجوع',exact:true}).last().click();
  await expectFreshHome(page);
  for(const width of [320,360,412,768]) {
    await page.setViewportSize({width,height:1024});
    const home=page.getByTestId('dashboard-screen');
    assert(await home.evaluate(e=>e.scrollWidth<=e.clientWidth));
    await page.screenshot({path:`${out}/home-${width}.png`});
  }
  await page.getByRole('button',{name:'تفضيلات الرئيسية',exact:true}).click();
  const prefs=page.getByTestId('home-preferences');await prefs.getByRole('combobox',{name:'المظهر',exact:true}).selectOption('dark');
  await prefs.getByRole('button',{name:'حفظ التفضيلات',exact:true}).click();
  // The Android evidence showed this dialog closing with a success toast
  // after the default 5s assertion, within the native settings round-trip.
  await expect(prefs).toBeHidden({timeout:20000});
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  const before=await command(page,'getSnapshot',{workspaceId});
  assert.equal(before.workspace.userPreferences.theme,'dark','The real UI save must persist the selected theme');
  assert.equal(before.ledger.length,2); assert.equal(before.inventory.length,2);
  assert(before.inventory.every((item: {quantity: number}) => item.quantity === 0));
  await browser.close();adb('shell','am','force-stop',pkg);adb('shell','am','start','-W','-n',`${pkg}/.MainActivity`);
  ({browser,page}=await connect());
  page.on('pageerror',e=>errors.push(e.message));
  await expectFreshHome(page);
  await expect(page.getByTestId('home-kpi-sales')).toContainText('320');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  const after=await command(page,'getSnapshot',{workspaceId});
  assert.equal(after.workspace.userPreferences.theme,'dark','SQLite must retain the theme after offline process restart');
  assert.deepEqual(after.ledger,before.ledger);assert.deepEqual(after.inventory,before.inventory);
  await page.screenshot({path:`${out}/restart-dark-offline.png`});
  assert.deepEqual(errors,[]);
  fs.writeFileSync(`${out}/result.json`,JSON.stringify({sdk,webview,passed:true,offline:true,records:after.ledger.length,widths:[320,360,412,768],productionDataTouched:false},null,2));
} catch(e) {
  fs.writeFileSync(`${out}/page-errors.json`,JSON.stringify(errors,null,2));
  diagnostics();
  await page.screenshot({path:`${out}/failure.png`}).catch(()=>{});
  fs.writeFileSync(`${out}/failure.html`,await page.content().catch(()=>''));
  throw e;
} finally { await browser.close(); }
