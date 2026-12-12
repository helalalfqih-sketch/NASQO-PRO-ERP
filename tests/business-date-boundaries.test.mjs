import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateInvoicePosting } from '../server/smartproInvoice.ts';
import { validateStockTransfer } from '../server/smartproTransfer.ts';
import { validateVoucher } from '../server/smartproVoucher.ts';
import { businessDateRange } from "../src/utils/businessDate.ts";
import { computeSalesTrend7Days, computeWorkspaceNotifications } from "../src/accounting.ts";
import { formatExpiryStatus } from "../src/utils/itemMovementSummary.ts";
import { businessToday, defaultBusinessProfile } from '../src/utils/businessSetup.ts';
import {
  closeSqliteDb, DEFAULT_WORKSPACE_ID as w, ensureEmptyWorkspace, getFullWorkspaceBundle, getSqliteDb,
  insertJournalEntryRow, insertLedgerEntryRow, reverseLedgerEntryRow, reverseJournalEntryRow,
  setWorkspaceClosedUntilDate, updateLedgerEntryRow, upsertAccountRow,
} from '../server/sqliteDb.ts';

test('TIME-001: the fallback calendar turns at midnight in Aden, including the leap day', () => {
  for (const [instant, expected] of [
    ['2024-02-28T20:00:00Z', '2024-02-28'],
    ['2024-02-28T20:59:59.999Z', '2024-02-28'],
    ['2024-02-28T21:00:00Z', '2024-02-29'],
    ['2024-02-28T22:00:00Z', '2024-02-29'],
    ['2024-02-28T23:59:59.999Z', '2024-02-29'],
    ['2024-02-29T00:00:00Z', '2024-02-29'],
    ['2024-02-29T21:00:00Z', '2024-03-01'],
    ['2026-12-31T21:00:00Z', '2027-01-01'],
  ]) {
    assert.equal(businessToday(undefined, new Date(instant)), expected, instant);
    assert.equal(businessToday('Asia/Aden', new Date(instant)), expected, instant);
  }
  assert.equal(businessToday('UTC', new Date('2026-12-31T23:30:00Z')), '2026-12-31');
  assert.equal(businessToday('America/New_York', new Date('2027-01-01T01:00:00Z')), '2026-12-31');
});

test('TIME-001: implicit postings and reversals honor the fiscal boundary and preserve explicit dates', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nasqo-business-date-'));
  const file = join(directory, 'fixture.sqlite');
  t.after(() => { closeSqliteDb(); rmSync(directory, { recursive: true, force: true }); });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T20:59:59.999Z') });
  const db = getSqliteDb(file);
  ensureEmptyWorkspace(db, w);
  const account = upsertAccountRow(db, w, { name: 'QA client', category: 'clients', currency: 'ريال' });
  const other = upsertAccountRow(db, w, { name: 'QA shop', category: 'shop', currency: 'ريال' });
  const payload = { accountId: account.id, accountName: account.name, kind: 'voucher', direction: 'debit',
    payment: 'balance', amount: 400, currency: 'ريال', exchangeRate: 1 };
  const original = insertLedgerEntryRow(db, w, payload);
  assert.equal(original.entryDate, '2026-12-31');
  const journal = insertJournalEntryRow(db, w, {
    entryDate: '2026-12-30', currency: 'ريال', exchangeRate: 1,
    lines: [{ accountId: account.id, debit: 400 }, { accountId: other.id, credit: 400 }],
  });
  setWorkspaceClosedUntilDate(db, w, '2026-12-31');
  const ledger = () => insertLedgerEntryRow(db, w, payload);
  const reverse = () => reverseLedgerEntryRow(db, w, original.id);
  const reverseJournal = () => reverseJournalEntryRow(db, w, journal.id);
  for (const action of [ledger, reverse, reverseJournal]) assert.throws(action, /فترة مالية مغلقة/);
  t.mock.timers.tick(1);
  assert.equal(ledger().entryDate, '2027-01-01');
  assert.equal(reverse().reversal.entryDate, '2027-01-01');
  assert.equal(reverseJournal().reversal.entryDate, '2027-01-01');
  assert.throws(() => insertLedgerEntryRow(db, w, { ...payload, entryDate: '2026-12-31' }), /فترة مالية مغلقة/);
  const draft = insertLedgerEntryRow(db, w, { ...payload, entryDate: '2027-01-09', postingStatus: 'draft' });
  assert.equal(updateLedgerEntryRow(db, w, draft.id, { ...payload, postingStatus: 'draft' }).entryDate, '2027-01-09');
  db.prepare('UPDATE workspaces SET business_profile_json=? WHERE id=?')
    .run(JSON.stringify({ ...defaultBusinessProfile(), timezone: 'UTC' }), w);
  assert.throws(ledger, /فترة مالية مغلقة/);
  closeSqliteDb();
  const reopened = getSqliteDb(file);
  assert.equal(reopened.prepare('SELECT entry_date FROM ledger_entries WHERE id=?').get(original.id).entry_date, '2026-12-31');
  assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), []);
});

test('TIME-001: Arabic statements, reports, stock expiry and sales trend use one calendar', t => {
  const instant = new Date('2026-12-31T22:05:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: instant.getTime() });
  for (const preset of ['يومي', 'daily', 'شهري', 'monthly', 'سنوي', 'yearly']) {
    assert.deepEqual(businessDateRange(preset), { fromDate: '2027-01-01', toDate: '2027-01-01' });
  }
  assert.deepEqual(businessDateRange('monthly', 'UTC'), { fromDate: '2026-12-01', toDate: '2026-12-31' });
  assert.deepEqual(businessDateRange('yearly', 'UTC'), { fromDate: '2026-01-01', toDate: '2026-12-31' });
  assert.deepEqual(businessDateRange('all'), { fromDate: '', toDate: '' });
  assert.equal(computeSalesTrend7Days([], []).at(-1).dateIso, '2027-01-01');
  assert.equal(computeSalesTrend7Days([], [], instant, 'UTC').at(-1).dateIso, '2026-12-31');
  assert.equal(formatExpiryStatus('2026-12-31').days, -1);
  assert.equal(formatExpiryStatus('2027-01-01').days, 0);
  assert.ok(computeWorkspaceNotifications([], [], [], [], null).some(n => n.dateLabel === '2027-01-01'));
  assert.equal(businessToday('America/New_York', new Date('2026-07-01T04:00:00Z')), '2026-07-01');
  assert.equal(businessToday('America/New_York', new Date('2026-01-01T04:00:00Z')), '2025-12-31');
});

test('TIME-001: a corrupt configured calendar cannot silently fall back on a write', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nasqo-calendar-integrity-'));
  t.after(() => { closeSqliteDb(); rmSync(directory, { recursive: true, force: true }); });
  const db = getSqliteDb(join(directory, 'fixture.sqlite'));
  ensureEmptyWorkspace(db, w);
  const account = upsertAccountRow(db, w, { name: 'QA client', category: 'clients', currency: 'ريال' });
  const post = entryDate => insertLedgerEntryRow(db, w, {
    accountId: account.id, accountName: account.name, kind: 'voucher', direction: 'debit',
    payment: 'balance', amount: 400, currency: 'ريال', exchangeRate: 1, entryDate,
  });
  for (const broken of ['{', JSON.stringify({ ...defaultBusinessProfile(), timezone: 'Not/AZone' })]) {
    db.prepare('UPDATE workspaces SET business_profile_json=? WHERE id=?').run(broken, w);
    assert.equal(getFullWorkspaceBundle(db, w).workspace.businessProfile, undefined);
    assert.throws(() => post(), /المنطقة الزمنية/);
    assert.throws(() => post('2026-12-01'), /المنطقة الزمنية/);
    assert.throws(() => setWorkspaceClosedUntilDate(db, w, null), /المنطقة الزمنية/);
    assert.equal(db.prepare('SELECT business_profile_json FROM workspaces WHERE id=?').get(w).business_profile_json, broken);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ledger_entries').get().n, 0);
  }
});

test('TIME-001: SmartPro invoice, transfer and voucher defaults ignore the host clock zone', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T21:30:00Z') });
  const requestId = '11111111-1111-4111-8111-111111111111';
  const party = { requestId, accountId: '18', currencyId: '1', cashboxId: '2' };
  for (const date of [undefined, '2024-02-29']) {
    const expected = date ?? '2027-01-01';
    assert.equal(validateInvoicePosting({ ...party, date, type: 'sale', payment: 'cash',
      lines: [{ productId: '34', storeId: '5', quantity: '2.5', price: '1200.25' }] }).date, expected);
    assert.equal(validateStockTransfer({ requestId, date, sourceStoreId: '6', destinationStoreId: '7',
      lines: [{ productId: '13', quantity: '1.5' }] }).date, expected);
    assert.equal(validateVoucher({ ...party, date, direction: 'dain', amount: '5000.25', note: 'QA voucher' }).date, expected);
  }
});
