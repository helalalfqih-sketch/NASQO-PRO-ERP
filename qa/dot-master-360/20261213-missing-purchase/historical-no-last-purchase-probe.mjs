import assert from 'node:assert/strict';
import test from 'node:test';
import * as sql from './repo/server/sqliteDb.ts';
import {captureWorkspaceSnapshot} from './repo/server/workspaceSnapshot.ts';

test('a later purchase must not change a last-purchase report with no purchase by the cutoff', t=>{
 const ws='qa-historical-no-last-purchase', currency='ريال', db=sql.getSqliteDb(':memory:');
 t.after(()=>sql.closeSqliteDb());
 sql.ensureEmptyWorkspace(db,ws);
 const wh=sql.upsertWarehouseRow(db,ws,{name:'QA warehouse'});
 const supplier=sql.upsertAccountRow(db,ws,{name:'QA supplier',category:'purchases',currency});
 const cutoff=sql.workspaceBusinessDate(db,ws);
 const tomorrow=new Date(cutoff+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
 const purchaseDate=tomorrow.toISOString().slice(0,10);
 const item=sql.createInventoryItemRow(db,ws,{warehouseId:wh.id,name:'QA opening item',unit:'حبة',currencyCode:currency,quantity:1,avgCost:10});
 const scope={warehouseId:wh.id,itemId:item.id,currency,toDate:cutoff,profitBasis:'last'};
 const inspect=()=>{
  const dbHash=captureWorkspaceSnapshot(db,ws).sha256;
  const report=sql.getInventoryMovementsReport(db,ws,scope);
  const gl=db.prepare("SELECT SUM(l.debit_minor-l.credit_minor) minor FROM journal_entry_lines l JOIN journal_entries j ON l.journal_id=j.id AND l.workspace_id=j.workspace_id JOIN accounts a ON l.account_id=a.id AND a.workspace_id=l.workspace_id WHERE a.workspace_id=? AND a.system_posting_role='inventory' AND a.currency=? AND j.entry_date<=?").get(ws,currency,cutoff).minor;
  assert.equal(captureWorkspaceSnapshot(db,ws).sha256,dbHash);
  return {qty:report.itemRows[0].availableQty,lastBasis:report.itemRows[0].unitCost,remaining:report.totals.totalRemainingValue,gl};
 };
 const before=inspect();
 sql.insertLedgerEntryRow(db,ws,{accountId:supplier.id,accountName:supplier.name,kind:'invoice',direction:'credit',currency,payment:'credit',entryDate:purchaseDate,invoiceContent:'items',warehouseId:wh.id,exchangeRate:1,amount:30,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'حبة',quantity:1,price:30,total:30}]});
 const after=inspect();
 console.log(JSON.stringify({cutoff,purchaseDate,before,after}));
 assert.equal(before.gl,1000);assert.equal(after.gl,1000);
 assert.equal(before.qty,1);assert.equal(after.qty,1);
 assert.deepEqual(after,before);
});
