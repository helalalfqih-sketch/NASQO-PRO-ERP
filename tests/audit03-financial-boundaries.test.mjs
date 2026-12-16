import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, sql } from './audit03-fixture.mjs';

function reopenUnchanged(f, original) {
  f.restart();
  assert.equal(f.snapshot(), original);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
}

function rejected(f, operation) {
  const before = f.snapshot();
  assert.throws(operation, sql.SqliteValidationError);
  reopenUnchanged(f, before);
}

function stock(f) {
  return Object.values(f.db.prepare('SELECT quantity, valuation_minor FROM inventory_items WHERE workspace_id=? AND id=?')
    .get(f.workspace, f.item.id));
}

function balance(f, role) {
  return f.db.prepare(`SELECT sum(l.debit_minor-l.credit_minor) AS balance FROM journal_entry_lines l
    JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE a.workspace_id=? AND a.system_posting_role=?`).get(f.workspace, role).balance;
}

test('INV-001 whole stock ticks use the exact four-place decimal, even at the binary half-tick boundary', () => {
  assert.equal(sql.stockQtyTicks(400000000000.0004), 4000000000000004n);
  assert.equal(sql.stockQtyTicks(0.0001), 1n);
  for (const invalid of [0.00001, -0.00001, 1e12, NaN]) {
    assert.throws(() => sql.stockQtyTicks(invalid), sql.SqliteValidationError);
  }
});

test('INV-001 count increase at unchanged WAC values 9/6 of 101 minor as 152, with a durable 51 minor gain', t => {
  const f = fixture(t);
  f.post('credit', 5, 0.17, undefined, {amount: 0.85});
  f.post('credit', 1, 0.16);
  assert.deepEqual(stock(f), [6, 101]);
  const item = sql.listWorkspaceInventoryRows(f.db, f.workspace).find(row => row.id === f.item.id);
  const increase = [{ item, quantity: 9 }];
  sql.batchUpdateInventoryItemRows(f.db, f.workspace, increase);
  assert.deepEqual(stock(f), [9, 152]);
  assert.equal(balance(f, 'inventory'), 152);
  assert.equal(balance(f, 'stockVariance'), -51);
  const saved = f.snapshot();
  reopenUnchanged(f, saved);
  sql.batchUpdateInventoryItemRows(f.db, f.workspace, increase);
  assert.equal(f.snapshot(), saved);
  f.post('debit', 9, 1, sql.workspaceBusinessDate(f.db, f.workspace));
  assert.deepEqual(stock(f), [0, 0]);
  assert.equal(balance(f, 'inventory'), 0);
  assert.equal(balance(f, 'cost'), 152);
  reopenUnchanged(f, f.snapshot());
});

for (const direction of ['credit', 'debit']) {
  test('INV-001 refuses to overwrite contradictory book value on ' + direction, t => {
    const f = fixture(t);
    f.post('credit', 10, 100);
    f.db.prepare('UPDATE inventory_items SET valuation_minor=90000 WHERE workspace_id=? AND id=?').run(f.workspace, f.item.id);
    rejected(f, () => f.post(direction, 1, 125));
    assert.deepEqual(stock(f), [10, 90000]);
  });
}

const hugeRate = Number.MAX_SAFE_INTEGER + 1;
const unknown = 'عملة غير معرّفة (99)';
function journal(f, extra) {
  return sql.insertJournalEntryRow(f.db, f.workspace, {
    entryDate: '2026-11-01', currency: f.currency,
    lines: [{accountId:f.customer.id, debit:1}, {accountId:f.vendor.id, credit:1}], ...extra,
  });
}

for (const [name, invalid] of [
  ['unsafe master FX', f => sql.upsertCurrencyRow(f.db, f.workspace, {name: 'FX', ratePrimary: hugeRate})],
  ['explicit null master FX', f => sql.upsertCurrencyRow(f.db, f.workspace, {name: 'FX', rateSecondary: null})],
  ['unresolved master currency', f => sql.upsertCurrencyRow(f.db, f.workspace, {name: unknown})],
  ['unresolved account currency', f => sql.upsertAccountRow(f.db, f.workspace, {name: 'Archived', currency: unknown})],
  ['unresolved inventory currency', f => sql.createInventoryItemRow(f.db, f.workspace, {name: 'Archived', currencyCode: unknown})],
  ['overflowing combined unit factor', f => sql.createInventoryItemRow(f.db, f.workspace,
    {name: 'Huge', unit2:'case', count2:100000000, unit3:'pallet', count3:100000000})],
  ['unsafe journal FX', f => journal(f, {exchangeRate: hugeRate})],
  ['empty journal currency', f => journal(f, {currency: ''})],
  ['misspelled journal status', f => journal(f, {postingStatus: 'draft '})],
  ...[
    ['unsafe invoice FX', {exchangeRate: hugeRate}],
    ['invalid invoice currency', {currency: null}],
    ['empty invoice currency', {currency: '  '}],
    ['invalid register', {cashboxId: '1', payment:'cash'}],
    ['misspelled invoice status', {postingStatus:'draft '}],
    ['invalid payment', {payment:'unknown'}],
    ['invalid direction', {direction:'unknown'}],
    ['invalid kind', {kind:'invalid'}],
    ['invalid lines collection', {lines: {}}],
    ['invalid line row', {lines: [null]}],
  ].map(([name, fields]) => [name, f => f.post('credit', 1, 1, undefined, fields)]),
  ['coerced unit number', f => f.post('credit', 1, 1, undefined, {lines:[
    {inventoryItemId: f.item.id, itemName: f.item.name, unitNum: true, quantity: 1, price: 1},
  ]})],
]) {
  test('ACC-001 rejects ' + name + ' without allocating a number or mutating after reopen', t => {
    const f = fixture(t);
    rejected(f, () => invalid(f));
  });
}

for (const [field, value] of [['amount', 10.001], ['paid_amount', 1.001], ['exchange_rate', hugeRate]]) {
  test('ACC-002 refuses inexact stored draft ' + field + ' before stock, GL and payment writes', t => {
    const f = fixture(t);
    const draft = f.post('credit', 1, 10, undefined, {postingStatus:'draft', paidAmount:1});
    f.db.prepare('UPDATE ledger_entries SET ' + field + '=? WHERE workspace_id=? AND id=?').run(value, f.workspace, draft.id);
    rejected(f, () => sql.postDraftLedgerEntryRow(f.db, f.workspace, draft.id));
  });
}

test('JOURNAL-001 rejects a generated settlement with a balanced but unrelated party before reversing the invoice', t => {
  const f = fixture(t);
  f.post('credit', 2, 100);
  const sale = f.post('debit', 1, 155, '2026-11-02', {paidAmount:20});
  const changed = f.db.prepare(`UPDATE journal_entry_lines SET account_id=?
    WHERE journal_id=(SELECT id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?) AND account_id=?`)
    .run(f.vendor.id, f.workspace, 'ppv:' + sale.id, f.customer.id);
  assert.equal(changed.changes, 1);
  rejected(f, () => sql.reverseLedgerEntryRow(f.db, f.workspace, sale.id, {reversalDate:'2026-11-03'}));
});

test('JOURNAL-001 foreign partial payment and reversal retain original FX after master change, restore and reopen', t => {
  const f = fixture(t);
  const currency = 'دولار';
  const master = sql.upsertCurrencyRow(f.db, f.workspace, {name:currency, ratePrimary:3.75, rateSecondary:3.75});
  const account = sql.upsertAccountRow(f.db, f.workspace, {currency, name:'FX client', category:'clients'});
  const entry = sql.insertLedgerEntryRow(f.db, f.workspace, {
    id:'foreign-sale', accountId:account.id, accountName:account.name, kind:'invoice', direction:'debit',
    payment:'credit', currency, exchangeRate:3.75, amount:111, paidAmount:10, entryDate:'2026-11-02',
    invoiceContent:'free', taxAmount:11, lines:[{itemName:'Service', quantity:1, price:100, total:100}],
  });
  sql.upsertCurrencyRow(f.db, f.workspace, {id:master.id, name:currency, ratePrimary:4.2, rateSecondary:4.2});
  f.restart();
  sql.reverseLedgerEntryRow(f.db, f.workspace, entry.id, {reversalDate:'2026-11-03'});
  const json = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  sql.restoreUnifiedJsonBundle(f.db, f.workspace, json);
  reopenUnchanged(f, json.sqliteSnapshot.sha256);
  const legs = f.db.prepare(`SELECT j.exchange_rate, j.total_debit_minor, j.total_credit_minor, l.debit_minor, l.credit_minor
    FROM journal_entries j JOIN journal_entry_lines l ON l.journal_id=j.id AND l.workspace_id=j.workspace_id
    WHERE j.workspace_id=? AND j.currency=? AND l.account_id=? ORDER BY j.rowid`).all(f.workspace, currency, account.id);
  assert.deepEqual(legs.map(row => Object.values(row)), [
    [3.75,11100,11100,11100,0], [3.75,1000,1000,0,1000],
    [3.75,11100,11100,0,11100], [3.75,1000,1000,1000,0],
  ]);
});
