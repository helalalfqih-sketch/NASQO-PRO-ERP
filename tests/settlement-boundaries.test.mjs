import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as sql from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot, restoreWorkspaceSnapshot, snapshotFromTables } from '../server/workspaceSnapshot.ts';
import { getTrialBalanceReport } from '../server/financialReports.ts';

const w = sql.DEFAULT_WORKSPACE_ID;
const entryDate = '2026-03-31';
const reverse = { reversalDate: '2026-04-01' };
const local = 'ريال', usd = 'دولار';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-settlement-'));
  t.after(() => { sql.closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  const file = join(dir, 'isolated.sqlite');
  let db = sql.getSqliteDb(file);
  sql.ensureEmptyWorkspace(db, w);
  sql.upsertCurrencyRow(db, w, { name: usd, ratePrimary: 3.75, rateSecondary: 1 });
  function account(name, currency = local, cash = false) {
    return sql.upsertAccountRow(db, w, { name, currency, isCashAccount: cash, category: cash ? 'transfers' : 'clients' }).id;
  }
  const party = account('Party'), other = account('Other'), foreign = account('Foreign', usd);
  const till = account('Till', local, true);
  const cashboxId = Number(db.prepare('INSERT INTO cashboxes (workspace_id,name,currency_code,state,sort_order,account_id) VALUES (?,?,?,1,1,?)')
    .run(w, 'Register', local, till).lastInsertRowid);
  const base = { accountId: party, accountName: 'Party', kind: 'invoice', direction: 'debit',
    payment: 'credit', invoiceContent: 'free', amount: 20, currency: local, exchangeRate: 1, entryDate };
  const snapshot = () => captureWorkspaceSnapshot(db, w);
  return {
    get db() { return db; }, party, other, foreign, till, cashboxId, base,
    post(fields) { return sql.insertLedgerEntryRow(db, w, { ...base, ...fields }); },
    journal(lines) { return sql.insertJournalEntryRow(db, w, { entryDate, currency: local, lines }); },
    net(id) { return db.prepare('SELECT COALESCE(SUM(debit_minor-credit_minor),0) n FROM journal_entry_lines WHERE account_id=?').get(id).n; },
    cash() { return sql.getCashboxesReport(db, w, { currency: local }).cashboxes.find(box => box.id === cashboxId).netBalance; },
    reject(fn, expected = sql.SqliteValidationError) {
      const before = snapshot();
      assert.throws(fn, expected);
      assert.deepEqual(snapshot(), before);
    },
    reopen() {
      const before = snapshot();
      sql.closeSqliteDb();
      db = sql.getSqliteDb(file);
      assert.deepEqual(snapshot(), before);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    },
  };
}

test('Draft edits preserve omitted settlement, persist Arabic changes and clear explicit zero', t => {
  const f = setup(t);
  const { id } = f.post({ paidAmount: 3, postingStatus: 'draft' });
  const edit = fields => sql.updateLedgerEntryRow(f.db, w, id, { ...f.base, ...fields });
  assert.equal(edit({}).paidAmount, 3);
  assert.equal(edit({ paidAmount: '٧٫٠٥' }).paidAmount, 7.05);
  assert.equal(edit({ paidAmount: 0 }).paidAmount ?? 0, 0);
  edit({ paidAmount: 6.25 });
  f.reopen();
  for (let i = 0; i < 2; i++) sql.postDraftLedgerEntryRow(f.db, w, id);
  assert.equal(f.net(f.party), 1375);
  f.reopen();
});

test('Invalid settlement fails before mutation on create, draft edit and posting', t => {
  const f = setup(t);
  const { id } = f.post({ paidAmount: 5, postingStatus: 'draft' });
  f.reject(() => sql.updateLedgerEntryRow(f.db, w, id, { ...f.base, amount: 4.99 }));
  for (const fields of [{ paidAmount: 20.01 }, { paidAmount: 0.001 }, { paidAmount: 2, payment: 'cash' }]) {
    f.reject(() => f.post(fields));
    f.reject(() => sql.updateLedgerEntryRow(f.db, w, id, { ...f.base, ...fields }));
  }
  f.db.prepare('UPDATE ledger_entries SET paid_amount=21 WHERE id=?').run(id);
  f.reject(() => sql.postDraftLedgerEntryRow(f.db, w, id));
  f.reopen();
});

for (const direction of ['debit', 'credit']) {
  test('Credit ' + direction + ' settled in full clears party and records the exact payment once', t => {
    const f = setup(t);
    const args = { direction, cashboxId: f.cashboxId, paidAmount: 20, idempotencyKey: 'full' };
    const { id } = f.post(args);
    f.reopen();
    assert.equal(f.post(args).id, id);
    assert.equal(f.net(f.party), 0);
    const expected = direction === 'debit' ? 20 : -20;
    assert.equal(f.cash(), expected);
    assert.equal(f.net(f.till), expected * 100);
  });

  test('Free cash ' + direction + ' and its reversal cancel on both register and journal', t => {
    const f = setup(t);
    const { id } = f.post({ direction, cashboxId: f.cashboxId, payment: 'cash' });
    const expected = direction === 'debit' ? 20 : -20;
    assert.equal(f.cash(), expected);
    assert.equal(f.net(f.till), expected * 100);
    sql.reverseLedgerEntryRow(f.db, w, id, reverse);
    f.reopen();
    assert.equal(f.cash(), 0);
    assert.equal(f.net(f.till), 0);
  });
}

test('Generated settlement reversal rolls back on the second leg, preserves independent cash and survives restart', t => {
  const f = setup(t);
  const cashboxId = f.cashboxId;
  f.post({ id: 'sale', cashboxId, paidAmount: 6, taxAmount: 2, discount: 1 });
  f.post({ id: 'independent', kind: 'voucher', direction: 'credit', amount: 3, payment: 'cash', cashboxId });
  f.reopen();
  f.reject(() => sql.reverseLedgerEntryRow(f.db, w, 'ppv:sale', reverse));
  f.db.exec("CREATE TEMP TRIGGER fault BEFORE INSERT ON ledger_entries WHEN NEW.reversed_entry_id='ppv:sale' BEGIN SELECT RAISE(ABORT,'settlement fault'); END");
  const undo = () => sql.reverseLedgerEntryRow(f.db, w, 'sale', reverse);
  f.reject(undo, /settlement fault/);
  f.reopen();
  assert.equal(f.net(f.party), 1100);
  assert.equal(f.net(f.till), 900);
  undo();
  f.reopen();
  f.reject(undo);
  assert.equal(f.net(f.party), -300);
  assert.equal(f.cash(), 3);
  assert.equal(f.net(f.till), 300);
  assert.equal(f.db.prepare("SELECT posting_status FROM ledger_entries WHERE id='independent'").get().posting_status, 'posted');
});

test('Matching amount and party do not make an occupied settlement ID proof of payment', t => {
  const f = setup(t);
  f.post({ id: 'ppv:collision', kind: 'voucher', direction: 'credit', amount: 4, payment: 'cash',
    entryDate: '2026-01-01', counterpartAccountId: f.other });
  f.reject(() => f.post({ id: 'collision', paidAmount: 4 }));
  f.reopen();
});

test('A balance voucher has a noncash counterleg, balances the trial and reverses both sides', t => {
  const f = setup(t);
  const { id } = f.post({ kind: 'voucher', payment: 'balance', amount: 9.99 });
  const role = f.db.prepare("SELECT id FROM accounts WHERE system_posting_role='balanceVoucher' AND is_cash_account=0").get();
  assert.ok(role);
  f.reopen();
  assert.equal(f.net(role.id), -999);
  assert.equal(f.net(f.party), 999);
  assert.equal(getTrialBalanceReport(f.db, w, { currency: local }).netDifference, 0);
  sql.reverseLedgerEntryRow(f.db, w, id, reverse);
  assert.equal(f.net(role.id), 0);
  assert.equal(f.net(f.party), 0);
  assert.equal(f.cash(), 0);
});

test('Financial posting rejects wrong party, disabled register or register currency without mutation', t => {
  const f = setup(t);
  f.reject(() => f.post({ currency: usd, exchangeRate: 3.75 }));
  f.reject(() => f.post({ kind: 'voucher', currency: usd, exchangeRate: 3.75, accountId: f.foreign, payment: 'cash', cashboxId: f.cashboxId }));
  f.db.prepare('UPDATE cashboxes SET state=0 WHERE id=?').run(f.cashboxId);
  f.reject(() => f.post({ payment: 'cash', cashboxId: f.cashboxId }));
  f.reopen();
});

test('Foreign conversion rounds once at half-cent and rejects both underflow and overflow', t => {
  const f = setup(t);
  const transfer = amount => sql.insertCashTransferAtomic(f.db, w, { fromAccountId: f.foreign, toAccountId: f.party,
    fromCurrency: usd, toCurrency: local, amount, exchangeRate: 1.5, entryDate });
  f.reject(() => transfer(0.001));
  f.reject(() => transfer(80000000000000));
  const { convertedAmount, outEntry } = transfer(0.01);
  assert.equal(convertedAmount, 0.02);
  f.reopen();
  assert.equal(f.net(f.foreign), -1);
  assert.equal(f.net(f.party), 2);
  sql.reverseLedgerEntryRow(f.db, w, outEntry.id, reverse);
  assert.equal(f.net(f.foreign), 0);
  assert.equal(f.net(f.party), 0);
});

for (const error of ['null row', 'both sides', 'one account', 'foreign account', 'inexact header']) {
  test('Journal validation rejects ' + error + ' without reserving a number', t => {
    const f = setup(t);
    const pair = amount => [{ accountId: f.party, debit: amount }, { accountId: f.other, credit: amount }];
    const lines = pair(3.2);
    if (error === 'null row') lines.push(null);
    if (error === 'both sides') lines[0].credit = 0.001;
    if (error === 'one account') lines[1].accountId = f.party;
    if (error === 'foreign account') lines[1].accountId = f.foreign;
    if (error === 'inexact header') lines.splice(0, 2, ...pair(45035996273704.95), ...pair(45035996273704.96));
    f.reject(() => f.journal(lines));
    assert.equal(f.journal(pair(3.2)).entryNumber, 1);
  });
}

test('Unverified or differently denominated stock cannot be posted at par, including cash and FX', t => {
  const f = setup(t);
  const { id: warehouseId } = sql.upsertWarehouseRow(f.db, w, { name: 'Store', isDefault: true });
  const product = sql.insertInventoryItemRow(f.db, w, { warehouseId, currencyCode: local,
    name: 'Item', unit: 'حبة', quantity: 2, avgCost: 10 });
  const sale = { invoiceContent: 'items', warehouseId, lines: [
    { inventoryItemId: product.id, itemName: product.name, quantity: 1, price: 20, unit: 'حبة' },
  ] };
  const foreign = { ...sale, accountId: f.foreign, currency: usd, exchangeRate: 3.75 };
  for (const direction of ['credit', 'debit']) {
    f.reject(() => f.post({ ...foreign, direction }));
    const draft = f.post({ ...foreign, direction, postingStatus: 'draft' });
    f.reject(() => sql.postDraftLedgerEntryRow(f.db, w, draft.id));
  }
  for (const [currency, fields] of [[local, sale], [usd, foreign]]) {
    f.db.prepare('UPDATE inventory_items SET currency_code=?,quantity_unverified=1 WHERE id=?').run(currency, product.id);
    for (const payment of ['cash', 'credit']) f.reject(() => f.post({ ...fields, payment }));
  }
  f.reopen();
});

test('A pre-link settlement needs the matching creation audit and an intact source journal', t => {
  const f = setup(t);
  f.post({ id: 'old', paidAmount: 6 });
  f.db.exec("UPDATE ledger_entries SET original_invoice_id=NULL WHERE id='ppv:old'");
  const undo = () => sql.reverseLedgerEntryRow(f.db, w, 'old', reverse);
  const journal = f.db.prepare("SELECT id,total_debit_minor FROM journal_entries WHERE source_ledger_id='ppv:old'").get();
  f.db.prepare('UPDATE journal_entries SET total_debit_minor=601 WHERE id=?').run(journal.id);
  f.reject(undo);
  f.db.prepare('UPDATE journal_entries SET total_debit_minor=? WHERE id=?').run(journal.total_debit_minor, journal.id);
  const audit = f.db.prepare("SELECT summary_json FROM audit_log WHERE row_id='ppv:old' AND action='insert_partial_payment'").get();
  f.db.exec("UPDATE audit_log SET summary_json='{}' WHERE row_id='ppv:old'");
  f.reject(undo);
  f.db.prepare("UPDATE audit_log SET summary_json=? WHERE row_id='ppv:old' AND action='insert_partial_payment'").run(audit.summary_json);
  undo();
  f.reopen();
  assert.equal(f.net(f.party), 0);
});

test('A legitimate historical journal still reverses in its original currency after a master change', t => {
  const f = setup(t);
  const pair = [{ accountId: f.party, debit: 8 }, { accountId: f.other, credit: 8 }];
  const { id } = f.journal(pair);
  f.db.prepare('UPDATE accounts SET currency=? WHERE id=?').run(usd, f.other);
  f.reject(() => f.journal(pair));
  const { reversal } = sql.reverseJournalEntryRow(f.db, w, id, reverse);
  assert.equal(reversal.currency, local);
  f.reopen();
  assert.equal(f.net(f.party), 0);
  assert.equal(f.net(f.other), 0);
});

test('Paired settlement survives exact restore without audit rows and fails closed on missing payment', t => {
  const f = setup(t);
  f.post({ id: 'source', paidAmount: 1.25 });
  const backup = sql.exportWorkspaceJsonBackup(f.db, w);
  f.db.exec("UPDATE journal_entries SET source_ledger_id=NULL WHERE source_ledger_id='ppv:source'; UPDATE ledger_entries SET id='broken-link' WHERE id='ppv:source'");
  const undo = () => sql.reverseLedgerEntryRow(f.db, w, 'source', reverse);
  f.reject(undo);
  sql.restoreUnifiedJsonBundle(f.db, w, backup);
  assert.equal(f.db.prepare("SELECT original_invoice_id FROM ledger_entries WHERE id='ppv:source'").get().original_invoice_id, 'source');
  f.db.exec("UPDATE audit_log SET action='legacy-session' WHERE action='insert_partial_payment'");
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='insert_partial_payment'").get().n, 0);
  undo();
  f.reopen();
  assert.equal(f.net(f.party), 0);
});

for (const boundary of ['quantity', 'price', 'bonus', 'draft edit', 'draft post', 'draft line']) {
  test('Receipt operands and journal reconcile exactly at ' + boundary + ' boundary', t => {
    const f = setup(t);
    const { id: warehouseId } = sql.upsertWarehouseRow(f.db, w, { name: 'Store', isDefault: true });
    const item = sql.insertInventoryItemRow(f.db, w, { warehouseId, name: 'Raw', unit: 'حبة', quantity: 0, avgCost: 0 });
    const header = { ...f.base, direction: 'credit', warehouseId, invoiceContent: 'items', amount: 10 };
    const line = { inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 10, unit: item.unit };
    if (boundary.startsWith('draft')) {
      const draft = f.post({ ...header, lines: [line], postingStatus: 'draft' });
      if (boundary === 'draft edit') {
        f.reject(() => sql.updateLedgerEntryRow(f.db, w, draft.id, { ...header, amount: 10.01 }));
        sql.postDraftLedgerEntryRow(f.db, w, draft.id);
        assert.equal(f.net(f.party), -1000);
        assert.equal(f.db.prepare('SELECT valuation_minor FROM inventory_items WHERE id=?').get(item.id).valuation_minor, 1000);
      } else {
        if (boundary === 'draft post') f.db.prepare('UPDATE ledger_entries SET amount=10.01 WHERE id=?').run(draft.id);
        else f.db.prepare('UPDATE invoice_lines SET quantity=0 WHERE entry_id=?').run(draft.id);
        f.reject(() => sql.postDraftLedgerEntryRow(f.db, w, draft.id));
      }
    } else {
      const operands = boundary === 'quantity' ? { quantity: 0.00001, price: 100000 } :
        boundary === 'price' ? { quantity: 100000, price: 0.00001 } : { quantity: 1, price: 1, bonus: 0.00001 };
      f.reject(() => f.post({ ...header, amount: 1, lines: [{ ...line, ...operands }] }));
    }
    f.reopen();
  });
}

for (const [kind, payment] of [['transfer', 'cash'], ['currency', 'cash'], ['currency', 'balance'], ['opening', 'balance']]) {
  for (const direction of ['debit', 'credit']) {
    test(kind + ' ' + payment + ' ' + direction + ' reconciles the register, trial, snapshot and reversal', t => {
      const f = setup(t);
      const sign = direction === 'debit' ? 1 : -1;
      const role = kind === 'currency' ? 'currencyClearing' : 'opening';
      const isCash = payment === 'cash';
      const expectedParty = kind === 'currency' && isCash ? 0 : 37594 * sign;
      const expectedTill = !isCash ? 0 : (kind === 'transfer' ? -37594 : 37594) * sign;
      const payload = { kind, payment, direction, amount: 375.94, invoiceContent: 'none', idempotencyKey: 'control',
        exchangeRate: kind === 'currency' ? 3.75 : 1, ...(isCash ? { cashboxId: f.cashboxId } : {}) };
      const { id } = f.post(payload);
      const backup = sql.exportWorkspaceJsonBackup(f.db, w);
      sql.restoreUnifiedJsonBundle(f.db, w, backup);
      f.reopen();
      assert.equal(f.post(payload).id, id);
      assert.equal(f.net(f.party), expectedParty);
      assert.equal(f.net(f.till), expectedTill);
      assert.equal(f.cash(), expectedTill / 100);
      if (kind !== 'transfer') {
        const offset = f.db.prepare('SELECT id FROM accounts WHERE system_posting_role=? AND is_cash_account=0').get(role);
        assert.ok(offset);
        assert.equal(f.net(offset.id), -37594 * sign);
      }
      const journal = f.db.prepare('SELECT * FROM journal_entries WHERE source_ledger_id=?').get(id);
      assert.equal(journal.total_debit_minor, 37594);
      assert.equal(journal.total_credit_minor, 37594);
      assert.equal(journal.exchange_rate, payload.exchangeRate);
      assert.equal(getTrialBalanceReport(f.db, w, { currency: local }).netDifference, 0);
      sql.reverseLedgerEntryRow(f.db, w, id, reverse);
      f.reject(() => sql.reverseLedgerEntryRow(f.db, w, id, reverse));
      sql.restoreUnifiedJsonBundle(f.db, w, sql.exportWorkspaceJsonBackup(f.db, w));
      f.reopen();
      assert.equal(f.net(f.party), 0);
      assert.equal(f.net(f.till), 0);
      assert.equal(f.cash(), 0);
    });
  }
}

test('Invalid remittance, opening and exchange combinations fail before mutation', t => {
  const f = setup(t);
  const cash = { invoiceContent: 'none', payment: 'cash', cashboxId: f.cashboxId };
  for (const fields of [
    { kind: 'transfer', counterpartAccountId: f.other }, { kind: 'transfer', cashboxId: undefined },
    { kind: 'currency', exchangeRate: undefined }, { kind: 'currency', exchangeRate: 0 },
    { kind: 'currency', exchangeRate: 3.75, payment: 'balance' }, { kind: 'currency', accountId: f.foreign },
    { kind: 'opening' }, { kind: 'opening', payment: 'balance', cashboxId: undefined, taxAmount: 1 },
  ]) f.reject(() => f.post({ ...cash, ...fields }));
  f.reopen();
});

for (const kind of ['transfer', 'currency', 'opening']) {
  test(kind + ' draft enforces the period lock and rejects inconsistent restored legs or reverse links', t => {
    const f = setup(t);
    const payment = kind === 'opening' ? 'balance' : 'cash';
    const request = { kind, invoiceContent: 'none', postingStatus: 'draft', payment,
      exchangeRate: 3.75, ...(payment === 'cash' ? { cashboxId: f.cashboxId } : {}) };
    const { id } = f.post(request);
    sql.setWorkspaceClosedUntilDate(f.db, w, entryDate);
    f.reject(() => sql.postDraftLedgerEntryRow(f.db, w, id));
    sql.setWorkspaceClosedUntilDate(f.db, w, null);
    sql.postDraftLedgerEntryRow(f.db, w, id);
    sql.reverseLedgerEntryRow(f.db, w, id, reverse);
    const snapshot = captureWorkspaceSnapshot(f.db, w);
    for (const corrupt of [
      t => { t.journal_entry_lines[0].account_id = f.other; },
      t => { t.journal_entries[0].transfer_peer_id = 'missing'; },
      t => { t.ledger_entries[0].reversal_entry_id = 'missing'; },
      t => { t.journal_entries[0].reversal_journal_id = 'missing'; },
      t => { t.ledger_entries[0].amount = 20.01; },
      t => { t.ledger_entries[0].posting_status = t.journal_entries[0].posting_status = 'posted'; },
    ]) {
      const { tables, issuedNumbers } = structuredClone(snapshot);
      corrupt(tables);
      f.reject(() => restoreWorkspaceSnapshot(f.db, w, snapshotFromTables(tables, issuedNumbers)));
    }
    restoreWorkspaceSnapshot(f.db, w, snapshot);
    f.reopen();
  });
}

test('A paired cash-transfer retry key cannot be replayed as an unrelated remittance', t => {
  const f = setup(t);
  const input = { fromAccountId: f.party, toAccountId: f.other, amount: 20,
    fromCurrency: local, entryDate, details: 'Cash move', idempotencyKey: 'pair' };
  const pair = sql.insertCashTransferAtomic(f.db, w, input);
  f.reject(() => f.post({ kind: 'transfer', typeLabel: 'تحويل صادر', payment: 'cash',
    invoiceContent: 'none', details: input.details, idempotencyKey: 'pair:out' }));
  f.reopen();
  assert.equal(sql.insertCashTransferAtomic(f.db, w, input).outEntry.id, pair.outEntry.id);
});

for (const key of ["amount", "taxAmount", "discount", "paidAmount", "lineDiscount", "debit", "transfer"]) {
  test("Reject sub-cent " + key + " without changing stored documents or balances", t => {
    const f = setup(t);
    const value = "١٫٠٠٤";
    if (key === "debit") {
      f.reject(() => f.journal([{ accountId: f.party, debit: value }, { accountId: f.other, credit: "1.00" }]));
    } else if (key === "transfer") {
      f.reject(() => sql.insertCashTransferAtomic(f.db, w, {
        fromAccountId: f.foreign, toAccountId: f.party, fromCurrency: usd, toCurrency: local, amount: value, exchangeRate: 1.5, entryDate
      }));
    } else if (key === "lineDiscount") {
      f.reject(() => f.post({ lines: [{ itemName: "Service", price: 21, quantity: 1, discount: value }] }));
    } else {
      f.reject(() => f.post({ [key]: value, cashboxId: f.cashboxId }));
    }
  });
}

test('A restored catalogue starts a separate live balance only on an evidenced new purchase', t => {
  const f = setup(t);
  const { id: warehouseId } = sql.upsertWarehouseRow(f.db, w, { name: 'Store', isDefault: true });
  const product = sql.insertInventoryItemRow(f.db, w, { warehouseId, currencyCode: local,
    name: 'Imported item', unit: 'حبة', quantity: 0, avgCost: 123.4567, quantityUnverified: true });
  const digest = '12bc'.repeat(16);
  const id = 'sp_inv_20';
  f.db.prepare('UPDATE inventory_items SET id=?,legacy_id=20,legacy_ref=? WHERE id=?')
    .run(id, digest.slice(0,12) + ':products:20', product.id);
  const order = { direction: 'credit', invoiceContent: 'items', warehouseId, lines: [
    { inventoryItemId: id, itemName: product.name, quantity: 2, price: 10, unit: 'حبة' },
  ] };
  const state = () => f.db.prepare('SELECT * FROM inventory_items WHERE id=?').get(id);
  f.reject(() => f.post(order));
  f.db.prepare("INSERT INTO legacy_imports (id,workspace_id,source_name,source_format,source_sha256,imported_at) VALUES ('import',?,'test','legacy_sqlite_file',?,?)")
    .run(w, digest, entryDate);
  f.reject(() => f.post({ ...order, direction:'debit' }));
  f.db.exec('UPDATE inventory_items SET quantity=1');
  f.reject(() => f.post(order));
  f.db.exec('UPDATE inventory_items SET quantity=0');
  f.reject(() => f.post({ ...order, accountId:f.foreign, currency:usd, exchangeRate:3.75 }));
  const other = sql.upsertWarehouseRow(f.db,w,{ name: 'Legacy branch' }).id;
  f.db.prepare(`INSERT INTO ledger_entries
    (id,workspace_id,account_id,account_name,kind,type_label,payment,direction,amount,warehouse_id,
    invoice_content,entry_number,entry_date,doc_type,source_origin,created_at_ms)
    VALUES ('old',?,?,'Party','invoice','Imported','credit','credit',300,?,'items',500,'2026-01-01',3,'legacy_sqlite',1)`)
    .run(w,f.party,other);
  f.db.prepare(`INSERT INTO invoice_lines
    (workspace_id,entry_id,inventory_item_id,warehouse_id,quantity,price,total) VALUES (?,'old',?,?,30,10,300)`)
    .run(w,id,other);
  const tx = f.db.prepare(`INSERT INTO stock_transfers
    (workspace_id,from_warehouse_id,to_warehouse_id,transfer_date,legacy_id) VALUES (?,?,?,'2026-02-01',7)`)
    .run(w,other,warehouseId);
  f.db.prepare('INSERT INTO stock_transfer_lines (workspace_id,transfer_id,inventory_item_id,quantity) VALUES (?,?,?,4)')
    .run(w,tx.lastInsertRowid,id);
  const draft = f.post({ ...order, postingStatus: 'draft' });
  assert.equal(state().quantity_unverified,1);
  sql.postDraftLedgerEntryRow(f.db,w,draft.id);
  const current = state();
  assert.deepEqual([current.quantity,current.avg_cost,current.valuation_minor,current.catalog_reference_cost,
    current.legacy_stock_pending,current.quantity_unverified],[2,10,2000,123.4567,1,0]);
  assert.equal(sql.getFullWorkspaceBundle(f.db,w).inventory[0].legacyStockPending,true);
  const report = (wh, fromDate) => sql.getInventoryMovementsReport(f.db,w,
    { itemId:id, warehouseId:wh, fromDate, profitBasis:'cost' });
  for (const fromDate of [undefined, '2026-03-01', '2026-04-01']) {
    for (const [wh,expected] of [[warehouseId,2],[other,0]]) {
      const row = report(wh,fromDate).itemRows.find(i=>i.id===id);
      assert.deepEqual([row.availableQty,row.remainingValue],[expected,expected*10]);
    }
  }
  // The historical documents remain inspectable even when excluded from live stock.
  assert.ok(report(other).movements.some(m => m.refId==='old'));
  assert.ok(report(warehouseId).movements.some(m => m.source==='transfer'));
  const snap = captureWorkspaceSnapshot(f.db,w);
  for (const corrupt of [
    tables => { delete tables.inventory_items[0].legacy_stock_pending; },
    tables => { tables.inventory_items[0].quantity_unverified=1; },
    tables => { tables.audit_log=tables.audit_log.filter(row => row.action!=='first_live_purchase'); },
  ]) {
    const tables = structuredClone(snap.tables);
    corrupt(tables);
    f.reject(() => restoreWorkspaceSnapshot(f.db,w,snapshotFromTables(tables,snap.issuedNumbers)));
  }
  const packet = sql.exportWorkspaceJsonBackup(f.db,w);
  delete packet.sqliteSnapshot;
  f.reject(() => sql.restoreUnifiedJsonBundle(f.db,w,packet));
  restoreWorkspaceSnapshot(f.db,w,snap);
  assert.deepEqual(state(),current);
  f.reopen();
  f.reject(() => f.post({ ...order,direction:'debit',amount:30,lines:[{ ...order.lines[0],quantity:3 }] }));
  const sale = f.post({ ...order,direction:'debit' });
  assert.equal(state().valuation_minor,0);
  sql.reverseLedgerEntryRow(f.db,w,sale.id,reverse);
  assert.equal(state().valuation_minor,2000);
  sql.reverseLedgerEntryRow(f.db,w,draft.id,reverse);
  assert.equal(state().quantity,0);
  assert.equal(state().valuation_minor,0);
  assert.equal(state().legacy_stock_pending,1);
  assert.equal(state().catalog_reference_cost,123.4567);
  f.reopen();
});

test('Operational stock creation posts opening equity once, protects the cutoff and survives later receipts', t => {
  const f = setup(t);
  const { id: warehouseId } = sql.upsertWarehouseRow(f.db, w, { name: 'Main', isDefault: true });
  const create = fields => sql.createInventoryItemRow(f.db,w,{ name:'Material',unit:'حبة',warehouseId,quantity:5,avgCost:10,...fields });
  for (const bad of [{quantity:null},{quantity:0.00001},{avgCost:0},{avgCost:'1,23'},{quantityUnverified:true},
    {isActive:false},{quantity:0.0001,avgCost:1},{legacyStockPending:true}]) f.reject(()=>create(bad));
  const stock = () => f.db.prepare(`SELECT SUM(l.debit_minor-l.credit_minor) AS net FROM journal_entry_lines l
    JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id WHERE a.system_posting_role='inventory'`).get().net;
  const today = sql.workspaceBusinessDate(f.db,w);
  sql.setWorkspaceClosedUntilDate(f.db,w,today);
  f.reject(()=>create({}));
  const empty = create({quantity:0,warehouseId:undefined});
  assert.equal(empty.quantity,0);
  assert.equal(stock(),null);
  sql.setWorkspaceClosedUntilDate(f.db,w,null);
  const item = create({quantity:'٥',avgCost:'١٠'});
  const value = () => f.db.prepare('SELECT valuation_minor FROM inventory_items WHERE id=?').get(item.id).valuation_minor;
  assert.deepEqual([value(),stock()],[5000,5000]);
  const journal = f.db.prepare('SELECT id,total_debit_minor,total_credit_minor FROM journal_entries').get();
  assert.deepEqual([journal.total_debit_minor,journal.total_credit_minor],[5000,5000]);
  f.reject(()=>sql.reverseJournalEntryRow(f.db,w,journal.id,{reversalDate:today}));
  f.post({direction:'credit',entryDate:today,invoiceContent:'items',warehouseId,amount:40,
    lines:[{inventoryItemId:item.id,itemName:item.name,quantity:2,price:20,unit:'حبة'}]});
  assert.deepEqual([value(),stock()],[9000,9000]);
  const pack = captureWorkspaceSnapshot(f.db,w);
  for (const patch of [{quantity_unverified:1},{valuation_minor:null},{valuation_minor:2500},{quantity:2}]) {
    const tables = structuredClone(pack.tables);
    Object.assign(tables.inventory_items.find(row=>row.id===item.id),patch);
    f.reject(()=>restoreWorkspaceSnapshot(f.db,w,snapshotFromTables(tables,pack.issuedNumbers)));
  }
  restoreWorkspaceSnapshot(f.db,w,pack);
  const row = sql.getInventoryMovementsReport(f.db,w,{warehouseId,profitBasis:'cost'}).itemRows.find(row=>row.id===item.id);
  assert.deepEqual([row.openingQty,row.availableQty,row.remainingValue,stock()],[5,7,90,9000]);
  assert.equal(getTrialBalanceReport(f.db,w,{currency:local}).netDifference,0);
  const tiny = create({quantity:0.0001,avgCost:100});
  f.reject(()=>sql.deleteInventoryCatalogRow(f.db,w,tiny.id));
  f.reopen();
  assert.equal(stock(),9001);
});

test('A native receipt with no prior count cannot be downgraded to an estimated card on restore', t => {
  const f = setup(t);
  const { id: warehouseId } = sql.upsertWarehouseRow(f.db,w,{name:'Store'});
  const item = sql.createInventoryItemRow(f.db,w,{name:'Empty',quantity:0,avgCost:0,warehouseId});
  const buy = () => f.post({direction:'credit',invoiceContent:'items',warehouseId,amount:40,
    lines:[{inventoryItemId:item.id,itemName:item.name,quantity:2,price:20,unit:item.unit}]});
  buy();
  const pack = captureWorkspaceSnapshot(f.db,w);
  assert.equal(pack.tables.audit_log.some(e=>e.action==='stock-count'),false);
  buy();
  for (const patch of [{quantity_unverified:1},{valuation_minor:null},{valuation_minor:4001},{quantity:3}]) {
    const tables = structuredClone(pack.tables);
    Object.assign(tables.inventory_items.find(row=>row.id===item.id),patch);
    f.reject(()=>restoreWorkspaceSnapshot(f.db,w,snapshotFromTables(tables,pack.issuedNumbers)));
  }
  restoreWorkspaceSnapshot(f.db,w,pack);
  buy();
  f.reopen();
  const row = f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
  assert.deepEqual([row.quantity,row.valuation_minor],[4,8000]);
});
