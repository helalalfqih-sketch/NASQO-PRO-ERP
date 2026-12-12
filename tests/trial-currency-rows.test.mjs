import assert from 'node:assert/strict';
import test from 'node:test';
import {computeTrialBalance} from '../src/erp.ts';

test('trial balance shows accounts for the selected currency and preserves legitimate cross-currency postings', () => {
  const account = (id, currency) => ({id, name: id, category: 'clients', currency, openingBalance: 0, codeNumber: 1});
  const journal = (id, currency, debit, credit, minor) => ({
    id, kind: 'simple-entry', direction: 'debit', payment: 'balance', postingStatus: 'posted',
    entryDate: '2025-06-01', accountId: debit, counterpartAccountId: credit, exchangeRate: 1,
    amount: minor / 100, currency, journalLines: [{accountId: debit, debitMinor: minor, creditMinor: 0},
      {accountId: credit, debitMinor: 0, creditMinor: minor}],
  });
  const accounts = [account('rial debit','ريال'), account('rial credit','ريال'),
    account('dollar debit','دولار'), account('dollar credit','دولار')];
  const entries = [journal('rial','ريال','rial debit','rial credit',1000), journal('dollar','دولار','dollar debit','dollar credit',200)];
  for (const [currency, ids, amount] of [['ريال',['rial debit','rial credit'],10],['دولار',['dollar debit','dollar credit'],2]]) {
    const report = computeTrialBalance(accounts, entries, {currency});
    assert.deepEqual(report.rows.map(row => row.accountId).sort(), ids.sort());
    assert.equal(report.totalDebitTurnover, amount);
    assert.equal(report.totalCreditTurnover, amount);
  }
  const historical = [...entries, journal('foreign-denominated','دولار','rial debit','dollar credit',50)];
  const report = computeTrialBalance(accounts, historical, {currency:'دولار'});
  assert.equal(report.rows.find(row=>row.accountId==='rial debit').debitTurnover, 0.5);
  assert.deepEqual([report.totalDebitTurnover,report.totalCreditTurnover], [2.5,2.5]);
});
