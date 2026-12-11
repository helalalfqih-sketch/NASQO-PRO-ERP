import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [source,output]=process.argv.slice(2);
const sql=await import(pathToFileURL(path.resolve(source,'server/sqliteDb.ts')).href);
const ws=sql.DEFAULT_WORKSPACE_ID;
fs.mkdirSync(output,{recursive:true});
const db=sql.getSqliteDb(path.join(output,'original.sqlite'));
try{
  sql.ensureEmptyWorkspace(db,ws);
  const customer=sql.upsertAccountRow(db,ws,{name:'Historical customer',category:'clients',currency:'ريال'});
  const other=sql.upsertAccountRow(db,ws,{name:'Second customer',category:'clients',currency:'ريال'});
  const wh=sql.upsertWarehouseRow(db,ws,{name:'Historical warehouse'});
  const item=sql.insertInventoryItemRow(db,ws,{name:'Returned item',quantity:4,avgCost:10,currencyCode:'ريال',warehouseId:wh.id});
  const fresh=sql.insertInventoryItemRow(db,ws,{name:'Unreturned item',quantity:5,avgCost:10,currencyCode:'ريال',warehouseId:wh.id});
  const precise=sql.insertInventoryItemRow(db,ws,{name:'Historical high precision',quantity:3,avgCost:1.234567,currencyCode:'ريال',warehouseId:wh.id});
  function post(id,i,qty,returned=false){
    return sql.insertLedgerEntryRow(db,ws,{id,idempotencyKey:id,accountId:customer.id,accountName:customer.name,
      kind:returned?'return':'invoice',direction:returned?'credit':'debit',currency:'ريال',exchangeRate:1,payment:'credit',
      postingStatus:'posted',entryDate:'2025-06-01',warehouseId:wh.id,amount:25*qty,invoiceContent:'items',
      ...(returned?{documentNumber:'old-sale'}:{}),
      lines:[{inventoryItemId:i.id,itemName:i.name,quantity:qty,unit:'حبة',price:25,total:25*qty}]});
  }
  post('old-sale',item,2); post('old-return',item,2,true);post('old-unreturned',fresh,1);
  const cols=db.prepare('PRAGMA table_info(ledger_entries)').all();
  assert.equal(cols.some(c=>c.name==='original_invoice_id'),false);
  assert.equal(db.prepare("SELECT document_number FROM ledger_entries WHERE id='old-return'").get().document_number,'old-sale');
  const archive=sql.exportWorkspaceJsonBackup(db,ws);
  fs.writeFileSync(path.join(output,'archive.json'),JSON.stringify(archive));
  fs.writeFileSync(path.join(output,'ids.json'),JSON.stringify({customer:customer.id,other:other.id,wh:wh.id,item:item.id,fresh:fresh.id,precise:precise.id}));
}finally{sql.closeSqliteDb();}
