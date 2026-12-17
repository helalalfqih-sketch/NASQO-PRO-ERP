// Isolated backend only. Run from either source checkout with the same harness.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
function verifySource() {
  execFileSync('git',['diff','--exit-code','HEAD','--','server','src']);
  return execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
}
const head = verifySource();
const moduleAt = file => import(pathToFileURL(path.join(root, 'server', file)).href);
const { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, DEFAULT_WORKSPACE_ID: ws } = await moduleAt('sqliteDb.ts');
const { readJournalProjections, getTrialBalanceReport } = await moduleAt('financialReports.ts');
const n = Number(process.argv[2]);
assert.ok([10000, 50000, 100000].includes(n));
const temp = mkdtempSync(path.join(os.tmpdir(), 'nasqo-journal-'));
const file = path.join(temp, 'fixture.sqlite');
const timestamp = '2026-01-01T00:00:00.000Z';
const expected = [0, 0];
function seed(db) {
  ensureEmptyWorkspace(db, ws);
  db.exec('BEGIN');
  const account = db.prepare('INSERT INTO accounts (id,workspace_id,code_number,name,category,currency,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
  for (let i=0; i<4; ++i) account.run('a'+i, ws, i+1, 'حساب '+i, 'shop', i<2?'ريال':'دولار', timestamp, timestamp);
  const header = db.prepare(`INSERT INTO journal_entries
    (id,workspace_id,entry_number,entry_date,description,currency,exchange_rate,total_debit_minor,total_credit_minor,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const leg = db.prepare(`INSERT INTO journal_entry_lines
    (workspace_id,journal_id,account_id,account_name,debit_minor,credit_minor,description) VALUES (?,?,?,?,?,?,?)`);
  for (let i=0; i<n; ++i) {
    const fx = Number(i%5 === 0), minor = 111 + i%103, id = 'j'+i;
    expected[fx] += minor;
    header.run(id, ws, i+1, '2026-01-'+String(1+i%28).padStart(2,'0'), 'قيد '+i, fx?'دولار':'ريال', fx?0.00001:1, minor, minor, timestamp);
    for (let k=0; k<2; ++k) {
      const idx = 2*fx+k;
      leg.run(ws, id, 'a'+idx, 'حساب '+idx, k?0:minor, k?minor:0, 'بند '+i);
    }
  }
  db.exec('COMMIT');
}
function hash(rows) {
  const h = createHash('sha256');
  for (const row of rows) h.update(JSON.stringify(row)).update('\n');
  return h.digest('hex');
}
function check(db) {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  return ['accounts','journal_entries','journal_entry_lines'].map(table =>
    hash(db.prepare('SELECT * FROM '+table+' WHERE workspace_id=? ORDER BY id').iterate(ws)));
}
function measure(fn, runs, verify) {
  const raw = [];
  let value;
  for (let i=0; i<=runs; i++) {
    value = undefined;
    const start = performance.now();
    value = fn();
    raw.push(+(performance.now()-start).toFixed(3));
    verify(value);
  }
  const warm = raw.slice(1).sort((a,b)=>a-b);
  return { coldMs:raw[0], samplesMs:raw.slice(1), medianMs:warm[(runs-1)/2],
    p95Ms:warm[Math.ceil(runs*.95)-1], peakRssKiB:process.resourceUsage().maxRSS,
    sha256:hash(Array.isArray(value)?value:[value]) };
}
try {
  const db = getSqliteDb(file);
  seed(db);
  const dataset = check(db);
  const plans = [];
  const prepare = db.prepare.bind(db);
  db.prepare = sql => {
    if (plans.length < 2) {
      const args = sql.includes('source_ledger_id') ? [ws,1] : [ws];
      plans.push({sql, plan:prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(r=>r.detail)});
    }
    return prepare(sql);
  };
  const start = prepare('SELECT total_changes() AS n');
  const before = start.get().n;
  plans.length = 0;
  const projection = measure(()=>readJournalProjections(db, ws, true), 9, rows=>assert.equal(rows.length,n));
  db.prepare = prepare;
  const trial = measure(()=>getTrialBalanceReport(db,ws,{currency:'ريال'}),5,r=>{
    assert.equal(r.totalDebitTurnover,expected[0]/100);
    assert.equal(r.totalCreditTurnover,expected[0]/100);
    assert.equal(r.netDifference,0);
  });
  const dollar = getTrialBalanceReport(db,ws,{currency:'دولار'});
  assert.equal(dollar.totalDebitTurnover,expected[1]/100);
  assert.equal(dollar.totalCreditTurnover,expected[1]/100);
  assert.equal(dollar.netDifference,0);
  assert.equal(start.get().n,before);
  closeSqliteDb();
  const reopened = getSqliteDb(file);
  assert.deepEqual(check(reopened),dataset);
  assert.equal(hash(readJournalProjections(reopened,ws)),projection.sha256);
  assert.equal(verifySource(),head);
  console.log(JSON.stringify({mode:'backend-node-sqlite', n, head,
    cpu:os.cpus()[0].model, os:os.platform()+' '+os.release(), node:process.version, sqlite:process.versions.sqlite,
    dataset, expectedDebitMinor:{YER:expected[0], USD:expected[1]}, projection, trial, plans,
    writes:0, reopened:true, integrity:'ok', foreignKeyErrors:0, peakRssKiB:process.resourceUsage().maxRSS}));
} finally {
  closeSqliteDb();
  rmSync(temp,{recursive:true,force:true});
}
