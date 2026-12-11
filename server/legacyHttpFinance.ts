import type { DatabaseSync } from "node:sqlite";
import type { AccountRecord, InventoryItemRecord, LedgerEntryRecord, WarehouseRecord } from "../src/types.ts";
import { ensureEmptyWorkspace, SqliteValidationError, withTransaction, writeAudit } from "./sqliteDb.ts";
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
        a.id, uid, a.codeNumber, a.name, a.category, a.phone ?? "", a.creditLimit ?? 0, a.currency ?? "ريال",
        a.isCashAccount ? 1 : 0, a.accountImage ?? "1", a.sortOrder ?? 1, a.settlement ? 1 : 0,
        a.documentNumberRequired ? 1 : 0, a.messageMethod ?? "sms", a.sendMode ?? "never", a.note ?? "",
        a.openingBalance ?? 0, a.openingDirection ?? "debit", a.legacyRef ?? null, now, now,
      );
      if (Number(r.changes) > 0) accountsAdded += 1;
    }

    const insInv = db.prepare(
      `INSERT INTO inventory_items (
         id, workspace_id, warehouse_id, name, unit, quantity, avg_cost, selling_price,
         min_threshold, sku, quantity_unverified, legacy_ref, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    );
    for (const i of inventory) {
      const r = insInv.run(
        i.id, uid, i.warehouseId, i.name, i.unit ?? "حبة", i.quantity ?? 0, i.avgCost ?? 0,
        i.sellingPrice ?? null, i.minThreshold ?? 25, i.sku ?? "", i.quantityUnverified ? 1 : 0,
        i.legacyRef ?? null, now, now,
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
    return { ...e, amount, exchangeRate };
  });
  const out = withTransaction(db, () => {
    ensureEmptyWorkspace(db, uid);
    const wsRow = db
      .prepare("SELECT closed_until_date FROM workspaces WHERE id = ?")
      .get(uid) as { closed_until_date?: string | null } | undefined;
    const closedUntil = wsRow?.closed_until_date?.trim() || "";
    const findAccount = db.prepare("SELECT id FROM accounts WHERE workspace_id = ? AND id = ?");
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
      if (!e.accountId || !findAccount.get(uid, e.accountId)) {
        throw new SqliteValidationError(`الحساب (${String(e.accountId ?? "")}) غير موجود في مساحة العمل.`);
      }
      const entryDate = String(e.entryDate ?? "").trim();
      if (closedUntil && entryDate && entryDate <= closedUntil) {
        throw new SqliteValidationError(
          `لا يمكن ترحيل القيد (${e.id}) بتاريخ (${entryDate}) لأنه يقع ضمن فترة مالية مغلقة حتى ${closedUntil}.`,
        );
      }
      const cleanAmount = e.amount;
      const dir = e.direction === "credit" ? "credit" : "debit";
      const rawDain = dir === "debit" ? cleanAmount : 0;
      const rawMadin = dir === "credit" ? cleanAmount : 0;
      const r = ins.run(
        e.id.trim(), uid, e.accountId, String(e.accountName ?? "").slice(0, 140),
        String(e.counterpartAccountId ?? ""), String(e.counterpartAccountName ?? "").slice(0, 140),
        e.kind || "voucher", String(e.typeLabel ?? "").slice(0, 60), e.payment || "balance", dir,
        cleanAmount, rawDain, rawMadin, e.currency || "ريال", e.exchangeRate,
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
