/** Production Hybrid build with delayed synthetic picker. No real Android or financial calls. */
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {createHybridHomeFixtureSnapshot} from '../../src/hybrid/homeFixture';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
const page=await browser.newPage({viewport:{width:360,height:800},timezoneId:'Asia/Aden'});
const errors:string[]=[];
page.on('pageerror',e=>errors.push(e.message));
const root='https://appassets.androidplatform.net/offline/flutter_assets/assets/web/';
const dist='dist/hybrid';
const allowed=new Set(JSON.parse(readFileSync(join(dist,'hybrid-manifest.json'),'utf8')).files.map((r:any)=>r.path.replace(/^\/+/,'')));
await page.route('**/*',async route=>{
  const url=route.request().url();
  const file=url.startsWith(root)?url.slice(root.length).split('?')[0]:'';
  if(!allowed.has(file)) return route.abort();
  await route.fulfill({path:join(dist,file)});
});
await page.addInitScript({content:readFileSync('qa/catalog-browser/host.js','utf8')+'('+JSON.stringify(createHybridHomeFixtureSnapshot())+');'});
const current=page.getByTestId('flow-current');
const active=current.getByTestId('dashboard-screen');
const history=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('qaHistory')!) as Array<{event:string;restored:boolean;cachePresent:boolean;pending:boolean}>);
async function leaveDetail(){
  await expect(current).toBeVisible();
  if(!await active.count()) await current.getByRole('button',{name:'رجوع',exact:true}).first().click();
  await expect(active).toBeVisible();
  assert(await active.evaluate(el=>!el.closest('[inert],[aria-hidden=true]')));
}
async function home(value:number){
  await leaveDetail();
  await expect(active.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:15000});
  await expect(active.locator('.erp-home-error')).toHaveCount(0);
  const text=await active.getByTestId('home-kpi-purchases').locator('strong').innerText();
  const amount=Number(text.replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/٫/g,'.').replace(/[^0-9.\-]/g,''));
  assert.equal(amount,value,text);
  console.log('Actual Home KPI:',amount);
}
try {
  await page.goto(root+'index.html');
  await home(7600);
  const initial=await page.evaluate(()=>performance.timeOrigin);
  for (const outcome of ['cancel','confirm']) {
    const count=outcome==='cancel'?1:2;
    await page.getByTestId('home-nav-profile').click();
    await page.getByTestId('settings-tab-database').click();
    await page.getByTestId('settings-restore-backup-btn').click();
    await expect.poll(async()=> (await history()).filter(r=>r.event==='restoreLocalBackup').length).toBe(count);
    for (let turn=0;turn<4;turn++) {
      await page.evaluate(()=>{
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('online'));
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(250);
    }
    if(outcome==='confirm') await page.waitForTimeout(15500);
    const rows=await history();
    assert.equal(rows.filter(row=>row.event==='getHomeDashboardInput'&&row.pending).length,0);
    assert.equal(rows.filter(row=>row.event==='restoreLocalBackup').at(-1)?.cachePresent,false);
    await expect(page.getByText(/انتهت مهلة انتظار|تعذّر التحديث|تأخّر تحديث ملخص/)).toHaveCount(0);
    await page.evaluate(outcome=>(window as any).qaRespond(outcome),outcome);
    if(outcome==='confirm'){
      await page.waitForFunction(old=>performance.timeOrigin!==old,initial);
      await home(240000);
    }else{
      await home(7600);
      assert.equal(await page.evaluate(()=>performance.timeOrigin),initial);
    }
  }
  const log=await history();
  assert.equal(log.filter(row=>row.event==='start').length,2);
  assert.equal(log.filter(row=>row.event==='restoreLocalBackup').length,2);
  assert.equal(log.find(row=>row.event==='start'&&row.restored)?.cachePresent,false);
  assert.equal(log.filter(row=>row.event==='getHomeDashboardInput'&&row.pending).length,0);
  assert.deepEqual(errors,[]);
  await page.screenshot({path:'evidence/restored.png'});
  console.log('Verified cancel, late confirmation and current Home. No read during pending restore.');
  await page.getByRole('button',{name:'فتح القائمة',exact:true}).click();
  await page.getByRole('complementary',{name:'قائمة نسقو'}).getByRole('button',{name:'ملف الأصناف',exact:true}).click();
  await page.getByRole('button',{name:'إضافة أول صنف',exact:true}).click();
  const form=page.getByTestId('catalog-form-card');
  await form.getByTestId('catalog-item-name').fill('صنف تجريبي');
  await form.getByTestId('catalog-item-purchase-default').fill('٢٥٠٠');
  await form.getByTestId('catalog-item-price1').fill('3500');
  await form.getByTestId('catalog-item-price1').blur();
  await expect(form.getByTestId('catalog-item-cost')).not.toBeEditable();
  for(const width of [320,360,412,768]){
    await page.setViewportSize({width,height:width===768?1024:820});
    await form.getByTestId('catalog-item-purchase-default').scrollIntoViewIfNeeded();
    await page.screenshot({path:'evidence/price-'+width+'.png'});
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  assert.deepEqual(errors,[]);
} finally {
  writeFileSync('evidence/events.json',JSON.stringify({errors,events:await history()},null,2));
  await page.screenshot({path:'evidence/last.png'});
  await browser.close();
}
