/** ACC-001 scoped native rejection acceptance; connection/setup helpers preserved from scripts/verify-android-home.ts on 80f77a9. */
import { _android, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import assert from 'node:assert/strict';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Isolated CI emulator only');
const pkg = 'com.indexesstore.nasqo_pro_erp', out = 'acc001-installed-evidence';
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
    const view=await device.webView({pkg},{timeout:60000});
    const page=await view.page();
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

assert.equal(adb('shell','getprop','ro.kernel.qemu'),'1','Emulator only');
const results: Array<Record<string,unknown>>=[];
const marker='__ACC001_RAW_TOKEN__';
let seq=0;
const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
const python=(...args:string[])=>execFileSync('python3',args,{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});
function capture(label:string) {
  adb('shell','am','force-stop',pkg);
  const dir=out+'/'+label;
  fs.mkdirSync(dir,{recursive:false});
  const dirName='databases', dbName='nasqo_pro_erp.db';
  const files=adb('shell','run-as',pkg,'ls','-1',dirName).split(/\s+/);
  assert(files.includes(dbName),'Authoritative database missing');
  const identity=adb('shell','run-as',pkg,'stat','-c','%d:%i:%u',dirName+'/'+dbName);
  const hashes:Record<string,string>={};
  for(const name of [dbName,dbName+'-wal',dbName+'-shm']){
    if(!files.includes(name))continue;
    const remote=dirName+'/'+name;
    const before=adb('shell','run-as',pkg,'sha256sum',remote).split(/\s+/)[0];
    assert.match(before,/^[0-9a-f]{64}$/);
    const bytes=execFileSync('adb',['exec-out','run-as',pkg,'cat',remote],{timeout:30000,maxBuffer:32*1024*1024});
    assert.equal(digest(bytes),before,'Read-only SQLite capture must match device bytes');
    assert.equal(adb('shell','run-as',pkg,'sha256sum',remote).split(/\s+/)[0],before,'Device file changed during capture');
    fs.writeFileSync(dir+'/'+name,bytes);
    hashes[name]=before;
  }
  assert.equal(adb('shell','run-as',pkg,'stat','-c','%d:%i:%u',dirName+'/'+dbName),identity);
  const snap=dir+'/snapshot.json';
  python('qa/audit04-preservation/preservation.py','snapshot',dir+'/'+dbName,snap);
  fs.writeFileSync(dir+'/identity.json',JSON.stringify({identity,hashes,serial:adb('get-serialno'),sdk},null,2));
  return {dir,snap,identity};
}
function compareExact(before:ReturnType<typeof capture>,after:ReturnType<typeof capture>) {
  assert.equal(after.identity,before.identity,'Database inode/device/owner must survive restart');
  const log=python('qa/audit04-preservation/preservation.py','compare',before.snap,after.snap);
  fs.writeFileSync(after.dir+'/exact-comparison.json',log);
}
function projection(s:any) {
  const fields=['accounts','warehouses','inventory','ledger','currencies','accountGroups','cashboxes'];
  for(const k of fields)assert(Array.isArray(s[k]),'Missing authoritative snapshot collection '+k);
  return Object.fromEntries(fields.map(k=>[k,s[k]]));
}
async function nativeReject(page:Page, action:string, payload:unknown, rawToken?:string) {
  const id='acc001-reject-'+(++seq);
  let raw=JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId:id,action,payload,idempotencyKey:id});
  if(rawToken!==undefined){
    const quoted=JSON.stringify(marker);
    assert.equal(raw.split(quoted).length,2,'Exactly one original numeric token must be replaced');
    raw=raw.replace(quoted,rawToken);
  }
  const response=await page.evaluate(({raw,id})=>new Promise<any>((resolve,reject)=>{
    const w=window as any, prior=w.__nasqoHybridReceive;
    const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error('Native response timeout: '+id));},20000);
    w.__nasqoHybridReceive=(message:unknown)=>{
      const parsed=typeof message==='string'?JSON.parse(message):message as any;
      if(parsed.requestId===id){clearTimeout(timer);w.__nasqoHybridReceive=prior;resolve(parsed);return true;}
      return typeof prior==='function'?prior(message):false;
    };
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(raw);
  }),{raw,id});
  return {raw,id,response};
}
let {browser,page}=await connect();
let seeded=false;
try {
  const setup=page.getByTestId('business-setup-modal');
  await expect(setup).toBeVisible({timeout:60000});
  await setup.getByLabel('اسم المنشأة',{exact:true}).fill('QA ACC001 Android');
  const next=setup.getByRole('button',{name:'التالي',exact:true});
  for(const heading of ['إعداد التشغيل','تفضيلاتي','المراجعة']){
    await next.click();await expect(setup.locator('header small')).toContainText(heading);
  }
  await setup.getByRole('button',{name:'إكمال التهيئة',exact:true}).click();
  await expect(setup).toBeHidden({timeout:30000});
  await expectFreshHome(page);
  const initial=await command(page,'getSnapshot',{workspaceId});
  assert.equal(initial.ledger.length,0,'Fresh synthetic fixture required');
  assert.equal(initial.inventory.length,0);
  const account=(name:string,creditLimit:unknown=12.5)=>({name,category:'clients',currency:'ريال',isCashAccount:false,openingBalance:0,creditLimit});
  const validAccount=await command(page,'saveAccount',{workspaceId,payload:account('QA ACC001 Standard')});
  const customer=validAccount.snapshot.accounts.find((a:any)=>a.name==='QA ACC001 Standard');
  assert(customer);assert.equal(customer.creditLimit,12.5);
  await command(page,'saveAccount',{workspaceId,payload:account('QA ACC001 Historical',0.123456789)});
  const usd=initial.currencies.find((c:any)=>c.name==='دولار');
  const validCurrency={...(usd?{id:usd.id}:{}),name:'دولار',symbol:'USD',nameSecondary:'',ratePrimary:0.00001,rateSecondary:0.00002};
  await command(page,'saveCurrency',{workspaceId,payload:validCurrency});
  const warehouseId=initial.warehouses[0]?.id;assert(warehouseId);
  const item={name:'QA ACC001 Item',sku:'ACC001-OK',warehouseId,unit:'حبة',quantity:0,avgCost:0,minThreshold:0};
  await command(page,'createInventoryItem',{workspaceId,payload:item});
  const today=await page.evaluate(()=>{
    const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    return ['year','month','day'].map(t=>parts.find(p=>p.type===t)!.value).join('-');
  });
  const document={id:'acc001-valid-document',accountId:customer.id,accountName:customer.name,kind:'invoice',invoiceContent:'free',payment:'credit',direction:'debit',currency:'ريال',amount:12.5,entryDate:today,entryNumber:1001,documentNumber:'QA-ACC001-1001',warehouseId:'',lines:[{itemName:'QA service',unit:'خدمة',quantity:1,price:12.5,total:12.5}]};
  const saved=await command(page,'createLedgerEntry',{workspaceId,payload:document});
  assert.equal(saved.entry.id,document.id);assert.equal(saved.entry.amount,12.5);
  const positive=await command(page,'getSnapshot',{workspaceId});
  assert.equal(positive.ledger.find((x:any)=>x.id===document.id).amount,12.5);
  assert.equal(positive.accounts.find((x:any)=>x.name==='QA ACC001 Historical').creditLimit,0.123456789);
  const currency=positive.currencies.find((x:any)=>x.name==='دولار');
  assert.equal(currency.ratePrimary,0.00001);assert.equal(currency.rateSecondary,0.00002);
  assert.equal(positive.inventory.find((x:any)=>x.sku===item.sku).quantity,0);
  fs.writeFileSync(out+'/positive-controls.json',JSON.stringify({accountId:customer.id,documentId:document.id,currency,scope:'actual native WebView callbacks and snapshot'},null,2));
  const baseline=projection(positive);
  seeded=true;
  await browser.close();
  const before=capture('before-rejections');
  adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
  ({browser,page}=await connect());
  await expectFreshHome(page);
  assert.deepEqual(projection(await command(page,'getSnapshot',{workspaceId})),baseline,'Positive control failed process restart');
  const cases: Array<{label:string,action:string,payload:unknown,rawToken?:string}>=[];
  for(const [label,value,rawToken] of [
    ['ambiguous-credit-limit','1,23',undefined],
    ['empty-credit-limit','',undefined],
    ['negative-credit-limit',-1,undefined],
    ['unsafe-credit-limit',1000000000001,undefined],
    ['raw-lossy-credit-limit',marker,'12.5000000000000001'],
    ['raw-underflow-credit-limit',marker,'1e-400'],
    ['raw-unsafe-credit-limit',marker,'90071992547409.91']
  ] as const)cases.push({label,action:'saveAccount',payload:{workspaceId,payload:account('QA Invalid '+label,value)},rawToken});
  for(const [label,value] of [['malformed-opening','1,23'],['unauthorized-opening',12.5]] as const)
    cases.push({label,action:'saveAccount',payload:{workspaceId,payload:{...account('QA Invalid '+label),openingBalance:value}}});
  for(const [label,value,rawToken] of [
    ['zero-rate',0,undefined],['negative-rate',-1,undefined],
    ['ambiguous-rate','1,23',undefined],['raw-underflow-rate',marker,'1e-400']
  ] as const)cases.push({label,action:'saveCurrency',payload:{workspaceId,payload:{...validCurrency,id:currency.id,ratePrimary:value}},rawToken});
  for(const [label,key,value,rawToken] of [
    ['malformed-item-quantity','quantity','1,23',undefined],
    ['malformed-item-cost','avgCost','1,23',undefined],
    ['raw-underflow-item-threshold','minThreshold',marker,'1e-400']
  ] as const)cases.push({label,action:'createInventoryItem',payload:{workspaceId,payload:{...item,name:'QA Invalid '+label,sku:'BAD-'+label,[key]:value}},rawToken});
  for(const [label,key,value,rawToken] of [
    ['malformed-invoice-amount','amount','1,23',undefined],
    ['raw-lossy-invoice-amount','amount',marker,'12.5000000000000001'],
    ['raw-underflow-invoice-amount','amount',marker,'1e-400'],
  ] as const)cases.push({label,action:'createLedgerEntry',payload:{workspaceId,payload:{...document,id:'bad-'+label,entryNumber:1100+cases.length,documentNumber:'QA-'+label,[key]:value}},rawToken});
  cases.push({label:'malformed-invoice-line-price',action:'createLedgerEntry',payload:{workspaceId,payload:{...document,id:'bad-line-price',entryNumber:1199,documentNumber:'QA-BAD-LINE',lines:[{...document.lines[0],price:'1,23'}]}}});
  fs.writeFileSync(out+'/case-count.json',JSON.stringify({expected:cases.length,scope:'four native ingress commands; not all ingress routes'}));
  for(const c of cases){
    const response=await nativeReject(page,c.action,c.payload,c.rawToken);
    const ok=response.response.ok===false&&response.response.error?.code==='VALIDATION_ERROR'&&response.response.action===c.action&&response.response.requestId===response.id;
    let unchanged=false;
    try{assert.deepEqual(projection(await command(page,'getSnapshot',{workspaceId})),baseline);unchanged=true;}catch(error){results.push({...c,...response,ok,unchanged,error:String(error)});fs.writeFileSync(out+'/native-results.json',JSON.stringify(results,null,2));throw error;}
    results.push({...c,...response,ok,unchanged});fs.writeFileSync(out+'/native-results.json',JSON.stringify(results,null,2));
    assert(ok,'Expected correlated native validation error, not timeout/unsupported/accepted: '+c.label);
  }
  assert.equal(results.length,cases.length);
  await browser.close();
  const after=capture('after-rejections');
  compareExact(before,after);
  adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
  ({browser,page}=await connect());
  await expectFreshHome(page);
  assert.deepEqual(projection(await command(page,'getSnapshot',{workspaceId})),baseline,'All protected records after rejection and OS process restart');
  fs.writeFileSync(out+'/native-decision.json',JSON.stringify({result:'PASS',cases:cases.length,failed:0,skipped:0,exactDurableComparison:true,processRestart:true,scope:'four native ingress commands; not complete ACC-001'},null,2));
  // Rendered React rejection is a separate check: draft metadata may be saved,
  // but the authoritative financial snapshot must remain identical.
  await page.getByTestId('home-action-sale').click();
  const form=page.getByTestId('invoice-modal');
  await form.getByLabel('آجل',{exact:true}).check();
  await form.getByTestId('invoice-account-trigger').click();
  await form.getByTestId('invoice-account-search').fill(customer.name);
  await form.getByTestId('invoice-account-list').getByRole('option').filter({hasText:customer.name}).click();
  await form.getByLabel('حرة',{exact:true}).check();
  await form.getByRole('button',{name:'مبلغ فقط',exact:true}).click();
  await form.getByLabel('إجمالي مبلغ الفاتورة',{exact:true}).fill('50');
  const rate=form.getByLabel('سعر صرف الفاتورة',{exact:true});
  const rendered:string[]=[];
  for(const token of ['0','٠','1e3']){
    await rate.fill(token);
    await form.getByTestId('invoice-save-btn').click();
    await expect(form.getByRole('alert')).toContainText('سعر صرف');
    await expect(rate).toHaveAttribute('aria-invalid','true');
    await expect(rate).toBeFocused();
    await expect(rate).toHaveValue(token);
    assert.deepEqual(projection(await command(page,'getSnapshot',{workspaceId})),baseline);
    rendered.push(token);
    fs.writeFileSync(out+'/rendered-progress.json',JSON.stringify(rendered));
  }
  await page.screenshot({path:out+'/rendered-rejection.png'});
  await browser.close();
  const uiAfter=capture('after-rendered-rejections');
  assert.equal(uiAfter.identity,before.identity);
  const b=JSON.parse(fs.readFileSync(before.snap,'utf8')),u=JSON.parse(fs.readFileSync(uiAfter.snap,'utf8'));
  const checked=['accounts','warehouses','inventory_items','ledger_entries','journal_entries','journal_lines','invoice_lines','stock_movements','stock_posting_documents','stock_posting_lines','inventory_unit_settings','bridge_idempotency_keys','sync_outbox'];
  for(const k of checked){assert(b.tables[k]&&u.tables[k],'Missing protected financial table: '+k);assert.deepEqual(b.tables[k],u.tables[k],'Rendered rejection modified '+k);}
  fs.writeFileSync(out+'/rendered-decision.json',JSON.stringify({result:'PASS',cases:rendered,checkedFinancialTables:checked,fullDatabaseEqualityNotClaimedForDraftUI:true},null,2));
} catch(error) {
  fs.writeFileSync(out+'/failure.txt',String(error));
  diagnostics();
  try{await page.screenshot({path:out+'/failure.png'});}catch{}
  if(seeded){
    try{await browser.close();capture('failure-capture');}catch(captureError){fs.writeFileSync(out+'/capture-error.txt',String(captureError));}
  }
  throw error;
} finally {try{await browser.close();}catch{}}
