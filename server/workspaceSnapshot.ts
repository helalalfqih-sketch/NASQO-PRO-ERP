import crypto from "node:crypto";
import { addMoney, divMoney, fromMinorUnits, roundMoney, mulMoney, subMoney, toMinorUnits } from "./moneyMath.ts";
import type { DatabaseSync } from "node:sqlite";
import { SQLITE_SCHEMA_VERSION, UNIFIED_SQLITE_TABLES } from "./sqliteSchema.ts";
import { exactAvgCostFromMinor, SqliteValidationError, stockQtyTicks, stockSignForEntry, validateRestoredReturns, validatedFiscalCutoff, validatedVatConfig, withTransaction } from "./sqliteDb.ts";
import { journalPostingFingerprint, ledgerFingerprintFromRows } from "./postingIdentity.ts";
import { parseNormalizedDate } from "../src/utils/dateUtils.ts";
import { validateBusinessProfile, validatePreferenceReferences } from "../src/utils/businessSetup.ts";

type Row = Record<string, string | number | null>;
export type WorkspaceSnapshot = {
  format: "nasqo-workspace-tables-v1";
  schemaVersion: number;
  tables: Record<string, Row[]>;
  /** Optional for pre-numbering backups. Kept outside the 31 domain tables. */
  issuedNumbers?: Row[];
  sha256: string;
};

const fail = (detail: string): never => {
  throw new SqliteValidationError(`لم تُستعد النسخة: ${detail}. لم تتغير بيانات العمل.`);
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function checksum(value: Omit<WorkspaceSnapshot, "sha256">): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** A data-only manifest: no DDL, SQL, triggers or executable backup contents. */
export function snapshotFromTables(tables: Record<string, unknown[]>, issuedNumbers: unknown[] = []): WorkspaceSnapshot {
  const payload = { format: "nasqo-workspace-tables-v1" as const, schemaVersion: SQLITE_SCHEMA_VERSION,
    tables: tables as Record<string, Row[]>, ...(issuedNumbers.length ? { issuedNumbers: issuedNumbers as Row[] } : {}) };
  return { ...payload, sha256: checksum(payload) };
}

export function captureWorkspaceSnapshot(db: DatabaseSync, workspaceId: string): WorkspaceSnapshot {
  return withTransaction(db, () => snapshotFromTables(Object.fromEntries(UNIFIED_SQLITE_TABLES.map(table => {
    const records = db.prepare(`SELECT * FROM "${table}" WHERE ${table === "workspaces" ? "id" : "workspace_id"} = ? ORDER BY rowid`).all(workspaceId);
    // Peer identity is a sparse extension to the v1 portable format. Keep
    // prior journal rows byte-compatible and checksum every actual link.
    if (table === "journal_entries") {
      for (const row of records) if (row.transfer_peer_id === null) delete row.transfer_peer_id;
    }
    if (table === "inventory_items") {
      for (const row of records) {
        if (row.legacy_stock_pending === null) delete row.legacy_stock_pending;
        if (row.default_purchase_price_minor === null) delete row.default_purchase_price_minor;
      }
    }
    return [table, records];
  })), db.prepare("SELECT workspace_id, book, number FROM issued_document_numbers WHERE workspace_id=? ORDER BY book, number").all(workspaceId)));
}

// SQLite's dynamic typing would silently coerce decimal-looking text (or
// retain non-numeric text) on restore. Numeric financial columns must already
// be canonical numbers; validate without rewriting any accepted backup values.
const financialColumns: Readonly<Record<string, readonly [readonly string[], readonly string[], (readonly string[])?]>> = {
  accounts: [["opening_balance", "credit_limit"], []],
  currencies: [[], [], ["rate_primary", "rate_secondary"]],
  inventory_items: [["avg_cost", "selling_price", "catalog_reference_cost", "sprice2", "sprice3"], ["quantity", "min_threshold", "count2", "count3"]],
  ledger_entries: [["amount", "raw_dain", "raw_madin", "tax_amount", "discount", "paid_amount"], ["bonus"], ["exchange_rate"]],
  invoice_lines: [["total", "discount", "unit_cost_at_sale"], ["price", "quantity", "bonus", "posted_base_units"]],
  journal_entries: [[], [], ["exchange_rate"]],
  stock_transfer_lines: [[], ["quantity"]],
  price_offers: [["dain", "madin", "discount"], ["bonus"]],
  price_offer_lines: [["total"], ["price", "quantity"]],
  archived_documents: [["dain", "madin", "discount", "discount_amount"], ["bonus"]],
  archived_document_lines: [["total", "discount"], ["price", "quantity", "bonus"]],
  erp_employees: [["basic_salary", "allowances", "deductions"], []],
  erp_deals: [["value"], []],
  erp_production_orders: [[], ["quantity_to_produce"]],
  erp_cost_centers: [["budget", "extra_posted_spend"], []],
};

// Only the original SmartPro register formats used zero as "no conversion".
// Keep the stored sentinel intact. Journals and currency masters have no such convention.
export function assertBackupExchangeRate(rate: unknown, column: string, origin?: unknown): void {
  const legacyZero = rate === 0 && (origin === "legacy_sqlite" || origin === "smartpro_sql");
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate > Number.MAX_SAFE_INTEGER ||
      (rate <= 0 && !legacyZero)) fail(`سعر صرف غير صالح في ${column}`);
}

const minorUnitColumns: Readonly<Record<string, readonly string[]>> = {
  inventory_items: ["valuation_minor", "default_purchase_price_minor"],
  invoice_lines: ["posted_cost_minor"],
  journal_entry_lines: ["debit_minor", "credit_minor"],
  journal_entries: ["total_debit_minor", "total_credit_minor"],
};

function assertSnapshotMoney(table: string, row: Row): void {
  const minorFields = minorUnitColumns[table];
  if (minorFields) {
    for (const column of minorFields) {
      const value = row[column];
      if (value == null) continue;
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
        return fail(`قيمة غير صالحة في ${table}.${column}`);
      }
      try { fromMinorUnits(value, 2); }
      catch { return fail(`دقة رقمية غير مدعومة في ${table}.${column}`); }
    }
  }
  const fields = financialColumns[table];
  if (!fields) return;
  for (let i = 0; i < fields.length; i++) {
    for (const column of fields[i] ?? []) {
      const value = row[column];
      if (i === 2) {
        if (value !== undefined) assertBackupExchangeRate(value, `${table}.${column}`,
          table === "ledger_entries" ? row.source_origin : undefined);
        continue;
      }
      if (value == null) continue;
      if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) fail(`دقة رقمية غير مدعومة في ${table}.${column}`);
      try { roundMoney(value, i === 0 ? 2 : 4); }
      catch { fail(`دقة رقمية غير مدعومة في ${table}.${column}`); }
    }
  }
}

function nativeMinor(value: Row[string]) {
  if (typeof value !== 'number' || value < 0 || roundMoney(value) !== value) return fail('مبلغ المستند غير صالح بوحدات العملة');
  return toMinorUnits(value);
}

/** Reconcile the recorded operands and each non-party leg of a modern native
 * invoice. Historical unit factors and exchange rates must never be looked up
 * on today's catalog. A repeated stock item can allocate its entire booked
 * cost to one line, so compare recorded cost at document scope. */
function validateNativeInvoice(doc: Row, items: Row[], offsetLegs: Row[], accounts: Map<Row[string], Row>,
    historical?: 'unlinked' | 'credit-sale') {
  const amount = nativeMinor(doc.amount), tax = nativeMinor(doc.tax_amount ?? 0);
  const discount = nativeMinor(doc.discount ?? 0);
  const debit = doc.direction === 'debit';
  const sale = doc.kind === 'invoice' ? debit : !debit;
  if (tax > amount || (doc.kind === 'invoice' && doc.original_invoice_id != null)) {
    return fail('ضريبة الفاتورة أو مرجع المستند الأصلي غير صالح');
  }
  let lineNet = 0n, cost = 0n;
  let hasStock = false;
  const oldCosts = new Map<Row[string], {ticks: bigint; price: number}>();
  const factors = new Map<Row[string], Map<number, bigint>>();
  for (const line of items) {
    const {quantity, price} = line;
    if (typeof quantity !== 'number' || quantity <= 0 || typeof price !== 'number' || price < 0 ||
        quantity !== roundMoney(quantity, 4) || price !== roundMoney(price, 4)) {
      return fail('كمية بند الفاتورة أو سعره غير صالح');
    }
    const gross = nativeMinor(mulMoney(quantity, price));
    const lineDiscount = nativeMinor(line.discount ?? 0);
    if (gross - lineDiscount !== nativeMinor(line.total)) return fail('صافي بند الفاتورة لا يطابق الكمية والسعر والخصم');
    lineNet += BigInt(gross - lineDiscount);
    if (line.line_kind !== 'item' || historical === 'unlinked') continue;
    hasStock = true;
    if (!line.inventory_item_id || (!historical && line.posted_cost_minor == null) ||
        typeof line.posted_base_units !== 'number' || line.posted_base_units <= 0) {
      return fail('بيانات ترحيل بند المخزون غير مكتملة');
    }
    // Bonuses are already base units. Secondary pack sizes may have
    // changed since posting, but a single posting used one integral factor
    // per item and unit. Never recalculate it from the current catalog.
    const units = stockQtyTicks(line.posted_base_units) - stockQtyTicks(Number(line.bonus ?? 0));
    const qty = stockQtyTicks(quantity);
    const unit = line.unit_num ?? 1;
    const byUnit = factors.get(line.inventory_item_id) ?? new Map<number, bigint>();
    if (typeof unit !== 'number' || ![1, 2, 3].includes(unit) || units <= 0n || units % qty !== 0n ||
        (unit === 1 && units !== qty) || (byUnit.has(unit) && byUnit.get(unit) !== units / qty)) {
      return fail('كمية الوحدة الأساسية لا تطابق بند المخزون');
    }
    byUnit.set(unit, units / qty);
    factors.set(line.inventory_item_id, byUnit);
    if (historical === 'credit-sale') {
      // This writer accumulated base units per item before rounding COGS.
      // Reconcile that computation to the GL without filling any columns.
      const saved = oldCosts.get(line.inventory_item_id);
      if (typeof line.unit_cost_at_sale !== 'number' || line.unit_cost_at_sale < 0 ||
          (saved && saved.price !== line.unit_cost_at_sale)) return fail('تكلفة البيع التاريخية غير متطابقة');
      oldCosts.set(line.inventory_item_id, {ticks: (saved?.ticks ?? 0n) + stockQtyTicks(line.posted_base_units),
        price: line.unit_cost_at_sale});
    } else cost += BigInt(line.posted_cost_minor!);
  }
  for (const {ticks, price} of oldCosts.values()) {
    cost += BigInt(nativeMinor(mulMoney(fromMinorUnits(Number(ticks), 4), price)));
  }
  const net = BigInt(amount - tax);
  if (items.length && lineNet - BigInt(discount) !== net) return fail('مجموع بنود الفاتورة لا يطابق صافي المستند');

  if (historical === 'unlinked') return;

  // Debit is positive. Match each signed amount once, regardless of row order.
  const match = (role: string, signed: bigint) => {
    if (!signed) return;
    const index = offsetLegs.findIndex(leg => accounts.get(leg.account_id)?.system_posting_role === role &&
      BigInt(leg.debit_minor!) - BigInt(leg.credit_minor!) === signed);
    if (index < 0) return fail('حسابات ترحيل الفاتورة أو مبالغها لا تطابق المستند');
    offsetLegs.splice(index, 1);
  };
  const sign = debit ? -1n : 1n;
  match('tax', sign * BigInt(tax));
  if (hasStock) match('inventory', sign * cost);
  if (sale) {
    match('revenue', sign * net);
    match('cost', -sign * cost);
  } else if (!hasStock) {
    match('purchases', sign * net);
  } else if (doc.kind === 'return') {
    match('purchaseVariance', cost - net);
  } else if (cost !== net) {
    return fail('تكلفة المشتريات لا تطابق قيمة المخزون');
  }
  if (offsetLegs.length) return fail('توجد أطراف إضافية لا تطابق الفاتورة');
}

type RegistrationEvent = {position: number; action: string; details: Record<string, unknown>};

// A v6 draft keeps the fingerprint of its initial request, including the
// draft status. Only the ordered update and posting audits attest its final
// amount. Never turn an unposted draft into a posting during restore.
function historicalPostingPosition(doc: Row, items: Row[], events: RegistrationEvent[], verifiedSale: boolean): number {
  const invalid = () => fail('تسلسل تسجيل المستند التاريخي أو بصمة طلبه غير متطابق');
  const [insert, ...changes] = events;
  if (insert?.action !== 'insert' || insert.details.entryNumber !== doc.entry_number ||
      typeof insert.details.amount !== 'number' || insert.details.amount <= 0) return invalid();
  const initial = insert.details;
  const draft = initial.postingStatus === 'draft';
  const posting = draft ? changes.pop() : insert;
  if (!posting || (draft ? posting.action !== 'post' : initial.postingStatus !== 'posted' || changes.length > 0) ||
      posting.details.amount !== doc.amount) return invalid();
  let finalAmount = initial.amount, count = initial.linesCount;
  for (const event of changes) {
    if (event.action !== 'update' || typeof event.details.amount !== 'number' || event.details.amount <= 0) return invalid();
    finalAmount = event.details.amount;
    count = event.details.linesUpdated ?? count;
  }
  if (finalAmount !== doc.amount || count !== items.length) return invalid();

  const request = {...doc, amount: initial.amount, posting_status: initial.postingStatus};
  const matches = (lines: Row[]) => ledgerFingerprintFromRows(request, lines) === doc.request_fingerprint;
  if (matches(items)) return posting.position;
  // A single edited line can be checked against the original recorded total.
  // Accept a candidate only when the entire original hash matches. This is
  // verification in memory, never a reconstruction of persisted invoice data.
  const line = items[0];
  if (!draft || initial.linesCount !== 1 || items.length !== 1 ||
      !changes.some(event => event.details.linesUpdated === 1) ||
      typeof line.quantity !== 'number' || line.quantity <= 0) return invalid();
  let total: number, gross: number;
  try {
    total = addMoney(subMoney(insert.details.amount, Number(doc.tax_amount ?? 0)), Number(doc.discount ?? 0));
    gross = addMoney(total, Number(line.discount ?? 0));
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
    return invalid();
  }
  if (total < 0 || gross < 0) return invalid();
  // A price-only or quantity-only edit leaves the other factor on this
  // exact line. Neither a catalog price nor a later average is evidence.
  for (const [retained, changed] of [['quantity', 'price'], ['price', 'quantity']] as const) {
    const factor = line[retained];
    if (typeof factor !== 'number' || factor <= 0) continue;
    try {
      const value = divMoney(gross, factor, 4);
      if ((changed !== 'quantity' || value > 0) &&
          matches([{...line, [changed]: value, total}])) return posting.position;
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
    }
  }
  // Writer 0336af94 initialized an item row at quantity 1. That is one
  // candidate for the initial hash, never evidence of the final operands.
  // Only a credit sale with its own journal hash, booked base units and
  // matching COGS can independently establish the final edit.
  if (verifiedSale && line.quantity !== 1 && line.unit_num === 1 &&
      typeof line.posted_base_units === 'number' && line.posted_base_units > 0 &&
      typeof line.unit_cost_at_sale === 'number' && line.unit_cost_at_sale > 0 &&
      matches([{...line, quantity: 1, price: gross, total}])) return posting.position;
  return invalid();
}

// A draft hash proves the original request. On old purchases the closing
// stock is a separate check on the final quantity, but only with a recorded
// opening and a complete sequence of movements in demonstrable base units.
function reconcileHistoricalQuantities(tables: WorkspaceSnapshot['tables'], docs: Map<Row[string], Row>,
    targets: Set<Row[string]>) {
  if (!targets.size) return;
  const balances = new Map<Row[string], bigint>();
  for (const event of tables.audit_log) {
    if (event.table_name !== 'inventory_items') continue;
    // The old batch operation recorded a count, without individual IDs.
    if (event.row_id === 'batch' && event.action === 'update') return;
    if (!targets.has(event.row_id) || event.action === 'catalog-update') continue;
    if (event.action !== 'insert' || balances.has(event.row_id)) {
      targets.delete(event.row_id);
      continue;
    }
    let opening: unknown;
    try { opening = JSON.parse(String(event.summary_json)); } catch { targets.delete(event.row_id); continue; }
    if (!object(opening) || typeof opening.quantity !== 'number' || opening.quantity < 0) {
      targets.delete(event.row_id);
      continue;
    }
    balances.set(event.row_id, stockQtyTicks(opening.quantity));
  }
  for (const line of tables.stock_transfer_lines) targets.delete(line.inventory_item_id);
  for (const line of tables.invoice_lines) {
    const id = line.inventory_item_id;
    if (line.line_kind !== 'item' || !targets.has(id) || !balances.has(id)) continue;
    const doc = docs.get(line.entry_id);
    if (doc?.posting_status === 'draft' || doc?.kind === 'quote' || doc?.kind === 'order') continue;
    if (!doc || doc.source_origin !== 'native' || doc.deleted ||
        (doc.posting_status !== 'posted' && doc.posting_status !== 'reversed') ||
        (doc.kind !== 'invoice' && doc.kind !== 'return') ||
        (doc.direction !== 'credit' && doc.direction !== 'debit') ||
        (line.posted_base_units == null && (line.unit_num ?? 1) !== 1)) {
      targets.delete(id);
      continue;
    }
    const units = line.posted_base_units == null
      ? stockQtyTicks(Number(line.quantity)) + stockQtyTicks(Number(line.bonus ?? 0))
      : stockQtyTicks(Number(line.posted_base_units));
    const sign = stockSignForEntry(doc.kind, doc.direction, doc.doc_type == null ? null : Number(doc.doc_type));
    balances.set(id, balances.get(id)! + BigInt(sign) * units);
  }
  for (const item of tables.inventory_items) {
    if (!targets.has(item.id) || !balances.has(item.id) || item.quantity_unverified !== 0 ||
        item.legacy_ref || item.legacy_stock_pending != null) continue;
    if (typeof item.quantity !== 'number' || stockQtyTicks(item.quantity) !== balances.get(item.id))
      return fail('كمية الصنف لا تطابق الرصيد الافتتاحي والحركات التاريخية الموثقة');
  }
}

// Schema v6 and request fingerprints preceded both document reservations
// and per-line booked cost. The first journal writer supported only local,
// unpaid, untaxed stock credit sales. No other old register acquired a GL.
function validateNativePostings(snapshot: WorkspaceSnapshot, docs: Map<Row[string], Row>): void {
  const {tables, issuedNumbers = []} = snapshot;
  const ledgerNumbers = new Set(issuedNumbers.filter(r => r.book === 'ledger').map(r => r.number));
  const journalNumbers = new Set(issuedNumbers.filter(r => r.book === 'journal').map(r => r.number));
  const inventory = new Map(tables.inventory_items.map(row => [row.id, row]));
  const historicalItems = new Set<Row[string]>();
  const accountById = new Map(tables.accounts.map(a => [a.id, a]));
  const byDoc = new Map(tables.journal_entries.filter(j => j.source_ledger_id != null).map(j => [j.source_ledger_id, j]));
  const legs = new Map<Row[string], Row[]>(), lines = new Map<Row[string], Row[]>();
  for (const leg of tables.journal_entry_lines) {
    const list = legs.get(leg.journal_id) ?? [];
    list.push(leg);
    legs.set(leg.journal_id, list);
  }
  for (const line of tables.invoice_lines) {
    const list = lines.get(line.entry_id) ?? [];
    list.push(line);
    lines.set(line.entry_id, list);
  }
  const registrations = new Map<Row[string], RegistrationEvent[]>();
  const payments = new Map<Row[string], Row>();
  const valuedAt = new Map<Row[string], number>();
  const journalIds = new Set(tables.journal_entries.map(journal => journal.id));
  for (const [position, event] of tables.audit_log.entries()) {
    if (event.table_name === 'ledger_entries') {
      const doc = docs.get(event.row_id);
      if (!doc) continue;
      if (ledgerNumbers.has(doc.entry_number) && byDoc.has(doc.id) &&
          (event.action === 'insert' || event.action === 'post')) {
        for (const line of lines.get(doc.id) ?? []) {
          if (line.posted_cost_minor != null && line.posted_base_units != null) valuedAt.set(line.inventory_item_id, position);
        }
        continue;
      }
      if (!['insert', 'update', 'post', 'insert_partial_payment'].includes(String(event.action))) continue;
    } else if (event.table_name !== 'inventory_items' || event.action !== 'stock-count') continue;
    let details: unknown;
    try { details = JSON.parse(String(event.summary_json)); } catch { continue; }
    if (!object(details)) continue;
    if (event.action === 'stock-count') {
      if (typeof details.journalId === 'string' && journalIds.has(details.journalId)) valuedAt.set(event.row_id, position);
    } else if (event.action !== 'insert_partial_payment') {
      // Both writers record journal insertion immediately before the source
      // registration. A surviving audit row for a missing GL contradicts an
      // attempt to establish historical, journal-free provenance.
      const previous = tables.audit_log[position - 1];
      if ((event.action === 'insert' || event.action === 'post') && previous?.table_name === 'journal_entries' &&
          previous.action === 'insert' && !journalIds.has(previous.row_id)) continue;
      const events = registrations.get(event.row_id) ?? [];
      events.push({position, action: String(event.action), details});
      registrations.set(event.row_id, events);
    } else {
      const voucher = docs.get(event.row_id);
      if (voucher && typeof details.invoiceEntryId === 'string' && voucher.amount === details.paidAmount)
        payments.set(details.invoiceEntryId, voucher);
    }
  }
  for (const doc of docs.values()) {
    if (doc.source_origin !== 'native' || doc.deleted || ['quote', 'order'].includes(String(doc.kind)) ||
        doc.posting_status === 'historical_unposted') continue;
    const journal = byDoc.get(doc.id);
    const items = lines.get(doc.id) ?? [];
    const stock = items.filter(row => row.line_kind === 'item');
    const reserved = ledgerNumbers.has(doc.entry_number) || (!!journal && journalNumbers.has(journal.entry_number));
    const hasBookedCost = stock.some(line => line.posted_cost_minor != null);
    // Reversals have inverse invoice roles and no independent request hash.
    const current = doc.request_fingerprint != null || (reserved && doc.reversed_entry_id == null);
    if (!journal && !current && !reserved && !hasBookedCost) continue;
    const amount = nativeMinor(doc.amount), paid = nativeMinor(doc.paid_amount ?? 0);
    if (!amount || paid > amount || paid && (doc.kind !== 'invoice' || doc.payment !== 'credit')) {
      return fail('دفعة الفاتورة لا تطابق المبلغ أو طريقة السداد');
    }
    if (doc.posting_status === 'draft') continue;
    const debit = doc.direction === 'debit';
    const invoice = doc.kind === 'invoice' || doc.kind === 'return';
    if (current && (doc.raw_dain !== (debit || doc.settled_on_receipt ? doc.amount : 0) ||
        doc.raw_madin !== (!debit || doc.settled_on_receipt ? doc.amount : 0))) {
      return fail('طرفا المستند لا يطابقان المبلغ المسجّل');
    }
    let legacy: 'unlinked' | 'credit-sale' | undefined;
    if (!reserved && !hasBookedCost && doc.request_fingerprint != null && (!journal || stock.length)) {
      const oldSale = doc.kind === 'invoice' && debit && doc.invoice_content === 'items' && stock.length > 0 &&
        doc.currency === 'ريال' && doc.exchange_rate === 1 && doc.payment === 'credit' && doc.tax_amount === 0 && paid === 0;
      if (journal) {
        const recorded = journalPostingFingerprint({entryDate: journal.entry_date, description: journal.description,
          currency: journal.currency, exchangeRate: journal.exchange_rate, postingStatus: 'posted'},
          (legs.get(journal.id) ?? []).map(leg => ({accountId: leg.account_id, debitMinor: leg.debit_minor,
            creditMinor: leg.credit_minor, description: leg.description})));
        if (journal.description !== 'ترحيل فاتورة بيع #' + doc.entry_number || recorded !== journal.request_fingerprint)
          return fail('بصمة قيد البيع التاريخي لا تطابق بنوده');
      }
      const postedAt = historicalPostingPosition(doc, items, registrations.get(doc.id) ?? [],
        oldSale && stock.length === 1 && !!journal && Number(journal.total_debit_minor) > amount);
      if (doc.original_invoice_id != null || doc.reversed_entry_id != null ||
          accountById.get(doc.account_id)?.currency !== doc.currency || oldSale !== Boolean(journal) ||
          stock.some(line => {
            const item = inventory.get(line.inventory_item_id);
            // A later receipt or physical count may have established the
            // first booked balance since the historical operation.
            return !item || (item.valuation_minor != null && (valuedAt.get(item.id) ?? -1) <= postedAt) ||
              (line.posted_base_units != null) !== oldSale ||
              typeof line.unit_cost_at_sale !== 'number' || line.unit_cost_at_sale < 0;
          })) return fail('لا يوجد دليل مطابق على الترحيل التاريخي للمستند');
      if (paid > 0 && paid < amount) {
        const voucher = payments.get(doc.id);
        if (!voucher || voucher.kind !== 'voucher' || voucher.payment !== 'cash' || voucher.deleted ||
            voucher.direction === doc.direction || voucher.amount !== doc.paid_amount ||
            ['account_id', 'currency', 'entry_date', 'exchange_rate'].some(key => voucher[key] !== doc[key]))
          return fail('سند الدفعة التاريخية لا يطابق الفاتورة');
      }
      for (const line of stock) historicalItems.add(line.inventory_item_id);
      legacy = journal ? 'credit-sale' : 'unlinked';
    }
    if (!journal && !legacy) return fail('قيد ترحيل المستند غير موجود');
    if (journal && ['transfer', 'opening', 'currency'].includes(String(doc.kind))) continue; // transfer validation below
    const posting = journal ? legs.get(journal.id) ?? [] : [];
    const cash = invoice && doc.payment === 'cash';
    const party = posting.find(leg => leg[debit ? 'debit_minor' : 'credit_minor'] === amount &&
      (cash ? accountById.get(leg.account_id)?.is_cash_account === 1 : leg.account_id === doc.account_id));
    if (journal && (!party || accountById.get(doc.account_id)?.currency !== doc.currency ||
        posting.some(leg => accountById.get(leg.account_id)?.currency !== doc.currency))) {
      return fail('عملة المستند أو حسابه أو قيمته لا تطابق الترحيل');
    }
    if (!journal && !invoice) continue;
    if (!invoice) {
      if (doc.kind === 'voucher' && doc.original_invoice_id != null) {
        const source = docs.get(doc.original_invoice_id);
        if (!source || source.kind !== 'invoice' || source.paid_amount !== doc.amount || doc.id !== 'ppv:' + source.id ||
            !posting.some(leg => leg !== party && accountById.get(leg.account_id)?.is_cash_account === 1)) {
          return fail('سند الدفعة لا يطابق الفاتورة أو حساب النقدية');
        }
      }
      if (posting.length !== 2 || journal?.total_debit_minor !== amount ||
          (doc.counterpart_account_id && !posting.some(leg => leg.account_id === doc.counterpart_account_id))) {
        return fail('قيد السند لا يطابق طرفيه أو قيمته');
      }
      continue;
    }
    if (paid > 0 && !legacy) {
      const voucher = docs.get('ppv:' + doc.id);
      // Fully paid historical credit invoices originally carried no separate voucher.
      if ((voucher || current && paid !== amount) &&
          (!voucher || voucher.kind !== 'voucher' || voucher.payment !== 'cash' || voucher.direction === doc.direction ||
           voucher.amount !== doc.paid_amount || voucher.deleted || !byDoc.has(voucher.id) ||
           voucher.original_invoice_id != null && voucher.original_invoice_id !== doc.id ||
           ['entry_date', 'account_id', 'cashbox_id', 'currency', 'exchange_rate'].some(key => voucher[key] !== doc[key]))) {
        return fail('سند دفعة الفاتورة لا يطابق المستند أو قيده');
      }
    }
    if (current) {
      try {
        validateNativeInvoice(doc, items, posting.filter(leg => leg !== party), accountById, legacy);
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) return fail('دقة بنود الفاتورة تتجاوز النطاق المدعوم');
        throw error;
      }
      continue;
    }
    if (!items.length) continue;
    if (!stock.length || !stock.every(row => row.posted_cost_minor != null)) continue;
    const cost = stock.reduce((sum, row) => sum + BigInt(row.posted_cost_minor!), 0n);
    const booked = posting.reduce((sum, leg) => accountById.get(leg.account_id)?.system_posting_role === 'inventory'
      ? sum + BigInt(leg.debit_minor!) - BigInt(leg.credit_minor!) : sum, 0n);
    if (booked !== (debit ? -cost : cost)) return fail('تكلفة بنود الفاتورة لا تطابق قيد المخزون');
  }
  reconcileHistoricalQuantities(tables, docs, historicalItems);
}

// A historical cash movement can legitimately predate linked GL postings.
// A new linked transfer must contain reciprocal documents and exact cash and
// clearing legs. A matching checksum alone cannot establish these invariants.
function validateTransferPairs(tables: WorkspaceSnapshot['tables'], docs: Map<Row[string], Row>) {
  const byDoc = new Map<Row[string], Row>();
  const legs = new Map<Row[string], Row[]>();
  for (const j of tables.journal_entries) {
    const doc = docs.get(j.source_ledger_id);
    if (j.transfer_peer_id == null && !['transfer','currency','opening'].includes(String(doc?.kind))) continue;
    if (!doc || (j.transfer_peer_id != null && (doc.kind !== 'transfer' || doc.counterpart_account_id)) ||
        (j.transfer_peer_id == null && doc.kind === 'transfer' && !doc.counterpart_account_id))
      fail('رابط التحويل غير مكتمل');
    byDoc.set(j.source_ledger_id, j);
    legs.set(j.id, []);
  }
  if (!byDoc.size) return;
  for (const line of tables.journal_entry_lines) legs.get(line.journal_id)?.push(line);
  const boxes = new Map(tables.cashboxes.map(b => [b.id, b]));
  const accounts = new Map(tables.accounts.map(a => [a.id, a]));
  for (const [id, journal] of byDoc) {
    const doc = docs.get(id)!;
    if (journal.transfer_peer_id == null) {
      // A remittance uses two accounts within ONE journal. A cash transfer
      // instead uses clearing legs and must pass the reciprocal checks below.
      const remittance = doc.kind === 'transfer';
      const cash = doc.payment === 'cash';
      const settled = cash && doc.kind === 'currency';
      const box = boxes.get(doc.cashbox_id);
      const lines = legs.get(journal.id)!;
      const debit = doc.direction === 'debit';
      const subject = lines.find(l => l[debit ? 'debit_minor' : 'credit_minor'] === journal.total_debit_minor);
      const offset = lines.find(l => l[debit ? 'credit_minor' : 'debit_minor'] === journal.total_debit_minor);
      const party = accounts.get(doc.account_id);
      const actual = subject && accounts.get(subject.account_id);
      const other = offset && accounts.get(offset.account_id);
      const clearing = doc.kind === 'currency' ? 'currencyClearing' : 'opening';
      if (!['posted','reversed'].includes(String(doc.posting_status)) ||
          (doc.posting_status === 'reversed') !== (doc.reversal_entry_id != null) ||
          lines.length !== 2 || !actual || !other || !party || actual.id === other.id ||
          actual.currency !== doc.currency || other.currency !== doc.currency || party.currency !== doc.currency ||
          (!debit && doc.direction !== 'credit') || doc.doc_type != null ||
          doc.amount !== fromMinorUnits(Number(journal.total_debit_minor), 2) ||
          doc.raw_dain !== (debit || settled ? doc.amount : 0) || doc.raw_madin !== (!debit || settled ? doc.amount : 0) ||
          Boolean(doc.settled_on_receipt) !== settled ||
          (cash ? (!box || box.currency_code !== doc.currency) : doc.payment !== 'balance' || doc.cashbox_id != null) ||
          (settled ? actual.is_cash_account !== 1 : actual.id !== doc.account_id) ||
          (remittance ? (!cash || other.id !== doc.counterpart_account_id || other.is_cash_account !== 1) :
            (other.system_posting_role !== clearing || other.is_cash_account !== 0 || (doc.kind === 'opening' && cash))))
        return fail('قيد الحوالة أو المصارفة أو الافتتاح لا يطابق المستند');
      for (const reverse of [true, false]) {
        const field = reverse ? 'reversal_entry_id' : 'reversed_entry_id';
        const journalField = reverse ? 'reversal_journal_id' : 'reversed_journal_id';
        if (doc[field] == null && journal[journalField] == null) continue;
        const match = docs.get(doc[field]);
        const linked = byDoc.get(doc[field]);
        if (!match || !linked || linked.id !== journal[journalField] || match.direction === doc.direction ||
            match[reverse ? 'reversed_entry_id' : 'reversal_entry_id'] !== id ||
            linked[reverse ? 'reversed_journal_id' : 'reversal_journal_id'] !== journal.id ||
            ['kind','payment','account_id','counterpart_account_id','cashbox_id','currency','amount','exchange_rate']
              .some(key => match[key] !== doc[key]) ||
            !legs.get(linked.id)?.some(l => l.account_id === actual.id &&
              l[debit ? 'credit_minor' : 'debit_minor'] === journal.total_debit_minor))
          return fail('القيد العكسي لا يطابق مستند الحوالة أو المصارفة أو الافتتاح');
      }
      continue;
    }
    const peer = docs.get(journal.transfer_peer_id);
    const other = byDoc.get(journal.transfer_peer_id);
    const reversed = journal.reversed_journal_id != null;
    if (!peer || !other || other.transfer_peer_id !== id || peer.account_id === doc.account_id ||
        (doc.cashbox_id != null && doc.cashbox_id === peer.cashbox_id) ||
        peer.direction === doc.direction || !['debit', 'credit'].includes(String(doc.direction)) ||
        doc.posting_status !== peer.posting_status || journal.entry_date !== other.entry_date ||
        journal.exchange_rate !== other.exchange_rate || reversed !== (other.reversed_journal_id != null) ||
        typeof doc.amount !== 'number' || typeof journal.exchange_rate !== 'number')
      return fail('طرفا التحويل غير متطابقين');
    const out = doc.direction === 'debit';
    // Previously unbound boxes may acquire a posting account later. Validate
    // their immutable currency here, and their live mapping only at posting.
    const box = boxes.get(doc.cashbox_id);
    if (doc.payment !== 'cash' || doc.settled_on_receipt !== 0 ||
        doc.raw_dain !== (out ? doc.amount : 0) || doc.raw_madin !== (out ? 0 : doc.amount) ||
        (doc.cashbox_id != null && (!box || box.currency_code !== doc.currency)))
      return fail('الصندوق أو حركة النقد لا تطابق التحويل');
    const cancelled = doc.posting_status === 'reversed';
    if ((!cancelled && doc.posting_status !== 'posted') || cancelled !== (doc.reversal_entry_id != null) ||
        cancelled !== (journal.reversal_journal_id != null) || reversed !== (doc.reversed_entry_id != null) ||
        (reversed && cancelled))
      return fail('حالة عكس التحويل غير متطابقة');
    if (reversed || cancelled) {
      const matchId = reversed ? doc.reversed_entry_id : doc.reversal_entry_id;
      const match = docs.get(matchId);
      const posting = byDoc.get(matchId);
      if (!match || !posting || match.direction === doc.direction ||
          match[reversed ? 'reversal_entry_id' : 'reversed_entry_id'] !== id ||
          posting[reversed ? 'reversal_journal_id' : 'reversed_journal_id'] !== journal.id ||
          posting.transfer_peer_id !== peer[reversed ? 'reversed_entry_id' : 'reversal_entry_id'] ||
          ['account_id', 'amount', 'currency', 'exchange_rate', 'cashbox_id'].some(key => doc[key] !== match[key]))
        return fail('عكس التحويل لا يطابق المستند والقيد الأصليين');
    }
    const lines = legs.get(journal.id)!;
    const cash = lines.find(l => l.account_id === doc.account_id);
    const clearing = lines.find(l => l.account_id !== doc.account_id);
    const offset = clearing && accounts.get(clearing.account_id);
    const account = accounts.get(doc.account_id);
    if (lines.length !== 2 || !cash || !clearing || offset?.system_posting_role !== 'transferClearing' ||
        offset.currency !== doc.currency || offset.is_cash_account !== 0 || account?.currency !== doc.currency ||
        account.system_posting_role === 'transferClearing' || doc.amount !== fromMinorUnits(Number(journal.total_debit_minor), 2) ||
        cash[out ? 'credit_minor' : 'debit_minor'] !== journal.total_debit_minor ||
        clearing[out ? 'debit_minor' : 'credit_minor'] !== journal.total_debit_minor)
      return fail('قيد التحويل لا يطابق الحساب أو القيمة');
    if (out !== reversed) {
      const expected = doc.currency === peer.currency ? doc.amount : mulMoney(doc.amount, journal.exchange_rate, 2);
      if (expected !== peer.amount) return fail('مبلغ التحويل لا يطابق سعر الصرف');
    }
  }
}


function validate(db: DatabaseSync, input: unknown): WorkspaceSnapshot {
  if (!object(input) || input.format !== "nasqo-workspace-tables-v1" || typeof input.schemaVersion !== 'number' || ![3, 4, 5, SQLITE_SCHEMA_VERSION].includes(input.schemaVersion) || !object(input.tables)) {
    return fail("صيغة قائمة الجداول أو إصدارها غير مدعوم");
  }
  const tables = input.tables;
  if (Object.keys(tables).length !== UNIFIED_SQLITE_TABLES.length || UNIFIED_SQLITE_TABLES.some(t => !Array.isArray(tables[t]))) {
    return fail("قائمة الجداول غير مكتملة؛ لا يمكن استبدال العمل بنسخة جزئية");
  }
  const snapshot = input as unknown as WorkspaceSnapshot;
  const { format, schemaVersion, sha256 } = snapshot;
  if (input.issuedNumbers !== undefined && (!Array.isArray(input.issuedNumbers) || input.issuedNumbers.length > 1_000_000)) {
    return fail("قائمة أرقام المستندات غير صالحة");
  }
  const numbers = snapshot.issuedNumbers === undefined ? {} : { issuedNumbers: snapshot.issuedNumbers };
  if (typeof sha256 !== "string" || sha256 !== checksum({ format, schemaVersion, tables: snapshot.tables, ...numbers })) return fail("بصمة محتوى الجداول غير متطابقة");
  const workspaces = snapshot.tables.workspaces;
  if (workspaces.length !== 1 || !object(workspaces[0]) || typeof workspaces[0].id !== "string" || !workspaces[0].id) return fail("يجب أن تحتوي النسخة منشأة واحدة محددة");
  validatedFiscalCutoff(workspaces[0].closed_until_date);
  const sourceWorkspace = workspaces[0].id;
  for (const row of snapshot.issuedNumbers ?? []) {
    if (!object(row) || Object.keys(row).length !== 3 || row.workspace_id !== sourceWorkspace ||
        (row.book !== "ledger" && row.book !== "journal") ||
        typeof row.number !== "number" || !Number.isInteger(row.number) || row.number < 1 || row.number > 2147483647) {
      return fail("حجز رقم مستند غير صالح أو من منشأة أخرى");
    }
  }
  let total = 0;
  for (const table of UNIFIED_SQLITE_TABLES) {
    const info = db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; pk: number }[];
    const columns = new Set(info.map(c => c.name));
    const primary = info.filter(c => c.pk).map(c => c.name);
    const rows = snapshot.tables[table];
    total += rows.length;
    if (total > 1_000_000) return fail("حجم الجداول يتجاوز الحد المدعوم");
    for (const row of rows) {
      if (!object(row) || Object.keys(row).length === 0 || Object.keys(row).some(k => !columns.has(k))) return fail(`أعمدة الجدول ${table} غير مدعومة`);
      if (primary.some(key => row[key] === undefined || row[key] === null || row[key] === "")) return fail(`معرّف صف في ${table} غير مكتمل`);
      if (table !== "workspaces" && row.workspace_id !== sourceWorkspace) return fail(`منشأة الصف في ${table} لا تطابق النسخة`);
      if (Object.values(row).some(v => v !== null && typeof v !== "string" && (typeof v !== "number" || !Number.isFinite(v)))) return fail(`قيمة غير صالحة في ${table}`);
      if (table === "erp_meta") validatedVatConfig(row.vat_config_json, true);
      assertSnapshotMoney(table, row);
    }
  }
  // A portable backup cannot silently turn archived movements into available stock.
  const pending = new Set<Row[string]>();
  const booked = new Set<Row[string]>();
  // A first receipt can establish an exact balance without an opening count.
  // Do not infer one from legacy lines, drafts or unvalued history.
  const ledgerById = new Map(snapshot.tables.ledger_entries.map(row => [row.id,row]));
  for (const line of snapshot.tables.invoice_lines) {
    if (line.line_kind !== "item" || line.posted_base_units == null || line.posted_cost_minor == null) continue;
    const entry = ledgerById.get(line.entry_id);
    if (entry?.source_origin === "native" && !entry.deleted &&
        (entry.posting_status === "posted" || entry.posting_status === "reversed")) {
      booked.add(line.inventory_item_id);
    }
  }
  for (const event of snapshot.tables.audit_log) {
    if (event.table_name !== "inventory_items") continue;
    if (event.action === "first_live_purchase") pending.add(event.row_id);
    if (event.action === "stock-count") {
      let summary: unknown;
      try { summary = JSON.parse(String(event.summary_json)); }
      catch { return fail("تعذر التحقق من سجل الجرد"); }
      // Older unpriced physical counts can legitimately have no valuation.
      if (object(summary) && summary.journalId) booked.add(event.row_id);
    }
  }
  for (const item of snapshot.tables.inventory_items) {
    // Downgrading booked stock to an estimate hides the opening from reports
    // even though the financial journal remains posted. Check before replacing.
    if (booked.has(item.id) || pending.has(item.id)) {
      if (item.quantity_unverified !== 0 || typeof item.valuation_minor !== "number" ||
          typeof item.quantity !== "number" || typeof item.avg_cost !== "number") {
        return fail("بيانات تقييم الصنف المرحّل غير مكتملة");
      }
      try {
        // Accept the writer's exact quotient even when a large binary float
        // cannot multiply back to the same cent. Preserve precise historical
        // averages that already produce the recorded total without rounding it twice.
        if (item.quantity < 0 || item.avg_cost < 0 || (item.quantity === 0 && item.valuation_minor !== 0) ||
            (item.avg_cost !== exactAvgCostFromMinor(item.quantity, item.valuation_minor) &&
             toMinorUnits(mulMoney(item.quantity, item.avg_cost)) !== item.valuation_minor)) {
          return fail("قيمة الصنف المرحّل لا تطابق كميته وتكلفته");
        }
      } catch { return fail("تعذر التحقق من تقييم الصنف المرحّل"); }
    }
    if (pending.has(item.id) !== (item.legacy_stock_pending === 1) ||
        (item.legacy_stock_pending != null && (item.legacy_stock_pending !== 1 ||
          item.quantity_unverified !== 0 || item.valuation_minor == null || !item.legacy_ref))) {
      return fail("لا تتطابق أرصدة المشتريات الجديدة مع سجلات فصل الكميات التاريخية");
    }
  }
  // SQLite IDs are global. A restored row must never bind to a record from a
  // different workspace merely because that ID already exists locally.
  const targets = new Map<string, Set<unknown>>();
  for (const table of UNIFIED_SQLITE_TABLES) {
    const links = db.prepare(`PRAGMA foreign_key_list("${table}")`).all() as {table: string; from: string; to: string}[];
    for (const link of links) {
      const key = `${link.table}.${link.to}`;
      if (!targets.has(key)) targets.set(key, new Set((snapshot.tables[link.table] ?? []).map(row => row[link.to])));
      for (const row of snapshot.tables[table]) {
        if (row[link.from] !== null && row[link.from] !== undefined && !targets.get(key)!.has(row[link.from])) {
          return fail(`علاقة ${table}.${link.from} لا تشير إلى سجل داخل النسخة`);
        }
      }
    }
  }
  // Settings references must resolve inside the incoming snapshot as well.
  // Validate before replacement, including snapshots with a recomputed checksum.
  try {
    const settings = workspaces[0];
    if (settings.business_profile_json != null) validateBusinessProfile(JSON.parse(String(settings.business_profile_json)));
    if (settings.user_preferences_json) validatePreferenceReferences(
      JSON.parse(String(settings.user_preferences_json)),
      snapshot.tables.currencies.flatMap(row => [String(row.name), String(row.code)]),
      snapshot.tables.warehouses.map(row => ({id: String(row.id)})),
      snapshot.tables.cashboxes.map(row => ({id: Number(row.id), currencyCode: String(row.currency_code), state: Number(row.state)})),
    );
  } catch { return fail("إعدادات المنشأة أو مراجع التفضيلات غير صالحة"); }
  const journalTotals = new Map<unknown, {count: number; debit: number; credit: number}>();
  for (const line of snapshot.tables.journal_entry_lines) {
    if (![line.debit_minor,line.credit_minor].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) return fail("مبلغ بند اليومية ليس بوحدات نقدية صحيحة");
    if ((line.debit_minor === 0) === (line.credit_minor === 0)) return fail("بند اليومية يجب أن يحتوي على طرف موجب واحد");
    const total = journalTotals.get(line.journal_id) ?? {count: 0, debit: 0, credit: 0};
    total.count++; total.debit += Number(line.debit_minor); total.credit += Number(line.credit_minor);
    journalTotals.set(line.journal_id,total);
  }
  const linkedDocuments = new Set<unknown>();
  for (const journal of snapshot.tables.journal_entries) {
    for (const amount of [journal.total_debit_minor, journal.total_credit_minor]) {
      if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) return fail("إجمالي اليومية ليس بوحدات نقدية صحيحة");
    }
    if (journal.source_ledger_id != null) {
      const doc = ledgerById.get(journal.source_ledger_id);
      if (!doc || !["invoice", "return", "voucher", "simple-entry", "transfer", "currency", "opening"].includes(String(doc.kind)) || doc.deleted !== 0 || doc.posting_status !== journal.posting_status ||
          journal.posting_status === "draft" || doc.currency !== journal.currency || doc.exchange_rate !== journal.exchange_rate ||
          parseNormalizedDate(String(doc.entry_date)).iso !== journal.entry_date || linkedDocuments.has(doc.id))
        return fail("رابط قيد اليومية بمستند المصدر غير متطابق");
      linkedDocuments.add(doc.id);
    }
    if (journal.posting_status === "draft") continue;
    const {count,debit,credit} = journalTotals.get(journal.id) ?? {count:0,debit:0,credit:0};
    if (count < 2 || !Number.isSafeInteger(debit) || debit <= 0 || debit !== credit ||
        journal.total_debit_minor !== debit || journal.total_credit_minor !== credit) return fail("قيد يومية مرحّل لا يطابق بنوده المتوازنة");
  }
  validateNativePostings(snapshot, ledgerById);
  validateTransferPairs(snapshot.tables, ledgerById);
  return snapshot;
}

/** Exact rows/values, preserving journal IDs, archives and historical posting state. */
export function restoreWorkspaceSnapshot(db: DatabaseSync, workspaceId: string, input: unknown) {
  const snapshot = validate(db, input);
  return withTransaction(db, () => {
    // Deferred relationships allow source rows to refer to later tables. The
    // final FK check is explicit; any failure rolls the entire replacement back.
    // Older manifests can predate the lock column. Distinguish omission
    // from a full snapshot explicitly recording a nullable cutoff.
    const inheritLock = !Object.hasOwn(snapshot.tables.workspaces[0], "closed_until_date");
    const previousLock = inheritLock ? validatedFiscalCutoff(db.prepare(
      "SELECT closed_until_date FROM workspaces WHERE id = ?").get(workspaceId)?.closed_until_date) : null;
    db.exec("PRAGMA defer_foreign_keys = ON");
    db.prepare("DELETE FROM audit_log WHERE workspace_id = ?").run(workspaceId);
    db.prepare("DELETE FROM workspaces WHERE id = ?").run(workspaceId);
    for (const table of UNIFIED_SQLITE_TABLES) {
      // Reuse one prepared insert for contiguous rows of the same shape.
      // Historical rows can omit newer columns or enumerate keys differently.
      let insert: ReturnType<DatabaseSync["prepare"]> | undefined;
      let columns: string[] = [];
      for (const source of snapshot.tables[table]) {
        const row: Row = { ...source };
        if (table === "workspaces") {
          row.id = workspaceId;
          row.owner_id = workspaceId;
          if (inheritLock) row.closed_until_date = previousLock;
        } else row.workspace_id = workspaceId;
        const keys = Object.keys(row);
        try {
          if (!insert || keys.length !== columns.length || keys.some((key, i) => key !== columns[i])) {
            columns = keys;
            insert = db.prepare(`INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(",")}) VALUES (${keys.map(() => "?").join(",")})`);
          }
          insert.run(...keys.map(k => row[k]));
        } catch {
          return fail(`تعذر استعادة ${table} بسبب قيمة أو علاقة أو معرّف متعارض`);
        }
      }
    }
    // Activate collision guards only after preserving every historical row,
    // including any pre-migration duplicates. A deleted draft still owns its
    // number even if no rows remain in the source book.
    if (snapshot.issuedNumbers?.length) {
      const insert = db.prepare("INSERT INTO issued_document_numbers(workspace_id, book, number) VALUES (?, ?, ?)");
      try {
        for (const row of snapshot.issuedNumbers) insert.run(workspaceId, row.book, row.number);
      } catch {
        return fail("تعذر استعادة حجوزات أرقام المستندات بسبب تعارض");
      }
    }
    if (db.prepare("PRAGMA foreign_key_check").all().length) return fail("علاقات الجداول غير مكتملة");
    // Reuse the live posting proofs only after all source and reversal rows
    // have been staged. Any mismatch rolls back the replacement transaction.
    validateRestoredReturns(db, workspaceId);
    const n = (table: string) => snapshot.tables[table].length;
    return { accountGroups: n("account_groups"), accounts: n("accounts"), warehouses: n("warehouses"), inventory: n("inventory_items"), ledger: n("ledger_entries"), invoiceLines: n("invoice_lines"), stockTransfers: n("stock_transfers"), priceOffers: n("price_offers"), journalEntries: n("journal_entries"), archivedDocuments: n("archived_documents"), tables: UNIFIED_SQLITE_TABLES.length };
  });
}
