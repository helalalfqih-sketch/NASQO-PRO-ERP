import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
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
