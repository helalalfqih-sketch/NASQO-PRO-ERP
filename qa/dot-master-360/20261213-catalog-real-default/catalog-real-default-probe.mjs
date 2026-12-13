import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import * as sql from './repo/server/sqliteDb.ts';

const definition = readFileSync(new URL('./repo/src/Prototype.tsx', import.meta.url), 'utf8')
  .match(/^function unitPriceForProduct\([^\n]+\n[\s\S]*?^}/m)?.[0];
assert.ok(definition);
const price = Function('getCatalogReferenceCost', stripTypeScriptTypes(definition) + ';return unitPriceForProduct;')(
  item => item.catalogReferenceCost,
);
const currency='ريال';
const ws='qa-catalog-default-provenance';
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'nasqo-catalog-'));
  t.after(()=>{sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});});
  const path=join(dir,'synthetic.sqlite');
  const db=sql.getSqliteDb(path);
  sql.ensureEmptyWorkspace(db,ws);
  const warehouse=sql.upsertWarehouseRow(db,ws,{name:'QA Warehouse'});
  const vendor=sql.upsertAccountRow(db,ws,{name:'QA Supplier',category:'purchases',currency});
  const card=sql.createInventoryItemRow(db,ws,{name:'QA Item', warehouseId:warehouse.id, currencyCode:currency,
    quantity:0, avgCost:0, defaultPurchasePrice:2500, sellingPrice:3500, unit:'each',unit2:'pack',count2:10});
  const byId=db=>sql.listWorkspaceInventoryRows(db,ws).find(x=>x.id===card.id);
  const restart=()=>{sql.closeSqliteDb();return sql.getSqliteDb(path);};
  return {db,card,byId,restart,vendor,warehouse};
}
test('ordinary zero-stock item persists distinct purchase and sale defaults independent of cost',t=>{
  const f=fixture(t), db=f.restart(), item=f.byId(db);
  assert.equal(item.quantity,0);
  assert.equal(item.avgCost,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id=?').get(ws).n,0);
  const actual={purchase:Number(item.defaultPurchasePrice ?? 0),sale:item.sellingPrice,
    prefillEach:price(item,1,'purchase'),prefillPack:price(item,2,'purchase')};
  console.log(JSON.stringify(actual));
  assert.deepEqual(actual,{purchase:2500,sale:3500,prefillEach:2500,prefillPack:25000});
});
test('a later posted purchase changes carrying cost but must not become the configured purchase default',t=>{
  let {db,card,byId,restart,vendor,warehouse}=fixture(t);
  sql.insertLedgerEntryRow(db,ws,{accountId:vendor.id,accountName:vendor.name,kind:'invoice',direction:'credit',currency,payment:'credit',
    entryDate:sql.workspaceBusinessDate(db,ws),invoiceContent:'items',warehouseId:warehouse.id,exchangeRate:1,amount:240000,
    lines:[{inventoryItemId:card.id,itemName:card.name,unit:'each',quantity:100,price:2400,total:240000}]});
  db=restart();const item=byId(db);
  const stored=db.prepare('SELECT valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?').get(ws,item.id);
  assert.equal(item.quantity,100);
  assert.equal(item.avgCost,2400);
  assert.equal(stored.valuation_minor,24000000);
  const actual={configured:Number(item.defaultPurchasePrice ?? 0),sale:item.sellingPrice,
    prefillEach:price(item,1,'purchase'),prefillPack:price(item,2,'purchase')};
  console.log(JSON.stringify(actual));
  assert.deepEqual(actual,{configured:2500,sale:3500,prefillEach:2500,prefillPack:25000});
});
