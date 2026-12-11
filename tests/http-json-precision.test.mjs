import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FinancialJsonPrecisionError, financialJsonReviver, parseFinancialJson, validateJsonNumberToken } from '../server/financialJson.ts';
import { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow, insertLedgerEntryRow, importInventoryCatalogRows, SqliteValidationError, DEFAULT_WORKSPACE_ID as w } from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';

test('native JSON reviver rejects the original lossy numeric token, not its rounded Number', () => {
  assert.equal(JSON.parse('90071992547409.91'), 90071992547409.9);
  for (const raw of ['90071992547409.91', '-90071992547409.91', '9007199254740993', '0.10000000000000001', '1.0000000000000001', '1e309', '1e-400', '9007199254740991e-2']) {
    assert.throws(() => parseFinancialJson(raw), FinancialJsonPrecisionError, raw);
  }
  assert.throws(() => financialJsonReviver('amount', 12.5), FinancialJsonPrecisionError);
  assert.throws(() => validateJsonNumberToken(12.5, 'malformed'), FinancialJsonPrecisionError);
});

test('numeric JSON compatibility preserves type, exact exponents and extended decimal spellings', () => {
  const valid = [['12.50',12.5], ['90071992547409.90',90071992547409.9], ['9007199254740990e-2',90071992547409.9], ['9007199254740991',Number.MAX_SAFE_INTEGER], ['1.25e1',12.5], ['1e-5',0.00001], ['0.123456789',0.123456789], ['0.30000000000000004',0.30000000000000004], ['1e-300',1e-300], ['0.'+'0'.repeat(299)+'1',1e-300], ['1.'+'0'.repeat(600),1], ['-0',-0], ['0e+1000',0]];
  for (const [token, value] of valid) assert.equal(parseFinancialJson(token), value, token.slice(0,50));
  const raw = '{"amount":"90071992547409.91","note":"1e3 [90071992547409.91]", "data":[true,null,{"value":12.50}]}';
  assert.deepEqual(parseFinancialJson(raw), JSON.parse(raw));
  assert.throws(() => parseFinancialJson('{"amount":1,}'), SyntaxError);
  assert.throws(() => parseFinancialJson('{"lines":[{"price":10},{"price":90071992547409.91}]}'), FinancialJsonPrecisionError);
});

test('JSON serialization roundtrip preserves accepted values without rewriting text', () => {
  const raw = '{"rate":1e-5,"cost":0.123456789,"amount":90071992547409.90,"description":"مبلغ 1,23","rows":[{"amount":"12.50"}, {"amount":12.5}]}';
  const parsed = parseFinancialJson(raw);
  assert.deepEqual(parseFinancialJson(JSON.stringify(parsed)), parsed);
  // Once a caller has rounded a numeric literal before serialization, a server
  // cannot infer its lost digits. Client/bridge checks remain independently necessary.
  assert.equal(JSON.stringify({amount:90071992547409.91}), '{"amount":90071992547409.9}');
});

// Local HTTP harness uses the actual SQLite services and native JSON decoder,
// not Express. The real mounted Express router is tested in import-restore-safety.
test('loopback HTTP raw bytes: monetary bounds and nested batch reject atomically', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-http-json-'));
  const db = getSqliteDb(join(dir,'qa.sqlite'));
  ensureEmptyWorkspace(db,w);
  const a = upsertAccountRow(db,w,{name:'QA source account',category:'clients',currency:'ريال'});
  const snapshot = () => captureWorkspaceSnapshot(db,w);
  const server = createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      const body = parseFinancialJson(Buffer.concat(chunks).toString('utf8'));
      const result = req.url === '/ledger'
        ? {entry:insertLedgerEntryRow(db,w,body.entry)}
        : importInventoryCatalogRows(db,w,body.items,{mode:'skip'});
      res.writeHead(201,{'Content-Type':'application/json'}).end(JSON.stringify(result));
    } catch (error) {
      const status = error instanceof FinancialJsonPrecisionError || error instanceof SqliteValidationError ? error.status : error instanceof SyntaxError ? 400 : 500;
      res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify({error:error.message}));
    }
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  try {
    const base = {accountId:a.id,accountName:a.name,kind:'voucher',direction:'debit',payment:'balance',currency:'ريال',entryDate:'2026-11-01'};
    const body = token => '{"entry":'+JSON.stringify(base).slice(0,-1)+',"amount":'+token+'}}';
    const send = (route,raw) => fetch('http://127.0.0.1:'+server.address().port+route,{method:'POST',headers:{'Content-Type':'application/json'},body:Buffer.from(raw)});
    const reject = async (route,raw) => {
      const before=snapshot(); const response=await send(route,raw);
      const result=await response.json();
      assert.equal(response.status,400,raw);assert.equal(typeof result.error,'string');
      assert.deepEqual(snapshot(),before,raw);
    };
    for (const raw of ['90071992547409.91','"90071992547409.91"','90071992547409.92','"90071992547409.92"','9007199254740993','"1e2"','1e309']) await reject('/ledger',body(raw));
    for (const raw of ['90071992547409.91','"90071992547409.91"','0.10000000000000001']) {
      await reject('/inventory/import','{"items":[{"name":"QA valid first","sku":"QA-FIRST","sellingPrice":12.5},{"name":"QA invalid second","sku":"QA-SECOND","sellingPrice":'+raw+'}]}');
    }
    const exact = [['12.50',12.5],['"١٢٫٥٠"',12.5],['1.25e1',12.5],['90071992547409.90',90071992547409.9]];
    for (const [raw,expected] of exact) {
      const response=await send('/ledger',body(raw)); const result=await response.json();
      assert.equal(response.status,201,JSON.stringify(result));
      assert.equal(result.entry.amount,expected);
      assert.equal(db.prepare('SELECT amount FROM ledger_entries WHERE id=?').get(result.entry.id).amount,expected);
    }
  } finally {
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    closeSqliteDb();rmSync(dir,{recursive:true,force:true});
  }
});

test('checksum-valid historical JSON cannot hide a lossy number behind ordinary decoding', async () => {
  const {exportWorkspaceJsonBackup,restoreUnifiedJsonBundle}=await import('../server/sqliteDb.ts');
  const {snapshotFromTables}=await import('../server/workspaceSnapshot.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-raw-restore-'));
  try {
    const db=getSqliteDb(join(dir,'qa.sqlite'));ensureEmptyWorkspace(db,w);
    const a=upsertAccountRow(db,w,{name:'QA restore account',openingBalance:12.5});
    const before=captureWorkspaceSnapshot(db,w);
    const backup=exportWorkspaceJsonBackup(db,w);
    const tables=structuredClone(backup.sqliteSnapshot.tables);
    tables.accounts.find(row=>row.id===a.id).opening_balance=90071992547409.9;
    const canonical={...backup,sqliteSnapshot:snapshotFromTables(tables)};
    const encoded=JSON.stringify(canonical);
    const original='"opening_balance":90071992547409.9';
    assert.equal(encoded.split(original).length,2);
    const raw=encoded.replace(original,'"opening_balance":90071992547409.91');
    // Old decoding loses the source digits, leaving a checksum-valid object.
    assert.deepEqual(JSON.parse(raw),canonical);
    assert.throws(()=>restoreUnifiedJsonBundle(db,w,parseFinancialJson(raw)),FinancialJsonPrecisionError);
    assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
    restoreUnifiedJsonBundle(db,w,parseFinancialJson(JSON.stringify(backup)));
    assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});
