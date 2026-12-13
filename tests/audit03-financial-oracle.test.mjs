import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,sql} from './audit03-fixture.mjs';
// Independent expected values: integer arithmetic, no production math import.
const quantity=100n,sold=22n,purchasePrice=2400n,salePrice=3200n;
const oracle={purchase:quantity*purchasePrice,revenue:sold*salePrice,cogs:sold*purchasePrice,
  remaining:quantity-sold,inventory:(quantity-sold)*purchasePrice,profit:sold*(salePrice-purchasePrice)};
test('100 at 2400, then 22 at 3200: exact persisted individual postings, reports and restart',t=>{
 const f=fixture(t,'oracle');
 assert.equal(f.item.quantity,0);assert.equal(f.item.avgCost,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM journal_entries').get().n,0);
 const purchase=f.post('credit',100,2400),sale=f.post('debit',22,3200,'2026-11-02');
 const check=()=>{
  const item=sql.listWorkspaceInventoryRows(f.db,f.workspace).find(x=>x.id===f.item.id);
  assert.equal(item.quantity,Number(oracle.remaining));assert.equal(item.defaultPurchasePrice,2500);assert.equal(item.sellingPrice,3500);
  const value=f.db.prepare('SELECT valuation_minor FROM inventory_items WHERE id=?').get(f.item.id).valuation_minor;
  assert.equal(BigInt(value),oracle.inventory*100n);
  const legs=id=>f.db.prepare(`SELECT l.account_id,a.note,l.debit_minor,l.credit_minor FROM journal_entry_lines l
    JOIN journal_entries j ON j.id=l.journal_id AND j.workspace_id=l.workspace_id
    JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND j.source_ledger_id=?`).all(f.workspace,id)
    .map(r=>[r.account_id===f.customer.id?'AR':r.account_id===f.vendor.id?'AP':r.note,r.debit_minor,r.credit_minor]).sort();
  const p=legs(purchase.id),s=legs(sale.id);
  assert.deepEqual(p,[['AP',0,24000000],['nasqo:system:inventory',24000000,0]]);
  assert.deepEqual(s,[['AR',7040000,0],['nasqo:system:cost',5280000,0],['nasqo:system:inventory',0,5280000],['nasqo:system:revenue',0,7040000]]);
  for(const journal of [p,s])assert.equal(journal.reduce((n,r)=>n+BigInt(r[1])-BigInt(r[2]),0n),0n);
  const report=sql.getInventoryMovementsReport(f.db,f.workspace,{currency:f.currency,warehouseId:f.warehouse.id,itemId:f.item.id,profitBasis:'cost'});
  const actual={purchase:report.totals.totalPurchases,revenue:report.totals.totalSales,cogs:Number(oracle.revenue)-report.totals.totalProfit,
    remaining:report.itemRows[0].availableQty,inventory:report.totals.totalRemainingValue,profit:report.totals.totalProfit};
  assert.deepEqual(actual,Object.fromEntries(Object.entries(oracle).map(([k,v])=>[k,Number(v)])));
  console.log(JSON.stringify({expected:Object.fromEntries(Object.entries(oracle).map(([k,v])=>[k,v.toString()])),actual,rawPurchaseLegs:p,rawSaleLegs:s}));
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
 };
 check();f.restart();check();
});

test('100 at 2400 then 10 at 3200: independent A fixture and durable posted legs',t=>{
 const f=fixture(t,'oracle-a');
 const purchase=f.post('credit',100,2400),sale=f.post('debit',10,3200,'2026-11-02');
 const expected={quantity:90,inventory:216000,revenue:32000,cogs:24000,profit:8000};
 const check=()=>{
  const item=sql.listWorkspaceInventoryRows(f.db,f.workspace).find(x=>x.id===f.item.id);
  assert.equal(item.quantity,expected.quantity);
  assert.equal(item.defaultPurchasePrice,2500);assert.equal(item.sellingPrice,3500);
  assert.equal(f.db.prepare('SELECT valuation_minor FROM inventory_items WHERE id=?').get(f.item.id).valuation_minor,21600000);
  const legs=id=>f.db.prepare(`SELECT l.account_id,a.note,l.debit_minor,l.credit_minor FROM journal_entry_lines l
    JOIN journal_entries j ON j.id=l.journal_id AND j.workspace_id=l.workspace_id
    JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND j.source_ledger_id=?`).all(f.workspace,id)
    .map(r=>[r.account_id===f.customer.id?'AR':r.account_id===f.vendor.id?'AP':r.note,r.debit_minor,r.credit_minor]).sort();
  assert.deepEqual(legs(purchase.id),[['AP',0,24000000],['nasqo:system:inventory',24000000,0]]);
  assert.deepEqual(legs(sale.id),[['AR',3200000,0],['nasqo:system:cost',2400000,0],['nasqo:system:inventory',0,2400000],['nasqo:system:revenue',0,3200000]]);
  const actual=sql.getInventoryMovementsReport(f.db,f.workspace,{currency:f.currency,warehouseId:f.warehouse.id,itemId:f.item.id,profitBasis:'cost'});
  assert.equal(actual.totals.totalPurchases,240000);
  assert.equal(actual.totals.totalSales,expected.revenue);
  assert.equal(actual.totals.totalRemainingValue,expected.inventory);
  assert.equal(actual.totals.totalProfit,expected.profit);
  assert.equal(actual.totals.totalSales-actual.totals.totalProfit,expected.cogs);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
 };
 check();f.restart();check();
});
