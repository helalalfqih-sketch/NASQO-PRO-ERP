import type { DatabaseSync } from "node:sqlite";
import type { AccountRecord, StatementLeg, StatementPosting } from "../src/types.ts";
import { statementTotals } from "../src/utils/journalConversion.ts";

/** Historical count journals used nominal parity even without a quote.
 * Only the matching item event can attest the rate used for conversion. */
export function readStockCountRates(db: DatabaseSync, workspace: string) {
  const rates = new Map<string, number | null>();
  for (const event of db.prepare(`SELECT summary_json FROM audit_log WHERE workspace_id=?
      AND table_name='inventory_items' AND action='stock-count'`).iterate(workspace)) {
    let count;
    try { count = JSON.parse(String(event.summary_json)); } catch { continue; }
    if (typeof count?.journalId !== 'string') continue;
    const rate = count.exchangeRate;
    const confirmed = !rates.has(count.journalId) && typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
    rates.set(count.journalId, confirmed ? rate : null);
  }
  return rates;
}

/**
 * Report-only projection of the persisted GL. Role names are stable identifiers,
 * unlike translated account names. Keep reversed originals on their original
 * dates; the reversing journals carry the opposite legs on the reversal date.
 */
export function readStatementPostings(db: DatabaseSync, workspace: string, entryId?: string) {
  const documents = new Map<string, StatementPosting>();
  const counts = new Map<string, NonNullable<AccountRecord["stockCountVariances"]>>();
  let rates: ReturnType<typeof readStockCountRates> | undefined;
  const filter = entryId === undefined ? "" : "AND j.source_ledger_id = ?";
  const rows = db.prepare(`
    SELECT j.id, j.source_ledger_id, j.entry_date, j.exchange_rate,
           MAX(CASE WHEN a.system_posting_role='stockVariance' THEN a.id END) AS count_account,
           json_group_array(json_object('role',a.system_posting_role,
             'debitMinor',l.debit_minor,'creditMinor',l.credit_minor) ORDER BY l.id) AS legs
      FROM journal_entries j
      LEFT JOIN ledger_entries e ON e.workspace_id=j.workspace_id AND e.id=j.source_ledger_id
      JOIN journal_entry_lines l ON l.workspace_id=j.workspace_id AND l.journal_id=j.id
      JOIN accounts a ON a.workspace_id=l.workspace_id AND a.id=l.account_id
     WHERE j.workspace_id=? AND j.posting_status IN ('posted','reversed')
       AND (j.source_ledger_id IS NOT NULL OR a.system_posting_role='stockVariance') ${filter}
     GROUP BY j.id
    HAVING COUNT(a.system_posting_role)>0 OR e.kind='voucher'`).iterate(workspace, ...(entryId === undefined ? [] : [entryId]));
  for (const row of rows) {
    const legs = JSON.parse(String(row.legs)) as StatementLeg[];
    const posting = statementTotals(legs);
    if (row.source_ledger_id != null) {
      if (row.exchange_rate !== 1) posting.foreignLegs = legs;
      documents.set(String(row.source_ledger_id), posting);
    } else if (posting.varianceMinor !== 0) {
      const accountId = String(row.count_account);
      const list = counts.get(accountId) ?? [];
      rates ??= readStockCountRates(db, workspace);
      list.push({entryDate: String(row.entry_date), exchangeRate: Number(row.exchange_rate),
        rateVerified: rates.get(String(row.id)) === row.exchange_rate, varianceMinor: posting.varianceMinor});
      counts.set(accountId, list);
    }
  }
  return {documents, counts};
}
