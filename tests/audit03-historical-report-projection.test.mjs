import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sql } from './audit03-fixture.mjs';
import { readHistoricalInventoryValuations } from '../server/historicalInventoryValuation.ts';
import { projectHistoricalInventoryReport as project } from '../server/historicalInventoryReport.ts';

const report = (f, date = '2026-11-30', basis = 'avg') =>
  sql.getInventoryMovementsReport(f.db, f.workspace, {
    warehouseId: f.warehouse.id, fromDate: '2026-11-01',
    toDate: date, currency: f.currency, profitBasis: basis,
  });
const value = (f,date='2026-11-30') =>
  readHistoricalInventoryValuations(f.db,f.workspace,date,'2026-11-01');

test('dated catalog-only stock is valued from posted source on date, leaving old report unchanged', t=>{
  const f=fixture(t);
  f.post('credit',1,10,'2026-11-01');
  f.post('credit',1,30,'2026-12-01');
  const before=f.snapshot();
  const old=report(f), oldExact=JSON.stringify(old);
  const out=project(old,value(f));
  const row=out.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row?.costAvailability,'verified');
  assert.equal(row?.remainingValue,10);
  assert.equal(row?.unitCost,10);
  assert.equal(row?.availableQty,1);
  assert.equal(out.totals.totalRemainingValue,10);
  assert.equal(out.totals.unavailableItemCount,0);
  assert.deepEqual(row.sourceLedgerIds.length,1);
  assert.equal(JSON.stringify(old),oldExact);
  assert.equal(f.snapshot(),before,'Read-only projection must not write SQLite');
});

test('100 @2400 then 22 @3200 preserves exact COGS, inventory, profit and master defaults', t=>{
  const f=fixture(t);f.post('credit',100,2400);f.post('debit',22,3200,'2026-11-02');
  const old=report(f), p=readHistoricalInventoryValuations(f.db,f.workspace,'2026-11-30','2026-11-01');
  const v=project(old,p);
  const row=v.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row?.costAvailability,'verified');
  assert.equal(row?.availableQty,78);
  assert.equal(row?.remainingValue,187200);
  assert.equal(row?.profit,17600);
  assert.equal(v.totals.totalPurchases,240000);
  assert.equal(v.totals.totalSales,70400);
  assert.equal(v.totals.totalRemainingValue,187200);
  assert.equal(v.totals.totalProfit,17600);
  assert.equal(v.totalsByCurrency[0].totalProfit,17600);
  const item=f.db.prepare('SELECT default_purchase_price_minor,selling_price FROM inventory_items WHERE id=?').get(f.item.id);
  assert.equal(item.default_purchase_price_minor,250000);
  assert.equal(item.selling_price,3500);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('unproven stock keeps original legal report readable but new per-row cost is explicitly unknown',t=>{
  const f=fixture(t);
  f.post('credit',1,10);
  f.db.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(f.item.id);
  const before=f.snapshot(), old=report(f), original=JSON.stringify(old);
  const proof=value(f);
  assert.equal(proof.get(f.item.id).costAvailability,'unavailable');
  const projected=project(old,proof);
  const row=projected.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row.costAvailability,'unavailable');
  assert.equal(row.remainingValue,null);
  assert.equal(row.unitCost,null);
  assert.equal(row.profit,null);
  assert.equal(projected.totals.totalRemainingValue,null);
  assert.equal(projected.totals.totalProfit,null);
  assert.equal(projected.totals.unavailableItemCount,1);
  assert.equal(projected.totalsByCurrency[0].unavailableRows,1);
  assert.equal(JSON.stringify(old),original,'No change to legacy report structure or values');
  assert.equal(f.snapshot(),before,'No writes or fallback valuation');
});

test('mixed provable/unprovable rows remain separately inspectable in a single report',t=>{
  const f=fixture(t);f.post('credit',2,10);
  const second=sql.createInventoryItemRow(f.db,f.workspace,{
    name:'Stock pending original basis',unit:'each',quantity:0,avgCost:0,
    warehouseId:f.warehouse.id,currencyCode:f.currency,
  });
  sql.insertLedgerEntryRow(f.db,f.workspace,{
    accountId:f.vendor.id,accountName:f.vendor.name,kind:'invoice',
    direction:'credit',currency:f.currency,payment:'credit',
    entryDate:'2026-11-05',invoiceContent:'items',warehouseId:f.warehouse.id,
    exchangeRate:1,amount:30,
    lines:[{inventoryItemId:second.id,itemName:second.name,unit:'each',
      quantity:1,price:30,total:30}],
  });
  f.db.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(second.id);
  const original=report(f),before=f.snapshot(),val=value(f),r=project(original,val);
  assert.equal(r.itemRows.find(x=>x.id===f.item.id)?.costAvailability,'verified');
  assert.equal(r.itemRows.find(x=>x.id===f.item.id)?.remainingValue,20);
  assert.equal(r.itemRows.find(x=>x.id===second.id)?.costAvailability,'unavailable');
  assert.equal(r.itemRows.find(x=>x.id===second.id)?.remainingValue,null);
  assert.equal(r.totals.unavailableItemCount,1);
  assert.equal(r.totals.totalRemainingValue,null);
  assert.equal(r.totalsByCurrency[0].totalRemainingValue,null);
  assert.equal(f.snapshot(),before);
  assert.equal(original.itemRows.length,r.itemRows.length);
});

test('a mismatched four-decimal quantity is unavailable even with a forged verified proof',t=>{
  const f=fixture(t);f.post('credit',1,10);
  const r=report(f),p=value(f);
  const forged=new Map(p);forged.set(f.item.id,{...p.get(f.item.id),quantity:2});
  const got=project(r,forged).itemRows.find(x=>x.id===f.item.id);
  assert.equal(got?.costAvailability,'unavailable');
  assert.equal(got?.historicalCostReason,'MISSING_OR_SCOPE_MISMATCH_HISTORICAL_PROOF');
  assert.equal(got?.remainingValue,null);
});

test('multiple currencies refuse a fictitious consolidated money total, retain individual buckets',t=>{
  const f=fixture(t);f.post('credit',1,10);
  const r=report(f),p=value(f);const source={
    ...r,
    itemRows:[...r.itemRows,{
      ...r.itemRows[0],id:'synthetic-usd',name:'USD test',currencyCode:'دولار',availableQty:1,
      openingQty:1,hasMovement:false,remainingValue:7,unitCost:7,profit:0,sellTotal:0,
    }],
    totalsByCurrency:[...r.totalsByCurrency,{
      currency:'دولار',totalSales:0,totalPurchases:0,totalProfit:0,
      totalRemainingValue:7,totalRemainingQty:1,activeItemsCount:0,
    }],
  };
  const both=new Map(p);both.set('synthetic-usd',{
    costAvailability:'verified',quantity:1,valueMinor:700,remainingValue:7,
    costOfGoodsSoldMinor:0,unitCost:7,sourceLedgerIds:[],
  });
  const result=project(source,both);
  assert.equal(result.totals.mixedCurrenciesRequireApprovedConversion,true);
  assert.equal(result.totals.totalRemainingValue,null);
  assert.equal(result.totals.totalProfit,null);
  assert.equal(result.totals.totalSales,null);
  assert.equal(result.totals.totalPurchases,null);
  assert.equal(result.totalsByCurrency.find(x=>x.currency==='ريال')?.totalRemainingValue,10);
  assert.equal(result.totalsByCurrency.find(x=>x.currency==='دولار')?.totalRemainingValue,7);
});

test('last-price interpretation is not relabelled as historical carrying value',t=>{
  const f=fixture(t);f.post('credit',2,10);
  assert.throws(()=>project(report(f,'2026-11-30','last'),value(f)),/last-price/);
});

test('unknown provenance never becomes zero through a missing map entry',t=>{
  const f=fixture(t);f.post('credit',1,10);
  const r=report(f),projected=project(r,new Map());
  assert.equal(projected.itemRows.find(x=>x.id===f.item.id)?.historicalCostReason,
    'MISSING_OR_SCOPE_MISMATCH_HISTORICAL_PROOF');
  assert.equal(projected.totals.totalRemainingValue,null);
  assert.equal(projected.totals.totalProfit,null);
});

test('unverified opening omitted by the old quantity report cannot yield a false verified zero aggregate', t=>{
  const f=fixture(t,'opening-no-activity');
  // Synthetic legacy fixture only: the current source cannot prove its opening.
  f.db.prepare('UPDATE inventory_items SET quantity=5,quantity_unverified=1 WHERE id=?').run(f.item.id);
  const before=f.snapshot();
  const check=()=>{
    const original=report(f), p=value(f), originalBytes=JSON.stringify(original);
    const row=original.itemRows.find(x=>x.id===f.item.id);
    assert.equal(row.quantityUnverified,true);
    assert.equal(row.catalogQuantity,5);
    assert.equal(row.openingQty,0);
    assert.equal(row.availableQty,0);
    assert.equal(row.hasMovement,false);
    assert.equal(original.totalsByCurrency.length,0);
    const actual=project(original,p,{currency:f.currency,warehouseId:f.warehouse.id});
    assert.equal(actual.itemRows.find(x=>x.id===f.item.id).remainingValue,null);
    assert.equal(actual.totals.costAvailability,'unavailable');
    assert.equal(actual.totals.totalRemainingValue,null);
    assert.equal(actual.totals.totalProfit,null);
    assert.equal(actual.totals.unavailableItemCount,1);
    assert.deepEqual(actual.totals.unavailableByCurrency,[{currency:f.currency,unavailableRows:1,hasReportBucket:false}]);
    assert.equal(JSON.stringify(original),originalBytes);
    assert.equal(f.snapshot(),before);
  };
  check();f.restart();check();
});

test('selected currency excludes unrelated unverified cards from the historical aggregate', t=>{
  const f=fixture(t,'scope-currency');f.post('credit',1,10);
  const old=report(f), p=value(f);
  const foreign={...old.itemRows[0],id:'foreign-unverified',currencyCode:'دولار',
    hasMovement:false,openingQty:0,availableQty:0,quantityUnverified:true,catalogQuantity:5};
  const out=project({...old,itemRows:[...old.itemRows,foreign]},p,{currency:f.currency,warehouseId:f.warehouse.id});
  assert.equal(out.totals.totalRemainingValue,10);
  assert.equal(out.totals.unavailableItemCount,0);
  assert.equal(out.totals.mixedCurrenciesRequireApprovedConversion,false);
  const unscoped=project({...old,itemRows:[...old.itemRows,foreign]},p);
  assert.equal(unscoped.totals.totalRemainingValue,null);
  assert.equal(unscoped.totals.mixedCurrenciesRequireApprovedConversion,true);
  assert.deepEqual(unscoped.totals.unavailableByCurrency,[{currency:'دولار',unavailableRows:1,hasReportBucket:false}]);
});

test('equal zero quantities in another warehouse never prove the selected warehouse COGS', t=>{
  const f=fixture(t,'warehouse-scope');
  f.post('credit',1,10);f.post('debit',1,30,'2026-11-02');
  const original=report(f), p=value(f);
  assert.equal(p.get(f.item.id).costAvailability,'verified');
  assert.equal(p.get(f.item.id).quantity,0);
  const actual=project(original,p,{currency:f.currency,warehouseId:'different-warehouse'});
  const row=actual.itemRows.find(x=>x.id===f.item.id);
  assert.equal(row.costAvailability,'unavailable');
  assert.equal(row.profit,null);
  assert.equal(actual.totals.totalProfit,null);
});
