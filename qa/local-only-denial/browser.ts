/** Built Hybrid client with a synthetic native denial. No real device or database. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createHybridHomeFixtureSnapshot } from '../../src/hybrid/homeFixture';

const base = 'https://appassets.androidplatform.net/offline/flutter_assets/assets/web/';
const dir = process.env.HYBRID_DIST || 'dist/hybrid';
const manifest = JSON.parse(readFileSync(join(dir, 'hybrid-manifest.json'), 'utf8'));
const allowed = new Set(manifest.files.map((file: {path:string}) => file.path));
const expected = 'تعذّر الحفظ. تعديل السجلات متاح في مساحة عمل محلية فقط.';
const rawReason = 'Catalog changes require a local-only workspace';
const snapshot = createHybridHomeFixtureSnapshot();
snapshot.capabilities = {...snapshot.capabilities, localCatalogEditing:true, localAccountCreation:true};
snapshot.workspace!.companyName = 'اختبار حماية البيانات';
snapshot.workspace!.whatsappPhone = '';
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
try {
  for (const width of [360, 412]) {
    const page = await browser.newPage({viewport:{width,height:820}, locale:'en-US', timezoneId:'Asia/Aden'});
    const errors:string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.route('**/*', route => {
        const url = route.request().url();
        const asset = url.startsWith(base) ? url.slice(base.length).split('?')[0] : '';
        if (!allowed.has(asset)) return route.abort();
        return route.fulfill({path:join(dir,asset)});
      });
      await page.addInitScript(({state,reason}) => {
        const w = window as any;
        w.denied = [];
        w.NasqoHome = {postMessage(message:string) {
          const req = JSON.parse(message);
          const deny = req.action === 'saveErpRecords';
          if (deny) w.denied.push(req.payload.changes);
          const data = req.action === 'getSnapshot' ? state :
            req.action === 'getHomeDashboardInput' ? {snapshot:state,cash:{cashboxes:[]}} : {ok:true};
          const reply = deny ? {ok:false,error:{code:'VALIDATION_ERROR',message:reason,retryable:false}} : {ok:true,data};
          setTimeout(()=>w.__nasqoHybridReceive({protocolVersion:'1.0.0', kind:'response',
            requestId:req.requestId, action:req.action, timestampMs:Date.now(), ...reply}),10);
        }};
      }, {state:snapshot,reason:rawReason});
      await page.goto(base+'index.html');
      await expect(page.getByTestId('dashboard-screen')).toBeVisible({timeout:30000});
      await page.getByRole('button',{name:'فتح القائمة',exact:true}).click();
      await page.getByRole('complementary',{name:'قائمة نسقو'}).getByRole('button',{name:'الموارد البشرية والرواتب',exact:true}).click();
      await page.getByTestId('crud-employees').getByRole('button',{name:'إضافة سجل',exact:true}).click();
      const editor = page.getByTestId('editor-employees');
      const name = editor.getByLabel('اسم الموظف',{exact:true});
      await name.fill('QA-CRUD-Employee');
      const save = editor.getByRole('button',{name:'حفظ السجل',exact:true});
      await save.click();
      const alert = editor.getByRole('alert');
      await expect(alert).toBeVisible();
      const requests = await page.evaluate(() => (window as any).denied);
      assert.equal(requests.length,1);
      assert.equal(requests[0].length,1);
      assert.equal(requests[0][0].collection,'employees');
      assert.equal(requests[0][0].record.name,'QA-CRUD-Employee');
      await expect(alert).toHaveText(expected);
      // Text in the DOM can still be clipped by the editor's independent scroll region.
      // Do not scroll or focus the alert from the test.
      const expectReasonInView = async () => {
        await expect(save).toBeEnabled();
        await expect(alert).toHaveText(expected);
        await expect(alert,'DENIAL_OUTSIDE_VISIBLE_EDITOR').toBeInViewport({ratio:0.99,timeout:4000});
        const geometry = await alert.evaluate(element => {
          const box = element.getBoundingClientRect();
          const center = document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
          return {uncovered:!!center && element.contains(center),top:box.top,bottom:box.bottom};
        });
        console.log('Alert geometry',width,JSON.stringify(geometry));
        assert(geometry.uncovered,'Denial is covered by another element');
        await expect(name).toHaveValue('QA-CRUD-Employee');
        await expect(page.getByText(rawReason,{exact:false})).toHaveCount(0);
        await expect(page.getByText('تم حفظ السجل بنجاح')).toHaveCount(0);
      };
      await expectReasonInView();
      // Retrying after moving back to the first input must show the same reason again.
      await name.focus();
      await name.scrollIntoViewIfNeeded();
      await expect(name).toBeInViewport();
      await save.click();
      await expect.poll(() => page.evaluate(() => (window as any).denied.length)).toBe(2);
      await expectReasonInView();
      assert.deepEqual(errors,[]);
      console.log('PASS',width,'one rejected save per click and retry, exact Arabic feedback, draft retained');
    } finally {
      await page.screenshot({path:(process.env.EVIDENCE_DIR || 'evidence')+'/denial-'+width+'.png'});
      writeFileSync((process.env.EVIDENCE_DIR || 'evidence')+'/denial-'+width+'.txt',await page.locator('body').innerText());
      await page.close();
    }
  }
} finally {
  await browser.close();
}
