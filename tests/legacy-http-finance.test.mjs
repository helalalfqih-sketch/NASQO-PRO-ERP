import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeLegacyMasterRows, postLegacyEntryRows } from '../server/legacyHttpFinance.ts';
import { parseFinancialJson, FinancialJsonPrecisionError } from '../server/financialJson.ts';
import { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, SqliteValidationError, DEFAULT_WORKSPACE_ID as w } from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';

const account = (id, fields = {}) => ({id,codeNumber:1,name:id,category:'clients',currency:'ريال',...fields});
const warehouse = {id:'qa-wh',codeNumber:1,name:'QA warehouse',isDefault:true};
const item = (id, fields = {}) => ({id,warehouseId:warehouse.id,name:id,unit:'حبة',...fields});
const entry = (id, fields = {}) => ({id,accountId:'qa-account',accountName:'qa-account',kind:'voucher',payment:'balance',direction:'debit',currency:'ريال',amount:12.5,exchangeRate:1,entryDate:'2026-11-01',entryNumber:1,createdAtMs:123456789,...fields});

// Execute the production legacy services with original HTTP request bytes.
// Mounted Express routing is separately covered by mandatory integration CI.
async function fixture(run) {
  const dir=mkdtempSync(join(tmpdir(),'nasqo-legacy-http-'));
  const db=getSqliteDb(join(dir,'qa.sqlite'));
  const server=createServer(async(req,res)=>{
    const chunks=[]; for await(const chunk of req)chunks.push(chunk);
    try {
      const body=parseFinancialJson(Buffer.concat(chunks).toString('utf8'));
      const result=req.url==='/merge' ? mergeLegacyMasterRows(db,w,body) : postLegacyEntryRows(db,w,body);
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result));
    } catch(error) {
      const status=error instanceof SqliteValidationError || error instanceof FinancialJsonPrecisionError ? error.status : error instanceof SyntaxError ? 400 : 500;
      res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify({error:error.message}));
    }
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const send=(route,data)=>fetch('http://127.0.0.1:'+server.address().port+route,{method:'POST',headers:{'Content-Type':'application/json'},body:Buffer.from(typeof data==='string'?data:JSON.stringify(data))});
  const snapshot=()=>captureWorkspaceSnapshot(db,w);
  const reject=async(route,data)=>{
    const before=snapshot();const response=await send(route,data);const result=await response.json();
    assert.equal(response.status,400,JSON.stringify(result));assert.equal(typeof result.error,'string');assert.deepEqual(snapshot(),before);
  };
  try {await run({db,send,reject,snapshot});}
  finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
}

test('legacy master rejects every consumed malformed financial field and rolls back the entire batch',()=>fixture(async({db,reject})=>{
  // Also prove rejection cannot initialize a new workspace.
  await reject('/merge',{accounts:[account('qa-first'),account('qa-invalid',{creditLimit:'1,23'})],warehouses:[warehouse]});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM workspaces WHERE id=?').get(w).n,0);
  ensureEmptyWorkspace(db,w);
  for(const field of ['creditLimit','openingBalance']) for(const raw of ['1,23','1 2','90071992547409.91',true]) {
    await reject('/merge',{accounts:[account('qa-first'),account('qa-invalid',{[field]:raw})],warehouses:[warehouse]});
  }
  for(const field of ['quantity','avgCost','sellingPrice','minThreshold']) for(const raw of ['١٬٢٣','0x10','x','0.10000000000000001']) {
    await reject('/merge',{accounts:[account('qa-first')],warehouses:[warehouse],inventory:[item('qa-good'),item('qa-invalid',{[field]:raw})]});
  }
}));

test('legacy master accepts localized and archival numbers without rounding historical values',()=>fixture(async({db,send})=>{
  const response=await send('/merge',{accounts:[account('qa-account',{creditLimit:'١٬٢٣٤٫٥٦',openingBalance:'12.3456'})],warehouses:[warehouse],inventory:[item('qa-item',{quantity:'٢٫٥',avgCost:0.123456789,sellingPrice:'1.25e1',minThreshold:'۳٫۵'})]});
  assert.equal(response.status,200,await response.clone().text());
  assert.deepEqual({...db.prepare('SELECT credit_limit,opening_balance FROM accounts WHERE id=?').get('qa-account')},{credit_limit:1234.56,opening_balance:12.3456});
  assert.deepEqual({...db.prepare('SELECT quantity,avg_cost,selling_price,min_threshold FROM inventory_items WHERE id=?').get('qa-item')},{quantity:2.5,avg_cost:0.123456789,selling_price:12.5,min_threshold:3.5});
}));

test('legacy posting rejects lossy and invalid amounts and rates before any financial records change',()=>fixture(async({send,reject})=>{
  const setup=await send('/merge',{accounts:[account('qa-account')]});assert.equal(setup.status,200);
  for(const raw of ['90071992547409.91','1,23','1 2','-٠٫٠٠١','0.10000000000000001',true,9e14]) await reject('/post',{entries:[entry('qa-valid'),entry('qa-invalid',{amount:raw})]});
  for(const raw of ['1,23','1 2','0x10','-١٫٠','1e-400',0,true]) await reject('/post',{entries:[entry('qa-valid'),entry('qa-invalid',{exchangeRate:raw})]});
  const raw='{"entries":['+JSON.stringify(entry('qa-valid'))+','+JSON.stringify(entry('qa-invalid')).replace('"amount":12.5','"amount":90071992547409.91')+']}';
  await reject('/post',raw);
}));

test('legacy posting rejects missing, unregistered and unposted currencies without partial writes',()=>fixture(async({db,send,reject})=>{
  assert.equal((await send('/merge',{accounts:[account('qa-account')]})).status,200);
  for (const currency of [undefined, null, '', '   ', 1, 'عملة غير معرّفة (2)', 'USD']) {
    await reject('/post',{entries:[entry('qa-first'),entry('qa-invalid',{currency})]});
  }
  await reject('/post',{entries:[entry('qa-first'),entry('qa-pending',{postingStatus:'historical_unposted'})]});
  db.prepare("INSERT INTO currencies(workspace_id,code,name) VALUES(?,?,?)").run(w,'USD','دولار');
  const response=await send('/post',{entries:[entry('qa-usd',{currency:'USD',exchangeRate:3})]});
  assert.equal(response.status,200,await response.clone().text());
  assert.equal(db.prepare('SELECT currency FROM ledger_entries WHERE id=?').get('qa-usd').currency,'USD');
}));

test('legacy posting retains exact localized amounts, historical precision and small exchange rates',()=>fixture(async({db,send})=>{
  assert.equal((await send('/merge',{accounts:[account('qa-account')]})).status,200);
  const response=await send('/post',{entries:[entry('qa-local',{amount:'١٬٢٣٤٫٥٦',exchangeRate:'١٫٢٥'}),entry('qa-archive',{amount:'12.3456',exchangeRate:'1e-5',direction:'credit'}),entry('qa-rate',{amount:12.5,exchangeRate:0.000001})]});
  assert.equal(response.status,200,await response.clone().text());
  const rows=db.prepare('SELECT id,amount,raw_dain,raw_madin,exchange_rate FROM ledger_entries ORDER BY id').all().map(row=>({...row}));
  assert.deepEqual(rows,[{id:'qa-archive',amount:12.3456,raw_dain:0,raw_madin:12.3456,exchange_rate:0.00001},{id:'qa-local',amount:1234.56,raw_dain:1234.56,raw_madin:0,exchange_rate:1.25},{id:'qa-rate',amount:12.5,raw_dain:12.5,raw_madin:0,exchange_rate:0.000001}]);
  const repeated=await send('/post',{entries:[entry('qa-rate',{amount:12.5,exchangeRate:0.000001})]});
  assert.deepEqual(await repeated.json(),{added:0,skippedDuplicates:1});
}));
