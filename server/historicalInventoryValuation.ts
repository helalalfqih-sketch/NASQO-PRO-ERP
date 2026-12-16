import type { DatabaseSync } from 'node:sqlite';
import { divMoney, fromMinorUnits, parseExactDecimal } from './moneyMath.ts';
import { parseNormalizedDate } from '../src/utils/dateUtils.ts';

type Row = Record<string, unknown>;
export type HistoricalInventoryValue = {
  costAvailability: 'verified';
  quantity: number;
  valueMinor: number;
  remainingValue: number;
  costOfGoodsSoldMinor: number;
  unitCost: number;
  sourceLedgerIds: string[];
} | {
  costAvailability: 'unavailable';
  reason: string;
  quantity: null;
  valueMinor: null;
  remainingValue: null;
  costOfGoodsSoldMinor: null;
  unitCost: null;
  sourceLedgerIds: string[];
};
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const unavailable = (reason: string): HistoricalInventoryValue => ({
  costAvailability: 'unavailable', reason, quantity: null, valueMinor: null,
  remainingValue: null, costOfGoodsSoldMinor: null, unitCost: null, sourceLedgerIds: [],
});
function integer(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= -MAX && value <= MAX ? value : null;
  return typeof value === 'number' && Number.isSafeInteger(value) ? BigInt(value) : null;
}
function quantityTicks(value: unknown): bigint | null {
  const parsed = parseExactDecimal(value);
  if (!parsed) return null;
  const divisor = 10n ** BigInt(Math.max(0, parsed.scale - 4));
  if (parsed.value % divisor !== 0n) return null;
  const ticks = parsed.value / divisor * 10n ** BigInt(Math.max(0, 4 - parsed.scale));
  return ticks >= -MAX && ticks <= MAX ? ticks : null;
}
function read(db: DatabaseSync, query: string, workspace: string): Row[] {
  const statement = db.prepare(query);
  statement.setReadBigInts(true);
  return statement.all(workspace) as Row[];
}
function normalizedDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const iso = parseNormalizedDate(value).iso;
  return iso === value ? iso : null;
}
function stockSign(row: Row): bigint | null {
  if (row.kind !== 'invoice' && row.kind !== 'return') return null;
  if (row.direction !== 'debit' && row.direction !== 'credit') return null;
  const direction = row.direction === 'credit' ? 1n : -1n;
  if (row.doc_type == null) return direction;
  const type = Number(row.doc_type);
  const sign = [3, 9, 4].includes(type) ? 1n : [2, 7, 5].includes(type) ? -1n : null;
  return sign === direction ? sign : null;
}

/**
 * Read-only proof of dated carrying value for zero-origin native catalog stock.
 * Uses recorded base units and per-item posted minor-unit costs, never current
 * average/default prices. Reconciles all-time evidence to the current exact
 * balance and every document to its source-linked inventory journal.
 *
 * Legacy/opening/count/transfer cases without this complete evidence return an
 * explicit unavailable result. This does not recost, migrate, post or rewrite
 * anything. Callers must not replace unavailable with zero or a price fallback.
 */
export function readHistoricalInventoryValuations(
  db: DatabaseSync, workspace: string, toDate: string, fromDate?: string,
): Map<string, HistoricalInventoryValue> {
  if (!workspace.trim() || !normalizedDate(toDate) || (fromDate !== undefined && (!normalizedDate(fromDate) || fromDate > toDate))) throw new TypeError('Invalid historical inventory scope/date');
  const items = read(db, `SELECT id, warehouse_id, currency_code, quantity, quantity_unverified,
    valuation_minor, legacy_stock_pending FROM inventory_items WHERE workspace_id=?`, workspace);
  const audits = read(db, `SELECT row_id, action, summary_json FROM audit_log
    WHERE workspace_id=? AND table_name='inventory_items'`, workspace);
  const lines = read(db, `SELECT l.inventory_item_id, l.posted_base_units, l.posted_cost_minor,
    e.id AS entry_id, e.kind, e.direction, e.doc_type, e.entry_date, e.currency, e.source_origin,
    e.deleted, e.posting_status, e.amount, e.reversed_entry_id, e.reversal_entry_id,
    e.account_id, e.exchange_rate, e.original_invoice_id, e.document_number,
    e.warehouse_id AS entry_warehouse_id, l.warehouse_id AS line_warehouse_id,
    COALESCE(NULLIF(l.warehouse_id,''),NULLIF(e.warehouse_id,'')) AS warehouse_id
    FROM invoice_lines l JOIN ledger_entries e ON e.id=l.entry_id AND e.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND l.line_kind='item' AND l.inventory_item_id IS NOT NULL ORDER BY l.id`, workspace);
  const journals = read(db, `SELECT id, source_ledger_id, entry_date, currency, posting_status,
    total_debit_minor,total_credit_minor FROM journal_entries WHERE workspace_id=? AND source_ledger_id IS NOT NULL`, workspace);
  const legs = read(db, `SELECT l.journal_id,l.debit_minor,l.credit_minor,a.system_posting_role,
    a.currency AS account_currency,a.id AS account_id FROM journal_entry_lines l
    LEFT JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id WHERE l.workspace_id=?`, workspace);
  const transfers = read(db, `SELECT stl.inventory_item_id, stl.destination_item_id,
    stl.posted_base_units, stl.posted_cost_minor, st.transfer_date
    FROM stock_transfer_lines stl
    JOIN stock_transfers st ON st.id=stl.transfer_id AND st.workspace_id=stl.workspace_id
    WHERE stl.workspace_id=?`, workspace);
  const itemMap = new Map(items.map(item => [String(item.id), item]));
  const reasons = new Map<string, string>();
  const mark = (id: string, reason: string) => { if (!reasons.has(id)) reasons.set(id, reason); };
  const creations = new Map<string, number>();
  for (const a of audits) {
    const id = String(a.row_id);
    if (!itemMap.has(id)) continue;
    if (a.action === 'insert') {
      try {
        const data = JSON.parse(String(a.summary_json));
        if (data === null || typeof data !== 'object' || quantityTicks(data.quantity) !== 0n) mark(id, 'UNPROVEN_ZERO_OPENING');
      } catch { mark(id, 'INVALID_OPENING_PROVENANCE'); }
      creations.set(id, (creations.get(id) ?? 0) + 1);
    } else if (a.action !== 'catalog-update') mark(id, 'UNSUPPORTED_STOCK_OPERATION');
  }
  for (const item of items) {
    const id = String(item.id);
    if (creations.get(id) !== 1) mark(id, 'UNPROVEN_ZERO_OPENING');
    if (Number(item.quantity_unverified) !== 0 || item.legacy_stock_pending != null) mark(id, 'UNVERIFIED_OPENING');
    if (!String(item.currency_code ?? '').trim()) mark(id, 'MISSING_CURRENCY');
  }
  for (const t of transfers) {
    if (t.posted_base_units == null || t.posted_cost_minor == null || t.destination_item_id == null) {
      if (t.inventory_item_id != null) mark(String(t.inventory_item_id), 'TRANSFER_COST_PROVENANCE_REQUIRED');
      if (t.destination_item_id != null) mark(String(t.destination_item_id), 'TRANSFER_COST_PROVENANCE_REQUIRED');
    }
  }
  const byDocument = new Map<string, Row[]>();
  for (const line of lines) {
    const id = String(line.entry_id);
    if (!byDocument.has(id)) byDocument.set(id, []);
    byDocument.get(id)!.push(line);
  }
  const journalsBySource = new Map<string, Row[]>();
  for (const j of journals) {
    const id = String(j.source_ledger_id);
    if (!journalsBySource.has(id)) journalsBySource.set(id, []);
    journalsBySource.get(id)!.push(j);
  }
  const legsByJournal = new Map<string, Row[]>();
  for (const leg of legs) {
    const id = String(leg.journal_id);
    if (!legsByJournal.has(id)) legsByJournal.set(id, []);
    legsByJournal.get(id)!.push(leg);
  }
  type Sum = { allQty: bigint; allValue: bigint; datedQty: bigint; datedValue: bigint; periodCogs: bigint; sources: Set<string> };
  const sums = new Map<string, Sum>(items.map(i => [String(i.id), {allQty: 0n, allValue: 0n, datedQty: 0n, datedValue: 0n, periodCogs: 0n, sources: new Set<string>()}]));
  for (const t of transfers) {
    if (t.posted_base_units == null || t.posted_cost_minor == null || t.destination_item_id == null) continue;
    const srcId = String(t.inventory_item_id ?? '');
    const dstId = String(t.destination_item_id ?? '');
    const qty = quantityTicks(t.posted_base_units);
    const cost = integer(t.posted_cost_minor);
    const txDate = normalizedDate(t.transfer_date);
    if (!srcId || !dstId || !sums.has(srcId) || !sums.has(dstId) || qty === null || qty <= 0n || cost === null || cost < 0n || txDate === null) {
      if (srcId) mark(srcId, 'TRANSFER_COST_PROVENANCE_REQUIRED');
      if (dstId) mark(dstId, 'TRANSFER_COST_PROVENANCE_REQUIRED');
      continue;
    }
    const srcSum = sums.get(srcId)!;
    const dstSum = sums.get(dstId)!;
    srcSum.allQty -= qty;
    srcSum.allValue -= cost;
    dstSum.allQty += qty;
    dstSum.allValue += cost;
    if (txDate <= toDate) {
      srcSum.datedQty -= qty;
      srcSum.datedValue -= cost;
      dstSum.datedQty += qty;
      dstSum.datedValue += cost;
    }
  }
  for (const [entryId, docLines] of byDocument) {
    const entry = docLines[0];
    const js = journalsBySource.get(entryId) ?? [];
    const invalidate = (reason: string) => docLines.forEach(l => mark(String(l.inventory_item_id), reason));
    const hasPostedEvidence = js.length > 0 || docLines.some(l => l.posted_cost_minor != null || l.posted_base_units != null);
    if (entry.posting_status === 'draft' || Number(entry.deleted) !== 0 || ['quote','order'].includes(String(entry.kind))) {
      if (hasPostedEvidence) invalidate('NON_POSTED_DOCUMENT_HAS_STOCK_EVIDENCE');
      continue;
    }
    const sign = stockSign(entry), date = normalizedDate(entry.entry_date);
    if (entry.source_origin !== 'native' || !['posted','reversed'].includes(String(entry.posting_status)) || sign === null || date === null) {
      invalidate('UNSUPPORTED_DOCUMENT_PROVENANCE'); continue;
    }
    if (entry.kind === 'return' && entry.reversed_entry_id == null) {
      const explicit = entry.original_invoice_id == null ? '' : String(entry.original_invoice_id);
      const textual = String(entry.document_number ?? '').trim();
      const source = byDocument.get(explicit || textual)?.[0];
      const conflicting = explicit && byDocument.has(textual) && explicit !== textual;
      const sourceItems = new Set((byDocument.get(explicit || textual) ?? []).map(l => String(l.inventory_item_id)));
      if (!source || conflicting || source.kind !== 'invoice' || source.reversed_entry_id != null ||
          source.account_id !== entry.account_id || source.currency !== entry.currency ||
          source.exchange_rate !== entry.exchange_rate || source.entry_warehouse_id !== entry.entry_warehouse_id ||
          String(source.entry_date) > date || stockSign(source) !== -sign ||
          docLines.some(l => !sourceItems.has(String(l.inventory_item_id)))) {
        invalidate('INVALID_RETURN_SOURCE_LINK'); continue;
      }
    }
    // Reversal identities must be reciprocal and scope/date-consistent.
    if (entry.reversed_entry_id != null) {
      const original = byDocument.get(String(entry.reversed_entry_id))?.[0];
      if (!original || String(original.reversal_entry_id) !== entryId || original.posting_status !== 'reversed' ||
          original.currency !== entry.currency || String(original.entry_date) > date || stockSign(original) !== -sign) {
        invalidate('INVALID_REVERSAL_LINK'); continue;
      }
    }
    if (entry.posting_status === 'reversed') {
      const reversal = byDocument.get(String(entry.reversal_entry_id))?.[0];
      if (!reversal || reversal.reversed_entry_id !== entryId) { invalidate('INVALID_REVERSAL_LINK'); continue; }
    }
    const costSource = entry.reversed_entry_id == null ? entry : byDocument.get(String(entry.reversed_entry_id))![0];
    const affectsCogs = (costSource.kind === 'invoice' && costSource.direction === 'debit') ||
      (costSource.kind === 'return' && costSource.direction === 'credit');
    let docValue = 0n, valid = true;
    for (const line of docLines) {
      const item = itemMap.get(String(line.inventory_item_id));
      const quantity = quantityTicks(line.posted_base_units), cost = integer(line.posted_cost_minor);
      if (!item || item.currency_code !== line.currency || String(item.warehouse_id ?? '') !== String(line.warehouse_id ?? '') ||
          !line.warehouse_id || (line.entry_warehouse_id && line.line_warehouse_id && line.entry_warehouse_id !== line.line_warehouse_id) || quantity === null || quantity < 0n || cost === null || cost < 0n) { valid = false; break; }
      docValue += sign * cost;
    }
    if (!valid) { invalidate('MISSING_OR_CONFLICTING_POSTED_COST'); continue; }
    // A zero-amount/zero-cost document legitimately has no journal in this schema.
    if (!(js.length === 0 && entry.amount === 0 && docValue === 0n)) {
      if (js.length !== 1) { invalidate('MISSING_OR_DUPLICATE_SOURCE_JOURNAL'); continue; }
      const j = js[0], jl = legsByJournal.get(String(j.id)) ?? [];
      let debit = 0n, credit = 0n, inventory = 0n, cogs = 0n;
      valid = jl.length > 0 && j.currency === entry.currency && j.entry_date === date && ['posted','reversed'].includes(String(j.posting_status));
      for (const leg of jl) {
        const d = integer(leg.debit_minor), c = integer(leg.credit_minor);
        if (d === null || c === null || d < 0n || c < 0n || (d === 0n) === (c === 0n) || !leg.account_id || leg.account_currency !== entry.currency) { valid = false; break; }
        debit += d; credit += c;
        if (leg.system_posting_role === 'inventory') inventory += d - c;
        if (leg.system_posting_role === 'cost') cogs += d - c;
      }
      if (!valid || debit !== credit || integer(j.total_debit_minor) !== debit || integer(j.total_credit_minor) !== credit || inventory !== docValue || cogs !== (affectsCogs ? -docValue : 0n)) {
        invalidate('POSTED_COST_JOURNAL_MISMATCH'); continue;
      }
    }
    for (const line of docLines) {
      const sum = sums.get(String(line.inventory_item_id))!;
      const quantity = quantityTicks(line.posted_base_units)! * sign, cost = integer(line.posted_cost_minor)! * sign;
      sum.allQty += quantity; sum.allValue += cost;
      if (date <= toDate) {
        sum.datedQty += quantity; sum.datedValue += cost; sum.sources.add(entryId);
        if (affectsCogs && (!fromDate || date >= fromDate)) sum.periodCogs -= cost;
      }
    }
  }
  const result = new Map<string, HistoricalInventoryValue>();
  for (const item of items) {
    const id = String(item.id), sum = sums.get(id)!;
    const currentValue = item.valuation_minor == null && quantityTicks(item.quantity) === 0n ? 0n : integer(item.valuation_minor);
    if (quantityTicks(item.quantity) !== sum.allQty || currentValue !== sum.allValue) mark(id, 'UNRECONCILED_CURRENT_BALANCE');
    if (sum.datedQty < 0n || sum.datedValue < 0n || sum.datedQty > MAX || sum.datedValue > MAX ||
        (sum.datedQty === 0n && sum.datedValue !== 0n) || sum.periodCogs > MAX || sum.periodCogs < -MAX) mark(id, 'INVALID_DATED_BALANCE');
    const reason = reasons.get(id);
    if (reason) { result.set(id, unavailable(reason)); continue; }
    try {
      const quantity = fromMinorUnits(Number(sum.datedQty), 4);
      const valueMinor = Number(sum.datedValue), remainingValue = fromMinorUnits(valueMinor);
      result.set(id, {costAvailability:'verified', quantity, valueMinor, remainingValue,
        costOfGoodsSoldMinor: Number(sum.periodCogs), unitCost: quantity === 0 ? 0 : divMoney(remainingValue, quantity, 8), sourceLedgerIds:[...sum.sources]});
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      result.set(id, unavailable('UNREPRESENTABLE_REPORT_VALUE'));
    }
  }
  return result;
}
