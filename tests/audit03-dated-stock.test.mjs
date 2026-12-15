import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, sql} from './audit03-fixture.mjs';
import * as accounting from '../src/accounting.ts';
import {computeBalanceSheet} from '../src/erp.ts';
import {approvedInventoryValue} from '../src/utils/catalogCosts.ts';

function reports(f, toDate, currency = f.currency) {
  const {accounts, ledger, inventory} = sql.getFullWorkspaceBundle(f.db, f.workspace, true);
  const options = {currency, toDate};
  return [accounting.computeTrialBalanceReport(accounts, ledger, inventory, [], options),
    computeBalanceSheet(accounts, ledger, inventory, options)];
}

test('INV-001 dated trial and balance sheet use original movements, not subsequent stock or repeating WAC', t => {
  const f = fixture(t);
  f.post('credit', 2, 1);
  f.post('credit', 1, 1.01, '2026-11-02');
  const sale = f.post('debit', 1, 2, '2026-11-03');
  sql.reverseLedgerEntryRow(f.db, f.workspace, sale.id, {reversalDate:'2026-11-04'});
  const before = f.snapshot();
  for (let pass = 0; pass < 2; pass++) {
    for (const [toDate, expected] of [['2026-10-01', 0], ['2026-11-01', 2], ['2026-11-02', 3.01],
      ['2026-11-03', 2.01], ['2026-11-04', 3.01], [undefined, 3.01]]) {
      const [trial, sheet] = reports(f, toDate);
      assert.equal(trial.inventoryValueUnavailable, undefined);
      assert.equal(sheet.inventoryValueUnavailable, undefined);
      assert.deepEqual([trial.inventoryValue, sheet.inventoryValue, sheet.inventoryReconciliation.verifiedValue],
        [expected, expected, expected], toDate);
    }
    assert.equal(f.snapshot(), before);
    f.restart();
  }
});

test('INV-001 dated counts and opening stock reconcile by currency after restart without leaking into backup collections', t => {
  const f = fixture(t);
  const day = sql.workspaceBusinessDate(f.db, f.workspace);
  const item = sql.createInventoryItemRow(f.db, f.workspace, {name:'Opening', warehouseId:f.warehouse.id,
    unit:'each', quantity:3, avgCost:10});
  sql.batchUpdateInventoryItemRows(f.db, f.workspace, [{item, quantity:2}]);
  f.restart();
  assert.deepEqual(reports(f, '2000-01-01').map(r => r.inventoryValue), [0,0]);
  assert.deepEqual(reports(f, day).map(r => r.inventoryValue), [20,20]);
  assert.deepEqual(reports(f, day, 'دولار').map(r => r.inventoryValue), [0,0]);
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  assert.ok(backup.accounts.every(a => !Object.hasOwn(a, 'inventoryMovements')));
  assert.ok(backup.ledger.every(e => !Object.hasOwn(e, 'statementPosting')));
});

test('INV-001 no historical estimate is shown for stock without GL evidence or conflicting movements', t => {
  const f = fixture(t);
  sql.insertInventoryItemRow(f.db, f.workspace, {name:'Old unlinked stock', warehouseId:f.warehouse.id,
    quantity:4, avgCost:7.5, currencyCode:'دولار'});
  const {accounts, ledger, inventory} = sql.getFullWorkspaceBundle(f.db, f.workspace, true);
  const options = {toDate:'2000-01-01',currencies:[f.currency,'دولار']};
  const rows = accounting.computeTrialBalanceByCurrency(accounts, ledger, inventory, [], options);
  assert.equal(rows.find(row => row.currency === 'دولار')?.inventoryValueUnavailable, true);
  const [oldTrial, oldSheet] = reports(f, options.toDate, 'دولار');
  assert.equal(oldTrial.netProfitUnavailable, true);
  assert.equal(oldSheet.inventoryValueUnavailable, true);
  assert.deepEqual(reports(f, undefined, 'دولار').map(r => r.inventoryValue), [30,30]);
  f.post('credit', 1, 10);
  f.db.prepare("UPDATE journal_entries SET source_ledger_id=NULL WHERE workspace_id=?").run(f.workspace);
  const before = f.snapshot();
  for (const r of reports(f, options.toDate)) assert.equal(r.inventoryValueUnavailable, true);
  assert.equal(f.snapshot(), before);
});

test('INV-001 invalid carrying value blocks only financial display, retaining quantities and item metadata', t => {
  const f = fixture(t);
  f.post('credit', 10, 100);
  f.post('credit', 3, 150);
  const inventory = () => sql.listWorkspaceInventoryRows(f.db, f.workspace);
  assert.equal(approvedInventoryValue(inventory()[0]), 1450);
  assert.equal(accounting.tryInventorySummary(inventory()).totalValue, 1450);
  f.db.prepare('UPDATE inventory_items SET valuation_minor=90000 WHERE id=?').run(f.item.id);
  const before = f.snapshot();
  const summary = accounting.tryInventorySummary(inventory());
  assert.equal(summary.totalValue, null);
  assert.equal(summary.totalQuantity, 13);
  assert.equal(summary.verifiedCount, 1);
  assert.equal(summary.items[0].id, f.item.id);
  assert.throws(() => accounting.computeInventorySummary(inventory()), RangeError);
  for (const day of [undefined, '2026-11-01']) {
    for (const r of reports(f, day)) assert.equal(r.inventoryValueUnavailable, true);
  }
  assert.equal(f.snapshot(), before);
});

test('ACC-002 pending projections include genuine posted and reversed quantities only in both workspace readers', t => {
  const f = fixture(t);
  f.post('credit', 2, 10, undefined, {id:'valid'});
  f.post('credit', 10, 10, undefined, {id:'archived'});
  f.post('credit', 30, 10, undefined, {postingStatus:'draft'});
  const reversal = f.post('credit', 1, 10);
  sql.reverseLedgerEntryRow(f.db, f.workspace, reversal.id, {reversalDate:'2026-11-02'});
  f.db.prepare("UPDATE ledger_entries SET posting_status='historical_unposted',currency='عملة غير معرّفة (99)' WHERE id='archived'").run();
  f.db.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(f.item.id);
  const before = f.snapshot();
  f.restart();
  const bundle = sql.getFullWorkspaceBundle(f.db, f.workspace, true);
  assert.deepEqual([bundle.inventory[0].computedQuantity,
    sql.listWorkspaceInventoryRows(f.db, f.workspace)[0].computedQuantity], [2,2]);
  assert.ok(bundle.ledger.some(row => row.id === 'archived'));
  assert.equal(f.snapshot(), before);
});

test('ACC-002 archived and draft activity stays out of dashboard expenses, sales trends and opening balances', () => {
  const unknown = 'عملة غير معرّفة (99)';
  const account = {id:'legacy', category:'sales', openingBalance:700, currency:unknown};
  const template = {accountId:'active', kind:'invoice', direction:'debit', entryDate:'2026-11-01', currency:'ريال'};
  const entries = [{...template, postingStatus:'posted', amount:0.3},
    {...template, postingStatus:'draft', amount:388},
    {...template, postingStatus:'historical_unposted', amount:580, currency:unknown}];
  const dashboard = accounting.computeDashboardSummary([account], entries, [], []);
  assert.deepEqual([dashboard.totalSales, dashboard.totalInvoicesVolume, dashboard.totalInvoicesCount], [0.3,0.3,1]);
  assert.equal(accounting.computeSalesTrend7Days([account], entries, new Date('2026-11-01T12:00:00Z'), 'UTC').at(-1).salesTotal, 0.3);
  assert.equal(accounting.computeTrialBalanceReport([account], entries, [], [], {currency:'الكل'}).totalDebitAccounts, 0.3);
});

test('JOURNAL-001 period trial uses booked net revenue, COGS and mirrored reversal without expensing receipts', t => {
  const f = fixture(t);
  f.post('credit', 2, 100);
  const sale = f.post('debit', 1, 155, '2026-11-02', {taxAmount:5, paidAmount:25, amount:160});
  sql.reverseLedgerEntryRow(f.db, f.workspace, sale.id, {reversalDate:'2026-11-03'});
  f.restart();
  const before = f.snapshot();
  const {accounts, ledger, inventory} = sql.getFullWorkspaceBundle(f.db, f.workspace, true);
  for (const [fromDate, toDate, sales, purchases, netProfit] of [
    ['', '2026-11-01', 0, 200, 0],
    ['', '2026-11-02', 155, 200, 55],
    ['2026-11-02', '2026-11-02', 155, 0, 55],
    ['2026-11-03', '2026-11-03', -155, 0, -55],
    ['', '2026-11-03', 0, 200, 0],
  ]) {
    const options = {currency:f.currency, fromDate, toDate};
    const trial = accounting.computeTrialBalanceReport(accounts, ledger, inventory, [], options);
    const sheet = computeBalanceSheet(accounts, ledger, inventory, options);
    assert.deepEqual([trial.salesTotal, trial.purchasesTotal, trial.netProfit, sheet.currentPeriodProfit],
      [sales,purchases,netProfit,netProfit], JSON.stringify(options));
  }
  assert.equal(f.snapshot(), before);
});

test('JOURNAL-001 counts change booked net profit once and an opening does not generate profit', t => {
  const f = fixture(t);
  const day = sql.workspaceBusinessDate(f.db, f.workspace);
  const item = sql.createInventoryItemRow(f.db, f.workspace, {name:'Opening', warehouseId:f.warehouse.id,
    unit:'each', quantity:3, avgCost:10});
  assert.equal(reports(f, day)[0].netProfit, 0);
  sql.batchUpdateInventoryItemRows(f.db, f.workspace, [{item, quantity:2}]);
  f.restart();
  const [trial, sheet] = reports(f, day);
  assert.deepEqual([trial.netProfit, sheet.currentPeriodProfit], [-10,-10]);
});
