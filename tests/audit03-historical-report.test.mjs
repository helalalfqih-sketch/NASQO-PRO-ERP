import test from 'node:test';
import assert from 'node:assert/strict';
import * as sql from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';

function setup(t, name) {
  const db=sql.getSqliteDb(':memory:'), workspace='audit03-'+name, currency='ريال';
  t.after(()=>sql.closeSqliteDb());
  sql.ensureEmptyWorkspace(db,workspace);
  const warehouse=sql.upsertWarehouseRow(db,workspace,{name:'Synthetic warehouse'});
  const vendor=sql.upsertAccountRow(db,workspace,{name:'Synthetic supplier',category:'purchases',currency});
  const customer=sql.upsertAccountRow(db,workspace,{name:'Synthetic customer',category:'clients',currency});
  const item=sql.createInventoryItemRow(db,workspace,{name:'Synthetic item',unit:'each',quantity:0,avgCost:0,
    warehouseId:warehouse.id,currencyCode:currency,defaultPurchasePrice:2500,sellingPrice:3500});
  const post=(direction,quantity,price,entryDate)=>{
    const account=direction==='credit'?vendor:customer;
    return sql.insertLedgerEntryRow(db,workspace,{accountId:account.id,accountName:account.name,kind:'invoice',direction,
      currency,payment:'credit',entryDate,invoiceContent:'items',warehouseId:warehouse.id,exchangeRate:1,
      amount:quantity*price,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'each',quantity,price,total:quantity*price}]});
  };
  const report=profitBasis=>sql.getInventoryMovementsReport(db,workspace,{warehouseId:warehouse.id,itemId:item.id,
    currency,fromDate:'2026-11-01',toDate:'2026-11-30',profitBasis});
  return {db,workspace,currency,item,post,report};
}

for (const laterSale of [false,true]) test(`dated cost/avg use posted costs even when current quantity ${laterSale?'matches':'differs'}`,t=>{
  const f=setup(t,String(laterSale));
  f.post('credit',1,10,'2026-11-01');
  f.post('credit',1,30,'2026-12-01');
  if(laterSale) f.post('debit',1,40,'2026-12-02');
  const hash=captureWorkspaceSnapshot(f.db,f.workspace).sha256;
  const raw=f.db.prepare(`SELECT l.debit_minor,l.credit_minor FROM journal_entry_lines l JOIN journal_entries j
    ON j.id=l.journal_id AND j.workspace_id=l.workspace_id JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND j.entry_date<=? AND a.system_posting_role='inventory'`).all(f.workspace,'2026-11-30');
  const minor=raw.reduce((n,r)=>n+BigInt(r.debit_minor)-BigInt(r.credit_minor),0n);
  assert.equal(minor,1000n);
  const actual=Object.fromEntries(['cost','avg','last'].map(b=>[b,f.report(b).totals.totalRemainingValue]));
  console.log(JSON.stringify({laterSale,expected:{cost:10,avg:10,last:10},actual,datedInventoryMinor:minor.toString()}));
  assert.equal(captureWorkspaceSnapshot(f.db,f.workspace).sha256,hash);
  assert.deepEqual(actual,{cost:10,avg:10,last:10});
  for(const basis of ['cost','avg']) {
    const row=f.report(basis).itemRows[0];
    assert.equal(row.availableQty,1); assert.equal(row.remainingValue,10);
  }
});

test('missing historical purchase evidence is unavailable, never a current-cost last-price fallback',t=>{
  const f=setup(t,'missing');
  // Simulate an authorized historical fixture with no reconstructible movement evidence.
  // This fixture mutation is isolated and is not a production repair.
  f.db.prepare('UPDATE inventory_items SET quantity=1,avg_cost=30,valuation_minor=3000 WHERE id=?').run(f.item.id);
  const hash=captureWorkspaceSnapshot(f.db,f.workspace).sha256;
  assert.throws(()=>f.report('last'),/HISTORICAL_COST_UNAVAILABLE/);
  assert.equal(captureWorkspaceSnapshot(f.db,f.workspace).sha256,hash);
});
test('a fully sold historical item retains its actual posted COGS and profit',t=>{
  const f=setup(t,'sold-out');f.post('credit',1,10,'2026-11-01');f.post('debit',1,30,'2026-11-02');
  const hash=captureWorkspaceSnapshot(f.db,f.workspace).sha256;
  for(const b of ['cost','avg']){
    const r=f.report(b);assert.equal(r.totals.totalRemainingValue,0);assert.equal(r.totals.totalProfit,20);
  }
  assert.equal(captureWorkspaceSnapshot(f.db,f.workspace).sha256,hash);
});
