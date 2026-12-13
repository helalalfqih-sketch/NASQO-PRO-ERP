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

// A balanced trial is necessary but does not prove a zero inventory asset.
function foreignStock(t) {
  const f = fixture(t);
  const {db, account, report, snapshot} = f;
  const supplier = account('Supplier', foreign, {category: 'purchases'});
  const warehouseId = sql.upsertWarehouseRow(db, w, {name: 'North', isDefault: true}).id;
  const card = {warehouseId, name:'Stock', unit:'pc', currencyCode:foreign};
  const item = sql.createInventoryItemRow(db,w,{...card,quantity:0,avgCost:0});
  const purchase = (rate, n=2, price=10) => sql.insertLedgerEntryRow(db, w, {
    accountId:supplier.id,accountName:supplier.name,kind:'invoice',direction:'credit',payment:'credit',
    entryDate:date,currency:foreign,exchangeRate:rate,amount:n*price,invoiceContent:'items',warehouseId,
    lines:[{inventoryItemId:item.id,itemName:item.name,unit:item.unit,quantity:n,price,total:n*price}],
  });
  const current = (id=item.id) => sql.getFullWorkspaceBundle(db,w,true).inventory.find(i=>i.id===id);
  const count = (quantity, quote, row=current()) => sql.updateInventoryItemRow(db,w,row.id,{...row,quantity,exchangeRate:quote});
  const role = (key, scope=all) => {
    const id = db.prepare('SELECT id FROM accounts WHERE workspace_id=? AND system_posting_role=?').get(w,key).id;
    const row = report(scope).rows.find(entry => entry.accountId === id);
    return [row.debitTurnover,row.creditTurnover,row.closingDebit,row.closingCredit];
  };
  const unchanged = (fn) => {
    const before=snapshot();
    assert.throws(fn,sql.SqliteValidationError);
    assert.equal(snapshot(),before);
  };
  return {...f,card,item,supplier,purchase,current,count,role,unchanged};
}

test('foreign documents and journals cannot derive parity from an omitted rate, including a draft currency switch', t => {
  const {db,account,invoice,purchase,supplier,unchanged,report} = foreignStock(t);
  const customer = account('Customer',foreign);
  const header = {entryDate:date,currency:foreign,amount:20,accountId:customer.id,accountName:customer.name};
  sql.upsertCurrencyRow(db,w,{name:foreign,ratePrimary:4,rateSecondary:4});
  unchanged(()=>purchase(undefined));
  unchanged(()=>invoice(customer,20,0,undefined));
  unchanged(()=>sql.insertJournalEntryRow(db,w,{...header,lines:[
    {accountId:customer.id,debit:20},{accountId:supplier.id,credit:20},
  ]}));
  for (const kind of ['opening','simple-entry','transfer','voucher']) {
    unchanged(()=>sql.insertLedgerEntryRow(db,w,{...header,kind,direction:'credit',payment:'balance',
      counterpartAccountId:supplier.id,counterpartAccountName:supplier.name}));
  }
  const localParty = account('Local',local);
  const draft = sql.insertLedgerEntryRow(db,w,{...header,accountId:localParty.id,accountName:localParty.name,
    kind:'invoice',invoiceContent:'free',direction:'debit',currency:local,postingStatus:'draft',payment:'credit'});
  unchanged(()=>sql.updateLedgerEntryRow(db,w,draft.id,{...draft,...header,exchangeRate:undefined}));
  invoice(customer,20,0,1);
  assert.equal(report().totalDebitTurnover,20);
});

test('foreign shortage preserves the receipt basis through partial counts, retry and restoration', t => {
  const {db, purchase, current, count, role, unchanged, snapshot} = foreignStock(t);
  purchase('٣٫٧٥');
  sql.upsertCurrencyRow(db,w,{name:foreign,ratePrimary:5,rateSecondary:5});
  const before=current();
  unchanged(()=>count(1,1));
  count(1);
  const saved=snapshot();
  count(1,undefined,before);
  assert.equal(snapshot(),saved);
  assert.deepEqual(role('inventory'),[75,37.5,37.5,0]);
  count(0);
  const backup=JSON.parse(JSON.stringify(sql.exportWorkspaceJsonBackup(db,w)));
  sql.restoreUnifiedJsonBundle(db,w,backup);
  assert.deepEqual(role('inventory'),[75,75,0,0]);
  assert.deepEqual(role('stockVariance'),[75,0,75,0]);
  const {accounts,ledger} = sql.getFullWorkspaceBundle(db,w,true);
  assert.equal(computeIncomeStatement(accounts,ledger,all).totalOperatingExpenses,75);
  assert.deepEqual(role('inventory',{currency:foreign}),[20,20,0,0]);
  assert.equal(current().quantity,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
});

test('split counts translate the remaining carrying value without creating an extra cent after restore', t => {
  const {db,purchase,count,role,snapshot}=foreignStock(t);
  purchase(1.5,2,0.01);
  for (const [quantity, expense, balance] of [[1,0.01,0.02],[0,0.03,0]]) {
    count(quantity);
    sql.restoreUnifiedJsonBundle(db,w,JSON.parse(JSON.stringify(sql.exportWorkspaceJsonBackup(db,w))));
    const before=snapshot();
    const {accounts,ledger}=sql.getFullWorkspaceBundle(db,w,true);
    assert.equal(computeIncomeStatement(accounts,ledger,all).totalOperatingExpenses,expense);
    assert.deepEqual(role('inventory'),[0.03,expense,balance,0]);
    assert.deepEqual(role('stockVariance'),[expense,0,expense,0]);
    assert.deepEqual(role('inventory',{currency:foreign}),[0.02,(2-quantity)/100,quantity/100,0]);
    assert.equal(snapshot(),before);
  }
});

test('a verified translated shortage can legitimately round to zero',t=>{
  const {db,purchase,count,role}=foreignStock(t);
  purchase(0.5,2,0.01);
  count(1);
  const {accounts,ledger}=sql.getFullWorkspaceBundle(db,w,true);
  assert.equal(computeIncomeStatement(accounts,ledger,all).totalOperatingExpenses,0);
  assert.deepEqual(role('inventory'),[0.01,0,0.01,0]);
  count(0);
  assert.deepEqual(role('inventory'),[0.01,0.01,0,0]);
});

test('foreign count conversion rejects conflicting nominal evidence without altering the original books',t=>{
  const {db,purchase,count,role,report,unchanged}=foreignStock(t);
  purchase(1.5,2,0.01);
  count(1);
  db.exec("UPDATE audit_log SET summary_json=json_set(summary_json,'$.previousValue',3) WHERE action='stock-count' AND json_extract(summary_json,'$.journalId') IS NOT NULL");
  unchanged(()=>report());
  const {accounts,ledger}=sql.getFullWorkspaceBundle(db,w,true);
  assert.throws(()=>computeIncomeStatement(accounts,ledger,all),RangeError);
  assert.deepEqual(role('inventory',{currency:foreign}),[0.02,0.01,0.01,0]);
});

test('foreign opening needs a quote, ambiguous reductions roll back every batch row',t=>{
  const {db,card,current,purchase,role,unchanged}=foreignStock(t);
  const opening={...card,name:'Opening',quantity:2,avgCost:10};
  unchanged(()=>sql.createInventoryItemRow(db,w,opening));
  unchanged(()=>sql.createInventoryItemRow(db,w,{...opening,exchangeRate:0}));
  const second=sql.createInventoryItemRow(db,w,{...opening,exchangeRate:3.75});
  assert.deepEqual(role('inventory'),[75,0,75,0]);
  purchase(3.75); purchase(4);
  unchanged(()=>sql.batchUpdateInventoryItemRows(db,w,[
    {item:current(second.id),quantity:0},{item:current(),quantity:0,exchangeRate:4},
  ]));
  assert.equal(current(second.id).quantity,2);
});

test('old unquoted foreign counts stay readable in their own currency without a fabricated converted balance',t=>{
  const {db,purchase,count,report,role,unchanged}=foreignStock(t);
  purchase(3.75);
  count(0);
  db.exec("UPDATE audit_log SET summary_json=json_remove(summary_json,'$.exchangeRate') WHERE action='stock-count'");
  db.exec('UPDATE journal_entries SET exchange_rate=1 WHERE source_ledger_id IS NULL');
  sql.restoreUnifiedJsonBundle(db,w,JSON.parse(JSON.stringify(sql.exportWorkspaceJsonBackup(db,w))));
  unchanged(()=>report());
  const {accounts,ledger} = sql.getFullWorkspaceBundle(db,w,true);
  assert.throws(()=>computeIncomeStatement(accounts,ledger,all), /صرف/);
  assert.equal(computeIncomeStatement(accounts,ledger,{currency:foreign}).totalOperatingExpenses,20);
  assert.equal(computeIncomeStatement(accounts,ledger,{...all,toDate:date}).totalOperatingExpenses,0);
  assert.deepEqual(role('inventory',{currency:foreign}),[20,20,0,0]);
  assert.deepEqual(role('inventory',{...all,toDate:date}),[75,0,75,0]);
});
