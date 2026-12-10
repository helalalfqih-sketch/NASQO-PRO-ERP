import {expect, test} from '@playwright/test';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';

test('an explicitly zero invoice FX rate cannot post a financial record from the Web form', async ({browser,request}) => {
  test.setTimeout(140000);
  const out = 'web-fx-evidence';
  mkdirSync(out,{recursive:true});
  const root = '/api/db/workspace/local-erp-workspace';
  const accountName = 'QA invoice FX boundary';
  const seeded = await request.post(root + '/accounts',{
    headers:{'X-NASQO-CSRF':'1'},data:{account:{name:accountName,category:'clients',currency:'ريال'}}
  });
  expect(seeded.status()).toBe(201);
  const db = new DatabaseSync(path.resolve('test-results/playwright-test.sqlite'),{readOnly:true});
  const rows = () => db.prepare('SELECT id, exchange_rate FROM ledger_entries ORDER BY id').all();
  expect(rows()).toEqual([]);
  const results: {raw:string; sent:unknown; status:number|null; newRates:unknown[]; alert:string; entered:string}[] = [];
  try {
    for (const raw of ['1.25','0','٠']) {
      const ctx = await browser.newContext({baseURL:'http://127.0.0.1:4177',viewport:{width:600,height:1000}});
      try {
        const page = await ctx.newPage();
        await page.addInitScript(()=>localStorage.setItem('nasqo-local-session-active','1'));
        await page.goto('/?autostart=1');
        await page.getByTestId('home-action-sale').click({timeout:30000});
        const form = page.getByTestId('invoice-modal');
        await form.getByLabel('حرة',{exact:true}).check();
        await form.getByLabel('آجل',{exact:true}).check();
        await form.getByTestId('invoice-account-trigger').click();
        await form.getByTestId('invoice-account-search').fill(accountName);
        await form.getByTestId('invoice-account-list').getByRole('option').filter({hasText:accountName}).click();
        const amountOnly = form.getByRole('button',{name:'مبلغ فقط',exact:true});
        if (await amountOnly.isVisible()) await amountOnly.click();
        await form.getByLabel('إجمالي مبلغ الفاتورة',{exact:true}).fill('50');
        const fx = form.getByLabel('سعر صرف الفاتورة',{exact:true});
        await fx.fill(raw);
        const entered = await fx.inputValue();
        expect(entered).toBe(raw);
        const before = new Set(rows().map(x=>x.id));
        let sent:unknown=null, status:number|null=null;
        page.on('response', resp=>{
          const req=resp.request();
          if (req.method()==='POST' && new URL(resp.url()).pathname === root + '/ledger'){
            sent=req.postDataJSON()?.entry?.exchangeRate;status=resp.status();
          }
        });
        await form.getByTestId('invoice-save-btn').click();
        await expect.poll(async()=>status!==null || await form.getByRole('alert').first().isVisible()).toBe(true);
        const visibleAlert=form.getByRole('alert').first();
        const alert=await visibleAlert.isVisible()?await visibleAlert.innerText():'';
        const newRates=rows().filter(r=>!before.has(r.id)).map(r=>r.exchange_rate);
        results.push({raw,entered,sent,status,newRates,alert});
      } finally { await ctx.close(); }
    }
    expect(results[0].newRates).toEqual([1.25]);
    for(const item of results.slice(1)) {
      expect.soft(item.newRates, 'No posting for typed ' + item.raw).toEqual([]);
      expect.soft(item.sent, 'A zero must never be submitted as one').not.toBe(1);
    }
  } finally {
    writeFileSync(out + '/observations.json',JSON.stringify(results,null,2));
    db.close();
  }
});
