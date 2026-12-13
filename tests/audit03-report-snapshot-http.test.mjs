import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {performance} from 'node:perf_hooks';
import express from 'express';
import {mountSqliteApi} from '../server/sqliteApi.ts';
import {fixture,sql,captureWorkspaceSnapshot} from './audit03-fixture.mjs';

const options=f=>({warehouseId:f.warehouse.id,currency:f.currency,fromDate:'2026-11-01',toDate:'2026-11-30',profitBasis:'cost'});
const file=f=>f.db.prepare('PRAGMA database_list').all().find(x=>x.name==='main').file;
function checkIntegrity(db){
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}
function otherConnection(f){
  assert.equal(f.db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
  const w=new DatabaseSync(file(f));
  w.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0');
  return w;
}
function post(f,w,direction,price,date){
  const acc=direction==='credit'?f.vendor:f.customer;
  return sql.insertLedgerEntryRow(w,f.workspace,{accountId:acc.id,accountName:acc.name,kind:'invoice',direction,
    currency:f.currency,payment:'credit',entryDate:date,invoiceContent:'items',warehouseId:f.warehouse.id,exchangeRate:1,
    amount:price,lines:[{inventoryItemId:f.item.id,itemName:f.item.name,unit:'each',quantity:1,price,total:price}]});
}
function mixedCommit(f,w){
  post(f,w,'credit',30,'2026-11-02');
  post(f,w,'debit',40,'2026-11-03');
}
function operationalTuple(f,out){
  const row=out.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row.costAvailability,'verified');
  assert.equal(row.sellTotal,out.historicalValuation.totals.totalSales);
  return [row.actualRemainingValue,row.actualProfit,row.sellTotal];
}
function optionalTuple(f,out){
  const row=out.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row.costAvailability,'verified');
  return [row.remainingValue,row.profit,row.sellTotal];
}
function hook(f,w,phase,callback){
  let hits=0,commits=0,writerHash;
  const observed=new Proxy(f.db,{get(db,key){
    if(key==='prepare') return query=>{
      if(query.includes('valuation_minor, legacy_stock_pending FROM inventory_items')&&++hits===phase){
        console.log(JSON.stringify({phase,readerTransaction:db.isTransaction,writerTransaction:w.isTransaction,order:'before historical proof query'}));
        mixedCommit(f,w);
        commits++;
        assert.equal(w.isTransaction,false);
        writerHash=captureWorkspaceSnapshot(w,f.workspace).sha256;
      }
      return db.prepare(query);
    };
    const value=Reflect.get(db,key,db);
    return typeof value==='function'?value.bind(db):value;
  }});
  const started=performance.now(),out=callback(observed),elapsedMs=performance.now()-started;
  assert.equal(commits,1);
  assert.ok(hits>=phase);
  assert.equal(f.db.isTransaction,false);
  assert.equal(f.snapshot(),writerHash,'Report did not change committed writer records');
  console.log(JSON.stringify({phase,commits,elapsedMs,readerOwnedTransactionReleased:!f.db.isTransaction}));
  return out;
}
test('V74 optional exported provenance reader retains the same snapshot across its second proof',t=>{
  const f=fixture(t,'v74-optional');f.post('credit',1,10);
  const w=otherConnection(f);
  try{
    const out=hook(f,w,2,db=>sql.getProvenanceInventoryMovementsReport(db,f.workspace,options(f)));
    assert.deepEqual(optionalTuple(f,out),[10,0,0]);
    assert.deepEqual(optionalTuple(f,sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,options(f))),[20,20,40]);
    checkIntegrity(f.db);
  }finally{w.close();}
});
test('V74 actual report establishes BEFORE and AFTER, repeats with no leaked transaction or additional records',t=>{
  const f=fixture(t,'v74-actual');f.post('credit',1,10);
  const w=otherConnection(f);
  try{
    const out=hook(f,w,1,db=>sql.getInventoryMovementsReport(db,f.workspace,options(f)));
    assert.deepEqual(operationalTuple(f,out),[10,0,0]);
    const after=f.snapshot(),schema=f.db.prepare('PRAGMA schema_version').get().schema_version;
    const elapsed=[];
    for(let i=0;i<10;i++){
      const start=performance.now();
      assert.deepEqual(operationalTuple(f,sql.getInventoryMovementsReport(f.db,f.workspace,options(f))),[20,20,40]);
      elapsed.push(performance.now()-start);
      assert.equal(f.db.isTransaction,false);
    }
    console.log(JSON.stringify({case:'10 consecutive small-fixture reports',elapsedMs:elapsed,wal:f.db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get()}));
    const stored=f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?').get(f.item.id);
    assert.deepEqual({...stored},{quantity:1,valuation_minor:2000});
    assert.equal(f.db.prepare('PRAGMA schema_version').get().schema_version,schema);
    assert.equal(f.snapshot(),after);
    checkIntegrity(f.db);
    f.restart();
    assert.deepEqual(operationalTuple(f,sql.getInventoryMovementsReport(f.db,f.workspace,options(f))),[20,20,40]);
    assert.equal(f.snapshot(),after);
  }finally{w.close();}
});
test('V74 WAL reader stays available during another uncommitted real financial write',t=>{
  const f=fixture(t,'v74-uncommitted');f.post('credit',1,10);
  const w=otherConnection(f),before=f.snapshot();
  try{
    w.exec('BEGIN IMMEDIATE');
    post(f,w,'credit',30,'2026-11-02');
    assert.equal(w.isTransaction,true);
    f.db.exec('PRAGMA busy_timeout=0');
    const start=performance.now();
    const out=sql.getInventoryMovementsReport(f.db,f.workspace,options(f));
    assert.deepEqual(operationalTuple(f,out),[10,0,0]);
    assert.equal(w.isTransaction,true);
    assert.equal(f.db.isTransaction,false);
    console.log(JSON.stringify({case:'WAL uncommitted financial writer',elapsedMs:performance.now()-start}));
    w.exec('ROLLBACK');
    assert.equal(f.snapshot(),before);
    checkIntegrity(f.db);
  }finally{if(w.isTransaction)w.exec('ROLLBACK');w.close();}
});
test('V74 isolated workspace reader never borrows rows or proof from another concurrent workspace',t=>{
  const f=fixture(t,'v74-scope');f.post('credit',1,10);
  const w=otherConnection(f),other='audit03-v74-other';
  try{
    sql.ensureEmptyWorkspace(w,other);
    const wh=sql.upsertWarehouseRow(w,other,{name:'Other warehouse'});
    const vendor=sql.upsertAccountRow(w,other,{name:'Other supplier',category:'purchases',currency:f.currency});
    const item=sql.createInventoryItemRow(w,other,{name:'Other item',unit:'each',quantity:0,avgCost:0,warehouseId:wh.id,currencyCode:f.currency});
    const start=f.snapshot();
    let injected=false;
    const reader=new Proxy(f.db,{get(db,key){
      if(key==='prepare')return query=>{
        if(!injected&&query.includes('valuation_minor, legacy_stock_pending FROM inventory_items')){
          injected=true;
          sql.insertLedgerEntryRow(w,other,{accountId:vendor.id,accountName:vendor.name,kind:'invoice',direction:'credit',
            currency:f.currency,payment:'credit',entryDate:'2026-11-02',invoiceContent:'items',warehouseId:wh.id,
            exchangeRate:1,amount:99,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'each',quantity:1,price:99,total:99}]});
        }
        return db.prepare(query);
      };
      const value=Reflect.get(db,key,db);return typeof value==='function'?value.bind(db):value;
    }});
    const out=sql.getInventoryMovementsReport(reader,f.workspace,options(f));
    assert.equal(injected,true);
    assert.deepEqual(operationalTuple(f,out),[10,0,0]);
    assert.equal(out.itemRows.some(x=>x.id===item.id),false);
    assert.equal(f.snapshot(),start);
    const otherReport=sql.getInventoryMovementsReport(w,other,{...options(f),warehouseId:wh.id});
    assert.equal(otherReport.historicalValuation.totals.totalRemainingValue,99);
    assert.equal(otherReport.itemRows.some(x=>x.id===f.item.id),false);
    assert.equal(f.db.isTransaction,false);
    checkIntegrity(f.db);
  }finally{w.close();}
});
test('V74 mounted HTTP report preserves snapshot, actual zero and unavailable states',async t=>{
  const f=fixture(t,'v74-http');f.post('credit',1,10);
  const prior=process.env.NASQO_SQLITE_PATH;
  process.env.NASQO_SQLITE_PATH=file(f);
  const app=express();mountSqliteApi(app);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const w=otherConnection(f);
  const original=f.db.prepare;
  const url='http://127.0.0.1:'+server.address().port+'/api/db/workspace/'+f.workspace+'/inventory/report?'+new URLSearchParams(options(f));
  let injected=false;
  try{
    f.db.prepare=function(query){
      if(!injected&&query.includes('valuation_minor, legacy_stock_pending FROM inventory_items')){
        injected=true;assert.equal(f.db.isTransaction,true);
        mixedCommit(f,w);
      }
      return original.call(this,query);
    };
    const read=async()=>{const r=await fetch(url);assert.equal(r.status,200,await r.clone().text());return r.json();};
    const first=await read();
    assert.equal(injected,true);
    assert.deepEqual(operationalTuple(f,first),[10,0,0]);
    f.db.prepare=original;
    const after=f.snapshot();
    assert.deepEqual(operationalTuple(f,await read()),[20,20,40]);
    assert.equal(f.snapshot(),after);
    // Independent posted sale clears remaining inventory and proves real zero.
    post(f,w,'debit',30,'2026-11-04');
    const zero=await read();
    assert.deepEqual(operationalTuple(f,zero),[0,30,70]);
    // Synthetic unverified historical state; never represent missing cost as zero.
    w.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(f.item.id);
    const unknownBefore=f.snapshot();
    const unknown=await read(),row=unknown.itemRows.find(x=>x.id===f.item.id);
    assert.equal(row.costAvailability,'unavailable');
    assert.equal(row.actualRemainingValue,null);
    assert.equal(unknown.historicalValuation.totals.totalRemainingValue,null);
    assert.equal(f.snapshot(),unknownBefore);
    assert.equal(f.db.isTransaction,false);
    checkIntegrity(f.db);
  }finally{
    f.db.prepare=original;
    w.close();
    await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
    if(prior===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=prior;
  }
});
