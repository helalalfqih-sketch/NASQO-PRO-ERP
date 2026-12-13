import type { DatabaseSync } from 'node:sqlite';
import { toMinorUnits } from './moneyMath.ts';
import { proportionalMinorUnits, SqliteValidationError, stockQtyTicks } from './sqliteDb.ts';

/** A linked supplier return removes the original net acquisition value. Never
 * infer the source from a price, supplier, receipt number or today's WAC. */
export function purchaseReturnCosts(
  db: DatabaseSync, workspace: string, entryId: string,
  requested: ReadonlyMap<string, { delta: number }>,
): Map<string, number> {
  const allocated = new Map<string, number>();
  const doc = db.prepare(`SELECT * FROM ledger_entries WHERE workspace_id=? AND id=? AND kind='return'
    AND direction='debit' AND original_invoice_id IS NOT NULL`).get(workspace, entryId);
  if (!doc) return allocated;
  const source = db.prepare(`SELECT * FROM ledger_entries WHERE workspace_id=? AND id=? AND kind='invoice'
    AND direction='credit' AND posting_status='posted' AND deleted=0 AND reversed_entry_id IS NULL`)
    .get(workspace, doc.original_invoice_id);
  const invalid = () => new SqliteValidationError('تعذّر مطابقة مردود الشراء مع الكمية والتكلفة الموثّقتين في الفاتورة الأصلية.');
  if (!source || source.account_id !== doc.account_id || source.currency !== doc.currency ||
      source.exchange_rate !== doc.exchange_rate || source.warehouse_id !== doc.warehouse_id ||
      String(source.entry_date) > String(doc.entry_date)) throw invalid();

  const prior = db.prepare(`SELECT id,account_id,currency,exchange_rate,warehouse_id FROM ledger_entries
    WHERE workspace_id=? AND original_invoice_id=? AND id<>? AND kind='return' AND direction='debit'
    AND posting_status='posted' AND deleted=0 AND reversed_entry_id IS NULL`).all(workspace, source.id, entryId);
  const lines = db.prepare(`SELECT inventory_item_id, posted_base_units, posted_cost_minor FROM invoice_lines
    WHERE workspace_id=? AND entry_id=? AND line_kind='item'`);
  const balances = new Map<string, { ticks: bigint; minor: number }>();
  let sourceValue = 0;
  for (const entry of [source, ...prior]) {
    if (entry.account_id !== doc.account_id || entry.currency !== doc.currency ||
        entry.exchange_rate !== doc.exchange_rate || entry.warehouse_id !== doc.warehouse_id) throw invalid();
    const rows = lines.all(workspace, entry.id);
    if (!rows.length) throw invalid();
    for (const line of rows) {
      const item = line.inventory_item_id, qty = line.posted_base_units, cost = line.posted_cost_minor;
      if (typeof item !== 'string' || !item || typeof qty !== 'number' || qty <= 0 ||
          typeof cost !== 'number' || !Number.isSafeInteger(cost) || cost < 0) throw invalid();
      const ticks = stockQtyTicks(qty);
      if (!ticks || Number(ticks) / 10000 !== qty) throw invalid();
      const balance = balances.get(item) ?? { ticks: 0n, minor: 0 };
      const inbound = entry === source;
      if (inbound) sourceValue += cost;
      balance.ticks += inbound ? ticks : -ticks;
      balance.minor += inbound ? cost : -cost;
      if (balance.ticks < 0n || balance.minor < 0 || !Number.isSafeInteger(balance.minor)) throw invalid();
      balances.set(item, balance);
    }
  }
  if (!Number.isSafeInteger(sourceValue) ||
      sourceValue !== toMinorUnits(Number(source.amount)) - toMinorUnits(Number(source.tax_amount ?? 0))) throw invalid();
  for (const [id, remaining] of balances) {
    if (!remaining.ticks && remaining.minor) throw invalid();
    const info = requested.get(id);
    if (!info) continue;
    const ticks = stockQtyTicks(-info.delta);
    if (!ticks || ticks > remaining.ticks) throw invalid();
    allocated.set(id, proportionalMinorUnits(remaining.minor, ticks, remaining.ticks));
  }
  if (allocated.size !== requested.size) throw invalid();
  return allocated;
}
