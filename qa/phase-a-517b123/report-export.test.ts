import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { buildStatementReport, reportXlsxBytes } from '../../src/utils/reportDocument';
import { createHybridHomeFixtureSnapshot } from '../../src/hybrid/homeFixture';

const exact = '0.124691356902469056';

test('native-authoritative decimal can only be passed losslessly as text, not a JS number', async () => {
  const data = createHybridHomeFixtureSnapshot();
  const account = data.accounts.find(a => a.id === 'acc_sup_usd')!;
  assert.ok(account);
  const report = buildStatementReport(account, [], {});
  report.rows = [{ id: 'synthetic', currency: account.currency,
    cells: [1, '2026-11-01', 'QA', 'Exact decimal text', exact, account.currency, exact] }];
  const bytes = await reportXlsxBytes(report);
  const book = XLSX.read(bytes, {type: 'array'});
  const sheet = book.Sheets['التقرير'];
  assert.equal(sheet.E2.t, 's');
  assert.equal(sheet.E2.v, exact);
  assert.equal(sheet.G2.v, exact);
  assert.notEqual(String(Number(exact)), exact);
  assert.equal(JSON.parse(JSON.stringify({ amount: exact })).amount, exact);
});

test('actual statement builder refuses all-currency conversion without an approved rate source', () => {
  const data = createHybridHomeFixtureSnapshot();
  const account = data.accounts.find(a => a.id === 'acc_sup_usd')!;
  assert.ok(account);
  assert.throws(() => buildStatementReport(account, data.ledger,
    {currency: 'مصارفة الكل بعملة ريال'}), /سعر الصرف/);
});
