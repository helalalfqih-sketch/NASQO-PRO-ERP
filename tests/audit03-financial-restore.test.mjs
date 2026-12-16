import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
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

function returnArchive(t, { supplier = false, unlinked = false, reverse = false, another = false } = {}) {
  const f = fixture(t);
  const party = supplier ? f.vendor : f.customer;
  f.post('credit', 4, 25, '2026-11-01', {id:'p1'});
  if (!supplier) f.post('debit', 2, 40, '2026-11-02', {id:'sale'});
  f.post('credit', 2, 60, '2026-11-03', {id:'p2'});
  const linked = {kind:'return', accountId:party.id, accountName:party.name,
    ...(!unlinked && {originalInvoiceId:supplier ? 'p1' : 'sale'})};
  f.post(supplier ? 'debit' : 'credit', 1, supplier ? 25 : 40, '2026-11-04', {id:'ret', ...linked});
  if (reverse) sql.reverseLedgerEntryRow(f.db, f.workspace, 'ret', {reversalDate:'2026-11-05'});
  if (another) {
    f.post('debit', 2, 40, '2026-11-06', {id:'sale2'});
    f.post('credit', 2, 40, '2026-11-07', {id:'ret2', ...linked, originalInvoiceId:'sale2'});
  }
  f.restart();
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  const {tables, issuedNumbers} = backup.sqliteSnapshot;
  const ret = tables.ledger_entries.find(row => row.id === 'ret');
  const line = tables.invoice_lines.find(row => row.entry_id === ret.id);
  const journal = tables.journal_entries.find(row => row.source_ledger_id === ret.id);
  const legs = tables.journal_entry_lines.filter(row => row.journal_id === journal.id);
  return { f, backup, tables, issuedNumbers, ret, line, journal, legs };
}

for (const [name, corrupt, opts] of [
  ['purchase as sale source', ({ret}) => { ret.original_invoice_id = 'p2'; }],
  ['nonexistent sale source', ({ret}) => { ret.original_invoice_id = 'missing'; }],
  ['absent sale source', ({ret}) => { ret.original_invoice_id = null; }],
  ['changed party and its journal leg', ({f, ret, legs}) => {
    const leg = legs.find(row => row.account_id === f.customer.id);
    leg.account_id = ret.account_id = f.vendor.id;
    leg.account_name = ret.account_name = f.vendor.name;
  }],
  ['different FX on both return and journal', ({ret, journal}) => { ret.exchange_rate = journal.exchange_rate = 1.01; }],
  ['return base quantity', ({line}) => { line.posted_base_units = 999; }],
  ['source base quantity', ({tables}) => { tables.invoice_lines.find(row => row.entry_id === 'sale').posted_base_units = 999; }],
  ['invalid return unit', ({line}) => { line.unit_num = 4; }],
  ['nonintegral pack conversion', ({line}) => { line.unit_num = 2; line.posted_base_units = 1.5; }],
  ['altered inventory cost and balanced matching GL', ({line, journal, legs}) => {
    line.posted_cost_minor = 2700;
    legs.find(row => row.credit_minor === 2500).credit_minor = 2700;
    legs.find(row => row.debit_minor === 2500).debit_minor = 2700;
    journal.total_debit_minor = journal.total_credit_minor = 6700;
  }],
  ['wrong item present in the restored catalog', ({line, tables}) => {
    tables.inventory_items.push({...tables.inventory_items[0], id:'other-item', name:'Other item', legacy_id:500});
    line.inventory_item_id = 'other-item';
  }],
  ['three units returned from a sale of two', ({line, ret, journal, legs}) => {
    line.quantity = line.posted_base_units = 3;
    line.total = ret.amount = ret.raw_madin = 120;
    journal.total_debit_minor = journal.total_credit_minor = 14500;
    legs.find(row => row.debit_minor === 4000).debit_minor = 12000;
    legs.find(row => row.credit_minor === 4000).credit_minor = 12000;
  }],
  ['supplier self-reference', ({ret}) => { ret.original_invoice_id = ret.id; }, {supplier:true}],
  ['nonexistent supplier source', ({ret}) => { ret.original_invoice_id = 'missing'; }, {supplier:true}],
  ['supplier base quantity', ({line}) => { line.posted_base_units = 999; }, {supplier:true}],
  ['changed supplier and its journal leg', ({f, ret, legs}) => {
    const leg = legs.find(row => row.account_id === f.vendor.id);
    leg.account_id = ret.account_id = f.customer.id;
    leg.account_name = ret.account_name = f.customer.name;
  }, {supplier:true}],
  ['supplier linked to a pricier purchase', ({ret}) => { ret.original_invoice_id = 'p2'; }, {supplier:true}],
  ['cumulative over-return', ({tables}) => {
    tables.ledger_entries.find(row => row.id === 'ret2').original_invoice_id = 'sale';
  }, {another:true}],
  ['contradictory return reversal units', ({tables, ret}) => {
    tables.invoice_lines.find(row => row.entry_id === ret.reversal_entry_id).posted_base_units = 2;
  }, {reverse:true}],
  ['unpaired return reversal', ({ret}) => { ret.reversal_entry_id = null; }, {reverse:true}],
]) test('INV-001 exact restore rejects ' + name + ' after checksum renewal and preserves all rows', t => {
  const state = returnArchive(t, opts);
  corrupt(state);
  state.backup.sqliteSnapshot = snapshotFromTables(state.tables, state.issuedNumbers);
  reviewedRestore(state.f, state.backup, true);
});

for (const [name, opts] of [
  ['customer', {}], ['customer reversal', {reverse:true}],
  ['supplier', {supplier:true}], ['supplier reversal', {supplier:true, reverse:true}],
  ['unlinked supplier', {supplier:true, unlinked:true}], ['unlinked supplier reversal', {supplier:true, unlinked:true, reverse:true}],
]) test('INV-001 exact restore retains every posted row for a valid ' + name + ' return', t => {
  const {f, backup} = returnArchive(t, opts);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
  if (name === 'customer') {
    assert.deepEqual(Object.values(f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items').get()), [5,19500]);
    assert.deepEqual(Object.values(f.db.prepare("SELECT posted_base_units,posted_cost_minor FROM invoice_lines WHERE entry_id='sale'").get()), [2,5000]);
  }
});

test('INV-001 restore replays partial returns and releases only a proven reversal before final consumption', t => {
  const f = fixture(t);
  f.post('credit', 2, 1);
  f.post('credit', 1, 1.01);
  f.post('debit', 3, 3, '2026-11-02', {id:'sale'});
  const ret = {kind:'return', accountId:f.customer.id, accountName:f.customer.name, originalInvoiceId:'sale'};
  f.post('credit', 1, 3, '2026-11-04', {...ret, id:'r1'});
  f.post('credit', 1, 3, '2026-11-03', {...ret, id:'r2'});
  sql.reverseLedgerEntryRow(f.db, f.workspace, 'r1', {reversalDate:'2026-11-05'});
  f.post('credit', 2, 3, '2026-11-06', {...ret, id:'r3'});
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
  assert.deepEqual(f.db.prepare("SELECT posted_cost_minor FROM invoice_lines WHERE entry_id IN ('r1','r2','r3') ORDER BY id")
    .all().map(row => row.posted_cost_minor), [100,101,200]);
  assert.deepEqual(Object.values(f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items').get()), [3,301]);
});

test('INV-001 restore preserves the original pack conversion and subsequently returned individual units', t => {
  const f = fixture(t);
  f.post('credit', 12, 1);
  f.post('debit', 1, 30, '2026-11-02', {id:'sale', lines:[{inventoryItemId:f.item.id, itemName:f.item.name,
    unit:'pack', unitNum:2, quantity:1, price:30, bonus:1, total:30}]});
  f.db.prepare('UPDATE inventory_items SET count2=12').run();
  f.post('credit', 11, 3, '2026-11-03', {kind:'return', accountId:f.customer.id, accountName:f.customer.name, originalInvoiceId:'sale'});
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
  assert.deepEqual(f.db.prepare('SELECT posted_base_units FROM invoice_lines ORDER BY id').all().map(row => row.posted_base_units), [12,11,11]);
});

test('INV-001 restore retains an old unlinked customer return without assigning it to a later sale', t => {
  const {f, backup, tables, issuedNumbers, ret} = returnArchive(t);
  ret.original_invoice_id = null;
  ret.request_fingerprint = null;
  backup.sqliteSnapshot = snapshotFromTables(tables, issuedNumbers);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
});

test('INV-001 restore allows reversing the original sale after reversing its only return', t => {
  const f = fixture(t);
  f.post('credit', 4, 25, '2026-11-01');
  f.post('debit', 2, 40, '2026-11-02', {id:'sale'});
  f.post('credit', 1, 40, '2026-11-03', {id:'ret', kind:'return', accountId:f.customer.id,
    accountName:f.customer.name, originalInvoiceId:'sale'});
  sql.reverseLedgerEntryRow(f.db, f.workspace, 'ret', {reversalDate:'2026-11-04'});
  sql.reverseLedgerEntryRow(f.db, f.workspace, 'sale', {reversalDate:'2026-11-05'});
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  reviewedRestore(f, backup, false);
  assert.equal(f.snapshot(), backup.sqliteSnapshot.sha256);
  assert.deepEqual(Object.values(f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items').get()), [4,10000]);
});

test('INV-001 restore retains the historical exact sale ID link without backfilling a new column', t => {
  const {f, backup, tables, issuedNumbers, ret} = returnArchive(t);
  ret.document_number = ret.original_invoice_id;
  delete ret.original_invoice_id;
  backup.sqliteSnapshot = snapshotFromTables(tables, issuedNumbers);
  reviewedRestore(f, backup, false);
  const restored = f.db.prepare("SELECT original_invoice_id,document_number FROM ledger_entries WHERE id='ret'").get();
  assert.deepEqual(Object.values(restored), [null, 'sale']);
  assert.deepEqual(Object.values(f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items').get()), [5,19500]);
});

// Synthetic SQLite snapshots exported by writer 0336af94f47885fbe9b0d9f676ee2832c88f1207.
// Each uses a newly created party, warehouse and item. The original v6 checksum
// and posting fingerprints are retained so that these are independent fixtures.
const v6Stock = JSON.parse(readFileSync(new URL('./fixtures/audit03-v6-stock.json', import.meta.url), 'utf8'));
function v6Archive(f, scenario, migrated = false) {
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  const source = structuredClone(v6Stock[scenario]);
  assert.equal(snapshotFromTables(source.tables).sha256, source.sha256);
  if (migrated) {
    // Opening the original SQLite file extends these tables with nullable columns.
    source.tables.ledger_entries[0].original_invoice_id = null;
    source.tables.inventory_items[0].valuation_minor = null;
    for (const line of source.tables.invoice_lines) line.posted_cost_minor = null;
  }
  backup.sqliteSnapshot = migrated ? snapshotFromTables(source.tables) : source;
  return backup;
}

for (const scenario of Object.keys(v6Stock)) for (const migrated of [false,true]) {
  test('INV-001 restore original writer v6 ' + scenario + (migrated ? ' after upgrade' : ' before upgrade'), t => {
    const f = fixture(t), backup = v6Archive(f, scenario, migrated);
    reviewedRestore(f, backup, false);
    const actual = sql.exportWorkspaceJsonBackup(f.db, f.workspace).sqliteSnapshot;
    for (const table of ['ledger_entries','inventory_items','invoice_lines','journal_entries','journal_entry_lines','audit_log']) {
      const expected = backup.sqliteSnapshot.tables[table];
      assert.equal(actual.tables[table].length, expected.length);
      for (const [index, row] of expected.entries()) for (const [name, value] of Object.entries(row)) {
        assert.equal(actual.tables[table][index][name], name === 'workspace_id' ? f.workspace : value, table + '.' + name);
      }
    }
    assert.equal(actual.tables.inventory_items[0].valuation_minor, null);
    if (actual.tables.invoice_lines.length) assert.equal(actual.tables.invoice_lines[0].posted_cost_minor, null);
    assert.equal(actual.issuedNumbers, undefined);
    const reexport = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
    reviewedRestore(f, reexport, false);
    assert.equal(f.snapshot(), actual.sha256);
  });
}

for (const [name, scenario, mutate] of [
  ['missing sale journal','credit-sale', t => { t.journal_entries = []; t.journal_entry_lines = []; }],
  ['changed unit cost','credit-sale', t => { t.invoice_lines[0].unit_cost_at_sale = 90; }],
  ['changed base units','credit-sale', t => { t.invoice_lines[0].posted_base_units = 2; }],
  ['changed journal identity','credit-sale', t => { t.journal_entries[0].description = 'Different'; }],
  ['wrong party currency','cash-sale', t => { t.accounts[0].currency = 'دولار'; }],
  ['changed request','purchase', t => { t.ledger_entries[0].request_fingerprint = '0'.repeat(64); }],
  ['changed line','purchase', t => { t.invoice_lines[0].quantity = 42; }],
  ['newer booked quantity','cash-sale', t => { t.invoice_lines[0].posted_base_units = 1; }],
  ['newer booked cost','purchase', t => { t.invoice_lines[0].posted_cost_minor = 15500; }],
  ['reserved document number','purchase', t => [{workspace_id:t.ledger_entries[0].workspace_id, book:'ledger', number:1}]],
]) test('INV-001 historical v6 restore rejects ' + name + ' after checksum renewal', t => {
  const f = fixture(t), backup = v6Archive(f, scenario, true);
  const {tables} = backup.sqliteSnapshot;
  const issued = mutate(tables);
  backup.sqliteSnapshot = snapshotFromTables(tables, issued);
  reviewedRestore(f, backup, true);
});

for (const [direction, payment] of [['credit','credit'], ['debit','cash'], ['debit','credit']]) {
  test('INV-001 modern ' + direction + ' ' + payment + ' cannot masquerade as an unvalued v6 invoice', t => {
    const f = fixture(t);
    if (direction === 'debit') f.post('credit', 3, 100);
    f.post(direction, 1, 155, '2026-11-02', {id:'target', payment, entryNumber:1, typeLabel:'فاتورة بيع'});
    const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
    const {tables} = backup.sqliteSnapshot;
    const line = tables.invoice_lines.find(row => row.entry_id === 'target');
    line.posted_cost_minor = null;
    if (direction === 'credit' || payment === 'cash') {
      line.posted_base_units = null;
      const journal = tables.journal_entries.find(row => row.source_ledger_id === 'target');
      tables.journal_entries = tables.journal_entries.filter(row => row !== journal);
      tables.journal_entry_lines = tables.journal_entry_lines.filter(row => row.journal_id !== journal.id);
    }
    backup.sqliteSnapshot = snapshotFromTables(tables);
    reviewedRestore(f, backup, true);
  });
}

for (const kind of ['purchase', 'sale', 'cash-sale', 'voucher']) {
  test('JOURNAL-001 reserved ' + kind + ' cannot drop its journal and request fingerprint', t => {
    const f = fixture(t);
    if (kind === 'voucher') {
      sql.insertLedgerEntryRow(f.db, f.workspace, {id:'target', accountId:f.customer.id, accountName:f.customer.name,
        kind:'voucher', direction:'credit', payment:'cash', amount:155, currency:f.currency, entryDate:'2026-11-02'});
    } else {
      if (kind !== 'purchase') f.post('credit', 3, 100);
      f.post(kind === 'purchase' ? 'credit' : 'debit', 1, 155, '2026-11-02',
        {id:'target', payment:kind === 'cash-sale' ? 'cash' : 'credit'});
    }
    const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
    const {tables, issuedNumbers} = backup.sqliteSnapshot;
    delete tables.ledger_entries.find(row => row.id === 'target').request_fingerprint;
    const journal = tables.journal_entries.find(row => row.source_ledger_id === 'target');
    tables.journal_entries = tables.journal_entries.filter(row => row !== journal);
    tables.journal_entry_lines = tables.journal_entry_lines.filter(row => row.journal_id !== journal.id);
    backup.sqliteSnapshot = snapshotFromTables(tables, issuedNumbers);
    reviewedRestore(f, backup, true);
  });
}

test('JOURNAL-001 a reserved sale without a request fingerprint still needs its recorded cost', t => {
  const {f, sale, line, backup, tables, issuedNumbers} = archive(t);
  delete sale.request_fingerprint;
  delete line.posted_cost_minor;
  backup.sqliteSnapshot = snapshotFromTables(tables, issuedNumbers);
  reviewedRestore(f, backup, true);
});

test('INV-001 a later purchase can establish a carrying value without changing the original sale', t => {
  const f = fixture(t), old = v6Archive(f, 'credit-sale', true);
  reviewedRestore(f, old, false);
  const vendor = sql.upsertAccountRow(f.db, f.workspace, {name:'New vendor', category:'purchases', currency:f.currency});
  const item = old.sqliteSnapshot.tables.inventory_items[0];
  f.post('credit', 1, 155, '2026-11-04', {id:'new-purchase', accountId:vendor.id, accountName:vendor.name,
    warehouseId:item.warehouse_id, lines:[{inventoryItemId:item.id, itemName:item.name, unit:'each', quantity:1, price:155, total:155}]});
  const mixed = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  reviewedRestore(f, mixed, false);
  assert.equal(f.snapshot(), mixed.sqliteSnapshot.sha256);
  assert.deepEqual(Object.values(f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items').get()), [3,35500]);
  assert.equal(f.db.prepare("SELECT posted_cost_minor FROM invoice_lines WHERE entry_id='posted'").get().posted_cost_minor, null);
});

test('JOURNAL-001 a missing voucher journal leaves an audit event even without reservations', t => {
  const f = fixture(t);
  sql.insertLedgerEntryRow(f.db, f.workspace, {id:'v', accountId:f.customer.id, accountName:f.customer.name,
    kind:'voucher', direction:'credit', payment:'cash', amount:155, currency:f.currency, entryDate:'2026-11-02'});
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  const {tables} = backup.sqliteSnapshot;
  tables.journal_entries = [];
  tables.journal_entry_lines = [];
  backup.sqliteSnapshot = snapshotFromTables(tables);
  reviewedRestore(f, backup, true);
});

for (const [name, corrupt] of [
  ['missing update', t => { t.audit_log = t.audit_log.filter(e => e.action !== 'update'); }],
  ['missing posting', t => { t.audit_log = t.audit_log.filter(e => e.action !== 'post'); }],
  ['changed original amount', t => {
    const event = t.audit_log.find(e => e.table_name === 'ledger_entries' && e.action === 'insert');
    event.summary_json = JSON.stringify({...JSON.parse(event.summary_json), amount:160});
  }],
  ['changed update amount', t => { t.audit_log.find(e => e.action === 'update').summary_json = '{"amount":150,"linesUpdated":1}'; }],
  ['changed posting amount', t => { t.audit_log.find(e => e.action === 'post').summary_json = '{"amount":150}'; }],
  ['edited after posting', t => {
    const update = t.audit_log.find(e => e.action === 'update');
    t.audit_log = [...t.audit_log.filter(row => row !== update), update];
  }],
  ['changed original request', t => { t.ledger_entries[0].request_fingerprint = '0'.repeat(64); }],
]) test('JOURNAL-001 historical posted draft rejects ' + name + ' without changing any row', t => {
  const f = fixture(t), backup = v6Archive(f, 'sale-edited', true);
  const {tables} = backup.sqliteSnapshot;
  corrupt(tables);
  backup.sqliteSnapshot = snapshotFromTables(tables);
  reviewedRestore(f, backup, true);
});

test('JOURNAL-001 posting a modern draft leaves a journal audit even when reservations are stripped', t => {
  const f = fixture(t);
  sql.insertLedgerEntryRow(f.db, f.workspace, {id:'v', accountId:f.customer.id, accountName:f.customer.name,
    kind:'voucher', direction:'credit', payment:'cash', amount:155, currency:f.currency, entryDate:'2026-11-02', postingStatus:'draft'});
  sql.postDraftLedgerEntryRow(f.db, f.workspace, 'v');
  const backup = sql.exportWorkspaceJsonBackup(f.db, f.workspace);
  const {tables} = backup.sqliteSnapshot;
  tables.journal_entries = [];
  tables.journal_entry_lines = [];
  backup.sqliteSnapshot = snapshotFromTables(tables);
  reviewedRestore(f, backup, true);
});

test('JOURNAL-001 retry without a frozen hash preserves the SQL unit and line identity after reopen', t => {
  const f = fixture(t);
  const options = {id:'pack', lines:[{inventoryItemId:f.item.id, itemName:f.item.name,
    unit:'pack', unitNum:2, quantity:1, price:155, total:155}]};
  const post = input => f.post('credit', 1, 155, '2026-11-02', input);
  post(options);
  f.db.prepare("UPDATE ledger_entries SET request_fingerprint=NULL WHERE id='pack'").run();
  f.restart();
  const before = f.snapshot();
  assert.equal(post(options).id, 'pack');
  assert.throws(() => post({...options, lines:[{...options.lines[0], unitNum:1}]}), sql.SqliteValidationError);
  f.restart();
  assert.equal(f.snapshot(), before);
});

for (const migrated of [false,true]) {
  test('INV-001 unverifiable changes to both historical draft operands fail closed ' +
      (migrated ? 'after upgrade' : 'before upgrade'), t => {
    const f = fixture(t), backup = v6Archive(f, 'purchase-quantity', migrated);
    const {tables} = backup.sqliteSnapshot;
    // The original was 1 × 155. Keep the updated quantity of 2, change
    // the final price as well and reconcile every final amount and audit.
    const doc = tables.ledger_entries[0], line = tables.invoice_lines[0];
    line.price = tables.inventory_items[0].avg_cost = 165;
    doc.amount = doc.raw_madin = line.total = 330;
    for (const event of tables.audit_log) {
      if (event.table_name === 'ledger_entries' && ['update', 'post'].includes(event.action)) {
        event.summary_json = JSON.stringify({...JSON.parse(event.summary_json), amount:330});
      }
    }
    backup.sqliteSnapshot = snapshotFromTables(tables);
    reviewedRestore(f, backup, true);
  });
}

for (const migrated of [false,true]) for (const scenario of ['purchase-quantity','sale-quantity','sale-several']) {
  test('INV-001 a single unit at the full amount contradicts two booked units in ' +
      scenario + (migrated ? ' after upgrade' : ' before upgrade'), t => {
    const f = fixture(t), backup = v6Archive(f, scenario, migrated);
    const {tables} = backup.sqliteSnapshot;
    const line = tables.invoice_lines[0];
    line.quantity = 1;
    line.price = line.total;
    backup.sqliteSnapshot = snapshotFromTables(tables);
    reviewedRestore(f, backup, true);
  });
}

for (const [name, mutate] of [
  ['false original fingerprint', t => { t.ledger_entries[0].request_fingerprint = '0'.repeat(64); }],
  ['false final journal fingerprint', t => { t.journal_entries[0].request_fingerprint = '0'.repeat(64); }],
  ['no confirmed base units', t => { t.invoice_lines[0].posted_base_units = null; }],
  ['inconsistent final cost', t => { t.invoice_lines[0].unit_cost_at_sale = 55; }],
  ['same GL value with contradictory stock', t => {
    // Preserve the same 200 cost and 330 sale but contradict the card's
    // three-unit opening and one-unit closing with a one-unit movement.
    const line = t.invoice_lines[0];
    line.quantity = line.posted_base_units = 1;
    line.price = line.total;
    line.unit_cost_at_sale = 200;
  }],
  ['missing edit event', t => { t.audit_log = t.audit_log.filter(event => event.action !== 'update'); }],
  ['missing posting event', t => { t.audit_log = t.audit_log.filter(event => event.action !== 'post'); }],
]) test('JOURNAL-001 changed historical credit sale rejects ' + name, t => {
  const f = fixture(t), backup = v6Archive(f, 'sale-several', true);
  const {tables} = backup.sqliteSnapshot;
  mutate(tables);
  backup.sqliteSnapshot = snapshotFromTables(tables);
  reviewedRestore(f, backup, true);
});

test('JOURNAL-001 the same initial total cannot prove an arbitrary original quantity and price', async t => {
  const {ledgerFingerprintFromRows} = await import('../server/postingIdentity.ts');
  const f = fixture(t), backup = v6Archive(f, 'sale-several', true);
  const {tables} = backup.sqliteSnapshot;
  const doc = tables.ledger_entries[0], line = tables.invoice_lines[0];
  // Neither operand of 1.25 × 124 = 155 survives the 2 × 165 edit.
  doc.request_fingerprint = ledgerFingerprintFromRows({...doc, posting_status:'draft', amount:155},
    [{...line, quantity:1.25, price:124, total:155}]);
  backup.sqliteSnapshot = snapshotFromTables(tables);
  reviewedRestore(f, backup, true);
});

for (const [opening, contradiction] of [[3,false], [3,true], [null,false]]) {
  test('INV-001 historical purchase opening ' + opening + (contradiction ? ' with a wrong final quantity' : ''), t => {
    const f = fixture(t), backup = v6Archive(f, 'purchase-quantity', true);
    const {tables} = backup.sqliteSnapshot;
    const event = tables.audit_log.find(row => row.table_name === 'inventory_items' && row.action === 'insert');
    if (opening == null) tables.audit_log = tables.audit_log.filter(row => row !== event);
    else event.summary_json = JSON.stringify({...JSON.parse(event.summary_json), quantity:opening});
    tables.inventory_items[0].quantity = contradiction ? 4 : 5;
    tables.inventory_items[0].avg_cost = 122;
    backup.sqliteSnapshot = snapshotFromTables(tables);
    reviewedRestore(f, backup, contradiction);
    if (!contradiction) assert.equal(f.db.prepare('SELECT quantity FROM inventory_items').get().quantity, 5);
  });
}
