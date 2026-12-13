import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sql } from './audit03-fixture.mjs';

function args(f, date='2026-11-30', profitBasis='avg') {
  return { warehouseId:f.warehouse.id,currency:f.currency,
    fromDate:'2026-11-01',toDate:date,profitBasis };
}

test('opt-in historical contract returns dated value and preserves legacy stock reports byte-for-byte',t=>{
  const f=fixture(t);f.post('credit',1,10);f.post('credit',1,30,'2026-12-01');
  const before=f.snapshot(),params=args(f);
  const original=sql.getInventoryMovementsReport(f.db,f.workspace,params);
  const oldJson=JSON.stringify(original);
  const actual=sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,params);
  assert.equal(actual.itemRows.find(r=>r.id===f.item.id)?.remainingValue,10);
  assert.equal(actual.totals.totalRemainingValue,10);
  assert.deepEqual(actual.movements,original.movements);
  assert.deepEqual(actual.warehouses,original.warehouses);
  assert.deepEqual(actual.warehouseStocks,original.warehouseStocks);
  assert.deepEqual(actual.anomalies,original.anomalies);
  assert.equal(JSON.stringify(sql.getInventoryMovementsReport(f.db,f.workspace,params)),oldJson,
    'Original financial report must not mutate');
  assert.equal(f.snapshot(),before);
});
test('unknown prior stock costs are nullable in opt-in report without aborting legacy consumers',t=>{
  const f=fixture(t);f.post('credit',1,10);
  f.db.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(f.item.id);
  const before=f.snapshot(),old=sql.getInventoryMovementsReport(f.db,f.workspace,args(f));
  const newReport=sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,args(f));
  assert.equal(newReport.itemRows.find(r=>r.id===f.item.id)?.costAvailability,'unavailable');
  assert.equal(newReport.itemRows.find(r=>r.id===f.item.id)?.remainingValue,null);
  assert.equal(newReport.totals.totalRemainingValue,null);
  assert.equal(typeof old.itemRows.find(r=>r.id===f.item.id).remainingValue,'number');
  assert.equal(f.snapshot(),before);
});
test('real 100 purchase 22 sale journal source totals remain accurate in opt-in report',t=>{
  const f=fixture(t);f.post('credit',100,2400);f.post('debit',22,3200,'2026-11-02');
  const report=sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,args(f));
  assert.equal(report.totals.totalRemainingValue,187200);
  assert.equal(report.totals.totalProfit,17600);
  assert.equal(report.totals.totalPurchases,240000);
  assert.equal(report.totals.totalSales,70400);
  assert.equal(report.itemRows.find(x=>x.id===f.item.id)?.costAvailability,'verified');
});
test('legacy last-price remains usable but is never silently recast as actual carrying cost',t=>{
  const f=fixture(t);f.post('credit',2,10);
  const old=sql.getInventoryMovementsReport(f.db,f.workspace,args(f,'2026-11-30','last'));
  assert.equal(typeof old.totals.totalRemainingValue,'number');
  assert.throws(()=>sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,args(f,'2026-11-30','last')),
    /last-price/);
});
test('opt-in source validates malformed dates before exposing a misleading report',t=>{
  const f=fixture(t);f.post('credit',1,10);
  const hash=f.snapshot();
  for(const date of ['2026-02-30','bad-date','2026-13-01']) {
    assert.throws(()=>sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,args(f,date)),/scope\/date/);
  }
  assert.equal(f.snapshot(),hash);
});
