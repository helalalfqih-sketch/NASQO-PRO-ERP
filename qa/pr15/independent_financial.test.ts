import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, insertInventoryItemRow,
  insertLedgerEntryRow, reverseLedgerEntryRow, upsertAccountRow, upsertWarehouseRow,
} from '../server/sqliteDb.ts';
import { getTrialBalanceReport } from '../server/financialReports.ts';

const ws = 'qa-independent-finance';

function fixture(openingQuantity: number, openingCost: number) {
  const db = getSqliteDb(':memory:');
  ensureEmptyWorkspace(db, ws);
  const vendor = upsertAccountRow(db, ws, {name: 'QA vendor', category: 'purchases', currency: 'ريال'});
  const buyer = upsertAccountRow(db, ws, {name: 'QA buyer', category: 'clients', currency: 'ريال'});
  const warehouse = upsertWarehouseRow(db, ws, {name: 'QA warehouse'});
  const item = insertInventoryItemRow(db, ws, {
    name: 'QA item', warehouseId: warehouse.id, quantity: openingQuantity, avgCost: openingCost, unit: 'حبة',
  });
  function invoice(id: string, sale: boolean, payment: 'cash' | 'credit', price: number) {
    const party = sale ? buyer : vendor;
    return insertLedgerEntryRow(db, ws, {
      id, idempotencyKey: id, kind: 'invoice', postingStatus: 'posted', accountId: party.id,
      accountName: party.name, direction: sale ? 'debit' : 'credit', payment, currency: 'ريال',
      amount: price, warehouseId: warehouse.id, entryDate: '2026-12-01', invoiceContent: 'items',
      lines: [{inventoryItemId: item.id, itemName: item.name, quantity: 1, price, unit: 'حبة'}],
    });
  }
  function balance() {
    const row = db.prepare('SELECT * FROM inventory_items WHERE workspace_id=? AND id=?').get(ws, item.id)!;
    const projectedMinor = Math.round(Number(row.quantity) * Number(row.avg_cost) * 100);
    const storedMinor = row.valuation_minor == null ? projectedMinor : Number(row.valuation_minor);
    return {quantity: Number(row.quantity), valueMinor: storedMinor, projectedMinor};
  }
  return {db, invoice, balance};
}

const reversals = [
  {label: 'cash sale above cost', sale: true, payment: 'cash', quantity: 2, cost: 10, price: 25},
  {label: 'purchase above opening average', sale: false, payment: 'credit', quantity: 1, cost: 10, price: 20},
  {label: 'credit sale of zero-cost stock', sale: true, payment: 'credit', quantity: 2, cost: 0, price: 25},
] as const;

for (const scenario of reversals) {
  test('INV-001: immediate reversal restores opening quantity and value for ' + scenario.label, (t) => {
    const {db, invoice, balance} = fixture(scenario.quantity, scenario.cost);
    try {
      const opening = balance();
      const document = invoice('inv-reversal', scenario.sale, scenario.payment, scenario.price);
      const posted = balance();
      const result = reverseLedgerEntryRow(db, ws, document.id, {reversalDate: '2026-12-02'});
      const reversed = balance();
      t.diagnostic(JSON.stringify({opening, posted, reversed, reversalStatus: result.reversal.postingStatus}));
      assert.equal(document.postingStatus, 'posted');
      assert.equal(result.reversal.postingStatus, 'posted');
      assert.deepEqual(reversed, opening);
    } finally {
      closeSqliteDb();
    }
  });
}

for (const payment of ['credit', 'cash'] as const) {
  test('JOURNAL-001: posted ' + payment + ' purchase is represented in GL and trial balance', (t) => {
    const {db, invoice, balance} = fixture(0, 0);
    try {
      const purchase = invoice('qa-buy', false, payment, 20);
      const journals = db.prepare('SELECT id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?')
        .all(ws, purchase.id);
      const report = getTrialBalanceReport(db, ws, {currency: 'ريال'});
      t.diagnostic(JSON.stringify({status: purchase.postingStatus, stock: balance(), journalCount: journals.length,
        debitTurnover: report.totalDebitTurnover, creditTurnover: report.totalCreditTurnover}));
      assert.equal(purchase.postingStatus, 'posted');
      assert.equal(balance().valueMinor, 2000);
      assert.equal(journals.length, 1, 'The posted purchase must have its own journal');
      assert.ok(report.totalDebitTurnover >= 20 && report.totalCreditTurnover >= 20);
      assert.equal(report.netDifference, 0);
    } finally {
      closeSqliteDb();
    }
  });
}
