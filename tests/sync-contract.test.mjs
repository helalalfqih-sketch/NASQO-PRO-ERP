import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validAccountCommand, validAccountPage, validCursor } from '../server/syncContract.ts';

const account = {
  id: 'test-account', name: 'Synthetic account', category: 'clients', phone: '', currency: 'sar',
  note: '', openingDirection: 'credit', creditLimit: 0, openingBalance: 0, isCashAccount: 0, codeNumber: 1,
};
const update = { id: account.id, before: account, after: { ...account, name: 'Edited', creditLimit: 125 } };
const createRow = {
  workspace_id: 'test', operation_id: 'create', server_revision: '1', operation_type: 'account.create', payload: account,
};
const editRow = { ...createRow, operation_id: 'edit', server_revision: '2', operation_type: 'account.update', payload: update };

test('sync accepts account cards and limited edits only, with no financial mutation or added fields', () => {
  assert.equal(validAccountCommand('account.create', account), true);
  assert.equal(validAccountCommand('account.update', update), true);
  for (const type of ['account.delete', 'journal.post', 'invoice.sale', 'stock.adjust', 'cashbox.save']) {
    assert.equal(validAccountCommand(type, account), false);
  }
  for (const overrides of [
    { openingBalance: 1 }, { codeNumber: 0 }, { name: ' ' }, { id: '' }, { creditLimit: -1 },
    { creditLimit: Infinity }, { ledger: [] }, { currency: 'invalid' }, { phone: '0'.repeat(33) },
  ]) assert.equal(validAccountCommand('account.create', { ...account, ...overrides }), false);
  for (const overrides of [
    { openingBalance: 1 }, { codeNumber: 2 }, { id: 'different' }, { currency: 'usd' },
    { category: 'sales' }, { isCashAccount: 1 }, { openingDirection: 'debit' },
  ]) assert.equal(validAccountCommand('account.update', { ...update, after: { ...update.after, ...overrides } }), false);
});

test('sync rejects mixed, duplicate, reordered, foreign and financially inconsistent pull pages atomically', () => {
  assert.ok(validAccountPage('test', '0', [createRow, editRow]));
  assert.ok(validAccountPage('test', '2', []));
  assert.ok(validAccountPage('test', '9007199254740992', [{ ...editRow, server_revision: '9007199254740993' }]));
  for (const cursor of ['01', '-1', '1000000000000000000', 0, null]) assert.equal(validCursor(cursor), false);
  for (const row of [
    { ...editRow, workspace_id: 'foreign' }, { ...editRow, operation_id: 'create' },
    { ...editRow, server_revision: '1' }, { ...editRow, server_revision: '3' },
    { ...editRow, payload: { ...update, ledger: [] } }, { ...editRow, operation_type: 'journal.post' },
  ]) assert.equal(validAccountPage('test', '0', [createRow, row]), false);
  assert.equal(validAccountPage('test', '0', [editRow, createRow]), false);
});
