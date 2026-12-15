import assert from 'node:assert/strict'; import test from 'node:test';
import * as sql from './repo/server/sqliteDb.ts';
import {computeBalanceSheet} from './repo/src/erp.ts';
import {captureWorkspaceSnapshot} from './repo/server/workspaceSnapshot.ts';
test('report valuation agrees with exact journal and SQLite carrying value before and after sell-out',t=>{
 const w='qa-exact-projection', c='ريال', db=sql.getSqliteDb(':memory:');t.after(()=>sql.closeSqliteDb());
 sql.ensureEmptyWorkspace(db,w);
 const wh=sql.upsertWarehouseRow(db,w,{name:'QA'});
 const vendor=sql.upsertAccountRow(db,w,{name:'QA vendor',category:'purchases',currency:c}), customer=sql.upsertAccountRow(db,w,{name:'QA customer',category:'clients',currency:c});
 const item=sql.insertInventoryItemRow(db,w,{name:'QA item',unit:'حبة',warehouseId:wh.id,quantity:0,avgCost:0,currencyCode:c});
 const day=sql.workspaceBusinessDate(db,w);
 const invoice=(account,direction,quantity,price,amount)=>sql.insertLedgerEntryRow(db,w,{accountId:account.id,accountName:account.name,kind:'invoice',direction,currency:c,payment:'credit',entryDate:day,invoiceContent:'items',warehouseId:wh.id,exchangeRate:1,amount,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'حبة',quantity,price,total:amount}]});
 const inspect=(expectedQty,expectedMinor,expectedReport)=>{
  const stock=db.prepare('SELECT quantity, valuation_minor FROM inventory_items WHERE id=?').get(item.id);assert.deepEqual(Object.values(stock),[expectedQty,expectedMinor]);
  const gl=db.prepare("SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) value FROM journal_entry_lines l JOIN accounts a ON l.account_id=a.id WHERE a.workspace_id=? AND a.system_posting_role='inventory' AND a.currency=?").get(w,c).value;
  const sha=captureWorkspaceSnapshot(db,w).sha256;const bundle=sql.getFullWorkspaceBundle(db,w);const bs=computeBalanceSheet(bundle.accounts,bundle.ledger,bundle.inventory,{currency:c,toDate:day,baseCurrency:c}); const movement=sql.getInventoryMovementsReport(db,w,{currency:c,itemId:item.id,profitBasis:'cost'});
  const observed={qty:stock.quantity,stockMinor:stock.valuation_minor,glMinor:gl,balanceSheet:bs.inventoryValue,movement:movement.totals.totalRemainingValue};
  console.log(JSON.stringify(observed));assert.equal(gl,expectedMinor);assert.equal(bs.inventoryValue,expectedReport);assert.equal(movement.totals.totalRemainingValue,expectedReport);assert.equal(captureWorkspaceSnapshot(db,w).sha256,sha);
 };
 invoice(vendor,'credit',2,1,2);invoice(vendor,'credit',1,1.01,1.01);inspect(3,301,3.01);
 invoice(customer,'debit',3,2,6);inspect(0,0,0);
});
