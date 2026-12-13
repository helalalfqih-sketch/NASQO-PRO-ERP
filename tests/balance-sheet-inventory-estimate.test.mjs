import {inventoryEstimateCurrency,sumUnverifiedInventoryEstimate,readCurrentInventoryEstimate} from '../src/utils/balanceSheetInventoryEstimate.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as sql from '../server/sqliteDb.ts';
import {computeBalanceSheet} from '../src/erp.ts';
import {captureWorkspaceSnapshot} from '../server/workspaceSnapshot.ts';
test('an estimate toggle must not count already-posted stock twice', t=>{
 const db=sql.getSqliteDb(':memory:'), w='qa-report-estimate', c='ريال';
 t.after(()=>sql.closeSqliteDb());
 sql.ensureEmptyWorkspace(db,w);
 const wh=sql.upsertWarehouseRow(db,w,{name:'Synthetic'});
 const party=sql.upsertAccountRow(db,w,{name:'Synthetic Supplier',category:'purchases',currency:c});
 const item=sql.insertInventoryItemRow(db,w,{name:'Synthetic Verified',unit:'حبة',warehouseId:wh.id,quantity:0,avgCost:0,currencyCode:c});
 const today=sql.workspaceBusinessDate(db,w);
 sql.insertLedgerEntryRow(db,w,{accountId:party.id,accountName:party.name,kind:'invoice',direction:'credit',currency:c,payment:'credit',entryDate:today,invoiceContent:'items',warehouseId:wh.id,exchangeRate:1,amount:90,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'حبة',quantity:9,price:10,total:90}]});
 const stock=db.prepare('SELECT quantity, valuation_minor FROM inventory_items WHERE id=?').get(item.id);
 assert.deepEqual(Object.values(stock),[9,9000]);
 const before=captureWorkspaceSnapshot(db,w).sha256;
 const bundle=sql.getFullWorkspaceBundle(db,w);
 const movement=sql.getInventoryMovementsReport(db,w,{currency:c,toDate:today,profitBasis:'avg'});
 const args={currency:c,baseCurrency:c,toDate:today,estimatedInventoryReportValue:sumUnverifiedInventoryEstimate(movement.itemRows,new Set(bundle.inventory.filter(x=>x.quantityUnverified).map(x=>x.id)),c)};
 const normal=computeBalanceSheet(bundle.accounts,bundle.ledger,bundle.inventory,args);
 const estimate=computeBalanceSheet(bundle.accounts,bundle.ledger,bundle.inventory,{...args,includeUnverifiedInventory:true});
 assert.equal(captureWorkspaceSnapshot(db,w).sha256,before);
 console.log(JSON.stringify({stock,sourceRemaining:movement.totals.totalRemainingValue,approved:normal.inventoryValue,estimateToggle:estimate.inventoryValue,unverified:estimate.inventoryReconciliation?.unverifiedCount}));
 assert.equal(normal.inventoryValue,90); assert.equal(estimate.inventoryReconciliation?.unverifiedCount,0);
 assert.equal(estimate.inventoryValue,90);
});

test('estimates use only genuinely unverified same-currency rows on both report contracts', () => {
 const ids=new Set(['legacy','native','foreign','unknown-native']);
 const verified={id:'approved',currencyCode:'ريال',quantityUnverified:false,remainingValue:90};
 const web={id:'legacy',currencyCode:'ريال',quantityUnverified:true,remainingValue:30};
 const native={id:'native',currencyCode:'ريال',quantityUnverified:true,remainingValue:0,estimatedRemainingValue:20,balanceBasis:'historical'};
 const foreign={id:'foreign',currencyCode:'دولار',quantityUnverified:true,remainingValue:50};
 const historicalProjectionOfApproved={...native,id:'approved',estimatedRemainingValue:100};
 assert.equal(sumUnverifiedInventoryEstimate([verified,web,native,foreign,historicalProjectionOfApproved],ids,'ريال'),50);
 assert.equal(sumUnverifiedInventoryEstimate([foreign],ids,'دولار'),50);
 assert.equal(sumUnverifiedInventoryEstimate([{...native,id:'unknown-native',estimatedRemainingValue:undefined}],ids,'ريال'),undefined);
 assert.equal(sumUnverifiedInventoryEstimate([{...web,remainingValue:Infinity}],ids,'ريال'),undefined);
});

test('a delayed result for another workspace, currency, date or prior refresh is unavailable', async () => {
 const current={uid:'A',currency:'ريال',toDate:'2026-12-12'};
 for (const old of [{...current,uid:'B'},{...current,currency:'دولار'},{...current,toDate:'2026-12-11'},{...current}]) {
   const delayed=await Promise.resolve({scope:old,value:90});
   assert.equal(readCurrentInventoryEstimate(current,delayed),undefined);
 }
 assert.equal(readCurrentInventoryEstimate(current,{scope:current,value:0}),0);
});

test('a consolidated selection cannot label a base-currency estimate as all currencies', () => {
 assert.equal(inventoryEstimateCurrency('الكل'),undefined);
 assert.equal(inventoryEstimateCurrency('جميع العملات'),undefined);
 assert.equal(inventoryEstimateCurrency(' ريال '),'ريال');
 const scope={uid:'A',currency:inventoryEstimateCurrency('الكل'),toDate:'2026-12-12'};
 assert.equal(readCurrentInventoryEstimate(scope,{scope,value:90}),undefined);
});
