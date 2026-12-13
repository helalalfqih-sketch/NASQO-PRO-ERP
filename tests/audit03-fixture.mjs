import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as sql from '../server/sqliteDb.ts';
import {captureWorkspaceSnapshot} from '../server/workspaceSnapshot.ts';
export {sql,captureWorkspaceSnapshot};
export function fixture(t, name='case') {
  const dir=mkdtempSync(join(tmpdir(),'nasqo-audit03-')), file=join(dir,'synthetic.sqlite');
  let db=sql.getSqliteDb(file);
  t.after(()=>{sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});});
  const workspace='audit03-'+name,currency='ريال';
  sql.ensureEmptyWorkspace(db,workspace);
  const warehouse=sql.upsertWarehouseRow(db,workspace,{name:'Synthetic warehouse'});
  const vendor=sql.upsertAccountRow(db,workspace,{name:'Synthetic supplier',category:'purchases',currency});
  const customer=sql.upsertAccountRow(db,workspace,{name:'Synthetic customer',category:'clients',currency});
  const item=sql.createInventoryItemRow(db,workspace,{name:'Synthetic item',unit:'each',quantity:0,avgCost:0,
    warehouseId:warehouse.id,currencyCode:currency,defaultPurchasePrice:2500,sellingPrice:3500,unit2:'pack',count2:10});
  const post=(direction,quantity,price,entryDate='2026-11-01',extra={})=>{
    const account=direction==='credit'?vendor:customer;
    return sql.insertLedgerEntryRow(db,workspace,{accountId:account.id,accountName:account.name,kind:'invoice',direction,
      currency,payment:'credit',entryDate,invoiceContent:'items',warehouseId:warehouse.id,exchangeRate:1,
      amount:quantity*price,lines:[{inventoryItemId:item.id,itemName:item.name,unit:'each',quantity,price,total:quantity*price}],...extra});
  };
  const restart=()=>{sql.closeSqliteDb();db=sql.getSqliteDb(file);return db;};
  return {get db(){return db;},workspace,currency,warehouse,vendor,customer,item,post,restart,
    snapshot:()=>captureWorkspaceSnapshot(db,workspace).sha256};
}
