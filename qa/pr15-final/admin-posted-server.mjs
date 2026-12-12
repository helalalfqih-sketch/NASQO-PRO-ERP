import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

assert.ok(process.env.QA_TARGET, 'Set QA_TARGET to the verified application checkout.');
const target = resolve(process.env.QA_TARGET);
const sqlite = await import(pathToFileURL(join(target, 'server/sqliteDb.ts')));
const { saveErpRecords } = await import(pathToFileURL(join(target, 'server/erpRecords.ts')));
const profile = JSON.parse(readFileSync(join(target, 'tests/fixtures/erp-crud.json'), 'utf8')).employees;

test('one authorized administrative deletion preserves all posted purchase rows across reopen', t => {
  const workspace = 'admin-history-test';
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-posted-admin-'));
  const file = join(dir, 'isolated.sqlite');
  let db = sqlite.getSqliteDb(file);
  t.after(() => { sqlite.closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  sqlite.ensureEmptyWorkspace(db, workspace);
  const supplier = sqlite.upsertAccountRow(db, workspace, {name:'QA supplier', category:'purchases', currency:'ريال'});
  const warehouse = sqlite.upsertWarehouseRow(db, workspace, {name:'QA warehouse'});
  const item = sqlite.insertInventoryItemRow(db, workspace, {name:'QA stock', unit:'حبة', warehouseId:warehouse.id, quantity:0, avgCost:0, currencyCode:'ريال'});
  const id = 'qa-admin-protected-purchase';
  sqlite.insertLedgerEntryRow(db, workspace, {id, idempotencyKey:id, entryDate:'2026-12-12',
    accountId:supplier.id, accountName:supplier.name, kind:'invoice', currency:'ريال', exchangeRate:1,
    warehouseId:warehouse.id, direction:'credit', payment:'credit', invoiceContent:'items', amount:10,
    lines:[{inventoryItemId:item.id, itemName:item.name, unit:'حبة', quantity:2, price:5, total:10}]});
  const tables = ['accounts','warehouses','inventory_items','ledger_entries','invoice_lines','journal_entries','journal_entry_lines'];
  const financialState = () => Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  const before = financialState();
  assert.ok(tables.every(table => before[table].length > 0));
  const journal = before.journal_entries.find(j => j.source_ledger_id === id);
  assert.deepEqual([journal.total_debit_minor, journal.total_credit_minor], [1000, 1000]);
  const bought = before.inventory_items.find(i => i.id === item.id);
  assert.deepEqual([bought.quantity, bought.valuation_minor], [2, 1000]);
  const ids = ['qa-employee-keep','qa-employee-delete'];
  saveErpRecords(db, workspace, ids.map(id => ({collection:'employees', record:{...profile,id,name:id}, operation:'create', expectedRevision:0})));
  const saved = sqlite.loadErpDataRows(db, workspace).employees;
  const change = {collection:'employees',operation:'delete',record:{id:ids[1]},expectedRevision:saved.find(row=>row.id===ids[1])._revision};
  assert.throws(() => saveErpRecords(db, workspace, [{...change,expectedRevision:'stale'}]));
  assert.deepEqual(sqlite.loadErpDataRows(db, workspace).employees, saved);
  assert.deepEqual(financialState(), before);
  saveErpRecords(db, workspace, [change]);
  sqlite.closeSqliteDb(); db = sqlite.getSqliteDb(file);
  assert.deepEqual(sqlite.loadErpDataRows(db, workspace).employees, saved.filter(row=>row.id===ids[0]));
  assert.deepEqual(financialState(), before);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  t.diagnostic(JSON.stringify({tableRows:Object.fromEntries(tables.map(t=>[t,before[t].length])),quantity:2,valuationMinor:1000,debitMinor:1000,creditMinor:1000,survivors:1}));
});
