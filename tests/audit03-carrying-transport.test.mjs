import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow, DEFAULT_WORKSPACE_ID as w} from '../server/sqliteDb.ts';
import assert from 'node:assert/strict';
import test from 'node:test';

test('mounted inventory HTTP transports recorded carrying value and ignores injected read-only inputs after reopen',async()=>{
  const {default:express}=await import('express');
  const {once}=await import('node:events');
  const {mountSqliteApi}=await import('../server/sqliteApi.ts');
  const {upsertWarehouseRow}=await import('../server/sqliteDb.ts');
  const {captureWorkspaceSnapshot}=await import('../server/workspaceSnapshot.ts');
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-carrying-http-'));
  const previousPath=process.env.NASQO_SQLITE_PATH;
  const file=join(dir,'qa.sqlite');
  let server;
  closeSqliteDb();process.env.NASQO_SQLITE_PATH=file;
  try {
    let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
    const supplier=upsertAccountRow(db,w,{name:'QA HTTP WAC supplier',category:'purchases',currency:'ريال'});
    const warehouse=upsertWarehouseRow(db,w,{name:'QA HTTP East'});
    const app=express();mountSqliteApi(app);
    server=app.listen(0,'127.0.0.1');await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port+'/api/db/workspace/'+w;
    const request=async(method,route,body,status)=>{
      const response=await fetch(base+route,{method,headers:{'content-type':'application/json','x-nasqo-csrf':'1'},
        ...(body===undefined?{}:{body:JSON.stringify(body)})});
      const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;
    };
    const {item}=await request('POST','/inventory',{item:{name:'QA HTTP WAC item',sku:'QA-HTTP-WAC',
      warehouseId:warehouse.id,unit:'حبة',quantity:10,avgCost:100,carryingValueMinor:999,carryingValueUnavailable:true}},201);
    assert.equal(item.carryingValueMinor,100000);
    await request('POST','/ledger',{entry:{accountId:supplier.id,accountName:supplier.name,warehouseId:warehouse.id,
      kind:'invoice',invoiceContent:'items',entryDate:'2026-12-13',payment:'credit',direction:'credit',amount:450,currency:'ريال',
      lines:[{itemName:item.name,inventoryItemId:item.id,unit:'حبة',warehouseId:warehouse.id,unitNum:1,quantity:3,price:150,discount:0,total:450}]}},201);
    const posted=captureWorkspaceSnapshot(db,w);
    for(const forged of [999,0,-1,null,'forged']) {
      await request('PATCH','/inventory/'+item.id,{item:{name:item.name,warehouseId:warehouse.id,carryingValueMinor:forged,carryingValueUnavailable:true}},200);
      assert.deepEqual(captureWorkspaceSnapshot(db,w),posted,'read-only projection injection must not change a stock count');
    }
    await request('PATCH','/inventory/'+item.id+'/catalog',{item:{name:item.name,carryingValueMinor:999,carryingValueUnavailable:true}},200);
    await request('POST','/inventory/import',{items:[{name:item.name,sku:'QA-HTTP-WAC',carryingValueMinor:999,carryingValueUnavailable:true},
      {name:'QA HTTP imported card',sku:'QA-HTTP-NEW',carryingValueMinor:999,carryingValueUnavailable:true}],mode:'upsert'},201);
    const afterMetadata=captureWorkspaceSnapshot(db,w);
    for(const [table,rows] of Object.entries(posted.tables)) {
      if(table!=='inventory_items' && table!=='audit_log') assert.deepEqual(afterMetadata.tables[table],rows,table);
    }
    assert.deepEqual(afterMetadata.issuedNumbers,posted.issuedNumbers);
    for(let phase=0;phase<2;phase++) {
      const before=captureWorkspaceSnapshot(db,w);
      const bundle=await request('GET','',undefined,200);
      const record=bundle.inventory.find(row=>row.id===item.id);
      assert.equal(record.quantity,13);assert.equal(record.avgCost,111.53846153846153);
      assert.equal(record.carryingValueMinor,145000);
      assert.equal(record.carryingValueUnavailable,undefined);
      const imported=bundle.inventory.find(row=>row.sku==='QA-HTTP-NEW');
      assert.equal(imported.quantity,0);assert.equal(imported.carryingValueMinor,undefined);
      assert.equal(computeInventorySummary([record],warehouse.id).totalValue,1450);
      const report=await request('GET','/inventory/report?warehouseId='+encodeURIComponent(warehouse.id),undefined,200);
      assert.equal(report.itemRows.find(row=>row.id===item.id).remainingValue,1450);
      assert.deepEqual(captureWorkspaceSnapshot(db,w),before,'HTTP read and summary must preserve all persisted tables');
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
    }
    db.prepare('UPDATE inventory_items SET valuation_minor=90000 WHERE id=?').run(item.id);
    const inconsistent=captureWorkspaceSnapshot(db,w);
    const unavailable=await request('GET','?projectInventoryCarryingValue=false',undefined,200);
    const invalidRecord=unavailable.inventory.find(row=>row.id===item.id);
    assert.equal(invalidRecord.carryingValueUnavailable,true);
    assert.equal(Object.hasOwn(invalidRecord,'carryingValueMinor'),false);
    assert.throws(()=>computeInventorySummary([invalidRecord]),RangeError);
    assert.deepEqual(captureWorkspaceSnapshot(db,w),inconsistent);
    const currencyResult=await request('POST','/currencies',{currency:{name:'QA carrying currency',symbol:'QA',ratePrimary:1,rateSecondary:1}},201);
    assert(currencyResult.currencies.some(row=>row.name==='QA carrying currency'));
    const afterCurrency=captureWorkspaceSnapshot(db,w);
    for(const [table,rows] of Object.entries(inconsistent.tables)) {
      if(table!=='currencies' && table!=='audit_log') assert.deepEqual(afterCurrency.tables[table],rows,table);
    }
    assert.equal(afterCurrency.tables.currencies.length,inconsistent.tables.currencies.length+1);
    assert.equal(afterCurrency.tables.audit_log.length,inconsistent.tables.audit_log.length+1);
    assert.deepEqual(afterCurrency.tables.currencies.slice(0,-1),inconsistent.tables.currencies);
    assert.deepEqual(afterCurrency.tables.audit_log.slice(0,-1),inconsistent.tables.audit_log);
    const review=await request('POST','/restore/prepare',{},200);
    const safety=await request('GET','/restore/safety/'+review.token,undefined,200);
    assert.equal(JSON.stringify(safety.sqliteSnapshot),JSON.stringify(afterCurrency));
    assert.equal(Object.hasOwn(safety.inventory.find(row=>row.id===item.id),'carryingValueMinor'),false);
    assert.equal(Object.hasOwn(safety.inventory.find(row=>row.id===item.id),'carryingValueUnavailable'),false);
    closeSqliteDb();db=getSqliteDb(file);
    assert.deepEqual(captureWorkspaceSnapshot(db,w),afterCurrency,'safety backup must preserve the invalid source without changing it');
    const reopened=await request('GET','',undefined,200);
    assert.equal(reopened.inventory.find(row=>row.id===item.id).carryingValueUnavailable,true);
  } finally {
    if(server) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    closeSqliteDb();
    if(previousPath===undefined) delete process.env.NASQO_SQLITE_PATH;
    else process.env.NASQO_SQLITE_PATH=previousPath;
    rmSync(dir,{recursive:true,force:true});
  }
});

test('Hybrid JSON export strips carrying projections without changing cached or legacy values',async()=>{
  const {applyHybridSnapshot,fetchUnifiedJsonExport,LOCAL_WORKSPACE_UID}=await import('../src/hybrid/serviceAdapter.ts');
  const inventory=[
    {id:'qa-hybrid-carrying',name:'QA approved',quantity:13,avgCost:111.53846153846153,warehouseId:'qa',carryingValueMinor:145000},
    {id:'qa-hybrid-unavailable',name:'QA unavailable',quantity:10,avgCost:100,warehouseId:'qa',carryingValueUnavailable:true},
    {id:'qa-hybrid-historical',name:'QA historical',quantity:1,avgCost:0.123456789,warehouseId:'qa'},
  ];
  const snapshot={workspaceId:LOCAL_WORKSPACE_UID,accounts:[],ledger:[],warehouses:[],inventory};
  const before=structuredClone(snapshot);
  const cached=applyHybridSnapshot(snapshot);
  const exported=await fetchUnifiedJsonExport(LOCAL_WORKSPACE_UID);
  const expected=inventory.map(({carryingValueMinor,carryingValueUnavailable,...item})=>item);
  assert.deepEqual(exported.inventory,expected);
  assert.deepEqual(snapshot,before);
  assert.equal(cached.inventory[0].carryingValueMinor,145000);
  assert.equal(cached.inventory[1].carryingValueUnavailable,true);
  assert.equal(exported.inventory[2].avgCost,0.123456789);
});
