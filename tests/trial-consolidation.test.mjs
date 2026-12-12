import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as sql from '../server/sqliteDb.ts';
import { getTrialBalanceReport, readJournalProjections } from '../server/financialReports.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';
import { computeIncomeStatement, computeTrialBalance, computeVatSummary } from '../src/erp.ts';

const w = 'test-fx';
const all = {currency: 'الكل'};
const local = 'ريال', foreign = 'دولار', date = '2026-05-18';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'trial-fx-'));
  t.after(() => {sql.closeSqliteDb(); rmSync(dir, {recursive: true, force: true});});
  const db = sql.getSqliteDb(join(dir, 'trial.sqlite'));
  sql.ensureEmptyWorkspace(db, w);
  const account = (name, currency, fields = {}) => sql.upsertAccountRow(db, w, {name, currency, category:'clients', ...fields});
  const invoice = (party, amount, taxAmount, exchangeRate) => sql.insertLedgerEntryRow(db, w, {
    accountId: party.id, accountName: party.name, kind: 'invoice', invoiceContent: 'free',
    direction: 'debit', payment: 'credit', entryDate: date, currency: party.currency, amount, taxAmount, exchangeRate,
  });
  const report = (scope = all) => getTrialBalanceReport(db, w, scope);
  const snapshot = () => captureWorkspaceSnapshot(db, w).sha256;
  return {db, account, invoice, report, snapshot};
}

test('converted trial, revenue and VAT share one minor-unit allocation for split invoices and reversals', t => {
  const {db, account, invoice, report, snapshot} = fixture(t);
  invoice(account('Domestic', local), 11.5, 1.5, 1);
  const sale = invoice(account('Foreign', foreign), 0.02, 0.01, 1.5);
  const before = snapshot();
  const trial = report();
  const {accounts, ledger} = sql.getFullWorkspaceBundle(db, w, true);
  const income = computeIncomeStatement(accounts, ledger, all);
  const vat = computeVatSummary(accounts, ledger, 0.15, {...all, vatMode:'recorded_only'});
  const roleTurnover = role => {
    const {id} = db.prepare('SELECT id FROM accounts WHERE workspace_id=? AND currency=? AND system_posting_role=?')
      .get(w, foreign, role);
    return trial.rows.find(row => row.accountId === id).creditTurnover;
  };
  assert.deepEqual([trial.totalDebitTurnover, trial.totalCreditTurnover, trial.netDifference], [11.53, 11.53, 0]);
  assert.deepEqual([roleTurnover('revenue'), roleTurnover('tax')], [0.02, 0.01]);
  assert.deepEqual([income.netSales, vat.taxableSales, vat.outputVat], [10.02, 10.02, 1.51]);
  assert.equal(report({currency:foreign}).totalDebitTurnover, 0.02);
  assert.deepEqual(computeTrialBalance(accounts, readJournalProjections(db, w, true), all), trial);
  assert.equal(snapshot(), before);
  sql.reverseLedgerEntryRow(db, w, sale.id, {reversalDate:'2026-06-01'});
  const period = report({...all, fromDate:'2026-06-01'});
  assert.deepEqual([period.totalDebitTurnover, period.totalCreditTurnover, period.totalClosingDebit, period.totalClosingCredit],
    [0.03, 0.03, 11.5, 11.5]);
});

for (const outbound of [false, true]) test('booked local transfer amount wins over a second FX conversion, outbound=' + outbound, t => {
  const {db, account, report, snapshot} = fixture(t);
  const cash = {category:'transfers', isCashAccount:true};
  const a = account('Source', outbound ? local : foreign, cash);
  const b = account('Destination', outbound ? foreign : local, cash);
  const pair = sql.insertCashTransferAtomic(db, w, {
    fromAccountId:a.id, toAccountId:b.id, fromCurrency:a.currency, toCurrency:b.currency,
    amount:100.25, exchangeRate:outbound ? 0.25 : 3.75, entryDate:date,
  });
  const saved = snapshot();
  const expected = outbound ? 100.25 : 375.94;
  const tb = report();
  assert.equal(tb.rows.find(row => row.accountId === a.id).creditTurnover, expected);
  assert.equal(tb.rows.find(row => row.accountId === b.id).debitTurnover, expected);
  assert.equal(tb.netDifference, 0);
  assert.equal(snapshot(), saved);
  sql.reverseLedgerEntryRow(db, w, pair.inEntry.id, {reversalDate:date});
  assert.equal(report().totalClosingDebit, 0);
  assert.equal(report().totalClosingCredit, 0);
});

test('do not invent an opening rate, import a current rate, or modify foreign history', t => {
  const {db, account, report, snapshot} = fixture(t);
  sql.upsertCurrencyRow(db, w, {name:foreign, ratePrimary:4, rateSecondary:4});
  account('Historical opening', foreign, {openingBalance:15, openingDirection:'debit'});
  const previous = snapshot();
  assert.throws(() => report(), sql.SqliteValidationError);
  assert.equal(report({currency:foreign}).totalClosingDebit, 15);
  assert.equal(snapshot(), previous);
});

test('custom VAT rates preserve explicit zero, Arabic fractions and upper boundary, rejecting invalid drafts', async () => {
  const {vatPercent} = await import('../src/erpInput.ts');
  for (const [raw, value] of [['٠', 0], ['٠٫٥', 0.5], ['١٥٫٧٥', 15.75], ['100', 100], ['۵٫۲۵', 5.25], ['8.125', 8.125], ['0.001', 0.001]]) {
    assert.equal(vatPercent(raw), value);
  }
  for (const raw of ['', '  ', '1e1', '-0.5', '-٤', '100.01', '١٬٢', '١٢٫']) {
    assert.equal(vatPercent(raw), null);
  }
});
