import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, sql } from './audit03-fixture.mjs';
import { snapshotFromTables } from '../server/workspaceSnapshot.ts';
import { prepareWorkspaceRestore, withApprovedRestore } from '../server/restoreSafety.ts';

function archive(t, options = {}) {
  const f = fixture(t);
  f.post('credit', 3, 100);
  f.post('debit', 1, 155, '2026-11-02', { id:'sale', ...options });
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  const {tables, issuedNumbers} = backup.sqliteSnapshot;
  const account = tables.accounts.find(row => row.id === f.customer.id);
  const sale = tables.ledger_entries.find(row => row.id === 'sale');
  const journal = tables.journal_entries.find(row => row.source_ledger_id === sale.id);
  const line = tables.invoice_lines.find(row => row.entry_id === sale.id);
  const collection = backup.ledger.find(row => row.id === sale.id);
  return { f, backup, tables, issuedNumbers, account, sale, journal, line, collection };
}

function reviewedRestore(f, backup, shouldReject) {
  sql.upsertAccountRow(f.db, f.workspace, { name:'Protected balance', currency:f.currency, openingBalance:987.65 });
  const {token} = prepareWorkspaceRestore(f.db, f.workspace);
  const original = f.snapshot();
  const restore = () => withApprovedRestore(f.db, f.workspace, token,
    () => sql.restoreUnifiedJsonBundle(f.db, f.workspace, backup));
  if (shouldReject) assert.throws(restore, sql.SqliteValidationError);
  else restore();
  f.restart();
  if (shouldReject) assert.equal(f.snapshot(), original);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
}

for (const [name, corrupt] of [
  ['party currency', ({account}) => {account.currency = 'دولار';}],
  ['deleted stock invoice line', ({tables}) => {
    tables.invoice_lines = tables.invoice_lines.filter(row => row.entry_id !== 'sale');
  }],
  ['missing booked COGS', ({line}) => {line.posted_cost_minor = null;}],
  ['line quantity', ({line}) => {line.quantity = 99;}],
  ['line price', ({line}) => {line.price = 1234;}],
  ['revenue sent to supplier', ({tables, journal, f}) => {
    tables.journal_entry_lines.find(row => row.journal_id === journal.id && row.credit_minor === 15500).account_id = f.vendor.id;
  }],
  ['COGS sent to supplier', ({tables, journal, f}) => {
    tables.journal_entry_lines.find(row => row.journal_id === journal.id && row.debit_minor === 10000).account_id = f.vendor.id;
  }],
  ['cleared payment with a surviving voucher', ({sale}) => {sale.paid_amount = 0;}],
  ['payment changed to full amount', ({sale}) => {sale.paid_amount = 155;}],
  ['tax offset by invented discount', ({sale}) => {sale.tax_amount = sale.discount = 123;}],
  ['invoice claiming a return source', ({sale,tables}) => {sale.original_invoice_id = tables.ledger_entries[0].id;}],
  ['undeclared tax leg', ({sale,line}) => {sale.tax_amount = 10; line.price = line.total = 145;}],
  ['invoice and register amount', ({sale}) => {sale.amount = sale.raw_dain = 777;}],
  ['line and cost journal', ({line}) => {line.posted_cost_minor = 500;}],
  ['header vs line net', ({line}) => {line.total = 154;}],
  ['missing modern native posting', ({tables, journal}) => {
    tables.journal_entries = tables.journal_entries.filter(row => row.id !== journal.id);
    tables.journal_entry_lines = tables.journal_entry_lines.filter(row => row.journal_id !== journal.id);
  }],
  ['party leg assigned to another account', ({tables, journal, f}) => {
    tables.journal_entry_lines.find(row => row.journal_id === journal.id && row.account_id === f.customer.id).account_id = f.vendor.id;
  }],
  ['missing linked payment', ({tables}) => {
    const journal = tables.journal_entries.find(row => row.source_ledger_id === 'ppv:sale');
    tables.journal_entries = tables.journal_entries.filter(row => row.id !== journal.id);
    tables.journal_entry_lines = tables.journal_entry_lines.filter(row => row.journal_id !== journal.id);
  }],
  ['settlement amount', ({sale}) => {sale.paid_amount = 19.99;}],
  ['settlement currency leg', ({tables, f}) => {
    const journal = tables.journal_entries.find(row => row.source_ledger_id === 'ppv:sale');
    tables.journal_entry_lines.find(row => row.journal_id === journal.id && row.account_id === f.customer.id).account_id = f.vendor.id;
  }],
  ['overpaid draft', ({sale}) => {sale.paid_amount = 200;}],
  ['sub-cent draft payment', ({sale}) => {sale.paid_amount = 20.001;}],
]) test('JOURNAL-001 checksum-valid restore rejects conflicting ' + name + ' before replacement', t => {
  const a = archive(t, {paidAmount:20, postingStatus: name.includes('draft') ? 'draft' : 'posted'});
  corrupt(a);
  a.backup.sqliteSnapshot = snapshotFromTables(a.tables, a.issuedNumbers);
  reviewedRestore(a.f, a.backup, true);
});

for (const [name, corrupt] of [
  ['no party', ({collection}) => {delete collection.accountId;}],
  ['numeric party', ({collection}) => {collection.accountId = 7;}],
  ['missing account list', ({backup}) => {backup.accounts = [];}],
  ['missing item list', ({backup}) => {backup.inventory = [];}],
  ['structured currency', ({collection}) => {collection.currency = {};}],
  ['long currency', ({collection}) => {collection.currency = 'x'.repeat(80);}],
  ['long party currency', ({backup, f}) => {backup.accounts.find(row => row.id === f.customer.id).currency = 'x'.repeat(80);}],
  ['native document and account currency mismatch', ({collection}) => {collection.currency = 'دولار';}],
  ['overpayment', ({collection}) => {collection.paidAmount = 200;}],
  ['fractional payment', ({collection}) => {collection.paidAmount = 1.001;}],
  ['invalid ledger state', ({collection}) => {collection.postingStatus = 'drafft';}],
  ['invalid unit', ({collection}) => {collection.lines[0].unitNum = '1e0';}],
]) test('ACC-001 collection restore rejects ' + name + ' before replacement', t => {
  const a = archive(t, {postingStatus:'draft', paidAmount:20});
  delete a.backup.sqliteSnapshot;
  corrupt(a);
  reviewedRestore(a.f, a.backup, true);
});

for (const currency of [undefined, null, ' ', 'عملة غير معرّفة (9007199254740991)']) {
  test('ACC-002 unresolved collection currency remains archived for ' + JSON.stringify(currency), t => {
    const { f, backup, collection } = archive(t);
    delete backup.sqliteSnapshot;
    if (currency === undefined) delete collection.currency;
    else collection.currency = currency;
    reviewedRestore(f, backup, false);
    const sale = f.db.prepare("SELECT currency, posting_status, amount FROM ledger_entries WHERE id='sale'").get();
    assert.deepEqual(Object.values(sale), [currency?.trim() || 'عملة غير معرّفة', 'historical_unposted', 155]);
  });
}

for (const exact of [true, false]) test('JOURNAL-001 draft payment survives ' + (exact ? 'exact' : 'collection') + ' restore and posts once', t => {
  const { f, backup } = archive(t, {postingStatus:'draft', paidAmount:20, exchangeRate:1.23456789});
  if (!exact) delete backup.sqliteSnapshot;
  reviewedRestore(f, backup, false);
  const read = () => f.db.prepare("SELECT account_id, paid_amount, exchange_rate FROM ledger_entries WHERE id='sale'").get();
  assert.deepEqual(Object.values(read()), [f.customer.id, 20, 1.23456789]);
  sql.postDraftLedgerEntryRow(f.db, f.workspace, 'sale');
  const current = f.snapshot();
  f.restart();
  sql.postDraftLedgerEntryRow(f.db, f.workspace, 'sale');
  assert.equal(f.snapshot(), current);
  const payment = f.db.prepare(`SELECT l.amount,l.original_invoice_id,j.total_debit_minor,j.total_credit_minor,j.exchange_rate
    FROM ledger_entries l JOIN journal_entries j ON j.workspace_id=l.workspace_id AND j.source_ledger_id=l.id
    WHERE l.id='ppv:sale'`).all();
  assert.deepEqual(payment.map(row => Object.values(row)), [[20, 'sale', 2000, 2000, 1.23456789]]);
});

test('JOURNAL-001 exact restore of linked payment, reversal and tax retains every posted row and source rate', t => {
  const {f} = archive(t, {paidAmount:20, exchangeRate:1.23456789, taxAmount:3, amount:158});
  sql.reverseLedgerEntryRow(f.db, f.workspace, 'sale', {reversalDate:'2026-11-03'});
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
  const journals = f.db.prepare('SELECT total_debit_minor,total_credit_minor,exchange_rate FROM journal_entries ORDER BY rowid').all();
  assert.deepEqual(journals.map(row => Object.values(row)), [
    [30000,30000,1], [25800,25800,1.23456789], [2000,2000,1.23456789],
    [25800,25800,1.23456789], [2000,2000,1.23456789],
  ]);
});


test('JOURNAL-001 exact restore retains older native rows without request fingerprints or linked postings', t => {
  const f = fixture(t);
  f.db.prepare(`INSERT INTO ledger_entries (id,workspace_id,account_id,account_name,kind,type_label,payment,
    direction,amount,currency,entry_number,entry_date,created_at_ms,source_origin)
    VALUES ('old-native',?,?,?,'invoice','History','credit','debit',155,?,1,'2020-01-01',1,'native')`)
    .run(f.workspace, f.customer.id, f.customer.name, f.currency);
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  assert.equal(backup.sqliteSnapshot.tables.journal_entries.length, 0);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
});

test('JOURNAL-001 exact restore accepts a discounted repeated item, tax and credit return at recorded cost', t => {
  const f = fixture(t);
  f.post('credit', 3, 100);
  const line = {inventoryItemId:f.item.id, itemName:f.item.name, unit:'each', quantity:1, price:155, discount:5, total:150};
  const sale = f.post('debit', 2, 155, '2026-11-02', {lines:[line,line], discount:10, taxAmount:15, amount:305, paidAmount:25});
  f.post('credit', 1, 155, '2026-11-03', {kind:'return', accountId:f.customer.id, accountName:f.customer.name,
    originalInvoiceId:sale.id, lines:[line], taxAmount:10, amount:160});
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
});
