import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
const root=path.resolve(process.env.QA_CANDIDATE),fixtures=path.resolve(process.env.QA_FIXTURES);
const sql=await import(pathToFileURL(path.join(root,'server/sqliteDb.ts')).href);
const {importLegacySqliteIntoUnifiedDb}=await import(pathToFileURL(path.join(root,'server/legacySqliteImporter.ts')).href);
const ws=sql.DEFAULT_WORKSPACE_ID;
const domain=db=>sql.exportWorkspaceJsonBackup(db,ws).sqliteSnapshot.tables;
function readJson(file){return JSON.parse(fs.readFileSync(file,'utf8'));}
function sorted(tables){
  return Object.fromEntries(Object.entries(tables).map(([table,rows])=>[table,rows.map(row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))))).sort()]));
}
function fixture(t,source){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nasqo-schema-'));
  t.after(()=>{sql.closeSqliteDb();fs.rmSync(dir,{recursive:true,force:true});});
  const prior=path.join(fixtures,source);
  return {dir,file:path.join(dir,'working.sqlite'),old:path.join(prior,'original.sqlite'),ids:readJson(path.join(prior,'ids.json')),archive:readJson(path.join(prior,'archive.json'))};
}
function open(f,mode){
  if(mode==='existing')fs.copyFileSync(f.old,f.file);
  const db=sql.getSqliteDb(f.file);
  if(mode==='json')sql.restoreUnifiedJsonBundle(db,ws,f.archive);
  if(mode==='native')importLegacySqliteIntoUnifiedDb(db,fs.readFileSync(f.old),{workspaceId:ws,fileName:'prior.sqlite',replaceExisting:true});
  return db;
}
function reopen(file){sql.closeSqliteDb();const db=sql.getSqliteDb(file);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);return db;}
function returnItem(db,ids,{id,item=ids.item,qty=1,source='old-sale',account=ids.customer,doc='R-7'}){
  return sql.insertLedgerEntryRow(db,ws,{id,idempotencyKey:id,kind:'return',direction:'credit',currency:'ريال',exchangeRate:1,
    accountId:account,payment:'credit',postingStatus:'posted',warehouseId:ids.wh,invoiceContent:'items',
    entryDate:'2025-06-02',documentNumber:doc,...(source!==null?{originalInvoiceId:source}:{}),amount:25*qty,
    lines:[{inventoryItemId:item,itemName:'Synthetic unit',unit:'حبة',quantity:qty,price:25,total:qty*25}]});
}
function inv(db,id){return db.prepare('SELECT quantity,avg_cost,valuation_minor FROM inventory_items WHERE id=?').get(id);}
for(const source of ['main','previous'])for(const mode of ['existing','json','native'])test(source+' '+mode+' retains every historical table on three initializations',t=>{
  const f=fixture(t,source);let db=open(f,mode);
  for(let cycle=0;cycle<3;cycle++){
    const field=db.prepare('PRAGMA table_info(ledger_entries)').all().filter(c=>c.name==='original_invoice_id');
    assert.equal(field.length,1);assert.equal(field[0].type,'TEXT');assert.equal(field[0].notnull,0);assert.equal(field[0].dflt_value,null);
    const expected=f.archive.sqliteSnapshot.tables;
    const actual=JSON.parse(JSON.stringify(domain(db)));
    for(const [table,columns] of Object.entries({ledger_entries:['original_invoice_id'],invoice_lines:['posted_cost_minor'],inventory_items:['valuation_minor']})){
      for(const col of columns)if(expected[table].length && !(col in expected[table][0])){
        for(const row of actual[table]){
          // A valid existing documentary reference may safely become an explicit link during migration.
          if(col==='original_invoice_id' && row.id==='old-return')assert.ok(row[col]===null || row[col]==='old-sale');
          else assert.equal(row[col],null);
          delete row[col];
        }
      }
    }
    assert.deepEqual(sorted(actual),sorted(expected));assert.equal(inv(db,f.ids.precise).avg_cost,1.234567);
    db=reopen(f.file);
  }
  t.diagnostic(JSON.stringify({source,mode,initializations:3,tables:Object.keys(domain(db)).length,historicalAvg:inv(db,f.ids.precise).avg_cost,oldReference:db.prepare("SELECT document_number,original_invoice_id FROM ledger_entries WHERE id='old-return'").get(),integrity:'ok',fkErrors:0}));
});
for(const mode of ['existing','json','native'])test('previous '+mode+' prevents a second return against an already fully returned historical sale',t=>{
  const f=fixture(t,'previous');let db=open(f,mode);
  const before=sorted(domain(db));
  const prior=db.prepare("SELECT id,document_number,original_invoice_id FROM ledger_entries WHERE id='old-return'").get();
  const sold=db.prepare("SELECT posted_base_units,posted_cost_minor FROM invoice_lines WHERE entry_id='old-sale'").get();
  const consumed=db.prepare("SELECT posted_base_units,posted_cost_minor FROM invoice_lines WHERE entry_id='old-return'").get();
  assert.equal(sold.posted_base_units,2);assert.equal(consumed.posted_base_units,2);
  assert.equal(sold.posted_cost_minor,2000);assert.equal(consumed.posted_cost_minor,2000);
  const initial=inv(db,f.ids.item);
  let reason=null;try{returnItem(db,f.ids,{id:'excess-after-migration'});}catch(e){reason=e.message;}
  db=reopen(f.file);const stable=JSON.stringify(before)===JSON.stringify(sorted(domain(db)));const current=inv(db,f.ids.item);
  t.diagnostic(JSON.stringify({mode,prior,sold,consumed,before:initial,after:current,reason,destinationUnchanged:stable}));
  assert.ok(reason,'Already fully returned source was accepted a second time');assert.equal(stable,true);
});
test('main single-item sale with explicit historical journal and unit cost still supports a legitimate return',t=>{
  const f=fixture(t,'main');let db=open(f,'existing');
  const line=db.prepare("SELECT posted_base_units,unit_cost_at_sale,posted_cost_minor FROM invoice_lines WHERE entry_id='old-unreturned'").get();
  const journals=db.prepare("SELECT a.system_posting_role AS role,l.debit_minor,l.credit_minor FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.journal_id JOIN accounts a ON a.id=l.account_id WHERE j.source_ledger_id='old-unreturned' AND a.system_posting_role IN ('cost','inventory') ORDER BY role").all();
  assert.equal(line.unit_cost_at_sale,10);assert.equal(line.posted_base_units,1);
  assert.equal(journals.find(x=>x.role==='cost')?.debit_minor,1000);
  assert.equal(journals.find(x=>x.role==='inventory')?.credit_minor,1000);
  let message=null;try{returnItem(db,f.ids,{id:'first-old-main-return',source:'old-unreturned',item:f.ids.fresh});}catch(e){message=e.message;}
  db=reopen(f.file);t.diagnostic(JSON.stringify({line,journals,message,stock:inv(db,f.ids.fresh)}));
  assert.equal(message,null);assert.equal(inv(db,f.ids.fresh).quantity,5);assert.equal(inv(db,f.ids.fresh).valuation_minor,5000);
});
for(const mode of ['json','native'])test('new '+mode+' preserves a linked customer sale return on reopen and rejects duplicates',async t=>{
  const f=fixture(t,'previous');let db=open(f,'existing');
  returnItem(db,f.ids,{id:'linked-new',source:'old-unreturned',item:f.ids.fresh,doc:'different external receipt'});
  assert.equal(db.prepare("SELECT original_invoice_id FROM ledger_entries WHERE id='linked-new'").get().original_invoice_id,'old-unreturned');
  const before=sorted(domain(db));const archive=sql.exportWorkspaceJsonBackup(db,ws);
  const bytes=await sql.exportCleanSqliteSnapshotBytes(db,path.join(f.dir,'clean.sqlite'));
  sql.closeSqliteDb();const dest=path.join(f.dir,'restored.sqlite');db=sql.getSqliteDb(dest);
  if(mode==='json')sql.restoreUnifiedJsonBundle(db,ws,archive);
  else importLegacySqliteIntoUnifiedDb(db,bytes,{workspaceId:ws,fileName:'clean.sqlite',replaceExisting:true});
  db=reopen(dest);assert.deepEqual(sorted(domain(db)),before);
  assert.equal(db.prepare("SELECT original_invoice_id FROM ledger_entries WHERE id='linked-new'").get().original_invoice_id,'old-unreturned');
  assert.throws(()=>returnItem(db,f.ids,{id:'duplicate-new',source:'old-unreturned',item:f.ids.fresh}),/الكمية/);
  assert.deepEqual(sorted(domain(db)),before);
});
test('a return on a new bookkeeping workspace with no sale source is refused before mutation',t=>{
  const f=fixture(t,'previous');const db=sql.getSqliteDb(f.file);sql.ensureEmptyWorkspace(db,ws);
  const account=sql.upsertAccountRow(db,ws,{name:'No previous sale',currency:'ريال',category:'clients'});
  const wh=sql.upsertWarehouseRow(db,ws,{name:'Test warehouse'});
  const item=sql.insertInventoryItemRow(db,ws,{name:'Test stock',quantity:2,avgCost:10,warehouseId:wh.id});
  const before=sorted(domain(db));
  assert.throws(()=>returnItem(db,{item:item.id,wh:wh.id,customer:account.id},{id:'orphan',source:null}),/فاتورة البيع/);
  assert.deepEqual(sorted(domain(db)),before);
});
