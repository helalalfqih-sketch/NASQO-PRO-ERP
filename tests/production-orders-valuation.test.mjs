import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, insertInventoryItemRow, insertLedgerEntryRow,
  loadErpDataRows, setWorkspaceClosedUntilDate, upsertAccountRow, upsertWarehouseRow, workspaceBusinessDate,
} from '../server/sqliteDb.ts';
import { executeErpAction } from '../server/erpActions.ts';
import { saveErpRecords } from '../server/erpRecords.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';
import { ErpValidationError, erpRows } from '../src/erpRecordRules.ts';

const w = 'qa-production', currency = 'ريال', unit = 'حبة';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-orders-'));
  const path = join(dir, 'qa.sqlite');
  t.after(() => { closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  const db = () => getSqliteDb(path);
  ensureEmptyWorkspace(db(), w);
  const today = workspaceBusinessDate(db(), w);
  const wh = upsertWarehouseRow(db(), w, { name: 'QA shop', isDefault: true });
  const create = name => insertInventoryItemRow(db(), w, { name, unit, quantity: 0, avgCost: 0, warehouseId: wh.id });
  const raw = create('Raw'), finished = create('Finished');
  const vendor = upsertAccountRow(db(), w, { name: 'QA supplier', category: 'purchases', currency });
  insertLedgerEntryRow(db(), w, {
    accountId: vendor.id, accountName: vendor.name, kind: 'invoice', direction: 'credit', payment: 'credit',
    currency, exchangeRate: 1, entryDate: today, amount: 51, warehouseId: wh.id, invoiceContent: 'items',
    lines: [{ inventoryItemId: raw.id, itemName: raw.name, unit, quantity: 12, price: 4.25, total: 51 }],
  });
  const component = { inventoryItemId: raw.id, itemName: raw.name, unit, quantityPerUnit: 2 };
  const recipe = { id: 'qa-bom', name: 'Recipe', finishedItemId: finished.id, finishedItemName: finished.name,
    finishedUnit: unit, components: [component] };
  const order = { id: 'qa-order', orderNumber: 'QA-1', bomId: recipe.id, bomName: recipe.name,
    finishedItemId: finished.id, finishedItemName: finished.name, quantityToProduce: 3,
    warehouseId: wh.id, status: 'planned', createdDate: today };
  for (const [collection, record] of [['boms', recipe], ['productionOrders', order]]) {
    saveErpRecords(db(), w, [{ collection, record, operation: 'create', expectedRevision: 0 }]);
  }
  const snap = () => captureWorkspaceSnapshot(db(), w).sha256;
  const action = () => executeErpAction(db(), w, { action: 'completeProduction', id: order.id,
    expectedRevision: erpRows(loadErpDataRows(db(), w), 'productionOrders')[0]._revision });
  const check = () => {
    assert.deepEqual(db().prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db().prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  };
  const stock = id => Object.values(db().prepare(
    'SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE id=?').get(id));
  const reject = re => {
    const before = snap();
    assert.throws(action, re);
    assert.equal(snap(), before);
    check();
  };
  const components = lines => db().prepare('UPDATE erp_boms SET components_json=? WHERE workspace_id=?')
    .run(JSON.stringify(lines), w);
  return { db, snap, action, raw, finished, create, stock, check, today, reject, components, component };
}

test('production transfers carrying value without changing inventory GL, then replays after close and reopen', t => {
  const { db, snap, action, raw, finished, stock, check, today } = fixture(t);
  action();
  assert.deepEqual(stock(raw.id), [6, 4.25, 2550]);
  assert.deepEqual(stock(finished.id), [3, 8.5, 2550]);
  assert.equal(db().prepare("SELECT SUM(l.debit_minor-l.credit_minor) v FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id WHERE a.system_posting_role='inventory'").get().v, 5100);
  assert.equal(db().prepare('SELECT COUNT(*) n FROM journal_entries').get().n, 1);
  assert.equal(db().prepare('SELECT completed_date FROM erp_production_orders').get().completed_date, today);
  setWorkspaceClosedUntilDate(db(), w, today);
  const saved = snap();
  closeSqliteDb();
  action();
  assert.equal(snap(), saved);
  check();
});

test('inclusive close rejects completion and leaves the order available after reopening', t => {
  const { db, reject, action, today, stock, finished } = fixture(t);
  setWorkspaceClosedUntilDate(db(), w, today);
  closeSqliteDb();
  reject(/فترة مالية/);
  setWorkspaceClosedUntilDate(db(), w, null);
  action();
  assert.deepEqual(stock(finished.id), [3, 8.5, 2550]);
});

test('failure after both inventory writes rolls back order, values and audit before retry', t => {
  const { db, reject, action, stock, raw, finished } = fixture(t);
  db().exec("CREATE TEMP TRIGGER interrupt BEFORE UPDATE ON erp_production_orders BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  reject(/synthetic failure/);
  db().exec('DROP TRIGGER interrupt');
  action();
  assert.deepEqual(stock(raw.id), [6, 4.25, 2550]);
  assert.deepEqual(stock(finished.id), [3, 8.5, 2550]);
});

test('partial and final issues use exact minor units and preserve existing finished and historical values', t => {
  const { db, action, stock, raw, finished, create, components, component, check } = fixture(t);
  const other = create('Historical');
  // Historical rows can lack valuation_minor. A half-cent tie must leave the remainder in raw stock.
  db().prepare('UPDATE inventory_items SET quantity=0.3, avg_cost=3.3666666666667 WHERE id=?').run(other.id);
  db().prepare('UPDATE inventory_items SET quantity=1, avg_cost=2.34, valuation_minor=234 WHERE id=?').run(finished.id);
  db().prepare('UPDATE inventory_items SET avg_cost=4.2491666666667, valuation_minor=5099 WHERE id=?').run(raw.id);
  components([component, { ...component, inventoryItemId: other.id, itemName: other.name, quantityPerUnit: 0.1 }]);
  action();
  assert.deepEqual(stock(raw.id), [6, 2549 / 600, 2549]);
  assert.deepEqual(stock(other.id), [0, 0, 0]);
  assert.deepEqual(stock(finished.id), [4, 2885 / 400, 2885]);
  check();
});

test('reject damaged recipes, missing components and cross-workspace references before posting', t => {
  const { db, reject, components, component, finished } = fixture(t);
  ensureEmptyWorkspace(db(), 'other');
  const other = insertInventoryItemRow(db(), 'other', { name: 'Foreign', unit, quantity: 0 });
  for (const lines of [[], [component, component], [{ ...component, inventoryItemId: 'missing' }],
    [{ ...component, inventoryItemId: other.id }], [{ ...component, inventoryItemId: finished.id }],
    [{ ...component, quantityPerUnit: 0.00001 }], [{ ...component, quantityPerUnit: 5 }],
    [{ ...component, unit: 'package' }]]) {
    components(lines);
    reject(ErpValidationError);
  }
  components([component]);
  db().prepare("UPDATE erp_boms SET finished_item_id='missing' WHERE workspace_id=?").run(w);
  reject(ErpValidationError);
  db().prepare('DELETE FROM erp_boms WHERE workspace_id=?').run(w);
  reject(ErpValidationError);
});

test('reject currency mismatch, invalid carrying values, overflow and unverified stock atomically', t => {
  const { db, reject, raw } = fixture(t);
  for (const [field, value, reset] of [['currency_code','دولار',currency],['quantity_unverified',1,0],['bstate',0,1],
    ['valuation_minor',-1,5100],['avg_cost',1e19,4.25],['avg_cost',-1,4.25]]) {
    const update = db().prepare('UPDATE inventory_items SET '+field+'=? WHERE id=?');
    update.run(value,raw.id);
    reject(ErpValidationError);
    update.run(reset,raw.id);
  }
});
