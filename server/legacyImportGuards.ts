import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { normalizeNumericString } from "./moneyMath.ts";
import { ensureEmptyWorkspace, SqliteValidationError, validatedFiscalCutoff } from "./sqliteDb.ts";
import type { Tables } from "./sqliteRuntimeSupport.ts";

const invalid = (detail: string): never => {
  throw new SqliteValidationError(`مصدر الاستيراد غير صالح: ${detail}. لم تتغير البيانات.`);
};

// These are the keys used to construct live IDs or resolve links in the
// importers. Never pass a fractional or ambiguous ID through Math.trunc.
const references: Record<string, string[]> = {
  boxes: [], cboxes: [], stores: [], products: [],
  customers: ["type", "box_id"], accounts: ["box_id", "type"],
  bounds: ["acc_id", "per_id", "cboxid"], input_move: ["per_id", "acc_id", "cboxid"],
  store_trans: ["store_id1", "store_id2"], offers: ["per_id", "acc_id"], bin: ["per_id"], alerts: ["per_id"],
  bill_details: ["bill_id", "prod_id", "store_id"], bill_details2: ["bill_id"],
  trans_details: ["bill_id", "prod_id"], offer_bill_details: ["bill_id", "prod_id"],
  offer_sbill_details: ["bill_id"], bin_bill_details: ["bill_id", "prod_id", "store_id"],
  bin_bill_details2: ["bill_id"],
};

export function validateLegacySource(tables: Tables): void {
  for (const [a, b] of [["accounts", "customers"], ["bounds", "input_move"]]) {
    if (tables[a]?.length && tables[b]?.length) invalid(`تعارض الجدولين ${a} و${b}`);
  }
  if (!Object.keys(references).some(name => tables[name]?.length)) {
    invalid("لا توجد سجلات عمل مدعومة في النسخة");
  }
  for (const [table, keys] of Object.entries(references)) {
    const ids = new Set<number>();
    for (const row of tables[table] ?? []) {
      for (const field of ["id", ...keys]) {
        if (field === "type" && row.box_id != null) continue;
        const raw = row[field];
        if (raw == null || raw === "") {
          // Some historical detail schemas have no independent line key.
          if (field === "id" && !keys.includes("bill_id")) invalid(`معرّف مفقود في ${table}`);
          continue;
        }
        if (typeof raw !== "string" && typeof raw !== "number") invalid(`معرّف غير صالح في ${table}.${field}`);
        const text = String(raw).trim();
        const canonical = normalizeNumericString(text);
        const id = Number(canonical);
        if (!canonical || !/^[0-9٠-٩۰-۹]+$/u.test(text) || !Number.isSafeInteger(id)) {
          invalid(`معرّف غير صالح في ${table}.${field}`);
        }
        if (field === "id") {
          if (!id || ids.has(id)) invalid(`معرّف مفقود أو مكرر في ${table}`);
          ids.add(id);
        }
        // Only normalize validated working rows, preserving the SQL parser's
        // string representation and the original source bytes and digest.
        if (typeof raw === "string") row[field] = String(id);
      }
      if (table === "bounds" || table === "input_move") {
        if (row.acc_id != null && row.per_id != null && Number(row.acc_id) !== Number(row.per_id)) {
          invalid(`تعارض مرجع الحساب في ${table}`);
        }
        if (Number(row.dain) < 0 || Number(row.madin) < 0) invalid(`مبلغ حركة سالب في ${table}`);
      }
      if ((table === "accounts" || table === "customers") && Number(row.lim) < 0) invalid("حد ائتمان سالب");
      if (table === "products" && ["buy_price", "price2", "sell_price", "price", "count2", "count3", "sprice2", "sprice3"]
        .some(key => Number(row[key]) < 0)) invalid("سعر أو معامل وحدة سالب");
    }
  }
}

// A trigger can suppress an insert without throwing. Do not publish a map,
// increment a count or use lastInsertRowid until the write is confirmed.
export function prepareLegacyInsert(db: DatabaseSync, sql: string) {
  const statement = db.prepare(sql);
  return (...values: SQLInputValue[]) => {
    const result = statement.run(...values);
    if (Number(result.changes) !== 1) invalid("لم يُحفظ أحد السجلات");
    return result;
  };
}

export function requireLegacyParent<T>(map: ReadonlyMap<number, T>, id: number, table: string): T {
  return map.get(id) ?? invalid(`مرجع مفقود في ${table} (${id})`);
}

export function legacyWorkspacePrefix(workspaceId: string): string {
  return `ws${createHash("sha256").update(workspaceId).digest("hex").slice(0, 24)}_`;
}

// Previously a skipped parent could leave a foreign workspace referring to
// this workspace's records. Its FK cascade would silently alter that other
// business during a later replacement. Reject before deleting in that case.
export function guardLegacyReplacement(db: DatabaseSync, workspace: string): void {
  if (!db.prepare("SELECT 1 FROM workspaces WHERE id<>? LIMIT 1").get(workspace)) return;
  const links = db.prepare(`SELECT s.name AS child, fk."from" AS column_name, fk."table" AS parent
    FROM sqlite_schema s, pragma_foreign_key_list(s.name) fk
    WHERE s.type='table' AND fk."table"<>'workspaces' AND fk.on_delete IN ('SET NULL','CASCADE')`).all();
  for (const { child, column_name, parent } of links) {
    // Only the local service schema supplies identifiers, never source tables.
    if (![child, column_name, parent].every(name => /^[a-z_]+$/.test(String(name)))) invalid("علاقة محلية غير متوافقة");
    if (db.prepare(`SELECT 1 FROM "${child}" c JOIN "${parent}" p ON p.id=c."${column_name}"
      WHERE p.workspace_id=? AND c.workspace_id<>? LIMIT 1`).get(workspace, workspace)) {
      invalid("توجد سجلات مرتبطة بمنشأة أخرى");
    }
  }
}

// Legacy files carry no authoritative workspace identity or fiscal settings.
// Keep those from the destination just as for pre-lock collection backups.
export function prepareLegacyWorkspace(
  db: DatabaseSync, workspace: string, replace: boolean, initialCompany?: string,
): void {
  if (!replace) return ensureEmptyWorkspace(db, workspace);
  const prior = db.prepare(`SELECT owner_id, company_name, created_at, closed_until_date, business_profile_json
    FROM workspaces WHERE id=?`).get(workspace);
  const cutoff = validatedFiscalCutoff(prior?.closed_until_date);
  if (prior) {
    guardLegacyReplacement(db, workspace);
    db.prepare("DELETE FROM workspaces WHERE id=?").run(workspace);
  }
  ensureEmptyWorkspace(db, workspace);
  db.prepare(`UPDATE workspaces SET owner_id=?, company_name=COALESCE(?,company_name),
    created_at=COALESCE(?,created_at), closed_until_date=?, business_profile_json=? WHERE id=?`).run(
    prior?.owner_id ?? workspace, prior?.company_name ?? initialCompany ?? null, prior?.created_at ?? null,
    cutoff, prior?.business_profile_json ?? null, workspace,
  );
}

// The original IDs are public in existing backups. Keep them when free and
// switch the entire batch, including its receipt, on any global key conflict.
// Called under BEGIN IMMEDIATE so no other writer can claim a checked ID.
export function legacyImportIdentity(
  db: DatabaseSync, workspace: string, sha256: string, preferred: string, replace: boolean,
) {
  const scoped = legacyWorkspacePrefix(workspace) + sha256;
  const importId = `imp_${sha256.slice(0, 12)}`;
  const scopedId = `imp_${scoped}`;
  const existing = db.prepare("SELECT workspace_id FROM legacy_imports WHERE id=?");
  const occupied = (prefix: string, id: string) => {
    const owner = existing.get(id);
    if (owner && (!replace || owner.workspace_id !== workspace)) return true;
    const entities = [["accounts", "acc"], ["inventory_items", "inv"], ["warehouses", "wh"],
      ["ledger_entries", "ent"], ["ledger_entries", "hist"]];
    return entities.some(([table, kind]) => db.prepare(
      `SELECT 1 FROM ${table} WHERE id GLOB ? AND workspace_id<>? LIMIT 1`,
    ).get(`${prefix}_${kind}_*`, replace ? workspace : ""));
  };
  if (!(replace && existing.get(scopedId)?.workspace_id === workspace) && !occupied(preferred, importId)) {
    return { prefix: preferred, importId };
  }
  if (occupied(scoped, scopedId)) invalid("تعارض معرّفات دفعة الاستيراد");
  return { prefix: scoped, importId: scopedId };
}
