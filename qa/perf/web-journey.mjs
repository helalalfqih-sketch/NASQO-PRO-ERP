// Built React client, loopback HTTP and temporary SQLite. No mocked financial commands.
import { chromium, expect } from '@playwright/test';
import express from 'express';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { tools } from '../../tests/fixtures/sqlite-ui.ts';
import { mountSqliteApi } from '../../server/sqliteApi.ts';
import { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow, upsertWarehouseRow,
  insertInventoryItemRow, DEFAULT_WORKSPACE_ID as ws } from '../../server/sqliteDb.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(),'nasqo-perf-web-'));
process.env.NASQO_SQLITE_PATH = path.join(temp,'test.sqlite');
const db = getSqliteDb();
ensureEmptyWorkspace(db,ws);
const warehouse = upsertWarehouseRow(db,ws,{name:'مخزن القياس',isDefault:false});
const customer = upsertAccountRow(db,ws,{name:'عميل اختبار القياس',category:'clients',currency:'ريال'});
const item = insertInventoryItemRow(db,ws,{name:'صنف اختبار القياس',warehouseId:warehouse.id,unit:'حبة',quantity:20,avgCost:100});
const now = '2026-01-01T00:00:00.000Z';
const insert = db.prepare('INSERT INTO inventory_items (id,workspace_id,warehouse_id,name,unit,sku,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
db.exec('BEGIN');
for (let i=0;i<1000;i++) insert.run('synthetic-stock-'+i,ws,warehouse.id,'صنف اصطناعي '+i,'حبة','SKU-'+i,now,now);
db.exec('COMMIT');
const dataset = createHash('sha256').update(JSON.stringify({
  items:db.prepare('SELECT name,unit,sku,quantity,avg_cost FROM inventory_items ORDER BY name').all(),
  customer:customer.name, currency:customer.currency, warehouse:warehouse.name,
})).digest('hex');

const app = express();
mountSqliteApi(app);
app.get('/api/smartpro/status',(_,res)=>res.json({available:false,primary:false}));
app.get('/api/health',(_,res)=>res.json({ok:true}));
app.use(express.static(path.resolve('dist/client')));
const server = app.listen(0,'127.0.0.1');
await once(server,'listening');
const url = 'http://127.0.0.1:'+server.address().port;
const browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
const results = {source:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),mode:'Web Chrome headless loopback',browser:browser.version(),
  os:os.release(),cpu:os.cpus()[0].model,dataset,inventory:1001,runs:[]};
const root = '/api/db/workspace/'+ws;
try {
  for (let n=1;n<=5;n++) {
    const page = await browser.newPage({viewport:{width:360,height:800}});
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().startsWith(url+'/')||!/^https?:/.test(r.request().url())?r.continue():r.abort());
    await page.addInitScript(()=>{
      localStorage.setItem('nasqo-local-session-active','1');
      window.perfStats = {frames:[],heap:0};
      let prev;
      function sample(now) {
        if (prev) window.perfStats.frames.push(now-prev);
        prev = now;
        window.perfStats.heap = Math.max(window.perfStats.heap, performance.memory?.usedJSHeapSize??0);
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    const row = {}, id = t=>page.getByTestId(t);
    const home = async()=>{
      await page.goto(url+'/?autostart=1');
      await expect(id('home-freshness')).toContainText('محدّث من السجلات',{timeout:30000});
      await expect(id('home-action-sale')).toBeEnabled();
    };
    const frames = [];
    const record = async()=>{
      const stats = await page.evaluate(()=>window.perfStats);
      frames.push(...stats.frames);
      row.sampledJsHeapBytes = Math.max(row.sampledJsHeapBytes??0,stats.heap);
    };
    try {
      let start = performance.now();
      await home();
      row.homeMs = performance.now()-start;
      start = performance.now();
      await id('home-action-sale').click();
      const form = id('invoice-modal');
      await form.getByLabel('آجل',{exact:true}).check();
      await id('invoice-account-trigger').click();
      row.createMs = performance.now()-start;
      start = performance.now();
      await id('invoice-account-search').fill(customer.name);
      await id('invoice-account-list').getByRole('option').filter({hasText:customer.name}).click();
      row.accountMs = performance.now()-start;
      await form.getByLabel('مخزن الفاتورة').selectOption(warehouse.id);
      start = performance.now();
      await id('invoice-item-search').fill(item.name);
      await form.getByRole('listbox',{name:'نتائج الأصناف'}).getByRole('option').filter({hasText:item.name}).click();
      row.itemMs = performance.now()-start;
      await form.getByLabel('كمية السطر 1',{exact:true}).fill('2');
      await form.getByLabel('سعر السطر 1',{exact:true}).fill('150');
      start = performance.now();
      const response = page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname===root+'/ledger');
      await id('invoice-save-btn').click();
      const saved = await response;
      assert.equal(saved.status(),201);
      const {entry} = await saved.json();
      row.saveMs = performance.now()-start;
      await expect(form).toHaveCount(0,{timeout:30000});
      row.confirmedMs = performance.now()-start;
      assert.equal(entry.amount,300);
      const journal = db.prepare('SELECT id,total_debit_minor,total_credit_minor FROM journal_entries WHERE source_ledger_id=?').all(entry.id);
      assert.equal(journal.length,1);
      assert.equal(journal[0].total_debit_minor,50000);
      assert.equal(journal[0].total_credit_minor,50000);
      assert.deepEqual(db.prepare('SELECT debit_minor,credit_minor FROM journal_entry_lines WHERE journal_id=? ORDER BY debit_minor,credit_minor')
        .all(journal[0].id).map(l=>[l.debit_minor,l.credit_minor]),[[0,20000],[0,30000],[20000,0],[30000,0]]);
      assert.equal(db.prepare('SELECT quantity FROM inventory_items WHERE id=?').get(item.id).quantity,20-n*2);
      await record();
      await home();
      start = performance.now();
      await id('home-module-inventory').click();
      const rows = id('inventory-movements-table').locator('tbody .inv-name-col');
      await expect(rows.first()).toBeVisible({timeout:30000});
      row.inventoryMs = performance.now()-start;
      row.visibleRows = await rows.count();
      assert.ok(row.visibleRows>0 && row.visibleRows<1001);
      await expect(rows.first()).toContainText(item.name);
      await record();
      await home();
      await tools(page);
      start = performance.now();
      await id('open-items-btn').click();
      const cards = id('items-catalog-table').locator('tbody tr');
      await expect(id('catalog-page-indicator')).toContainText('1 من 67 (1001 صنف)');
      await expect(cards).toHaveCount(15);
      row.catalogMs = performance.now()-start;
      row.catalogRendered = await cards.count();
      const firstPage = await cards.allTextContents();
      start = performance.now();
      await id('catalog-next-page').click();
      await expect(id('catalog-page-indicator')).toContainText('2 من 67 (1001 صنف)');
      await expect(cards).toHaveCount(15);
      assert.notDeepEqual(await cards.allTextContents(),firstPage);
      row.pageMs = performance.now()-start;
      start = performance.now();
      await id('catalog-search-input').fill('SKU-999');
      await expect(cards).toHaveCount(1);
      await expect(id('catalog-row-synthetic-stock-999')).toContainText('صنف اصطناعي 999');
      row.catalogSearchMs = performance.now()-start;
      await record();
      await home();
      start = performance.now();
      await page.getByRole('button',{name:'المزيد',exact:true}).click();
      await page.getByRole('button',{name:'الحركة اليومية',exact:true}).click();
      await expect(id('daily-journal-screen').locator('.transaction-card').filter({hasText:customer.name}).first()).toBeVisible({timeout:30000});
      row.journalMs = performance.now()-start;
      start = performance.now();
      const trial = await page.request.get(url+root+'/reports/trial-balance',{params:{currency:'ريال'}});
      assert.equal(trial.status(),200);
      const report = await trial.json();
      row.trialHttpMs = performance.now()-start;
      assert.equal(report.netDifference,0);
      assert.equal(report.totalDebitTurnover,500*n);
      assert.equal(report.totalCreditTurnover,500*n);
      await record();
      frames.sort((a,b)=>a-b);
      assert.ok(frames.length>0);
      row.frames = frames.length;
      row.frameMedianMs = frames[Math.floor(frames.length/2)];
      row.frameP95Ms = frames[Math.ceil(frames.length*.95)-1];
      row.longFrames = frames.filter(ms=>ms>50).length;
      assert.deepEqual(errors,[]);
      console.log('WEB_SAMPLE',JSON.stringify(row));
      results.runs.push(row);
    } catch(error) {
      await page.screenshot({path:'evidence/web-failure.png'});
      console.log('Web diagnostics',row,errors, (await page.locator('body').innerText()).slice(0,850));
      throw error;
    } finally { await page.close(); }
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  console.log('WEB_EXACT',JSON.stringify({...results,runs:results.runs.length}));
} finally {
  fs.writeFileSync('evidence/web.json',JSON.stringify(results,null,2));
  await browser.close();
  server.close();
  closeSqliteDb();
  fs.rmSync(temp,{recursive:true,force:true});
}
