import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  closeSqliteDb,
  ensureEmptyWorkspace,
  exportWorkspaceJsonBackup,
  getSqliteDb,
  insertInventoryItemRow,
  insertJournalEntryRow,
  insertLedgerEntryRow,
  postDraftLedgerEntryRow,
  reverseJournalEntryRow,
  reverseLedgerEntryRow,
  setWorkspaceClosedUntilDate,
  upsertAccountRow,
  upsertWarehouseRow,
} from '../server/sqliteDb.ts';
import { getTrialBalanceReport } from '../server/financialReports.ts';

const ws = 'qa-journal-001-matrix';

function assertAllJournalsBalanced(db: ReturnType<typeof getSqliteDb>) {
  const headers = db
    .prepare('SELECT id, total_debit_minor, total_credit_minor FROM journal_entries WHERE workspace_id = ?')
    .all(ws) as Array<{ id: string; total_debit_minor: number; total_credit_minor: number }>;
  for (const h of headers) {
    assert.equal(h.total_debit_minor, h.total_credit_minor, `Header unbalanced for ${h.id}`);
    const sums = db
      .prepare(
        `SELECT COALESCE(SUM(debit_minor), 0) AS d, COALESCE(SUM(credit_minor), 0) AS c, COUNT(*) AS n
         FROM journal_entry_lines WHERE workspace_id = ? AND journal_id = ?`,
      )
      .get(ws, h.id) as { d: number; c: number; n: number };
    assert.ok(sums.n >= 2, `Orphaned/single-leg journal ${h.id}`);
    assert.equal(sums.d, sums.c, `Line Σ Debit - Σ Credit != 0 for ${h.id}`);
    assert.equal(sums.d, h.total_debit_minor, `Line sum != header total for ${h.id}`);
  }
  const orphans = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM journal_entry_lines l
       LEFT JOIN journal_entries j ON j.id = l.journal_id AND j.workspace_id = l.workspace_id
       WHERE l.workspace_id = ? AND j.id IS NULL`,
    )
    .get(ws) as { cnt: number };
  assert.equal(orphans.cnt, 0, 'Found orphaned journal_entry_lines');
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
}

test('JOURNAL-001: standalone multi-line, multi-currency, reversal, and idempotent retry matrix', () => {
  const db = getSqliteDb(':memory:');
  try {
    ensureEmptyWorkspace(db, ws);
    const cashSar = upsertAccountRow(db, ws, { name: 'صندوق ريال', category: 'shop', currency: 'ريال', isCashAccount: true });
    const revSar = upsertAccountRow(db, ws, { name: 'إيرادات', category: 'sales', currency: 'ريال' });
    const taxSar = upsertAccountRow(db, ws, { name: 'ضريبة مخرجات', category: 'shop', currency: 'ريال' });
    const cashUsd = upsertAccountRow(db, ws, { name: 'صندوق دولار', category: 'shop', currency: 'دولار', isCashAccount: true });
    const clientUsd = upsertAccountRow(db, ws, { name: 'عميل دولار', category: 'clients', currency: 'دولار' });

    // 1. Multi-line compound journal (Cash = Revenue + Tax, exact Σ Debit = Σ Credit)
    const j1 = insertJournalEntryRow(db, ws, {
      idempotencyKey: 'j001-compound-1',
      entryDate: '2026-12-01',
      description: 'قيد مركب مبيعات وضريبة',
      currency: 'ريال',
      lines: [
        { accountId: cashSar.id, debit: 115.55 },
        { accountId: revSar.id, credit: 100.48 },
        { accountId: taxSar.id, credit: 15.07 },
      ],
    });
    assert.equal(j1.totalDebit, 115.55);
    assert.equal(j1.totalCredit, 115.55);

    // 2. Idempotent retry with identical payload returns same journal without duplication
    const j1Retry = insertJournalEntryRow(db, ws, {
      idempotencyKey: 'j001-compound-1',
      entryDate: '2026-12-01',
      description: 'قيد مركب مبيعات وضريبة',
      currency: 'ريال',
      lines: [
        { accountId: cashSar.id, debit: 115.55 },
        { accountId: revSar.id, credit: 100.48 },
        { accountId: taxSar.id, credit: 15.07 },
      ],
    });
    assert.equal(j1Retry.id, j1.id);

    // 3. Unbalanced journal rejected atomically (zero mutation)
    const snapBeforeReject = exportWorkspaceJsonBackup(db, ws).sqliteSnapshot;
    assert.throws(
      () =>
        insertJournalEntryRow(db, ws, {
          idempotencyKey: 'j001-unbalanced',
          entryDate: '2026-12-01',
          description: 'قيد غير متوازن',
          currency: 'ريال',
          lines: [
            { accountId: cashSar.id, debit: 100.01 },
            { accountId: revSar.id, credit: 100.0 },
          ],
        }),
      /متوازن|توازن/,
    );
    assert.deepEqual(exportWorkspaceJsonBackup(db, ws).sqliteSnapshot, snapBeforeReject);

    // 4. Multi-currency USD journal with explicit FX rate
    const jUsd = insertJournalEntryRow(db, ws, {
      idempotencyKey: 'j001-usd-1',
      entryDate: '2026-12-02',
      description: 'تحصيل عميل دولار',
      currency: 'دولار',
      exchangeRate: 3.75,
      lines: [
        { accountId: cashUsd.id, debit: 200.25 },
        { accountId: clientUsd.id, credit: 200.25 },
      ],
    });
    assert.equal(jUsd.totalDebit, 200.25);
    assert.equal(jUsd.totalCredit, 200.25);
    assert.equal(jUsd.exchangeRate, 3.75);

    // 5. Reversal of standalone journal nets Trial Balance to exact 0
    const { reversal } = reverseJournalEntryRow(db, ws, j1.id, { reversalDate: '2026-12-03' });
    assert.equal(reversal.totalDebit, 115.55);
    assert.equal(reversal.totalCredit, 115.55);
    // Double reversal rejected
    assert.throws(() => reverseJournalEntryRow(db, ws, j1.id, { reversalDate: '2026-12-04' }));

    const tbSar = getTrialBalanceReport(db, ws, { currency: 'ريال' });
    assert.equal(tbSar.netDifference, 0);
    assert.equal(tbSar.totalClosingDebit, 0);
    assert.equal(tbSar.totalClosingCredit, 0);

    const tbUsd = getTrialBalanceReport(db, ws, { currency: 'دولار' });
    assert.equal(tbUsd.netDifference, 0);

    assertAllJournalsBalanced(db);
  } finally {
    closeSqliteDb();
  }
});

// These oracles use independently specified minor-unit amounts. Production
// money/conversion/valuation helpers are deliberately not imported here.
type PostingDb = ReturnType<typeof getSqliteDb>;
type PostingInput = Parameters<typeof insertLedgerEntryRow>[2];
type ExactLeg = [accountId: string, debitMinor: number, creditMinor: number];

function typedCanonicalDatabase(db: PostingDb) {
  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'
    AND (name NOT LIKE 'sqlite_%' OR name='sqlite_sequence') ORDER BY name`).all() as { name: string }[];
  return tables.map(({ name }) => {
    const columns = (db.prepare(`PRAGMA table_info(${quote(name)})`).all() as { name: string }[]).map(c => c.name);
    const query = columns.flatMap((column, index) => [quote(column), `typeof(${quote(column)}) AS "__type_${index}"`]);
    const rows = db.prepare(`SELECT ${query.join(',')} FROM ${quote(name)}`).all();
    return [name, rows.map(row => JSON.stringify(columns.map((column, index) => [
      column, row[`__type_${index}`], row[column] instanceof Uint8Array
        ? Buffer.from(row[column] as Uint8Array).toString('hex') : row[column],
    ]))).sort()];
  });
}

function journalFixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nasqo-journal-independent-'));
  const file = path.join(dir, 'synthetic.sqlite');
  let db = getSqliteDb(file);
  t.after(() => { closeSqliteDb(); fs.rmSync(dir, { recursive: true, force: true }); });
  ensureEmptyWorkspace(db, ws);
  const customer = upsertAccountRow(db, ws, { name: 'QA party', category: 'clients', currency: 'ريال' });
  const supplier = upsertAccountRow(db, ws, { name: 'QA party', category: 'purchases', currency: 'ريال' });
  const decoy = upsertAccountRow(db, ws, { name: 'QA party', category: 'clients', currency: 'ريال' });
  const till = upsertAccountRow(db, ws, { name: 'QA register', category: 'shop', currency: 'ريال', isCashAccount: true });
  upsertAccountRow(db, ws, { name: 'QA register', category: 'shop', currency: 'ريال', isCashAccount: true });
  // Existing tests use an explicit cashbox/account reference fixture. No
  // account balance, financial posting or system-role mapping is seeded here.
  const cashboxId = Number(db.prepare(`INSERT INTO cashboxes
    (workspace_id,name,currency_code,state,sort_order,account_id) VALUES (?,?,?,1,1,?)`)
    .run(ws, 'QA register', 'ريال', till.id).lastInsertRowid);
  const warehouse = upsertWarehouseRow(db, ws, { name: 'QA warehouse' });
  const item = insertInventoryItemRow(db, ws, { name: 'QA item', warehouseId: warehouse.id,
    quantity: 0, avgCost: 0, unit: 'حبة', currencyCode: 'ريال', defaultPurchasePrice: 30, sellingPrice: 50 });
  const snapshot = () => typedCanonicalDatabase(db);
  const defaults = () => ({ ...db.prepare(`SELECT default_purchase_price_minor,selling_price,currency_code,
    default_unit FROM inventory_items WHERE workspace_id=? AND id=?`).get(ws, item.id) });
  const originalDefaults = defaults();
  return {
    get db() { return db; }, customer, supplier, decoy, till, cashboxId, warehouse, item, snapshot,
    input(side: 'purchase' | 'sale', id: string, quantity: number, price: number, extra: Partial<PostingInput> = {}): PostingInput {
      const party = side === 'purchase' ? supplier : customer;
      return { id, idempotencyKey: id, accountId: party.id, accountName: party.name,
        kind: 'invoice', direction: side === 'purchase' ? 'credit' : 'debit', payment: 'credit',
        currency: 'ريال', exchangeRate: 1, entryDate: '2026-12-01', invoiceContent: 'items', warehouseId: warehouse.id,
        amount: quantity * price, lines: [{ inventoryItemId: item.id, itemName: item.name,
          unit: 'حبة', unitNum: 1, quantity, price, total: quantity * price }], ...extra };
    },
    role(role: string) {
      const rows = db.prepare(`SELECT id,currency,system_posting_role FROM accounts
        WHERE workspace_id=? AND currency='ريال' AND system_posting_role=?`).all(ws, role);
      assert.equal(rows.length, 1, `Exactly one stable ${role} account is required`);
      return String(rows[0].id);
    },
    stock(quantity: number, valueMinor: number | null) {
      assert.deepEqual({ ...db.prepare(`SELECT quantity,valuation_minor,warehouse_id,currency_code
        FROM inventory_items WHERE workspace_id=? AND id=?`).get(ws, item.id) },
      { quantity, valuation_minor: valueMinor, warehouse_id: warehouse.id, currency_code: 'ريال' });
      assert.deepEqual(defaults(), originalDefaults, 'Manual invoice prices cannot update catalog defaults');
    },
    line(id: string, quantity: number, price: number, costMinor: number) {
      const rows = db.prepare(`SELECT inventory_item_id,warehouse_id,unit_num,quantity,price,total,
        posted_base_units,posted_cost_minor FROM invoice_lines WHERE workspace_id=? AND entry_id=?`).all(ws, id);
      assert.deepEqual(rows.map(row => ({ ...row })), [{ inventory_item_id: item.id,
        warehouse_id: warehouse.id, unit_num: 1, quantity, price, total: quantity * price,
        posted_base_units: quantity, posted_cost_minor: costMinor }]);
    },
    reject(operation: () => unknown, message?: RegExp) {
      const before = snapshot();
      if (message) assert.throws(operation, message); else assert.throws(operation);
      assert.deepEqual(snapshot(), before, 'Rejected operation changed typed durable records or number reservations');
    },
    reopen() {
      const before = snapshot();
      closeSqliteDb(); db = getSqliteDb(file);
      assert.deepEqual(snapshot(), before, 'Exact typed records changed across SQLite close/reopen');
      assertAllJournalsBalanced(db);
    },
  };
}

function assertExactPosting(db: PostingDb, sourceId: string, expected: ExactLeg[]) {
  const headers = db.prepare(`SELECT id,currency,source_ledger_id,total_debit_minor,total_credit_minor,
    reversed_journal_id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?`).all(ws, sourceId);
  assert.equal(headers.length, 1, 'Every supported source document must have one journal');
  const header = headers[0];
  assert.equal(header.currency, 'ريال');
  assert.equal(header.source_ledger_id, sourceId);
  const rows = db.prepare(`SELECT account_id,debit_minor,credit_minor,
    typeof(debit_minor) AS debit_type,typeof(credit_minor) AS credit_type
    FROM journal_entry_lines WHERE workspace_id=? AND journal_id=?`).all(ws, String(header.id));
  for (const row of rows) {
    assert.equal(row.debit_type, 'integer'); assert.equal(row.credit_type, 'integer');
    assert.ok(Number.isSafeInteger(row.debit_minor)); assert.ok(Number.isSafeInteger(row.credit_minor));
  }
  const sort = (a: ExactLeg, b: ExactLeg) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2];
  const actual = rows.map(row => [String(row.account_id), Number(row.debit_minor), Number(row.credit_minor)] as ExactLeg);
  assert.deepEqual(actual.sort(sort), [...expected].sort(sort), `Wrong account or posting amount for ${sourceId}`);
  const debit = expected.reduce((sum, leg) => sum + BigInt(leg[1]), 0n);
  const credit = expected.reduce((sum, leg) => sum + BigInt(leg[2]), 0n);
  assert.equal(debit, credit, 'Independent expected ledger is unbalanced');
  assert.equal(BigInt(Number(header.total_debit_minor)), debit);
  assert.equal(BigInt(Number(header.total_credit_minor)), credit);
  return header;
}

for (const side of ['purchase', 'sale'] as const) for (const payment of ['cash', 'credit'] as const) {
  test(`JOURNAL-001: exact ${payment} ${side} account identities, source costs, retry and reopen`, t => {
    const f = journalFixture(t);
    if (side === 'sale') insertLedgerEntryRow(f.db, ws, f.input('purchase', 'preparatory-receipt', 4, 25));
    const request = f.input(side, `oracle-${payment}-${side}`, side === 'purchase' ? 4 : 2,
      side === 'purchase' ? 25 : 40, { payment, ...(payment === 'cash' ? { cashboxId: f.cashboxId } : {}) });
    const posted = insertLedgerEntryRow(f.db, ws, request);
    const partyId = payment === 'cash' ? f.till.id : side === 'purchase' ? f.supplier.id : f.customer.id;
    const expected: ExactLeg[] = side === 'purchase'
      ? [[f.role('inventory'), 10000, 0], [partyId, 0, 10000]]
      : [[partyId, 8000, 0], [f.role('revenue'), 0, 8000], [f.role('cost'), 5000, 0], [f.role('inventory'), 0, 5000]];
    assertExactPosting(f.db, posted.id, expected);
    assert.equal(posted.entryNumber, side === 'purchase' ? 1001 : 1002);
    assert.equal(posted.amount, side === 'purchase' ? 100 : 80);
    f.line(posted.id, side === 'purchase' ? 4 : 2, side === 'purchase' ? 25 : 40, side === 'purchase' ? 10000 : 5000);
    f.stock(side === 'purchase' ? 4 : 2, side === 'purchase' ? 10000 : 5000);
    const beforeRetry = f.snapshot();
    assert.equal(insertLedgerEntryRow(f.db, ws, request).id, posted.id);
    assert.deepEqual(f.snapshot(), beforeRetry);
    f.reopen();
    assertExactPosting(f.db, posted.id, expected);
    assert.equal(insertLedgerEntryRow(f.db, ws, request).entryNumber, posted.entryNumber);
    assert.deepEqual(f.snapshot(), beforeRetry);

    if (side === 'sale' && payment === 'credit') {
      // A balanced wrong-account journal must fail this independent oracle.
      // The probe is rolled back; no corrupted fixture survives the check.
      f.db.exec('SAVEPOINT independent_account_oracle');
      try {
        f.db.prepare(`UPDATE journal_entry_lines SET account_id=? WHERE workspace_id=?
          AND account_id=? AND journal_id=(SELECT id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?)`)
          .run(f.decoy.id, ws, f.role('revenue'), ws, posted.id);
        assert.throws(() => assertExactPosting(f.db, posted.id, expected), /Wrong account/);
      } finally { f.db.exec('ROLLBACK TO independent_account_oracle'); f.db.exec('RELEASE independent_account_oracle'); }
      assert.deepEqual(f.snapshot(), beforeRetry);
    }
    assertAllJournalsBalanced(f.db);
  });
}

for (const side of ['purchase', 'sale'] as const) {
  test(`JOURNAL-001: explicit ${side} discount/tax and linked partial payment reverse atomically`, t => {
    const f = journalFixture(t);
    if (side === 'sale') insertLedgerEntryRow(f.db, ws, f.input('purchase', 'source-receipt', 4, 25));
    const request = f.input(side, `discounted-${side}`, side === 'purchase' ? 4 : 3, side === 'purchase' ? 25 : 40,
      { cashboxId: f.cashboxId, discount: side === 'purchase' ? 10 : 15, taxAmount: side === 'purchase' ? 5 : 6,
        amount: side === 'purchase' ? 95 : 111, paidAmount: side === 'purchase' ? 12.5 : 10 });
    const invoice = insertLedgerEntryRow(f.db, ws, request);
    const partyId = side === 'purchase' ? f.supplier.id : f.customer.id;
    const expected: ExactLeg[] = side === 'purchase'
      ? [[f.role('inventory'), 9000, 0], [f.role('tax'), 500, 0], [partyId, 0, 9500]]
      : [[partyId, 11100, 0], [f.role('revenue'), 0, 10500], [f.role('tax'), 0, 600],
        [f.role('cost'), 7500, 0], [f.role('inventory'), 0, 7500]];
    const settlement: ExactLeg[] = side === 'purchase'
      ? [[partyId, 1250, 0], [f.till.id, 0, 1250]] : [[f.till.id, 1000, 0], [partyId, 0, 1000]];
    const sourceJournal = assertExactPosting(f.db, invoice.id, expected);
    const voucherId = `ppv:${invoice.id}`;
    const voucherJournal = assertExactPosting(f.db, voucherId, settlement);
    const voucher = f.db.prepare(`SELECT original_invoice_id,kind,account_id,amount,cashbox_id,entry_number
      FROM ledger_entries WHERE workspace_id=? AND id=?`).get(ws, voucherId);
    assert.deepEqual({ ...voucher }, { original_invoice_id: invoice.id, kind: 'voucher', account_id: partyId,
      amount: side === 'purchase' ? 12.5 : 10, cashbox_id: f.cashboxId, entry_number: invoice.entryNumber + 1 });
    const partyNet = f.db.prepare(`SELECT SUM(l.debit_minor-l.credit_minor) AS minor
      FROM journal_entry_lines l JOIN journal_entries j ON j.workspace_id=l.workspace_id AND j.id=l.journal_id
      WHERE l.workspace_id=? AND l.account_id=? AND j.source_ledger_id IN (?,?)`).get(ws, partyId, invoice.id, voucherId);
    assert.equal(partyNet?.minor, side === 'purchase' ? -8250 : 10100);
    f.line(invoice.id, side === 'purchase' ? 4 : 3, side === 'purchase' ? 25 : 40, side === 'purchase' ? 9000 : 7500);
    f.stock(side === 'purchase' ? 4 : 1, side === 'purchase' ? 9000 : 2500);
    const sourceLines = f.db.prepare('SELECT * FROM invoice_lines WHERE workspace_id=? AND entry_id=?').all(ws, invoice.id);
    const beforeRetry = f.snapshot();
    assert.equal(insertLedgerEntryRow(f.db, ws, request).id, invoice.id);
    assert.deepEqual(f.snapshot(), beforeRetry);
    f.reopen();
    f.reject(() => reverseLedgerEntryRow(f.db, ws, voucherId, { reversalDate: '2026-12-02' }));
    f.db.exec(`CREATE TEMP TRIGGER qa_fail_second_settlement_reversal BEFORE INSERT ON ledger_entries
      WHEN NEW.reversed_entry_id='${voucherId}' BEGIN SELECT RAISE(ABORT,'qa second settlement reversal'); END`);
    f.reject(() => reverseLedgerEntryRow(f.db, ws, invoice.id, { reversalDate: '2026-12-02' }), /qa second settlement reversal/);
    f.db.exec('DROP TRIGGER qa_fail_second_settlement_reversal');
    f.reopen();
    const result = reverseLedgerEntryRow(f.db, ws, invoice.id, { reversalDate: '2026-12-02' });
    const reversing = assertExactPosting(f.db, result.reversal.id, expected.map(([a, d, c]) => [a, c, d]));
    assert.equal(reversing.reversed_journal_id, sourceJournal.id);
    const voucherReversal = f.db.prepare(`SELECT id FROM ledger_entries WHERE workspace_id=? AND reversed_entry_id=?`).get(ws, voucherId);
    assert.ok(voucherReversal);
    const reversedVoucher = assertExactPosting(f.db, String(voucherReversal.id), settlement.map(([a, d, c]) => [a, c, d]));
    assert.equal(reversedVoucher.reversed_journal_id, voucherJournal.id);
    assert.deepEqual(f.db.prepare('SELECT * FROM invoice_lines WHERE workspace_id=? AND entry_id=?').all(ws, invoice.id), sourceLines);
    f.stock(side === 'purchase' ? 0 : 4, side === 'purchase' ? 0 : 10000);
    f.reject(() => reverseLedgerEntryRow(f.db, ws, invoice.id, { reversalDate: '2026-12-03' }));
    f.reopen();
    assertExactPosting(f.db, result.reversal.id, expected.map(([a, d, c]) => [a, c, d]));
  });
}

test('JOURNAL-001: partial and repeated sales returns retain original COGS after a later higher-cost purchase', t => {
  const f = journalFixture(t);
  insertLedgerEntryRow(f.db, ws, f.input('purchase', 'first-receipt', 4, 25));
  const sale = insertLedgerEntryRow(f.db, ws, f.input('sale', 'historical-sale', 3, 40));
  const oldLines = f.db.prepare('SELECT * FROM invoice_lines WHERE workspace_id=? AND entry_id=?').all(ws, sale.id);
  insertLedgerEntryRow(f.db, ws, f.input('purchase', 'later-receipt', 1, 60, { entryDate: '2026-12-02' }));
  f.stock(2, 8500);
  const first = f.input('sale', 'first-return', 1, 40, { kind: 'return', direction: 'credit', originalInvoiceId: sale.id, entryDate: '2026-12-03' });
  insertLedgerEntryRow(f.db, ws, first);
  assertExactPosting(f.db, 'first-return', [[f.role('revenue'), 4000, 0], [f.customer.id, 0, 4000],
    [f.role('inventory'), 2500, 0], [f.role('cost'), 0, 2500]]);
  f.line('first-return', 1, 40, 2500); f.stock(3, 11000); f.reopen();
  const second = f.input('sale', 'second-return', 2, 40, { kind: 'return', direction: 'credit', originalInvoiceId: sale.id, entryDate: '2026-12-04' });
  insertLedgerEntryRow(f.db, ws, second);
  assertExactPosting(f.db, 'second-return', [[f.role('revenue'), 8000, 0], [f.customer.id, 0, 8000],
    [f.role('inventory'), 5000, 0], [f.role('cost'), 0, 5000]]);
  f.line('second-return', 2, 40, 5000); f.stock(5, 16000);
  for (const id of ['first-return', 'second-return']) assert.equal(f.db.prepare(
    'SELECT original_invoice_id FROM ledger_entries WHERE workspace_id=? AND id=?').get(ws, id)?.original_invoice_id, sale.id);
  assert.deepEqual(f.db.prepare('SELECT * FROM invoice_lines WHERE workspace_id=? AND entry_id=?').all(ws, sale.id), oldLines);
  const returned = f.snapshot();
  assert.equal(insertLedgerEntryRow(f.db, ws, first).id, 'first-return');
  assert.equal(insertLedgerEntryRow(f.db, ws, second).id, 'second-return');
  assert.deepEqual(f.snapshot(), returned);
  f.reject(() => insertLedgerEntryRow(f.db, ws, { ...first, id: 'excess-return', idempotencyKey: 'excess-return' }));
  f.reject(() => insertLedgerEntryRow(f.db, ws, { ...first, id: 'foreign-party-return', idempotencyKey: 'foreign-party-return', accountId: f.decoy.id }));
  f.reject(() => insertLedgerEntryRow(f.db, ws, { ...first, id: 'wrong-source-return', idempotencyKey: 'wrong-source-return', originalInvoiceId: 'first-receipt' }));
  // Exact conservation: 10000 + 6000 - 7500 + 2500 + 5000 = 16000.
  assert.equal(10000n + 6000n - 7500n + 2500n + 5000n, 16000n);
  f.reopen(); f.stock(5, 16000);
});

test('JOURNAL-001: source-linked purchase returns remove original cost without a current-average variance', t => {
  const f = journalFixture(t);
  const purchase = insertLedgerEntryRow(f.db, ws, f.input('purchase', 'original-purchase', 4, 25));
  const oldLines = f.db.prepare('SELECT * FROM invoice_lines WHERE workspace_id=? AND entry_id=?').all(ws, purchase.id);
  insertLedgerEntryRow(f.db, ws, f.input('purchase', 'new-price-purchase', 2, 60, { entryDate: '2026-12-02' }));
  f.stock(6, 22000);
  for (const [id, quantity, expectedMinor, closingQuantity, closingMinor] of [
    ['purchase-return-one', 1, 2500, 5, 19500], ['purchase-return-rest', 3, 7500, 2, 12000],
  ] as const) {
    const request = f.input('purchase', id, quantity, 25, { kind: 'return', direction: 'debit',
      originalInvoiceId: purchase.id, entryDate: '2026-12-03' });
    insertLedgerEntryRow(f.db, ws, request);
    assert.equal(f.db.prepare('SELECT original_invoice_id FROM ledger_entries WHERE workspace_id=? AND id=?')
      .get(ws, id)?.original_invoice_id, purchase.id);
    assertExactPosting(f.db, id, [[f.supplier.id, expectedMinor, 0], [f.role('inventory'), 0, expectedMinor]]);
    f.line(id, quantity, 25, expectedMinor); f.stock(closingQuantity, closingMinor);
    const beforeRetry = f.snapshot();
    assert.equal(insertLedgerEntryRow(f.db, ws, request).id, id); assert.deepEqual(f.snapshot(), beforeRetry);
    f.reopen();
  }
  assert.deepEqual(f.db.prepare('SELECT * FROM invoice_lines WHERE workspace_id=? AND entry_id=?').all(ws, purchase.id), oldLines);
  f.reject(() => insertLedgerEntryRow(f.db, ws, f.input('purchase', 'purchase-over-return', 1, 25,
    { kind: 'return', direction: 'debit', originalInvoiceId: purchase.id })));
  assert.equal(10000n + 12000n - 2500n - 7500n, 12000n);
  f.reopen(); f.stock(2, 12000);
});

test('JOURNAL-001: late posting interruption rolls back exact rows and numbering before a successful retry', t => {
  const f = journalFixture(t);
  const request = f.input('purchase', 'late-interrupted-document', 4, 25);
  f.db.exec(`CREATE TEMP TRIGGER qa_late_posting_fault BEFORE INSERT ON audit_log
    WHEN NEW.table_name='ledger_entries' AND NEW.row_id='late-interrupted-document'
    BEGIN SELECT RAISE(ABORT,'qa late posting interruption'); END`);
  f.reject(() => insertLedgerEntryRow(f.db, ws, request), /qa late posting interruption/);
  // A pristine catalog card has no posted valuation yet. Rollback must retain
  // that exact NULL, not convert it into a booked zero carrying value.
  f.stock(0, null); f.db.exec('DROP TRIGGER qa_late_posting_fault'); f.reopen();
  const posted = insertLedgerEntryRow(f.db, ws, request);
  assert.equal(posted.entryNumber, 1001, 'Failed transaction must not reserve a document number');
  assertExactPosting(f.db, posted.id, [[f.role('inventory'), 10000, 0], [f.supplier.id, 0, 10000]]);
  f.stock(4, 10000); f.reopen();
});

test('JOURNAL-001: fiscal lock rejects posting and source reversal with exact unchanged state', t => {
  const f = journalFixture(t);
  const purchase = insertLedgerEntryRow(f.db, ws, f.input('purchase', 'lock-source', 4, 25));
  setWorkspaceClosedUntilDate(f.db, ws, '2026-12-05');
  f.reject(() => insertLedgerEntryRow(f.db, ws, f.input('sale', 'closed-sale', 1, 40, { entryDate: '2026-12-05' })), /مغلقة/);
  f.reject(() => reverseLedgerEntryRow(f.db, ws, purchase.id, { reversalDate: '2026-12-05' }), /مغلقة/);
  f.reopen(); f.stock(4, 10000);
  const result = reverseLedgerEntryRow(f.db, ws, purchase.id, { reversalDate: '2026-12-06' });
  assertExactPosting(f.db, result.reversal.id, [[f.supplier.id, 10000, 0], [f.role('inventory'), 0, 10000]]);
  f.stock(0, 0); f.reopen();
});

test('JOURNAL-001: stock sale, draft posting, reversal, and SQLite close/reopen persistence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nasqo-journal-001-'));
  const dbPath = path.join(dir, 'journal.db');
  try {
    let db = getSqliteDb(dbPath);
    ensureEmptyWorkspace(db, ws);
    const customer = upsertAccountRow(db, ws, { name: 'عميل مبيعات', category: 'clients', currency: 'ريال' });
    const wh = upsertWarehouseRow(db, ws, { name: 'المستودع' });
    const item = insertInventoryItemRow(db, ws, {
      warehouseId: wh.id,
      name: 'صنف محاسبي',
      quantity: 5,
      avgCost: 40.25,
      unit: 'حبة',
    });

    const draft = insertLedgerEntryRow(db, ws, {
      id: 'j001-sale-draft',
      idempotencyKey: 'j001-sale-draft',
      accountId: customer.id,
      accountName: customer.name,
      kind: 'invoice',
      direction: 'debit',
      payment: 'credit',
      currency: 'ريال',
      entryDate: '2026-12-05',
      amount: 150.0,
      invoiceContent: 'items',
      warehouseId: wh.id,
      postingStatus: 'draft',
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 2, price: 75.0, unit: 'حبة' }],
    });
    postDraftLedgerEntryRow(db, ws, draft.id);
    // Repeat draft post is idempotent
    postDraftLedgerEntryRow(db, ws, draft.id);
    assertAllJournalsBalanced(db);

    const tbBeforeClose = getTrialBalanceReport(db, ws, { currency: 'ريال' });
    assert.equal(tbBeforeClose.netDifference, 0);
    assert.equal(tbBeforeClose.totalDebitTurnover, 230.5); // 150.00 AR + 80.50 COGS
    assert.equal(tbBeforeClose.totalCreditTurnover, 230.5); // 150.00 Rev + 80.50 Inv

    // Close and reopen SQLite file to verify durable persistence
    closeSqliteDb();
    db = getSqliteDb(dbPath);
    assertAllJournalsBalanced(db);
    const tbAfterReopen = getTrialBalanceReport(db, ws, { currency: 'ريال' });
    assert.equal(tbAfterReopen.netDifference, 0);
    assert.equal(tbAfterReopen.totalDebitTurnover, 230.5);
    assert.equal(tbAfterReopen.totalCreditTurnover, 230.5);

    // Reverse posted stock sale after reopen -> nets back to 0
    reverseLedgerEntryRow(db, ws, draft.id, { reversalDate: '2026-12-06' });
    assertAllJournalsBalanced(db);
    const tbReversed = getTrialBalanceReport(db, ws, { currency: 'ريال' });
    assert.equal(tbReversed.netDifference, 0);
    assert.equal(tbReversed.totalClosingDebit, 0);
    assert.equal(tbReversed.totalClosingCredit, 0);
  } finally {
    closeSqliteDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
