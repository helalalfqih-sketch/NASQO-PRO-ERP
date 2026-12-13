import test from 'node:test';
import assert from 'node:assert/strict';
import * as sql from './repo/server/sqliteDb.ts';
for(const direction of ['credit','debit']) test('mismatched catalog currency is atomically rejected for '+(direction==='credit'?'purchase':'sale'), t=>{
  const db=sql.getSqliteDb(':memory:');t.after(()=>sql.closeSqliteDb());
  const ws='qa-currency-invoice';
  sql.ensureEmptyWorkspace(db,ws);
  sql.upsertCurrencyRow(db,ws,{name:'USD',ratePrimary:250,rateSecondary:250});
  const wh=sql.upsertWarehouseRow(db,ws,{name:'QA WH'});
  const account=sql.upsertAccountRow(db,ws,{name:'Synthetic USD',category:direction==='credit'?'purchases':'clients',currency:'USD'});
  const item=sql.createInventoryItemRow(db,ws,{name:'QA one',unit:'each',quantity:0,avgCost:0,currencyCode:'ريال',sellingPrice:3500,defaultPurchasePrice:2500,warehouseId:wh.id});
  if(direction==='debit'){
    const yer=sql.upsertAccountRow(db,ws,{name:'Synthetic YER',category:'purchases',currency:'ريال'});
    sql.insertLedgerEntryRow(db,ws,{accountId:yer.id,accountName:yer.name,kind:'invoice',direction:'credit',currency:'ريال',payment:'credit',
      entryDate:sql.workspaceBusinessDate(db,ws),invoiceContent:'items',warehouseId:wh.id,exchangeRate:1,amount:4800,
      lines:[{inventoryItemId:item.id,itemName:item.name,unit:'each',quantity:2,price:2400,total:4800}]});
  }
  const storage=()=>sql.exportWorkspaceJsonBackup(db,ws).sqliteSnapshot;
  const before=storage();
  const price=direction==='credit'?2500:3500;
  assert.throws(()=>sql.insertLedgerEntryRow(db,ws,{accountId:account.id,accountName:account.name,kind:'invoice',direction,currency:'USD',payment:'credit',
    entryDate:sql.workspaceBusinessDate(db,ws),invoiceContent:'items',warehouseId:wh.id,exchangeRate:250,amount:price,
    lines:[{inventoryItemId:item.id,itemName:item.name,unit:'each',quantity:1,price,total:price}]}), /عملة الصنف/);
  assert.deepEqual(storage(),before);
});
