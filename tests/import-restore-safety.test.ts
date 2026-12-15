import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { mountSqliteApi } from '../server/sqliteApi.ts';
import { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, DEFAULT_WORKSPACE_ID as w, upsertAccountRow, insertJournalEntryRow, exportWorkspaceJsonBackup, restoreUnifiedJsonBundle, exportCleanSqliteSnapshotBytes, importInventoryCatalogRows, importAccountCardsRows } from '../server/sqliteDb.ts';
import { importLegacySqliteIntoUnifiedDb } from '../server/legacySqliteImporter.ts';
import { captureWorkspaceSnapshot, snapshotFromTables } from '../server/workspaceSnapshot.ts';
import { prepareWorkspaceRestore, withApprovedRestore, readRestoreSafetyBackup } from '../server/restoreSafety.ts';
import './restore/web-restore-fx.test.mjs';
import './restore/web-legacy-collection.test.mjs';

test('currency masters reject explicit invalid rates and keep small positive rates across both backup formats', () => fixture(db => {
 const backup = exportWorkspaceJsonBackup(db,w);
 const before = captureWorkspaceSnapshot(db,w);
 for (const exact of [true,false]) {
  for (const rate of [0,-1,null,'1']) {
   const source = structuredClone(backup);
   if (exact) {
    const tables = structuredClone(source.sqliteSnapshot.tables);
    (tables.currencies[0] as Record<string,unknown>).rate_primary = rate;
    source.sqliteSnapshot = snapshotFromTables(tables);
   } else {
    Reflect.deleteProperty(source,'sqliteSnapshot');
    (source.currencies[0] as Record<string,unknown>).ratePrimary = rate;
   }
   assert.throws(() => restoreUnifiedJsonBundle(db,w,source), /سعر صرف غير صالح/);
   assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
  }
 }
 const archive = structuredClone(backup);
 Reflect.deleteProperty(archive,'sqliteSnapshot');
 (archive.currencies[0] as Record<string,unknown>).ratePrimary = 0.00001;
 restoreUnifiedJsonBundle(db,w,archive);
 assert.equal(captureWorkspaceSnapshot(db,w).tables.currencies[0].rate_primary,0.00001);
}));

async function fixture(run: (db: ReturnType<typeof getSqliteDb>, dir: string) => Promise<void> | void) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nasqo-restore-regression-'));
 const db=getSqliteDb(path.join(dir,'test.sqlite'));
 try { ensureEmptyWorkspace(db,w,'Synthetic'); await run(db,dir); }
 finally { closeSqliteDb(); fs.rmSync(dir,{recursive:true,force:true}); }
}

test('all 31 populated tables survive JSON and SQLite restore with every value intact, repeatedly', async () => fixture(async (db,dir) => {
 const at='2026-11-27T12:00:00.000Z';
  ensureEmptyWorkspace(db,w,'شركة فحص الجداول الاصطناعية');
  const a=upsertAccountRow(db,w,{name:'حساب اصطناعي أ',category:'clients',currency:'ريال',codeNumber:1});
  const b=upsertAccountRow(db,w,{name:'حساب اصطناعي ب',category:'clients',currency:'ريال',codeNumber:2});
  insertJournalEntryRow(db,w,{entryDate:'2026-11-27',description:'قيد اصطناعي مستقل',idempotencyKey:'audit-all-tables',lines:[{accountId:a.id,debit:10},{accountId:b.id,credit:10}]});
  function seed(table:string,overrides:Record<string,any>={}) {
    const cols=db.prepare(`PRAGMA table_info("${table}")`).all() as any[];
    const row:Record<string,any>={};
    for(const c of cols) {
      if(c.pk && c.type==='TEXT') row[c.name]=`audit-${table}`;
      if(c.notnull && c.dflt_value===null) row[c.name]=c.type.includes('INT')||c.type==='REAL'?1:`اصطناعي ${c.name}`;
      if(c.name==='workspace_id') row[c.name]=w;
      if(['created_at','updated_at','exported_at_iso','imported_at'].includes(c.name)) row[c.name]=at;
      if(['entry_date','order_date','created_date','start_date','end_date','offer_date','transfer_date','doc_date','alert_date'].includes(c.name)) row[c.name]='2026-11-27';
      if(c.name==='created_at_ms') row[c.name]=Date.parse(at);
    }
    Object.assign(row,overrides);
    const keys=Object.keys(row);
    const r=db.prepare(`INSERT INTO "${table}" (${keys.map(x=>`"${x}"`).join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>row[k]));
    return row.id??Number(r.lastInsertRowid);
  }
  const group=seed('account_groups',{name:'مجموعة اصطناعية',category:'clients'});
  db.prepare('UPDATE accounts SET group_id=? WHERE id IN (?,?)').run(group,a.id,b.id);
  const box=seed('cashboxes',{name:'صندوق اصطناعي',currency_code:'ريال'});
  const wh=seed('warehouses',{name:'مخزن اصطناعي'});
  const wh2=seed('warehouses',{id:'audit-warehouse-2',name:'مخزن اصطناعي ثانٍ'});
  const item=seed('inventory_items',{name:'صنف اصطناعي',warehouse_id:wh,sku:'000123',quantity:2,avg_cost:5,selling_price:8});
  const entry=seed('ledger_entries',{account_id:a.id,account_name:a.name,kind:'invoice',type_label:'فاتورة اصطناعية',payment:'credit',direction:'debit',amount:8,currency:'ريال',invoice_content:'items',warehouse_id:wh});
  seed('invoice_lines',{entry_id:entry,inventory_item_id:item,warehouse_id:wh,item_name:'صنف اصطناعي',unit:'حبة',quantity:1,price:8,total:8,details:'بند اصطناعي'});
  const transfer=seed('stock_transfers',{from_warehouse_id:wh,to_warehouse_id:wh2,details:'تحويل اصطناعي محفوظ',legacy_id:4001});
  seed('stock_transfer_lines',{transfer_id:transfer,inventory_item_id:item,quantity:1,unit:'حبة',details:'بند تحويل اصطناعي'});
  const offer=seed('price_offers',{account_id:a.id,name:'عرض اصطناعي',currency:'ريال',legacy_id:4002});
  seed('price_offer_lines',{offer_id:offer,inventory_item_id:item,quantity:1,price:8,total:8,unit:'حبة',details:'بند عرض اصطناعي'});
  const archive=seed('archived_documents',{legacy_id:5001,account_id:a.id,account_name:a.name,details:'أرشيف اصطناعي',dain:8});
  seed('archived_document_lines',{archived_doc_id:archive,inventory_item_id:item,warehouse_id:wh,quantity:1,price:8,total:8,details:'بند أرشيف اصطناعي'});
  seed('alerts',{account_id:a.id,details:'تنبيه اصطناعي',legacy_id:6001});
  const employee=seed('erp_employees',{id:'audit-employee',name:'موظف اصطناعي',account_id:a.id,basic_salary:100});
  seed('erp_leave_requests',{id:'audit-leave',employee_id:employee,employee_name:'موظف اصطناعي',leave_type:'annual',days:1});
  seed('erp_deals',{id:'audit-deal',title:'صفقة اصطناعية',client_account_id:a.id,client_name:a.name,value:10});
  seed('erp_purchase_orders',{id:'audit-po',po_number:'AUDIT-PO',supplier_account_id:b.id,supplier_name:b.name,warehouse_id:wh,warehouse_name:'مخزن اصطناعي',lines_json:'[]'});
  const bom=seed('erp_boms',{id:'audit-bom',name:'تركيبة اصطناعية',finished_item_id:item,finished_item_name:'صنف اصطناعي',components_json:'[]'});
  const cost=seed('erp_cost_centers',{id:'audit-cost',code:'AUDIT',name:'مركز اصطناعي',budget:100});
  seed('erp_production_orders',{id:'audit-production',order_number:'AUDIT-MO',bom_id:bom,bom_name:'تركيبة اصطناعية',finished_item_id:item,finished_item_name:'صنف اصطناعي',warehouse_id:wh,quantity_to_produce:1,cost_center_id:cost});
  seed('backups',{name:'سجل نسخة اصطناعية'});
  seed('legacy_imports',{source_name:'synthetic.back',source_format:'sqlite',source_sha256:'a'.repeat(64),tables_count:1,total_rows:1});
  seed('legacy_users',{legacy_id:8001,name:'مستخدم اصطناعي',username:'synthetic-user'});
  seed('legacy_permissions',{legacy_id:8002,name:'صلاحية اصطناعية'});

 const before=captureWorkspaceSnapshot(db,w);
 assert.equal(Object.keys(before.tables).length,31);
 assert(Object.values(before.tables).every(rows=>rows.length>0));
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 const json=exportWorkspaceJsonBackup(db,w);
 const bytes=await exportCleanSqliteSnapshotBytes(db,path.join(dir,'export.sqlite'),w);
 for(let i=0;i<2;i++) {
   restoreUnifiedJsonBundle(db,w,json);
   assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
   importLegacySqliteIntoUnifiedDb(db,bytes,{workspaceId:w,replaceExisting:true});
   assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 }
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}));

test('bad checksum, missing tables and invalid relations roll back without touching either workspace', async () => fixture(db => {
 const live=upsertAccountRow(db,w,{name:'Live',category:'clients',currency:'ريال'});
 const peer=upsertAccountRow(db,w,{name:'Peer',category:'clients',currency:'ريال'});
 insertJournalEntryRow(db,w,{entryDate:'2026-11-27',description:'Balanced source',idempotencyKey:'rollback-journal',lines:[{accountId:live.id,debit:2},{accountId:peer.id,credit:2}]});
 ensureEmptyWorkspace(db,'other-workspace','Other');
 const other=upsertAccountRow(db,'other-workspace',{name:'Other',category:'clients',currency:'ريال'});
 const before=captureWorkspaceSnapshot(db,w), otherBefore=captureWorkspaceSnapshot(db,'other-workspace');
 const json=exportWorkspaceJsonBackup(db,w);
 for(const mutate of [
  (x:any)=>{x.sqliteSnapshot.tables.accounts[0].name='Changed';},
  (x:any)=>{delete x.sqliteSnapshot.tables.journal_entries;},
  (x:any)=>{x.sqliteSnapshot.tables.accounts[0].group_id='missing-group';x.sqliteSnapshot=snapshotFromTables(x.sqliteSnapshot.tables);},
  (x:any)=>{x.sqliteSnapshot.tables.accounts[0].id=other.id;x.sqliteSnapshot=snapshotFromTables(x.sqliteSnapshot.tables);},
  (x:any)=>{delete x.sqliteSnapshot.tables.accounts[0].id;x.sqliteSnapshot=snapshotFromTables(x.sqliteSnapshot.tables);},
  (x:any)=>{x.sqliteSnapshot.tables.journal_entry_lines[0].debit_minor+=1;x.sqliteSnapshot=snapshotFromTables(x.sqliteSnapshot.tables);}
 ]) {
  const bad=structuredClone(json);mutate(bad);
  assert.throws(()=>restoreUnifiedJsonBundle(db,w,bad));
  assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
  assert.deepEqual(captureWorkspaceSnapshot(db,'other-workspace'),otherBefore);
 }
}));

test('replacement requires current confirmation, durable downloadable safety backup, and rolls back failures', async () => fixture((db,dir) => {
 upsertAccountRow(db,w,{name:'Before review',category:'clients',currency:'ريال'});
 const before=captureWorkspaceSnapshot(db,w);
 assert.throws(()=>withApprovedRestore(db,w,undefined,()=>db.prepare('DELETE FROM accounts').run()));
 const review=prepareWorkspaceRestore(db,w);
 const safety=JSON.parse(readRestoreSafetyBackup(w,review.token).toString());
 assert.deepEqual(safety.sqliteSnapshot,JSON.parse(JSON.stringify(before)));
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'restore-safety',review.backupFileName),'utf8')),safety);
 assert.throws(()=>readRestoreSafetyBackup('other',review.token));
 assert.throws(()=>withApprovedRestore(db,w,review.token,()=>{ db.prepare('DELETE FROM accounts WHERE workspace_id=?').run(w); throw new Error('simulated failure'); }));
 assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 upsertAccountRow(db,w,{name:'Written after review',category:'clients',currency:'ريال'});
 const changed=captureWorkspaceSnapshot(db,w);
 assert.throws(()=>withApprovedRestore(db,w,review.token,()=>restoreUnifiedJsonBundle(db,w,safety)),/تغيرت/);
 assert.deepEqual(captureWorkspaceSnapshot(db,w),changed);
 const current=prepareWorkspaceRestore(db,w);
 withApprovedRestore(db,w,current.token,()=>restoreUnifiedJsonBundle(db,w,safety));
 assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 assert.throws(()=>withApprovedRestore(db,w,current.token,()=>{}));
}));

test('catalog inserts are unassigned zero-stock cards with separate purchase reference; duplicates leave values intact', async () => fixture(db=>{
 const row={name:'Part',sku:'000123',unit:'حبة',catalogReferenceCost:17.5,sellingPrice:25,currencyCode:'ريال',isActive:false};
 assert.equal(importInventoryCatalogRows(db,w,[row],{mode:'skip'}).inserted,1);
 const item=db.prepare('SELECT * FROM inventory_items').get() as any;
 assert.equal(item.warehouse_id,null);assert.equal(item.quantity,0);assert.equal(item.avg_cost,0);assert.equal(item.catalog_reference_cost,17.5);assert.equal(item.sku,'000123');assert.equal(item.bstate,0);
 db.prepare('UPDATE inventory_items SET quantity=5,avg_cost=11 WHERE id=?').run(item.id);
 const preserved=db.prepare('SELECT * FROM inventory_items').all();
 assert.equal(importInventoryCatalogRows(db,w,[{...row,catalogReferenceCost:99}],{mode:'skip'}).skipped,1);
 assert.deepEqual(db.prepare('SELECT * FROM inventory_items').all(),preserved);
 const before=captureWorkspaceSnapshot(db,w);
 for(const bad of [{quantity:9},{avgCost:2},{unit2:'box',count2:0}]) {
  assert.throws(()=>importInventoryCatalogRows(db,w,[{...row,name:'Valid new',sku:'001'},{...row,name:'Invalid',sku:'002',...bad}],{mode:'skip'}));
  assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 }
}));

test('account cards import atomically without opening balances, preserve phone and do not create postings', async () => fixture(db=>{
 const row={name:'شركة، فرع\nالمدينة',phone:'001234',category:'clients' as const,currency:'ريال',openingBalance:0,openingDirection:'credit' as const};
 assert.equal(importAccountCardsRows(db,w,[row]).inserted,1);
 const before=captureWorkspaceSnapshot(db,w);
 assert.equal(before.tables.accounts[0].phone,'001234');
 assert.equal(importAccountCardsRows(db,w,[row]).skipped,1);
 assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 for(const bad of [{openingBalance:50},{currency:'unknown'},{category:'invalid'}]) {
  assert.throws(()=>importAccountCardsRows(db,w,[{...row,name:'valid new'},{...row,name:'bad',...bad}] as any));
  assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 }
 assert.equal(before.tables.journal_entries.length,0);assert.equal(before.tables.ledger_entries.length,0);
}));

test('large card imports preserve existing stock and roll back the complete batch when its final row fails', async () => fixture(db=>{
 const rows=Array.from({length:3000},(_,i)=>({name:`Large card ${i}`,sku:`000${i}`,unit:'حبة',catalogReferenceCost:17.5,sellingPrice:25,currencyCode:'ريال'}));
 assert.equal(importInventoryCatalogRows(db,w,rows,{mode:'skip'}).inserted,3000);
 db.prepare('UPDATE inventory_items SET quantity=5,avg_cost=11 WHERE sku=?').run('0000');
 const unchangedTables=()=>{const {audit_log,...tables}=captureWorkspaceSnapshot(db,w).tables;return tables;};
 const preserved=unchangedTables();
 assert.equal(importInventoryCatalogRows(db,w,rows,{mode:'skip'}).skipped,3000);
 assert.deepEqual(unchangedTables(),preserved);
 const beforeInvalid=captureWorkspaceSnapshot(db,w);
 const next=rows.map((row,i)=>({...row,name:`New large card ${i}`,sku:`999${i}`}));
 assert.throws(()=>importInventoryCatalogRows(db,w,[...next.slice(0,-1),{...next.at(-1)!,unit2:'box',count2:0}],{mode:'skip'}));
 assert.deepEqual(captureWorkspaceSnapshot(db,w),beforeInvalid);
 const accounts=rows.map((r,i)=>({name:`Large account ${i}`,phone:`000${i}`,category:'clients' as const,currency:'ريال',openingBalance:0,openingDirection:'credit' as const}));
 assert.equal(importAccountCardsRows(db,w,accounts).inserted,3000);
 const after=unchangedTables();
 assert.equal(importAccountCardsRows(db,w,accounts).skipped,3000);
 assert.deepEqual(unchangedTables(),after);
 assert.equal(after.journal_entries.length,0);assert.equal(after.ledger_entries.length,0);
}));

test('HTTP restore and chunked commit enforce confirmation; downloaded safety file matches current database', async () => fixture(async (db,dir) => {
 const previousPath=process.env.NASQO_SQLITE_PATH;
 process.env.NASQO_SQLITE_PATH=path.join(dir,'test.sqlite');
 const app=express();mountSqliteApi(app);
 const server=app.listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${(server.address() as any).port}/api/db/workspace/${w}`;
 const post=(route:string,data:unknown)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','x-nasqo-csrf':'1'},body:JSON.stringify(data)});
 try {
  const original=exportWorkspaceJsonBackup(db,w);
  upsertAccountRow(db,w,{name:'Current HTTP account',category:'clients',currency:'ريال'});
  const before=captureWorkspaceSnapshot(db,w);
  assert.equal((await post('/restore/json',{payload:original})).status,400);
  assert.equal((await post('/import/smartpro-sql',{sqlText:'-- synthetic request '.repeat(5),replaceExisting:true})).status,400);
  const upload=async()=>{
    const {uploadId}=await (await post('/restore/upload/init',{})).json() as any;
    const sent=await fetch(`${base}/restore/upload/${uploadId}/chunk`,{method:'POST',headers:{'Content-Type':'application/octet-stream','x-nasqo-csrf':'1'},body:Buffer.from(JSON.stringify(original))});
    assert.equal(sent.status,200);return uploadId;
  };
  const denied=await upload();
  assert.equal((await post(`/restore/upload/${denied}/commit`,{kind:'json'})).status,400);
  assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
  const review=await (await post('/restore/prepare',{})).json() as any;
  const saved=await (await fetch(`${base}/restore/safety/${review.token}`)).json() as any;
  assert.deepEqual(saved.sqliteSnapshot,JSON.parse(JSON.stringify(before)));
  const approved=await upload();
  const restored=await post(`/restore/upload/${approved}/commit`,{kind:'json',restoreToken:review.token});
  assert.equal(restored.status,200,await restored.text());
  assert.deepEqual(captureWorkspaceSnapshot(db,w),original.sqliteSnapshot);
 } finally {
  await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
  if(previousPath===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=previousPath;
 }
}));

test('HTTP money boundaries return 400 and keep the whole workspace unchanged', async () => fixture(async (db, dir) => {
 const previous = process.env.NASQO_SQLITE_PATH;
 process.env.NASQO_SQLITE_PATH = path.join(dir, 'test.sqlite');
 const app = express();
 mountSqliteApi(app);
 const server = app.listen(0, '127.0.0.1');
 try {
  await new Promise<void>((resolve, reject) => {
   server.once('listening', resolve);
   server.once('error', reject);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const post = (route: string, value: unknown) => fetch(`http://127.0.0.1:${address.port}/api/db/workspace/${w}${route}`, {
   method: 'POST', headers: {'Content-Type': 'application/json', 'x-nasqo-csrf': '1'}, body: JSON.stringify(value),
  });
  const baseline = captureWorkspaceSnapshot(db, w);
  for (const [route, body] of [
   ['/accounts', {account: {name: 'Malformed', openingBalance: '١٬٢٣'}}],
   ['/currencies', {currency: {name: 'Malformed', ratePrimary: '0x10'}}],
   ['/inventory', {item: {name: 'Malformed', sellingPrice: true}}],
   ['/inventory/import', {items: [{name: 'Valid first'}, {name: 'Invalid second', sellingPrice: '90071992547409.91'}]}],
  ] as const) {
   const response = await post(route, body);
   assert.equal(response.status, 400, `${route}: ${await response.text()}`);
   assert.deepEqual(captureWorkspaceSnapshot(db, w), baseline);
  }
  assert.equal((await post('/accounts', {account: {name: 'Valid localized', openingBalance: '١٬٢٣٤٫٥٦'}})).status, 201);
  assert.equal(db.prepare("SELECT opening_balance FROM accounts WHERE name = 'Valid localized'").get()?.opening_balance, 1234.56);
 } finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  if (previous === undefined) delete process.env.NASQO_SQLITE_PATH; else process.env.NASQO_SQLITE_PATH = previous;
 }
}));


test('mounted HTTP router rejects lossy raw JSON tokens, including chunked restore, before writing', async () => fixture(async (db, dir) => {
 const previous = process.env.NASQO_SQLITE_PATH;
 process.env.NASQO_SQLITE_PATH = path.join(dir, 'test.sqlite');
 const app = express();
 mountSqliteApi(app);
 const server = app.listen(0, '127.0.0.1');
 try {
  await new Promise<void>((resolve, reject) => {
   server.once('listening', resolve);
   server.once('error', reject);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port + '/api/db/workspace/' + w;
  const send = (route: string, raw: string, contentType = 'application/json') => fetch(base + route, {
   method: 'POST', headers: {'Content-Type': contentType, 'x-nasqo-csrf': '1'}, body: Buffer.from(raw),
  });
  const account = upsertAccountRow(db, w, {name:'QA Raw HTTP', category:'clients', currency:'ريال', openingBalance:12.5});
  const entry = {accountId:account.id, accountName:account.name, kind:'voucher', direction:'debit', payment:'balance', currency:'ريال', entryDate:'2026-11-01'};
  const body = (token: string) => '{"entry":' + JSON.stringify(entry).slice(0,-1) + ',"amount":' + token + '}}';
  const reject = async (route: string, raw: string) => {
   const before = captureWorkspaceSnapshot(db,w);
   const response = await send(route,raw);
   const data = await response.json() as {error?:unknown};
   assert.equal(response.status,400,raw);
   assert.equal(typeof data.error,'string');
   assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
  };
  for (const token of ['90071992547409.91','9007199254740993','1e309','1e-400','0.10000000000000001','"90071992547409.91"']) await reject('/ledger',body(token));
  await reject('/inventory/import','{"items":[{"name":"QA first","sku":"QA-RAW-1","sellingPrice":12.5},{"name":"QA invalid","sku":"QA-RAW-2","sellingPrice":90071992547409.91}]}');
  const valid = await send('/ledger',body('12.50'));
  assert.equal(valid.status,201,await valid.clone().text());
  assert.equal((await valid.json() as {entry:{amount:number}}).entry.amount,12.5);
  const before = captureWorkspaceSnapshot(db,w);
  const backup = exportWorkspaceJsonBackup(db,w);
  const tables = structuredClone(backup.sqliteSnapshot.tables);
  const accountRow = tables.accounts.find(row => row.id === account.id);
  assert(accountRow);
  accountRow.opening_balance = 90071992547409.9;
  const canonical = {...backup, sqliteSnapshot:snapshotFromTables(tables)};
  const encoded = JSON.stringify(canonical);
  const original = '"opening_balance":90071992547409.9';
  assert.equal(encoded.split(original).length,2);
  const raw = encoded.replace(original,'"opening_balance":90071992547409.91');
  assert.deepEqual(JSON.parse(raw),canonical);
  const prepare = await send('/restore/prepare','{}');
  assert.equal(prepare.status,200,await prepare.clone().text());
  const {token} = await prepare.json() as {token:string};
  const init = await send('/restore/upload/init','{}');
  assert.equal(init.status,201,await init.clone().text());
  const {uploadId} = await init.json() as {uploadId:string};
  const chunk = await send('/restore/upload/'+uploadId+'/chunk',raw,'application/octet-stream');
  assert.equal(chunk.status,200,await chunk.clone().text());
  const result = await send('/restore/upload/'+uploadId+'/commit',JSON.stringify({kind:'json',restoreToken:token}));
  assert.equal(result.status,400,await result.clone().text());
  assert.match((await result.json() as {error:string}).error,/الدقة/);
  assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
 } finally {
  server.closeAllConnections();
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  if(previous===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=previous;
 }
}));


test('mounted legacy HTTP routes reject malformed batches and preserve exact historical financial values', async () => fixture(async (db, dir) => {
 const previous = process.env.NASQO_SQLITE_PATH;
 process.env.NASQO_SQLITE_PATH = path.join(dir, 'test.sqlite');
 const app = express(); mountSqliteApi(app);
 const server = app.listen(0, '127.0.0.1');
 try {
  await new Promise<void>((resolve, reject) => {
   server.once('listening', resolve);
   server.once('error', reject);
  });
  const address = server.address(); assert(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port + '/api/db/workspace/' + w + '/legacy';
  const send = (route: string, value: unknown) => fetch(base + route, {
   method:'POST', headers:{'Content-Type':'application/json','x-nasqo-csrf':'1'}, body:Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
  });
  const account = (id: string, fields: Record<string,unknown> = {}) => ({id,codeNumber:1,name:id,category:'clients',currency:'ريال',...fields});
  const wh = {id:'qa-http-wh',codeNumber:1,name:'QA HTTP warehouse',isDefault:true};
  const item = (id: string, fields: Record<string,unknown> = {}) => ({id,warehouseId:wh.id,name:id,unit:'حبة',...fields});
  const entry = (id: string, fields: Record<string,unknown> = {}) => ({id,accountId:'qa-http-acc',accountName:'QA account',kind:'voucher',payment:'balance',direction:'debit',currency:'ريال',amount:12.5,exchangeRate:1,entryDate:'2026-11-01',entryNumber:1,createdAtMs:123456789,...fields});
  const reject = async (route: string, value: unknown) => {
   const before = captureWorkspaceSnapshot(db,w);
   const response = await send(route,value);
   assert.equal(response.status,400,await response.clone().text());
   assert.equal(typeof (await response.json() as {error:unknown}).error,'string');
   assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
  };
  for (const field of ['creditLimit','openingBalance']) await reject('/merge-master',{accounts:[account('qa-http-first'),account('qa-http-invalid',{[field]:'1,23'})],warehouses:[wh]});
  for (const field of ['quantity','avgCost','sellingPrice','minThreshold']) await reject('/merge-master',{accounts:[account('qa-http-first')],warehouses:[wh],inventory:[item('qa-http-first'),item('qa-http-invalid',{[field]:'0x10'})]});
  const merged = await send('/merge-master',{accounts:[account('qa-http-acc',{openingBalance:'12.3456'})],warehouses:[wh],inventory:[item('qa-http-item',{quantity:'٢٫٥',avgCost:0.123456789,sellingPrice:'1.25e1'})]});
  assert.equal(merged.status,200,await merged.clone().text());
  assert.equal(db.prepare('SELECT opening_balance FROM accounts WHERE id=?').get('qa-http-acc')?.opening_balance,12.3456);
  assert.equal(db.prepare('SELECT avg_cost FROM inventory_items WHERE id=?').get('qa-http-item')?.avg_cost,0.123456789);
  for (const raw of ['90071992547409.91','1,23','-٠٫٠٠١']) await reject('/post-entries',{entries:[entry('qa-http-valid'),entry('qa-http-invalid',{amount:raw})]});
  for (const raw of ['0x10','-١٫٠',0]) await reject('/post-entries',{entries:[entry('qa-http-valid'),entry('qa-http-invalid',{exchangeRate:raw})]});
  for (const currency of [undefined, null, '', 'عملة غير معرّفة (2)']) await reject('/post-entries',{entries:[entry('qa-http-valid'),entry('qa-http-invalid',{currency})]});
  await reject('/post-entries','{"entries":['+JSON.stringify(entry('qa-http-valid'))+','+JSON.stringify(entry('qa-http-invalid')).replace('"amount":12.5','"amount":90071992547409.91')+']}');
  const posted = await send('/post-entries',{entries:[entry('qa-http-local',{amount:'١٬٢٣٤٫٥٦',exchangeRate:'١٫٢٥'}),entry('qa-http-archive',{amount:'12.3456',exchangeRate:'1e-5',direction:'credit'})]});
  assert.equal(posted.status,200,await posted.clone().text());
  assert.deepEqual({...db.prepare('SELECT amount,raw_dain,raw_madin,exchange_rate FROM ledger_entries WHERE id=?').get('qa-http-local')},{amount:1234.56,raw_dain:1234.56,raw_madin:0,exchange_rate:1.25});
  assert.deepEqual({...db.prepare('SELECT amount,raw_dain,raw_madin,exchange_rate FROM ledger_entries WHERE id=?').get('qa-http-archive')},{amount:12.3456,raw_dain:0,raw_madin:12.3456,exchange_rate:0.00001});
 } finally {
  server.closeAllConnections();
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  if(previous===undefined)delete process.env.NASQO_SQLITE_PATH;else process.env.NASQO_SQLITE_PATH=previous;
 }
}));
