import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import express from 'express';
const target=process.env.NASQO_REVIEW_TARGET;
if(!target)throw new Error('NASQO_REVIEW_TARGET required');
const sql=await import(pathToFileURL(resolve(target,'server/sqliteDb.ts')).href);
const {mountSqliteApi}=await import(pathToFileURL(resolve(target,'server/sqliteApi.ts')).href);
const {captureWorkspaceSnapshot}=await import(pathToFileURL(resolve(target,'server/workspaceSnapshot.ts')).href);

test('mounted currency request must not reject after committing when carrying projection fails',async()=>{
  sql.closeSqliteDb();
  const dir=mkdtempSync(join(tmpdir(),'nasqo-carry-api-review-'));
  const file=join(dir,'synthetic.sqlite');
  const changes={NODE_ENV:'development',NASQO_SQLITE_PATH:file,NASQO_AUTO_BOOTSTRAP_SQL:'0',NASQO_SKIP_AUTO_SQL_IMPORT:'1',K_SERVICE:undefined,NASQO_SQLITE_STRICT_PRODUCTION:undefined};
  const previous=Object.fromEntries(Object.keys(changes).map(key=>[key,process.env[key]]));
  for(const [key,value]of Object.entries(changes)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  let server;
  try{
    const db=sql.getSqliteDb(file),workspace=sql.DEFAULT_WORKSPACE_ID;
    sql.ensureEmptyWorkspace(db,workspace);
    const warehouse=sql.upsertWarehouseRow(db,workspace,{name:'Synthetic warehouse'});
    const item=sql.createInventoryItemRow(db,workspace,{name:'Synthetic stock',unit:'each',quantity:1,avgCost:10,warehouseId:warehouse.id,currencyCode:'ريال'});
    db.prepare('UPDATE inventory_items SET valuation_minor=900 WHERE id=?').run(item.id);
    const before=captureWorkspaceSnapshot(db,workspace).sha256;
    const app=express();mountSqliteApi(app);server=app.listen(0,'127.0.0.1');
    await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/db/workspace/${workspace}/currencies`,{
      method:'POST',headers:{'Content-Type':'application/json','x-nasqo-csrf':'1'},body:JSON.stringify({currency:{name:'QA committed currency',symbol:'QA',ratePrimary:1,rateSecondary:1}})});
    const body=await response.json();
    const after=captureWorkspaceSnapshot(db,workspace).sha256;
    const count=db.prepare('SELECT COUNT(*) AS n FROM currencies WHERE name=?').get('QA committed currency').n;
    console.log(JSON.stringify({status:response.status,body,committedNewCurrencyCount:count,canonicalSnapshotChanged:after!==before}));
    assert.equal(response.status,400,'New strict carrying projection rejects current inconsistent state');
    assert.equal(after,before,'Rejected HTTP request must leave every canonical row unchanged');
  }finally{
    if(server){const closed=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await closed;}
    sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});
    for(const [key,value]of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  }
});
