import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeSqliteDb,
  ensureEmptyWorkspace,
  exportWorkspaceJsonBackup,
  getSqliteDb,
  insertInventoryItemRow,
  insertLedgerEntryRow,
  reverseLedgerEntryRow,
  upsertAccountRow,
  upsertWarehouseRow,
} from '../server/sqliteDb.ts';
import { fromMinorUnits, mulMoney, toMinorUnits } from '../server/moneyMath.ts';
import { getTrialBalanceReport } from '../server/financialReports.ts';

const ws = 'qa-inv-001-exact-valuation';

function itemValuationMinor(db: ReturnType<typeof getSqliteDb>, itemId: string): { qty: number; avgCost: number; valuationMinor: number } {
  const row = db
    .prepare('SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE workspace_id = ? AND id = ?')
    .get(ws, itemId) as { quantity: number; avg_cost: number; valuation_minor?: number | null } | undefined;
  assert.ok(row, `Inventory item ${itemId} missing`);
  const qty = Number(row.quantity);
  const avgCost = Number(row.avg_cost);
  const valuationMinor =
    row.valuation_minor !== undefined && row.valuation_minor !== null
      ? Number(row.valuation_minor)
      : toMinorUnits(mulMoney(qty, avgCost, 2), 2);
  return { qty, avgCost, valuationMinor };
}

function itemValuationMinorCompat(db: ReturnType<typeof getSqliteDb>, itemId: string): { qty: number; avgCost: number; valuationMinor: number } {
  const cols = db.prepare('PRAGMA table_info(inventory_items)').all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === 'valuation_minor')) {
    return itemValuationMinor(db, itemId);
  }
  const row = db
    .prepare('SELECT quantity, avg_cost FROM inventory_items WHERE workspace_id = ? AND id = ?')
    .get(ws, itemId) as { quantity: number; avg_cost: number } | undefined;
  assert.ok(row, `Inventory item ${itemId} missing`);
  const qty = Number(row.quantity);
  const avgCost = Number(row.avg_cost);
  return { qty, avgCost, valuationMinor: toMinorUnits(mulMoney(qty, avgCost, 2), 2) };
}

test('INV-001: 2 units @ 1.00 + 1 unit @ 1.01 preserves exact 3.01 closing value and zero COGS variance on full sell-out', () => {
  const db = getSqliteDb(':memory:');
  try {
    ensureEmptyWorkspace(db, ws);
    const supplier = upsertAccountRow(db, ws, { name: 'QA Supplier', category: 'purchases', currency: 'ريال' });
    const customer = upsertAccountRow(db, ws, { name: 'QA Customer', category: 'clients', currency: 'ريال' });
    const wh = upsertWarehouseRow(db, ws, { name: 'Main WH' });
    const item = insertInventoryItemRow(db, ws, {
      warehouseId: wh.id,
      name: 'Exact Valuation Item',
      quantity: 2,
      avgCost: 1.0,
      unit: 'حبة',
    });

    const openingMinor = itemValuationMinorCompat(db, item.id).valuationMinor;
    assert.equal(openingMinor, 200);

    // Purchase 1 unit @ 1.01 => combined value MUST be 3.01 (301 minor), never 3.00 (300 minor)
    insertLedgerEntryRow(db, ws, {
      id: 'inv001-buy-1',
      idempotencyKey: 'inv001-buy-1',
      accountId: supplier.id,
      accountName: supplier.name,
      kind: 'invoice',
      direction: 'credit',
      payment: 'credit',
      currency: 'ريال',
      entryDate: '2026-12-01',
      amount: 1.01,
      invoiceContent: 'items',
      warehouseId: wh.id,
      postingStatus: 'posted',
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 1.01, unit: 'حبة' }],
    });

    const afterBuy = itemValuationMinorCompat(db, item.id);
    assert.equal(afterBuy.qty, 3);
    assert.equal(afterBuy.valuationMinor, 301, `Expected 301 minor (3.01), got ${afterBuy.valuationMinor} (avgCost=${afterBuy.avgCost})`);
    assert.equal(Math.round(afterBuy.qty * afterBuy.avgCost * 100), 301);

    // Sell 1 unit out of 3 => proportional COGS = 100 minor (1.00), closing = 201 minor (2.01)
    const sale1 = insertLedgerEntryRow(db, ws, {
      id: 'inv001-sell-1',
      idempotencyKey: 'inv001-sell-1',
      accountId: customer.id,
      accountName: customer.name,
      kind: 'invoice',
      direction: 'debit',
      payment: 'credit',
      currency: 'ريال',
      entryDate: '2026-12-02',
      amount: 2.0,
      invoiceContent: 'items',
      warehouseId: wh.id,
      postingStatus: 'posted',
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 2.0, unit: 'حبة' }],
    });
    const afterSale1 = itemValuationMinorCompat(db, item.id);
    assert.equal(afterSale1.qty, 2);
    assert.equal(afterSale1.valuationMinor, 201);

    // Sell remaining 2 units => COGS = 201 minor (2.01), closing = 0 minor (0.00), avgCost = 0
    const sale2 = insertLedgerEntryRow(db, ws, {
      id: 'inv001-sell-2',
      idempotencyKey: 'inv001-sell-2',
      accountId: customer.id,
      accountName: customer.name,
      kind: 'invoice',
      direction: 'debit',
      payment: 'credit',
      currency: 'ريال',
      entryDate: '2026-12-03',
      amount: 4.0,
      invoiceContent: 'items',
      warehouseId: wh.id,
      postingStatus: 'posted',
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 2, price: 2.0, unit: 'حبة' }],
    });
    const afterSale2 = itemValuationMinorCompat(db, item.id);
    assert.equal(afterSale2.qty, 0);
    assert.equal(afterSale2.valuationMinor, 0);
    assert.equal(afterSale2.avgCost, 0);

    // Verify GL COGS & Inventory credits match exact 301 minor (3.01) with zero variance
    const cogsMinor = db
      .prepare(
        `SELECT COALESCE(SUM(l.debit_minor), 0) AS total
         FROM journal_entry_lines l
         JOIN journal_entries j ON j.id = l.journal_id AND j.workspace_id = l.workspace_id
         JOIN accounts a ON a.id = l.account_id AND a.workspace_id = l.workspace_id
         WHERE l.workspace_id = ? AND j.source_ledger_id IN (?, ?) AND a.note = 'nasqo:system:cost'`,
      )
      .get(ws, sale1.id, sale2.id) as { total: number };
    const invCreditMinor = db
      .prepare(
        `SELECT COALESCE(SUM(l.credit_minor), 0) AS total
         FROM journal_entry_lines l
         JOIN journal_entries j ON j.id = l.journal_id AND j.workspace_id = l.workspace_id
         JOIN accounts a ON a.id = l.account_id AND a.workspace_id = l.workspace_id
         WHERE l.workspace_id = ? AND j.source_ledger_id IN (?, ?) AND a.note = 'nasqo:system:inventory'`,
      )
      .get(ws, sale1.id, sale2.id) as { total: number };

    assert.equal(cogsMinor.total, 301);
    assert.equal(invCreditMinor.total, 301);
    // Invariant: Opening (200) + Receipt (101) - Issue (301) = Closing (0)
    assert.equal(openingMinor + 101 - cogsMinor.total, afterSale2.valuationMinor);

    // Verify both posted sale journals are strictly balanced (Σ Debit - Σ Credit = 0)
    const saleJournals = db
      .prepare(
        `SELECT id, total_debit_minor, total_credit_minor
         FROM journal_entries
         WHERE workspace_id = ? AND source_ledger_id IN (?, ?)`,
      )
      .all(ws, sale1.id, sale2.id) as Array<{ id: string; total_debit_minor: number; total_credit_minor: number }>;
    assert.equal(saleJournals.length, 2);
    for (const j of saleJournals) {
      assert.equal(j.total_debit_minor, j.total_credit_minor);
    }
  } finally {
    closeSqliteDb();
  }
});

test('INV-001: 3 units for 1.00 total sold one by one yields exact 1.00 COGS and 0 closing value (no 0.01 drift)', () => {
  const db = getSqliteDb(':memory:');
  try {
    ensureEmptyWorkspace(db, ws);
    const supplier = upsertAccountRow(db, ws, { name: 'QA Supplier', category: 'purchases', currency: 'ريال' });
    const customer = upsertAccountRow(db, ws, { name: 'QA Customer', category: 'clients', currency: 'ريال' });
    const wh = upsertWarehouseRow(db, ws, { name: 'Main WH' });
    const item = insertInventoryItemRow(db, ws, {
      warehouseId: wh.id,
      name: 'Repeating Fraction Item',
      quantity: 0,
      avgCost: 0,
      unit: 'حبة',
    });

    // Purchase 3 units total 1.00 (100 minor units)
    insertLedgerEntryRow(db, ws, {
      id: 'inv001-frac-buy',
      idempotencyKey: 'inv001-frac-buy',
      accountId: supplier.id,
      accountName: supplier.name,
      kind: 'invoice',
      direction: 'credit',
      payment: 'credit',
      currency: 'ريال',
      entryDate: '2026-12-01',
      amount: 1.0,
      invoiceContent: 'items',
      warehouseId: wh.id,
      postingStatus: 'posted',
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 3, price: 0.3333, total: 1.0, unit: 'حبة' }],
    });
    assert.equal(itemValuationMinorCompat(db, item.id).valuationMinor, 100);

    const saleIds: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const s = insertLedgerEntryRow(db, ws, {
        id: `inv001-frac-sell-${i}`,
        idempotencyKey: `inv001-frac-sell-${i}`,
        accountId: customer.id,
        accountName: customer.name,
        kind: 'invoice',
        direction: 'debit',
        payment: 'credit',
        currency: 'ريال',
        entryDate: `2026-12-0${i + 1}`,
        amount: 1.0,
        invoiceContent: 'items',
        warehouseId: wh.id,
        postingStatus: 'posted',
        lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 1.0, unit: 'حبة' }],
      });
      saleIds.push(s.id);
    }

    const closing = itemValuationMinorCompat(db, item.id);
    assert.equal(closing.qty, 0);
    assert.equal(closing.valuationMinor, 0);

    const cogsMinor = db
      .prepare(
        `SELECT COALESCE(SUM(l.debit_minor), 0) AS total
         FROM journal_entry_lines l
         JOIN journal_entries j ON j.id = l.journal_id AND j.workspace_id = l.workspace_id
         JOIN accounts a ON a.id = l.account_id AND a.workspace_id = l.workspace_id
         WHERE l.workspace_id = ? AND j.source_ledger_id IN (?, ?, ?) AND a.note = 'nasqo:system:cost'`,
      )
      .get(ws, saleIds[0], saleIds[1], saleIds[2]) as { total: number };
    assert.equal(cogsMinor.total, 100);
    assert.equal(fromMinorUnits(cogsMinor.total, 2), 1.0);
  } finally {
    closeSqliteDb();
  }
});

test('INV-001: historical high-precision cost preserved and reversal restores exact valuation atomically', () => {
  const db = getSqliteDb(':memory:');
  try {
    ensureEmptyWorkspace(db, ws);
    const customer = upsertAccountRow(db, ws, { name: 'QA Customer', category: 'clients', currency: 'ريال' });
    const wh = upsertWarehouseRow(db, ws, { name: 'Main WH' });
    const item = insertInventoryItemRow(db, ws, {
      warehouseId: wh.id,
      name: 'Historical Cost Item',
      quantity: 4,
      avgCost: 1.2345,
      unit: 'حبة',
    });

    // Historical value: 4 * 1.2345 = 4.938 => 494 minor units
    const before = itemValuationMinorCompat(db, item.id);
    assert.equal(before.valuationMinor, 494);

    // Sell 1 unit then reverse => exact restoration to 4 units & 494 minor
    const sale = insertLedgerEntryRow(db, ws, {
      id: 'inv001-hist-sell',
      idempotencyKey: 'inv001-hist-sell',
      accountId: customer.id,
      accountName: customer.name,
      kind: 'invoice',
      direction: 'debit',
      payment: 'credit',
      currency: 'ريال',
      entryDate: '2026-12-05',
      amount: 3.0,
      invoiceContent: 'items',
      warehouseId: wh.id,
      postingStatus: 'posted',
      lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 1, price: 3.0, unit: 'حبة' }],
    });
    const afterSale = itemValuationMinorCompat(db, item.id);
    assert.equal(afterSale.qty, 3);
    assert.equal(afterSale.valuationMinor, 370); // 494 - round(494/4)=124 => 370

    reverseLedgerEntryRow(db, ws, sale.id, { reversalDate: '2026-12-06' });
    const afterRev = itemValuationMinorCompat(db, item.id);
    assert.equal(afterRev.qty, 4);
    assert.equal(afterRev.valuationMinor, 494);

    // Rejected negative stock write leaves all tables untouched
    const snap = exportWorkspaceJsonBackup(db, ws).sqliteSnapshot;
    assert.throws(
      () =>
        insertLedgerEntryRow(db, ws, {
          id: 'inv001-over-sell',
          idempotencyKey: 'inv001-over-sell',
          accountId: customer.id,
          accountName: customer.name,
          kind: 'invoice',
          direction: 'debit',
          payment: 'credit',
          currency: 'ريال',
          entryDate: '2026-12-07',
          amount: 100,
          invoiceContent: 'items',
          warehouseId: wh.id,
          postingStatus: 'posted',
          lines: [{ inventoryItemId: item.id, itemName: item.name, quantity: 10, price: 10, unit: 'حبة' }],
        }),
      /الرصيد المخزني غير كاف/,
    );
    assert.deepEqual(exportWorkspaceJsonBackup(db, ws).sqliteSnapshot, snap);
  } finally {
    closeSqliteDb();
  }
});
