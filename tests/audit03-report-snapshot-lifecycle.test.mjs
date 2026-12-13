import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const target=process.env.NASQO_REVIEW_TARGET;
if(!target) throw new Error('NASQO_REVIEW_TARGET required');
const {fixture,sql}=await import(pathToFileURL(resolve(target,'tests/audit03-fixture.mjs')).href);
const opts=f=>({warehouseId:f.warehouse.id,currency:f.currency,fromDate:'2026-11-01',toDate:'2026-11-30',profitBasis:'cost'});
const report=f=>sql.getInventoryMovementsReport(f.db,f.workspace,opts(f));
const invalid=f=>sql.getInventoryMovementsReport(f.db,f.workspace,{...opts(f),toDate:'invalid'});
const addPending=f=>sql.createInventoryItemRow(f.db,f.workspace,{name:'Caller pending catalog',unit:'each',quantity:0,avgCost:0,warehouseId:f.warehouse.id,currencyCode:f.currency});

test('successful report closes only its owned read transaction and changes no canonical rows',t=>{
  const f=fixture(t,'read-success');f.post('credit',1,10);
  const before=f.snapshot();
  assert.equal(f.db.isTransaction,false);
  assert.equal(report(f).historicalValuation.totals.totalRemainingValue,10);
  assert.equal(f.db.isTransaction,false);
  assert.equal(f.snapshot(),before);
});

test('report error rolls back its owned read transaction and permits subsequent real posting',t=>{
  const f=fixture(t,'read-error');f.post('credit',1,10);
  const before=f.snapshot();
  assert.throws(()=>invalid(f),/scope\/date/);
  assert.equal(f.db.isTransaction,false);
  assert.equal(f.snapshot(),before);
  f.post('credit',1,30,'2026-11-02');
  assert.equal(report(f).historicalValuation.totals.totalRemainingValue,40);
  assert.equal(f.db.isTransaction,false);
});

test('successful nested report preserves caller transaction and pending writes until caller rollback',t=>{
  const f=fixture(t,'nested-success');f.post('credit',1,10);
  const before=f.snapshot();
  f.db.exec('BEGIN IMMEDIATE');
  const pending=addPending(f);
  assert.equal(report(f).historicalValuation.totals.totalRemainingValue,10);
  assert.equal(f.db.isTransaction,true);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM inventory_items WHERE id=?').get(pending.id).n,1);
  f.db.exec('ROLLBACK');
  assert.equal(f.snapshot(),before);
});

test('nested report error preserves caller transaction and unrelated pending writes',t=>{
  const f=fixture(t,'nested-error');f.post('credit',1,10);
  const before=f.snapshot();
  f.db.exec('BEGIN IMMEDIATE');
  const pending=addPending(f);
  assert.throws(()=>invalid(f),/scope\/date/);
  assert.equal(f.db.isTransaction,true);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM inventory_items WHERE id=?').get(pending.id).n,1);
  f.db.exec('ROLLBACK');
  assert.equal(f.snapshot(),before);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('default withTransaction retains original immediate write reservation behavior',t=>{
  const f=fixture(t,'default-write-mode');
  const file=f.db.prepare('PRAGMA database_list').all().find(x=>x.name==='main').file;
  const writer=new DatabaseSync(file);
  f.db.exec('PRAGMA busy_timeout=0');
  writer.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
  let called=false;
  try {
    assert.throws(()=>sql.withTransaction(f.db,()=>{called=true;}),/locked/);
    assert.equal(called,false);
    assert.equal(f.db.isTransaction,false);
  } finally {writer.exec('ROLLBACK');writer.close();}
  assert.equal(sql.withTransaction(f.db,()=>42),42);
  assert.equal(f.db.isTransaction,false);
});
