import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as sql from '../server/sqliteDb.ts';
import {sanitizeInventoryPayload} from '../server/sqliteRuntimeSupport.ts';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'nasqo-v63-zero-sale-'));
  const path=join(dir,'synthetic.sqlite');
  const ws='qa-v63-zero-sale';
  t.after(()=>{sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});});
  let db=sql.getSqliteDb(path);
  sql.ensureEmptyWorkspace(db,ws);
  const card=(name,price)=>({name,unit:'each',quantity:0,avgCost:0,currencyCode:'ريال',defaultPurchasePrice:2500,...price});
  const create=(name,price)=>sql.createInventoryItemRow(db,ws,card(name,price));
  const read=id=>sql.listWorkspaceInventoryRows(db,ws).find(x=>x.id===id);
  const raw=id=>db.prepare('SELECT selling_price,quantity,avg_cost,valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?').get(ws,id);
  const noPosting=()=>{
    for(const table of ['ledger_entries','journal_entries','journal_entry_lines','invoice_lines']){
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE workspace_id=?').get(ws).n,0,table);
    }
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  };
  const reopen=()=>{sql.closeSqliteDb();db=sql.getSqliteDb(path);};
  return {create,read,raw,noPosting,reopen,update:(id,item)=>sql.updateInventoryCatalogRow(db,ws,id,item),card};
}
test('explicit base sale zero survives actual SQLite create/read/update and restart, with no posting',t=>{
  const f=fixture(t);
  const a=f.create('Explicit zero',{sellingPrice:0});
  const stored=f.raw(a.id);
  console.log('ZERO_PROJECTION',JSON.stringify({stored:stored.selling_price,returned:a.sellingPrice,read:f.read(a.id).sellingPrice}));
  assert.equal(stored.selling_price,0,'explicit zero must survive SQLite write sanitation');
  assert.equal(a.sellingPrice,0,'explicit zero lost from returned projection');
  assert.equal(f.read(a.id).sellingPrice,0);
  assert.equal(stored.quantity,0);
  assert.equal(stored.avg_cost,0);
  assert.equal(stored.valuation_minor??0,0);
  f.update(a.id,f.card('Explicit zero',{sellingPrice:3500}));
  assert.equal(f.read(a.id).sellingPrice,3500);
  f.update(a.id,f.card('Explicit zero',{sellingPrice:0}));
  f.reopen();
  assert.equal(f.raw(a.id).selling_price,0);
  assert.equal(f.read(a.id).sellingPrice,0);
  assert.equal(f.read(a.id).defaultPurchasePrice,2500);
  f.noPosting();
});
test('missing base sale default stays absent; positive prices remain exact; invalid negative rejected',t=>{
  const f=fixture(t);
  const a=f.create('Missing price',{});
  const b=f.create('Positive price',{sellingPrice:3500.45});
  assert.equal(f.raw(a.id).selling_price,null);
  assert.equal(Object.prototype.hasOwnProperty.call(f.read(a.id),'sellingPrice'),false);
  assert.equal(f.read(b.id).sellingPrice,3500.45);
  assert.throws(()=>f.create('Invalid negative',{sellingPrice:-1}),/سعر البيع/);
  f.noPosting();
});

test('sanitizer preserves numeric zero without coercing absence, blank or boolean to zero',()=>{
 const base={ownerId:'synthetic',name:'Synthetic'};
 assert.equal(sanitizeInventoryPayload({...base,sellingPrice:0}).sellingPrice,0);
 for(const value of [undefined,null,'',' ',false,-1,NaN,Infinity]){
   assert.equal(Object.prototype.hasOwnProperty.call(sanitizeInventoryPayload({...base,sellingPrice:value}),'sellingPrice'),false);
 }
 assert.equal(sanitizeInventoryPayload({...base,sellingPrice:3500.45}).sellingPrice,3500.45);
});
