import type { DatabaseSync } from "node:sqlite";
import type { AccountRecord, StatementPosting } from "../src/types.ts";

/**
 * Report-only projection of the persisted GL. Role names are stable identifiers,
 * unlike translated account names. Keep reversed originals on their original
 * dates; the reversing journals carry the opposite legs on the reversal date.
 */
export function readStatementPostings(db: DatabaseSync, workspace: string, entryId?: string) {
  const documents = new Map<string, StatementPosting>();
  const counts = new Map<string, NonNullable<AccountRecord["stockCountVariances"]>>();
  const filter = entryId === undefined ? "" : "AND j.source_ledger_id = ?";
  const rows = db.prepare(`
    SELECT j.source_ledger_id, j.entry_date, j.exchange_rate, e.kind AS document_kind,
           MAX(a.system_posting_role) AS mapped_role,
           MAX(CASE WHEN a.system_posting_role='stockVariance' THEN a.id END) AS count_account,
           SUM(CASE WHEN a.system_posting_role='revenue' THEN l.credit_minor-l.debit_minor ELSE 0 END) AS revenue,
           SUM(CASE WHEN a.system_posting_role='cost' THEN l.debit_minor-l.credit_minor ELSE 0 END) AS cost,
           SUM(CASE WHEN a.system_posting_role='purchases' THEN l.debit_minor-l.credit_minor ELSE 0 END) AS expense,
           SUM(CASE WHEN a.system_posting_role IN ('purchaseVariance','stockVariance') THEN l.debit_minor-l.credit_minor ELSE 0 END) AS variance,
           SUM(CASE WHEN a.system_posting_role='tax' THEN l.credit_minor-l.debit_minor ELSE 0 END) AS tax
      FROM journal_entries j
      LEFT JOIN ledger_entries e ON e.workspace_id=j.workspace_id AND e.id=j.source_ledger_id
      JOIN journal_entry_lines l ON l.workspace_id=j.workspace_id AND l.journal_id=j.id
      JOIN accounts a ON a.workspace_id=l.workspace_id AND a.id=l.account_id
     WHERE j.workspace_id=? AND j.posting_status IN ('posted','reversed')
       AND (j.source_ledger_id IS NOT NULL OR a.system_posting_role='stockVariance') ${filter}
     GROUP BY j.id`).iterate(workspace, ...(entryId === undefined ? [] : [entryId]));
  for (const row of rows) {
    const varianceMinor = Number(row.variance);
    if (row.source_ledger_id != null) {
      // A legacy/custom journal with no role mapping cannot establish an
      // income classification. Keep the original document fallback for it.
      if (row.mapped_role == null && row.document_kind !== "voucher") continue;
      documents.set(String(row.source_ledger_id), {
        revenueMinor: Number(row.revenue), costMinor: Number(row.cost),
        purchaseExpenseMinor: Number(row.expense), varianceMinor, taxCreditMinor: Number(row.tax),
      });
    } else if (varianceMinor !== 0) {
      const accountId = String(row.count_account);
      const list = counts.get(accountId) ?? [];
      list.push({entryDate: String(row.entry_date), exchangeRate: Number(row.exchange_rate), varianceMinor});
      counts.set(accountId, list);
    }
  }
  return {documents, counts};
}
