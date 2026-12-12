import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import * as server from '../../server/moneyMath.ts';
import * as client from '../../src/utils/moneyMath.ts';
import {
  getSqliteDb, closeSqliteDb, ensureEmptyWorkspace,
  exportWorkspaceJsonBackup, restoreUnifiedJsonBundle,
} from '../../server/sqliteDb.ts';
import { mergeLegacyMasterRows, postLegacyEntryRows } from '../../server/legacyHttpFinance.ts';
import { captureWorkspaceSnapshot, snapshotFromTables } from '../../server/workspaceSnapshot.ts';
import { inspectBackupBytes } from '../../src/utils/backupFormat.ts';
import { parseFinancialJson } from '../../server/financialJson.ts';
import { validateHybridInboundMessage, HYBRID_PROTOCOL_VERSION } from '../../src/hybrid/contracts.ts';

const source = '7bbc553463d089e9a20841448ead077b9b8c2f5a';
const vectors = JSON.parse(readFileSync(new URL('./exact-vectors.json', import.meta.url), 'utf8'));
const observations = { source, cases: [], historical_sqlite: null, bridge: [], failure_count: 0 };
const record = (path, id, expected_minor, actual_minor, other = {}) =>
  observations.cases.push({ path, id, expected_minor: String(expected_minor), actual_minor: String(actual_minor), ...other });
const f64 = token => Number(token);

function execute(module, vector) {
  const args = vector.inputs;
  const decimals = vectors.currency_scale;
  switch (vector.operation) {
    case 'add': return module.toMinorUnits(module.addMoney(f64(args[0]), f64(args[1]), decimals), decimals);
    case 'subtract': return module.toMinorUnits(module.subMoney(f64(args[0]), f64(args[1]), decimals), decimals);
    case 'sum': {
      const sum = module.sumMoney
        ? module.sumMoney(args.map(f64), decimals)
        : args.reduce((acc, v) => module.addMoney(acc, f64(v), decimals), 0);
      return module.toMinorUnits(sum, decimals);
    }
    case 'round': return module.toMinorUnits(module.roundMoney(args[0], decimals), decimals);
    case 'multiply':
    case 'fx': return module.toMinorUnits(module.mulMoney(args[0], args[1], decimals), decimals);
    case 'divide': return module.toMinorUnits(module.divMoney(args[0], args[1], decimals), decimals);
    default: throw new Error('Unrecognized original-contract operation ' + vector.operation);
  }
}

test('ACC-002: independent declared exact-decimal vectors match both authoritative Web and client money functions', () => {
  assert.equal(vectors.rounding, 'HALF_UP_TIES_AWAY_FROM_ZERO');
  for (const [path, module] of [['WEB_SERVER_SQLITE_MATH', server], ['WEB_CLIENT_MATH', client]]) {
    for (const vector of vectors.vectors) {
      const actual = execute(module, vector);
      record(path, vector.id, vector.expected_minor, actual);
      assert.equal(String(actual), vector.expected_minor, path + ':' + vector.id);
    }
  }
});

test('ACC-002: no unsafe 2dp minor-unit overflow or lossy major-unit roundtrip', () => {
  for (const [name, math] of [['server', server], ['client', client]]) {
    assert.equal(math.toMinorUnits('90071992547409.91'), Number.MAX_SAFE_INTEGER);
    assert.equal(math.toMinorUnits('-90071992547409.91'), -Number.MAX_SAFE_INTEGER);
    for (const value of ['90071992547409.92','-90071992547409.92']) {
      assert.throws(() => math.toMinorUnits(value), RangeError, name);
    }
    assert.throws(() => math.roundMoney('90071992547409.91'), RangeError, name);
    assert.throws(() => math.fromMinorUnits(Number.MAX_SAFE_INTEGER), RangeError, name);
    assert.throws(() => math.toMinorUnits('1,23'), TypeError, name);
  }
});

test('ACC-002: JSON backup inspection and native bridge response reject raw numeric precision loss, preserving exact string', () => {
  const original = '{"format":"nasqo-pro-erp-backup","version":2,"workspace":{"companyName":"Synthetic"},"accounts":[{"name":"TEST","openingBalance":12.5}],"warehouses":[],"ledger":[]}';
  const inspect = raw => inspectBackupBytes(new TextEncoder().encode(raw), 'synthetic.json');
  assert.equal(inspect(original).kind, 'json');
  for (const token of ['90071992547409.91','0.10000000000000001']) {
    const lossy = original.replace('"openingBalance":12.5', '"openingBalance":' + token);
    assert.equal(inspect(lossy).kind, 'invalid-json', token);
    assert.throws(() => parseFinancialJson(lossy), undefined, token);
  }
  const exact = '0.123456789';
  const encoded = JSON.stringify({ protocolVersion: HYBRID_PROTOCOL_VERSION, kind: 'response', requestId:'acc002-synth', ok:true, data: { amount: exact } });
  const valid = validateHybridInboundMessage(encoded);
  assert.equal(valid.valid, true);
  assert.equal(valid.value.data.amount, exact);
  const invalid = validateHybridInboundMessage(encoded.replace('"'+exact+'"', '0.10000000000000001'));
  assert.equal(invalid.valid, false);
  observations.bridge.push({ action:'response numeric precision', exact_historical_string:exact, accepted_string:valid.valid, rejected_lossy_number:!invalid.valid, native_device_executed:false });
});

test('ACC-002: actual legacy imports and JSON restore preserve high-precision historical SQL rows, currencies and restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-acc002-oracle-'));
  const dbFile = join(dir, 'synthetic.sqlite');
  const ws = 'qa-acc002-exact';
  t.after(() => { closeSqliteDb(); rmSync(dir, {recursive:true, force:true}); });
  let db = getSqliteDb(dbFile);
  ensureEmptyWorkspace(db, ws);
  const account = {
    id:'qa-acc002-account', codeNumber:1, name:'QA Historical', category:'clients',
    currency:'ريال', creditLimit:'0.123456789', openingBalance:'12.3456'
  };
  const warehouse = {id:'qa-acc002-wh',codeNumber:1,name:'QA warehouse',isDefault:true};
  const item = {id:'qa-acc002-item',warehouseId:warehouse.id,name:'QA historical cost',
    unit:'حبة',quantity:'2.5',avgCost:'0.123456789',sellingPrice:'12.5'};
  mergeLegacyMasterRows(db, ws, {accounts:[account], warehouses:[warehouse], inventory:[item]});
  postLegacyEntryRows(db, ws, {entries:[{
    id:'qa-acc002-entry',accountId:account.id,accountName:account.name,
    kind:'voucher',payment:'balance',direction:'debit',amount:'12.3456',exchangeRate:'0.00001',
    entryDate:'2026-11-01',entryNumber:1,createdAtMs:123456789
  }]});
  const read = () => ({
    account:db.prepare('SELECT opening_balance,credit_limit FROM accounts WHERE id=?').get(account.id),
    item:db.prepare('SELECT quantity,avg_cost FROM inventory_items WHERE id=?').get(item.id),
    journal:db.prepare('SELECT amount,exchange_rate FROM ledger_entries WHERE id=?').get('qa-acc002-entry')
  });
  const actual = read();
  assert.equal(String(actual.account.opening_balance), '12.3456');
  assert.equal(String(actual.account.credit_limit), '0.123456789');
  assert.equal(String(actual.item.quantity), '2.5');
  assert.equal(String(actual.item.avg_cost), '0.123456789');
  assert.equal(String(actual.journal.amount), '12.3456');
  assert.equal(String(actual.journal.exchange_rate), '0.00001');

  const before = captureWorkspaceSnapshot(db,ws);
  const backup = exportWorkspaceJsonBackup(db, ws);
  restoreUnifiedJsonBundle(db, ws, backup);
  assert.deepEqual(captureWorkspaceSnapshot(db,ws), before);

  // A checksum-valid but precision-invalid snapshot must fail atomically.
  const bad = structuredClone(backup);
  const tables = structuredClone(bad.sqliteSnapshot.tables);
  const historical = tables.accounts.find(x=>x.id===account.id);
  assert.ok(historical);
  historical.credit_limit = '90071992547409.91';
  bad.sqliteSnapshot = snapshotFromTables(tables);
  assert.throws(() => restoreUnifiedJsonBundle(db, ws, bad));
  assert.deepEqual(captureWorkspaceSnapshot(db,ws), before);

  closeSqliteDb();
  db = getSqliteDb(dbFile);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.deepEqual(captureWorkspaceSnapshot(db,ws),before);
  observations.historical_sqlite = {
    before_sha256:before.sha256, after_restart_sha256:captureWorkspaceSnapshot(db,ws).sha256,
    expected_exact: {opening_balance:'12.3456',credit_limit:'0.123456789',avg_cost:'0.123456789',exchange_rate:'0.00001'},
    actual_sqlite:actual, restore_equivalent:true, altered_checksum_valid_restore_rejected:true, persisted_after_restart:true,
    storage_format:'SQLite REAL / integer minor units where applicable',fixture:'synthetic'
  };
});

test('ACC-002: emit auditable original-operation observations for independent Python Decimal comparison', () => {
  assert.equal(observations.cases.length, vectors.vectors.length*2);
  assert.ok(observations.historical_sqlite);
  const out = process.env.NASQO_ACC002_WEB_RESULT;
  if (out) {
    mkdirSync(dirname(out),{recursive:true});
    writeFileSync(out,JSON.stringify(observations,null,2)+'\n');
  }
});
