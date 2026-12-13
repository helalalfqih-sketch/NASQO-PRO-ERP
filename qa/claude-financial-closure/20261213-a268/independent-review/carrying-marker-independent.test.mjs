import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import express from 'express';
const target=process.env.NASQO_REVIEW_TARGET;
if (!target) throw new Error('NASQO_REVIEW_TARGET required');
const fromTarget=path=>import(pathToFileURL(resolve(target,path)).href);
const sql=await fromTarget('server/sqliteDb.ts');
const {captureWorkspaceSnapshot}=await fromTarget('server/workspaceSnapshot.ts');
const {computeInventorySummary}=await fromTarget('src/accounting.ts');
const {mountSqliteApi}=await fromTarget('server/sqliteApi.ts');

test('independent: valid currency and metadata changes remain truthful across an unavailable carrying projection and reopen',async()=>{
  sql.closeSqliteDb();
  const dir=mkdtempSync(join(tmpdir(),'nasqo-marker-independent-'));
  const file=join(dir,'synthetic.sqlite');
  const changes={NODE_ENV:'development',NASQO_SQLITE_PATH:file,NASQO_AUTO_BOOTSTRAP_SQL:'0',NASQO_SKIP_AUTO_SQL_IMPORT:'1',K_SERVICE:undefined,NASQO_SQLITE_STRICT_PRODUCTION:undefined};
  const previous=Object.fromEntries(Object.keys(changes).map(k=>[k,process.env[k]]));
  for(const[k,v]of Object.entries(changes)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  let server;
  try{
    let db=sql.getSqliteDb(file);
    const w=sql.DEFAULT_WORKSPACE_ID;
    sql.ensureEmptyWorkspace(db,w);
    const warehouse=sql.upsertWarehouseRow(db,w,{name:'Independent warehouse'});
    const item=sql.createInventoryItemRow(db,w,{name:'Independent stock',sku:'INDEPENDENT-CARRY',unit:'each',quantity:2,avgCost:7,warehouseId:warehouse.id,currencyCode:'ريال'});
    db.prepare('UPDATE inventory_items SET valuation_minor=1100 WHERE id=?').run(item.id);
    const before=captureWorkspaceSnapshot(db,w);
    const app=express();mountSqliteApi(app);server=app.listen(0,'127.0.0.1');await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port+'/api/db/workspace/'+w;
    const request=async(method,path,body)=>{
      const response=await fetch(base+path,{method,headers:{'content-type':'application/json','x-nasqo-csrf':'1'},...(body===undefined?{}:{body:JSON.stringify(body)})});
      return {status:response.status,body:await response.json()};
    };
    const currency=await request('POST','/currencies',{currency:{name:'Independent review currency',symbol:'IR',ratePrimary:1,rateSecondary:1}});
    assert.equal(currency.status,201,JSON.stringify(currency.body));
    const afterCurrency=captureWorkspaceSnapshot(db,w);
    for(const[k,v]of Object.entries(before.tables)){
      if(k!=='currencies'&&k!=='audit_log')assert.deepEqual(afterCurrency.tables[k],v,k);
    }
    assert.deepEqual(afterCurrency.issuedNumbers,before.issuedNumbers);
    assert.equal(afterCurrency.tables.currencies.length,before.tables.currencies.length+1);
    assert.equal(afterCurrency.tables.audit_log.length,before.tables.audit_log.length+1);
    const rename=await request('PATCH','/inventory/'+item.id+'/catalog',{item:{name:'Independent renamed stock',unit:'each',sku:'INDEPENDENT-CARRY',carryingValueMinor:1400,carryingValueUnavailable:false}});
    assert.equal(rename.status,200,JSON.stringify(rename.body));
    const afterRename=captureWorkspaceSnapshot(db,w);
    for(const[k,v]of Object.entries(afterCurrency.tables)){
      if(k!=='inventory_items'&&k!=='audit_log')assert.deepEqual(afterRename.tables[k],v,k);
    }
    const oldRow=afterCurrency.tables.inventory_items.find(r=>r.id===item.id);
    const newRow=afterRename.tables.inventory_items.find(r=>r.id===item.id);
    assert.equal(newRow.name,'Independent renamed stock');
    const stripMetadata=({name,updated_at,...row})=>row;
    assert.deepEqual(stripMetadata(newRow),stripMetadata(oldRow));
    assert.equal(newRow.valuation_minor,1100);
    assert.equal(afterRename.tables.audit_log.length,afterCurrency.tables.audit_log.length+1);
    assert.deepEqual(afterRename.issuedNumbers,afterCurrency.issuedNumbers);
    for(let phase=0;phase<2;phase++){
      const response=await request('GET','?projectInventoryCarryingValue=false');
      assert.equal(response.status,200,JSON.stringify(response.body));
      const row=response.body.inventory.find(r=>r.id===item.id);
      assert.equal(row.carryingValueUnavailable,true);
      assert.equal(Object.hasOwn(row,'carryingValueMinor'),false);
      assert.throws(()=>computeInventorySummary([row]),RangeError);
      const backup=sql.exportWorkspaceJsonBackup(db,w);
      assert.deepEqual(backup.sqliteSnapshot,afterRename);
      assert.equal(Object.hasOwn(backup.inventory.find(r=>r.id===item.id),'carryingValueUnavailable'),false);
      assert.equal(Object.hasOwn(backup.inventory.find(r=>r.id===item.id),'carryingValueMinor'),false);
      assert.deepEqual(captureWorkspaceSnapshot(db,w),afterRename);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(phase===0){sql.closeSqliteDb();db=sql.getSqliteDb(file);}
    }
  }finally{
    if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
    sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});
    for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});

test('independent: exact signed current values, pending cost, unknown quantity and legacy precision retain distinct semantics',()=>{
  const row={id:'independent',warehouseId:'one',quantity:13,avgCost:111.53846153846153};
  assert.equal(computeInventorySummary([{...row,carryingValueMinor:145000}]).totalValue,1450);
  assert.equal(computeInventorySummary([{...row,quantity:-3,avgCost:100/3,carryingValueMinor:-10000}]).totalValue,-100);
  assert.equal(computeInventorySummary([{...row,carryingValueMinor:0}]).totalValue,0);
  assert.equal(computeInventorySummary([{...row,carryingValueMinor:-10000},{...row,id:'two',carryingValueMinor:9999}]).totalValue,-0.01);
  assert.equal(computeInventorySummary([{...row,quantity:1,avgCost:0.123456789}]).totalValue,0.123456789);
  assert.equal(computeInventorySummary([{...row,costUnverified:true,approvedStockValue:0,carryingValueUnavailable:true,carryingValueMinor:145000}]).totalValue,0);
  assert.equal(computeInventorySummary([{...row,costUnverified:true,approvedStockValue:0.00001,carryingValueUnavailable:true}]).totalValue,0.00001);
  const unverified=computeInventorySummary([{...row,quantityUnverified:true,carryingValueUnavailable:true}]);
  assert.equal(unverified.totalValue,0);assert.equal(unverified.verifiedCount,0);assert.equal(unverified.unverifiedCount,1);
  assert.throws(()=>computeInventorySummary([{...row,carryingValueUnavailable:true,carryingValueMinor:0}]),RangeError);
  for(const value of [null,'12',0.1,NaN,Infinity,9007199254740992,-9007199254740992]){
    assert.throws(()=>computeInventorySummary([{...row,carryingValueMinor:value}]),RangeError,String(value));
  }
  assert.equal(computeInventorySummary([{...row,carryingValueMinor:9007199254740990}]).totalValue,90071992547409.9);
  assert.throws(()=>computeInventorySummary([{...row,carryingValueMinor:9007199254740991}]),RangeError);
  assert.throws(()=>computeInventorySummary([{...row,carryingValueMinor:-9007199254740991}]),RangeError);
  assert.equal(computeInventorySummary([{...row,warehouseId:'excluded',carryingValueUnavailable:true}], 'included').totalValue,0);
});

test('independent: Hybrid backup removes both display fields while cache retains negative, unavailable and precise values',async()=>{
  const {applyHybridSnapshot,fetchUnifiedJsonExport,LOCAL_WORKSPACE_UID}=await fromTarget('src/hybrid/serviceAdapter.ts');
  const inventory=[
    {id:'signed',name:'Independent signed',warehouseId:'one',quantity:-3,avgCost:100/3,carryingValueMinor:-10000},
    {id:'unavailable',name:'Independent unavailable',warehouseId:'one',quantity:2,avgCost:7,carryingValueUnavailable:true},
    {id:'legacy',name:'Independent legacy',warehouseId:'one',quantity:1,avgCost:0.123456789}
  ];
  const input={workspaceId:LOCAL_WORKSPACE_UID,accounts:[],warehouses:[],ledger:[],inventory};
  const before=structuredClone(input);
  const cached=applyHybridSnapshot(input);
  const output=await fetchUnifiedJsonExport(LOCAL_WORKSPACE_UID);
  assert.deepEqual(input,before);
  assert.equal(cached.inventory[0].carryingValueMinor,-10000);
  assert.equal(cached.inventory[1].carryingValueUnavailable,true);
  for(const row of output.inventory){
    assert.equal(Object.hasOwn(row,'carryingValueMinor'),false);
    assert.equal(Object.hasOwn(row,'carryingValueUnavailable'),false);
    const original=before.inventory.find(r=>r.id===row.id);
    assert.equal(row.quantity,original.quantity);assert.equal(row.avgCost,original.avgCost);
  }
  assert.equal(output.inventory[2].avgCost,0.123456789);
});

