import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import test from 'node:test';
import express from 'express';
import {mountSqliteApi} from '../server/sqliteApi.ts';
import {getSqliteDb,closeSqliteDb,ensureEmptyWorkspace,exportWorkspaceJsonBackup,
  loadErpDataRows,DEFAULT_WORKSPACE_ID as workspace} from '../server/sqliteDb.ts';

test('HTTP replacement, partial lists, pagination and stale deletion preserve data; one explicit revisioned delete survives reopen', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pr15-http-'));
  const previous=process.env.NASQO_SQLITE_PATH;
  process.env.NASQO_SQLITE_PATH=path.join(dir,'synthetic.sqlite');
  let db=getSqliteDb();ensureEmptyWorkspace(db,workspace);
  const app=express();app.use(express.json());mountSqliteApi(app);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try {
    const url='http://127.0.0.1:'+server.address().port+'/api/db/workspace/'+workspace+'/erp';
    const send=body=>fetch(url,{method:'PUT',headers:{'content-type':'application/json','x-nasqo-csrf':'1'},body:JSON.stringify(body)});
    const seed=JSON.parse(fs.readFileSync('tests/fixtures/erp-crud.json','utf8')).employees;
    const rows=Array.from({length:27},(_,i)=>({...seed,id:'qa-employee-'+i,name:'QA Employee '+i}));
    let saved=[];
    for(let i=0;i<rows.length;i+=9){
      const created=await send({changes:rows.slice(i,i+9).map(record=>({collection:'employees',operation:'create',record,expectedRevision:0}))});
      const body=await created.json();assert.equal(created.status,200, JSON.stringify(body));saved=body.erpData.employees;
    }
    assert.equal(saved.length,27);
    const before=exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot;
    for(const page of [[],saved.filter(r=>r.id===rows[26].id),saved.slice(0,25)]){
      const response=await send({employees:page});assert.equal(response.status,400);
      assert.deepEqual(exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot,before);
    }
    const target=saved.find(r=>r.id===rows[26].id);
    const deletion={collection:'employees',operation:'delete',record:{id:target.id},expectedRevision:target._revision};
    const stale=await send({changes:[{...deletion,expectedRevision:target._revision-1}]});
    assert.ok([400,409].includes(stale.status));
    assert.deepEqual(exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot,before);
    assert.equal((await send({changes:[deletion]})).status,200);
    closeSqliteDb();db=getSqliteDb();
    const remaining=loadErpDataRows(db,workspace).employees;
    assert.deepEqual(remaining,saved.filter(r=>r.id!==target.id));
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
    t.diagnostic(JSON.stringify({created:27,rejectedOmissions:[0,1,25],staleStatus:stale.status,explicitDeletes:1,survivors:remaining.length}));
  } finally {
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));closeSqliteDb();
    if(previous===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
