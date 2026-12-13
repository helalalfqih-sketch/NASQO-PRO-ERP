import assert from 'node:assert/strict';
import test from 'node:test';
import * as sql from '../server/sqliteDb.ts';
import {captureWorkspaceSnapshot} from '../server/workspaceSnapshot.ts';

for (const sellLater of [false, true]) {
 test(sellLater?'last-purchase price stays on the historical cutoff when current quantity matches':'last-purchase price stays on the historical cutoff after a later purchase', t=>{
  const w='qa-historical-cutoff-'+Number(sellLater), c='ريال', db=sql.getSqliteDb(':memory:');
  t.after(()=>sql.closeSqliteDb());
  sql.ensureEmptyWorkspace(db,w);
  const wh=sql.upsertWarehouseRow(db,w,{name:'QA warehouse'});
  const vendor=sql.upsertAccountRow(db,w,{name:'QA vendor',category:'purchases',currency:c});
  const customer=sql.upsertAccountRow(db,w,{name:'QA customer',category:'clients',currency:c});
  const item=sql.insertInventoryItemRow(db,w,{name:'QA item',unit:'حبة',warehouseId:wh.id,quantity:0,avgCost:0,currencyCode:c});
  const invoice=(account,direction,price,day)=>sql.insertLedgerEntryRow(db,w,{accountId:account.id,accountName:account.name,kind:'invoice',direction,currency:c,payment:'credit',entryDate:day,invoiceContent:'items',warehouseId:wh.id,exchangeRate:1,amount:price,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'حبة',quantity:1,price,total:price}]});
  const cutoff='2026-11-30';
  const report=profitBasis=>sql.getInventoryMovementsReport(db,w,{warehouseId:wh.id,itemId:item.id,currency:c,fromDate:'2026-11-01',toDate:cutoff,profitBasis});
  const values=()=>Object.fromEntries(['cost','avg','last'].map(basis=>[basis,report(basis).totals.totalRemainingValue]));
  const gl=()=>db.prepare("SELECT SUM(l.debit_minor-l.credit_minor) minor FROM journal_entry_lines l JOIN journal_entries j ON l.journal_id=j.id AND l.workspace_id=j.workspace_id JOIN accounts a ON l.account_id=a.id WHERE a.workspace_id=? AND a.system_posting_role='inventory' AND a.currency=? AND j.entry_date<=?").get(w,c,cutoff).minor;
  invoice(vendor,'credit',10,'2026-11-01');
  assert.deepEqual(values(),{cost:10,avg:10,last:10});
  assert.equal(gl(),1000);
  invoice(vendor,'credit',30,'2026-12-01');
  if(sellLater)invoice(customer,'debit',40,'2026-12-02');
  const current=db.prepare('SELECT quantity,avg_cost,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
  const before=captureWorkspaceSnapshot(db,w).sha256, actual=values();
  console.log(JSON.stringify({sellLater,current,actual,datedInventoryGlMinor:gl()}));
  assert.equal(gl(),1000);
  assert.equal(report('cost').itemRows[0]?.availableQty,1);
  assert.equal(captureWorkspaceSnapshot(db,w).sha256,before);
  assert.equal(actual.last,10);
  assert.equal(sql.getInventoryMovementsReport(db,w,{warehouseId:wh.id,itemId:item.id,currency:c,profitBasis:'last'}).itemRows[0].unitCost,30);
 });
}
