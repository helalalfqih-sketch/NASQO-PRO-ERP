import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, sql} from './audit03-fixture.mjs';

const opts=(f,extra={})=>({warehouseId:f.warehouse.id,fromDate:'2026-11-01',
  toDate:'2026-11-30',currency:f.currency,profitBasis:'cost',...extra});
const report=(f,extra={})=>sql.getInventoryMovementsReport(f.db,f.workspace,opts(f,extra));

test('V71 actual dated report uses source-linked amounts before and after a later purchase',t=>{
  const f=fixture(t,'v71-date');
  f.post('credit',1,10,'2026-11-01');
  f.post('credit',1,30,'2026-12-01');
  const before=f.snapshot();
  for(const basis of ['avg','cost']){
    const out=report(f,{profitBasis:basis});
    const row=out.itemRows.find(x=>x.id===f.item.id);
    assert.equal(row.costAvailability,'verified');
    assert.equal(row.actualRemainingValue,10);
    assert.equal(row.remainingValue,10);
    assert.equal(row.valuationBasis,'posted_source');
    assert.equal(out.historicalValuation.totals.totalRemainingValue,10);
    assert.equal(out.totals.totalRemainingValue,10);
    assert.equal(out.historicalValuation.legacyNumericFieldsAreEstimates,false);
  }
  f.restart();
  assert.equal(report(f).itemRows.find(x=>x.id===f.item.id).actualRemainingValue,10);
  assert.equal(f.snapshot(),before);
});

test('V71 actual report leaves unknown legacy values readable but never presents them as actual',t=>{
  const f=fixture(t,'v71-unknown');
  f.post('credit',1,10);
  f.db.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(f.item.id);
  const before=f.snapshot();
  const out=report(f);
  const row=out.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row.costAvailability,'unavailable');
  assert.equal(row.actualRemainingValue,null);
  assert.equal(row.actualUnitCost,null);
  assert.equal(row.actualProfit,null);
  assert.equal(row.valuationBasis,'legacy_estimate');
  assert.equal(typeof row.remainingValue,'number','Original numeric compatibility contract preserved');
  assert.equal(row.legacyEstimate.remainingValue,row.remainingValue);
  assert.equal(out.historicalValuation.totals.totalRemainingValue,null);
  assert.equal(out.historicalValuation.legacyNumericFieldsAreEstimates,true);
  assert.equal(sql.getProvenanceInventoryMovementsReport(f.db,f.workspace,opts(f)).totals.totalRemainingValue,null);
  assert.equal(f.snapshot(),before);
});

test('V71 actual report does not falsely verify a suppressed opening',t=>{
  const f=fixture(t,'v71-opening');
  f.db.prepare('UPDATE inventory_items SET quantity=5,quantity_unverified=1 WHERE id=?').run(f.item.id);
  const before=f.snapshot(),out=report(f);
  assert.equal(out.itemRows.find(x=>x.id===f.item.id).actualRemainingValue,null);
  assert.equal(out.historicalValuation.totals.unavailableItemCount,1);
  assert.equal(out.historicalValuation.totals.totalRemainingValue,null);
  assert.equal(f.snapshot(),before);
});

test('V71 actual report carries exact actual posted COGS and gross profit with no master mutation',t=>{
  const f=fixture(t,'v71-profit');
  f.post('credit',100,2400);
  f.post('debit',10,3200,'2026-11-02');
  const before=f.snapshot(),out=report(f);
  const row=out.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row.availableQty,90);
  assert.equal(row.actualRemainingValue,216000);
  assert.equal(row.actualProfit,8000);
  assert.equal(out.historicalValuation.totals.totalProfit,8000);
  assert.equal(out.historicalValuation.totals.totalRemainingValue,216000);
  assert.equal(out.totals.totalProfit,8000);
  const item=f.db.prepare('SELECT default_purchase_price_minor,selling_price FROM inventory_items WHERE id=?').get(f.item.id);
  assert.equal(item.default_purchase_price_minor,250000);
  assert.equal(item.selling_price,3500);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(f.snapshot(),before);
});

test('V72 selected currency activity with conflicting catalog currency is explicitly incomplete',t=>{
  const f=fixture(t,'v72-currency-conflict');
  f.post('credit',1,10,'2026-11-01');
  // Isolated synthetic historical mismatch; native posting normally rejects
  // conflicting identities. Reuse the existing historical evidence corruption
  // fixture pattern. The dated reader must not rewrite such history.
  f.db.prepare("UPDATE ledger_entries SET currency='دولار' WHERE workspace_id=?").run(f.workspace);
  const before=f.snapshot();
  const check=()=>{
    const out=report(f,{currency:'دولار'});
    const row=out.itemRows.find(x=>x.id===f.item.id);
    assert.equal(row.currencyCode,'ريال');
    assert.equal(row.hasMovement,true);
    assert.equal(row.buyTotal,10);
    assert.equal(row.costAvailability,'unavailable');
    assert.equal(row.actualRemainingValue,null);
    const historical=out.historicalValuation;
    const selected=historical.totalsByCurrency.find(x=>x.currency==='دولار');
    assert.ok(selected);
    assert.equal(selected.costAvailability,'unavailable');
    assert.equal(selected.totalRemainingValue,null);
    assert.equal(selected.totalProfit,null);
    assert.equal(selected.unavailableRows,1);
    assert.equal(historical.totals.costAvailability,'unavailable');
    assert.equal(historical.totals.totalRemainingValue,null);
    assert.equal(historical.totals.totalProfit,null);
    assert.equal(historical.totals.unavailableItemCount,1);
    assert.equal(historical.totals.mixedCurrenciesRequireApprovedConversion,false);
    assert.deepEqual(historical.totals.unavailableByCurrency,
      [{currency:'دولار',unavailableRows:1,hasReportBucket:true}]);
    assert.equal(historical.legacyNumericFieldsAreEstimates,true);
    assert.equal(f.snapshot(),before);
    assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
  };
  check();f.restart();check();
});
