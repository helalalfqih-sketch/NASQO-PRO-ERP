import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as sql from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot, restoreWorkspaceSnapshot, snapshotFromTables } from '../server/workspaceSnapshot.ts';
import { getTrialBalanceReport } from '../server/financialReports.ts';

for (const fx of [false, true]) test('paired cash transfer, recovery and reversal ' + (fx ? 'FX' : 'local'), t => {
  const dir = mkdtempSync(join(tmpdir(), 'cash-pair-'));
  const file = join(dir, 'test.sqlite');
  t.after(() => { sql.closeSqliteDb(); rmSync(dir, {force: true, recursive: true}); });
  let db = sql.getSqliteDb(file);
  const w = sql.DEFAULT_WORKSPACE_ID;
  sql.ensureEmptyWorkspace(db, w);
  sql.upsertCurrencyRow(db, w, {name: 'دولار', ratePrimary: 4, rateSecondary: 4});
  const account = (name, currency) => sql.upsertAccountRow(db, w, {name, category: 'shop', currency, isCashAccount: true});
  const a = account('Source', fx ? 'دولار' : 'ريال'), b = account('Target', 'ريال');
  const request = {fromAccountId: a.id, toAccountId: b.id, fromCurrency: a.currency, toCurrency: b.currency,
    amount: 100.25, exchangeRate: fx ? 3.75 : 1, entryDate: '2026-11-30', idempotencyKey: 'cash-pair'};
  const post = () => sql.insertCashTransferAtomic(db, w, request);
  const capture = () => captureWorkspaceSnapshot(db, w);
  const reject = fn => {
    const before = capture().sha256;
    assert.throws(fn);
    assert.equal(capture().sha256, before);
  };
  db.exec("CREATE TEMP TRIGGER fail_second BEFORE INSERT ON journal_entries WHEN (SELECT count(*) FROM journal_entries)=1 BEGIN SELECT RAISE(ABORT,'interrupt'); END");
  reject(post);
  db.exec('DROP TRIGGER fail_second');
  const pair = post();
  const saved = capture();
  sql.closeSqliteDb();
  db = sql.getSqliteDb(file);
  assert.equal(post().inEntry.id, pair.inEntry.id);
  assert.equal(capture().sha256, saved.sha256);
  const net = id => db.prepare('SELECT SUM(debit_minor-credit_minor) AS net FROM journal_entry_lines WHERE account_id=?').get(id).net;
  assert.equal(net(a.id), -10025);
  assert.equal(net(b.id), fx ? 37594 : 10025);
  for (const acc of [a,b]) {
    const report = getTrialBalanceReport(db, w, {currency: acc.currency});
    assert.equal(report.netDifference, 0);
    const row = report.rows.find(r => r.accountId === acc.id);
    assert.equal(Math.round(100 * (row.closingDebit - row.closingCredit)), net(acc.id));
  }
  const reverse = id => sql.reverseLedgerEntryRow(db, w, id, {reversalDate: '2026-12-01'});
  sql.setWorkspaceClosedUntilDate(db, w, '2026-12-01');
  reject(() => reverse(pair.outEntry.id));
  sql.setWorkspaceClosedUntilDate(db, w, null);
  reverse(pair.inEntry.id);
  reject(() => reverse(pair.outEntry.id));
  const reversed = capture();
  restoreWorkspaceSnapshot(db, w, reversed);
  assert.equal(net(a.id), 0);
  assert.equal(net(b.id), 0);
  assert.equal(reversed.tables.journal_entries.length, 4);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  for (const corrupt of [
    t => { t.journal_entries[0].transfer_peer_id = null; },
    t => { t.journal_entries[2].reversed_journal_id = t.journal_entries[3].reversed_journal_id; },
    t => { t.ledger_entries[0].payment = 'credit'; },
    t => { t.ledger_entries.length = 2; t.journal_entries.length = 2; t.journal_entry_lines.length = 4; },
  ]) {
    const copy = structuredClone(reversed);
    corrupt(copy.tables);
    reject(() => restoreWorkspaceSnapshot(db, w, snapshotFromTables(copy.tables, copy.issuedNumbers)));
  }
});
