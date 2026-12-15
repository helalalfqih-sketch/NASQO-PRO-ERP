import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import express from 'express';
import {DEFAULT_WORKSPACE_ID as w,getSqliteDb,closeSqliteDb,ensureEmptyWorkspace,upsertAccountRow,upsertWarehouseRow,insertInventoryItemRow,insertLedgerEntryRow,postDraftLedgerEntryRow,reverseLedgerEntryRow,exportWorkspaceJsonBackup,restoreUnifiedJsonBundle,exportCleanSqliteSnapshotBytes,loadErpDataRows} from '../server/sqliteDb.ts';
import {importLegacySqliteIntoUnifiedDb} from '../server/legacySqliteImporter.ts';
import {mountSqliteApi} from '../server/sqliteApi.ts';
import {saveErpRecords} from '../server/erpRecords.ts';
import {buildErpRecordChanges} from '../src/hybrid/erpRecordChanges.ts';

function environment(t) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nasqo-fifth-'));
 const file=path.join(dir,'test.sqlite'), prev=process.env.NASQO_SQLITE_PATH;
 process.env.NASQO_SQLITE_PATH=file;
 t.after(()=>{closeSqliteDb();if(prev===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=prev;fs.rmSync(dir,{recursive:true,force:true});});
 return {dir,file};
}
function initial(sql,file,{qty=4,cost=10}={}) {
 const db=sql.getSqliteDb(file);sql.ensureEmptyWorkspace(db,w);
 const customer=sql.upsertAccountRow(db,w,{name:'QA buyer',category:'clients',currency:'ريال'});
 const other=sql.upsertAccountRow(db,w,{name:'QA other',category:'clients',currency:'ريال'});
 const vendor=sql.upsertAccountRow(db,w,{name:'QA vendor',category:'purchases',currency:'ريال'});
 const wh=sql.upsertWarehouseRow(db,w,{name:'QA warehouse'});
 const item=sql.insertInventoryItemRow(db,w,{name:'QA item',quantity:qty,avgCost:cost,currencyCode:'ريال',warehouseId:wh.id});
 return {db,customer,other,vendor,wh,item};
}
function payload(f,id,{mode='sale',qty=1,price=25,account=mode==='buy'?f.vendor:f.customer,source='sale',...rest}={}) {
 return {id,idempotencyKey:id,accountId:account.id,accountName:account.name,kind:mode==='return'?'return':'invoice',direction:mode==='sale'?'debit':'credit',
  payment:'credit',currency:'ريال',exchangeRate:1,entryDate:'2025-06-01',postingStatus:'posted',invoiceContent:'items',warehouseId:f.wh.id,
  amount:qty*price,lines:[{inventoryItemId:f.item.id,itemName:f.item.name,quantity:qty,unit:'حبة',price,total:qty*price}],
  ...(mode==='return'?{originalInvoiceId:source,documentNumber:source}:{}),...rest};
}
const current={getSqliteDb,ensureEmptyWorkspace,upsertAccountRow,upsertWarehouseRow,insertInventoryItemRow,insertLedgerEntryRow,closeSqliteDb};
function reopen(f,file){closeSqliteDb();f.db=getSqliteDb(file);assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);}
const snap=f=>exportWorkspaceJsonBackup(f.db,w).sqliteSnapshot;
const stock=f=>{const r=f.db.prepare('SELECT quantity,valuation_minor,avg_cost FROM inventory_items WHERE id=?').get(f.item.id);return [r.quantity,r.valuation_minor??Math.round(r.quantity*r.avg_cost*100)]};
const cost=(f,id)=>f.db.prepare('SELECT SUM(posted_cost_minor) AS n FROM invoice_lines WHERE workspace_id=? AND entry_id=?').get(w,id).n;
const role=(f,which)=>f.db.prepare('SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS n FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id WHERE a.workspace_id=? AND a.system_posting_role=?').get(w,which).n;
function post(f,id,options){return insertLedgerEntryRow(f.db,w,payload(f,id,options));}
function rejected(f,file,write){const before=snap(f);assert.throws(write);reopen(f,file);assert.deepEqual(snap(f),before);}

test('source identity: customer, conflicting links, rate and absent proof are rejected without changing any table',t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale');post(f,'sale-two');
 for(const [id,opts] of [['other',{account:f.other}],['conflict',{documentNumber:'sale-two'}],['rate',{exchangeRate:2}],['no-ref',{originalInvoiceId:undefined,documentNumber:'unrelated receipt'}]]){
  rejected(f,file,()=>post(f,id,{mode:'return',...opts}));
 }
 assert.deepEqual(stock(f),[2,2000]);
});
test('source identity: invalid draft post and retries; valid request cannot be repurposed to another sale',t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale');post(f,'sale-two');
 post(f,'draft-other',{mode:'return',account:f.other,postingStatus:'draft'});
 reopen(f,file);rejected(f,file,()=>postDraftLedgerEntryRow(f.db,w,'draft-other'));
 const result=post(f,'valid-ret',{mode:'return',documentNumber:'external receipt'});assert.equal(result.originalInvoiceId,'sale');
 reopen(f,file);const before=snap(f);post(f,'valid-ret',{mode:'return',documentNumber:'external receipt'});assert.deepEqual(snap(f),before);
 rejected(f,file,()=>post(f,'valid-ret',{mode:'return',source:'sale-two',documentNumber:'external receipt'}));
 assert.deepEqual(stock(f),[3,3000]);
});
test('mixed explicit and historical exact-ID links count each return once',t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale',{qty:3});post(f,'r1',{mode:'return'});post(f,'r2',{mode:'return'});
 assert.deepEqual(stock(f),[3,3000]);
 f.db.prepare("UPDATE ledger_entries SET original_invoice_id=NULL WHERE id='r1'").run();
 reopen(f,file);post(f,'r3',{mode:'return'});reopen(f,file);assert.deepEqual(stock(f),[4,4000]);assert.equal(role(f,'cost'),0);
 rejected(f,file,()=>post(f,'r4',{mode:'return'}));
});
test('unprovable historic consumption is not guessed from matching customer/item',t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale',{qty:2});post(f,'r1',{mode:'return'});
 f.db.prepare("UPDATE ledger_entries SET original_invoice_id=NULL,document_number='external receipt' WHERE id='r1'").run();
 reopen(f,file);rejected(f,file,()=>post(f,'r2',{mode:'return'}));
});
test('source sale reversal requires active returns to be reversed first',t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale',{qty:2});post(f,'r1',{mode:'return'});
 rejected(f,file,()=>reverseLedgerEntryRow(f.db,w,'sale',{reversalDate:'2025-06-02'}));
 reverseLedgerEntryRow(f.db,w,'r1',{reversalDate:'2025-06-02'});reopen(f,file);
 reverseLedgerEntryRow(f.db,w,'sale',{reversalDate:'2025-06-03'});reopen(f,file);
 assert.deepEqual(stock(f),[4,4000]);assert.equal(role(f,'cost'),0);assert.equal(role(f,'inventory'),0);
});
test('mounted HTTP rejects cross-customer direct and draft posting; valid linked return reconciles',async t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale',{qty:2});
 const app=express();app.use(express.json());mountSqliteApi(app);
 const listener=app.listen(0,'127.0.0.1');await new Promise(r=>listener.once('listening',r));
 t.after(()=>new Promise((r,j)=>listener.close(e=>e?j(e):r())));
 const url='http://127.0.0.1:'+listener.address().port+'/api/db/workspace/'+w+'/ledger';
 const send=entry=>fetch(url,{method:'POST',headers:{'content-type':'application/json','x-nasqo-csrf':'1'},body:JSON.stringify({entry})});
 let before=snap(f);
 let response=await send(payload(f,'http-bad',{mode:'return',account:f.other}));assert.equal(response.status,400,await response.text());reopen(f,file);assert.deepEqual(snap(f),before);
 response=await send(payload(f,'http-draft',{mode:'return',account:f.other,postingStatus:'draft'}));assert.equal(response.status,201,await response.text());reopen(f,file);
 before=snap(f);response=await fetch(url+'/http-draft/post',{method:'POST',headers:{'content-type':'application/json','x-nasqo-csrf':'1'},body:'{}'});assert.equal(response.status,400,await response.text());reopen(f,file);assert.deepEqual(snap(f),before);
 response=await send(payload(f,'http-valid',{mode:'return',qty:2}));assert.equal(response.status,201,await response.text());reopen(f,file);assert.deepEqual(stock(f),[4,4000]);assert.equal(role(f,'cost'),0);
});
for(const mode of ['json','native'])test('candidate '+mode+' export/restore retains exhausted historical sale qty 4/value 4000 and rejects excess',async t=>{
 const {dir,file}=environment(t),root=process.env.QA_FIXTURES;
 assert.ok(root,'Pinned synthetic historical fixture required');
 fs.copyFileSync(path.join(root,'previous','original.sqlite'),file);
 const ids=JSON.parse(fs.readFileSync(path.join(root,'previous','ids.json'),'utf8'));
 let db=getSqliteDb(file);const backup=exportWorkspaceJsonBackup(db,w);
 const bytes=mode==='native'?await exportCleanSqliteSnapshotBytes(db,path.join(dir,'export.sqlite')):null;
 closeSqliteDb();const dest=path.join(dir,'restored.sqlite');db=getSqliteDb(dest);
 if(mode==='json')restoreUnifiedJsonBundle(db,w,backup);else importLegacySqliteIntoUnifiedDb(db,bytes,{workspaceId:w,fileName:'synthetic-export.sqlite',replaceExisting:true});
 const account=db.prepare('SELECT name FROM accounts WHERE id=?').get(ids.customer);
 const f={db,customer:{id:ids.customer,name:account.name},item:{id:ids.item,name:'Returned item'},wh:{id:ids.wh}};
 reopen(f,dest);assert.deepEqual(stock(f),[4,4000]);
 const count=table=>f.db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE workspace_id=?').get(w).n;
 const docs=count('ledger_entries'),journals=count('journal_entries');
 rejected(f,dest,()=>post(f,'excess-new',{mode:'return',source:'old-sale'}));
 assert.deepEqual(stock(f),[4,4000]);assert.equal(count('ledger_entries'),docs);assert.equal(count('journal_entries'),journals);
});
test('generated cumulative partial-return allocation properties on modern and actual historical writers',async t=>{
 const baseline=process.env.QA_BASELINE;assert.ok(baseline,'Pinned historical writer required');
 const historical=await import(pathToFileURL(path.join(baseline,'server/sqliteDb.ts')).href);
 const {dir}=environment(t);let scenarios=0;
 for(const legacy of [false,true])for(let i=0;i<12;i++){
  const file=path.join(dir,'generated-'+legacy+'-'+i+'.sqlite');
  const qty=3+(i%4),sold=qty-1,unitCost=[0,0.01,1.234567,10.333333][i%4];
  const sql=legacy?historical:current,f=initial(sql,file,{qty,cost:unitCost});
  sql.insertLedgerEntryRow(f.db,w,payload(f,'sale',{qty:sold}));
  const original=f.db.prepare("SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS n FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.journal_id JOIN accounts a ON a.id=l.account_id WHERE j.source_ledger_id='sale' AND a.system_posting_role='cost'").get().n;
  sql.closeSqliteDb();f.db=getSqliteDb(file);
  const starting=stock(f);let remaining=sold*4,minor=original,restored=0;
  const parts=[1,2,remaining-3];
  for(let j=0;j<parts.length;j++){
   const part=parts[j],expected=part===remaining?minor:Number((BigInt(minor)*BigInt(part)+BigInt(remaining)/2n)/BigInt(remaining));
   post(f,'ret-'+j,{mode:'return',qty:part/4,price:24});reopen(f,file);
   assert.equal(cost(f,'ret-'+j),expected,'original minor allocation');
   minor-=expected;remaining-=part;restored+=expected;
   assert.equal(stock(f)[1],starting[1]+restored);assert.equal(role(f,'cost'),original-restored);
  }
  assert.equal(minor,0);assert.equal(remaining,0);assert.equal(restored,original);assert.equal(stock(f)[0],qty);assert.equal(role(f,'cost'),0);
  rejected(f,file,()=>post(f,'excess',{mode:'return',qty:0.25,price:24}));closeSqliteDb();scenarios++;
 }
 t.diagnostic(JSON.stringify({generatedScenarios:scenarios,modern:12,historical:12,allPartialCostsAndFinalRemaindersReconciled:true}));
});
test('ERP partial/filtered/paginated omissions never authorize delete; explicit revisioned delete remains allowed',t=>{
 const {file}=environment(t),f=initial(current,file);
 const employee=id=>({id,name:'Employee '+id,roleTitle:'Sales',department:'Retail',basicSalary:5,allowances:0,deductions:0,status:'active',hireDate:'2025-01-01',leaveBalanceDays:21,attendanceToday:'present'});
 saveErpRecords(f.db,w,['a','b','c'].map(id=>({collection:'employees',operation:'create',record:employee(id),expectedRevision:0})));reopen(f,file);
 const before=loadErpDataRows(f.db,w),snapshot=snap(f);
 for(const omitted of [[],before.employees.slice(0,1),before.employees.filter(e=>e.id!=='b')])assert.throws(()=>buildErpRecordChanges(before,{...before,employees:omitted}),/حذف/);
 assert.deepEqual(snap(f),snapshot);const record=before.employees[0];
 rejected(f,file,()=>saveErpRecords(f.db,w,[{collection:'employees',operation:'delete',record:{id:record.id},expectedRevision:'stale'}]));
 saveErpRecords(f.db,w,[{collection:'employees',operation:'delete',record:{id:record.id},expectedRevision:record._revision}]);reopen(f,file);
 assert.equal(loadErpDataRows(f.db,w).employees.length,2);assert.ok(!loadErpDataRows(f.db,w).employees.some(e=>e.id===record.id));
});

test('even a unique matching sale requires authoritative linkage',t=>{
 const {file}=environment(t),f=initial(current,file);post(f,'sale');
 rejected(f,file,()=>post(f,'unlinked',{mode:'return',originalInvoiceId:undefined,documentNumber:'receipt-without-source'}));
 assert.deepEqual(stock(f),[3,3000]);
 post(f,'linked',{mode:'return'});reopen(f,file);assert.deepEqual(stock(f),[4,4000]);
});

test('actual pre-column multi-item sale reconciles repeated lines, precision and recorded zero through cumulative returns',async t=>{
 const {file}=environment(t);
 const historical=await import(pathToFileURL(path.join(process.env.QA_BASELINE,'server/sqliteDb.ts')).href);
 const f=initial(historical,file,{qty:5,cost:1.234567});
 const b=historical.insertInventoryItemRow(f.db,w,{name:'Second historical item',quantity:4,avgCost:10,currencyCode:'ريال',warehouseId:f.wh.id});
 const z=historical.insertInventoryItemRow(f.db,w,{name:'Zero historical item',quantity:2,avgCost:0,currencyCode:'ريال',warehouseId:f.wh.id});
 const line=(item,qty)=>({inventoryItemId:item.id,itemName:item.name,quantity:qty,unit:'حبة',price:25,total:qty*25});
 historical.insertLedgerEntryRow(f.db,w,payload(f,'sale',{amount:125,lines:[line(f.item,1),line(f.item,2),line(b,1),line(z,1)]}));
 assert.equal(role(f,'cost'),1370);historical.closeSqliteDb();f.db=getSqliteDb(file);
 const prior=f.db.prepare("SELECT id,posted_cost_minor,unit_cost_at_sale,posted_base_units FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all();
 assert.equal(prior.length,4);assert.ok(prior.every(r=>r.posted_cost_minor===null));
 post(f,'partial',{mode:'return',qty:1});reopen(f,file);assert.equal(cost(f,'partial'),123);
 post(f,'final',{mode:'return',amount:100,lines:[line(f.item,2),line(b,1),line(z,1)]});reopen(f,file);
 const perItem=f.db.prepare("SELECT inventory_item_id AS id,SUM(posted_cost_minor) AS minor FROM invoice_lines WHERE entry_id='final' GROUP BY inventory_item_id").all();
 const values=Object.fromEntries(perItem.map(r=>[r.id,r.minor]));assert.equal(values[f.item.id],247);assert.equal(values[b.id],1000);assert.equal(values[z.id],0);
 assert.deepEqual(stock(f),[5,617]);assert.deepEqual(stock({...f,item:b}),[4,4000]);assert.deepEqual(stock({...f,item:z}),[2,0]);assert.equal(role(f,'cost'),0);
 assert.deepEqual(f.db.prepare("SELECT id,posted_cost_minor,unit_cost_at_sale,posted_base_units FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all(),prior);
 rejected(f,file,()=>post(f,'excess',{mode:'return'}));t.diagnostic(JSON.stringify({originalCostMinor:1370,restoredCosts:[123,247,1000,0],stock:[stock(f),stock({...f,item:b}),stock({...f,item:z})],cogs:role(f,'cost')}));
});
test('unique GL residual recovers missing prior return cost despite different recorded unit valuation',t=>{
 const {file}=environment(t),f=initial(current,file);
 post(f,'sale',{qty:2});post(f,'purchase',{mode:'buy',qty:2,price:30});post(f,'r1',{mode:'return'});reopen(f,file);
 const row=f.db.prepare("SELECT posted_cost_minor,unit_cost_at_sale FROM invoice_lines WHERE entry_id='r1'").get();
 assert.equal(row.posted_cost_minor,1000);assert.equal(row.unit_cost_at_sale,20);
 // Synthetic compatibility probe: omit only newer columns, retaining the
 // original source-linked journal, historical reference and unit metadata.
 f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='r1'").run();
 f.db.prepare("UPDATE ledger_entries SET original_invoice_id=NULL WHERE id='r1'").run();
 reopen(f,file);assert.deepEqual(stock(f),[5,9000]);assert.equal(role(f,'cost'),1000);
 post(f,'r2',{mode:'return'});reopen(f,file);assert.deepEqual(stock(f),[6,10000]);assert.equal(cost(f,'r2'),1000);assert.equal(role(f,'cost'),0);
 assert.equal(f.db.prepare("SELECT posted_cost_minor FROM invoice_lines WHERE entry_id='r1'").get().posted_cost_minor,null);
 rejected(f,file,()=>post(f,'r3',{mode:'return'}));
 t.diagnostic(JSON.stringify({metadata:row,restoredMinor:cost(f,'r2'),stock:stock(f),cogs:role(f,'cost')}));
});
test('single missing item within multi-item prior return uses exact residual and preserves known item cost',t=>{
 const {file}=environment(t),f=initial(current,file);
 const b=insertInventoryItemRow(f.db,w,{name:'Other item',quantity:4,avgCost:7,currencyCode:'ريال',warehouseId:f.wh.id});
 const line=(item,qty)=>({inventoryItemId:item.id,itemName:item.name,quantity:qty,unit:'حبة',price:25,total:qty*25});
 post(f,'sale',{amount:75,lines:[line(f.item,2),line(b,1)]});post(f,'purchase',{mode:'buy',qty:2,price:30});
 post(f,'r1',{mode:'return',amount:50,lines:[line(f.item,1),line(b,1)]});reopen(f,file);
 assert.equal(cost(f,'r1'),1700);
 f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='r1' AND inventory_item_id=?").run(f.item.id);
 reopen(f,file);post(f,'r2',{mode:'return'});reopen(f,file);
 assert.equal(cost(f,'r2'),1000);assert.deepEqual(stock(f),[6,10000]);assert.deepEqual(stock({...f,item:b}),[4,2800]);assert.equal(role(f,'cost'),0);
 assert.equal(f.db.prepare("SELECT posted_cost_minor FROM invoice_lines WHERE entry_id='r1' AND inventory_item_id=?").get(b.id).posted_cost_minor,700);
 rejected(f,file,()=>post(f,'excess',{mode:'return'}));
});
test('historical exact-ID prior return identity mismatches cannot disappear from cumulative validation',t=>{
 const {dir}=environment(t),root=process.env.QA_FIXTURES;
 const ids=JSON.parse(fs.readFileSync(path.join(root,'previous','ids.json'),'utf8'));
 for(const [label,sql,params] of [
  ['customer',"UPDATE ledger_entries SET account_id=? WHERE id='old-return'",[ids.other]],
  ['currency',"UPDATE ledger_entries SET currency='دولار' WHERE id='old-return'",[]],
  ['rate',"UPDATE ledger_entries SET exchange_rate=2 WHERE id='old-return'",[]],
  ['conflict',"UPDATE ledger_entries SET original_invoice_id='old-unreturned' WHERE id='old-return'",[]],
 ]){
  const file=path.join(dir,label+'.sqlite');fs.copyFileSync(path.join(root,'previous','original.sqlite'),file);
  const db=getSqliteDb(file);db.prepare(sql).run(...params);
  const f={db,customer:{id:ids.customer,name:db.prepare('SELECT name FROM accounts WHERE id=?').get(ids.customer).name},item:{id:ids.item,name:'Returned item'},wh:{id:ids.wh}};
  reopen(f,file);const before=snap(f);assert.throws(()=>post(f,'extra',{mode:'return',source:'old-sale'}),/العميل|العملة|سعر الصرف|مرجعان/);
  reopen(f,file);assert.deepEqual(snap(f),before);assert.deepEqual(stock(f),[4,4000]);closeSqliteDb();
 }
});
