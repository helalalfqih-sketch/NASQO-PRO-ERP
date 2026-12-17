import type { DatabaseSync } from 'node:sqlite';
import { computeTrialBalance, type FinancialReportScopeOptions } from '../src/erp.ts';
import type { LedgerEntryRecord } from '../src/types.ts';
import { getFullWorkspaceBundle, withTransaction, SqliteValidationError } from './sqliteDb.ts';
import { fromMinorUnits } from './moneyMath.ts';
import { readStockCountBasis } from './statementPostings.ts';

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
    const baseCurrency = bundle.workspace.defaultCurrency;
    const consolidated = !options?.currency?.trim() || options.currency.trim() === "الكل";
    if (consolidated) {
      applyTransferBasis(db, workspace, journals, baseCurrency, options?.toDate);
    }
    try {
      const emptyAssets = consolidated ? applyForeignStockBasis(db, workspace, baseCurrency, journals, options?.toDate) : undefined;
      const trial = computeTrialBalance(bundle.accounts, [...bundle.ledger.filter(entry => !linked.has(entry.id)), ...journals],
        {...options, baseCurrency});
      if (emptyAssets && trial.rows.some(row => emptyAssets.has(row.accountId) && (row.closingDebit || row.closingCredit))) {
        throw new SqliteValidationError("يوجد فرق تحويل غير مسوّى لرصيد مخزون صفري. اختر عملة المخزون لعرض ميزان المراجعة.");
      }
      return trial;
    } catch (error) {
      if (error instanceof RangeError) throw new SqliteValidationError(error.message);
      throw error;
    }
  });
}

// Earlier foreign physical counts wrote a nominal 1 without a quote. Preserve
// those books, but never present that placeholder as an authorized translation.
function applyForeignStockBasis(db: DatabaseSync, workspace: string, base: string,
  journals: LedgerEntryRecord[], through?: string) {
  const assets = db.prepare(`SELECT id FROM accounts WHERE workspace_id=?
    AND system_posting_role='inventory' AND currency<>?`).all(workspace, base);
  if (!assets.length) return;
  const booked = readStockCountBasis(db, workspace);
  const projected = new Map(journals.map(entry => [entry.id, entry]));
  const emptyAssets = new Set<string>();
  const legs = db.prepare(`SELECT j.id, j.source_ledger_id, j.exchange_rate, l.debit_minor, l.credit_minor
    FROM journal_entry_lines l JOIN journal_entries j ON j.workspace_id=l.workspace_id AND j.id=l.journal_id
    WHERE l.workspace_id=? AND l.account_id=? AND j.posting_status<>'draft' AND (?='' OR j.entry_date<=?)`);
  for (const asset of assets) {
    let nominal = 0n;
    for (const row of legs.iterate(workspace, asset.id, through ?? '', through ?? '')) {
      const movement = checkedJournalMinor(row.debit_minor) - checkedJournalMinor(row.credit_minor);
      nominal += BigInt(movement);
      if (!row.source_ledger_id) {
        const count = booked.get(String(row.id));
        const entry = projected.get(`journal:${row.id}`);
        if (!count || count.rate !== row.exchange_rate || count.movementMinor !== movement ||
            entry?.journalLines?.length !== 2 || entry.journalLines.some(leg => leg.debitMinor + leg.creditMinor !== Math.abs(movement))) {
          throw new SqliteValidationError("لم يُوثّق سعر صرف قيد المخزون. اختر عملة المخزون لعرض ميزان المراجعة.");
        }
        const amount = Math.abs(count.translatedMinor);
        entry.journalLines = entry.journalLines.map(leg => ({
          ...leg, debitMinor: leg.debitMinor ? amount : 0, creditMinor: leg.creditMinor ? amount : 0,
        }));
        entry.amount = fromMinorUnits(amount);
        entry.currency = base;
        entry.exchangeRate = 1;
      }
    }
    if (nominal === 0n) emptyAssets.add(String(asset.id));
  }
  return emptyAssets;
}

// Both transfer journals store the source-to-target rate. In either direction
// the exact posted base amount is already available on one side. Use it once,
// including for reversals. Never infer a third currency's conversion rate.
function applyTransferBasis(db: DatabaseSync, workspace: string, journals: LedgerEntryRecord[], base: string, through?: string) {
  const projected = new Map(journals.map(entry => [entry.id, entry]));
  const pairs = db.prepare(`
    SELECT j.id, p.id AS peer_id FROM journal_entries j
    LEFT JOIN journal_entries p ON p.workspace_id=j.workspace_id AND p.source_ledger_id=j.transfer_peer_id
         AND p.transfer_peer_id=j.source_ledger_id AND p.entry_date=j.entry_date
    WHERE j.workspace_id=? AND j.transfer_peer_id IS NOT NULL AND j.currency<>?`).iterate(workspace, base);
  for (const row of pairs) {
    const source = projected.get(`journal:${row.id}`);
    if (!source || source.postingStatus === 'draft' || (through && source.entryDate > through)) continue;
    const peer = projected.get(`journal:${row.peer_id}`);
    if (!peer || peer.currency !== base || peer.postingStatus !== source.postingStatus ||
        peer.journalLines?.length !== 2 || source.journalLines?.length !== 2) {
      throw new SqliteValidationError("لا يتوفر طرف تحويل موثّق بالعملة الأساسية. اختر عملة واحدة لعرض ميزان المراجعة.");
    }
    const baseMinor = peer.journalLines[0].debitMinor + peer.journalLines[0].creditMinor;
    source.journalLines = source.journalLines.map(leg => ({
      ...leg, debitMinor: leg.debitMinor ? baseMinor : 0, creditMinor: leg.creditMinor ? baseMinor : 0,
    }));
    source.currency = base;
    source.amount = peer.amount;
  }
}

export function readJournalProjections(db: DatabaseSync, workspace: string, includeDocumentLinked = false): LedgerEntryRecord[] {
    const legs = new Map<string, NonNullable<LedgerEntryRecord['journalLines']>>();
    // Stream the projection without retaining a second copy of the raw rows.
    // Even document-linked legs must pass validation in the standalone view.
    // Include id and total_credit_minor below for node:sqlite's safe INTEGER
    // checks, even though neither value is exposed in the projection.
    const lines = db.prepare(`SELECT journal_id, account_id, debit_minor, credit_minor, id
      FROM journal_entry_lines WHERE workspace_id=? ORDER BY id`);
    // Node 24 can skip building a named record for every debit and credit.
    lines.setReturnArrays(true);
    for (const row of lines.iterate(workspace)) {
      const {0: journalId, 1: accountId, 2: debit, 3: credit} = row;
      const id = String(journalId);
      let list = legs.get(id);
      if (!list) {
        list = [];
        legs.set(id, list);
      }
      list.push({accountId: String(accountId), debitMinor: checkedJournalMinor(debit), creditMinor: checkedJournalMinor(credit)});
    }
    const headers = db.prepare(`SELECT id, total_debit_minor, currency, exchange_rate, description,
      entry_number, entry_date, posting_status, created_at, total_credit_minor FROM journal_entries
      WHERE workspace_id=? AND (?=1 OR source_ledger_id IS NULL) ORDER BY entry_date, id`);
    const journals: LedgerEntryRecord[] = [];
    for (const row of headers.iterate(workspace, Number(includeDocumentLinked))) {
      journals.push({
        id: `journal:${row.id}`, ownerId: workspace, accountId: '', accountName: '',
        counterpartAccountId: '', counterpartAccountName: '', kind: 'simple-entry',
        typeLabel: 'قيد يومية', payment: 'balance', direction: 'debit',
        amount: checkedJournalMajor(row.total_debit_minor), currency: String(row.currency), exchangeRate: checkedJournalRate(row.exchange_rate),
        details: String(row.description), documentNumber: '', warehouseId: '', warehouseName: '', invoiceContent: 'none',
        entryNumber: Number(row.entry_number), deleted: false, entryDate: String(row.entry_date),
        postingStatus: row.posting_status as LedgerEntryRecord['postingStatus'],
        journalLines: legs.get(String(row.id)) ?? [], createdAtMs: Date.parse(String(row.created_at)),
      });
    }
    return journals;
}
