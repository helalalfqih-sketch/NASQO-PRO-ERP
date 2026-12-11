import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {getSqliteDb,closeSqliteDb,ensureEmptyWorkspace,upsertWarehouseRow,exportWorkspaceJsonBackup,
  restoreUnifiedJsonBundle,reverseLedgerEntryRow} from '../server/sqliteDb.ts';
import {snapshotFromTables} from '../server/workspaceSnapshot.ts';

const ws='qa-prev', seeded=process.env.PR15_TMP;
assert.ok(seeded);
const original=JSON.parse(fs.readFileSync(path.join(seeded,'previous.json'),'utf8'));
const ids=JSON.parse(fs.readFileSync(path.join(seeded,'keys.json'),'utf8'));

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pr15-history-'));
  const file=path.join(dir,'migrated.db');
  fs.copyFileSync(path.join(seeded,'previous.db'),file);
  t.after(()=>{closeSqliteDb();fs.rmSync(dir,{recursive:true,force:true});});
  return {db:getSqliteDb(file),file};
}

function assertHistoricalRows(db) {
  const current=structuredClone(exportWorkspaceJsonBackup(db,ws).sqliteSnapshot.tables);
  for(const row of current.inventory_items) {assert.equal(row.valuation_minor,null);delete row.valuation_minor;}
  for(const row of current.invoice_lines) {assert.equal(row.posted_cost_minor,null);delete row.posted_cost_minor;}
  assert.deepEqual(JSON.parse(JSON.stringify(current)),original.sqliteSnapshot.tables);
  assert.equal(db.prepare('SELECT avg_cost FROM inventory_items WHERE id=?').get(ids.precise).avg_cost,1.234567);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
}

test('Upgrade: populated baseline tables and high precision survive migration and reopen',t=>{
  const {db,file}=fixture(t);
  assertHistoricalRows(db);
  closeSqliteDb();
  assertHistoricalRows(getSqliteDb(file));
  t.diagnostic(JSON.stringify({tables:Object.keys(original.sqliteSnapshot.tables).length,avgCost:1.234567}));
});

test('Compatibility: pre-PR table-format backup is accepted with original rows',t=>{
  const {db}=fixture(t);
  restoreUnifiedJsonBundle(db,ws,original);
  assertHistoricalRows(db);
});

test('Historical sale: reverse at its original posted cost after migration',t=>{
  const {db}=fixture(t);
  const cost=db.prepare("SELECT SUM(l.debit_minor) AS n FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id WHERE a.system_posting_role='cost'").get().n;
  assert.equal(cost,1000);
  const result=reverseLedgerEntryRow(db,ws,'historic-sale',{reversalDate:'2024-03-02'});
  assert.equal(result.reversal.postingStatus,'posted');
  const stock=db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?').get(ids.item);
  t.diagnostic(JSON.stringify({postedCostMinor:cost,expectedOpeningMinor:2000,afterReversal:stock}));
  assert.equal(stock.quantity,2);
  assert.equal(stock.valuation_minor,2000);
});

for (const [table,column,value] of [
  ['inventory_items','valuation_minor',-1],
  ['invoice_lines','posted_cost_minor',1.5],
  ['inventory_items','valuation_minor',Number.MAX_SAFE_INTEGER+1],
]) test('Invalid minor units reject without replacement: '+column+' = '+value,t=>{
  const {db}=fixture(t);
  const tables=structuredClone(exportWorkspaceJsonBackup(db,ws).sqliteSnapshot.tables);
  tables[table][0][column]=value;
  const archive={...original,sqliteSnapshot:snapshotFromTables(tables)};
  const marker=upsertWarehouseRow(db,ws,{name:'destination-only-marker'});
  const before=exportWorkspaceJsonBackup(db,ws).sqliteSnapshot;
  let refused=false;
  try { restoreUnifiedJsonBundle(db,ws,archive); } catch { refused=true; }
  const markerPresent=!!db.prepare('SELECT id FROM warehouses WHERE id=?').get(marker.id);
  t.diagnostic(JSON.stringify({table,column,value,refused,markerPresent}));
  assert.ok(refused && markerPresent, 'Invalid financial backup replaced a populated destination');
  assert.deepEqual(exportWorkspaceJsonBackup(db,ws).sqliteSnapshot,before);
});
