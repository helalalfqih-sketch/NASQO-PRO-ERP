import {
  guardLegacyReplacement, legacyImportIdentity, prepareLegacyInsert, prepareLegacyWorkspace,
  requireLegacyParent, validateLegacySource,
} from "./legacyImportGuards.ts";
import { isUnknownCurrencyLabel, legacyMasterCurrency, legacyMasterCurrencyInfo, registerLegacyCurrency, resolveLegacyCurrency } from "./legacyCurrency.ts";
import { normalizeLegacyFinancialRows } from "./legacyFinancialInput.ts";
import { restoreWorkspaceSnapshot, snapshotFromTables } from "./workspaceSnapshot.ts";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  billTypeEvidence,
  buildMasterData,
  GROUP_CATEGORY_BY_NAME,
  livePrefix,
  reviewMoves,
  suggestGroupCategories,
  summarizeReview,
  type BillTypeEvidence,
  type MoveReview,
  type Row,
  type Tables,
} from "./sqliteRuntimeSupport.ts";
import type { AccountCategory, CurrencyCode } from "../src/types.ts";
import {
  classifyBoundsDocType,
  inferCategoryFromGroupName,
} from "./smartproSqlImporter.ts";
import {
  DEFAULT_WORKSPACE_ID,
  SqliteValidationError,
  withTransaction,
  writeAudit,
  workspaceBusinessDate,
} from "./sqliteDb.ts";

export function isSqliteSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 15) return false;
  return Buffer.from(bytes.subarray(0, 15)).toString("ascii") === "SQLite format 3";
}

function withReadonlySqliteBytes<T>(bytes: Uint8Array, fn: (srcDb: DatabaseSync) => T): T {
  if (!isSqliteSignature(bytes)) {
    throw new Error("الملف لا يبدأ بتوقيع SQLite format 3 الصحيح.");
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-upload-"));
  const tmpFile = path.join(tmpDir, "source.sqlite");
  try {
    fs.writeFileSync(tmpFile, bytes);
    const srcDb = new DatabaseSync(tmpFile, { readOnly: true });
    try {
      return fn(srcDb);
    } finally {
      srcDb.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function inspectAndExtractLegacySqlite(bytes: Uint8Array): {
  sha256: string;
  integrity: string;
  tables: Tables;
  tableCounts: Record<string, number>;
  totalRows: number;
  evidence: BillTypeEvidence[];
  reviews: MoveReview[];
  reviewSummary: ReturnType<typeof summarizeReview>;
} {
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return withReadonlySqliteBytes(bytes, (srcDb) => {
    const integrityRow = srcDb.prepare("PRAGMA integrity_check").get() as Record<string, unknown> | undefined;
    const integrity = integrityRow ? String(Object.values(integrityRow)[0] ?? "ok") : "ok";

    const tableRows = srcDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name")
      .all() as { name: string }[];

    const unified = tableRows.some(row => row.name === "workspaces");
    const tables: Tables = Object.create(null);
    const tableCounts: Record<string, number> = {};
    let totalRows = 0;

    for (const { name } of tableRows) {
      // Older workspace copies could include the local server's revocations.
      // Recognize only that schema and omit it before reading any token rows.
      if (name === "auth_revoked_tokens") {
        const cols = srcDb.prepare("PRAGMA table_xinfo(auth_revoked_tokens)").all();
        if (cols.length !== 2 || cols[0].name !== "token_hash" || cols[0].type !== "TEXT" ||
            cols[0].pk !== 1 || cols[1].name !== "expires_at" || cols[1].type !== "INTEGER" ||
            cols[1].notnull !== 1 || cols[1].pk !== 0 || cols.some(c => c.hidden !== 0)) {
          throw new SqliteValidationError("جدول خادم غير متوافق في النسخة.");
        }
        continue;
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        if (unified) throw new SqliteValidationError("جدول غير مدعوم في نسخة المنشأة.");
        continue;
      }
      const rows = srcDb.prepare(`SELECT * FROM "${name}"`).all() as Row[];
      tables[name] = rows;
      tableCounts[name] = rows.length;
      totalRows += rows.length;
    }

    const evidence = billTypeEvidence(tables);
    const { reviews } = reviewMoves(tables);
    const reviewSummary = summarizeReview(reviews);
    return { sha256, integrity, tables, tableCounts, totalRows, evidence, reviews, reviewSummary };
  });
}

function asNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(String(v).replace(/[,٬\s]/g, "").trim());
  return Number.isFinite(n) ? n : fallback;
}

function asInt(v: unknown, fallback = 0): number {
  return Math.trunc(asNum(v, fallback));
}

function asText(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).trim();
}

function isoDateFromMove(r: Row, fallbackDate: string): string {
  const y = asInt(r.year);
  const m = asInt(r.month);
  const d = asInt(r.day);
  if (y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const nd = asText(r.ndate);
  if (/^\d{8}$/.test(nd) && nd !== "00000000") {
    return `${nd.slice(0, 4)}-${nd.slice(4, 6)}-${nd.slice(6, 8)}`;
  }
  return fallbackDate;
}

function normalizeAr(v: string): string {
  return v.replace(/[\u064B-\u065F\u0640]/g, "").replace(/\s+/g, " ").trim();
}

export function importLegacySqliteIntoUnifiedDb(
  db: DatabaseSync,
  bytes: Uint8Array,
  options: {
    workspaceId?: string;
    fileName?: string;
    groupCategories?: Record<string, AccountCategory>;
    replaceExisting?: boolean;
  } = {},
) {
  const workspaceId = options.workspaceId || DEFAULT_WORKSPACE_ID;
  const fileName = options.fileName || "legacy.sqlite";
  const replaceExisting = Boolean(options.replaceExisting);
  const extracted = inspectAndExtractLegacySqlite(bytes);
  const { sha256, integrity, tables: sourceTables, tableCounts, totalRows } = extracted;

  if (integrity !== "ok") throw new SqliteValidationError("فحص سلامة قاعدة النسخة فشل؛ لم تُستعد البيانات.");
  if (sourceTables.account_groups && sourceTables.accounts && sourceTables.ledger_entries && !sourceTables.input_move && !sourceTables.bounds) {
    if (!replaceExisting) {
      throw new SqliteValidationError(
        "دمج نسخة SQLite موحّدة أصلية فوق بيانات قائمة غير مدعوم حاليًا؛ تم إبقاء كافة البيانات دون حذف. استخدم إجراء «استبدال كامل (استعادة)» كخيار منفصل.",
      );
    }
    const { issued_document_numbers: issuedNumbers, ...portable } = sourceTables;
    const restored = withTransaction(db, () => {
      guardLegacyReplacement(db, workspaceId);
      return restoreWorkspaceSnapshot(db, workspaceId, snapshotFromTables(portable, issuedNumbers));
    });
    return { sha256, integrity, prefix: "unified", tablesCount: Object.keys(tableCounts).length,
      totalRows, tableCounts, anomalies: { missingCurrencyIds: {} }, added: restored };
  }

  // Validate the consumed financial cells before any destination write. Recompute
  // classification evidence from the same normalized rows used by the importer.
  const tables: Tables = Object.fromEntries(Object.entries(sourceTables).map(([table, rows]) =>
    [table, normalizeLegacyFinancialRows(table, rows, value => value)]));
  validateLegacySource(tables);
  // Older SQLite sources used type as the group ID. When both are present
  // box_id is the explicit relationship and type is a classification.
  tables.customers = (tables.customers?.length ? tables.customers : tables.accounts ?? [])
    .map(row => row.box_id == null ? row : { ...row, type: row.box_id });
  tables.input_move = tables.input_move?.length ? tables.input_move : tables.bounds ?? [];
  const evidence = billTypeEvidence(tables);
  const suggestions = suggestGroupCategories(tables);
  const effectiveCats: Record<string, AccountCategory> = {};
  for (const s of suggestions) {
    effectiveCats[String(s.groupId)] =
      options.groupCategories?.[String(s.groupId)] ??
      (GROUP_CATEGORY_BY_NAME[s.groupName] ?? inferCategoryFromGroupName(s.groupName));
  }

  const master = buildMasterData(tables, sha256, workspaceId, effectiveCats);
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    const previous = !replaceExisting && db.prepare(
      "SELECT notes_json FROM legacy_imports WHERE workspace_id=? AND source_sha256=?",
    ).get(workspaceId, sha256);
    if (previous) {
      const notes = JSON.parse(String(previous.notes_json));
      return {
        sha256, integrity, prefix: String(notes.prefix ?? livePrefix(sha256)),
        tablesCount: Object.keys(tableCounts).length, totalRows, tableCounts,
        anomalies: { missingCurrencyIds: (notes.anomalies?.missingCurrencyIds ?? {}) as Record<string, number> },
        added: { accounts: 0, accountGroups: 0, cashboxes: 0, warehouses: 0, inventory: 0, ledger: 0, invoiceLines: 0 },
      };
    }
    const { prefix, importId: impId } = legacyImportIdentity(db, workspaceId, sha256,
      replaceExisting ? "sp" : livePrefix(sha256), replaceExisting);
    prepareLegacyWorkspace(db, workspaceId, replaceExisting);
    const fallbackDate = workspaceBusinessDate(db, workspaceId, new Date(now));

    // 1. Currencies
    const currenciesById = new Map<number, string>();
    const insCurrency = prepareLegacyInsert(db,
      `INSERT INTO currencies (workspace_id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    if (replaceExisting && (tables.currencies?.length ?? 0) > 0) {
      db.prepare("DELETE FROM currencies WHERE workspace_id = ?").run(workspaceId);
    }
    const existingCurrencyKeys = new Set(
      (db.prepare("SELECT code, name FROM currencies WHERE workspace_id = ?").all(workspaceId) as Array<{ code: string; name: string }>)
        .flatMap((row) => [String(row.code ?? "").trim().toLowerCase(), String(row.name ?? "").trim().toLowerCase()])
        .filter((k) => Boolean(k) && !isUnknownCurrencyLabel(k)),
    );
    for (const c of tables.currencies ?? []) {
      const { id: lid, name } = registerLegacyCurrency(c, currenciesById);
      const normKey = name.toLowerCase();
      if (replaceExisting || !existingCurrencyKeys.has(normKey)) {
        insCurrency(
          workspaceId,
          name,
          name,
          asText(c.sympol),
          asNum(c.amount, 1) || 1,
          asNum(c.amount2, 1) || 1,
          asText(c.name2),
          lid,
        );
        existingCurrencyKeys.add(normKey);
      }
    }

    // 2. Account Groups (`boxes`)
    const groupByLegacyId = new Map<number, { dbId: number; name: string; category: AccountCategory; currencyCode: CurrencyCode; currencyResolved: boolean }>();
    const existingGroups = db
      .prepare("SELECT id, legacy_id, name, category, currency_code FROM account_groups WHERE workspace_id = ?")
      .all(workspaceId) as { id: number; legacy_id: number | null; name: string; category: string; currency_code: string }[];
    const existingGroupByExactKey = new Map<string, { dbId: number; name: string; category: AccountCategory; currencyCode: CurrencyCode }>();
    for (const g of existingGroups) {
      if (g.legacy_id != null) {
        const entry = {
          dbId: Number(g.id),
          name: g.name,
          category: g.category as AccountCategory,
          currencyCode: g.currency_code as CurrencyCode,
        };
        existingGroupByExactKey.set(`${Number(g.legacy_id)}|${g.name}|${g.category}|${g.currency_code}`, entry);
      }
    }
    const insGroup = prepareLegacyInsert(db,
      `INSERT INTO account_groups (workspace_id, name, category, currency_code, has_bill, is_employee, sort_order, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let accountGroupsAdded = 0;
    for (const b of tables.boxes ?? []) {
      const lid = asInt(b.id);
      const gname = asText(b.name) || `مجموعة ${lid}`;
      const isEmpFlag = asInt(b.isemp ?? b.is_emp);
      const cat = options.groupCategories?.[String(lid)] ?? effectiveCats[String(lid)] ?? inferCategoryFromGroupName(gname, isEmpFlag);
      const { currency: curCode, resolved: curResolved } = legacyMasterCurrencyInfo(b, currenciesById);
      const matchedExisting = existingGroupByExactKey.get(`${lid}|${gname}|${cat}|${curCode}`);
      if (matchedExisting) {
        groupByLegacyId.set(lid, { ...matchedExisting, currencyResolved: curResolved });
        continue;
      }
      const res = insGroup(
        workspaceId, gname, cat, curCode, asInt(b.hasbill ?? b.has_bill), isEmpFlag, asInt(b.ord, lid), lid,
      );
      groupByLegacyId.set(lid, { dbId: Number(res.lastInsertRowid), name: gname, category: cat, currencyCode: curCode, currencyResolved: curResolved });
      accountGroupsAdded += 1;
    }

    // 3. Cashboxes (`cboxes`)
    const cashboxByLegacyId = new Map<number, number>();
    const existingCashboxes = db
      .prepare("SELECT id, legacy_id, name, currency_code FROM cashboxes WHERE workspace_id = ?")
      .all(workspaceId);
    const existingCashboxByExactKey = new Map(existingCashboxes
      .filter(cb => cb.legacy_id != null)
      .map(cb => [`${cb.legacy_id}|${cb.name}|${cb.currency_code}`, Number(cb.id)]));
    const insCashbox = prepareLegacyInsert(db,
      `INSERT INTO cashboxes (workspace_id, name, details, state, currency_code, box_type, sort_order, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let cashboxesAdded = 0;
    for (const r of tables.cboxes ?? []) {
      const lid = asInt(r.id);
      const name = asText(r.name) || `صندوق ${lid}`;
      const currency = legacyMasterCurrency(r, currenciesById);
      const existing = existingCashboxByExactKey.get(`${lid}|${name}|${currency}`);
      if (existing != null) {
        cashboxByLegacyId.set(lid, existing);
        continue;
      }
      const res = insCashbox(
        workspaceId, name, asText(r.details), asInt(r.state, 1),
        currency, asInt(r.type, 1), asInt(r.ord, 0), lid,
      );
      cashboxByLegacyId.set(lid, Number(res.lastInsertRowid));
      cashboxesAdded += 1;
    }

    // 4. Warehouses (`stores`)
    const insWh = prepareLegacyInsert(db,
      `INSERT INTO warehouses (id, workspace_id, code_number, name, details, is_default, state, legacy_id, legacy_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    );
    let warehousesAdded = 0;
    const whMapByLegacy = new Map<number, { id: string; name: string }>();
    for (let wi = 0; wi < master.warehouses.length; wi += 1) {
      const wh = master.warehouses[wi];
      const wid = `${prefix}_wh_${wh.codeNumber}`;
      const isDefault = replaceExisting && (wh.codeNumber === 1 || wi === 0) ? 1 : wh.isDefault ? 1 : 0;
      insWh(
        wid, workspaceId, wh.codeNumber, wh.name, wh.details, isDefault,
        wh.codeNumber, wh.legacyRef ?? null, now, now,
      );
      warehousesAdded += 1;
      whMapByLegacy.set(wh.codeNumber, { id: wid, name: wh.name });
    }
    const existingDefaultWh = db
      .prepare("SELECT id, name FROM warehouses WHERE workspace_id = ? ORDER BY is_default DESC, code_number ASC LIMIT 1")
      .get(workspaceId) as { id: string; name: string } | undefined;

    // 5. Accounts (`customers` / `accounts`)
    const rawAccountRows = tables.customers ?? tables.accounts ?? [];
    const rawAccountById = new Map<number, Record<string, unknown>>();
    const rawTaxByAccId = new Map<number, string>();
    const rawMsgByAccId = new Map<number, { msg: number; msgway: number }>();
    for (const r of rawAccountRows) {
      const aid = asInt(r.id);
      rawAccountById.set(aid, r);
      rawTaxByAccId.set(aid, asText(r.tax));
      rawMsgByAccId.set(aid, { msg: asInt(r.msg), msgway: asInt(r.msgway) });
    }
    const insAcc = prepareLegacyInsert(db,
      `INSERT INTO accounts (
         id, workspace_id, group_id, code_number, name, category, phone, credit_limit, currency,
         is_cash_account, account_image, sort_order, settlement, document_number_required,
         message_method, send_mode, tax_number, note, opening_balance, opening_direction, legacy_id, legacy_ref, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let accountsAdded = 0;
    const accMapByLegacy = new Map<number, { id: string; name: string; currencyResolved: boolean }>();
    for (const acc of master.accounts) {
      const aid = `${prefix}_acc_${acc.codeNumber}`;
      const rawAccount = rawAccountById.get(acc.codeNumber);
      const boxId = asInt(rawAccount?.box_id ?? rawAccount?.type);
      const grp = groupByLegacyId.get(boxId);
      const accCurrencyInfo = grp
        ? { currency: grp.currencyCode, resolved: grp.currencyResolved }
        : legacyMasterCurrencyInfo(rawAccount ?? {}, currenciesById);
      const normName = normalizeAr(acc.name);
      const isCashAccount = acc.isCashAccount || (replaceExisting && (normName.includes("نقد") || normName.includes("صندوق")));
      const msgMeta = rawMsgByAccId.get(acc.codeNumber);
      const messageMethod = msgMeta ? (msgMeta.msgway === 2 ? "whatsapp" : "sms") : acc.messageMethod;
      const sendMode = msgMeta ? (msgMeta.msg === 1 ? "auto" : msgMeta.msg === 2 ? "confirm" : "never") : acc.sendMode;
      insAcc(
        aid, workspaceId, grp?.dbId ?? null, acc.codeNumber, acc.name, grp?.category ?? acc.category, acc.phone, acc.creditLimit,
        accCurrencyInfo.currency, isCashAccount ? 1 : 0, acc.accountImage, acc.sortOrder,
        messageMethod, sendMode, rawTaxByAccId.get(acc.codeNumber) ?? "", acc.note, acc.openingBalance, acc.openingDirection,
        acc.codeNumber, acc.legacyRef ?? null, now, now,
      );
      accountsAdded += 1;
      accMapByLegacy.set(acc.codeNumber, { id: aid, name: acc.name, currencyResolved: accCurrencyInfo.resolved });
    }

    // 6. Inventory Items (`products`)
    const prodExtraById = new Map<number, Row>();
    const prodNameById = new Map<number, string>();
    for (const p of tables.products ?? []) {
      const pid = asInt(p.id);
      prodExtraById.set(pid, p);
      prodNameById.set(pid, asText(p.name));
    }
    const insInv = prepareLegacyInsert(db,
      `INSERT INTO inventory_items (
         id, workspace_id, warehouse_id, name, unit, quantity, avg_cost, selling_price,
         min_threshold, sku, unit2, count2, sprice2, unit3, count3, sprice3,
         default_unit, expiry_date, has_expiry, currency_code, bstate,
         quantity_unverified, legacy_id, legacy_ref, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let inventoryAdded = 0;
    const invMapByLegacy = new Map<number, { id: string; name: string }>();
    for (const item of master.inventory) {
      const legacyId = Number(item.legacyRef?.split(":").at(-1) ?? 0) || null;
      const iid = `${prefix}_inv_${legacyId}`;
      const pRaw = legacyId ? prodExtraById.get(legacyId) : undefined;
      const store = Number(item.warehouseId.split("_wh_").at(-1));
      const targetWhId = whMapByLegacy.get(store)?.id ?? existingDefaultWh?.id ?? null;
      const sellRaw = pRaw ? asNum(pRaw.price ?? pRaw.sell_price, 0) : 0;
      const sellPrice = sellRaw > 0 ? sellRaw : (item.sellingPrice ?? null);
      const c2 = pRaw ? asNum(pRaw.count2, 0) : 0;
      const sp2 = pRaw ? asNum(pRaw.sprice2, 0) : 0;
      const c3 = pRaw ? asNum(pRaw.count3, 0) : 0;
      const sp3 = pRaw ? asNum(pRaw.sprice3, 0) : 0;
      insInv(
        iid, workspaceId, targetWhId, item.name, item.unit, item.quantity, item.avgCost,
        sellPrice, item.minThreshold ?? 25, item.sku ?? "",
        pRaw ? asText(pRaw.unit2) : "", c2 > 0 ? c2 : null, sp2 > 0 ? sp2 : null,
        pRaw ? asText(pRaw.unit3) : "", c3 > 0 ? c3 : null, sp3 > 0 ? sp3 : null,
        pRaw ? asInt(pRaw.defunit, 1) : 1,
        pRaw && asText(pRaw.exdate) ? asText(pRaw.exdate) : null,
        pRaw ? asInt(pRaw.dated, 0) : 0,
        legacyMasterCurrency(pRaw ?? {}, currenciesById),
        pRaw ? asInt(pRaw.bstate, 1) : 1,
        item.quantityUnverified ? 1 : 0, legacyId, item.legacyRef ?? null, now, now,
      );
      inventoryAdded += 1;
      if (legacyId) invMapByLegacy.set(legacyId, { id: iid, name: item.name });
    }

    // Build bill item previews and top store map from bill_details
    const billFirstItems = new Map<number, string[]>();
    const billTopStore = new Map<number, number>();
    for (const bd of tables.bill_details ?? []) {
      const billId = asInt(bd.bill_id);
      const prodId = asInt(bd.prod_id);
      const storeId = asInt(bd.store_id);
      if (storeId > 0 && !billTopStore.has(billId)) billTopStore.set(billId, storeId);
      const pName = prodNameById.get(prodId);
      if (pName) {
        let arr = billFirstItems.get(billId);
        if (!arr) {
          arr = [];
          billFirstItems.set(billId, arr);
        }
        if (arr.length < 8) {
          const qty = asText(bd.amount) || "1";
          const unit = asText(bd.unit);
          arr.push(`${pName} (${qty}${unit ? ` ${unit}` : ""})`);
        }
      }
    }

    // 7. Store historical moves + lines into ledger_entries & invoice_lines
    const evidenceRole = new Map(evidence.map((e) => [e.billType, e.suggestedRole]));
    const insEntry = prepareLegacyInsert(db,
      `INSERT INTO ledger_entries (
         id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name, cashbox_id,
         kind, type_label, payment, direction, amount, raw_dain, raw_madin, settled_on_receipt, currency, exchange_rate,
         details, document_number, warehouse_id, warehouse_name, invoice_content, entry_number, deleted, entry_date,
         sender, receiver, company_name, discount, bonus, doc_type, bstate, source_origin, posting_status, created_at_ms, legacy_id, legacy_ref
       ) VALUES (?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const missingCurrencyIds: Record<string, number> = {};
    let ledgerAdded = 0;
    const entryMapByMoveId = new Map<number, string>();
    for (const r of tables.input_move ?? tables.bounds ?? []) {
      const moveId = asInt(r.id);
      const perId = asInt(r.per_id ?? r.acc_id);
      const acc = requireLegacyParent(accMapByLegacy, perId, "customers");
      const entryId = `${prefix}_${replaceExisting ? "ent" : "hist"}_${moveId}`;
      const rawDain = asNum(r.dain, 0);
      const rawMadin = asNum(r.madin, 0);
      const settled = rawDain > 0 && rawDain === rawMadin;
      const billType = asInt(r.bill_type ?? r.doc_type, 1);
      const cboxLegacyId = asInt(r.cboxid, 0);
      const cashboxDbId = cashboxByLegacyId.get(cboxLegacyId) ?? null;

      let kind: "voucher" | "invoice" | "return";
      let typeLabel: string;
      let invoiceContent: "items" | "free" | "none";
      let cashDefaultDirection: "debit" | "credit";
      if (replaceExisting || [1, 2, 3, 4, 5, 7, 9].includes(billType)) {
        const meta = classifyBoundsDocType(billType, settled, rawDain);
        kind = meta.kind;
        typeLabel = meta.typeLabel;
        invoiceContent = meta.invoiceContent;
        cashDefaultDirection = meta.cashDefaultDirection;
      } else {
        const role = evidenceRole.get(billType) ?? "voucher";
        kind = role === "sale" || role === "purchase" || role === "free_sale" || role === "free_purchase" ? "invoice" : role === "sale_return" || role === "purchase_return" ? "return" : "voucher";
        invoiceContent = role === "free_sale" || role === "free_purchase" ? "free" : kind !== "voucher" ? "items" : "none";
        typeLabel = "سند تاريخي";
        cashDefaultDirection = rawDain >= rawMadin ? "debit" : "credit";
      }

      let payment: "cash" | "credit" | "balance" = "credit";
      let direction: "debit" | "credit" = "debit";
      let amount = 0;
      if (settled) {
        payment = "cash";
        amount = rawDain;
        direction = cashDefaultDirection;
      } else if (rawDain > 0 && rawMadin === 0) {
        payment = billType === 1 && cboxLegacyId > 0 ? "cash" : "credit";
        direction = "debit";
        amount = rawDain;
      } else if (rawMadin > 0 && rawDain === 0) {
        payment = billType === 1 && cboxLegacyId > 0 ? "cash" : "credit";
        direction = "credit";
        amount = rawMadin;
      } else if (rawDain > 0 || rawMadin > 0) {
        payment = "credit";
        direction = rawDain >= rawMadin ? "debit" : "credit";
        amount = Math.max(rawDain, rawMadin);
      } else {
        payment = "balance";
        direction = "debit";
        amount = 0;
      }

      const { currency, resolved } = resolveLegacyCurrency(r, currenciesById, missingCurrencyIds);
      const entryDate = asText(r.date) || isoDateFromMove(r, fallbackDate);
      const createdAtMs = Date.parse(`${entryDate}T00:00:00Z`) + moveId;
      const wh = whMapByLegacy.get(billTopStore.get(moveId) ?? 0) ?? existingDefaultWh;
      const rawDetails = asText(r.details);
      const lineSummary = billFirstItems.get(moveId)?.join("\n") ?? "";
      const details = (rawDetails || lineSummary).slice(0, 600);
      const rate = asNum(r.curprice, 1);

      insEntry(
        entryId,
        workspaceId,
        acc.id,
        acc.name,
        cashboxDbId,
        kind,
        typeLabel,
        payment,
        direction,
        amount,
        rawDain,
        rawMadin,
        settled ? 1 : 0,
        currency,
        rate,
        details,
        asText(r.bill),
        wh?.id ?? "",
        wh?.name ?? "",
        invoiceContent,
        moveId,
        entryDate,
        asText(r.sender),
        asText(r.recever),
        asText(r.comp),
        asNum(r.discount, 0),
        asNum(r.bonus, 0),
        billType,
        asInt(r.bstate, 1),
        replaceExisting ? "smartpro_sql" : "legacy_sqlite",
        replaceExisting && resolved && acc.currencyResolved ? "posted" : "historical_unposted",
        Number.isFinite(createdAtMs) ? createdAtMs : Date.now() + moveId,
        moveId,
        `${sha256.slice(0, 12)}:input_move:${moveId}`,
      );
      ledgerAdded += 1;
      entryMapByMoveId.set(moveId, entryId);
    }

    const insLine = prepareLegacyInsert(db,
      `INSERT INTO invoice_lines (
         workspace_id, entry_id, line_kind, inventory_item_id, warehouse_id, item_name,
         price, quantity, total, discount, bonus, unit, unit_num, details, expiry_date, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let linesAdded = 0;
    for (const bd of tables.bill_details ?? []) {
      const entryId = requireLegacyParent(entryMapByMoveId, asInt(bd.bill_id), "input_move");
      const pid = asInt(bd.prod_id);
      const inv = pid ? requireLegacyParent(invMapByLegacy, pid, "products") : undefined;
      const storeId = asInt(bd.store_id);
      const wh = storeId ? requireLegacyParent(whMapByLegacy, storeId, "stores") : undefined;
      insLine(
        workspaceId, entryId, "item", inv?.id ?? null, wh?.id ?? null,
        inv?.name ?? asText(bd.details) ?? `صنف ${pid}`,
        asNum(bd.price, 0), asNum(bd.amount, 0), asNum(bd.total, 0),
        asNum(bd.discount, 0), asNum(bd.bonus, 0), asText(bd.unit), asInt(bd.unitnum, 1),
        asText(bd.details), asText(bd.exdate), asInt(bd.id),
      );
      linesAdded += 1;
    }
    for (const bd2 of tables.bill_details2 ?? []) {
      const entryId = requireLegacyParent(entryMapByMoveId, asInt(bd2.bill_id), "input_move");
      insLine(
        workspaceId, entryId, "free", null, null, asText(bd2.details) || "بند حر",
        asNum(bd2.price, 0), asNum(bd2.amount, 0), asNum(bd2.total, 0),
        asNum(bd2.discount, 0), asNum(bd2.bonus, 0), asText(bd2.unit), 1,
        asText(bd2.details), "", asInt(bd2.id),
      );
      linesAdded += 1;
    }

    // 8. Stock Transfers, Price Offers, Deleted Archive (`bin`), Alerts
    const transferMap = new Map<number, number>();
    const insTx = prepareLegacyInsert(db,
      `INSERT INTO stock_transfers (workspace_id, from_warehouse_id, to_warehouse_id, raw_from_store_id, raw_to_store_id, details, transfer_date, transfer_type, user_legacy_id, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const st of tables.store_trans ?? []) {
      const lid = asInt(st.id);
      const s1 = asInt(st.store_id1);
      const s2 = asInt(st.store_id2);
      const res = insTx(
        workspaceId, whMapByLegacy.get(s1)?.id ?? null, whMapByLegacy.get(s2)?.id ?? null, s1, s2,
        asText(st.details), asText(st.date) || isoDateFromMove(st, fallbackDate), asInt(st.type, 1), asInt(st.user_id, 0), lid,
      );
      transferMap.set(lid, Number(res.lastInsertRowid));
    }
    const insTxLine = prepareLegacyInsert(db,
      `INSERT INTO stock_transfer_lines (workspace_id, transfer_id, inventory_item_id, raw_prod_id, quantity, unit, unit_num, details, expiry_date, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const td of tables.trans_details ?? []) {
      const txId = requireLegacyParent(transferMap, asInt(td.bill_id), "store_trans");
      const pid = asInt(td.prod_id);
      insTxLine(workspaceId, txId, invMapByLegacy.get(pid)?.id ?? null, pid, asNum(td.amount, 0), asText(td.unit), asInt(td.unitnum, 1), asText(td.details), asText(td.exdate), asInt(td.id));
    }

    const offerMap = new Map<number, number>();
    const insOffer = prepareLegacyInsert(db,
      `INSERT INTO price_offers (workspace_id, account_id, raw_acc_id, name, offer_type, dain, madin, currency, offer_date, details, bonus, discount, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const o of tables.offers ?? []) {
      const lid = asInt(o.id);
      const rawAcc = asInt(o.per_id ?? o.acc_id);
      const res = insOffer(
        workspaceId, accMapByLegacy.get(rawAcc)?.id ?? null, rawAcc, asText(o.name), asInt(o.type, 1),
        asNum(o.dain, 0), asNum(o.madin, 0), legacyMasterCurrency(o, currenciesById),
        asText(o.date) || isoDateFromMove(o, fallbackDate), asText(o.details), asNum(o.bonus, 0), asNum(o.discount, 0), lid,
      );
      offerMap.set(lid, Number(res.lastInsertRowid));
    }
    const insOfferLine = prepareLegacyInsert(db,
      `INSERT INTO price_offer_lines (workspace_id, offer_id, line_kind, inventory_item_id, raw_prod_id, price, quantity, total, unit, unit_num, details, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const obd of tables.offer_bill_details ?? []) {
      const oid = requireLegacyParent(offerMap, asInt(obd.bill_id), "offers");
      const pid = asInt(obd.prod_id);
      insOfferLine(workspaceId, oid, "item", invMapByLegacy.get(pid)?.id ?? null, pid, asNum(obd.price, 0), asNum(obd.amount, 0), asNum(obd.total, 0), asText(obd.unit), asInt(obd.unitnum, 1), asText(obd.details), asInt(obd.id));
    }
    for (const osbd of tables.offer_sbill_details ?? []) {
      const oid = requireLegacyParent(offerMap, asInt(osbd.bill_id), "offers");
      insOfferLine(workspaceId, oid, "free", null, null, asNum(osbd.price, 0), asNum(osbd.amount, 0), asNum(osbd.total, 0), asText(osbd.unit), 1, asText(osbd.details), asInt(osbd.id));
    }

    const binMap = new Map<number, number>();
    const insBin = prepareLegacyInsert(db,
      `INSERT INTO archived_documents (
         workspace_id, legacy_id, account_id, raw_acc_id, account_name, group_name, currency_name, box_name,
         doc_type, bstate, dain, madin, doc_date, bill_no, details, ref, sender, receiver, company_name,
         discount, bonus, curprice, cbox_id, discount_amount
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const b of tables.bin ?? []) {
      const lid = asInt(b.id);
      const rawPer = asInt(b.per_id);
      const res = insBin(
        workspaceId, lid, accMapByLegacy.get(rawPer)?.id ?? null, rawPer,
        asText(b.pername) || accMapByLegacy.get(rawPer)?.name || "",
        asText(b.boxname), asText(b.curname) || resolveLegacyCurrency(b, currenciesById).currency, asText(b.boxname),
        asInt(b.bill_type, 1), asInt(b.bstate, 1), asNum(b.dain, 0), asNum(b.madin, 0),
        asText(b.date) || isoDateFromMove(b, fallbackDate), asText(b.bill), asText(b.details), asText(b.ref),
        asText(b.sender), asText(b.recever), asText(b.comp),
        asNum(b.discount, 0), asNum(b.bonus, 0), asText(b.curprice), asInt(b.cboxid, 0), asNum(b.discount_amount, 0),
      );
      binMap.set(lid, Number(res.lastInsertRowid));
    }
    const insBinLine = prepareLegacyInsert(db,
      `INSERT INTO archived_document_lines (
         workspace_id, archived_doc_id, line_kind, inventory_item_id, raw_prod_id, warehouse_id, raw_store_id,
         price, quantity, total, discount, bonus, unit, unit_num, details, expiry_date, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const bbd of tables.bin_bill_details ?? []) {
      const did = requireLegacyParent(binMap, asInt(bbd.bill_id), "bin");
      const pid = asInt(bbd.prod_id);
      const sid = asInt(bbd.store_id);
      insBinLine(workspaceId, did, "item", invMapByLegacy.get(pid)?.id ?? null, pid, whMapByLegacy.get(sid)?.id ?? null, sid, asNum(bbd.price, 0), asNum(bbd.amount, 0), asNum(bbd.total, 0), asNum(bbd.discount, 0), asNum(bbd.bonus, 0), asText(bbd.unit), asInt(bbd.unitnum, 1), asText(bbd.details), asText(bbd.exdate), asInt(bbd.id));
    }
    for (const bbd2 of tables.bin_bill_details2 ?? []) {
      const did = requireLegacyParent(binMap, asInt(bbd2.bill_id), "bin");
      insBinLine(workspaceId, did, "free", null, null, null, null, asNum(bbd2.price, 0), asNum(bbd2.amount, 0), asNum(bbd2.total, 0), asNum(bbd2.discount, 0), asNum(bbd2.bonus, 0), asText(bbd2.unit), 1, asText(bbd2.details), "", asInt(bbd2.id));
    }

    const insAlert = prepareLegacyInsert(db,
      `INSERT INTO alerts (workspace_id, account_id, raw_per_id, alert_date, details, legacy_id) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const a of tables.alerts ?? []) {
      const rawPer = asInt(a.per_id);
      insAlert(workspaceId, accMapByLegacy.get(rawPer)?.id ?? null, rawPer, asText(a.mdate), asText(a.det), asInt(a.id));
    }

    prepareLegacyInsert(db,
      `INSERT INTO legacy_imports (id, workspace_id, source_name, source_format, source_sha256, tables_count, total_rows, imported_at, notes_json)
       VALUES (?, ?, ?, 'legacy_sqlite_file', ?, ?, ?, ?, ?)`,
    )(impId, workspaceId, fileName, sha256, Object.keys(tableCounts).length, totalRows, now, JSON.stringify({ tableCounts, prefix, anomalies: { missingCurrencyIds } }));

    writeAudit(db, workspaceId, workspaceId, "legacy_imports", impId, replaceExisting ? "restore_sqlite" : "import_sqlite", {
      fileName,
      totalRows,
      accountGroupsAdded,
      cashboxesAdded,
      accountsAdded,
      warehousesAdded,
      inventoryAdded,
      ledgerAdded,
      missingCurrencyIds,
      linesAdded,
    });

    return {
      sha256,
      prefix,
      integrity,
      tablesCount: Object.keys(tableCounts).length,
      totalRows,
      tableCounts,
      anomalies: { missingCurrencyIds },
      added: {
        accounts: accountsAdded,
        accountGroups: accountGroupsAdded,
        cashboxes: cashboxesAdded,
        warehouses: warehousesAdded,
        inventory: inventoryAdded,
        ledger: ledgerAdded,
        invoiceLines: linesAdded,
      },
    };
  });
}
