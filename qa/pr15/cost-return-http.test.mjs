import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { mountSqliteApi } from '../server/sqliteApi.ts';
import {closeSqliteDb, DEFAULT_WORKSPACE_ID as ws, ensureEmptyWorkspace, getSqliteDb} from '../server/sqliteDb.ts';

test('Customer return submitted over HTTP keeps original inventory cost after reopening SQLite', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nasqo-pr15-http-'));
  const oldFile=process.env.NASQO_SQLITE_PATH;
  process.env.NASQO_SQLITE_PATH=path.join(dir,'qa.sqlite');
  let server;
  try {
    ensureEmptyWorkspace(getSqliteDb(),ws);
    const app=express();
    app.use(express.json());
    mountSqliteApi(app);
    server=app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    const root='http://127.0.0.1:'+server.address().port+'/api/db/workspace/'+ws;
    const post=async (endpoint,body)=>{
      const r=await fetch(root+endpoint,{method:'POST',headers:{'content-type':'application/json','x-nasqo-csrf':'1'},body:JSON.stringify(body)});
      const json=await r.json();
      assert.equal(r.status,201,JSON.stringify(json));
      return json;
    };
    const {account}=await post('/accounts',{account:{name:'Synthetic HTTP customer',currency:'ريال',category:'clients'}});
    const {warehouse}=await post('/warehouses',{warehouse:{name:'Synthetic HTTP warehouse'}});
    const {item}=await post('/inventory',{item:{name:'Synthetic unit',warehouseId:warehouse.id,quantity:2,avgCost:10,unit:'حبة'}});
    const base={accountId:account.id,accountName:account.name,warehouseId:warehouse.id,currency:'ريال',exchangeRate:1,
      postingStatus:'posted',invoiceContent:'items',payment:'credit',entryDate:'2024-03-01',amount:25,
      lines:[{inventoryItemId:item.id,itemName:item.name,quantity:1,price:25,total:25}]};
    const sale=await post('/ledger',{entry:{...base,id:'sold',idempotencyKey:'sold',kind:'invoice',direction:'debit'}});
    const customerReturn=await post('/ledger',{entry:{...base,id:'returned',idempotencyKey:'returned',kind:'return',direction:'credit'}});
    assert.equal(sale.entry.postingStatus,'posted');
    assert.equal(customerReturn.entry.postingStatus,'posted');
    closeSqliteDb();
    const db=getSqliteDb();
    const saved=db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
    const report=await fetch(root+'/reports/trial-balance?currency='+encodeURIComponent('ريال'));
    assert.equal(report.status,200);
    const reportBody=await report.json();
    const control=db.prepare("SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS net FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id WHERE a.system_posting_role='cost'").get();
    const result={saleHTTP:201,returnHTTP:201,quantity:saved.quantity,inventoryMinor:saved.valuation_minor,
      cogsNet:control.net,trialDifference:reportBody.netDifference};
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(result,{saleHTTP:201,returnHTTP:201,quantity:2,inventoryMinor:2000,cogsNet:0,trialDifference:0});
  } finally {
    if(server)await new Promise(resolve=>server.close(resolve));
    closeSqliteDb();
    if(oldFile===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=oldFile;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
