import type { DatabaseSync } from "node:sqlite";
import type { AccountRecord, InventoryItemRecord, LedgerEntryRecord, WarehouseRecord } from "../src/types.ts";
import { isUnknownCurrencyLabel } from "./legacyCurrency.ts";
import { assertMasterNotReferenced } from "./masterCrud.ts";
import { isValidCurrency, legacyRef, liveId, livePrefix } from "./sqliteRuntimeSupport.ts";
import { assertNotInClosedPeriod, ensureEmptyWorkspace, SqliteValidationError, withTransaction, writeAudit } from "./sqliteDb.ts";
import { archiveNumber } from "./legacyFinancialInput.ts";

type LegacyMasterBody = { accounts?: AccountRecord[]; warehouses?: WarehouseRecord[]; inventory?: InventoryItemRecord[] };
type LegacyEntriesBody = { entries?: LedgerEntryRecord[] };

// Historical values have their own supported grammar (including exact archive
// exponents). Validate without rounding them or applying the interactive rate floor.
function legacyField(raw: unknown, decimals: number | null, label: string): number {
  try { return archiveNumber(raw, decimals); }
  catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      throw new SqliteValidationError(`قيمة مالية غير صالحة في ${label}؛ لم تتغير البيانات.`);
    }
    throw error;
  }
}

export function mergeLegacyMasterRows(db: DatabaseSync, uid: string, body: LegacyMasterBody) {
  // Preflight the entire batch, including values on duplicate rows, before any writes.
  const accounts = (Array.isArray(body?.accounts) ? body.accounts : []).map(a => ({
    ...a,
    creditLimit: legacyField(a.creditLimit ?? 0, 2, "حد الائتمان"),
    openingBalance: legacyField(a.openingBalance ?? 0, 2, "الرصيد الافتتاحي"),
  }));
  const warehouses = Array.isArray(body?.warehouses) ? body.warehouses : [];
  const inventory = (Array.isArray(body?.inventory) ? body.inventory : []).map(i => ({
    ...i,
    quantity: legacyField(i.quantity ?? 0, 4, "الكمية"),
    avgCost: legacyField(i.avgCost ?? 0, 4, "تكلفة الصنف"),
    sellingPrice: i.sellingPrice == null ? null : legacyField(i.sellingPrice, 2, "سعر البيع"),
    minThreshold: legacyField(i.minThreshold ?? 25, 4, "حد التنبيه"),
  }));

  const counts = withTransaction(db, () => {
    ensureEmptyWorkspace(db, uid);
    const knownCurrencies = new Set(
      (db.prepare("SELECT code, name FROM currencies WHERE workspace_id = ?").all(uid) as Array<{ code: string; name: string }>)
        .flatMap((r) => [String(r.code ?? "").trim(), String(r.name ?? "").trim()])
        .filter((c) => Boolean(c) && !isUnknownCurrencyLabel(c)),
    );
    const wsDefault = db.prepare("SELECT default_currency FROM workspaces WHERE id = ?").get(uid) as { default_currency?: string } | undefined;
    const defaultCurrency = String(wsDefault?.default_currency ?? "ريال").trim() || "ريال";
    if (!isUnknownCurrencyLabel(defaultCurrency)) knownCurrencies.add(defaultCurrency);

    for (const a of accounts) {
      if (a.currency !== undefined) {
        if (typeof a.currency !== "string" || !isValidCurrency(a.currency) || isUnknownCurrencyLabel(a.currency) || !knownCurrencies.has(a.currency.trim())) {
          throw new SqliteValidationError(`عملة الحساب (${String(a.id ?? "")}) غير معرّفة أو غير مسجلة في مساحة العمل.`);
        }
      }
    }
    for (const i of inventory) {
      if (i.currencyCode !== undefined) {
        if (typeof i.currencyCode !== "string" || !isValidCurrency(i.currencyCode) || isUnknownCurrencyLabel(i.currencyCode) || !knownCurrencies.has(i.currencyCode.trim())) {
          throw new SqliteValidationError(`عملة الصنف (${String(i.id ?? "")}) غير معرّفة أو غير مسجلة في مساحة العمل.`);
        }
      }
    }
    const now = new Date().toISOString();
    let accountsAdded = 0;
    let warehousesAdded = 0;
    let inventoryAdded = 0;

    const insWh = db.prepare(
      `INSERT INTO warehouses (id, workspace_id, code_number, name, details, is_default, state, legacy_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    );
    for (const w of warehouses) {
      const r = insWh.run(w.id, uid, w.codeNumber, w.name, w.details ?? "", w.isDefault ? 1 : 0, w.legacyRef ?? null, now, now);
      if (Number(r.changes) > 0) warehousesAdded += 1;
    }

    const insAcc = db.prepare(
      `INSERT INTO accounts (
         id, workspace_id, code_number, name, category, phone, credit_limit, currency,
         is_cash_account, account_image, sort_order, settlement, document_number_required,
         message_method, send_mode, note, opening_balance, opening_direction, legacy_ref, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    );
    for (const a of accounts) {
      const r = insAcc.run(
        a.id, uid, a.codeNumber, a.name, a.category, a.phone ?? "", a.creditLimit ?? 0, a.currency === undefined ? defaultCurrency : a.currency.trim(),
        a.isCashAccount ? 1 : 0, a.accountImage ?? "1", a.sortOrder ?? 1, a.settlement ? 1 : 0,
        a.documentNumberRequired ? 1 : 0, a.messageMethod ?? "sms", a.sendMode ?? "never", a.note ?? "",
        a.openingBalance ?? 0, a.openingDirection ?? "debit", a.legacyRef ?? null, now, now,
      );
      if (Number(r.changes) > 0) accountsAdded += 1;
    }

    const insInv = db.prepare(
      `INSERT INTO inventory_items (
         id, workspace_id, warehouse_id, name, unit, quantity, avg_cost, selling_price,
         min_threshold, sku, currency_code, quantity_unverified, legacy_ref, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    );
    for (const i of inventory) {
      const r = insInv.run(
        i.id, uid, i.warehouseId, i.name, i.unit ?? "حبة", i.quantity ?? 0, i.avgCost ?? 0,
        i.sellingPrice ?? null, i.minThreshold ?? 25, i.sku ?? "",
        i.currencyCode === undefined ? defaultCurrency : i.currencyCode.trim(),
        i.quantityUnverified ? 1 : 0, i.legacyRef ?? null, now, now,
      );
      if (Number(r.changes) > 0) inventoryAdded += 1;
    }

    writeAudit(db, uid, uid, "legacy_merge", "batch", "merge", { accountsAdded, warehousesAdded, inventoryAdded });
    return { accountsAdded, warehousesAdded, inventoryAdded };
  });
  return counts;
}

export function postLegacyEntryRows(db: DatabaseSync, uid: string, body: LegacyEntriesBody) {
  const entries = (Array.isArray(body?.entries) ? body.entries : []).map(e => {
    if (!e || typeof e.id !== "string" || !e.id.trim()) {
      throw new SqliteValidationError("معرف القيد مطلوب لكل سجل مستورد.");
    }
    const amount = legacyField(e.amount, 2, `مبلغ القيد (${e.id})`);
    if (amount < 0) throw new SqliteValidationError(`مبلغ القيد (${e.id}) غير صالح أو سالب.`);
    const exchangeRate = legacyField(e.exchangeRate ?? 1, null, `سعر الصرف للقيد (${e.id})`);
    if (exchangeRate <= 0) throw new SqliteValidationError(`سعر الصرف للقيد (${e.id}) يجب أن يكون أكبر من صفر.`);
    if (e.postingStatus === "historical_unposted" || typeof e.currency !== "string" || !isValidCurrency(e.currency)) {
      throw new SqliteValidationError(`لا يمكن ترحيل القيد (${e.id}) دون عملة محددة وحالة قابلة للترحيل.`);
    }
    return { ...e, amount, exchangeRate, currency: e.currency.trim() };
  });
  const out = withTransaction(db, () => {
    ensureEmptyWorkspace(db, uid);
    const findAccount = db.prepare("SELECT id FROM accounts WHERE workspace_id = ? AND id = ?");
    // Live posting receives reviewed currency codes, never archive IDs or display labels.
    const currencies = new Set(db.prepare("SELECT code FROM currencies WHERE workspace_id = ?").all(uid).map(r => r.code));
    const ins = db.prepare(
      `INSERT INTO ledger_entries (
         id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name,
         kind, type_label, payment, direction, amount, raw_dain, raw_madin, currency, exchange_rate, details, document_number,
         warehouse_id, warehouse_name, invoice_content, entry_number, deleted, entry_date,
         source_origin, posting_status, created_at_ms, legacy_ref
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy_sqlite', 'posted', ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    );
    let added = 0;
    let skippedDuplicates = 0;
    for (const e of entries) {
      if (!currencies.has(e.currency) || e.currency.startsWith("عملة غير معرّفة")) {
        throw new SqliteValidationError(`عملة القيد (${e.id}) غير مسجلة في مساحة العمل.`);
      }
      if (!e.accountId || !findAccount.get(uid, e.accountId)) {
        throw new SqliteValidationError(`الحساب (${String(e.accountId ?? "")}) غير موجود في مساحة العمل.`);
      }
      // Preserve historical text while comparing the parsed calendar day
      // under the same transactional guard used by native postings.
      const entryDate = typeof e.entryDate === "string" ? e.entryDate.trim() : "";
      assertNotInClosedPeriod(db, uid, entryDate);
      const cleanAmount = e.amount;
      const dir = e.direction === "credit" ? "credit" : "debit";
      const rawDain = dir === "debit" ? cleanAmount : 0;
      const rawMadin = dir === "credit" ? cleanAmount : 0;
      const r = ins.run(
        e.id.trim(), uid, e.accountId, String(e.accountName ?? "").slice(0, 140),
        String(e.counterpartAccountId ?? ""), String(e.counterpartAccountName ?? "").slice(0, 140),
        e.kind || "voucher", String(e.typeLabel ?? "").slice(0, 60), e.payment || "balance", dir,
        cleanAmount, rawDain, rawMadin, e.currency, e.exchangeRate,
        String(e.details ?? "").slice(0, 500), String(e.documentNumber ?? "").slice(0, 80),
        String(e.warehouseId ?? ""), String(e.warehouseName ?? "").slice(0, 120),
        e.invoiceContent ?? "none", Number(e.entryNumber ?? 1), e.deleted ? 1 : 0, entryDate,
        Number(e.createdAtMs ?? Date.now()), e.legacyRef ?? null,
      );
      if (Number(r.changes) > 0) added += 1;
      else skippedDuplicates += 1;
    }
    writeAudit(db, uid, uid, "legacy_post_entries", "batch", "post", { added, skippedDuplicates });
    return { added, skippedDuplicates };
  });
  return out;
}

// Only live.ts imports belong to this endpoint. A full-file restore has
// its own replacement protocol, even if the short SHA prefixes coincide.
const liveTables = [
  { table: "ledger_entries", kind: "ent", source: "input_move", count: "ledgerRemoved",
    keys: ["postedLedgerEntryId"],
    refs: ["invoice_lines.entry_id", "journal_entries.source_ledger_id", "ledger_entries.original_invoice_id",
      "ledger_entries.reversal_entry_id", "ledger_entries.reversed_entry_id", "erp_purchase_orders.posted_ledger_entry_id"] },
  { table: "inventory_items", kind: "inv", source: "products", count: "inventoryRemoved",
    keys: ["inventoryItemId", "finishedItemId", "quickItemIds"],
    refs: ["invoice_lines.inventory_item_id", "stock_transfer_lines.inventory_item_id",
      "price_offer_lines.inventory_item_id", "archived_document_lines.inventory_item_id"] },
  { table: "accounts", kind: "acc", source: "customers", count: "accountsRemoved",
    keys: ["accountId", "clientAccountId", "supplierAccountId", "counterpartAccountId"],
    refs: ["ledger_entries.account_id", "ledger_entries.counterpart_account_id", "journal_entry_lines.account_id",
      "cashboxes.account_id", "price_offers.account_id", "archived_documents.account_id", "alerts.account_id"] },
  { table: "warehouses", kind: "wh", source: "stores", count: "warehousesRemoved",
    keys: ["warehouseId"],
    refs: ["inventory_items.warehouse_id", "ledger_entries.warehouse_id", "invoice_lines.warehouse_id",
      "stock_transfers.from_warehouse_id", "stock_transfers.to_warehouse_id", "archived_document_lines.warehouse_id"] },
] as const;

export function rollbackLegacyLiveRows(db: DatabaseSync, uid: string, prefix: string) {
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(prefix)) throw new SqliteValidationError("معرف دفعة الترحيل غير صالح.");
  return withTransaction(db, () => {
    const counts = { ledgerRemoved: 0, inventoryRemoved: 0, accountsRemoved: 0, warehousesRemoved: 0 };
    let sourceHash: string | undefined;
    for (const {table, kind, source, count, keys, refs} of liveTables) {
      // Prefix separators are literal and case-sensitive. Never treat an
      // underscore as a wildcard, and never infer ownership from the ID alone.
      const stem = prefix + "_" + kind + "_";
      const rows = db.prepare(`SELECT * FROM ${table} WHERE workspace_id=? AND substr(id,1,?)=?
        AND legacy_id IS NULL AND legacy_ref IS NOT NULL`).all(uid, stem.length, stem);
      const ids: string[] = [];
      for (const row of rows) {
        if (kind === "ent" && row.source_origin !== "legacy_sqlite") continue;
        const id = String(row.id);
        const hash = String(row.legacy_ref).slice(0, 12);
        const key = id.slice(stem.length);
        if (!/^[a-f0-9]{12}$/.test(hash) || !/^[0-9]+$/.test(key) ||
            livePrefix(hash) !== prefix || liveId(hash, kind, key) !== id ||
            legacyRef(hash, source, key) !== row.legacy_ref || (sourceHash && sourceHash !== hash)) {
          throw new SqliteValidationError("تعذّر التحقق من مصدر دفعة الترحيل.");
        }
        sourceHash = hash;
        if (kind === "ent") assertNotInClosedPeriod(db, uid, String(row.entry_date));
        if ((kind === "ent" && (row.posting_status !== "posted" || row.kind !== "voucher" ||
              row.reversal_entry_id || row.reversed_entry_id)) ||
            (kind === "inv" && (row.quantity !== 0 || row.valuation_minor)) ||
            (kind === "acc" && row.opening_balance !== 0) ||
            (kind !== "ent" && row.created_at !== row.updated_at)) {
          throw new SqliteValidationError("الدفعة تتضمن أرصدة أو تعديلات لاحقة ولا يمكن حذفها.");
        }
        assertMasterNotReferenced(db, uid, id, [...keys]);
        ids.push(id);
      }
      if (!ids.length) continue;
      const encoded = JSON.stringify(ids);
      // Do not let ON DELETE SET NULL or CASCADE mutate records outside
      // the verified batch. Delete dependents first in this transaction.
      for (const reference of refs) {
        const [child, column] = reference.split(".");
        if (db.prepare(`SELECT 1 FROM ${child} WHERE ${column} IN (SELECT value FROM json_each(?)) LIMIT 1`).get(encoded)) {
          throw new SqliteValidationError("الدفعة مرتبطة بسجلات أخرى ولا يمكن حذفها.");
        }
      }
      counts[count] = Number(db.prepare(`DELETE FROM ${table} WHERE workspace_id=? AND id IN (SELECT value FROM json_each(?))`)
        .run(uid, encoded).changes);
    }
    if (sourceHash) writeAudit(db, uid, uid, "legacy_rollback", prefix, "rollback", counts);
    return counts;
  });
}
