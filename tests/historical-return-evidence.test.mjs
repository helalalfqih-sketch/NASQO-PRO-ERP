import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeSqliteDb, ensureEmptyWorkspace, exportWorkspaceJsonBackup, getSqliteDb,
  insertInventoryItemRow, insertLedgerEntryRow, reverseLedgerEntryRow, upsertAccountRow, upsertWarehouseRow} from '../server/sqliteDb.ts';

const workspace = 'historical-cost-evidence';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'historical-return-'));
  const file = join(dir, 'test.sqlite');
  let db = getSqliteDb(file);
  t.after(() => { closeSqliteDb(); rmSync(dir, {recursive: true, force: true}); });
  ensureEmptyWorkspace(db, workspace);
  const account = name => upsertAccountRow(db, workspace, {name, category: 'clients', currency: 'ريال'});
  const buyer = account('Customer'), other = account('Other customer');
  const wh = upsertWarehouseRow(db, workspace, {name: 'Warehouse'});
  function item(name, cost) {
    return insertInventoryItemRow(db, workspace, {name, quantity: 8, avgCost: cost, warehouseId: wh.id, currencyCode: 'ريال'});
  }
  function post(id, mode, rows, extra = {}) {
    const lines = rows.map(([item, quantity]) => ({inventoryItemId: item.id, itemName: item.name,
      quantity, unit: 'حبة', price: 40, total: 40 * quantity}));
    return insertLedgerEntryRow(db, workspace, {id, idempotencyKey: id, entryDate: '2025-05-10',
      accountId: buyer.id, accountName: buyer.name, warehouseId: wh.id, currency: 'ريال', exchangeRate: 1,
      kind: mode === 'return' ? 'return' : 'invoice', direction: mode === 'sale' ? 'debit' : 'credit',
      payment: 'credit', invoiceContent: 'items', lines, amount: lines.reduce((sum, l) => sum + l.total, 0),
      ...(mode === 'return' ? {originalInvoiceId: 'sale', documentNumber: 'sale'} : {}), ...extra});
  }
  function reopen() {
    closeSqliteDb(); db = getSqliteDb(file);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  }
  const snapshot = () => exportWorkspaceJsonBackup(db, workspace).sqliteSnapshot;
  const perItem = id => Object.fromEntries(db.prepare(
    'SELECT inventory_item_id AS item, SUM(posted_cost_minor) AS cost FROM invoice_lines WHERE entry_id=? GROUP BY inventory_item_id',
  ).all(id).map(r => [r.item, r.cost]));
  const stock = item => db.prepare('SELECT quantity, valuation_minor FROM inventory_items WHERE id=?').get(item.id);
  return {get db() { return db; }, other, item, post, reopen, snapshot, perItem, stock};
}

test('recorded historical base-unit lines recover multi-item sale costs without saved conversion snapshots', t => {
  const f = fixture(t), a = f.item('A', 10), b = f.item('B', 30);
  f.post('sale', 'sale', [[a, 2], [b, 2]]);
  f.db.prepare("UPDATE invoice_lines SET posted_base_units=NULL, posted_cost_minor=NULL WHERE entry_id='sale'").run();
  f.post('purchase', 'buy', [[a, 2], [b, 1]]);
  f.reopen();
  f.post('return-a', 'return', [[a, 1], [b, 1]]);
  f.reopen();
  assert.deepEqual(f.perItem('return-a'), {[a.id]: 1000, [b.id]: 3000});
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM invoice_lines WHERE entry_id='sale' AND posted_base_units IS NULL AND posted_cost_minor IS NULL").get().n, 2);
});

test('a reconciled journal proves zero for several missing historical return costs', t => {
  const f = fixture(t), a = f.item('A', 0), b = f.item('B', 0), c = f.item('C', 7);
  f.post('sale', 'sale', [[a, 2], [b, 2], [c, 2]]);
  f.post('purchase', 'buy', [[a, 2], [b, 2]]);
  f.post('prior', 'return', [[a, 1], [b, 1], [c, 1]]);
  assert.deepEqual(f.perItem('prior'), {[a.id]: 0, [b.id]: 0, [c.id]: 700});
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='prior' AND inventory_item_id IN (?,?)").run(a.id, b.id);
  f.reopen();
  f.post('last', 'return', [[a, 1], [b, 1], [c, 1]]);
  f.reopen();
  assert.deepEqual(f.perItem('last'), {[a.id]: 0, [b.id]: 0, [c.id]: 700});
  assert.deepEqual(f.perItem('prior'), {[a.id]: null, [b.id]: null, [c.id]: 700});
});

test('a recorded native first-line item allocation leaves one provable residual across a multi-item return', t => {
  const f = fixture(t), a = f.item('A', 10), b = f.item('B', 30);
  f.post('sale', 'sale', [[a, 3], [b, 3]]);
  f.post('purchase', 'buy', [[a, 2], [b, 2]]);
  f.post('prior', 'return', [[a, 1], [a, 1], [b, 1]]);
  const older = f.db.prepare("SELECT id,posted_cost_minor FROM invoice_lines WHERE entry_id='prior' AND inventory_item_id=? ORDER BY id").all(a.id);
  assert.deepEqual(older.map(r => r.posted_cost_minor), [2000, 0]);
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='prior' AND (id=? OR inventory_item_id=?)").run(older[1].id, b.id);
  f.reopen();
  f.post('last', 'return', [[a, 1], [b, 2]]);
  f.reopen();
  assert.deepEqual(f.perItem('last'), {[a.id]: 1000, [b.id]: 6000});
  assert.deepEqual(f.perItem('prior'), {[a.id]: 2000, [b.id]: null});
});

for (const state of ['reversal pointer with wrong customer', 'unpaired reversal pointer', 'draft with a posted journal']) {
  test('historical consumption survives validation of a ' + state, t => {
    const f = fixture(t), a = f.item('A', 10);
    f.post('sale', 'sale', [[a, 1]]);
    f.post('prior', 'return', [[a, 1]]);
    if (state === 'reversal pointer with wrong customer') {
      f.db.prepare("UPDATE ledger_entries SET account_id=?, reversed_entry_id='sale' WHERE id='prior'").run(f.other.id);
    } else if (state === 'unpaired reversal pointer') {
      f.db.prepare("UPDATE ledger_entries SET reversed_entry_id='sale' WHERE id='prior'").run();
    } else {
      f.db.prepare("UPDATE ledger_entries SET account_id=?, posting_status='draft' WHERE id='prior'").run(f.other.id);
    }
    f.reopen();
    const before = f.snapshot();
    assert.throws(() => f.post('extra', 'return', [[a, 1]]));
    f.reopen();
    assert.deepEqual(f.snapshot(), before);
    assert.equal(f.stock(a).quantity, 8); assert.equal(f.stock(a).valuation_minor, 8000);
  });
}

test('an unposted draft consumes neither quantity nor cost from its source', t => {
  const f = fixture(t), a = f.item('A', 10);
  f.post('sale', 'sale', [[a, 1]]);
  f.post('draft', 'return', [[a, 1]], {postingStatus: 'draft'});
  f.reopen();
  f.post('first-posted', 'return', [[a, 1]]);
  f.reopen();
  assert.deepEqual(f.perItem('first-posted'), {[a.id]: 1000});
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE source_ledger_id='draft'").get().n, 0);
  const before = f.snapshot();
  assert.throws(() => f.post('excess', 'return', [[a, 1]]));
  f.reopen();
  assert.deepEqual(f.snapshot(), before);
});

test('an original zero-cost item bounds a second missing prior cost through the linked journal', t => {
  const f = fixture(t), free = f.item('Free', 0), paid = f.item('Paid', 11);
  f.post('sale', 'sale', [[free, 2], [paid, 2]]);
  f.post('purchase', 'buy', [[free, 2], [paid, 2]]);
  f.post('first', 'return', [[free, 1], [paid, 1]]);
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='first'").run();
  f.reopen();
  f.post('final', 'return', [[free, 1], [paid, 1]]);
  f.reopen();
  assert.deepEqual(f.perItem('final'), {[free.id]: 0, [paid.id]: 1100});
  assert.deepEqual(f.perItem('first'), {[free.id]: null, [paid.id]: null});
});

for (const mismatch of ['reversal stock', 'reversal journal account', 'reversal item cost', 'reversal amount']) {
  test('a real linked reversal with contradictory ' + mismatch + ' cannot release stock twice', t => {
    const f = fixture(t), a = f.item('Returned', 10), b = f.item('Different', 10);
    f.post('sale', 'sale', [[a, 1]]);
    f.post('first', 'return', [[a, 1]]);
    const reversal = reverseLedgerEntryRow(f.db, workspace, 'first', {reversalDate: '2025-05-11'}).reversal.id;
    if (mismatch === 'reversal stock') {
      f.db.prepare('UPDATE invoice_lines SET inventory_item_id=? WHERE entry_id=?').run(b.id, reversal);
    } else if (mismatch === 'reversal journal account') {
      f.db.prepare(`UPDATE journal_entry_lines SET account_id=? WHERE journal_id=(SELECT id FROM journal_entries
        WHERE workspace_id=? AND source_ledger_id=?) AND credit_minor=1000`).run(f.other.id, workspace, reversal);
    } else if (mismatch === 'reversal item cost') {
      f.db.prepare('UPDATE invoice_lines SET posted_cost_minor=999 WHERE entry_id=?').run(reversal);
    } else {
      f.db.prepare('UPDATE ledger_entries SET amount=amount+1 WHERE id=?').run(reversal);
    }
    f.reopen();
    const before = f.snapshot();
    assert.throws(() => f.post('unexpected', 'return', [[a, 1]]));
    f.reopen();
    assert.deepEqual(f.snapshot(), before);
  });
}
