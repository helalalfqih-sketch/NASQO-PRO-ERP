import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sql from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot, snapshotFromTables } from '../server/workspaceSnapshot.ts';
import { computeIncomeStatement, computeVatSummary } from '../src/erp.ts';

const workspace = 'qa-statements';
const issue = '2026-10-11';
const correction = '2026-11-02';

function fixture(t, currency = 'ريال', exchangeRate = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'qa-statements-'));
  const db = () => sql.getSqliteDb(join(dir, 'qa.sqlite'));
  t.after(() => { sql.closeSqliteDb(); rmSync(dir, {recursive: true, force: true}); });
  sql.ensureEmptyWorkspace(db(), workspace);
  const party = category => sql.upsertAccountRow(db(), workspace, {name: category, category, currency});
  const customer = party('clients'), supplier = party('purchases');
  const warehouseId = sql.upsertWarehouseRow(db(), workspace, {name: 'QA'}).id;
  const item = sql.insertInventoryItemRow(db(), workspace, {
    name: 'QA material', unit: 'حبة', warehouseId, quantity: 0, avgCost: 0, currencyCode: currency,
  });
  function post(account, quantity, price, props = {}) {
    const invoice = props.kind !== 'return';
    return sql.insertLedgerEntryRow(db(), workspace, {
      kind: 'invoice', payment: 'credit', accountId: account.id, accountName: account.name,
      direction: (account === customer) === invoice ? 'debit' : 'credit',
      currency, exchangeRate, entryDate: issue, invoiceContent: 'items', warehouseId,
      amount: quantity * price,
      lines: [{inventoryItemId: item.id, itemName: item.name, unit: item.unit, quantity, price, total: quantity * price}],
      ...props,
    });
  }
  const bundle = () => sql.getFullWorkspaceBundle(db(), workspace, true);
  function reports(options = {}) {
    const {accounts, ledger} = bundle();
    const scope = {currency, ...options};
    return {
      income: computeIncomeStatement(accounts, ledger, scope),
      vat: computeVatSummary(accounts, ledger, 0.15, {...scope, vatMode: 'recorded_only'}),
    };
  }
  function reverse(id) {
    return sql.reverseLedgerEntryRow(db(), workspace, id, {reversalDate: correction});
  }
  const snapshot = () => captureWorkspaceSnapshot(db(), workspace).sha256;
  function restore() {
    const before = snapshot();
    const backup = sql.exportWorkspaceJsonBackup(db(), workspace);
    const text = JSON.stringify(backup);
    assert.doesNotMatch(text, /"(statementPosting|stockCountVariances)":/);
    sql.restoreUnifiedJsonBundle(db(), workspace, JSON.parse(text));
    sql.closeSqliteDb();
    assert.equal(snapshot(), before);
  }
  return {post, customer, supplier, reports, bundle, db, reverse, restore, snapshot};
}

test('posted gross, tax, discounts, partial payments and returns reconcile without replaying journals', t => {
  const f = fixture(t);
  f.post(f.supplier, 4, 25, {amount: 95, discount: 10, taxAmount: 5, paidAmount: 12.5});
  const sale = f.post(f.customer, 3, 40, {amount: 111, discount: 15, taxAmount: 6, paidAmount: 10});
  assert.equal(sale.statementPosting.costMinor, 6750);
  assert.deepEqual(f.bundle().ledger.find(e => e.id === sale.id).statementPosting, sale.statementPosting);
  const returned = f.post(f.customer, 1, 35, {
    kind: 'return', originalInvoiceId: sale.id, amount: 37, taxAmount: 2,
  });
  f.restore();
  const snapshot = f.snapshot();
  const {income, vat} = f.reports();
  assert.deepEqual([income.salesRevenue, income.salesReturns, income.cogs, income.totalOperatingExpenses, income.netProfit],
    [105, 35, 45, 0, 25]);
  assert.deepEqual([vat.taxableSales, vat.taxablePurchases, vat.outputVat, vat.inputVat, vat.netVatPayable],
    [70, 90, 4, 5, -1]);
  assert.equal(f.snapshot(), snapshot);
  const {reversal} = f.reverse(returned.id);
  assert.equal(reversal.statementPosting.taxCreditMinor, 200);
  const later = f.reports({fromDate: correction});
  assert.deepEqual([later.income.netSales, later.income.cogs, later.vat.outputVat, later.vat.inputVat], [35, 22.5, 2, 0]);
});

test('standalone inventory counts and purchase return variances are signed, scoped and independent of COGS', t => {
  const f = fixture(t);
  f.post(f.supplier, 1, 10);
  f.post(f.supplier, 1, 20);
  const returned = f.post(f.supplier, 1, 20, {kind: 'return'});
  assert.equal(f.reports().income.totalOperatingExpenses, -5);
  f.reverse(returned.id);
  const count = quantity => {
    const row = f.bundle().inventory[0];
    sql.updateInventoryItemRow(f.db(), workspace, row.id, {...row, quantity});
  };
  count(1);
  f.restore();
  assert.equal(f.bundle().ledger.length, 4);
  const income = f.reports().income;
  assert.deepEqual([income.cogs, income.totalOperatingExpenses, income.netProfit], [0, 15, -15]);
  assert.equal(f.reports({currency: 'دولار'}).income.netProfit, 0);
  assert.equal(f.reports({toDate: '2000-01-01'}).income.netProfit, 0);
  count(3);
  assert.equal(f.reports().income.netProfit, 15);
});

test('reversal-only periods preserve original VAT side, negative income and posted exchange rate', t => {
  const f = fixture(t, 'دولار', 3.75);
  const purchase = f.post(f.supplier, 2, 10, {amount: 23, taxAmount: 3});
  const sale = f.post(f.customer, 1, 40, {amount: 46, taxAmount: 6});
  f.reverse(sale.id);
  f.reverse(purchase.id);
  f.restore();
  for (const [date, sign] of [[issue, 1], [correction, -1]]) {
    const {income, vat} = f.reports({currency: 'الكل', fromDate: date, toDate: date});
    assert.deepEqual([income.netSales, income.cogs, vat.outputVat, vat.inputVat, vat.netVatPayable],
      [150, 37.5, 22.5, 11.25, 11.25].map(n => sign * n));
  }
  const {income, vat} = f.reports();
  assert.deepEqual([income.netProfit, vat.outputVat, vat.inputVat], [0, 0, 0]);
});

test('legacy documents without a linked journal retain their historical classification', t => {
  const f = fixture(t);
  const sale = f.post(f.customer, 1, 10, {invoiceContent: 'free', lines: [], amount: 11.5, taxAmount: 1.5});
  // Reproduce an older database where the journal had no document link.
  f.db().prepare('UPDATE journal_entries SET source_ledger_id=NULL WHERE workspace_id=? AND source_ledger_id=?')
    .run(workspace, sale.id);
  const before = f.snapshot();
  const loaded = f.bundle().ledger.find(row => row.id === sale.id);
  assert.equal(loaded.statementPosting, undefined);
  assert.equal(f.reports().income.netSales, 11.5);
  assert.equal(f.reports().vat.outputVat, 1.5);
  assert.equal(f.snapshot(), before);
});

test('restored VAT metadata validates before replacement and retains fractional precision', t => {
  const f = fixture(t);
  const config = { jurisdiction: 'custom', ratePercent: 8.125, basis: 'estimated_gross' };
  const db = f.db();
  db.prepare('UPDATE erp_meta SET vat_config_json=? WHERE workspace_id=?').run(JSON.stringify(config), workspace);
  const backup = sql.exportWorkspaceJsonBackup(db, workspace);
  f.post(f.supplier, 1, 20);
  const before = f.snapshot();
  for (const value of [{...config, ratePercent: '1,2'}, {...config, ratePercent: -1},
      {...config, jurisdiction: 'sa_15'}, {...config, basis: 'unrecognized'}]) {
    const tables = structuredClone(backup.sqliteSnapshot.tables);
    tables.erp_meta[0].vat_config_json = JSON.stringify(value);
    const exact = {...backup, sqliteSnapshot: snapshotFromTables(tables, backup.sqliteSnapshot.issuedNumbers)};
    const collection = {...backup, erpData: {...backup.erpData, vatConfig: value}};
    delete collection.sqliteSnapshot;
    for (const invalid of [exact, collection]) {
      assert.throws(() => sql.restoreUnifiedJsonBundle(db, workspace, invalid), /ضريبة/);
      assert.equal(f.snapshot(), before);
    }
  }
  f.restore();
  assert.equal(sql.loadErpDataRows(f.db(), workspace).vatConfig.ratePercent, 8.125);
});
