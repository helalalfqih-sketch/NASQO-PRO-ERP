import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import * as sql from '../server/sqliteDb.ts';

const definition = readFileSync(new URL('../src/Prototype.tsx', import.meta.url), 'utf8')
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
    prefillEach:price(item,1,'purchase','ريال'),prefillPack:price(item,2,'purchase','ريال')};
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
    prefillEach:price(item,1,'purchase','ريال'),prefillPack:price(item,2,'purchase','ريال')};
  console.log(JSON.stringify(actual));
  assert.deepEqual(actual,{configured:2500,sale:3500,prefillEach:2500,prefillPack:25000});
});

test('catalog updates distinguish omitted, explicit zero and clear, and reject invalid prices atomically',t=>{
  const {db, card, byId, restart}=fixture(t);
  const patch=(changes)=>sql.updateInventoryCatalogRow(db,ws,card.id,{
    name:card.name,unit:card.unit,unit2:card.unit2,count2:card.count2,sellingPrice:3500,...changes,
  });
  const journalCount=()=>db.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id=?').get(ws).n;
  assert.equal(patch({}).defaultPurchasePrice,2500);
  assert.equal(patch({defaultPurchasePrice:0}).defaultPurchasePrice,0);
  assert.equal(patch({defaultPurchasePrice:null}).defaultPurchasePrice,null);
  assert.equal(patch({defaultPurchasePrice:2525.45}).defaultPurchasePrice,2525.45);
  for(const value of [-1, -0.001, 2.005, '', 'not money', true, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(()=>patch({name:'must roll back',defaultPurchasePrice:value}));
    const current=byId(db);
    assert.equal(current.name,card.name);
    assert.equal(current.defaultPurchasePrice,2525.45);
  }
  assert.equal(journalCount(),0);
  const current=byId(restart());
  assert.equal(current.quantity,0);assert.equal(current.avgCost,0);
  assert.equal(current.defaultPurchasePrice,2525.45);
});

test('supported Web JSON and SQLite exports preserve the configured value on isolated restore', async t=>{
  const {db,card}=fixture(t);
  const payload=sql.exportWorkspaceJsonBackup(db,ws);
  const {importLegacySqliteIntoUnifiedDb}=await import('../server/legacySqliteImporter.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-catalog-archive-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const bytes=await sql.exportCleanSqliteSnapshotBytes(db,join(dir,'source.sqlite'),ws);
  const restored='qa-json-catalog', sqliteRestored='qa-sqlite-catalog';
  sql.closeSqliteDb();
  for(const scope of [restored,sqliteRestored]){
    const target=sql.getSqliteDb(join(dir,scope+'.sqlite'));
    if(scope===restored) sql.restoreUnifiedJsonBundle(target,scope,payload);
    else importLegacySqliteIntoUnifiedDb(target,bytes,{workspaceId:scope,replaceExisting:true});
    const item=sql.listWorkspaceInventoryRows(target,scope).find(x=>x.name===card.name);
    assert.equal(item.defaultPurchasePrice,2500);
    assert.equal(item.sellingPrice,3500);
    assert.equal(item.avgCost,0);
    assert.equal(item.quantity,0);
    assert.equal(target.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id=?').get(scope).n,0);
    assert.deepEqual(target.prepare('PRAGMA foreign_key_check').all(),[]);
    sql.closeSqliteDb();
  }
});

test('100-unit receipt and 10-unit sale at manual prices preserve catalog and post the exact oracle', t=>{
  const {db,card,byId,restart,vendor,warehouse}=fixture(t);
  const customer=sql.upsertAccountRow(db,ws,{name:'QA Customer',category:'clients',currency});
  const common={kind:'invoice',currency,payment:'credit',entryDate:sql.workspaceBusinessDate(db,ws),
    invoiceContent:'items',warehouseId:warehouse.id,exchangeRate:1};
  const line=(quantity,price)=>({inventoryItemId:card.id,itemName:card.name,unit:'each',quantity,price,total:quantity*price});
  const purchase=sql.insertLedgerEntryRow(db,ws,{...common,accountId:vendor.id,accountName:vendor.name,
    direction:'credit',amount:240000,lines:[line(100,2400)]});
  const sale=sql.insertLedgerEntryRow(db,ws,{...common,accountId:customer.id,accountName:customer.name,
    direction:'debit',amount:32000,lines:[line(10,3200)]});
  const reopened=restart(), item=byId(reopened);
  assert.equal(item.quantity,90);
  assert.equal(item.avgCost,2400);
  assert.equal(item.defaultPurchasePrice,2500);
  assert.equal(item.sellingPrice,3500);
  assert.equal(reopened.prepare('SELECT valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?').get(ws,card.id).valuation_minor,21600000);
  for (const [entry,quantity,price,total] of [[purchase,100,2400,240000],[sale,10,3200,32000]]) {
    const saved=reopened.prepare('SELECT inventory_item_id,quantity,price,total FROM invoice_lines WHERE workspace_id=? AND entry_id=?').get(ws,entry.id);
    assert.deepEqual({...saved},{inventory_item_id:card.id,quantity,price,total});
  }
  const journalLegs=(id)=>reopened.prepare(`SELECT j.account_id, a.note, j.debit_minor,j.credit_minor
    FROM journal_entry_lines j JOIN journal_entries h ON h.id=j.journal_id
    JOIN accounts a ON a.id=j.account_id AND a.workspace_id=j.workspace_id
    WHERE j.workspace_id=? AND h.source_ledger_id=?`).all(ws,id).map(x=>[x.account_id===customer.id?'AR':x.account_id===vendor.id?'AP':x.note,x.debit_minor,x.credit_minor]).sort();
  assert.deepEqual(journalLegs(purchase.id),[['AP',0,24000000],['nasqo:system:inventory',24000000,0]]);
  const saleLegs=journalLegs(sale.id);
  assert.deepEqual(saleLegs,[['AR',3200000,0],['nasqo:system:cost',2400000,0],['nasqo:system:inventory',0,2400000],['nasqo:system:revenue',0,3200000]]);
  assert.equal(saleLegs[3][2]-saleLegs[1][1],800000);
});

test('Web archives without configured purchase prices do not add an unknown field to older readers', async t=>{
  const {db,card}=fixture(t);
  sql.updateInventoryCatalogRow(db,ws,card.id,{name:card.name,unit:card.unit,unit2:card.unit2,
    count2:card.count2,sellingPrice:3500,defaultPurchasePrice:null});
  const payload=sql.exportWorkspaceJsonBackup(db,ws);
  assert.equal(Object.hasOwn(payload.sqliteSnapshot.tables.inventory_items.find(x=>x.id===card.id),'default_purchase_price_minor'),false);
  const dir=mkdtempSync(join(tmpdir(),'nasqo-unpriced-archive-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'export.sqlite');
  await sql.exportCleanSqliteSnapshotBytes(db,file,ws);
  const {DatabaseSync}=await import('node:sqlite');
  const exported=new DatabaseSync(file,{readOnly:true});
  try {
    const row=exported.prepare('SELECT * FROM inventory_items WHERE id=?').get(card.id);
    assert.equal(Object.hasOwn(row,'default_purchase_price_minor'),false);
    assert.equal(row.selling_price,3500);
    assert.equal(Object.hasOwn(db.prepare('SELECT * FROM inventory_items WHERE id=?').get(card.id),'default_purchase_price_minor'),true);
  } finally {exported.close();}
});
