import type { DatabaseSync } from 'node:sqlite';
import { computeTrialBalance, type FinancialReportScopeOptions } from '../src/erp.ts';
import type { LedgerEntryRecord } from '../src/types.ts';
import { getFullWorkspaceBundle, withTransaction, SqliteValidationError } from './sqliteDb.ts';
import { fromMinorUnits } from './moneyMath.ts';

const journalPrecisionMessage = 'قيمة اليومية تتجاوز نطاق الدقة النقدية المدعوم في التقرير؛ لم تتغير البيانات.';
function checkedJournalMinor(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) {
    throw new SqliteValidationError(journalPrecisionMessage);
  }
  return raw;
}

function checkedJournalMajor(raw: unknown): number {
  try { return fromMinorUnits(checkedJournalMinor(raw), 2); }
  catch (error) {
    if (error instanceof RangeError) throw new SqliteValidationError(journalPrecisionMessage);
    throw error;
  }
}

function checkedJournalRate(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    throw new SqliteValidationError('سعر صرف اليومية المحفوظ غير صالح للتقرير؛ لم تتغير البيانات.');
  }
  return raw;
}

/** Journal projections are report inputs only. They must never be inserted in
 * ledger_entries, replayed against inventory, or offered as editable invoices. */
export function getTrialBalanceReport(db: DatabaseSync, workspace: string, options?: FinancialReportScopeOptions) {
  return withTransaction(db, () => {
    const bundle = getFullWorkspaceBundle(db, workspace);
    const linked = new Set(db.prepare('SELECT source_ledger_id FROM journal_entries WHERE workspace_id=? AND source_ledger_id IS NOT NULL')
      .all(workspace).map(row => String(row.source_ledger_id)));
    const journals = readJournalProjections(db, workspace, true);
    return computeTrialBalance(bundle.accounts, [...bundle.ledger.filter(entry => !linked.has(entry.id)), ...journals], options);
  });
}

export function readJournalProjections(db: DatabaseSync, workspace: string, includeDocumentLinked = false): LedgerEntryRecord[] {
    const legs = new Map<string, NonNullable<LedgerEntryRecord['journalLines']>>();
    for (const row of db.prepare('SELECT * FROM journal_entry_lines WHERE workspace_id=? ORDER BY id').all(workspace)) {
      const id = String(row.journal_id), list = legs.get(id) ?? [];
      list.push({accountId: String(row.account_id), debitMinor: checkedJournalMinor(row.debit_minor), creditMinor: checkedJournalMinor(row.credit_minor)});
      legs.set(id, list);
    }
    const journals: LedgerEntryRecord[] = db.prepare('SELECT * FROM journal_entries WHERE workspace_id=? AND (?=1 OR source_ledger_id IS NULL) ORDER BY entry_date, id').all(workspace, Number(includeDocumentLinked)).map(row => ({
      id: `journal:${row.id}`, ownerId: workspace, accountId: '', accountName: '',
      counterpartAccountId: '', counterpartAccountName: '', kind: 'simple-entry',
      typeLabel: 'قيد يومية', payment: 'balance', direction: 'debit',
      amount: checkedJournalMajor(row.total_debit_minor), currency: String(row.currency), exchangeRate: checkedJournalRate(row.exchange_rate),
      details: String(row.description), documentNumber: '', warehouseId: '', warehouseName: '', invoiceContent: 'none',
      entryNumber: Number(row.entry_number), deleted: false, entryDate: String(row.entry_date),
      postingStatus: row.posting_status as LedgerEntryRecord['postingStatus'],
      journalLines: legs.get(String(row.id)) ?? [], createdAtMs: Date.parse(String(row.created_at)),
    }));
    return journals;
}
