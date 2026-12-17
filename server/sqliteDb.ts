import { isUnknownCurrencyLabel } from "./legacyCurrency.ts";
import { isAllCurrenciesMode, isLocalReconciliationMode } from "../src/utils/currencyReporting.ts";
import { readHistoricalInventoryValuations } from "./historicalInventoryValuation.ts";
import { projectHistoricalInventoryReport } from "./historicalInventoryReport.ts";
import { validateErpRecord } from "../src/erpRecordRules.ts";
import { parseFinancialJson } from "./financialJson.ts";
import { readStatementPostings } from "./statementPostings.ts";
import { prepareDocumentNumbering, requestedDocumentNumber, reserveDocumentNumber, retainLedgerNumber } from "./documentNumbering.ts";
import { validateBusinessProfile, validatePreferenceReferences, validateUserPreferences } from "../src/utils/businessSetup.ts";
import { parseNormalizedDate } from "../src/utils/dateUtils.ts";
import { businessToday } from '../src/utils/businessDate.ts';
import { assertMasterNotReferenced } from "./masterCrud.ts";
import { purchaseReturnCosts } from "./purchaseReturnCosts.ts";
import { requireStockPostingLocations } from "./stockPostingGuards.ts";
import { ledgerPostingFingerprint, storedLedgerFingerprint, journalPostingFingerprint, postingOperationKey } from "./postingIdentity.ts";
import { revisionedErpData } from "./erpRecordRevisions.ts";
import { MAX_IMPORT_ROWS } from "../src/utils/tabularImportLimits.ts";
import { assertBackupExchangeRate, captureWorkspaceSnapshot, restoreWorkspaceSnapshot } from "./workspaceSnapshot.ts";
import { validateReferenceDefaultsShape } from "../src/utils/documentReferences.ts";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, backup as sqliteBackup } from "node:sqlite";
import {
  createDefaultErpData,
  createEmptyErpData,
  isSqliteProduction,
  isValidCategory,
  isValidCurrency,
  isValidLedgerKind,
  sanitizeAccountPayload,
  sanitizeInventoryPayload,
  sanitizeLedgerPayload,
  sanitizeWarehousePayload,
  sanitizeWorkspacePayload,
} from "./sqliteRuntimeSupport.ts";
import type { ErpWorkspaceData } from "../src/erp.ts";
import type {
  AccountCategory,
  AccountGroupRecord,
  AccountRecord,
  CashboxRecord,
  CurrencyCode,
  CurrencyRecord,
  InvoiceLineInput,
  InventoryItemRecord,
  LedgerEntryRecord,
  WarehouseRecord,
  WorkspaceSettings,
} from "../src/types.ts";
import {
  SQLITE_SCHEMA_MIGRATION_V2_DDL,
  SQLITE_SCHEMA_MIGRATION_V3_DDL,
  SQLITE_SCHEMA_V2,
  SQLITE_SCHEMA_VERSION,
  UNIFIED_SQLITE_DDL,
  UNIFIED_SQLITE_TABLES,
  type UnifiedSqliteTableName,
} from "./sqliteSchema.ts";
import {
  addMoney,
  computeExactLineNet,
  computeWeightedAverageCost,
  divMoney,
  fromMinorUnits,
  isStrictlyFiniteNumeric,
  parseExactDecimal,
  parseFinancialNumber,
  mulMoney,
  roundMoney,
  subMoney,
  toMinorUnits,
} from "./moneyMath.ts";

export const DEFAULT_WORKSPACE_ID = "local-erp-workspace";

export class SqliteValidationError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "SqliteValidationError";
    this.status = status;
  }
}

let cachedDb: DatabaseSync | null = null;
let cachedDbPath = "";

export function resolveSqliteDbPath(overridePath?: string): string {
  if (overridePath) return overridePath;
  const envPath = process.env.NASQO_SQLITE_PATH?.trim();
  if (envPath) return envPath;
  return path.resolve(process.cwd(), "data", "nasqo.sqlite");
}

// A container filesystem is temporary. In production, SQLite must reside
// on an explicitly mounted volume. Backups are separate files, not live DBs.
function requireDurableSqlitePath(filePath: string): void {
  if (!isSqliteProduction()) return;
  if (!process.env.NASQO_SQLITE_PATH?.trim() || !path.isAbsolute(filePath)) {
    throw new Error("Production SQLite requires an explicit absolute NASQO_SQLITE_PATH.");
  }
  if (process.platform !== "linux" || !fs.existsSync("/proc/self/mountinfo")) return;
  const directory = path.dirname(path.resolve(filePath));
  const mounts = fs.readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .map(line => line.split(" ")[4]?.replace(/\\040/g, " ") ?? "")
    .filter(Boolean);
  if (!mounts.some(mount => mount !== "/" &&
    (directory === mount || directory.startsWith(mount.replace(/\/$/, "") + "/")))) {
    throw new Error("SQLite database is not on a persistent mount. Mount a volume at " + directory);
  }
}

function openAndInit(filePath: string): DatabaseSync {
  requireDurableSqlitePath(filePath);
  if (filePath !== ":memory:") {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const db = new DatabaseSync(filePath);
  if (filePath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(UNIFIED_SQLITE_DDL);
  db.exec(SQLITE_SCHEMA_MIGRATION_V2_DDL);
  const wsCols = db.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[];
  if (!wsCols.some((c) => c.name === "closed_until_date")) {
    db.exec("ALTER TABLE workspaces ADD COLUMN closed_until_date TEXT;");
  }
  if (!wsCols.some(c => c.name === "reference_defaults_json")) db.exec("ALTER TABLE workspaces ADD COLUMN reference_defaults_json TEXT;");
  if (!wsCols.some(c => c.name === "cashier_settings_json")) db.exec("ALTER TABLE workspaces ADD COLUMN cashier_settings_json TEXT;");
  for (const name of ["business_profile_json", "user_preferences_json", "setup_fingerprint", "catalog_dictionaries_json"]) if (!wsCols.some(c => c.name === name)) db.exec(`ALTER TABLE workspaces ADD COLUMN ${name} TEXT;`);
  const erpMetaCols = db.prepare("PRAGMA table_info(erp_meta)").all() as { name: string }[];
  if (!erpMetaCols.some((c) => c.name === "vat_config_json")) {
    db.exec("ALTER TABLE erp_meta ADD COLUMN vat_config_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (!(db.prepare("PRAGMA table_info(cashboxes)").all() as {name:string}[]).some(c=>c.name==='account_id')) db.exec('ALTER TABLE cashboxes ADD COLUMN account_id TEXT REFERENCES accounts(id);');
  // V6 adds nullable links/roles without replaying or changing existing postings.
  withTransaction(db, () => {
    for (const [table, name, definition] of [
      ['journal_entries', 'source_ledger_id', 'TEXT REFERENCES ledger_entries(id) ON DELETE RESTRICT'],
      ['journal_entries', 'transfer_peer_id', 'TEXT REFERENCES ledger_entries(id) ON DELETE RESTRICT'],
      ['accounts', 'system_posting_role', 'TEXT'],
      ['invoice_lines', 'posted_base_units', 'REAL'],
    ] as const) {
      if (!db.prepare(`PRAGMA table_info(${table})`).all().some(row => row.name === name))
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_source_ledger
      ON journal_entries(workspace_id, source_ledger_id) WHERE source_ledger_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_posting_role
      ON accounts(workspace_id, currency, system_posting_role) WHERE system_posting_role IS NOT NULL;`);
  });
  const ledgerCols = db.prepare("PRAGMA table_info(ledger_entries)").all() as { name: string }[];
  if (!ledgerCols.some((c) => c.name === "tax_amount")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN tax_amount REAL NOT NULL DEFAULT 0;");
  }
  if (!ledgerCols.some((c) => c.name === "idempotency_key")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN idempotency_key TEXT;");
  }
  if (!ledgerCols.some(c => c.name === 'request_fingerprint')) db.exec('ALTER TABLE ledger_entries ADD COLUMN request_fingerprint TEXT;');
  if (!(db.prepare('PRAGMA table_info(journal_entries)').all() as {name:string}[]).some(c => c.name === 'request_fingerprint')) db.exec('ALTER TABLE journal_entries ADD COLUMN request_fingerprint TEXT;');
  if (!ledgerCols.some((c) => c.name === "reversed_entry_id")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN reversed_entry_id TEXT;");
  }
  if (!ledgerCols.some((c) => c.name === "reversal_entry_id")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN reversal_entry_id TEXT;");
  }
  if (!ledgerCols.some((c) => c.name === "paid_amount")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0;");
  }
  if (!ledgerCols.some((c) => c.name === "legacy_currency_id")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN legacy_currency_id INTEGER;");
  }
  if (!ledgerCols.some((c) => c.name === "source_exchange_rate")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN source_exchange_rate REAL;");
  }
  const invLineCols = db.prepare("PRAGMA table_info(invoice_lines)").all() as { name: string }[];
  if (!invLineCols.some((c) => c.name === "unit_cost_at_sale")) {
    db.exec("ALTER TABLE invoice_lines ADD COLUMN unit_cost_at_sale REAL NOT NULL DEFAULT 0;");
  }
  db.exec(SQLITE_SCHEMA_MIGRATION_V3_DDL);
  const invCols = db.prepare("PRAGMA table_info(inventory_items)").all() as { name: string; notnull: number }[];
  const whCol = invCols.find((c) => c.name === "warehouse_id");
  if (whCol && Number(whCol.notnull) === 1) {
    db.exec("PRAGMA foreign_keys = OFF;");
    try {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE inventory_items_v2 (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
          warehouse_id TEXT REFERENCES warehouses(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          unit TEXT NOT NULL DEFAULT 'حبة',
          quantity REAL NOT NULL DEFAULT 0,
          avg_cost REAL NOT NULL DEFAULT 0,
          selling_price REAL,
          min_threshold REAL DEFAULT 25,
          sku TEXT NOT NULL DEFAULT '',
          unit2 TEXT NOT NULL DEFAULT '',
          count2 REAL,
          sprice2 REAL,
          unit3 TEXT NOT NULL DEFAULT '',
          count3 REAL,
          sprice3 REAL,
          default_unit INTEGER NOT NULL DEFAULT 1,
          expiry_date TEXT,
          has_expiry INTEGER NOT NULL DEFAULT 0,
          currency_code TEXT NOT NULL DEFAULT 'ريال',
          bstate INTEGER NOT NULL DEFAULT 1,
          quantity_unverified INTEGER NOT NULL DEFAULT 0,
          legacy_id INTEGER,
          legacy_ref TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO inventory_items_v2 (
          id, workspace_id, warehouse_id, name, unit, quantity, avg_cost, selling_price, min_threshold, sku,
          unit2, count2, sprice2, unit3, count3, sprice3, default_unit, expiry_date, has_expiry,
          currency_code, bstate, quantity_unverified, legacy_id, legacy_ref, created_at, updated_at
        )
        SELECT
          id, workspace_id, NULLIF(warehouse_id, ''), name, unit, quantity, avg_cost, selling_price, min_threshold, sku,
          unit2, count2, sprice2, unit3, count3, sprice3, default_unit, expiry_date, has_expiry,
          currency_code, bstate, quantity_unverified, legacy_id, legacy_ref, created_at, updated_at
        FROM inventory_items;
        DROP TABLE inventory_items;
        ALTER TABLE inventory_items_v2 RENAME TO inventory_items;
        CREATE INDEX IF NOT EXISTS idx_inventory_ws ON inventory_items(workspace_id, warehouse_id);
        CREATE INDEX IF NOT EXISTS idx_inventory_legacy ON inventory_items(workspace_id, legacy_id);
        COMMIT;
      `);
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }
  if (!(db.prepare("PRAGMA table_info(inventory_items)").all() as {name:string}[]).some(c=>c.name==="legacy_stock_pending")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN legacy_stock_pending INTEGER CHECK(legacy_stock_pending=1)");
  }
  if (!(db.prepare("PRAGMA table_info(inventory_items)").all() as {name:string}[]).some(c=>c.name==="catalog_reference_cost")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN catalog_reference_cost REAL");
  }
  if (!(db.prepare("PRAGMA table_info(inventory_items)").all() as {name:string}[]).some(c=>c.name==="valuation_minor")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN valuation_minor INTEGER");
  }
  if (!(db.prepare("PRAGMA table_info(inventory_items)").all() as {name:string}[]).some(c=>c.name==="default_purchase_price_minor")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN default_purchase_price_minor INTEGER CHECK(default_purchase_price_minor IS NULL OR (typeof(default_purchase_price_minor)='integer' AND default_purchase_price_minor BETWEEN 0 AND 9007199254740991))");
  }
  if (!(db.prepare("PRAGMA table_info(inventory_items)").all() as {name:string}[]).some(c=>c.name==="catalog_source_item_id")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN catalog_source_item_id TEXT REFERENCES inventory_items(id) ON DELETE RESTRICT");
  }
  if (!(db.prepare("PRAGMA table_info(inventory_items)").all() as {name:string}[]).some(c=>c.name==="classification")) {
    db.exec("ALTER TABLE inventory_items ADD COLUMN classification TEXT");
  }
  const transferCols = db.prepare("PRAGMA table_info(stock_transfers)").all() as { name: string }[];
  if (!transferCols.some((c) => c.name === "idempotency_key")) {
    db.exec("ALTER TABLE stock_transfers ADD COLUMN idempotency_key TEXT");
  }
  if (!transferCols.some((c) => c.name === "request_fingerprint")) {
    db.exec("ALTER TABLE stock_transfers ADD COLUMN request_fingerprint TEXT");
  }
  const transferLineCols = db.prepare("PRAGMA table_info(stock_transfer_lines)").all() as { name: string }[];
  if (!transferLineCols.some((c) => c.name === "destination_item_id")) {
    db.exec("ALTER TABLE stock_transfer_lines ADD COLUMN destination_item_id TEXT REFERENCES inventory_items(id) ON DELETE SET NULL");
  }
  if (!transferLineCols.some((c) => c.name === "posted_base_units")) {
    db.exec("ALTER TABLE stock_transfer_lines ADD COLUMN posted_base_units REAL");
  }
  if (!transferLineCols.some((c) => c.name === "posted_cost_minor")) {
    db.exec("ALTER TABLE stock_transfer_lines ADD COLUMN posted_cost_minor INTEGER");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_inventory_catalog_source
      ON inventory_items(workspace_id, catalog_source_item_id)
      WHERE catalog_source_item_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_family_wh
      ON inventory_items(workspace_id, catalog_source_item_id, warehouse_id)
      WHERE catalog_source_item_id IS NOT NULL AND warehouse_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_transfers_idempotency
      ON stock_transfers(workspace_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL AND idempotency_key != '';
  `);
  if (!(db.prepare("PRAGMA table_info(invoice_lines)").all() as {name:string}[]).some(c=>c.name==="posted_cost_minor")) {
    db.exec("ALTER TABLE invoice_lines ADD COLUMN posted_cost_minor INTEGER");
  }
  if (!(db.prepare("PRAGMA table_info(ledger_entries)").all() as {name:string}[]).some(c=>c.name==="original_invoice_id")) {
    db.exec("ALTER TABLE ledger_entries ADD COLUMN original_invoice_id TEXT");
  }
  prepareDocumentNumbering(db);
  const verRow = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  if (Number(verRow?.user_version ?? 0) < SQLITE_SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${SQLITE_SCHEMA_VERSION};`);
  }
  return db;
}

export function getSqliteDb(overridePath?: string): DatabaseSync {
  const target = resolveSqliteDbPath(overridePath);
  if (cachedDb && cachedDbPath === target) {
    return cachedDb;
  }
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // ignore close failures during path swap
    }
    cachedDb = null;
  }
  cachedDb = openAndInit(target);
  cachedDbPath = target;
  return cachedDb;
}

export function closeSqliteDb(): void {
  if (!cachedDb) return;
  try {
    cachedDb.close();
  } finally {
    cachedDb = null;
    cachedDbPath = "";
  }
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T, mode: "IMMEDIATE" | "DEFERRED" = "IMMEDIATE"): T {
  const alreadyOpen = Boolean((db as unknown as { isTransaction?: boolean }).isTransaction);
  if (alreadyOpen) {
    return fn();
  }
  db.exec(mode === "DEFERRED" ? "BEGIN DEFERRED;" : "BEGIN IMMEDIATE;");
  try {
    const out = fn();
    db.exec("COMMIT;");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
}

export function writeAudit(
  db: DatabaseSync,
  workspaceId: string,
  actorUid: string,
  tableName: string,
  rowId: string,
  action: string,
  summary: unknown = {},
): void {
  db.prepare(
    `INSERT INTO audit_log (workspace_id, actor_uid, table_name, row_id, action, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(workspaceId, actorUid, tableName, rowId, action, JSON.stringify(summary ?? {}), new Date().toISOString());
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Accept a missing legacy column or the historical empty configuration.
 * Current and restored records share the same preset and numeric constraints.
 */
export function validatedVatConfig(raw: unknown, encoded = false): ErpWorkspaceData["vatConfig"] {
  if (raw === undefined) return undefined;
  try {
    const value = encoded && typeof raw === "string" ? parseFinancialJson(raw) : raw;
    if (!isPlainObject(value) || (encoded && typeof raw !== "string")) throw new TypeError();
    if (!Object.keys(value).length) return undefined;
    const { _revision, id = "config", ...config } = value;
    const ratePercent = parseFinancialNumber(config.ratePercent);
    validateErpRecord("vatConfig", { ...config, id, ratePercent });
    return { jurisdiction: config.jurisdiction, ratePercent, basis: config.basis } as ErpWorkspaceData["vatConfig"];
  } catch {
    throw new SqliteValidationError("إعداد ضريبة القيمة المضافة غير صالح. راجع النسبة والنظام وأساس الضريبة.");
  }
}

export function saveErpDataRows(db: DatabaseSync, workspaceId: string, data: ErpWorkspaceData): void {
  const vatConfig = validatedVatConfig(data.vatConfig);
  const now = nowIso();
  db.prepare("DELETE FROM erp_employees WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM erp_leave_requests WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM erp_deals WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM erp_purchase_orders WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM erp_boms WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM erp_production_orders WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM erp_cost_centers WHERE workspace_id = ?").run(workspaceId);

  const insEmp = db.prepare(
    `INSERT INTO erp_employees (id, workspace_id, account_id, name, role_title, department, basic_salary, allowances, deductions, status, hire_date, leave_balance_days, attendance_today)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const e of data.employees ?? []) {
    insEmp.run(
      e.id,
      workspaceId,
      e.accountId ?? null,
      e.name,
      e.roleTitle,
      e.department,
      Number(e.basicSalary || 0),
      Number(e.allowances || 0),
      Number(e.deductions || 0),
      e.status,
      e.hireDate,
      Number(e.leaveBalanceDays || 0),
      e.attendanceToday,
    );
  }

  const insLeave = db.prepare(
    `INSERT INTO erp_leave_requests (id, workspace_id, employee_id, employee_name, leave_type, start_date, days, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const l of data.leaveRequests ?? []) {
    insLeave.run(l.id, workspaceId, l.employeeId, l.employeeName, l.leaveType, l.startDate, Number(l.days || 1), l.status, l.note ?? "");
  }

  const insDeal = db.prepare(
    `INSERT INTO erp_deals (id, workspace_id, title, client_account_id, client_name, value, currency, stage, probability, expected_close_date, assigned_to, converted_invoice_entry_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const d of data.deals ?? []) {
    insDeal.run(
      d.id,
      workspaceId,
      d.title,
      d.clientAccountId,
      d.clientName,
      Number(d.value || 0),
      d.currency,
      d.stage,
      Number(d.probability || 0),
      d.expectedCloseDate,
      d.assignedTo ?? "",
      d.convertedInvoiceEntryId ?? null,
    );
  }

  const insPo = db.prepare(
    `INSERT INTO erp_purchase_orders (id, workspace_id, po_number, supplier_account_id, supplier_name, warehouse_id, warehouse_name, currency, order_date, expected_date, status, lines_json, notes, posted_ledger_entry_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const po of data.purchaseOrders ?? []) {
    insPo.run(
      po.id,
      workspaceId,
      po.poNumber,
      po.supplierAccountId,
      po.supplierName,
      po.warehouseId,
      po.warehouseName,
      po.currency,
      po.orderDate,
      po.expectedDate,
      po.status,
      JSON.stringify(po.lines ?? []),
      po.notes ?? "",
      po.postedLedgerEntryId ?? null,
    );
  }

  const insBom = db.prepare(
    `INSERT INTO erp_boms (id, workspace_id, name, finished_item_id, finished_item_name, finished_unit, components_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const b of data.boms ?? []) {
    insBom.run(b.id, workspaceId, b.name, b.finishedItemId, b.finishedItemName, b.finishedUnit, JSON.stringify(b.components ?? []));
  }

  const insProd = db.prepare(
    `INSERT INTO erp_production_orders (id, workspace_id, order_number, bom_id, bom_name, finished_item_id, finished_item_name, quantity_to_produce, warehouse_id, status, created_date, completed_date, cost_center_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const p of data.productionOrders ?? []) {
    insProd.run(
      p.id,
      workspaceId,
      p.orderNumber,
      p.bomId,
      p.bomName,
      p.finishedItemId,
      p.finishedItemName,
      Number(p.quantityToProduce || 0),
      p.warehouseId,
      p.status,
      p.createdDate,
      p.completedDate ?? null,
      p.costCenterId ?? null,
    );
  }

  const insCc = db.prepare(
    `INSERT INTO erp_cost_centers (id, workspace_id, code, name, manager_name, budget, extra_posted_spend, linked_categories_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const c of data.costCenters ?? []) {
    insCc.run(
      c.id,
      workspaceId,
      c.code,
      c.name,
      c.managerName ?? "",
      Number(c.budget || 0),
      Number(c.extraPostedSpend || 0),
      JSON.stringify(c.linkedCategories ?? []),
      c.status,
    );
  }

  const erpMetaCols = db.prepare("PRAGMA table_info(erp_meta)").all() as { name: string }[];
  if (!erpMetaCols.some((c) => c.name === "vat_config_json")) {
    db.exec("ALTER TABLE erp_meta ADD COLUMN vat_config_json TEXT NOT NULL DEFAULT '{}';");
  }
  db.prepare(
    `INSERT INTO erp_meta (workspace_id, last_payroll_run_month, vat_config_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(workspace_id) DO UPDATE SET
       last_payroll_run_month = excluded.last_payroll_run_month,
       vat_config_json = excluded.vat_config_json,
       updated_at = excluded.updated_at`,
  ).run(workspaceId, data.lastPayrollRunMonth ?? null, JSON.stringify(vatConfig ?? {}), now);
}

export function loadErpDataRows(db: DatabaseSync, workspaceId: string): ErpWorkspaceData {
  const erpMetaCols = db.prepare("PRAGMA table_info(erp_meta)").all() as { name: string }[];
  const hasVatCol = erpMetaCols.some((c) => c.name === "vat_config_json");
  const meta = db
    .prepare(
      hasVatCol
        ? "SELECT last_payroll_run_month, vat_config_json FROM erp_meta WHERE workspace_id = ?"
        : "SELECT last_payroll_run_month FROM erp_meta WHERE workspace_id = ?",
    )
    .get(workspaceId) as { last_payroll_run_month?: string | null; vat_config_json?: string | null } | undefined;
  if (!meta) {
    return createEmptyErpData();
  }

  const employees = (
    db.prepare("SELECT * FROM erp_employees WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    ...(r.account_id ? { accountId: String(r.account_id) } : {}),
    name: String(r.name),
    roleTitle: String(r.role_title ?? ""),
    department: String(r.department ?? ""),
    basicSalary: Number(r.basic_salary ?? 0),
    allowances: Number(r.allowances ?? 0),
    deductions: Number(r.deductions ?? 0),
    status: (r.status as "active" | "on-leave" | "inactive") ?? "active",
    hireDate: String(r.hire_date ?? ""),
    leaveBalanceDays: Number(r.leave_balance_days ?? 0),
    attendanceToday: (r.attendance_today as "present" | "leave" | "absent") ?? "present",
  }));

  const leaveRequests = (
    db.prepare("SELECT * FROM erp_leave_requests WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    employeeId: String(r.employee_id),
    employeeName: String(r.employee_name),
    leaveType: r.leave_type as "سنوية" | "مرضية" | "اضطرارية",
    startDate: String(r.start_date),
    days: Number(r.days ?? 1),
    status: (r.status as "pending" | "approved" | "rejected") ?? "pending",
    note: String(r.note ?? ""),
  }));

  const deals = (
    db.prepare("SELECT * FROM erp_deals WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title),
    clientAccountId: String(r.client_account_id),
    clientName: String(r.client_name),
    value: Number(r.value ?? 0),
    currency: String(r.currency ?? "ريال") as ErpWorkspaceData["deals"][number]["currency"],
    stage: r.stage as ErpWorkspaceData["deals"][number]["stage"],
    probability: Number(r.probability ?? 50),
    expectedCloseDate: String(r.expected_close_date ?? ""),
    assignedTo: String(r.assigned_to ?? ""),
    ...(r.converted_invoice_entry_id ? { convertedInvoiceEntryId: String(r.converted_invoice_entry_id) } : {}),
  }));

  const purchaseOrders = (
    db.prepare("SELECT * FROM erp_purchase_orders WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    poNumber: String(r.po_number),
    supplierAccountId: String(r.supplier_account_id),
    supplierName: String(r.supplier_name),
    warehouseId: String(r.warehouse_id),
    warehouseName: String(r.warehouse_name),
    currency: String(r.currency ?? "ريال") as ErpWorkspaceData["purchaseOrders"][number]["currency"],
    orderDate: String(r.order_date),
    expectedDate: String(r.expected_date ?? ""),
    status: r.status as ErpWorkspaceData["purchaseOrders"][number]["status"],
    lines: JSON.parse(String(r.lines_json ?? "[]")),
    notes: String(r.notes ?? ""),
    ...(r.posted_ledger_entry_id ? { postedLedgerEntryId: String(r.posted_ledger_entry_id) } : {}),
  }));

  const boms = (
    db.prepare("SELECT * FROM erp_boms WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    finishedItemId: String(r.finished_item_id),
    finishedItemName: String(r.finished_item_name),
    finishedUnit: String(r.finished_unit ?? "حبة"),
    components: JSON.parse(String(r.components_json ?? "[]")),
  }));

  const productionOrders = (
    db.prepare("SELECT * FROM erp_production_orders WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    orderNumber: String(r.order_number),
    bomId: String(r.bom_id),
    bomName: String(r.bom_name),
    finishedItemId: String(r.finished_item_id),
    finishedItemName: String(r.finished_item_name),
    quantityToProduce: Number(r.quantity_to_produce ?? 0),
    warehouseId: String(r.warehouse_id),
    status: r.status as ErpWorkspaceData["productionOrders"][number]["status"],
    createdDate: String(r.created_date),
    ...(r.completed_date ? { completedDate: String(r.completed_date) } : {}),
    ...(r.cost_center_id ? { costCenterId: String(r.cost_center_id) } : {}),
  }));

  const costCenters = (
    db.prepare("SELECT * FROM erp_cost_centers WHERE workspace_id = ?").all(workspaceId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    managerName: String(r.manager_name ?? ""),
    budget: Number(r.budget ?? 0),
    extraPostedSpend: Number(r.extra_posted_spend ?? 0),
    linkedCategories: JSON.parse(String(r.linked_categories_json ?? "[]")),
    status: (r.status === "closed" ? "closed" : "active") as "active" | "closed",
  }));

  const parsedVatConfig = validatedVatConfig(meta.vat_config_json, true);

  return revisionedErpData({
    employees,
    leaveRequests,
    deals,
    purchaseOrders,
    boms,
    productionOrders,
    costCenters,
    ...(meta.last_payroll_run_month ? { lastPayrollRunMonth: String(meta.last_payroll_run_month) } : {}),
    ...(parsedVatConfig ? { vatConfig: parsedVatConfig } : {}),
  });
}

function ensureDefaultAccountGroups(db: DatabaseSync, workspaceId: string) {
  const existingCount = Number(
    (db.prepare("SELECT COUNT(*) AS c FROM account_groups WHERE workspace_id = ?").get(workspaceId) as { c: number }).c,
  );
  if (existingCount > 0) return;
  const defs: { legacyId: number; name: string; category: AccountCategory; sort: number }[] = [
    { legacyId: 1, name: "المبيعات", category: "sales", sort: 1 },
    { legacyId: 2, name: "المشتريات", category: "purchases", sort: 2 },
    { legacyId: 3, name: "العملاء", category: "clients", sort: 3 },
    { legacyId: 4, name: "الموظفين", category: "employees", sort: 4 },
    { legacyId: 6, name: "المحل", category: "shop", sort: 6 },
  ];
  const ins = db.prepare(
    `INSERT INTO account_groups (workspace_id, name, category, currency_code, sort_order, legacy_id)
     VALUES (?, ?, ?, 'ريال', ?, ?)`,
  );
  const linkAcc = db.prepare(
    `UPDATE accounts SET group_id = ? WHERE workspace_id = ? AND category = ? AND group_id IS NULL`,
  );
  for (const d of defs) {
    const res = ins.run(workspaceId, d.name, d.category, d.sort, d.legacyId);
    linkAcc.run(Number(res.lastInsertRowid), workspaceId, d.category);
  }
}

export function ensureEmptyWorkspace(
  db: DatabaseSync,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
  displayName?: string | null,
): void {
  const existing = db.prepare("SELECT id, company_name FROM workspaces WHERE id = ?").get(workspaceId) as
    | { id: string; company_name?: string }
    | undefined;
  if (existing) {
    if (existing.company_name === "نسقو برو ERP") {
      db.prepare("UPDATE workspaces SET company_name = ? WHERE id = ?").run("نسقو برو", workspaceId);
    }
    const erpMeta = db.prepare("SELECT workspace_id FROM erp_meta WHERE workspace_id = ?").get(workspaceId);
    if (!erpMeta) {
      db.prepare(
        `INSERT INTO erp_meta (workspace_id, last_payroll_run_month, updated_at) VALUES (?, NULL, ?)
         ON CONFLICT(workspace_id) DO NOTHING`,
      ).run(workspaceId, nowIso());
    }
    return;
  }
  withTransaction(db, () => {
    const now = nowIso();
    const companyName = displayName ? `نشاط ${displayName}` : "نسقو برو";
    db.prepare(
      `INSERT INTO workspaces (id, owner_id, company_name, default_currency, whatsapp_provider, whatsapp_instant_enabled, whatsapp_phone, created_at, updated_at)
       VALUES (?, ?, ?, 'ريال', 'nasqo', 0, '', ?, ?)`,
    ).run(workspaceId, workspaceId, companyName, now, now);
    db.prepare(
      `INSERT INTO currencies (workspace_id, code, name, symbol, rate_primary, rate_secondary, name_secondary)
       VALUES (?, 'ريال', 'ريال', 'ر.ي', 1, 1, '')`,
    ).run(workspaceId);
    db.prepare(
      `INSERT INTO erp_meta (workspace_id, last_payroll_run_month, updated_at) VALUES (?, NULL, ?)
       ON CONFLICT(workspace_id) DO NOTHING`,
    ).run(workspaceId, now);
  });
}

export function resetWorkspaceToEmpty(db: DatabaseSync, workspaceId: string = DEFAULT_WORKSPACE_ID): void {
  withTransaction(db, () => {
    db.prepare("DELETE FROM workspaces WHERE id = ?").run(workspaceId);
  });
  ensureEmptyWorkspace(db, workspaceId);
}

export function ensureStarterWorkspace(
  db: DatabaseSync,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
  displayName?: string | null,
): void {
  const existing = db.prepare("SELECT id FROM workspaces WHERE id = ?").get(workspaceId);
  if (existing) {
    const erpMeta = db.prepare("SELECT workspace_id FROM erp_meta WHERE workspace_id = ?").get(workspaceId);
    if (!erpMeta) {
      withTransaction(db, () => saveErpDataRows(db, workspaceId, createDefaultErpData()));
    }
    ensureDefaultAccountGroups(db, workspaceId);
    return;
  }

  withTransaction(db, () => {
    const now = nowIso();
    const daysAgoIso = (days: number) => businessToday(undefined, new Date(Date.parse(now) - days * 86_400_000));
    const companyName = displayName ? `نشاط ${displayName}` : "نسقو برو";

    db.prepare(
      `INSERT INTO workspaces (id, owner_id, company_name, default_currency, whatsapp_provider, whatsapp_instant_enabled, whatsapp_phone, created_at, updated_at)
       VALUES (?, ?, ?, 'ريال', 'nasqo', 0, '', ?, ?)`,
    ).run(workspaceId, workspaceId, companyName, now, now);

    db.prepare(
      `INSERT INTO currencies (workspace_id, code, name, symbol, rate_primary, rate_secondary, name_secondary)
       VALUES (?, 'ريال', 'ريال', 'ر.ي', 1, 1, '')`,
    ).run(workspaceId);

    db.prepare(
      `INSERT INTO cashboxes (workspace_id, name, details, state, currency_code, box_type, sort_order, legacy_id)
       VALUES (?, 'الصندوق الرئيسي', 'الصندوق الافتراضي', 1, 'ريال', 1, 0, 1)`,
    ).run(workspaceId);

    const starterWarehouses: (Omit<WarehouseRecord, "ownerId"> & { id: string })[] = [
      { id: `${workspaceId}_wh_1`, name: "المخزن الرئيسي", details: "المستودع الافتراضي", isDefault: true, codeNumber: 1 },
      { id: `${workspaceId}_wh_3`, name: "مخازن بينون", details: "مستودع البضائع العام", isDefault: false, codeNumber: 3 },
      { id: `${workspaceId}_wh_4`, name: "بينون", details: "فرع التوريد", isDefault: false, codeNumber: 4 },
    ];
    const insWh = db.prepare(
      `INSERT INTO warehouses (id, workspace_id, code_number, name, details, is_default, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    for (const wh of starterWarehouses) {
      insWh.run(wh.id, workspaceId, wh.codeNumber, wh.name, wh.details, wh.isDefault ? 1 : 0, now, now);
    }

    const whRef = (suffix: string) => `${workspaceId}_${suffix}`;
    const starterItems = [
      { id: whRef("inv_1"), name: "ابجورة شكل قمر", unit: "حبة", quantity: 40, avgCost: 2200, minThreshold: 25, sku: "SKU-1001", warehouseId: whRef("wh_3") },
      { id: whRef("inv_2"), name: "توصيلة تايب سي 2 متر", unit: "حبة", quantity: 120, avgCost: 1500, minThreshold: 30, sku: "SKU-1002", warehouseId: whRef("wh_1") },
      { id: whRef("inv_3"), name: "بطارية جهاز كشف الذهب", unit: "حبة", quantity: 25, avgCost: 1500, minThreshold: 25, sku: "SKU-1003", warehouseId: whRef("wh_1") },
      { id: whRef("inv_4"), name: "فواحة عطرية خازن", unit: "حبة", quantity: 35, avgCost: 3400, minThreshold: 20, sku: "SKU-1004", warehouseId: whRef("wh_3") },
      { id: whRef("inv_5"), name: "مكينة خياطة كبير", unit: "حبة", quantity: 12, avgCost: 10000, minThreshold: 25, sku: "SKU-1005", warehouseId: whRef("wh_1") },
      { id: whRef("inv_6"), name: "عازل سطوح 10 كيلو", unit: "كيلو", quantity: 18, avgCost: 33000, minThreshold: 25, sku: "SKU-1006", warehouseId: whRef("wh_1") },
      { id: whRef("inv_7"), name: "فرامة لحم", unit: "حبة", quantity: 15, avgCost: 3000, minThreshold: 25, sku: "SKU-1007", warehouseId: whRef("wh_4") },
    ];
    const insInv = db.prepare(
      `INSERT INTO inventory_items (id, workspace_id, warehouse_id, name, unit, quantity, avg_cost, selling_price, min_threshold, sku, quantity_unverified, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, ?)`,
    );
    for (const item of starterItems) {
      insInv.run(item.id, workspaceId, item.warehouseId, item.name, item.unit, item.quantity, item.avgCost, item.minThreshold, item.sku, now, now);
    }

    const starterAccounts: Omit<AccountRecord, "ownerId">[] = [
      { id: whRef("acc_barari"), name: "البراري للتوريد", category: "purchases", phone: "055 832 1042", creditLimit: 1000000, currency: "ريال", isCashAccount: false, accountImage: "1", sortOrder: 1, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "", openingBalance: 243450, openingDirection: "credit", codeNumber: 34 },
      { id: whRef("acc_naqd_hilal"), name: "نقـد هلال", category: "purchases", phone: "050 441 7731", creditLimit: 500000, currency: "ريال", isCashAccount: true, accountImage: "1", sortOrder: 2, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "حساب المشتريات النقدية", openingBalance: 0, openingDirection: "credit", codeNumber: 9 },
      { id: whRef("acc_waha"), name: "الواحة التجارية", category: "purchases", phone: "053 190 6208", creditLimit: 750000, currency: "ريال", isCashAccount: false, accountImage: "1", sortOrder: 3, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "", openingBalance: 227601, openingDirection: "credit", codeNumber: 49 },
      { id: whRef("acc_khatabi"), name: "خطابي وشركاه", category: "purchases", phone: "056 710 8824", creditLimit: 250000, currency: "ريال", isCashAccount: false, accountImage: "1", sortOrder: 4, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "", openingBalance: 64000, openingDirection: "debit", codeNumber: 53 },
      { id: whRef("acc_bashar"), name: "بشار العزي", category: "purchases", phone: "", creditLimit: 1000000, currency: "ريال", isCashAccount: false, accountImage: "1", sortOrder: 5, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "", openingBalance: 227601, openingDirection: "credit", codeNumber: 6 },
      { id: whRef("acc_client_noor"), name: "شركة النور للتجارة", category: "clients", phone: "055 210 9934", creditLimit: 400000, currency: "ريال", isCashAccount: false, accountImage: "1", sortOrder: 6, settlement: false, documentNumberRequired: false, messageMethod: "whatsapp", sendMode: "confirm", note: "عميل جملة رئيسي", openingBalance: 48500, openingDirection: "debit", codeNumber: 55 },
      { id: whRef("acc_shop_main"), name: "حساب المحل", category: "shop", phone: "", creditLimit: 500000, currency: "ريال", isCashAccount: false, accountImage: "2", sortOrder: 7, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "مصروفات وتشغيل المحل", openingBalance: 261100, openingDirection: "debit", codeNumber: 60 },
      { id: whRef("acc_emp_1"), name: "رواتب الموظفين", category: "employees", phone: "", creditLimit: 200000, currency: "ريال", isCashAccount: false, accountImage: "1", sortOrder: 8, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "", openingBalance: 10500, openingDirection: "credit", codeNumber: 61 },
      { id: whRef("acc_sales_1"), name: "المبيعات العامة", category: "sales", phone: "", creditLimit: 2000000, currency: "ريال", isCashAccount: false, accountImage: "3", sortOrder: 9, settlement: false, documentNumberRequired: false, messageMethod: "sms", sendMode: "never", note: "", openingBalance: 172650, openingDirection: "debit", codeNumber: 62 },
    ];
    const insAcc = db.prepare(
      `INSERT INTO accounts (id, workspace_id, code_number, name, category, phone, credit_limit, currency, is_cash_account, account_image, sort_order, settlement, document_number_required, message_method, send_mode, note, opening_balance, opening_direction, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const acc of starterAccounts) {
      insAcc.run(
        acc.id, workspaceId, acc.codeNumber, acc.name, acc.category, acc.phone, acc.creditLimit, acc.currency,
        acc.isCashAccount ? 1 : 0, acc.accountImage, acc.sortOrder, acc.messageMethod, acc.sendMode,
        acc.note, acc.openingBalance, acc.openingDirection, now, now,
      );
    }
    ensureDefaultAccountGroups(db, workspaceId);

    const baseMs = Date.now() - 20 * 86_400_000;
    const starterLedger: Omit<LedgerEntryRecord, "ownerId">[] = [
      { id: whRef("ent_1108"), accountId: whRef("acc_barari"), accountName: "البراري للتوريد", counterpartAccountId: "", counterpartAccountName: "", kind: "voucher", typeLabel: "عليه", payment: "cash", direction: "debit", amount: 20000, currency: "ريال", exchangeRate: 1, details: "تسوية حساب مورد", documentNumber: "", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "none", entryNumber: 1108, deleted: false, entryDate: daysAgoIso(18), expenseCategory: "مشتريات بضائع", deliveryDays: 3, createdAtMs: baseMs + 1000 },
      { id: whRef("ent_1136"), accountId: whRef("acc_barari"), accountName: "البراري للتوريد", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "فاتورة آجلة", payment: "credit", direction: "credit", amount: 4000, currency: "ريال", exchangeRate: 1, details: "زينة منازل شكل شجرة | 1 حبة", documentNumber: "", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "items", entryNumber: 1136, deleted: false, entryDate: daysAgoIso(11), expenseCategory: "مشتريات بضائع", deliveryDays: 2, createdAtMs: baseMs + 2000 },
      { id: whRef("ent_1178"), accountId: whRef("acc_barari"), accountName: "البراري للتوريد", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "فاتورة آجلة", payment: "credit", direction: "credit", amount: 33000, currency: "ريال", exchangeRate: 1, details: "عازل سطوح 10 كيلو | 1 كيلو", documentNumber: "", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "items", entryNumber: 1178, deleted: false, entryDate: daysAgoIso(5), dueDate: daysAgoIso(-3), expenseCategory: "مشتريات بضائع", deliveryDays: 4, createdAtMs: baseMs + 3000 },
      { id: whRef("ent_1090"), accountId: whRef("acc_naqd_hilal"), accountName: "نقـد هلال", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "ف.ش.نقدي", payment: "cash", direction: "credit", amount: 17000, currency: "ريال", exchangeRate: 1, details: "فواحة عطرية خازن | 5 حبة", documentNumber: "", warehouseId: whRef("wh_3"), warehouseName: "مخازن بينون", invoiceContent: "items", entryNumber: 1090, deleted: false, entryDate: daysAgoIso(14), expenseCategory: "مشتريات بضائع", deliveryDays: 1, createdAtMs: baseMs + 4000 },
      { id: whRef("ent_1140"), accountId: whRef("acc_naqd_hilal"), accountName: "نقـد هلال", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "ف.ش.نقدي", payment: "cash", direction: "credit", amount: 3000, currency: "ريال", exchangeRate: 1, details: "توصيلة تايب سي 2 متر | 1 حبة\nبطارية جهاز كشف الذهب | 1 حبة", documentNumber: "1140", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "items", entryNumber: 1140, deleted: false, entryDate: daysAgoIso(6), expenseCategory: "مشتريات بضائع", deliveryDays: 2, createdAtMs: baseMs + 5000 },
      { id: whRef("ent_1218"), accountId: whRef("acc_naqd_hilal"), accountName: "نقـد هلال", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "ف.ش.نقدي", payment: "cash", direction: "credit", amount: 20000, currency: "ريال", exchangeRate: 1, details: "محلات بن عوضة\nمكينة خياطة كبير | 2 حبة", documentNumber: "", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "items", entryNumber: 1218, deleted: false, entryDate: daysAgoIso(3), expenseCategory: "شحن ونقل", deliveryDays: 2, createdAtMs: baseMs + 6000 },
      { id: whRef("ent_1225"), accountId: whRef("acc_shop_main"), accountName: "حساب المحل", counterpartAccountId: "", counterpartAccountName: "", kind: "voucher", typeLabel: "عليه (سند)", payment: "cash", direction: "debit", amount: 6500, currency: "ريال", exchangeRate: 1, details: "فاتورة كهرباء وصيانة مستودع", documentNumber: "1225", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "none", entryNumber: 1225, deleted: false, entryDate: daysAgoIso(4), expenseCategory: "صيانة ومرافق", createdAtMs: baseMs + 7000 },
      { id: whRef("ent_1230"), accountId: whRef("acc_emp_1"), accountName: "رواتب الموظفين", counterpartAccountId: "", counterpartAccountName: "", kind: "voucher", typeLabel: "عليه (سند)", payment: "cash", direction: "debit", amount: 12000, currency: "ريال", exchangeRate: 1, details: "دفعة رواتب شهرية", documentNumber: "1230", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "none", entryNumber: 1230, deleted: false, entryDate: daysAgoIso(2), expenseCategory: "رواتب وأجور", createdAtMs: baseMs + 8000 },
      { id: whRef("ent_1235"), accountId: whRef("acc_sales_1"), accountName: "المبيعات العامة", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "ف.ش.نقدي", payment: "cash", direction: "debit", amount: 24500, currency: "ريال", exchangeRate: 1, details: "مبيعات أجهزة وتجهيزات", documentNumber: "1235", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "items", entryNumber: 1235, deleted: false, entryDate: daysAgoIso(1), createdAtMs: baseMs + 9000 },
      { id: whRef("ent_1236"), accountId: whRef("acc_sales_1"), accountName: "المبيعات العامة", counterpartAccountId: "", counterpartAccountName: "", kind: "invoice", typeLabel: "ف.ش.نقدي", payment: "cash", direction: "debit", amount: 18500, currency: "ريال", exchangeRate: 1, details: "مبيعات الجملة اليومية", documentNumber: "1236", warehouseId: whRef("wh_1"), warehouseName: "المخزن الرئيسي", invoiceContent: "items", entryNumber: 1236, deleted: false, entryDate: daysAgoIso(0), createdAtMs: baseMs + 10000 },
    ];
    const insEnt = db.prepare(
      `INSERT INTO ledger_entries (id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name, kind, type_label, payment, direction, amount, currency, exchange_rate, details, document_number, warehouse_id, warehouse_name, invoice_content, entry_number, deleted, entry_date, due_date, expense_category, delivery_days, created_at_ms)
       VALUES (?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    );
    for (const e of starterLedger) {
      insEnt.run(
        e.id, workspaceId, e.accountId, e.accountName, e.kind, e.typeLabel, e.payment, e.direction, e.amount,
        e.currency, e.details, e.documentNumber, e.warehouseId, e.warehouseName, e.invoiceContent,
        e.entryNumber, e.entryDate, e.dueDate ?? null, e.expenseCategory ?? null, e.deliveryDays ?? null, e.createdAtMs,
      );
    }

    saveErpDataRows(db, workspaceId, createDefaultErpData());
    writeAudit(db, workspaceId, workspaceId, "workspaces", workspaceId, "seed", { starter: true });
  });
}

// Absent settings are a valid pre-onboarding workspace. Never interpret a
// damaged profile as permission to post against a different calendar.
function workspaceProfile(raw: unknown, projection = false): WorkspaceSettings["businessProfile"] {
  if (raw === null || raw === undefined) return undefined;
  try {
    const profile: unknown = JSON.parse(String(raw));
    validateBusinessProfile(profile);
    return profile;
  } catch {
    if (projection) return undefined;
    throw new SqliteValidationError("تعذّر التحقق من إعدادات المنطقة الزمنية للنشاط. راجع إعدادات النشاط قبل الترحيل.");
  }
}

function parseCatalogDictionaries(raw: unknown): WorkspaceSettings["catalogDictionaries"] {
  if (raw == null) return undefined;
  try {
    const parsed = JSON.parse(String(raw)) as { units?: unknown; classifications?: unknown };
    const units = Array.isArray(parsed?.units)
      ? parsed.units.map((u) => String(u ?? "").trim()).filter((u) => u.length > 0 && u.length <= 32)
      : [];
    const classifications = Array.isArray(parsed?.classifications)
      ? parsed.classifications.map((c) => String(c ?? "").trim()).filter((c) => c.length > 0 && c.length <= 80)
      : [];
    return { units: [...new Set(units)], classifications: [...new Set(classifications)] };
  } catch {
    return undefined;
  }
}

export function upsertCatalogDictionaryEntry(
  db: DatabaseSync,
  workspaceId: string,
  kind: "unit" | "classification",
  rawValue: string,
): { units: string[]; classifications: string[] } {
  ensureEmptyWorkspace(db, workspaceId);
  const value = String(rawValue ?? "").trim();
  const maxLen = kind === "unit" ? 32 : 80;
  if (!value || value.length > maxLen) {
    throw new SqliteValidationError(
      kind === "unit" ? "أدخل اسم وحدة صالحًا (حتى 32 حرفًا)." : "أدخل اسم تصنيف صالحًا (حتى 80 حرفًا).",
    );
  }
  return withTransaction(db, () => {
    const row = db.prepare("SELECT catalog_dictionaries_json FROM workspaces WHERE id = ?").get(workspaceId) as
      | { catalog_dictionaries_json?: string | null }
      | undefined;
    const current = parseCatalogDictionaries(row?.catalog_dictionaries_json) ?? { units: [], classifications: [] };
    const targetList = kind === "unit" ? current.units : current.classifications;
    if (!targetList.some((existing) => existing.toLowerCase() === value.toLowerCase())) {
      targetList.push(value);
    }
    const next = {
      units: [...new Set(current.units)],
      classifications: [...new Set(current.classifications)],
    };
    db.prepare("UPDATE workspaces SET catalog_dictionaries_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(next), nowIso(), workspaceId);
    writeAudit(db, workspaceId, workspaceId, "workspaces", workspaceId, `catalog-dictionary-${kind}`, { value });
    return next;
  });
}

function mapWorkspaceRow(r: Record<string, unknown>, projection = false): WorkspaceSettings {
  const businessProfile = workspaceProfile(r.business_profile_json, projection);
  const catalogDictionaries = parseCatalogDictionaries(r.catalog_dictionaries_json);
  return {
    id: String(r.id),
    ownerId: String(r.owner_id),
    companyName: String(r.company_name),
    defaultCurrency: String(r.default_currency ?? "ريال") as WorkspaceSettings["defaultCurrency"],
    whatsappProvider: r.whatsapp_provider === "external" ? "external" : "nasqo",
    whatsappInstantEnabled: Boolean(r.whatsapp_instant_enabled),
    whatsappPhone: String(r.whatsapp_phone ?? ""),
    ...(businessProfile ? { businessProfile } : {}),
    ...(r.user_preferences_json ? { userPreferences: JSON.parse(String(r.user_preferences_json)) } : {}),
    ...(r.reference_defaults_json ? { referenceDefaults: JSON.parse(String(r.reference_defaults_json)) } : {}),
    ...(r.cashier_settings_json ? { cashierSettings: JSON.parse(String(r.cashier_settings_json)) } : {}),
    ...(catalogDictionaries ? { catalogDictionaries } : {}),
    ...(r.closed_until_date ? { closedUntilDate: String(r.closed_until_date) } : {}),
  };
}

function mapAccountRow(r: Record<string, unknown>): AccountRecord {
  return {
    id: String(r.id),
    ownerId: String(r.workspace_id),
    ...(r.group_id !== null && r.group_id !== undefined ? { groupId: Number(r.group_id) } : {}),
    name: String(r.name),
    category: String(r.category) as AccountRecord["category"],
    phone: String(r.phone ?? ""),
    creditLimit: Number(r.credit_limit ?? 0),
    currency: String(r.currency ?? "ريال") as AccountRecord["currency"],
    isCashAccount: Boolean(r.is_cash_account),
    accountImage: (r.account_image === "2" || r.account_image === "3" ? r.account_image : "1"),
    sortOrder: Number(r.sort_order ?? 1),
    settlement: Boolean(r.settlement),
    documentNumberRequired: Boolean(r.document_number_required),
    messageMethod: r.message_method === "whatsapp" ? "whatsapp" : "sms",
    sendMode: (r.send_mode === "auto" || r.send_mode === "confirm" ? r.send_mode : "never"),
    note: String(r.note ?? ""),
    openingBalance: Number(r.opening_balance ?? 0),
    openingDirection: r.opening_direction === "credit" ? "credit" : "debit",
    codeNumber: Number(r.code_number ?? 1),
    ...(r.legacy_ref ? { legacyRef: String(r.legacy_ref) } : {}),
  };
}

function mapWarehouseRow(r: Record<string, unknown>): WarehouseRecord {
  return {
    id: String(r.id),
    ownerId: String(r.workspace_id),
    name: String(r.name),
    details: String(r.details ?? ""),
    isDefault: Boolean(r.is_default),
    codeNumber: Number(r.code_number ?? 1),
    ...(r.legacy_ref ? { legacyRef: String(r.legacy_ref) } : {}),
  };
}

// A client that round-trips the selected card can detect concurrent writes
// without a schema migration. Older card inputs retain their existing shape.
function inventoryRevision(r: Record<string, unknown>): string {
  return JSON.stringify([r.updated_at, r.warehouse_id, r.quantity, r.avg_cost, r.valuation_minor, r.quantity_unverified]);
}

function mapInventoryRow(r: Record<string, unknown>): InventoryItemRecord & { stockRevision: string } {
  const sp = r.selling_price === null || r.selling_price === undefined ? undefined : Number(r.selling_price);
  const mt = r.min_threshold === null || r.min_threshold === undefined ? undefined : Number(r.min_threshold);
  const c2 = r.count2 === null || r.count2 === undefined ? undefined : Number(r.count2);
  const sp2 = r.sprice2 === null || r.sprice2 === undefined ? undefined : Number(r.sprice2);
  const c3 = r.count3 === null || r.count3 === undefined ? undefined : Number(r.count3);
  const sp3 = r.sprice3 === null || r.sprice3 === undefined ? undefined : Number(r.sprice3);
  return {
    id: String(r.id),
    ownerId: String(r.workspace_id),
    name: String(r.name),
    ...(r.classification ? { classification: String(r.classification) } : {}),
    unit: String(r.unit ?? "حبة"),
    quantity: Number(r.quantity ?? 0),
    stockRevision: inventoryRevision(r),
    avgCost: Number(r.avg_cost ?? 0),
    defaultPurchasePrice: r.default_purchase_price_minor == null ? null : fromMinorUnits(Number(r.default_purchase_price_minor)),
    ...(r.catalog_reference_cost !== null && r.catalog_reference_cost !== undefined ? {catalogReferenceCost:Number(r.catalog_reference_cost)} : {}),
    ...(sp !== undefined && Number.isFinite(sp) && sp >= 0 ? { sellingPrice: sp } : {}),
    ...(mt !== undefined && Number.isFinite(mt) ? { minThreshold: mt } : {}),
    ...(r.sku ? { sku: String(r.sku) } : {}),
    ...(r.unit2 ? { unit2: String(r.unit2) } : {}),
    ...(c2 !== undefined && Number.isFinite(c2) && c2 > 0 ? { count2: c2 } : {}),
    ...(sp2 !== undefined && Number.isFinite(sp2) && sp2 >= 0 ? { sprice2: sp2 } : {}),
    ...(r.unit3 ? { unit3: String(r.unit3) } : {}),
    ...(c3 !== undefined && Number.isFinite(c3) && c3 > 0 ? { count3: c3 } : {}),
    ...(sp3 !== undefined && Number.isFinite(sp3) && sp3 >= 0 ? { sprice3: sp3 } : {}),
    ...(r.default_unit !== undefined && r.default_unit !== null ? { defaultUnit: Number(r.default_unit) } : {}),
    currencyCode: String(r.currency_code ?? "ريال"),
    isActive: r.bstate === undefined || r.bstate === null ? true : Number(r.bstate) !== 0,
    ...(r.expiry_date ? { expiryDate: String(r.expiry_date) } : {}),
    ...(r.legacy_id !== undefined && r.legacy_id !== null ? { legacyId: Number(r.legacy_id) } : {}),
    warehouseId: String(r.warehouse_id ?? ""),
    ...(r.catalog_source_item_id ? { catalogSourceItemId: String(r.catalog_source_item_id) } : {}),
    ...(!r.warehouse_id && Number(r.quantity ?? 0) === 0 && Number(r.avg_cost ?? 0) === 0 && !r.quantity_unverified
      ? { catalogOnly: true }
      : {}),
    ...(r.computed_quantity !== undefined ? { computedQuantity: Number(r.computed_quantity) } : {}),
    ...(r.quantity_unverified ? { quantityUnverified: true } : {}),
    ...(r.legacy_stock_pending === 1 ? { legacyStockPending: true } : {}),
    ...(r.legacy_ref ? { legacyRef: String(r.legacy_ref) } : {}),
  };
}

export function mapLedgerRow(r: Record<string, unknown>): LedgerEntryRecord {
  return {
    id: String(r.id),
    ownerId: String(r.workspace_id),
    accountId: String(r.account_id),
    accountName: String(r.account_name),
    counterpartAccountId: String(r.counterpart_account_id ?? ""),
    counterpartAccountName: String(r.counterpart_account_name ?? ""),
    ...(r.cashbox_id !== null && r.cashbox_id !== undefined ? { cashboxId: Number(r.cashbox_id) } : {}),
    kind: String(r.kind) as LedgerEntryRecord["kind"],
    typeLabel: String(r.type_label),
    payment: String(r.payment) as LedgerEntryRecord["payment"],
    direction: r.direction === "credit" ? "credit" : "debit",
    amount: Number(r.amount ?? 0),
    ...(r.raw_dain !== null && r.raw_dain !== undefined ? { rawDain: Number(r.raw_dain) } : {}),
    ...(r.raw_madin !== null && r.raw_madin !== undefined ? { rawMadin: Number(r.raw_madin) } : {}),
    ...(r.settled_on_receipt ? { settledOnReceipt: true } : {}),
    currency: ((r.currency == null ? "" : String(r.currency).trim()) || "عملة غير معرّفة") as LedgerEntryRecord["currency"],
    exchangeRate: Number(r.exchange_rate ?? 1),
    ...(r.legacy_currency_id !== null && r.legacy_currency_id !== undefined ? { legacyCurrencyId: Number(r.legacy_currency_id) } : {}),
    ...(r.source_exchange_rate !== null && r.source_exchange_rate !== undefined ? { sourceExchangeRate: Number(r.source_exchange_rate) } : {}),
    ...(Number(r.tax_amount ?? 0) !== 0 ? { taxAmount: Number(r.tax_amount) } : {}),
    ...(Number(r.discount ?? 0) !== 0 ? { discount: Number(r.discount) } : {}),
    details: String(r.details ?? ""),
    documentNumber: String(r.document_number ?? ""),
    ...(r.original_invoice_id ? { originalInvoiceId: String(r.original_invoice_id) } : {}),
    warehouseId: String(r.warehouse_id ?? ""),
    warehouseName: String(r.warehouse_name ?? ""),
    invoiceContent: (r.invoice_content === "items" || r.invoice_content === "free" ? r.invoice_content : "none"),
    entryNumber: Number(r.entry_number ?? 1),
    deleted: Boolean(r.deleted),
    entryDate: String(r.entry_date ?? ""),
    ...(r.due_date ? { dueDate: String(r.due_date) } : {}),
    ...(r.expense_category ? { expenseCategory: String(r.expense_category) } : {}),
    ...(r.delivery_days !== null && r.delivery_days !== undefined ? { deliveryDays: Number(r.delivery_days) } : {}),
    ...(r.source_origin ? { sourceOrigin: String(r.source_origin) as LedgerEntryRecord["sourceOrigin"] } : {}),
    ...(r.posting_status ? { postingStatus: String(r.posting_status) as LedgerEntryRecord["postingStatus"] } : {}),
    ...(r.idempotency_key ? { idempotencyKey: String(r.idempotency_key) } : {}),
    ...(r.reversed_entry_id ? { reversedEntryId: String(r.reversed_entry_id) } : {}),
    ...(r.reversal_entry_id ? { reversalEntryId: String(r.reversal_entry_id) } : {}),
    ...(Number(r.paid_amount ?? 0) > 0 ? { paidAmount: roundMoney(Number(r.paid_amount)) } : {}),
    ...(r.doc_type !== null && r.doc_type !== undefined ? { docType: Number(r.doc_type) } : {}),
    ...(r.line_count !== undefined && Number(r.line_count) > 0 ? { lineCount: Number(r.line_count) } : {}),
    createdAtMs: Number(r.created_at_ms ?? Date.now()),
    ...(r.legacy_ref ? { legacyRef: String(r.legacy_ref) } : {}),
  };
}

// Keep single-document reads and idempotent retries identical to a workspace reload.
function mappedDocument(db: DatabaseSync, row: Record<string, unknown>, projections?: ReturnType<typeof readStatementPostings>) {
  const entry = mapLedgerRow(row);
  const reports = projections ?? readStatementPostings(db, entry.ownerId, entry.id);
  const posting = reports.documents.get(entry.id);
  if (posting) entry.statementPosting = posting;
  return entry;
}

export function getDbStats(db: DatabaseSync, workspaceId: string) {
  const filePath = cachedDbPath || resolveSqliteDbPath();
  let fileSizeBytes = 0;
  if (filePath !== ":memory:" && fs.existsSync(filePath)) {
    fileSizeBytes = fs.statSync(filePath).size;
  }
  const accountsCount = Number((db.prepare("SELECT COUNT(*) AS c FROM accounts WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const ledgerCount = Number((db.prepare("SELECT COUNT(*) AS c FROM ledger_entries WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const invoiceLinesCount = Number((db.prepare("SELECT COUNT(*) AS c FROM invoice_lines WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const warehousesCount = Number((db.prepare("SELECT COUNT(*) AS c FROM warehouses WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const inventoryCount = Number((db.prepare("SELECT COUNT(*) AS c FROM inventory_items WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const archivedCount = Number((db.prepare("SELECT COUNT(*) AS c FROM archived_documents WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const transfersCount = Number((db.prepare("SELECT COUNT(*) AS c FROM stock_transfers WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const offersCount = Number((db.prepare("SELECT COUNT(*) AS c FROM price_offers WHERE workspace_id = ?").get(workspaceId) as { c: number }).c);
  const imports = db.prepare("SELECT id, source_name, source_format, source_sha256, tables_count, total_rows, imported_at, notes_json FROM legacy_imports WHERE workspace_id = ? ORDER BY imported_at DESC").all(workspaceId) as Record<string, unknown>[];

  return {
    engine: "SQLite (node:sqlite WAL)",
    dbName: filePath === ":memory:" ? ":memory:" : path.relative(process.cwd(), filePath).replace(/\\/g, "/"),
    schemaVersion: SQLITE_SCHEMA_VERSION,
    tablesCount: UNIFIED_SQLITE_TABLES.length,
    fileSizeBytes,
    accountsCount,
    ledgerCount,
    invoiceLinesCount,
    warehousesCount,
    inventoryCount,
    archivedCount,
    transfersCount,
    offersCount,
    erpModulesSaved: true,
    lastSyncedAt: new Date().toISOString(),
    imports: imports.map((imp) => ({
      id: String(imp.id),
      sourceName: String(imp.source_name),
      sourceFormat: String(imp.source_format),
      sourceSha256: String(imp.source_sha256),
      tablesCount: Number(imp.tables_count ?? 0),
      totalRows: Number(imp.total_rows ?? 0),
      importedAt: String(imp.imported_at),
      notes: JSON.parse(String(imp.notes_json ?? "{}")),
    })),
  };
}

export function getFullWorkspaceBundle(db: DatabaseSync, workspaceId: string, readOnly = false) {
  if (!readOnly) ensureEmptyWorkspace(db, workspaceId);
  const wsRow = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(workspaceId) as Record<string, unknown>;
  if (!wsRow) throw new SqliteValidationError("مساحة العمل غير متاحة.", 404);
  const groupRows = db
    .prepare(
      `SELECT id, name, category, currency_code, has_bill, is_employee, sort_order, legacy_id
       FROM account_groups
       WHERE workspace_id = ?
       ORDER BY COALESCE(legacy_id, sort_order, id) ASC`,
    )
    .all(workspaceId) as Record<string, unknown>[];
  const accountRows = db
    .prepare("SELECT * FROM accounts WHERE workspace_id = ? ORDER BY sort_order ASC, code_number ASC")
    .all(workspaceId) as Record<string, unknown>[];
  const warehouseRows = db
    .prepare("SELECT * FROM warehouses WHERE workspace_id = ? ORDER BY code_number ASC")
    .all(workspaceId) as Record<string, unknown>[];
  const inventoryRows = db
    .prepare("SELECT * FROM inventory_items WHERE workspace_id = ? ORDER BY name ASC")
    .all(workspaceId) as Record<string, unknown>[];
  const computedQtyByItem = new Map<string, number>();
  for (const row of db
    .prepare(
      `SELECT il.inventory_item_id AS item_id,
              SUM(CASE
                WHEN le.doc_type IN (3, 9, 4) OR (le.doc_type IS NULL AND ((le.kind = 'invoice' AND le.direction = 'credit') OR (le.kind = 'return' AND le.direction = 'credit')))
                  THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                WHEN le.doc_type IN (2, 7, 5) OR (le.doc_type IS NULL AND ((le.kind = 'invoice' AND le.direction = 'debit') OR (le.kind = 'return' AND le.direction = 'debit')))
                  THEN -(il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0
              END) AS net_qty
       FROM invoice_lines il
       JOIN ledger_entries le ON le.id = il.entry_id
       LEFT JOIN inventory_items ii ON ii.id = il.inventory_item_id
       WHERE le.workspace_id = ? AND le.deleted = 0 AND le.posting_status != 'draft' AND il.inventory_item_id IS NOT NULL AND il.line_kind = 'item'
         AND il.inventory_item_id IN (SELECT id FROM inventory_items WHERE workspace_id = ? AND quantity_unverified = 1)
       GROUP BY il.inventory_item_id`,
    )
    .all(workspaceId, workspaceId) as { item_id: string; net_qty: number }[]) {
    computedQtyByItem.set(row.item_id, Number(row.net_qty ?? 0));
  }
  const reports = readStatementPostings(db, workspaceId);
  const lineCountByEntry = new Map<string, number>();
  for (const row of db.prepare("SELECT entry_id, COUNT(*) AS cnt FROM invoice_lines WHERE workspace_id = ? GROUP BY entry_id").all(workspaceId) as { entry_id: string; cnt: number }[]) {
    lineCountByEntry.set(row.entry_id, Number(row.cnt));
  }
  const ledgerRows = db
    .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? ORDER BY created_at_ms ASC, entry_number ASC")
    .all(workspaceId) as Record<string, unknown>[];
  const cashboxRows = db
    .prepare("SELECT id, name, details, currency_code, state, box_type, sort_order, legacy_id, account_id FROM cashboxes WHERE workspace_id = ? ORDER BY sort_order ASC, id ASC")
    .all(workspaceId) as Record<string, unknown>[];
  let currencyRows = db
    .prepare("SELECT id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id FROM currencies WHERE workspace_id = ? ORDER BY id ASC")
    .all(workspaceId) as Record<string, unknown>[];
  if (currencyRows.length === 0 && !readOnly) {
    db.prepare(
      `INSERT INTO currencies (workspace_id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id)
       VALUES (?, 'ريال', 'ريال', '_', 1, 1, '', 1)`,
    ).run(workspaceId);
    currencyRows = db
      .prepare("SELECT id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id FROM currencies WHERE workspace_id = ? ORDER BY id ASC")
      .all(workspaceId) as Record<string, unknown>[];
  }
  const backupRows = db
    .prepare("SELECT id, name, exported_at_iso FROM backups WHERE workspace_id = ? ORDER BY created_at DESC")
    .all(workspaceId) as Record<string, unknown>[];

  const currencies: CurrencyRecord[] = currencyRows.map((c) => ({
    id: Number(c.id),
    code: String(c.code || c.name || "ريال"),
    name: String(c.name || c.code || "ريال"),
    symbol: String(c.symbol ?? "_"),
    ratePrimary: Number(c.rate_primary ?? 1) || 1,
    rateSecondary: Number(c.rate_secondary ?? 1) || 1,
    nameSecondary: String(c.name_secondary ?? ""),
    ...(c.legacy_id !== null && c.legacy_id !== undefined ? { legacyId: Number(c.legacy_id) } : {}),
  }));

  const accountGroups: AccountGroupRecord[] = groupRows.map((g) => ({
    id: Number(g.id),
    name: String(g.name ?? ""),
    category: String(g.category ?? "shop") as AccountCategory,
    currencyCode: String(g.currency_code ?? "ريال") as CurrencyCode,
    hasBill: Boolean(g.has_bill),
    isEmployee: Boolean(g.is_employee),
    sortOrder: Number(g.sort_order ?? 0),
    ...(g.legacy_id !== null && g.legacy_id !== undefined ? { legacyId: Number(g.legacy_id) } : {}),
  }));

  const cashboxes: CashboxRecord[] = cashboxRows.map((c) => ({
    id: Number(c.id),
    name: String(c.name ?? ""),
    details: String(c.details ?? ""),
    currencyCode: String(c.currency_code ?? "ريال") as CurrencyCode,
    state: Number(c.state ?? 1),
    boxType: Number(c.box_type ?? 1),
    sortOrder: Number(c.sort_order ?? 0),
    isActive: Number(c.state ?? 1) === 1,
    ...(c.account_id ? {accountId:String(c.account_id)} : {}),
    ...(c.legacy_id !== null && c.legacy_id !== undefined ? { legacyId: Number(c.legacy_id) } : {}),
  }));

  return {
    workspace: mapWorkspaceRow(wsRow, true),
    currencies,
    accountGroups,
    accounts: accountRows.map(row => {
      const account = mapAccountRow(row);
      const counts = reports.counts.get(account.id);
      if (counts) account.stockCountVariances = counts;
      return account;
    }),
    cashboxes,
    warehouses: warehouseRows.map(mapWarehouseRow),
    inventory: inventoryRows.map((r) =>
      mapInventoryRow({
        ...r,
        ...(r.quantity_unverified && computedQtyByItem.has(String(r.id))
          ? { computed_quantity: computedQtyByItem.get(String(r.id)) }
          : {}),
      }),
    ),
    ledger: ledgerRows.map(r => mappedDocument(db, { ...r, line_count: lineCountByEntry.get(String(r.id)) ?? 0 }, reports)),
    erpData: loadErpDataRows(db, workspaceId),
    backups: backupRows.map((b) => ({
      id: String(b.id),
      name: String(b.name),
      exportedAtIso: String(b.exported_at_iso),
    })),
    stats: getDbStats(db, workspaceId),
  };
}

export function upsertCurrencyRow(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    id?: number;
    name: string;
    symbol?: string;
    ratePrimary?: number;
    rateSecondary?: number;
    nameSecondary?: string;
  },
): CurrencyRecord {
  ensureEmptyWorkspace(db, workspaceId);
  if (Object.keys(input).some(key => !["id", "name", "symbol", "ratePrimary", "rateSecondary", "nameSecondary"].includes(key)) ||
      (input.id !== undefined && (!Number.isSafeInteger(input.id) || input.id <= 0))) throw new SqliteValidationError("حقول العملة غير صالحة.");
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 32) {
    throw new SqliteValidationError("اسم العملة مطلوب.");
  }
  const symbol = String(input.symbol ?? "_").trim() || "_";
  const nameSecondary = String(input.nameSecondary ?? "").trim();
  if (symbol.length > 16 || nameSecondary.length > 32) throw new SqliteValidationError("اختصار العملة أو تجزئتها أطول من المسموح.");
  const ratePrimary = financialField(input.ratePrimary ?? 1, "سعر البيع للعملة غير صالح.");
  const rateSecondary = financialField(input.rateSecondary ?? 1, "سعر الشراء للعملة غير صالح.");
  if (!Number.isFinite(ratePrimary) || ratePrimary <= 0 || !Number.isFinite(rateSecondary) || rateSecondary <= 0) {
    throw new SqliteValidationError("سعر البيع وسعر الشراء للعملة يجب أن يكونا أكبر من صفر.");
  }

  let targetId = typeof input.id === "number" && Number.isFinite(input.id) ? input.id : 0;
  if (targetId > 0) {
    const existing = db
      .prepare("SELECT id, name FROM currencies WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, targetId) as { id: number; name: string } | undefined;
    if (!existing) {
      throw new SqliteValidationError("العملة المحددة غير موجودة.");
    }
    if (existing.name !== name) throw new SqliteValidationError("اسم العملة هوية مالية لا يتغير.");
    const dup = db
      .prepare("SELECT id FROM currencies WHERE workspace_id = ? AND name = ? AND id <> ?")
      .get(workspaceId, name, targetId) as { id: number } | undefined;
    if (dup) {
      throw new SqliteValidationError(`العملة «${name}» مضافة مسبقًا.`);
    }
    db.prepare(
      `UPDATE currencies
       SET code = ?, name = ?, symbol = ?, rate_primary = ?, rate_secondary = ?, name_secondary = ?
       WHERE workspace_id = ? AND id = ?`,
    ).run(name, name, symbol, ratePrimary, rateSecondary, nameSecondary, workspaceId, targetId);
    writeAudit(db, workspaceId, workspaceId, "currencies", String(targetId), "update", { name, ratePrimary, rateSecondary });
  } else {
    const dup = db
      .prepare("SELECT id FROM currencies WHERE workspace_id = ? AND name = ?")
      .get(workspaceId, name) as { id: number } | undefined;
    if (dup) {
      throw new SqliteValidationError(`العملة «${name}» مضافة مسبقًا.`);
    }
    const res = db
      .prepare(
        `INSERT INTO currencies (workspace_id, code, name, symbol, rate_primary, rate_secondary, name_secondary)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(workspaceId, name, name, symbol, ratePrimary, rateSecondary, nameSecondary);
    targetId = Number(res.lastInsertRowid);
    writeAudit(db, workspaceId, workspaceId, "currencies", String(targetId), "insert", { name, ratePrimary, rateSecondary });
  }

  const row = db
    .prepare("SELECT id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id FROM currencies WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, targetId) as Record<string, unknown>;
  return {
    id: Number(row.id),
    code: String(row.code || row.name || "ريال"),
    name: String(row.name || row.code || "ريال"),
    symbol: String(row.symbol ?? "_"),
    ratePrimary: Number(row.rate_primary ?? 1) || 1,
    rateSecondary: Number(row.rate_secondary ?? 1) || 1,
    nameSecondary: String(row.name_secondary ?? ""),
    ...(row.legacy_id !== null && row.legacy_id !== undefined ? { legacyId: Number(row.legacy_id) } : {}),
  };
}

export function deleteCurrencyRow(db: DatabaseSync, workspaceId: string, currencyId: number): void {
  return withTransaction(db, () => {
    const existing = db
      .prepare("SELECT id, name, code FROM currencies WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, currencyId) as { id: number; name: string; code: string } | undefined;
    if (!existing) {
      throw new SqliteValidationError("العملة غير موجودة في قاعدة البيانات.");
    }
    const totalCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM currencies WHERE workspace_id = ?").get(workspaceId) as { c: number }).c,
    );
    if (totalCount <= 1) {
      throw new SqliteValidationError("لا يمكن حذف العملة الافتراضية الوحيدة في النظام.");
    }
    const workspace = db.prepare("SELECT default_currency FROM workspaces WHERE id = ?").get(workspaceId);
    for (const currency of new Set([existing.name, existing.code])) {
      if (workspace?.default_currency === currency) throw new SqliteValidationError("لا يمكن حذف العملة الافتراضية.");
      assertMasterNotReferenced(db, workspaceId, currency, ["currency", "currencyCode", "defaultCurrency"]);
      const references = [
        ["accounts", "currency"], ["account_groups", "currency_code"], ["cashboxes", "currency_code"],
        ["inventory_items", "currency_code"], ["ledger_entries", "currency"], ["journal_entries", "currency"],
        ["price_offers", "currency"], ["archived_documents", "currency_name"],
      ];
      if (references.some(([table, column]) => db.prepare(`SELECT 1 FROM ${table} WHERE workspace_id = ? AND ${column} = ? LIMIT 1`).get(workspaceId, currency))) {
        throw new SqliteValidationError("العملة مرتبطة بسجلات أو مستندات محفوظة ولا يمكن حذفها.");
      }
    }
    db.prepare("DELETE FROM currencies WHERE workspace_id = ? AND id = ?").run(workspaceId, currencyId);
    writeAudit(db, workspaceId, workspaceId, "currencies", String(currencyId), "delete", { name: existing.name });
  });
}

export function saveWorkspaceSettingsRow(
  db: DatabaseSync,
  workspaceId: string,
  updates: Partial<WorkspaceSettings>,
): WorkspaceSettings {
  ensureEmptyWorkspace(db, workspaceId);
  const current = mapWorkspaceRow(db.prepare("SELECT * FROM workspaces WHERE id = ?").get(workspaceId) as Record<string, unknown>);
  const businessProfile = updates.businessProfile ?? current.businessProfile;
  const userPreferences = updates.userPreferences ?? current.userPreferences;
  try {
    if (updates.businessProfile !== undefined) {
      validateBusinessProfile(updates.businessProfile);
      if (!current.businessProfile || updates.businessProfile.completedAt !== current.businessProfile.completedAt) throw new Error("إكمال التهيئة من المعالج أولًا.");
    }
    if (updates.userPreferences !== undefined) validatePreferenceReferences(updates.userPreferences,
      db.prepare("SELECT name FROM currencies WHERE workspace_id=?").all(workspaceId).map(r => String(r.name)),
      db.prepare("SELECT id FROM warehouses WHERE workspace_id=?").all(workspaceId) as {id:string}[],
      db.prepare("SELECT id,currency_code AS currencyCode,state FROM cashboxes WHERE workspace_id=?").all(workspaceId) as {id:number,currencyCode:string,state:number}[]);
  } catch (e) { throw new SqliteValidationError((e as Error).message); }
  const references = updates.referenceDefaults ?? current.referenceDefaults;
  if (updates.referenceDefaults !== undefined) {
    try { validateReferenceDefaultsShape(updates.referenceDefaults); } catch (e) { throw new SqliteValidationError((e as Error).message); }
    const r = updates.referenceDefaults;
    const record = (table: string, id: string | number) => db.prepare(`SELECT * FROM ${table} WHERE workspace_id = ? AND id = ?`).get(workspaceId, id);
    const box = (id: number, currency: unknown) => db.prepare("SELECT id FROM cashboxes WHERE workspace_id = ? AND id = ? AND currency_code = ? AND state = 1").get(workspaceId,id,String(currency));
    const account = r.accountId ? record("accounts",r.accountId) : undefined;
    if ((r.warehouseId && !record("warehouses",r.warehouseId)) || (r.accountId && (!account || account.is_cash_account || account.currency !== (updates.defaultCurrency ?? current.defaultCurrency))) ||
        Object.entries(r.systemCashboxes).some(([currency,id]) => !db.prepare("SELECT id FROM currencies WHERE workspace_id = ? AND name = ?").get(workspaceId,currency) || !box(id,currency)) ||
        Object.entries(r.accountCashboxes).some(([id,b]) => { const a=record("accounts",id); return !a || !box(b,a.currency); }) ||
        Object.entries(r.groupCashboxes).some(([id,b]) => { const g=record("account_groups",id); return !g || !box(b,g.currency_code); })) throw new SqliteValidationError("راجع مراجع المستندات والصناديق وعملاتها.");
  }
  const cashier = updates.cashierSettings ?? current.cashierSettings;
  if (updates.cashierSettings !== undefined) {
    const c = updates.cashierSettings;
    if (!c || Object.keys(c).sort().join() !== "accountId,cashboxId,currency,quickItemIds,warehouseId" ||
        typeof c.warehouseId !== "string" || typeof c.accountId !== "string" || typeof c.currency !== "string" ||
        !Array.isArray(c.quickItemIds) || c.quickItemIds.length > 20000 || new Set(c.quickItemIds).size !== c.quickItemIds.length ||
        c.quickItemIds.some(id => typeof id !== "string") || (c.cashboxId !== null && !Number.isSafeInteger(c.cashboxId))) throw new SqliteValidationError("إعدادات الكاشير غير صالحة.");
    const exists = (table: string, id: string | number) => db.prepare(`SELECT id FROM ${table} WHERE workspace_id = ? AND id = ?`).get(workspaceId, id);
    if ((c.warehouseId && !exists("warehouses", c.warehouseId)) || (c.accountId && !db.prepare("SELECT id FROM accounts WHERE workspace_id = ? AND id = ? AND currency = ? AND is_cash_account = 0").get(workspaceId,c.accountId,c.currency)) ||
        (c.cashboxId !== null && !db.prepare("SELECT id FROM cashboxes WHERE workspace_id = ? AND id = ? AND currency_code = ? AND state = 1").get(workspaceId,c.cashboxId,c.currency)) ||
        !db.prepare("SELECT id FROM currencies WHERE workspace_id = ? AND name = ?").get(workspaceId,c.currency) || c.quickItemIds.some(id => !exists("inventory_items",id))) throw new SqliteValidationError("راجع مراجع الكاشير والعملة والأصناف المتاحة.");
  }
  const clean = sanitizeWorkspacePayload({ ...current, ...updates, ownerId: workspaceId });
  const rawClosedUntil = updates.closedUntilDate === undefined ? current.closedUntilDate : updates.closedUntilDate;
  const closedUntilDate = validatedFiscalCutoff(rawClosedUntil === "" ? null : rawClosedUntil);
  const now = nowIso();
  db.prepare(
    `UPDATE workspaces
     SET company_name = ?, default_currency = ?, whatsapp_provider = ?, whatsapp_instant_enabled = ?, whatsapp_phone = ?, closed_until_date = ?, cashier_settings_json = ?, reference_defaults_json = ?, business_profile_json = ?, user_preferences_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    clean.companyName,
    clean.defaultCurrency,
    clean.whatsappProvider,
    clean.whatsappInstantEnabled ? 1 : 0,
    clean.whatsappPhone,
    closedUntilDate,
    cashier ? JSON.stringify(cashier) : null,
    references ? JSON.stringify(references) : null,
    businessProfile ? JSON.stringify(businessProfile) : null,
    userPreferences ? JSON.stringify(userPreferences) : null,
    now,
    workspaceId,
  );
  writeAudit(db, workspaceId, workspaceId, "workspaces", workspaceId, "update", { ...clean, closedUntilDate });
  return {
    id: workspaceId,
    ownerId: workspaceId,
    companyName: clean.companyName,
    defaultCurrency: clean.defaultCurrency,
    whatsappProvider: clean.whatsappProvider,
    whatsappInstantEnabled: clean.whatsappInstantEnabled,
    whatsappPhone: clean.whatsappPhone,
    ...(cashier ? { cashierSettings: cashier } : {}),
    ...(references ? { referenceDefaults: references } : {}),
    ...(businessProfile ? { businessProfile } : {}),
    ...(userPreferences ? { userPreferences } : {}),
    ...(current.catalogDictionaries ? { catalogDictionaries: current.catalogDictionaries } : {}),
    ...(closedUntilDate ? { closedUntilDate } : {}),
  };
}

// Stored cutoffs are calendar days, never instants. An absent legacy column
// or SQL NULL represents an unset lock. Corrupt strings must not unlock it.
export function validatedFiscalCutoff(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || parseNormalizedDate(value).iso !== value) {
    throw new SqliteValidationError("تاريخ إقفال الفترة المالية يجب أن يكون بصيغة YYYY-MM-DD.");
  }
  return value;
}

export function setWorkspaceClosedUntilDate(
  db: DatabaseSync,
  workspaceId: string,
  closedUntilDate: string | null,
): WorkspaceSettings {
  return saveWorkspaceSettingsRow(db, workspaceId, { closedUntilDate: closedUntilDate ?? "" });
}

export function workspaceBusinessDate(db: DatabaseSync, workspaceId: string, instant?: Date): string {
  const row = db.prepare("SELECT business_profile_json FROM workspaces WHERE id = ?")
    .get(workspaceId) as { business_profile_json?: string | null } | undefined;
  return businessToday(workspaceProfile(row?.business_profile_json)?.timezone, instant);
}

export function assertNotInClosedPeriod(db: DatabaseSync, workspaceId: string, entryDate: string): void {
  const row = db
    .prepare("SELECT closed_until_date, business_profile_json FROM workspaces WHERE id = ?")
    .get(workspaceId) as { closed_until_date?: string | null; business_profile_json?: string | null } | undefined;
  if (!row) throw new SqliteValidationError("تعذّر التحقق من الفترة المالية للمنشأة.");
  workspaceProfile(row.business_profile_json);
  const closedUntil = validatedFiscalCutoff(row.closed_until_date);
  const normalizedDate = parseNormalizedDate(entryDate).iso;
  if (!normalizedDate) {
    throw new SqliteValidationError("يلزم تاريخ ميلادي صالح للتحقق من الفترة المالية المغلقة.");
  }
  if (closedUntil && normalizedDate <= closedUntil) {
    throw new SqliteValidationError(
      `لا يمكن الترحيل أو التسجيل في فترة مالية مغلقة (الفترة مغلقة حتى ${closedUntil}، وتاريخ المستند ${normalizedDate}).`,
    );
  }
}

function isFinancialPostingKind(kind: string): boolean {
  return kind !== "quote" && kind !== "order";
}

function isBookCurrency(db: DatabaseSync, workspace: string, currency: string) {
  return db.prepare('SELECT default_currency FROM workspaces WHERE id=?').get(workspace)?.default_currency === currency;
}

function requirePostingRate(db: DatabaseSync, workspace: string, currency: string, rate: unknown) {
  if (rate === undefined && !isBookCurrency(db, workspace, currency)) {
    throw new SqliteValidationError('أدخل سعر صرف العملة الأجنبية مقابل العملة الأساسية لهذه الحركة.');
  }
}

export function upsertAccountRow(
  db: DatabaseSync,
  workspaceId: string,
  input: Partial<AccountRecord> & { name: string },
  existingId?: string,
): AccountRecord {
  ensureEmptyWorkspace(db, workspaceId);
  const id = existingId || makeId("acc");
  const clean = sanitizeAccountPayload({ ...input,
    openingBalance: optionalNonNegativeFinancialField(input.openingBalance, "الرصيد الافتتاحي", 2) ?? 0,
    creditLimit: optionalNonNegativeFinancialField(input.creditLimit, "حد الائتمان", 2) ?? 0,
    ownerId: workspaceId });
  const now = nowIso();
  const existing = existingId
    ? (db.prepare("SELECT code_number, group_id, system_posting_role FROM accounts WHERE workspace_id = ? AND id = ?").get(workspaceId, id) as { code_number: number; group_id: number | null; system_posting_role: string | null } | undefined)
    : undefined;

  if (existing?.system_posting_role) throw new SqliteValidationError('حساب الترحيل النظامي غير قابل للتعديل المباشر.');
  if(existingId&&!existing)throw new SqliteValidationError('الحساب غير موجود.');
  if(input.groupId!=null&&!db.prepare('SELECT id FROM account_groups WHERE workspace_id=? AND id=? AND category=? AND currency_code=?').get(workspaceId,input.groupId,clean.category,clean.currency))throw new SqliteValidationError('مجموعة الحساب لا تطابق التصنيف أو العملة.');
  if(existing&&db.prepare('SELECT 1 FROM accounts WHERE id=? AND workspace_id=? AND currency<>?').get(id,workspaceId,clean.currency))throw new SqliteValidationError('عملة الحساب هوية مالية لا تتغير.');
  let resolvedGroupId: number | null =
    typeof input.groupId === "number" && Number.isFinite(input.groupId) ? input.groupId : (existing?.group_id ?? null);
  if (!resolvedGroupId) {
    const grp = db
      .prepare("SELECT id FROM account_groups WHERE workspace_id = ? AND category = ? ORDER BY COALESCE(legacy_id, id) ASC LIMIT 1")
      .get(workspaceId, clean.category) as { id: number } | undefined;
    if (grp) resolvedGroupId = grp.id;
  }

  if (existing) {
    db.prepare(
      `UPDATE accounts
       SET name = ?, group_id = ?, category = ?, phone = ?, credit_limit = ?, currency = ?, is_cash_account = ?, account_image = ?,
           sort_order = ?, settlement = ?, document_number_required = ?, message_method = ?, send_mode = ?,
           note = ?, opening_balance = ?, opening_direction = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
    ).run(
      clean.name, resolvedGroupId, clean.category, clean.phone, clean.creditLimit, clean.currency, clean.isCashAccount ? 1 : 0,
      clean.accountImage, clean.sortOrder, clean.settlement ? 1 : 0, clean.documentNumberRequired ? 1 : 0,
      clean.messageMethod, clean.sendMode, clean.note, clean.openingBalance, clean.openingDirection, now, workspaceId, id,
    );
    writeAudit(db, workspaceId, workspaceId, "accounts", id, "update", { name: clean.name });
  } else {
    db.prepare(
      `INSERT INTO accounts (id, workspace_id, group_id, code_number, name, category, phone, credit_limit, currency, is_cash_account, account_image, sort_order, settlement, document_number_required, message_method, send_mode, note, opening_balance, opening_direction, legacy_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, workspaceId, resolvedGroupId, clean.codeNumber, clean.name, clean.category, clean.phone, clean.creditLimit, clean.currency,
      clean.isCashAccount ? 1 : 0, clean.accountImage, clean.sortOrder, clean.settlement ? 1 : 0,
      clean.documentNumberRequired ? 1 : 0, clean.messageMethod, clean.sendMode, clean.note, clean.openingBalance,
      clean.openingDirection, clean.legacyRef ?? null, now, now,
    );
    writeAudit(db, workspaceId, workspaceId, "accounts", id, "insert", { name: clean.name });
  }
  const row = db.prepare("SELECT * FROM accounts WHERE workspace_id = ? AND id = ?").get(workspaceId, id) as Record<string, unknown>;
  return mapAccountRow(row);
}

export function upsertAccountGroupRow(
  db: DatabaseSync,
  workspaceId: string,
  input: { id?: number; name: string; category?: AccountCategory; currencyCode?: CurrencyCode; sortOrder?: number },
): AccountGroupRecord {
  ensureEmptyWorkspace(db, workspaceId);
  const name = String(input.name || "").trim().slice(0, 80);
  if (!name) throw new Error("اسم الصندوق / المجموعة مطلوب.");
  const category = (input.category || "shop") as AccountCategory;
  const currencyCode = (input.currencyCode || "ريال") as CurrencyCode;
  const sortOrder = Number(input.sortOrder ?? 0) || 0;

  if(!['purchases','sales','clients','employees','transfers','shop'].includes(category)||!Number.isSafeInteger(sortOrder)||sortOrder<0||!db.prepare('SELECT 1 FROM currencies WHERE workspace_id=? AND name=?').get(workspaceId,currencyCode))throw new SqliteValidationError('تصنيف المجموعة أو عملتها غير صالح.');
  if(db.prepare('SELECT 1 FROM account_groups WHERE workspace_id=? AND name=? AND id<>?').get(workspaceId,name,input.id??0))throw new SqliteValidationError('اسم المجموعة مستخدم.');
  if(input.id){const old=db.prepare('SELECT category,currency_code FROM account_groups WHERE workspace_id=? AND id=?').get(workspaceId,input.id);if(!old)throw new SqliteValidationError('المجموعة غير موجودة.');if(old.category!==category||old.currency_code!==currencyCode)throw new SqliteValidationError('تصنيف المجموعة وعملتها لا يتغيران بعد إنشائها.');}
  let rowId = input.id;
  if (rowId) {
    db.prepare(
      `UPDATE account_groups SET name = ?, category = ?, currency_code = ?, sort_order = ?
       WHERE workspace_id = ? AND id = ?`,
    ).run(name, category, currencyCode, sortOrder, workspaceId, rowId);
    writeAudit(db, workspaceId, workspaceId, "account_groups", String(rowId), "update", { name });
  } else {
    const maxLegacy = Number(
      ((db.prepare("SELECT COALESCE(MAX(legacy_id), 12) AS m FROM account_groups WHERE workspace_id = ?").get(workspaceId) as { m: number })?.m ?? 12),
    );
    const res = db
      .prepare(
        `INSERT INTO account_groups (workspace_id, name, category, currency_code, sort_order, legacy_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(workspaceId, name, category, currencyCode, sortOrder || maxLegacy + 1, maxLegacy + 1);
    rowId = Number(res.lastInsertRowid);
    writeAudit(db, workspaceId, workspaceId, "account_groups", String(rowId), "insert", { name });
  }
  const g = db.prepare("SELECT * FROM account_groups WHERE workspace_id = ? AND id = ?").get(workspaceId, rowId) as Record<string, unknown>;
  return {
    id: Number(g.id),
    name: String(g.name),
    category: String(g.category) as AccountCategory,
    currencyCode: String(g.currency_code) as CurrencyCode,
    hasBill: Boolean(g.has_bill),
    isEmployee: Boolean(g.is_employee),
    sortOrder: Number(g.sort_order ?? 0),
    ...(g.legacy_id !== null && g.legacy_id !== undefined ? { legacyId: Number(g.legacy_id) } : {}),
  };
}

function inferDocTypeForLedger(
  kind: LedgerEntryRecord["kind"],
  direction: LedgerEntryRecord["direction"],
  invoiceContent: LedgerEntryRecord["invoiceContent"],
  existingDocType?: number | null,
): number | null {
  if (kind === "voucher") return 1;
  if (kind === "invoice") {
    if (invoiceContent === "free") return direction === "credit" ? 9 : 7;
    return direction === "credit" ? 3 : 2;
  }
  if (kind === "return") return direction === "credit" ? 4 : 5;
  return typeof existingDocType === "number" ? existingDocType : null;
}

function stockSignForEntry(
  kind: string,
  direction: string,
  docType?: number | null,
): -1 | 0 | 1 {
  if (docType === 3 || docType === 9 || docType === 4) return 1;
  if (docType === 2 || docType === 7 || docType === 5) return -1;
  if (kind === "invoice") return direction === "credit" ? 1 : -1;
  if (kind === "return") return direction === "credit" ? 1 : -1;
  return 0;
}

function unitMultiplierForItem(
  unitNum: number | null | undefined,
  count2: number | null | undefined,
  count3: number | null | undefined,
): number {
  const n = Number(unitNum ?? 1);
  const c2 = Number(count2 ?? 0);
  const c3 = Number(count3 ?? 0);
  if (n === 2) return c2 > 0 ? c2 : 1;
  if (n === 3) return (c2 > 0 ? c2 : 1) * (c3 > 0 ? c3 : 1);
  return 1;
}

type StockDeltaImpact = {
  issueMinor: number;
  unitCostBeforeSale: number;
  nextAvgCost: number;
  beforeValueMinor: number;
  addedMinor: number;
  afterValueMinor: number;
};

export function stockQtyTicks(qty: number): bigint {
  const scaled = Math.round(qty * 10000);
  if (!Number.isSafeInteger(scaled) || scaled < 0) {
    throw new SqliteValidationError("كمية الصنف تتجاوز نطاق الدقة المدعوم.");
  }
  return BigInt(scaled);
}

export function proportionalMinorUnits(totalMinor: number, partTicks: bigint, wholeTicks: bigint): number {
  if (totalMinor === 0 || partTicks === 0n) return 0;
  if (wholeTicks <= 0n) {
    throw new SqliteValidationError("كمية الرصيد المخزني غير صالحة لحساب التكلفة التناسبية.");
  }
  const result = (BigInt(totalMinor) * partTicks + wholeTicks / 2n) / wholeTicks;
  if (result < 0n || result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new SqliteValidationError("قيمة تكلفة المخزون تتجاوز نطاق الدقة النقدية المدعوم.");
  }
  return Number(result);
}

export function effectiveInventoryValuationMinor(
  qty: number,
  avgCost: number,
  storedValuationMinor: number | null | undefined,
): number {
  if (!Number.isFinite(qty) || qty < 0) {
    throw new SqliteValidationError("كمية المخزون غير صالحة.");
  }
  if (qty === 0) return 0;
  const fromAvg = toMinorUnits(mulMoney(qty, avgCost, 2), 2);
  if (
    storedValuationMinor !== null &&
    storedValuationMinor !== undefined &&
    Number.isSafeInteger(Number(storedValuationMinor)) &&
    Number(storedValuationMinor) >= 0 &&
    Math.abs(Number(storedValuationMinor) - fromAvg) <= 1
  ) {
    return Number(storedValuationMinor);
  }
  return fromAvg;
}

export function exactAvgCostFromMinor(qty: number, valueMinor: number): number {
  if (qty <= 0 || valueMinor <= 0) return 0;
  const avg = valueMinor / (qty * 100);
  if (!Number.isFinite(avg) || avg < 0) {
    throw new SqliteValidationError("متوسط تكلفة المخزون غير صالح أو يتجاوز نطاق الدقة النقدية.");
  }
  return avg;
}

// Historical return evidence is read on demand. Never backfill old documents or
// infer a sale from price, quantity, names, or the current inventory average.
type ReturnEvidenceRow = Record<string, unknown>;
type ReturnItemEvidence = { ticks: bigint; minor: number };

function salesReturnReference(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 256) {
    throw new SqliteValidationError("مرجع فاتورة البيع الأصلية غير صالح.");
  }
  return value.trim() || null;
}

function historicalSaleById(db: DatabaseSync, workspace: string, reference: string | null): ReturnEvidenceRow | undefined {
  if (!reference) return undefined;
  return db.prepare("SELECT * FROM ledger_entries WHERE workspace_id=? AND id=? AND kind='invoice' AND direction='debit'")
    .get(workspace, reference) as ReturnEvidenceRow | undefined;
}

// The only historical document_number relationship supported here is an exact
// persisted source document ID, used by the old writer. A receipt number is
// not a relationship. An explicit modern link may coexist with a receipt.
function resolveSalesReturnSource(db: DatabaseSync, workspace: string, ret: ReturnEvidenceRow): ReturnEvidenceRow {
  const explicit = salesReturnReference(ret.original_invoice_id);
  const historical = historicalSaleById(db, workspace, salesReturnReference(ret.document_number));
  if (explicit && historical && historical.id !== explicit) {
    throw new SqliteValidationError("مرجعان متعارضان لفاتورة البيع الأصلية.");
  }
  const source = explicit ? historicalSaleById(db, workspace, explicit) : historical;
  if (!source || source.deleted || source.posting_status !== "posted" ||
      source.reversed_entry_id || source.reversal_entry_id ||
      stockSignForEntry(String(source.kind), String(source.direction), source.doc_type == null ? null : Number(source.doc_type)) !== -1) {
    throw new SqliteValidationError("مردود المبيعات يتطلب ربطًا موثوقًا بفاتورة البيع الأصلية المرحّلة.");
  }
  if (source.account_id !== ret.account_id || source.currency !== ret.currency ||
      source.exchange_rate !== ret.exchange_rate) {
    throw new SqliteValidationError("العميل أو العملة أو سعر الصرف لا يطابق فاتورة البيع الأصلية.");
  }
  const account = db.prepare("SELECT currency FROM accounts WHERE workspace_id=? AND id=?")
    .get(workspace, String(source.account_id));
  if (!account || account.currency !== source.currency) {
    throw new SqliteValidationError("حساب فاتورة البيع الأصلية لا يطابق عملة المستند.");
  }
  return source;
}

function checkedReturnMinor(n: unknown): number {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) {
    throw new SqliteValidationError("دليل تكلفة المردود الأصلي غير صالح أو يتجاوز الدقة المدعومة.");
  }
  return n;
}

function addReturnMinor(a: number, b: number): number {
  return checkedReturnMinor(a + b);
}

// The old stock-sale writer records posted_base_units and unit_cost_at_sale
// for every line; it rounds once per item. Its source-linked GL records the
// exact aggregate COGS/asset effect, including omission of both zero-cost legs.
// A single unallocated item may use the reconciled GL residual. We never use
// current inventory avg_cost or the sales/return price as historical evidence.
function postedReturnJournalCost(db: DatabaseSync, workspace: string, doc: ReturnEvidenceRow, reversedOriginal = false): number {
  const journals = db.prepare("SELECT * FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?")
    .all(workspace, String(doc.id)) as ReturnEvidenceRow[];
  if (journals.length !== 1) throw new SqliteValidationError("لا يوجد قيد يومية مصدر موثوق لاستعادة تكلفة المخزون الأصلية.");
  const journal = journals[0];
  if (journal.posting_status !== (reversedOriginal ? "reversed" : "posted") || journal.currency !== doc.currency ||
      journal.exchange_rate !== doc.exchange_rate || journal.reversed_journal_id ||
      Boolean(journal.reversal_journal_id) !== reversedOriginal) {
    throw new SqliteValidationError("قيد تكلفة المصدر لا يطابق المستند الأصلي.");
  }
  const legs = db.prepare(`SELECT l.debit_minor,l.credit_minor,a.system_posting_role AS role,a.currency
    FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND l.journal_id=?`).all(workspace, String(journal.id)) as ReturnEvidenceRow[];
  let debit = 0, credit = 0, cost = 0, asset = 0;
  const isSale = doc.kind === "invoice" && doc.direction === "debit";
  for (const line of legs) {
    const d = checkedReturnMinor(line.debit_minor), c = checkedReturnMinor(line.credit_minor);
    debit = addReturnMinor(debit, d); credit = addReturnMinor(credit, c);
    if (line.role === "cost" || line.role === "inventory") {
      if (line.currency !== doc.currency) throw new SqliteValidationError("عملة دليل تكلفة المخزون لا تطابق المستند.");
      const positive = line.role === "cost" ? isSale : !isSale;
      if (positive ? c !== 0 : d !== 0) throw new SqliteValidationError("اتجاه قيد تكلفة المخزون الأصلي متعارض.");
      const minor = positive ? d : c;
      if (line.role === "cost") cost = addReturnMinor(cost, minor);
      else asset = addReturnMinor(asset, minor);
    }
  }
  // Sales/returns book the full customer consideration once, plus the
  // inventory/COGS transfer. Missing account roles do not prove a zero cost.
  const consideration = checkedReturnMinor(toMinorUnits(Number(doc.amount), 2));
  if (legs.length < 2 || debit === 0 || debit !== credit || debit !== addReturnMinor(consideration, cost) ||
      debit !== journal.total_debit_minor || credit !== journal.total_credit_minor || cost !== asset) {
    throw new SqliteValidationError("دليل تكلفة المصدر غير متصالح مع قيد المخزون وتكلفة المبيعات.");
  }
  return cost;
}

function historicalStockTicks(row: ReturnEvidenceRow): bigint {
  // Unit conversions may have changed since posting. Only a recorded base
  // quantity or an original base-unit line is evidence of historical units.
  const recorded = row.posted_base_units != null;
  if (!recorded && Number(row.unit_num ?? 1) !== 1) {
    throw new SqliteValidationError("كمية الوحدة التاريخية غير قابلة للإثبات.");
  }
  if (!recorded && [row.quantity,row.bonus ?? 0].some(value =>
      typeof value !== "number" || !Number.isFinite(value) || value < 0 || roundMoney(value,4) !== value)) {
    throw new SqliteValidationError("كمية تاريخية تتجاوز الدقة المدعومة أو لا يمكن إثباتها.");
  }
  const qty = recorded ? Number(row.posted_base_units) : addMoney(Number(row.quantity), Number(row.bonus ?? 0), 4);
  if (!Number.isFinite(qty) || qty <= 0 || roundMoney(qty, 4) !== qty) {
    throw new SqliteValidationError("كمية المصدر التاريخية غير صالحة.");
  }
  const ticks = stockQtyTicks(qty);
  if (ticks <= 0n) throw new SqliteValidationError("كمية المصدر التاريخية غير صالحة.");
  return ticks;
}

function readPostedReturnEvidence(
  db: DatabaseSync, workspace: string, doc: ReturnEvidenceRow, originalSale?: ReadonlyMap<string, ReturnItemEvidence>,
): Map<string, ReturnItemEvidence> {
  const rows = db.prepare(`SELECT id,inventory_item_id,quantity,bonus,unit_num,posted_base_units,
    posted_cost_minor,unit_cost_at_sale FROM invoice_lines
    WHERE workspace_id=? AND entry_id=? AND line_kind='item' ORDER BY id`)
    .all(workspace, String(doc.id)) as ReturnEvidenceRow[];
  if (!rows.length) throw new SqliteValidationError("فاتورة المصدر لا تحتوي على بنود مخزنية.");
  type Group = {
    ticks: bigint; minor: number; missing: number; count: number;
    recordedUnits: boolean; unitCost: number | null; consistentCost: boolean;
    nativeFirstLineAllocation: boolean;
  };
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const id = typeof row.inventory_item_id === "string" ? row.inventory_item_id : "";
    if (!id) throw new SqliteValidationError("معرّف صنف تاريخي غير موثوق.");
    const recorded = row.posted_base_units != null;
    const ticks = historicalStockTicks(row);
    const group = groups.get(id) ?? {
      ticks: 0n, minor: 0, missing: 0, count: 0, recordedUnits: true, unitCost: null, consistentCost: true,
      // The native stock writer puts the entire item allocation on its first
      // line (ordered by id), and zero on subsequent lines for the same item.
      nativeFirstLineAllocation: doc.source_origin === "native" && row.posted_cost_minor != null,
    };
    if (group.count > 0 && row.posted_cost_minor != null && row.posted_cost_minor !== 0) {
      group.nativeFirstLineAllocation = false;
    }
    group.ticks += ticks;
    if (group.ticks > BigInt(Number.MAX_SAFE_INTEGER)) throw new SqliteValidationError("كمية المصدر تتجاوز الدقة المدعومة.");
    group.count++;
    group.recordedUnits &&= recorded;
    const unitCost = row.unit_cost_at_sale;
    if (typeof unitCost !== "number" || !Number.isFinite(unitCost) || unitCost < 0) {
      group.consistentCost = false;
    } else if (group.unitCost === null) group.unitCost = unitCost;
    else if (group.unitCost !== unitCost) group.consistentCost = false;
    if (row.posted_cost_minor == null) group.missing++;
    else group.minor = addReturnMinor(group.minor, checkedReturnMinor(row.posted_cost_minor));
    groups.set(id, group);
  }
  const journalMinor = postedReturnJournalCost(db, workspace, doc);
  const result = new Map<string, ReturnItemEvidence>();
  // With no item allocation column, older sales used rounded quantity × unit
  // cost. Later sales proportionally issued an integer stock valuation. The
  // two rules can differ by a cent per item even when their totals agree.
  // Recover only an allocation uniquely implied by the line bounds and GL.
  const unknown: { id: string; group: Group; minimum: number; maximum: number }[] = [];
  let allocated = 0;
  // One earlier writer posted returns using the saved return-time unit cost.
  // The original sale limits lawful consumption, but it cannot prove what
  // that writer booked. Use the limits only if this alternative can be ruled
  // out or agrees with the recovered allocations.
  let legacyReturn: Map<string, number> | undefined;
  let useSaleLimits = false;
  if (originalSale && doc.kind === "return") {
    const alternative = new Map<string, number>();
    let alternativeTotal = 0;
    for (const [id, group] of groups) {
      let minor = group.minor;
      if (group.missing && !group.nativeFirstLineAllocation) {
        if (!group.consistentCost || group.unitCost === null || (!group.recordedUnits && group.unitCost === 0)) break;
        minor = checkedReturnMinor(toMinorUnits(mulMoney(Number(group.ticks) / 10000, group.unitCost, 2), 2));
        if (minor < group.minor) { useSaleLimits = true; break; }
      }
      alternative.set(id, minor);
      alternativeTotal = addReturnMinor(alternativeTotal, minor);
    }
    if (alternative.size === groups.size) {
      useSaleLimits = true;
      if (alternativeTotal === journalMinor) legacyReturn = alternative;
    }
  }
  const missingItems = [...groups.values()].filter(g => g.missing && !g.nativeFirstLineAllocation).length;
  for (const [id, group] of groups) {
    if (!group.missing || group.nativeFirstLineAllocation) {
      allocated = addReturnMinor(allocated, group.minor);
      result.set(id, { ticks: group.ticks, minor: group.minor });
      continue;
    }
    const sold = originalSale?.get(id);
    if (originalSale && (!sold || group.ticks > sold.ticks)) {
      throw new SqliteValidationError("بند المردود التاريخي أو كميته لا يطابق فاتورة المصدر.");
    }
    let minimum = group.minor, maximum = Math.min(journalMinor, useSaleLimits && sold ? sold.minor : journalMinor);
    if (missingItems > 1 && doc.kind === "invoice" && group.consistentCost && group.unitCost !== null &&
        (group.recordedUnits || group.unitCost > 0)) {
      const cost = parseExactDecimal(group.unitCost)!;
      // ticks are ten-thousandths; express the exact decimal product in cents.
      const numerator = group.ticks * cost.value;
      const denominator = 100n * 10n ** BigInt(cost.scale);
      minimum = Math.max(minimum, checkedReturnMinor(Number(numerator / denominator)));
      maximum = Math.min(maximum, checkedReturnMinor(Number((numerator + denominator - 1n) / denominator)));
    }
    if (minimum > maximum) throw new SqliteValidationError("تكلفة البند التاريخية تتعارض مع دليل المصدر.");
    unknown.push({ id, group, minimum, maximum });
    allocated = addReturnMinor(allocated, minimum);
  }
  const residual = journalMinor - allocated;
  const capacity = unknown.reduce((sum, item) => sum + BigInt(item.maximum - item.minimum), 0n);
  const variableCount = unknown.filter(item => item.maximum > item.minimum).length;
  if (residual < 0 || BigInt(residual) > capacity ||
      (residual > 0 && BigInt(residual) < capacity && variableCount > 1)) {
    throw new SqliteValidationError("توزيع تكلفة المصدر التاريخية بين الأصناف غير قابل للإثبات.");
  }
  for (const { id, group, minimum, maximum } of unknown) {
    const extra = BigInt(residual) === capacity ? maximum - minimum : maximum > minimum ? residual : 0;
    result.set(id, { ticks: group.ticks, minor: addReturnMinor(minimum, extra) });
  }
  if (legacyReturn && [...legacyReturn].some(([id, minor]) => result.get(id)?.minor !== minor)) {
    throw new SqliteValidationError("الدليل التاريخي يسمح بتوزيعين مختلفين لتكلفة المردود.");
  }
  return result;
}

// A link between headers is not proof that inventory and the general ledger
// were reversed. Compare the booked effects before releasing return capacity.
function verifyReturnReversal(db: DatabaseSync, workspace: string, credit: ReturnEvidenceRow): void {
  const isSupplierReversal = credit.reversed_entry_id != null;
  const otherId = isSupplierReversal ? credit.reversed_entry_id : credit.reversal_entry_id;
  const invalid = (): never => { throw new SqliteValidationError("تعذر إثبات تطابق مستند المردود العكسي مع حركات المخزون وقيود اليومية."); };
  const other = db.prepare("SELECT * FROM ledger_entries WHERE workspace_id=? AND id=? AND kind='return' AND direction='debit'")
    .get(workspace, String(otherId)) as ReturnEvidenceRow | undefined;
  if (!other) return invalid();
  const original = isSupplierReversal ? other : credit, reversal = isSupplierReversal ? credit : other;
  if (original.id === reversal.id || original.reversed_entry_id || reversal.reversal_entry_id ||
      original.reversal_entry_id !== reversal.id || reversal.reversed_entry_id !== original.id ||
      original.posting_status !== "reversed" || reversal.posting_status !== "posted" || reversal.deleted ||
      original.account_id !== reversal.account_id || original.currency !== reversal.currency ||
      original.exchange_rate !== reversal.exchange_rate || original.amount !== reversal.amount ||
      original.warehouse_id !== reversal.warehouse_id) return invalid();

  const sourceJournals = db.prepare("SELECT * FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?");
  const forward = sourceJournals.get(workspace, String(original.id));
  const inverse = sourceJournals.get(workspace, String(reversal.id));
  if (!forward || !inverse || forward.reversed_journal_id || inverse.reversal_journal_id ||
      forward.reversal_journal_id !== inverse.id || inverse.reversed_journal_id !== forward.id ||
      forward.posting_status !== "reversed" || inverse.posting_status !== "posted" ||
      forward.currency !== original.currency || inverse.currency !== reversal.currency ||
      forward.exchange_rate !== original.exchange_rate || inverse.exchange_rate !== reversal.exchange_rate) return invalid();
  const legs = db.prepare(`SELECT account_id, debit_minor, credit_minor FROM journal_entry_lines
    WHERE workspace_id=? AND journal_id=?`);
  const balances = (journal: ReturnEvidenceRow) => {
    const perAccount = new Map<string, { debit: number; credit: number }>();
    let debit = 0, creditTotal = 0;
    for (const leg of legs.all(workspace, String(journal.id))) {
      const d = checkedReturnMinor(leg.debit_minor), c = checkedReturnMinor(leg.credit_minor);
      if ((d === 0) === (c === 0)) return invalid();
      debit = addReturnMinor(debit, d);
      creditTotal = addReturnMinor(creditTotal, c);
      const key = String(leg.account_id), previous = perAccount.get(key);
      perAccount.set(key, {debit: addReturnMinor(previous?.debit ?? 0, d), credit: addReturnMinor(previous?.credit ?? 0, c)});
    }
    if (debit === 0 || debit !== creditTotal || debit !== journal.total_debit_minor || creditTotal !== journal.total_credit_minor) return invalid();
    return perAccount;
  };
  const booked = balances(forward), undone = balances(inverse);
  if (booked.size !== undone.size) return invalid();
  for (const [id, entry] of booked) {
    const inverseEntry = undone.get(id);
    if (!inverseEntry || entry.debit !== inverseEntry.credit || entry.credit !== inverseEntry.debit) return invalid();
  }

  const journalCost = isSupplierReversal ? undefined : postedReturnJournalCost(db, workspace, original, true);
  const lines = db.prepare(`SELECT inventory_item_id,warehouse_id,quantity,bonus,unit_num,posted_base_units,posted_cost_minor
    FROM invoice_lines WHERE workspace_id=? AND entry_id=? AND line_kind='item' ORDER BY id`);
  const movements = (document: ReturnEvidenceRow) => {
    const byItem = new Map<string, {ticks: bigint; minor: number; missing: boolean; firstAllocation: boolean}>();
    for (const row of lines.all(workspace, String(document.id))) {
      if (!row.inventory_item_id) return invalid();
      const key = JSON.stringify([row.inventory_item_id, row.warehouse_id]);
      const previous = byItem.get(key);
      const item = previous ?? {ticks: 0n, minor: 0, missing: false,
        firstAllocation: document.source_origin === "native" && row.posted_cost_minor != null};
      item.ticks += historicalStockTicks(row);
      if (row.posted_cost_minor == null) item.missing = true;
      else {
        item.minor = addReturnMinor(item.minor, checkedReturnMinor(row.posted_cost_minor));
        if (previous && row.posted_cost_minor !== 0) item.firstAllocation = false;
      }
      byItem.set(key, item);
    }
    const items = [...byItem.values()];
    const missing = items.filter(item => item.missing && !item.firstAllocation);
    if (journalCost !== undefined) {
      const bookedMinor = items.reduce((sum, item) => addReturnMinor(sum, item.minor), 0);
      const remainder = journalCost - bookedMinor;
      if (remainder < 0 || (remainder > 0 && missing.length !== 1)) return invalid();
      if (remainder > 0) missing[0].minor = addReturnMinor(missing[0].minor, remainder);
    } else if (missing.length) return invalid();
    return byItem;
  };
  const stock = movements(original), offset = movements(reversal);
  if (stock.size !== offset.size) return invalid();
  for (const [id, item] of stock) {
    const counter = offset.get(id);
    if (!counter || item.ticks !== counter.ticks || item.minor !== counter.minor) return invalid();
  }
}

// A document is selected once even if both reference mechanisms are present.
// Potentially related unlinked historical returns are not assigned by
// resemblance: they block new consumption until a source can be proven.
function activePriorSalesReturns(db: DatabaseSync, workspace: string, source: ReturnEvidenceRow, excludeId: string): ReturnEvidenceRow[] {
  const rows = db.prepare(`SELECT r.* FROM ledger_entries r
    WHERE r.workspace_id=? AND r.id<>? AND r.kind='return' AND r.direction='credit'
      AND (TRIM(COALESCE(r.original_invoice_id,''))=? OR TRIM(r.document_number)=? OR
        (r.reversed_entry_id IS NULL AND r.posting_status IN ('posted','reversed')
         AND (r.original_invoice_id IS NULL OR TRIM(r.original_invoice_id)='') AND r.account_id=? AND r.currency=? AND EXISTS(
          SELECT 1 FROM invoice_lines rl JOIN invoice_lines sl ON sl.workspace_id=rl.workspace_id
            AND sl.inventory_item_id=rl.inventory_item_id AND sl.line_kind='item'
          WHERE rl.workspace_id=r.workspace_id AND rl.entry_id=r.id AND rl.line_kind='item' AND sl.entry_id=?)))
    ORDER BY r.id`).all(workspace, excludeId, String(source.id), String(source.id),
      String(source.account_id), String(source.currency), String(source.id)) as ReturnEvidenceRow[];
  const active: ReturnEvidenceRow[] = [];
  for (const ret of rows) {
    // Explicitly linked historical documents must not bypass identity checks
    // just because they are deleted or reversed. Unrelated historical rows
    // selected by the ambiguity probe still follow their own lifecycle.
    const explicit = salesReturnReference(ret.original_invoice_id);
    const document = salesReturnReference(ret.document_number);
    // A supplier reversal copies its external receipt reference. It is not a
    // customer return, even when that receipt happens to equal a sale ID.
    if (ret.reversed_entry_id != null) {
      verifyReturnReversal(db, workspace, ret);
      if (explicit) throw new SqliteValidationError("عكس مردود المشتريات يحمل رابط بيع متعارضًا.");
      continue;
    }
    const unbookedDraft = ret.posting_status === "draft";
    if (!unbookedDraft && (explicit === source.id || document === source.id)) {
      resolveSalesReturnSource(db, workspace, ret);
    }
    if (ret.posting_status === "reversed" || ret.reversal_entry_id != null) {
      verifyReturnReversal(db, workspace, ret);
      continue;
    }
    if (unbookedDraft || ret.deleted) {
      const booked = db.prepare(`SELECT 1 FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?
        UNION ALL SELECT 1 FROM invoice_lines WHERE workspace_id=? AND entry_id=?
          AND (posted_cost_minor IS NOT NULL OR posted_base_units IS NOT NULL) LIMIT 1`)
        .get(workspace, String(ret.id), workspace, String(ret.id));
      if (booked) throw new SqliteValidationError("مردود محذوف أو مسودة يحتوي آثار ترحيل تاريخية.");
      continue;
    }
    if (ret.posting_status !== "posted") {
      throw new SqliteValidationError("حالة ترحيل المردود التاريخي غير قابلة للإثبات.");
    }
    const linked = resolveSalesReturnSource(db, workspace, ret);
    if (linked.id === source.id) active.push(ret);
  }
  return active;
}

function validateSalesReturnPosting(db: DatabaseSync, workspace: string, ret: ReturnEvidenceRow, hasStock: boolean): string | null {
  if (ret.kind !== "return" || ret.direction !== "credit" || ret.deleted) return null;
  if (!hasStock && !ret.original_invoice_id && !historicalSaleById(db, workspace, salesReturnReference(ret.document_number))) return null;
  return String(resolveSalesReturnSource(db, workspace, ret).id);
}

function applyEntryLinesStockDelta(
  db: DatabaseSync,
  workspaceId: string,
  entryId: string,
  signFactor: number,
  now: string,
  options?: { updateWacOnInbound?: boolean; restoreCostMinorByItem?: Map<string, number>; isReversal?: boolean },
): Map<string, StockDeltaImpact> {
  const impactByItem = new Map<string, StockDeltaImpact>();
  if (!signFactor) return impactByItem;
  requireStockPostingLocations(db, workspaceId, entryId, options?.updateWacOnInbound === true);
  const lineRows = db
    .prepare(
      `SELECT il.id AS line_id, il.inventory_item_id, il.quantity, il.bonus, il.unit_num,
              il.price, il.total, il.posted_base_units,
              ii.name AS item_name, ii.quantity AS item_qty, ii.avg_cost AS item_avg_cost,
              ii.valuation_minor AS item_valuation_minor,
              ii.quantity_unverified, ii.count2, ii.count3
       FROM invoice_lines il
       JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.workspace_id = il.workspace_id
       WHERE il.workspace_id = ? AND il.entry_id = ? AND il.line_kind = 'item' AND il.inventory_item_id IS NOT NULL
       ORDER BY il.id`,
    )
    .all(workspaceId, entryId) as Array<{
      line_id: number;
      inventory_item_id: string;
      quantity: number;
      bonus: number | null;
      unit_num: number | null;
      price: number;
      total: number;
      item_name: string;
      item_qty: number;
      item_avg_cost: number;
      item_valuation_minor: number | null;
      quantity_unverified: number;
      posted_base_units: number | null;
      count2: number | null;
      count3: number | null;
    }>;
  if (lineRows.length === 0) return impactByItem;

  const deltaByItem = new Map<
    string,
    {
      name: string;
      curQty: number;
      curAvgCost: number;
      curValuationMinor: number | null;
      delta: number;
      inboundQty: number;
      inboundValue: number;
      unverified: boolean;
      firstLineId: number;
      lineMeta: Array<{ lineId: number; baseUnits: number }>;
    }
  >();

  for (const r of lineRows) {
    const mult = unitMultiplierForItem(r.unit_num, r.count2, r.count3);
    const baseUnits = r.posted_base_units ?? roundMoney(
      mulMoney(Number(r.quantity ?? 0), mult, 4) + Number(r.bonus ?? 0),
      4,
    );
    const lineValue = roundMoney(Number(r.total ?? 0), 2);
    const existing = deltaByItem.get(r.inventory_item_id);
    if (existing) {
      existing.delta = roundMoney(existing.delta + signFactor * baseUnits, 4);
      existing.lineMeta.push({ lineId: r.line_id, baseUnits });
      if (signFactor > 0) {
        existing.inboundQty = roundMoney(existing.inboundQty + baseUnits, 4);
        existing.inboundValue = addMoney(existing.inboundValue, lineValue, 2);
      }
    } else {
      deltaByItem.set(r.inventory_item_id, {
        name: String(r.item_name ?? r.inventory_item_id),
        curQty: roundMoney(Number(r.item_qty ?? 0), 4),
        curAvgCost: validatedStockCost(r.item_avg_cost ?? 0),
        curValuationMinor:
          r.item_valuation_minor !== null && r.item_valuation_minor !== undefined
            ? Number(r.item_valuation_minor)
            : null,
        delta: roundMoney(signFactor * baseUnits, 4),
        inboundQty: signFactor > 0 ? baseUnits : 0,
        inboundValue: signFactor > 0 ? lineValue : 0,
        unverified: Boolean(r.quantity_unverified),
        firstLineId: r.line_id,
        lineMeta: [{ lineId: r.line_id, baseUnits }],
      });
    }
  }

  const supplierCosts = signFactor < 0 && !options?.isReversal
    ? purchaseReturnCosts(db, workspaceId, entryId, deltaByItem)
    : undefined;
  // First pass: validate stock sufficiency for ALL affected items before mutating any row
  for (const [, info] of deltaByItem.entries()) {
    if (info.unverified) continue;
    const nextQty = roundMoney(info.curQty + info.delta, 4);
    if (info.delta < 0 && nextQty < -0.00001) {
      throw new SqliteValidationError(
        `الرصيد المخزني غير كافٍ للصنف «${info.name}»: المتاح ${info.curQty} والمطلوب ${roundMoney(Math.abs(info.delta), 4)}. يمنع البيع أو الصرف بمخزون سالب.`,
      );
    }
  }

  const updWithValuation = db.prepare(
    "UPDATE inventory_items SET quantity = ?, avg_cost = ?, valuation_minor = ?, updated_at = ? WHERE workspace_id = ? AND id = ?",
  );
  const updLineCost = db.prepare(
    "UPDATE invoice_lines SET unit_cost_at_sale = ?, posted_base_units = ?, posted_cost_minor = ? WHERE workspace_id = ? AND id = ?",
  );

  // Exact Largest-Remainder (Hamilton) allocation in BigInt:
  // Every share is >= 0, sum(shares) === targetNetMinor with ZERO minor units created or lost.
  const allocatedInboundMinorByItem = new Map<string, number>();
  if (options?.updateWacOnInbound && !options?.restoreCostMinorByItem) {
    const entryRow = db
      .prepare("SELECT amount, tax_amount, discount FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, entryId) as { amount: number; tax_amount: number | null; discount: number | null } | undefined;
    const inboundItems = Array.from(deltaByItem.entries()).filter(([, i]) => !i.unverified && i.delta > 0 && i.inboundQty > 0);
    if (entryRow && inboundItems.length > 0 && Number(entryRow.discount ?? 0) > 0) {
      const targetNetMinor =
        toMinorUnits(roundMoney(Number(entryRow.amount ?? 0), 2), 2) -
        toMinorUnits(roundMoney(Number(entryRow.tax_amount ?? 0), 2), 2);
      const weights = inboundItems.map(([, i]) => BigInt(toMinorUnits(i.inboundValue, 2)));
      const totalWeight = weights.reduce((a, b) => a + b, 0n);
      if (targetNetMinor >= 0 && totalWeight > 0n && BigInt(targetNetMinor) !== totalWeight) {
        const targetBig = BigInt(targetNetMinor);
        const rows = inboundItems.map(([idKey], idx) => {
          const prod = targetBig * weights[idx];
          return {
            idKey,
            idx,
            floor: Number(prod / totalWeight),
            rem: prod % totalWeight,
          };
        });
        let leftover = targetNetMinor - rows.reduce((s, r) => s + r.floor, 0);
        const order = [...rows].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.idx - b.idx));
        for (let k = 0; k < leftover && k < order.length; k++) {
          order[k].floor += 1;
        }
        for (const r of rows) {
          allocatedInboundMinorByItem.set(r.idKey, r.floor);
        }
      }
    }
  }

  // Read original cost and all active historic/modern consumption in the
  // posting transaction. Existing historical records are never modified.
  const returnCostMinorByItem = new Map<string, number>();
  if (signFactor > 0 && !options?.updateWacOnInbound && !options?.isReversal && !options?.restoreCostMinorByItem) {
    const ret = db.prepare("SELECT * FROM ledger_entries WHERE workspace_id=? AND id=?")
      .get(workspaceId, entryId) as ReturnEvidenceRow | undefined;
    if (ret?.kind === "return" && ret.direction === "credit") {
      const source = resolveSalesReturnSource(db, workspaceId, ret);
      const original = readPostedReturnEvidence(db, workspaceId, source);
      const consumed = new Map<string, ReturnItemEvidence>();
      for (const prior of activePriorSalesReturns(db, workspaceId, source, entryId)) {
        const evidence = readPostedReturnEvidence(db, workspaceId, prior, original);
        for (const [itemId, item] of evidence) {
          const sold = original.get(itemId);
          if (!sold) throw new SqliteValidationError("مردود تاريخي يحتوي صنفًا خارج فاتورة المصدر.");
          const previous = consumed.get(itemId) ?? { ticks: 0n, minor: 0 };
          const next = { ticks: previous.ticks + item.ticks, minor: addReturnMinor(previous.minor, item.minor) };
          if (next.ticks > sold.ticks || next.minor > sold.minor) {
            throw new SqliteValidationError("الكمية أو التكلفة المرتجعة تاريخيًا تتجاوز فاتورة المصدر.");
          }
          consumed.set(itemId, next);
        }
      }
      for (const [itemId, info] of deltaByItem) {
        const item = original.get(itemId);
        const itemRow = db.prepare("SELECT currency_code FROM inventory_items WHERE workspace_id=? AND id=?").get(workspaceId,itemId);
        if (!item || info.unverified || !itemRow || itemRow.currency_code !== source.currency) {
          throw new SqliteValidationError("الصنف المرتجع لا يطابق فاتورة البيع الأصلية أو عملتها أو رصيدها المعتمد.");
        }
        const previous = consumed.get(itemId) ?? { ticks: 0n, minor: 0 };
        const remainingTicks = item.ticks - previous.ticks, remainingMinor = item.minor - previous.minor;
        const requested = stockQtyTicks(info.delta);
        if (requested <= 0n || requested > remainingTicks || remainingMinor < 0) {
          throw new SqliteValidationError("الكمية المرتجعة تتجاوز الكمية المتبقية القابلة للإرجاع من فاتورة البيع الأصلية.");
        }
        returnCostMinorByItem.set(itemId, requested === remainingTicks ? remainingMinor
          : proportionalMinorUnits(remainingMinor, requested, remainingTicks));
      }
      db.prepare("UPDATE ledger_entries SET original_invoice_id=? WHERE workspace_id=? AND id=?")
        .run(String(source.id), workspaceId, entryId);
    }
  }

  for (const [itemId, info] of deltaByItem.entries()) {
    if (info.unverified) continue;
    const nextQty = roundMoney(info.curQty + info.delta, 4);
    let curValueMinor: number;
    try {
      curValueMinor = effectiveInventoryValuationMinor(info.curQty, info.curAvgCost, info.curValuationMinor);
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        throw new SqliteValidationError("مدخلات متوسط تكلفة المخزون غير صالحة أو تتجاوز نطاق الدقة النقدية.");
      }
      throw error;
    }

    if (info.delta > 0) {
      let addedMinor: number;
      try {
        if (options?.restoreCostMinorByItem?.has(itemId)) {
          addedMinor = options.restoreCostMinorByItem.get(itemId)!;
        } else if (returnCostMinorByItem.has(itemId)) {
          addedMinor = returnCostMinorByItem.get(itemId)!;
        } else if (allocatedInboundMinorByItem.has(itemId)) {
          addedMinor = allocatedInboundMinorByItem.get(itemId)!;
        } else if (options?.updateWacOnInbound && info.inboundQty > 0 && info.inboundValue >= 0) {
          addedMinor = toMinorUnits(info.inboundValue, 2);
        } else {
          addedMinor = toMinorUnits(mulMoney(info.delta, info.curAvgCost, 2), 2);
        }
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          throw new SqliteValidationError("مدخلات متوسط تكلفة المخزون غير صالحة أو تتجاوز نطاق الدقة النقدية.");
        }
        throw error;
      }
      const nextValueMinor = curValueMinor + addedMinor;
      if (!Number.isSafeInteger(nextValueMinor) || nextValueMinor < 0) {
        throw new SqliteValidationError("قيمة المخزون تتجاوز نطاق الدقة النقدية المدعوم.");
      }
      const nextAvgCost = exactAvgCostFromMinor(nextQty, nextValueMinor);
      updWithValuation.run(nextQty, nextAvgCost, nextValueMinor, now, workspaceId, itemId);
      for (const lm of info.lineMeta) {
        updLineCost.run(
          info.curAvgCost,
          lm.baseUnits,
          lm.lineId === info.firstLineId ? addedMinor : 0,
          workspaceId,
          lm.lineId,
        );
      }
      impactByItem.set(itemId, {
        issueMinor: 0,
        addedMinor,
        unitCostBeforeSale: info.curAvgCost,
        nextAvgCost,
        beforeValueMinor: curValueMinor,
        afterValueMinor: nextValueMinor,
      });
    } else if (info.delta < 0) {
      const absDelta = roundMoney(Math.abs(info.delta), 4);
      const exactIssueMinor = options?.isReversal ? options.restoreCostMinorByItem?.get(itemId) : supplierCosts?.get(itemId);
      if (exactIssueMinor !== undefined && (exactIssueMinor > curValueMinor ||
          (nextQty === 0 && exactIssueMinor !== curValueMinor))) {
        throw new SqliteValidationError("لا يمكن عكس تكلفة المخزون الأصلية دون تسوية مخزنية معتمدة.");
      }
      const issueMinor = exactIssueMinor ?? (nextQty === 0
          ? curValueMinor
          : options?.restoreCostMinorByItem?.has(itemId)
            ? Math.min(curValueMinor, options.restoreCostMinorByItem.get(itemId)!)
            : proportionalMinorUnits(curValueMinor, stockQtyTicks(absDelta), stockQtyTicks(info.curQty)));
      const nextValueMinor = curValueMinor - issueMinor;
      if (!Number.isSafeInteger(nextValueMinor) || nextValueMinor < 0) {
        throw new SqliteValidationError("قيمة المخزون بعد الصرف غير صالحة.");
      }
      const nextAvgCost = exactAvgCostFromMinor(nextQty, nextValueMinor);
      updWithValuation.run(nextQty, nextAvgCost, nextValueMinor, now, workspaceId, itemId);
      for (const lm of info.lineMeta) {
        updLineCost.run(
          info.curAvgCost,
          lm.baseUnits,
          lm.lineId === info.firstLineId ? issueMinor : 0,
          workspaceId,
          lm.lineId,
        );
      }
      impactByItem.set(itemId, {
        issueMinor,
        addedMinor: 0,
        unitCostBeforeSale: info.curAvgCost,
        nextAvgCost,
        beforeValueMinor: curValueMinor,
        afterValueMinor: nextValueMinor,
      });
    }
  }
  return impactByItem;
}

type NormalizedInvoiceLine = {
  inventoryItemId?: string;
  warehouseId?: string;
  itemName: string;
  price: number;
  quantity: number;
  discount: number;
  bonus: number;
  total: number;
  unit: string;
  unitNum: 1 | 2 | 3;
  details: string;
};

// Keep parsing and precision validation at the authoritative service boundary.
function financialField(raw: unknown, message: string, decimals?: number): number {
  try {
    const value = parseFinancialNumber(raw);
    if (decimals !== undefined) roundMoney(value, decimals);
    return value;
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw new SqliteValidationError(message);
    throw error;
  }
}

// Explicit currency inputs must already be representable in minor units.
// Derived products and conversions retain half-up rounding at their own boundary.
function currencyInput(raw: unknown, message: string): number {
  const value = financialField(raw, message, 2);
  if (roundMoney(value, 2) !== value) {
    throw new SqliteValidationError('دقة المبلغ تتجاوز منزلتين عشريتين.');
  }
  return value;
}

function catalogPurchasePriceMinor(raw: unknown): number | null {
  if (raw == null) return null;
  const message = "سعر الشراء الافتراضي يجب أن يكون مبلغًا صالحًا غير سالب بدقة منزلتين.";
  if (typeof raw !== "number") throw new SqliteValidationError(message);
  const value = currencyInput(raw, message);
  if (value < 0) throw new SqliteValidationError(message);
  try { return toMinorUnits(value); }
  catch (error) {
    if (error instanceof RangeError) throw new SqliteValidationError(message);
    throw error;
  }
}

// Reject corrupt stored cost on new posting; never repair historical rows implicitly.
function validatedStockCost(raw: unknown): number {
  const message = "تكلفة المخزون الحالية غير صالحة أو تتجاوز نطاق الدقة النقدية.";
  const value = financialField(raw, message);
  if (!Number.isFinite(value) || value < 0 || value > 1e12) throw new SqliteValidationError(message);
  return value;
}

function optionalNonNegativeFinancialField(raw: unknown, label: string, decimals: number, allowBlank = false): number | undefined {
  if (raw === undefined || raw === null || (allowBlank && raw === "")) return undefined;
  const message = `قيمة ${label} يجب أن تكون رقمًا صالحًا غير سالب ضمن نطاق الدقة المدعوم.`;
  const value = financialField(raw, message, decimals);
  if (value < 0) throw new SqliteValidationError(message);
  return value;
}

function normalizeInventoryFinancialFields<T extends Partial<InventoryItemRecord>>(input: T): T {
  const clean = { ...input };
  for (const [key, label] of [["quantity", "الكمية"], ["avgCost", "التكلفة"], ["sellingPrice", "سعر البيع"], ["minThreshold", "حد التنبيه"]] as const) {
    if (input[key] !== undefined && input[key] !== null) {
      // Validate without rounding the existing precise reference/average cost.
      clean[key] = optionalNonNegativeFinancialField(input[key], label, key === "sellingPrice" ? 2 : 4, key === "sellingPrice");
    }
  }
  return clean;
}

function invoiceMinorAmount(minor: bigint): number {
  if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new SqliteValidationError("إجمالي الفاتورة يتجاوز نطاق الدقة النقدية المدعوم.");
  }
  try {
    return fromMinorUnits(Number(minor), 2);
  } catch (error) {
    if (error instanceof RangeError) throw new SqliteValidationError("إجمالي الفاتورة يتجاوز نطاق الدقة النقدية المدعوم.");
    throw error;
  }
}

function normalizeAndReconcileInvoiceLines(
  rawLines: readonly InvoiceLineInput[] | undefined,
  headerInput: {
    amount?: number;
    taxAmount?: number;
    discount?: number;
  },
): { lines: NormalizedInvoiceLine[]; linesTotal: number; expectedAmount: number | null } {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    return { lines: [], linesTotal: 0, expectedAmount: null };
  }

  // Skip only genuinely unused editor rows, never malformed numeric input.
  const emptyOrZero = (raw: unknown): boolean =>
    raw === undefined || raw === null || raw === "" || parseExactDecimal(raw)?.value === 0n;
  const nonEmpty = rawLines.filter(
    (line) => line && (String(line.itemName || "").trim().length > 0 ||
      Boolean(line.inventoryItemId) ||
      ![line.quantity, line.price, line.discount, line.bonus].every(emptyOrZero)),
  );
  if (nonEmpty.length === 0) {
    return { lines: [], linesTotal: 0, expectedAmount: null };
  }

  const lines: NormalizedInvoiceLine[] = [];
  let linesTotalMinor = 0n;
  for (const line of nonEmpty) {
    const itemName = String(line.itemName || "").trim().slice(0, 140);
    const qty = financialField(line.quantity, `كمية الصنف "${itemName || "غير مسمى"}" يجب أن تكون رقمًا صالحًا.`, 4);
    const price = financialField(line.price, `سعر الصنف "${itemName || "غير مسمى"}" يجب أن يكون رقمًا صالحًا.`, 4);
    const discountRaw = line.discount === undefined || line.discount === null ? 0 : line.discount;
    const bonusRaw = line.bonus === undefined || line.bonus === null ? 0 : line.bonus;
    const discount = currencyInput(discountRaw, `الخصم للصنف "${itemName || "غير مسمى"}" غير صالح.`);
    const bonus = financialField(bonusRaw, `البونص للصنف "${itemName || "غير مسمى"}" غير صالح.`, 4);

    if (!itemName) {
      throw new SqliteValidationError("اسم الصنف مطلوب في كل سطر من سطور الفاتورة.");
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new SqliteValidationError(`كمية الصنف "${itemName}" يجب أن تكون أكبر من صفر.`);
    }
    if (!Number.isFinite(price) || price < 0) {
      throw new SqliteValidationError(`سعر الصنف "${itemName}" لا يمكن أن يكون سالبًا.`);
    }
    if (!Number.isFinite(discount) || discount < 0 || !Number.isFinite(bonus) || bonus < 0) {
      throw new SqliteValidationError(`الخصم أو البونص للصنف "${itemName}" غير صالح.`);
    }
    // Never value an operand that would change when persisted.
    if ([qty, price, bonus].some(value => value !== roundMoney(value, 4))) {
      throw new SqliteValidationError('الكمية والسعر والبونص تدعم أربع منازل عشرية كحد أقصى.');
    }
    let gross: number;
    try { gross = mulMoney(qty, price, 2); }
    catch (error) {
      if (error instanceof RangeError) throw new SqliteValidationError("قيمة سطر الفاتورة تتجاوز نطاق الدقة النقدية المدعوم.");
      throw error;
    }
    const roundedDiscount = roundMoney(discount, 2);
    if (toMinorUnits(roundedDiscount, 2) > toMinorUnits(gross, 2)) {
      throw new SqliteValidationError(`خصم السطر للصنف "${itemName}" يتجاوز قيمته الإجمالية.`);
    }
    const total = computeExactLineNet(qty, price, roundedDiscount, 2);
    const unitNumRaw = Number(line.unitNum ?? 1);
    if (![1, 2, 3].includes(unitNumRaw)) throw new SqliteValidationError('رقم وحدة الصنف غير صالح؛ اختر وحدة معرفة في بطاقته.');
    const unitNum = unitNumRaw as 1 | 2 | 3;

    lines.push({
      ...(line.inventoryItemId ? { inventoryItemId: line.inventoryItemId } : {}),
      ...(line.warehouseId ? { warehouseId: line.warehouseId } : {}),
      itemName,
      price,
      quantity: qty,
      discount: roundedDiscount,
      bonus,
      total,
      unit: String(line.unit || "حبة").trim().slice(0, 32) || "حبة",
      unitNum,
      details: String(line.details ?? "").trim().slice(0, 300),
    });
    linesTotalMinor += BigInt(toMinorUnits(total, 2));
  }

  const linesTotal = invoiceMinorAmount(linesTotalMinor);
  const taxAmount =
    headerInput.taxAmount !== undefined && headerInput.taxAmount !== null
      ? roundMoney(Number(headerInput.taxAmount), 2)
      : 0;
  const headerDiscount =
    headerInput.discount !== undefined && headerInput.discount !== null
      ? roundMoney(Number(headerInput.discount), 2)
      : 0;
  if (!Number.isFinite(taxAmount) || taxAmount < 0 || !Number.isFinite(headerDiscount) || headerDiscount < 0) {
    throw new SqliteValidationError("قيمة الضريبة أو الخصم الإجمالي يجب أن تكون رقمًا غير سالب.");
  }
  const expectedMinor = linesTotalMinor + BigInt(toMinorUnits(taxAmount, 2)) - BigInt(toMinorUnits(headerDiscount, 2));
  if (expectedMinor < 0n) {
    throw new SqliteValidationError("الخصم الإجمالي يتجاوز صافي قيمة الفاتورة.");
  }
  const expectedAmount = invoiceMinorAmount(expectedMinor);

  if (headerInput.amount !== undefined && headerInput.amount !== null) {
    if (!isStrictlyFiniteNumeric(headerInput.amount) || Number(headerInput.amount) < 0) {
      throw new SqliteValidationError("مبلغ الفاتورة غير صالح.");
    }
    const provided = roundMoney(Number(headerInput.amount), 2);
    const difference = BigInt(toMinorUnits(provided, 2)) - expectedMinor;
    if (difference > 1n || difference < -1n) {
      throw new SqliteValidationError(
        `إجمالي الفاتورة (${provided}) لا يطابق مجموع السطور المحسوب (${expectedAmount}).`,
      );
    }
  }

  return { lines, linesTotal, expectedAmount };
}

// A header-only edit or a draft saved by an earlier client must reconcile
// with the exact persisted operands before any inventory or GL movement.
function verifyDraftLines(
  db: DatabaseSync, workspace: string, id: string, amount: number, taxAmount: number, discount: number,
) {
  const rows = db.prepare(`SELECT item_name AS itemName, unit_num AS unitNum, quantity, price, discount, bonus, total
    FROM invoice_lines WHERE workspace_id=? AND entry_id=? ORDER BY id`).all(workspace, id) as InvoiceLineInput[];
  if (!rows.length) return;
  const { lines, expectedAmount } = normalizeAndReconcileInvoiceLines(rows, { amount, taxAmount, discount });
  if (lines.length !== rows.length || lines.some((line, i) => line.total !== rows[i].total) || expectedAmount !== amount) {
    throw new SqliteValidationError('إجمالي الفاتورة لا يطابق مجموع السطور المحفوظة.');
  }
}

function insertInvoiceLinesForEntry(
  db: DatabaseSync,
  workspaceId: string,
  entryId: string,
  defaultWarehouseId: string,
  lines: readonly NormalizedInvoiceLine[],
): void {
  if (lines.length === 0) return;
  const insLine = db.prepare(
    `INSERT INTO invoice_lines (
       workspace_id, entry_id, line_kind, inventory_item_id, warehouse_id, item_name,
       price, quantity, total, discount, bonus, unit, unit_num, unit_cost_at_sale, details
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const findItem = db.prepare("SELECT id, avg_cost FROM inventory_items WHERE workspace_id = ? AND id = ?");
  const findWh = db.prepare("SELECT id FROM warehouses WHERE workspace_id = ? AND id = ?");

  for (const line of lines) {
    const matchedItem = line.inventoryItemId
      ? (findItem.get(workspaceId, line.inventoryItemId) as { id: string; avg_cost: number } | undefined)
      : undefined;
    if (line.inventoryItemId && !matchedItem) {
      throw new SqliteValidationError('الصنف المرتبط ببند الفاتورة غير موجود في مساحة العمل.');
    }
    const lineWhIdRaw = line.warehouseId || defaultWarehouseId;
    const matchedWh = lineWhIdRaw
      ? (findWh.get(workspaceId, lineWhIdRaw) as { id: string } | undefined)
      : undefined;
    if (lineWhIdRaw && !matchedWh) throw new SqliteValidationError('مخزن بند الفاتورة غير موجود في مساحة العمل.');

    insLine.run(
      workspaceId,
      entryId,
      matchedItem ? "item" : "free",
      matchedItem?.id ?? null,
      matchedWh?.id ?? null,
      line.itemName,
      line.price,
      line.quantity,
      line.total,
      line.discount,
      line.bonus,
      line.unit,
      line.unitNum,
      matchedItem ? validatedStockCost(matchedItem.avg_cost ?? 0) : 0,
      line.details,
    );
  }
}

export function listWorkspaceInventoryRows(db: DatabaseSync, workspaceId: string): InventoryItemRecord[] {
  const inventoryRows = db
    .prepare("SELECT * FROM inventory_items WHERE workspace_id = ? ORDER BY name ASC")
    .all(workspaceId) as Record<string, unknown>[];
  const computedQtyByItem = new Map<string, number>();
  for (const row of db
    .prepare(
      `SELECT il.inventory_item_id AS item_id,
              SUM(CASE
                WHEN le.doc_type IN (3, 9, 4) OR (le.doc_type IS NULL AND ((le.kind = 'invoice' AND le.direction = 'credit') OR (le.kind = 'return' AND le.direction = 'credit')))
                  THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                WHEN le.doc_type IN (2, 7, 5) OR (le.doc_type IS NULL AND ((le.kind = 'invoice' AND le.direction = 'debit') OR (le.kind = 'return' AND le.direction = 'debit')))
                  THEN -(il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0
              END) AS net_qty
       FROM invoice_lines il
       JOIN ledger_entries le ON le.id = il.entry_id
       LEFT JOIN inventory_items ii ON ii.id = il.inventory_item_id
       WHERE le.workspace_id = ? AND le.deleted = 0 AND le.posting_status != 'draft' AND il.inventory_item_id IS NOT NULL AND il.line_kind = 'item'
         AND il.inventory_item_id IN (SELECT id FROM inventory_items WHERE workspace_id = ? AND quantity_unverified = 1)
       GROUP BY il.inventory_item_id`,
    )
    .all(workspaceId, workspaceId) as { item_id: string; net_qty: number }[]) {
    computedQtyByItem.set(row.item_id, roundMoney(Number(row.net_qty ?? 0), 4));
  }
  return inventoryRows.map((r) =>
    mapInventoryRow({
      ...r,
      ...(r.quantity_unverified && computedQtyByItem.has(String(r.id))
        ? { computed_quantity: computedQtyByItem.get(String(r.id)) }
        : {}),
    }),
  );
}

function normalizeLedgerFinancialNumbers<T extends Partial<LedgerEntryRecord>>(
  input: T,
  hasLines: boolean,
  kind: string,
): T {
  const clean = { ...input };
  if (input.amount !== undefined && input.amount !== null) {
    clean.amount = currencyInput(input.amount, "قيمة المبلغ يجب أن تكون رقمًا صحيحًا ومنتهيًا ضمن نطاق الدقة النقدية.");
    if (clean.amount < 0) {
      throw new SqliteValidationError("لا يُسمح بإدخال مبلغ سالب في القيود أو المستندات المالية.");
    }
    if (clean.amount === 0 && !hasLines && isFinancialPostingKind(kind)) {
      throw new SqliteValidationError("مبلغ العملية المالية يجب أن يكون أكبر من صفر.");
    }
  } else if (!hasLines && isFinancialPostingKind(kind)) {
    throw new SqliteValidationError("مبلغ العملية المالية مطلوب ويجب أن يكون أكبر من صفر.");
  }
  if (input.exchangeRate !== undefined) {
    clean.exchangeRate = financialField(input.exchangeRate, "سعر الصرف يجب أن يكون رقمًا موجبًا وصالحًا.");
    // The existing ledger sanitizer clamps smaller rates; reject rather than change the value silently.
    if (clean.exchangeRate < 0.0001) throw new SqliteValidationError("سعر الصرف يجب ألا يقل عن 0.0001.");
  }
  for (const [key, label] of [["discount", "الخصم"], ["taxAmount", "الضريبة"], ["paidAmount", "المبلغ المدفوع جزئيًا"]] as const) {
    if (input[key] !== undefined && input[key] !== null) {
      const value = currencyInput(input[key], `قيمة ${label} يجب أن تكون رقمًا صالحًا غير سالب.`);
      if (value < 0) throw new SqliteValidationError(`قيمة ${label} يجب أن تكون رقمًا غير سالب.`);
      clean[key] = value;
    }
  }
  return clean;
}

const salePostingRoles = {
  revenue: { name: 'إيراد المبيعات', category: 'sales', isCash: false },
  cost: { name: 'تكلفة البضاعة المباعة', category: 'purchases', isCash: false },
  inventory: { name: 'المخزون', category: 'shop', isCash: false },
  tax: { name: 'ضريبة القيمة المضافة', category: 'shop', isCash: false },
  purchases: { name: 'المشتريات والمصروفات', category: 'purchases', isCash: false },
  stockVariance: { name: 'فروقات جرد المخزون', category: 'shop', isCash: false },
  purchaseVariance: { name: 'فروقات مردود المشتريات', category: 'purchases', isCash: false },
  balanceVoucher: { name: 'تسوية الأرصدة', category: 'shop', isCash: false },
  opening: { name: 'الأرصدة الافتتاحية', category: 'shop', isCash: false },
  currencyClearing: { name: 'وسيط مصارفة العملات', category: 'shop', isCash: false },
  transferClearing: { name: 'وسيط تحويلات الصناديق', category: 'shop', isCash: false },
  cash: { name: 'الصندوق النظامي', category: 'shop', isCash: true },
} as const;

function stockSaleRole(db: DatabaseSync, workspace: string, role: keyof typeof salePostingRoles, currency = 'ريال') {
  const row = db.prepare(`SELECT id, is_cash_account, category FROM accounts
    WHERE workspace_id=? AND currency=? AND system_posting_role=?`).get(workspace, currency, role);
  const { name, category, isCash } = salePostingRoles[role];
  if (row) {
    if (Boolean(row.is_cash_account) !== isCash || row.category !== category) {
      throw new SqliteValidationError('حساب الترحيل النظامي غير صالح.');
    }
    return String(row.id);
  }
  const nextCode = Number(db.prepare('SELECT COALESCE(MAX(code_number),0)+1 AS n FROM accounts WHERE workspace_id=?').get(workspace)?.n);
  const account = upsertAccountRow(db, workspace, {
    name: `${name} — ${currency}`, category, currency, openingBalance: 0, codeNumber: nextCode,
    isCashAccount: isCash,
    note: `nasqo:system:${role}`,
  });
  db.prepare('UPDATE accounts SET system_posting_role=? WHERE workspace_id=? AND id=?').run(role, workspace, account.id);
  return account.id;
}

// Legacy registers may have no account mapping. Use the currency role only
// in that case; never redirect funds away from a selected, mapped register.
function registerPostingAccount(db: DatabaseSync, workspace: string, box: unknown, currency: string) {
  if (box == null) return undefined;
  const row = db.prepare(`SELECT cb.account_id, a.id FROM cashboxes cb LEFT JOIN accounts a
    ON a.id=cb.account_id AND a.workspace_id=cb.workspace_id AND a.is_cash_account=1 AND a.currency=cb.currency_code
    WHERE cb.id=? AND cb.workspace_id=? AND cb.currency_code=? AND cb.state=1`).get(Number(box), workspace, currency);
  if (!row || (row.account_id != null && !row.id)) {
    throw new SqliteValidationError('الصندوق أو حسابه غير صالح للترحيل بعملة المستند.');
  }
  return row.id ? String(row.id) : undefined;
}

/** Posts balanced double-entry journal entries for all supported native financial documents. */
function postSupportedStockSaleJournal(
  db: DatabaseSync,
  workspace: string,
  id: string,
  stockImpact?: Map<string, StockDeltaImpact>,
) {
  const e = db.prepare('SELECT * FROM ledger_entries WHERE workspace_id=? AND id=?').get(workspace, id);
  if (!e || e.source_origin !== 'native' || e.deleted || e.posting_status === 'draft') return;
  const kind = String(e.kind ?? '');
  if (!isFinancialPostingKind(kind)) return;
  const existingJournal = db.prepare('SELECT id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?').get(workspace, id);
  if (existingJournal) return;

  const amount = roundMoney(Number(e.amount ?? 0), 2);
  if (!Number.isFinite(amount) || amount <= 0) return;
  const amountMinor = toMinorUnits(amount, 2);
  if (!Number.isSafeInteger(amountMinor)) throw new SqliteValidationError('إجمالي المستند يتجاوز نطاق الدقة المدعوم.');

  const currency = String(e.currency ?? 'ريال');
  const exchangeRate = Number(e.exchange_rate ?? 1);
  const date = parseNormalizedDate(String(e.entry_date)).iso;
  if (!date) throw new SqliteValidationError('أدخل تاريخًا ميلاديًا صالحًا قبل ترحيل القيد.');

  const direction = String(e.direction ?? 'debit');
  const payment = String(e.payment ?? 'credit');
  const tax = roundMoney(Number(e.tax_amount ?? 0), 2);
  const taxMinor = toMinorUnits(tax, 2);
  if (taxMinor < 0 || taxMinor > amountMinor) throw new SqliteValidationError('قيمة الضريبة غير صالحة للترحيل.');
  const netMinor = amountMinor - taxMinor;
  const net = fromMinorUnits(netMinor, 2);

  const primaryAcc = db.prepare('SELECT id, currency, is_cash_account, system_posting_role FROM accounts WHERE id=? AND workspace_id=?')
    .get(String(e.account_id), workspace) as Record<string, unknown> | undefined;
  if (!primaryAcc || String(primaryAcc.currency) !== currency) {
    throw new SqliteValidationError('عملة الحساب الأساسي لا تطابق عملة المستند.');
  }
  const register = payment === 'cash' ? registerPostingAccount(db, workspace, e.cashbox_id, currency) : undefined;

  // A remittance is a single party/register movement. The two-account
  // cash-transfer service books its separate reciprocal GL legs internally.
  const remittance = kind === 'transfer';
  const exchange = kind === 'currency';
  const opening = kind === 'opening';
  if (remittance || exchange || opening) {
    const cash = payment === 'cash';
    if ((remittance && !cash) || (opening && cash) || (!cash && payment !== 'balance') ||
        cash !== (e.cashbox_id != null) || Boolean(e.settled_on_receipt) !== (exchange && cash) ||
        (exchange && !cash && primaryAcc.is_cash_account) ||
        e.doc_type != null || taxMinor || e.discount || e.paid_amount ||
        db.prepare('SELECT 1 FROM invoice_lines WHERE workspace_id=? AND entry_id=?').get(workspace, id)) {
      throw new SqliteValidationError('تحقق من نوع التسوية والصندوق وبنود المستند قبل الترحيل.');
    }
  }

  if (kind === 'voucher' || kind === 'simple-entry' || remittance || opening || exchange) {
    const explicitOtherId = e.counterpart_account_id ? String(e.counterpart_account_id).trim() : '';
    let otherId = explicitOtherId;
    let subjectId = String(primaryAcc.id);
    if (exchange || opening) {
      if (explicitOtherId) throw new SqliteValidationError('يحدد النظام الحساب المقابل لهذا المستند.');
      // The exchange payload is already converted. Only the target currency
      // is evidenced, so book it once, without inferring source cash or profit.
      if (exchange && payment === 'cash') subjectId = register ?? stockSaleRole(db, workspace, 'cash', currency);
      otherId = stockSaleRole(db, workspace, opening ? 'opening' : 'currencyClearing', currency);
    } else if (explicitOtherId) {
      const otherRow = db.prepare('SELECT id, currency, is_cash_account FROM accounts WHERE id=? AND workspace_id=?').get(explicitOtherId, workspace) as Record<string, unknown> | undefined;
      if (!otherRow) {
        throw new SqliteValidationError('الحساب المقابل المحدد غير موجود في قاعدة البيانات.');
      }
      if (remittance && !otherRow.is_cash_account) throw new SqliteValidationError('اختر حسابًا نقديًا للحوالة.');
      if (String(otherRow.currency) !== currency) {
        throw new SqliteValidationError('عملة الحساب المقابل لا تطابق عملة المستند.');
      }
      if (explicitOtherId === String(primaryAcc.id)) {
        throw new SqliteValidationError('لا يمكن أن يكون الحساب المقابل هو نفس الحساب الأساسي.');
      }
    } else if ((kind === 'voucher' || remittance) && payment === 'cash') {
      otherId = register ?? stockSaleRole(db, workspace, 'cash', currency);
    } else if (kind === 'voucher' && payment === 'balance') {
      otherId = stockSaleRole(db, workspace, 'balanceVoucher', currency);
    }
    if (!otherId || otherId === subjectId) {
      if (kind === 'simple-entry') {
        throw new SqliteValidationError('القيد البسيط يتطلب حسابًا مقابلًا صالحًا بنفس العملة ومختلفًا عن الحساب الأساسي.');
      }
      throw new SqliteValidationError('يتطلب السند حساب تسوية مختلفًا عن الحساب الأساسي.');
    }
    if (!exchange && register && register !== otherId) {
      throw new SqliteValidationError('الحساب المقابل لا يطابق حساب الصندوق المحدد.');
    }
    if (remittance && !explicitOtherId) {
      db.prepare(`UPDATE ledger_entries SET counterpart_account_id=?,
        counterpart_account_name=(SELECT name FROM accounts WHERE workspace_id=? AND id=?)
        WHERE workspace_id=? AND id=?`).run(otherId, workspace, otherId, workspace, id);
    }
    const legs = direction === 'debit'
      ? [{ accountId: subjectId, debit: amount }, { accountId: otherId, credit: amount }]
      : [{ accountId: otherId, debit: amount }, { accountId: subjectId, credit: amount }];
    const journal = insertJournalEntryRow(db, workspace, {
      entryDate: date,
      description: `ترحيل ${String(e.type_label ?? 'قيد')} #${e.entry_number}`,
      currency,
      exchangeRate,
      lines: legs,
    });
    db.prepare('UPDATE journal_entries SET source_ledger_id=? WHERE workspace_id=? AND id=?').run(id, workspace, journal.id);
    return;
  }

  const rows = db.prepare(`SELECT l.id, l.inventory_item_id, l.quantity, l.bonus, l.unit_num, l.line_kind,
      i.count2, i.count3, i.avg_cost, i.currency_code, i.quantity_unverified
    FROM invoice_lines l LEFT JOIN inventory_items i ON i.id=l.inventory_item_id AND i.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND l.entry_id=? ORDER BY l.id`).all(workspace, id);
  const hasStockLines = rows.some(r => r.line_kind === 'item');
  const isSaleInvoice = kind === 'invoice' && direction === 'debit';
  const isPurchaseInvoice = kind === 'invoice' && direction === 'credit';
  const isSaleReturn = kind === 'return' && direction === 'credit';
  const isPurchaseReturn = kind === 'return' && direction === 'debit';

  // A missing verified balance skips the physical issue. An amount in another
  // currency cannot be assigned to this item's minor-unit valuation at par.
  if (rows.some(r => r.line_kind === 'item' && (r.currency_code !== currency || r.quantity_unverified))) {
    throw new SqliteValidationError('تحقق من عملة الصنف واعتماد رصيده وتكلفته قبل الترحيل.');
  }

  // Preserve strict validation for classic credit stock sales in base currency
  if (isSaleInvoice && payment === 'credit' && hasStockLines && currency === 'ريال' && exchangeRate === 1 && taxMinor === 0 && Number(e.paid_amount ?? 0) === 0) {
    if (e.settled_on_receipt || e.cashbox_id != null) {
      throw new SqliteValidationError('لا تربط فاتورة بيع آجلة غير مسددة بصندوق أو تسوية نقدية.');
    }
    if (primaryAcc.is_cash_account || primaryAcc.system_posting_role != null) {
      throw new SqliteValidationError('حساب العميل يجب أن يكون غير نقدي ومن نفس عملة الفاتورة.');
    }
  }

  // Compute exact stock cost minor units from stockImpact or item lines
  let costs = 0;
  if (hasStockLines && (isSaleInvoice || isSaleReturn)) {
    const unitsByItem = new Map<string, { units: number; cost: number; firstLineId: number }>();
    for (const r of rows.filter(r => r.line_kind === 'item')) {
      const itemId = String(r.inventory_item_id);
      const impact = stockImpact?.get(itemId);
      const cost = impact ? impact.unitCostBeforeSale : Number(r.avg_cost);
      if (isSaleInvoice && (!Number.isFinite(cost) || cost < 0)) {
        throw new SqliteValidationError('تحقق من عملة الصنف واعتماد رصيده وتكلفته قبل البيع.');
      }
      if (!Number.isFinite(cost) || cost < 0) continue;
      const units = roundMoney(mulMoney(Number(r.quantity), unitMultiplierForItem(Number(r.unit_num), Number(r.count2), Number(r.count3)), 4) + Number(r.bonus), 4);
      if (!Number.isFinite(units) || units <= 0) throw new SqliteValidationError('كمية الصنف غير صالحة للترحيل.');
      const prev = unitsByItem.get(itemId);
      unitsByItem.set(itemId, {
        units: addMoney(prev?.units ?? 0, units, 4),
        cost,
        firstLineId: prev?.firstLineId ?? Number(r.id),
      });
    }
    const setLineCost = db.prepare('UPDATE invoice_lines SET posted_cost_minor=? WHERE workspace_id=? AND id=?');
    for (const [itemId, { units, cost, firstLineId }] of unitsByItem.entries()) {
      const impact = stockImpact?.get(itemId);
      const leg = impact
        ? (isSaleInvoice ? impact.issueMinor : impact.addedMinor)
        : toMinorUnits(mulMoney(units, cost, 2), 2);
      setLineCost.run(leg, workspace, firstLineId);
      costs += leg;
      if (!Number.isSafeInteger(leg) || !Number.isSafeInteger(costs)) {
        throw new SqliteValidationError('تكلفة البيع تتجاوز نطاق الدقة المدعوم.');
      }
    }
  }

  const cashAccountId = payment === 'cash'
    ? register ?? (primaryAcc.is_cash_account ? String(primaryAcc.id) : stockSaleRole(db, workspace, 'cash', currency))
    : String(primaryAcc.id);

  const lines: Array<{ accountId: string; debit?: number; credit?: number }> = [];
  if (isSaleInvoice) {
    const revenue = stockSaleRole(db, workspace, 'revenue', currency);
    if (payment === 'credit' && hasStockLines && currency === 'ريال' && e.counterpart_account_id && e.counterpart_account_id !== revenue) {
      throw new SqliteValidationError('حساب إيراد البيع يحدده النظام؛ راجع الحساب المقابل.');
    }
    lines.push({ accountId: cashAccountId, debit: amount });
    if (netMinor > 0) lines.push({ accountId: revenue, credit: net });
    if (taxMinor > 0) lines.push({ accountId: stockSaleRole(db, workspace, 'tax', currency), credit: tax });
    if (costs > 0) {
      lines.push(
        { accountId: stockSaleRole(db, workspace, 'cost', currency), debit: fromMinorUnits(costs, 2) },
        { accountId: stockSaleRole(db, workspace, 'inventory', currency), credit: fromMinorUnits(costs, 2) },
      );
    }
  } else if (isPurchaseInvoice) {
    const debitAcc = hasStockLines
      ? stockSaleRole(db, workspace, 'inventory', currency)
      : stockSaleRole(db, workspace, 'purchases', currency);
    if (netMinor > 0) lines.push({ accountId: debitAcc, debit: net });
    if (taxMinor > 0) lines.push({ accountId: stockSaleRole(db, workspace, 'tax', currency), debit: tax });
    lines.push({ accountId: cashAccountId, credit: amount });
  } else if (isSaleReturn) {
    const revenue = stockSaleRole(db, workspace, 'revenue', currency);
    if (netMinor > 0) lines.push({ accountId: revenue, debit: net });
    if (taxMinor > 0) lines.push({ accountId: stockSaleRole(db, workspace, 'tax', currency), debit: tax });
    lines.push({ accountId: cashAccountId, credit: amount });
    if (costs > 0) {
      lines.push(
        { accountId: stockSaleRole(db, workspace, 'inventory', currency), debit: fromMinorUnits(costs, 2) },
        { accountId: stockSaleRole(db, workspace, 'cost', currency), credit: fromMinorUnits(costs, 2) },
      );
    }
  } else if (isPurchaseReturn) {
    lines.push({ accountId: cashAccountId, debit: amount });
    if (hasStockLines) {
      // The supplier refund and the carrying value actually removed may
      // differ, particularly for unlinked returns issued at weighted cost.
      let issued = 0;
      for (const item of new Set(rows.filter(r => r.line_kind === 'item').map(r => String(r.inventory_item_id)))) {
        const movement = stockImpact?.get(item);
        if (!movement || !Number.isSafeInteger(issued + movement.issueMinor)) {
          throw new SqliteValidationError('تعذّر التحقق من تكلفة الأصناف المصروفة في مردود الشراء.');
        }
        issued += movement.issueMinor;
      }
      if (issued > 0) lines.push({ accountId: stockSaleRole(db, workspace, 'inventory', currency), credit: fromMinorUnits(issued) });
      const difference = issued - netMinor;
      if (difference) {
        const accountId = stockSaleRole(db, workspace, 'purchaseVariance', currency);
        lines.push(difference > 0 ? { accountId, debit: fromMinorUnits(difference) } : { accountId, credit: fromMinorUnits(-difference) });
      }
    } else if (netMinor > 0) {
      lines.push({ accountId: stockSaleRole(db, workspace, 'purchases', currency), credit: net });
    }
    if (taxMinor > 0) lines.push({ accountId: stockSaleRole(db, workspace, 'tax', currency), credit: tax });
  }

  if (lines.length < 2) return;
  const journal = insertJournalEntryRow(db, workspace, {
    entryDate: date,
    description: `ترحيل ${String(e.type_label ?? 'فاتورة')} #${e.entry_number}`,
    currency,
    exchangeRate,
    lines,
  });
  db.prepare('UPDATE journal_entries SET source_ledger_id=? WHERE workspace_id=? AND id=?').run(id, workspace, journal.id);
}

function invoicePayment(raw: unknown, amount: number, kind: string, payment: string) {
  const value = financialField(raw ?? 0, 'مبلغ الدفعة غير صالح.', 2);
  const paid = roundMoney(value, 2);
  if (value < 0 || (value > 0 && (paid === 0 || kind !== 'invoice' || payment !== 'credit'))) {
    throw new SqliteValidationError('أدخل دفعة موجبة لفاتورة آجلة فقط.');
  }
  if (toMinorUnits(paid, 2) > toMinorUnits(amount, 2)) {
    throw new SqliteValidationError('المبلغ المدفوع جزئيًا لا يمكن أن يتجاوز إجمالي الفاتورة.');
  }
  return paid;
}

export function insertLedgerEntryRow(
  db: DatabaseSync,
  workspaceId: string,
  input: Partial<LedgerEntryRecord> & { accountId: string; accountName: string; lines?: InvoiceLineInput[] },
): LedgerEntryRecord {
  return writeLedgerEntry(db, workspaceId, input, 'single');
}

function writeLedgerEntry(
  db: DatabaseSync, workspaceId: string, input: Parameters<typeof insertLedgerEntryRow>[2],
  route: 'single' | 'cash-pair',
): LedgerEntryRecord {
  const idempotencyKey = postingOperationKey(input.idempotencyKey);

  const explicitId = input.id && !input.id.includes("/") ? String(input.id).trim() : "";

  const postingStatus: "draft" | "posted" =
    input.postingStatus === "draft" ? "draft" : "posted";

  const hasLines = Array.isArray(input.lines) && input.lines.length > 0;
  const resolvedKind = isValidLedgerKind(input.kind ?? "") ? input.kind! : "voucher";
  if (resolvedKind === 'currency' && input.exchangeRate === undefined) {
    throw new SqliteValidationError('أدخل سعر الصرف المعتمد لإتمام المصارفة.');
  }
  input = normalizeLedgerFinancialNumbers(input, hasLines, resolvedKind);

  const clean = sanitizeLedgerPayload({
    ...input, ownerId: workspaceId,
    entryDate: String(input.entryDate ?? "").trim() || workspaceBusinessDate(db, workspaceId),
  });
  const cleanDiscount =
    input.discount !== undefined && input.discount !== null ? roundMoney(Number(input.discount), 2) : 0;
  const cleanTaxAmount =
    input.taxAmount !== undefined && input.taxAmount !== null ? roundMoney(Number(input.taxAmount), 2) : 0;

  const { lines, expectedAmount } = normalizeAndReconcileInvoiceLines(input.lines, {
    amount: input.amount !== undefined ? roundMoney(Number(input.amount), 2) : undefined,
    taxAmount: cleanTaxAmount,
    discount: cleanDiscount,
  });
  const finalAmount = expectedAmount !== null ? expectedAmount : roundMoney(clean.amount, 2);

  if (isFinancialPostingKind(clean.kind) && toMinorUnits(finalAmount, 2) <= 0) {
    throw new SqliteValidationError("مبلغ القيد المالي يجب أن يكون أكبر من صفر.");
  }

  const paidAmount = invoicePayment(input.paidAmount, finalAmount, clean.kind, clean.payment);

  const docType = inferDocTypeForLedger(clean.kind, clean.direction, clean.invoiceContent, input.docType);
  const isPurchaseInbound =
    clean.kind === "invoice" &&
    (docType === 3 || docType === 9 || (docType === null && clean.direction === "credit"));

  const originalInvoiceId = salesReturnReference(input.originalInvoiceId);
  if (clean.kind === 'voucher' && originalInvoiceId) {
    throw new SqliteValidationError('ربط سند دفعة الفاتورة يتم تلقائيًا عند ترحيل الفاتورة.');
  }
  const requestedNumber = requestedDocumentNumber(input.entryNumber);
  const requestFingerprint = (entryNumber: number, entryDate = clean.entryDate) => ledgerPostingFingerprint({ ...clean, entryNumber, entryDate, amount: finalAmount,
    discount: cleanDiscount, taxAmount: cleanTaxAmount, paidAmount, docType, postingStatus,
    dueDate: clean.dueDate || null, expenseCategory: clean.expenseCategory || null,
    cashboxId: input.cashboxId ?? null,
  }, lines);
  const requireSameRequest = (row: Record<string, unknown>) => {
    if (clean.kind === 'transfer') {
      const journal = db.prepare('SELECT transfer_peer_id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?')
        .get(workspaceId, String(row.id));
      if (journal && Boolean(journal.transfer_peer_id) !== (route === 'cash-pair')) {
        throw new SqliteValidationError('معرّف الطلب يخص نوعًا آخر من التحويلات.', 409);
      }
    }
    // Resolve an omitted date exactly once. A retry after midnight must not
    // acquire today's date, while an explicit change remains a conflict.
    const date = String(input.entryDate ?? "").trim() ? clean.entryDate : String(row.entry_date);
    if ((row.request_fingerprint || storedLedgerFingerprint(db, workspaceId, row)) !== requestFingerprint(requestedNumber ?? Number(row.entry_number), date) ||
        input.settledOnReceipt !== undefined && Boolean(row.settled_on_receipt) !== Boolean(input.settledOnReceipt)) {
      throw new SqliteValidationError('معرّف الطلب مستخدم لبيانات مختلفة؛ راجع المستند المحفوظ قبل إنشاء طلب جديد.', 409);
    }
    if (clean.kind === "return" && clean.direction === "debit" && salesReturnReference(row.original_invoice_id) !== originalInvoiceId)
      throw new SqliteValidationError("معرّف الطلب مرتبط بفاتورة شراء أصلية مختلفة.", 409);
    if (clean.kind === "return" && clean.direction === "credit") {
      const saved = salesReturnReference(row.original_invoice_id) ??
        historicalSaleById(db, workspaceId, salesReturnReference(row.document_number))?.id ?? null;
      const requested = originalInvoiceId ??
        historicalSaleById(db, workspaceId, salesReturnReference(clean.documentNumber))?.id ?? null;
      if (saved !== requested) throw new SqliteValidationError("معرّف الطلب مرتبط بفاتورة بيع أصلية مختلفة.", 409);
    }
  };

  const runWrite = (): LedgerEntryRecord => {
    ensureEmptyWorkspace(db, workspaceId);
    // 1. Idempotency checks inside BEGIN IMMEDIATE so duplicate retries never double-post
    if (explicitId) {
      if (idempotencyKey) {
        const byKey = db.prepare('SELECT id FROM ledger_entries WHERE workspace_id=? AND idempotency_key=?').get(workspaceId, idempotencyKey);
        if (byKey && byKey.id !== explicitId) throw new SqliteValidationError('معرّف الطلب مرتبط بمستند آخر؛ راجع المستند المحفوظ.', 409);
      }
      const existingRow = db
        .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, explicitId) as Record<string, unknown> | undefined;
      if (existingRow) {
        requireSameRequest(existingRow);
        const cntRow = db
          .prepare("SELECT COUNT(*) AS cnt FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?")
          .get(workspaceId, explicitId) as { cnt: number } | undefined;
        return mappedDocument(db, { ...existingRow, line_count: Number(cntRow?.cnt ?? 0) });
      }
    }
    if (idempotencyKey) {
      const existingByKey = db
        .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND idempotency_key = ?")
        .get(workspaceId, idempotencyKey) as Record<string, unknown> | undefined;
      if (existingByKey) {
        requireSameRequest(existingByKey);
        const cntRow = db
          .prepare("SELECT COUNT(*) AS cnt FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?")
          .get(workspaceId, String(existingByKey.id)) as { cnt: number } | undefined;
        return mappedDocument(db, { ...existingByKey, line_count: Number(cntRow?.cnt ?? 0) });
      }
    }

    // A matching idempotent retry has already returned. Never interpret a
    // missing foreign quote as confirmed parity on a new document.
    if (isFinancialPostingKind(clean.kind)) requirePostingRate(db, workspaceId, clean.currency, input.exchangeRate);
    // 2. Fiscal period lock enforcement
    if (postingStatus === "posted" && isFinancialPostingKind(clean.kind)) {
      assertNotInClosedPeriod(db, workspaceId, clean.entryDate);
    }

    // 3. Validate primary & counterpart accounts exist
    const accRow = db
      .prepare("SELECT id, is_cash_account FROM accounts WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, clean.accountId) as { id: string; is_cash_account: number } | undefined;
    if (!accRow) {
      throw new SqliteValidationError("الحساب المرتبط بالقيد غير موجود في قاعدة البيانات.");
    }
    if (clean.counterpartAccountId) {
      if (clean.counterpartAccountId === clean.accountId) {
        throw new SqliteValidationError("لا يمكن أن يكون الحساب المقابل مطابقًا للحساب الأساسي.");
      }
      const counterRow = db
        .prepare("SELECT id FROM accounts WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, clean.counterpartAccountId) as { id: string } | undefined;
      if (!counterRow) {
        throw new SqliteValidationError("الحساب المقابل غير موجود في قاعدة البيانات.");
      }
    }

    let cashboxId: number | null = null;
    if (typeof input.cashboxId === "number" && Number.isFinite(input.cashboxId)) {
      const cb = db
        .prepare("SELECT id FROM cashboxes WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, input.cashboxId) as { id: number } | undefined;
      if (!cb) {
        throw new SqliteValidationError("الصندوق المحدد غير موجود في قاعدة البيانات.");
      }
      cashboxId = cb.id;
    }

    const id = explicitId || makeId("ent");
    const createdAtMs = Date.now();
    const settled =
      input.settledOnReceipt !== undefined
        ? Boolean(input.settledOnReceipt)
        : Boolean((accRow.is_cash_account || clean.kind === "currency") && clean.payment === "cash" && clean.kind !== "transfer");
    const rawDain = settled ? finalAmount : clean.direction === "debit" ? finalAmount : 0;
    const rawMadin = settled ? finalAmount : clean.direction === "credit" ? finalAmount : 0;

    const verifiedSourceId = postingStatus === "posted" ? validateSalesReturnPosting(db, workspaceId, {
      kind: clean.kind, direction: clean.direction, deleted: clean.deleted, account_id: clean.accountId,
      currency: clean.currency, exchange_rate: clean.exchangeRate, document_number: clean.documentNumber,
      original_invoice_id: originalInvoiceId,
    }, lines.some(line => !!line.inventoryItemId)) : null;
    if (verifiedSourceId && input.currency !== undefined && input.currency !== clean.currency) {
      throw new SqliteValidationError("عملة المردود غير صالحة.");
    }

    clean.entryNumber = reserveDocumentNumber(db, workspaceId, "ledger", requestedNumber);
    db.prepare(
      `INSERT INTO ledger_entries (
         id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name,
         cashbox_id, kind, type_label, payment, direction, amount, raw_dain, raw_madin, settled_on_receipt,
         currency, exchange_rate, discount, tax_amount, details, document_number, warehouse_id, warehouse_name, invoice_content,
         entry_number, deleted, entry_date, due_date, expense_category, delivery_days, doc_type,
         source_origin, posting_status, idempotency_key, paid_amount, created_at_ms, legacy_ref, original_invoice_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'native', ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, workspaceId, clean.accountId, clean.accountName, clean.counterpartAccountId, clean.counterpartAccountName,
      cashboxId, clean.kind, clean.typeLabel, clean.payment, clean.direction, finalAmount, rawDain, rawMadin, settled ? 1 : 0,
      clean.currency, clean.exchangeRate, cleanDiscount, cleanTaxAmount, clean.details, clean.documentNumber, clean.warehouseId, clean.warehouseName,
      clean.invoiceContent, clean.entryNumber, clean.deleted ? 1 : 0, clean.entryDate, clean.dueDate ?? null,
      clean.expenseCategory ?? null, clean.deliveryDays ?? null, docType, postingStatus, idempotencyKey, paidAmount, createdAtMs, clean.legacyRef ?? null, verifiedSourceId ?? originalInvoiceId,
    );
    db.prepare('UPDATE ledger_entries SET request_fingerprint=? WHERE workspace_id=? AND id=?').run(requestFingerprint(clean.entryNumber), workspaceId, id);

    let stockImpact: Map<string, StockDeltaImpact> | undefined;
    if (lines.length > 0) {
      insertInvoiceLinesForEntry(db, workspaceId, id, clean.warehouseId, lines);
      if (postingStatus === "posted" && !clean.deleted) {
        const sign = stockSignForEntry(clean.kind, clean.direction, docType);
        stockImpact = applyEntryLinesStockDelta(db, workspaceId, id, sign, nowIso(), {
          updateWacOnInbound: isPurchaseInbound,
        });
      }
    }
    if (postingStatus === "posted" && !clean.deleted && route === 'single') {
      postSupportedStockSaleJournal(db, workspaceId, id, stockImpact);
      createPartialPaymentVoucherIfNeeded(db, workspaceId, id, createdAtMs);
    }

    writeAudit(db, workspaceId, workspaceId, "ledger_entries", id, "insert", {
      entryNumber: clean.entryNumber,
      amount: finalAmount,
      postingStatus,
      linesCount: lines.length,
    });

    const row = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, id) as Record<string, unknown>;
    return mappedDocument(db, { ...row, line_count: lines.length });
  };

  return withTransaction(db, runWrite);
}

function createPartialPaymentVoucherIfNeeded(
  db: DatabaseSync,
  workspaceId: string,
  invoiceId: string,
  createdAtMs: number,
): void {
  const inv = db
    .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, invoiceId) as Record<string, unknown> | undefined;
  if (!inv || inv.deleted || String(inv.posting_status ?? "") !== "posted") return;
  const finalAmount = roundMoney(Number(inv.amount ?? 0), 2);
  const paidAmount = invoicePayment(inv.paid_amount, finalAmount, String(inv.kind), String(inv.payment));
  if (paidAmount === 0) return;
  const settlement = paidAmount === finalAmount ? 'دفعة كاملة' : 'دفعة جزئية';

  const direction = String(inv.direction ?? "debit");
  const voucherDirection: "debit" | "credit" = direction === "debit" ? "credit" : "debit";
  const expectedCurrency = String(inv.currency ?? "ريال");
  const expectedRate = Number(inv.exchange_rate ?? 1);
  const voucherId = `ppv:${invoiceId}`;
  // Replays return before this stage. A pre-existing ID at first posting
  // belongs to another document, even if its amounts happen to match.
  if (db.prepare("SELECT 1 FROM ledger_entries WHERE workspace_id=? AND id=?").get(workspaceId, voucherId)) {
    throw new SqliteValidationError("تعارض في معرّف سند الدفعة الجزئية مع مستند قائم.");
  }
  const voucherLabel = voucherDirection === "credit" ? `سند قبض (${settlement})` : `سند صرف (${settlement})`;
  const vRawDain = voucherDirection === "debit" ? paidAmount : 0;
  const vRawMadin = voucherDirection === "credit" ? paidAmount : 0;
  const entryNumber = Number(inv.entry_number ?? 0);
  db.prepare(
    `INSERT INTO ledger_entries (
       id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name,
       cashbox_id, kind, type_label, payment, direction, amount, raw_dain, raw_madin, settled_on_receipt,
       currency, exchange_rate, discount, tax_amount, details, document_number, warehouse_id, warehouse_name, invoice_content,
       entry_number, deleted, entry_date, doc_type, source_origin, posting_status, created_at_ms, original_invoice_id
     ) VALUES (?, ?, ?, ?, '', '', ?, 'voucher', ?, 'cash', ?, ?, ?, ?, 0, ?, ?, 0, 0, ?, ?, '', '', 'none', ?, 0, ?, 1, 'native', 'posted', ?, ?)`,
  ).run(
    voucherId,
    workspaceId,
    String(inv.account_id),
    String(inv.account_name ?? ""),
    inv.cashbox_id == null ? null : Number(inv.cashbox_id),
    voucherLabel,
    voucherDirection,
    paidAmount,
    vRawDain,
    vRawMadin,
    expectedCurrency,
    expectedRate,
    `${settlement} على ${String(inv.type_label ?? "فاتورة")} رقم #${entryNumber}`,
    String(inv.document_number || entryNumber),
    reserveDocumentNumber(db, workspaceId, "ledger"),
    String(inv.entry_date ?? ""),
    createdAtMs + 1,
    invoiceId,
  );
  postSupportedStockSaleJournal(db, workspaceId, voucherId);
  writeAudit(db, workspaceId, workspaceId, "ledger_entries", voucherId, "insert_partial_payment", {
    invoiceEntryId: invoiceId,
    paidAmount,
  });
}

function assertMutablePostingState(status: string): void {
  if (status === "historical_unposted") {
    throw new SqliteValidationError("هذه حركة تاريخية غير مرحّلة. احتُفظ بها للمراجعة دون تغيير الأرصدة.");
  }
}

export function postDraftLedgerEntryRow(
  db: DatabaseSync,
  workspaceId: string,
  entryId: string,
): LedgerEntryRecord {
  return withTransaction(db, () => {
    const existing = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, entryId) as Record<string, unknown> | undefined;
    if (!existing) {
      throw new SqliteValidationError("القيد المطلوب ترحيله غير موجود.");
    }
    const status = String(existing.posting_status ?? "posted");
    assertMutablePostingState(status);
    if (status === "posted") {
      const cntRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?")
        .get(workspaceId, entryId) as { cnt: number } | undefined;
      return mappedDocument(db, { ...existing, line_count: Number(cntRow?.cnt ?? 0) });
    }
    if (status !== "draft") {
      throw new SqliteValidationError("لا يمكن ترحيل قيد تم عكسه مسبقًا.");
    }
    const kind = String(existing.kind ?? "");
    const direction = String(existing.direction ?? "debit");
    const docType = existing.doc_type !== null && existing.doc_type !== undefined ? Number(existing.doc_type) : null;
    if (isFinancialPostingKind(kind)) {
      assertNotInClosedPeriod(db, workspaceId, String(existing.entry_date ?? ""));
      if (existing.source_origin === 'native') {
        verifyDraftLines(db, workspaceId, entryId, Number(existing.amount), Number(existing.tax_amount ?? 0), Number(existing.discount ?? 0));
      }
    }

    const hasStock = !!db.prepare("SELECT 1 FROM invoice_lines WHERE workspace_id=? AND entry_id=? AND line_kind='item' LIMIT 1").get(workspaceId, entryId);
    const verifiedSourceId = validateSalesReturnPosting(db, workspaceId, existing, hasStock);
    db.prepare(
      "UPDATE ledger_entries SET posting_status = 'posted', original_invoice_id=COALESCE(?,original_invoice_id) WHERE workspace_id = ? AND id = ?",
    ).run(verifiedSourceId, workspaceId, entryId);

    const sign = stockSignForEntry(kind, direction, docType);
    const isPurchaseInbound =
      kind === "invoice" &&
      (docType === 3 || docType === 9 || (docType === null && direction === "credit"));
    let stockImpact: Map<string, StockDeltaImpact> | undefined;
    if (sign !== 0 && !existing.deleted) {
      stockImpact = applyEntryLinesStockDelta(db, workspaceId, entryId, sign, nowIso(), {
        updateWacOnInbound: isPurchaseInbound,
      });
    }
    if (!existing.deleted) {
      postSupportedStockSaleJournal(db, workspaceId, entryId, stockImpact);
      createPartialPaymentVoucherIfNeeded(db, workspaceId, entryId, Date.now());
    }
    writeAudit(db, workspaceId, workspaceId, "ledger_entries", entryId, "post", {
      amount: Number(existing.amount ?? 0),
    });

    const row = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, entryId) as Record<string, unknown>;
    const cntRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?")
      .get(workspaceId, entryId) as { cnt: number } | undefined;
    return mappedDocument(db, { ...row, line_count: Number(cntRow?.cnt ?? 0) });
  });
}

// Only a system-created settlement belongs to an invoice. A regular receipt
// (including one for the same customer and amount) remains independent.
function linkedInvoiceSettlement(db: DatabaseSync, workspace: string, entryId: string) {
  const isVoucher = entryId.startsWith('ppv:');
  // A caller may choose an invoice id beginning with ppv:, so inspect its kind.
  const row = db.prepare('SELECT kind FROM ledger_entries WHERE workspace_id=? AND id=?').get(workspace, entryId);
  const direct = isVoucher && row?.kind === 'voucher';
  if (!direct && row?.kind !== 'invoice') return;
  const invoiceId = direct ? entryId.slice(4) : entryId;
  const voucherId = `ppv:${invoiceId}`;
  const pair = db.prepare(`SELECT i.paid_amount, i.amount AS total, v.original_invoice_id, v.posting_status, v.amount,
    v.entry_date=i.entry_date AND v.account_id=i.account_id AND v.cashbox_id IS i.cashbox_id
    AND v.payment='cash' AND v.kind='voucher' AND v.direction<>i.direction AND v.deleted=0
    AND v.currency=i.currency AND v.exchange_rate=i.exchange_rate AND v.source_origin='native'
    AND v.counterpart_account_id='' AND j.currency=i.currency AND j.exchange_rate=i.exchange_rate
    AND j.posting_status='posted' AS matched, j.total_debit_minor, j.total_credit_minor
    FROM ledger_entries i LEFT JOIN ledger_entries v ON v.workspace_id=i.workspace_id AND v.id=?
    LEFT JOIN journal_entries j ON j.workspace_id=v.workspace_id AND j.source_ledger_id=v.id
    WHERE i.workspace_id=? AND i.id=? AND i.kind='invoice' AND i.payment='credit'
    AND i.posting_status='posted' AND i.paid_amount>0 AND i.source_origin='native'`).get(voucherId, workspace, invoiceId);
  // Older fully paid credit rows did not generate any settlement. Keep
  // reversing their recorded GL as-is unless a linked voucher exists.
  if (!pair || (pair.posting_status == null && pair.paid_amount === pair.total)) return;
  // Before explicit links were persisted, the creation audit was the proof.
  const linked = pair.original_invoice_id != null ? pair.original_invoice_id === invoiceId :
    !!db.prepare(`SELECT 1 FROM audit_log WHERE workspace_id=? AND table_name='ledger_entries'
      AND row_id=? AND action='insert_partial_payment' AND json_valid(summary_json)
      AND json_extract(summary_json,'$.invoiceEntryId')=? AND json_extract(summary_json,'$.paidAmount')=?`)
      .get(workspace, voucherId, invoiceId, pair.paid_amount);
  if (direct && linked) throw new SqliteValidationError('اعكس الفاتورة الأصلية مع سند دفعتها.');
  if (direct || (linked && pair.posting_status === 'reversed')) return;
  const paidMinor = toMinorUnits(Number(pair.paid_amount), 2);
  if (!linked || !pair.matched || pair.amount !== pair.paid_amount || pair.posting_status !== 'posted' ||
      pair.total_debit_minor !== paidMinor || pair.total_credit_minor !== paidMinor) {
    throw new SqliteValidationError('تعذّر التحقق من سند دفعة الفاتورة المرتبط قبل العكس.');
  }
  return voucherId;
}

export function reverseLedgerEntryRow(
  db: DatabaseSync,
  workspaceId: string,
  entryId: string,
  options?: { reason?: string; reversalDate?: string },
): { original: LedgerEntryRecord; reversal: LedgerEntryRecord } {
  return withTransaction(db, () => {
    // The cashbox API still returns the requested side. Both journals and both
    // cash movements must reverse on the same business date, or none may change.
    const linked = db.prepare(`SELECT j.transfer_peer_id, j.reversed_journal_id FROM journal_entries j
      JOIN ledger_entries l ON l.id=j.source_ledger_id AND l.workspace_id=j.workspace_id
      WHERE j.workspace_id=? AND l.id=? AND l.kind='transfer'
      AND (j.transfer_peer_id IS NOT NULL OR COALESCE(l.counterpart_account_id,'')='')`).get(workspaceId, entryId);
    if (!linked) {
      const paymentId = linkedInvoiceSettlement(db, workspaceId, entryId);
      if (!paymentId) return reverseOneLedgerEntry(db, workspaceId, entryId, options);
      const common = { ...options, reversalDate: options?.reversalDate?.trim() || workspaceBusinessDate(db, workspaceId) };
      const invoice = reverseOneLedgerEntry(db, workspaceId, entryId, common);
      reverseOneLedgerEntry(db, workspaceId, paymentId, common);
      return invoice;
    }
    const peer = linked.transfer_peer_id;
    if (linked.reversed_journal_id || typeof peer !== 'string' || peer === entryId ||
        !db.prepare(`SELECT 1 FROM journal_entries j JOIN ledger_entries l
          ON l.id=j.source_ledger_id AND l.workspace_id=j.workspace_id
          WHERE j.workspace_id=? AND l.id=? AND l.kind='transfer' AND j.transfer_peer_id=?
          AND j.reversed_journal_id IS NULL`).get(workspaceId, peer, entryId)) {
      throw new SqliteValidationError('تعذّر التحقق من طرفي التحويل الأصلي لعكسهما معًا.');
    }
    const common = { ...options, reversalDate: options?.reversalDate?.trim() || workspaceBusinessDate(db, workspaceId) };
    const first = reverseOneLedgerEntry(db, workspaceId, entryId, common);
    const second = reverseOneLedgerEntry(db, workspaceId, peer, common);
    linkCashTransfer(db, workspaceId, first.reversal.id, second.reversal.id);
    return first;
  });
}

function linkCashTransfer(db: DatabaseSync, workspace: string, first: string, second: string) {
  const link = db.prepare(`UPDATE journal_entries SET transfer_peer_id=?
    WHERE workspace_id=? AND source_ledger_id=? AND transfer_peer_id IS NULL`);
  if (link.run(second, workspace, first).changes !== 1 || link.run(first, workspace, second).changes !== 1)
    throw new SqliteValidationError('تعذّر ربط قيدي التحويل.');
}

function reverseOneLedgerEntry(
  db: DatabaseSync,
  workspaceId: string,
  entryId: string,
  options?: { reason?: string; reversalDate?: string },
): { original: LedgerEntryRecord; reversal: LedgerEntryRecord } {
  return withTransaction(db, () => {
    const existing = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, entryId) as Record<string, unknown> | undefined;
    if (!existing) {
      throw new SqliteValidationError("القيد المطلوب عكسه غير موجود.");
    }
    const status = String(existing.posting_status ?? "posted");
    assertMutablePostingState(status);
    if (status === "reversed" || existing.reversal_entry_id) {
      throw new SqliteValidationError("تم عكس هذا القيد مسبقًا ولا يمكن عكسه مرة أخرى.");
    }
    if (status === "draft") {
      throw new SqliteValidationError("القيد في حالة مسودة ولم يُرحّل بعد؛ يمكن تعديله أو حذفه مباشرة.");
    }
    if (existing.deleted) {
      throw new SqliteValidationError("لا يمكن عكس قيد محذوف.");
    }

    const reversalDate =
      options?.reversalDate?.trim() || workspaceBusinessDate(db, workspaceId);
    assertNotInClosedPeriod(db, workspaceId, reversalDate);

    const origKind = String(existing.kind ?? "voucher");
    const origDir = existing.direction === "credit" ? "credit" : "debit";
    const revDir: "debit" | "credit" = origDir === "credit" ? "debit" : "credit";
    const origAmount = roundMoney(Number(existing.amount ?? 0), 2);
    const settled = Boolean(existing.settled_on_receipt);
    const origRawDain = Number(existing.raw_dain ?? (origDir === "debit" ? origAmount : 0));
    const origRawMadin = Number(existing.raw_madin ?? (origDir === "credit" ? origAmount : 0));
    // Reversal swaps debit/credit sides so original + reversal = 0 net impact
    const revRawDain = settled ? origAmount : origRawMadin;
    const revRawMadin = settled ? origAmount : origRawDain;

    const origDocType = existing.doc_type !== null && existing.doc_type !== undefined ? Number(existing.doc_type) : null;
    const origSign = stockSignForEntry(origKind, origDir, origDocType);
    if (origKind === "invoice" && origDir === "debit" && origSign < 0 &&
        db.prepare("SELECT 1 FROM invoice_lines WHERE workspace_id=? AND entry_id=? AND line_kind='item' LIMIT 1").get(workspaceId,entryId) &&
        activePriorSalesReturns(db,workspaceId,existing,"").length) {
      throw new SqliteValidationError("اعكس مردودات فاتورة البيع المرتبطة قبل عكس الفاتورة الأصلية.");
    }
    if (origKind === "invoice" && origDir === "credit" && db.prepare(`SELECT 1 FROM ledger_entries
        WHERE workspace_id=? AND original_invoice_id=? AND kind='return' AND direction='debit'
          AND posting_status='posted' AND deleted=0 AND reversed_entry_id IS NULL LIMIT 1`).get(workspaceId, entryId)) {
      throw new SqliteValidationError("اعكس مردودات الشراء المرتبطة قبل عكس الفاتورة الأصلية.");
    }
    const revId = makeId("rev");
    const reason = (options?.reason || "قيد عكسي لإلغاء أثر القيد المرحّل").trim().slice(0, 240);
    const revDetails = `${reason} — عكس القيد #${Number(existing.entry_number ?? 1)} (${entryId})`;
    const now = nowIso();
    const createdAtMs = Date.now();

    // Insert the reversal ledger entry
    db.prepare(
      `INSERT INTO ledger_entries (
         id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name,
         cashbox_id, kind, type_label, payment, direction, amount, raw_dain, raw_madin, settled_on_receipt,
         currency, exchange_rate, discount, tax_amount, details, document_number, warehouse_id, warehouse_name, invoice_content,
         entry_number, deleted, entry_date, due_date, expense_category, delivery_days, doc_type,
         source_origin, posting_status, reversed_entry_id, created_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'native', 'posted', ?, ?)`,
    ).run(
      revId,
      workspaceId,
      String(existing.account_id),
      String(existing.account_name),
      String(existing.counterpart_account_id ?? ""),
      String(existing.counterpart_account_name ?? ""),
      existing.cashbox_id == null ? null : Number(existing.cashbox_id),
      origKind,
      `عكس: ${String(existing.type_label ?? "")}`.slice(0, 60),
      String(existing.payment ?? "balance"),
      revDir,
      origAmount,
      revRawDain,
      revRawMadin,
      settled ? 1 : 0,
      String(existing.currency ?? "ريال"),
      Number(existing.exchange_rate ?? 1),
      Number(existing.discount ?? 0),
      Number(existing.tax_amount ?? 0),
      revDetails,
      String(existing.document_number ?? ""),
      String(existing.warehouse_id ?? ""),
      String(existing.warehouse_name ?? ""),
      String(existing.invoice_content ?? "none"),
      reserveDocumentNumber(db, workspaceId, "ledger"),
      reversalDate,
      existing.due_date == null ? null : String(existing.due_date),
      existing.expense_category == null ? null : String(existing.expense_category),
      existing.delivery_days == null ? null : Number(existing.delivery_days),
      origDocType === 2 ? 4 : origDocType === 3 ? 5 : origDocType === 4 ? 2 : origDocType === 5 ? 3 :
        origDocType === 7 ? 9 : origDocType === 9 ? 7 : origDocType,
      entryId,
      createdAtMs,
    );

    // Copy original invoice lines onto reversal entry & reverse stock impact atomically
    const saleJournalRow = db.prepare('SELECT id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?').get(workspaceId,entryId);
    const saleJournal = saleJournalRow ? fetchJournalEntryById(db, workspaceId, String(saleJournalRow.id))! : null;
    if (saleJournal && origSign < 0) {
      const checkRows = db.prepare(`SELECT l.inventory_item_id, l.unit_cost_at_sale, l.posted_base_units, l.posted_cost_minor,
          i.quantity, i.avg_cost, i.valuation_minor, i.currency_code, i.quantity_unverified
        FROM invoice_lines l JOIN inventory_items i ON i.id=l.inventory_item_id AND i.workspace_id=l.workspace_id
        WHERE l.workspace_id=? AND l.entry_id=? AND l.line_kind='item'`).all(workspaceId, entryId) as Array<{
          inventory_item_id: string;
          unit_cost_at_sale: number;
          posted_base_units: number | null;
          posted_cost_minor: number | null;
          quantity: number;
          avg_cost: number;
          valuation_minor: number | null;
          currency_code: string;
          quantity_unverified: number;
        }>;
      const byItem = new Map<string, { curQty: number; curAvg: number; curVal: number | null; saleAvg: number; soldUnits: number; postedCostMinor: number }>();
      const origCurrency = saleJournal.currency;
      for (const r of checkRows) {
        if (r.currency_code !== origCurrency || r.quantity_unverified !== 0) {
          throw new SqliteValidationError('تغير تقييم رصيد الصنف بعد البيع؛ لا يمكن عكس الفاتورة دون تسوية مخزنية معتمدة.');
        }
        const prev = byItem.get(r.inventory_item_id);
        const soldU = Number(r.posted_base_units ?? 0);
        const costM = r.posted_cost_minor !== null && r.posted_cost_minor !== undefined ? Number(r.posted_cost_minor) : 0;
        if (prev) {
          prev.soldUnits = roundMoney(prev.soldUnits + soldU, 4);
          prev.postedCostMinor += costM;
        } else {
          byItem.set(r.inventory_item_id, {
            curQty: roundMoney(Number(r.quantity ?? 0), 4),
            curAvg: Number(r.avg_cost ?? 0),
            curVal: r.valuation_minor !== null && r.valuation_minor !== undefined ? Number(r.valuation_minor) : null,
            saleAvg: Number(r.unit_cost_at_sale ?? 0),
            soldUnits: soldU,
            postedCostMinor: costM,
          });
        }
      }
      for (const info of byItem.values()) {
        if (info.postedCostMinor > 0) {
          const curValMinor = effectiveInventoryValuationMinor(info.curQty, info.curAvg, info.curVal);
          const restoredQty = roundMoney(info.curQty + info.soldUnits, 4);
          const expectedBeforeMinor = toMinorUnits(mulMoney(restoredQty, info.saleAvg, 2), 2);
          if (Math.abs(curValMinor + info.postedCostMinor - expectedBeforeMinor) > 1) {
            throw new SqliteValidationError('تغير تقييم رصيد الصنف بعد البيع؛ لا يمكن عكس الفاتورة دون تسوية مخزنية معتمدة.');
          }
        } else if (info.curAvg !== info.saleAvg) {
          throw new SqliteValidationError('تغير تقييم رصيد الصنف بعد البيع؛ لا يمكن عكس الفاتورة دون تسوية مخزنية معتمدة.');
        }
      }
    }
    const origLines = db
      .prepare("SELECT * FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?")
      .all(workspaceId, entryId) as Array<Record<string, unknown>>;
    if (origLines.length > 0) {
      const restoreCostMinorByItem = new Map<string, number>();
      const seenItemsWithExplicitCost = new Set<string>();
      const fallbackCostMinorByItem = new Map<string, number>();
      const insLine = db.prepare(
        `INSERT INTO invoice_lines (
           workspace_id, entry_id, line_kind, inventory_item_id, warehouse_id, item_name,
           price, quantity, total, discount, bonus, unit, unit_num, unit_cost_at_sale, details, posted_base_units, posted_cost_minor
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const l of origLines) {
        const itemId = l.inventory_item_id == null ? null : String(l.inventory_item_id);
        const postedCost = l.posted_cost_minor == null ? null : Number(l.posted_cost_minor);
        if (itemId && postedCost !== null && Number.isSafeInteger(postedCost) && postedCost >= 0) {
          seenItemsWithExplicitCost.add(itemId);
          restoreCostMinorByItem.set(itemId, (restoreCostMinorByItem.get(itemId) ?? 0) + postedCost);
        } else if (itemId && String(l.line_kind ?? "item") === "item") {
          if (origSign > 0) {
            // Reversing a pre-upgrade inbound purchase: deduct original purchase net value
            const origPurchaseMinor = toMinorUnits(roundMoney(Number(l.total ?? 0), 2), 2);
            fallbackCostMinorByItem.set(itemId, (fallbackCostMinorByItem.get(itemId) ?? 0) + origPurchaseMinor);
          } else if (origSign < 0 && Number(l.unit_cost_at_sale ?? 0) > 0) {
            // Reversing a pre-upgrade sale with recorded unit_cost_at_sale
            const baseUnits =
              l.posted_base_units != null
                ? Number(l.posted_base_units)
                : roundMoney(Number(l.quantity ?? 0) + Number(l.bonus ?? 0), 4);
            const recoveredMinor = toMinorUnits(mulMoney(baseUnits, Number(l.unit_cost_at_sale), 2), 2);
            fallbackCostMinorByItem.set(itemId, (fallbackCostMinorByItem.get(itemId) ?? 0) + recoveredMinor);
          }
        }
        insLine.run(
          workspaceId,
          revId,
          String(l.line_kind ?? "item"),
          itemId,
          l.warehouse_id == null ? null : String(l.warehouse_id),
          String(l.item_name ?? ""),
          Number(l.price ?? 0),
          Number(l.quantity ?? 0),
          Number(l.total ?? 0),
          Number(l.discount ?? 0),
          Number(l.bonus ?? 0),
          String(l.unit ?? "حبة"),
          Number(l.unit_num ?? 1),
          Number(l.unit_cost_at_sale ?? 0),
          `عكس: ${String(l.details ?? "")}`.slice(0, 300),
          l.posted_base_units == null ? null : Number(l.posted_base_units),
          postedCost,
        );
      }
      for (const [itemId, fbMinor] of fallbackCostMinorByItem.entries()) {
        if (!seenItemsWithExplicitCost.has(itemId)) {
          restoreCostMinorByItem.set(itemId, fbMinor);
        }
      }
      const isSale = origKind === "invoice" && origDir === "debit" && origSign < 0;
      const isCustomerReturn = origKind === "return" && origDir === "credit" && origSign > 0;
      if ((isSale || isCustomerReturn) && origLines.some(line => line.line_kind === "item")) {
        // Reverse the same per-item amount that the original GL booked. A
        // historical writer rounded repeated sale lines once per item.
        const sold = isCustomerReturn
          ? readPostedReturnEvidence(db, workspaceId, resolveSalesReturnSource(db, workspaceId, existing))
          : undefined;
        restoreCostMinorByItem.clear();
        for (const [itemId, evidence] of readPostedReturnEvidence(db, workspaceId, existing, sold)) {
          restoreCostMinorByItem.set(itemId, evidence.minor);
        }
      }
      if (origSign !== 0) {
        applyEntryLinesStockDelta(db, workspaceId, revId, -origSign, now, {
          restoreCostMinorByItem: restoreCostMinorByItem.size > 0 ? restoreCostMinorByItem : undefined,
          isReversal: true,
        });
      }
    }

    if (saleJournal) {
      const reversingJournal = writeJournalEntry(db, workspaceId, {
        entryDate: reversalDate, description: revDetails, currency: saleJournal.currency,
        exchangeRate: saleJournal.exchangeRate,
        lines: saleJournal.lines.map(l => ({accountId: l.accountId, debit: l.credit, credit: l.debit})),
      }, 'reversal');
      db.prepare('UPDATE journal_entries SET source_ledger_id=?, reversed_journal_id=? WHERE workspace_id=? AND id=?')
        .run(revId, saleJournal.id, workspaceId, reversingJournal.id);
      db.prepare("UPDATE journal_entries SET posting_status='reversed', reversal_journal_id=? WHERE workspace_id=? AND id=?")
        .run(reversingJournal.id, workspaceId, saleJournal.id);
    }

    // Mark original entry as reversed while keeping it immutable in DB
    db.prepare(
      "UPDATE ledger_entries SET posting_status = 'reversed', reversal_entry_id = ? WHERE workspace_id = ? AND id = ?",
    ).run(revId, workspaceId, entryId);

    writeAudit(db, workspaceId, workspaceId, "ledger_entries", entryId, "reverse", {
      reversalEntryId: revId,
      reason,
      reversalDate,
      amount: origAmount,
    });

    const origRow = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, entryId) as Record<string, unknown>;
    const revRow = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, revId) as Record<string, unknown>;

    return {
      original: mappedDocument(db, { ...origRow, line_count: origLines.length }),
      reversal: mappedDocument(db, { ...revRow, line_count: origLines.length }),
    };
  });
}

export function updateLedgerEntryRow(
  db: DatabaseSync,
  workspaceId: string,
  entryId: string,
  input: Partial<LedgerEntryRecord> & { accountId: string; accountName: string },
): LedgerEntryRecord | null {
  const existing = db
    .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, entryId) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const existingStatus = String(existing.posting_status ?? "posted");
  assertMutablePostingState(existingStatus);
  const existingKind = String(existing.kind ?? "voucher");
  if (isFinancialPostingKind(existingKind) && (existingStatus === "posted" || existingStatus === "reversed")) {
    throw new SqliteValidationError(
      "لا يمكن تعديل قيد مرحّل مباشرةً؛ يجب إنشاء قيد عكسي أو قيد تصحيح معتمد للحفاظ على سلامة الدفاتر.",
    );
  }

  const hasNewLines = Array.isArray(input.lines);
  if (input.kind === 'currency' && existingKind !== 'currency' && input.exchangeRate === undefined) {
    throw new SqliteValidationError('أدخل سعر الصرف المعتمد لإتمام المصارفة.');
  }
  input = normalizeLedgerFinancialNumbers(input, hasNewLines && (input.lines?.length ?? 0) > 0, input.kind ?? existingKind);

  const clean = sanitizeLedgerPayload({
    ...input,
    entryNumber: input.entryNumber ?? Number(existing.entry_number ?? 1),
    entryDate: String(input.entryDate ?? "").trim() || String(existing.entry_date ?? "").trim() || workspaceBusinessDate(db, workspaceId),
    ownerId: workspaceId,
  });

  // A partial draft edit is not a new rate entry. Keep the stored rate at
  // its original precision, even when it predates the current minimum.
  if (input.exchangeRate === undefined) {
    if (input.currency === undefined) clean.currency = String(existing.currency);
    if (clean.currency !== existing.currency && isFinancialPostingKind(clean.kind)) {
      throw new SqliteValidationError('أدخل سعر الصرف عند تغيير عملة المسودة.');
    }
    const stored = financialField(existing.exchange_rate, "سعر الصرف المحفوظ غير صالح.");
    if (stored <= 0) throw new SqliteValidationError("سعر الصرف المحفوظ غير صالح.");
    clean.exchangeRate = stored;
  }

  if (isFinancialPostingKind(clean.kind)) {
    assertNotInClosedPeriod(db, workspaceId, clean.entryDate);
  }

  const accRow = db
    .prepare("SELECT id, is_cash_account FROM accounts WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, clean.accountId) as { id: string; is_cash_account: number } | undefined;
  if (!accRow) {
    throw new SqliteValidationError("الحساب المرتبط بالقيد غير موجود في قاعدة البيانات.");
  }
  if (clean.counterpartAccountId) {
    if (clean.counterpartAccountId === clean.accountId) {
      throw new SqliteValidationError("لا يمكن أن يكون الحساب المقابل مطابقًا للحساب الأساسي.");
    }
    const counterRow = db
      .prepare("SELECT id FROM accounts WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, clean.counterpartAccountId) as { id: string } | undefined;
    if (!counterRow) {
      throw new SqliteValidationError("الحساب المقابل غير موجود في قاعدة البيانات.");
    }
  }

  let cashboxId: number | null =
    existing.cashbox_id === null || existing.cashbox_id === undefined ? null : Number(existing.cashbox_id);
  if (input.cashboxId !== undefined) {
    if (typeof input.cashboxId === "number" && Number.isFinite(input.cashboxId)) {
      const cb = db
        .prepare("SELECT id FROM cashboxes WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, input.cashboxId) as { id: number } | undefined;
      if (!cb) throw new SqliteValidationError("الصندوق المحدد غير موجود في قاعدة البيانات.");
      cashboxId = cb.id;
    } else {
      cashboxId = null;
    }
  }

  const settled =
    input.settledOnReceipt !== undefined
      ? Boolean(input.settledOnReceipt)
      : Boolean((accRow.is_cash_account || clean.kind === "currency") && clean.payment === "cash" && clean.kind !== "transfer");
  const newDocType = inferDocTypeForLedger(
    clean.kind,
    clean.direction,
    clean.invoiceContent,
    input.docType ?? (existing.doc_type as number | null | undefined),
  );
  let cleanLines: NormalizedInvoiceLine[] = [];
  let finalAmount = roundMoney(clean.amount, 2);
  const cleanDiscount =
    input.discount !== undefined && Number.isFinite(Number(input.discount))
      ? roundMoney(Math.max(0, Number(input.discount)), 2)
      : roundMoney(Math.max(0, Number(existing.discount ?? 0)), 2);
  const cleanTaxAmount =
    input.taxAmount !== undefined && Number.isFinite(Number(input.taxAmount))
      ? roundMoney(Math.max(0, Number(input.taxAmount)), 2)
      : roundMoney(Math.max(0, Number(existing.tax_amount ?? 0)), 2);
  if (hasNewLines) {
    const normalized = normalizeAndReconcileInvoiceLines(input.lines, {
      amount: input.amount !== undefined ? roundMoney(Number(input.amount), 2) : undefined,
      taxAmount: cleanTaxAmount,
      discount: cleanDiscount,
    });
    cleanLines = normalized.lines;
    if (normalized.expectedAmount !== null) {
      finalAmount = normalized.expectedAmount;
    }
  } else {
    if (existing.source_origin === "native" ||
        (input.amount !== undefined && finalAmount !== Number(existing.amount))) {
      verifyDraftLines(db, workspaceId, entryId, finalAmount, cleanTaxAmount, cleanDiscount);
    }
  }

  const finalRawDain = settled ? finalAmount : clean.direction === "debit" ? finalAmount : 0;
  const finalRawMadin = settled ? finalAmount : clean.direction === "credit" ? finalAmount : 0;

  const paidAmount = invoicePayment(input.paidAmount === undefined ? existing.paid_amount : input.paidAmount,
    finalAmount, clean.kind, clean.payment);
  const draftSourceId = clean.kind === "return"
    ? (input.originalInvoiceId === undefined ? salesReturnReference(existing.original_invoice_id) : salesReturnReference(input.originalInvoiceId))
    : null;
  const runUpdate = () => {
    if (input.entryNumber !== undefined && input.entryNumber !== existing.entry_number) {
      retainLedgerNumber(db, workspaceId, entryId);
      clean.entryNumber = reserveDocumentNumber(db, workspaceId, "ledger", input.entryNumber);
    }
    if (hasNewLines) {
      db.prepare("DELETE FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?").run(workspaceId, entryId);
    }

    db.prepare(
      `UPDATE ledger_entries
       SET account_id = ?, account_name = ?, counterpart_account_id = ?, counterpart_account_name = ?,
           cashbox_id = ?, kind = ?, type_label = ?, payment = ?, direction = ?, amount = ?,
           raw_dain = ?, raw_madin = ?, settled_on_receipt = ?, currency = ?, exchange_rate = ?,
           discount = ?, tax_amount = ?, details = ?, document_number = ?, warehouse_id = ?, warehouse_name = ?, invoice_content = ?,
           entry_number = ?, entry_date = ?, due_date = ?, expense_category = ?, delivery_days = ?, doc_type = ?, original_invoice_id = ?, paid_amount = ?
       WHERE workspace_id = ? AND id = ?`,
    ).run(
      clean.accountId, clean.accountName, clean.counterpartAccountId, clean.counterpartAccountName,
      cashboxId, clean.kind, clean.typeLabel, clean.payment, clean.direction, finalAmount,
      finalRawDain, finalRawMadin, settled ? 1 : 0, clean.currency, clean.exchangeRate,
      cleanDiscount, cleanTaxAmount, clean.details, clean.documentNumber, clean.warehouseId, clean.warehouseName, clean.invoiceContent,
      clean.entryNumber, clean.entryDate, clean.dueDate ?? null, clean.expenseCategory ?? null,
      clean.deliveryDays ?? null, newDocType, draftSourceId, paidAmount, workspaceId, entryId,
    );

    if (hasNewLines && cleanLines.length > 0) {
      insertInvoiceLinesForEntry(db, workspaceId, entryId, clean.warehouseId, cleanLines);
    }

    writeAudit(db, workspaceId, workspaceId, "ledger_entries", entryId, "update", {
      amount: finalAmount,
      linesUpdated: hasNewLines ? cleanLines.length : undefined,
    });
  };

  withTransaction(db, runUpdate);

  const row = db
    .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, entryId) as Record<string, unknown>;
  const cntRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM invoice_lines WHERE workspace_id = ? AND entry_id = ?")
    .get(workspaceId, entryId) as { cnt: number } | undefined;
  return mappedDocument(db, { ...row, line_count: Number(cntRow?.cnt ?? 0) });
}

export function setLedgerDeletedRow(db: DatabaseSync, workspaceId: string, entryId: string, deleted: boolean): void {
  const existing = db
    .prepare("SELECT id, deleted, kind, direction, doc_type, posting_status FROM ledger_entries WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, entryId) as
    | { id: string; deleted: number; kind: string; direction: string; doc_type: number | null; posting_status: string }
    | undefined;
  if (!existing) return;

  const status = String(existing.posting_status ?? "posted");
  assertMutablePostingState(status);
  if (isFinancialPostingKind(existing.kind) && (status === "posted" || status === "reversed")) {
    throw new SqliteValidationError(
      "لا يمكن حذف أو أرشفة قيد مرحّل مباشرةً؛ استخدم القيد العكسي المعتمد لإلغاء أثره المحاسبي.",
    );
  }

  const runToggle = () => {
    db.prepare("UPDATE ledger_entries SET deleted = ? WHERE workspace_id = ? AND id = ?").run(
      deleted ? 1 : 0,
      workspaceId,
      entryId,
    );
    writeAudit(db, workspaceId, workspaceId, "ledger_entries", entryId, deleted ? "soft_delete" : "restore", {});
  };

  withTransaction(db, runToggle);
}

export type JournalLineInput = {
  accountId: string;
  debit?: number;
  credit?: number;
  description?: string;
};

export type JournalEntryRecord = {
  id: string;
  workspaceId: string;
  entryNumber: number;
  entryDate: string;
  description: string;
  currency: string;
  exchangeRate: number;
  postingStatus: "draft" | "posted" | "reversed";
  idempotencyKey?: string;
  reversedJournalId?: string;
  reversalJournalId?: string;
  totalDebit: number;
  totalCredit: number;
  lines: Array<{
    id: number;
    accountId: string;
    accountName: string;
    debit: number;
    credit: number;
    description: string;
  }>;
  createdAt: string;
};

function fetchJournalEntryById(db: DatabaseSync, workspaceId: string, journalId: string): JournalEntryRecord | null {
  const header = db
    .prepare("SELECT * FROM journal_entries WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, journalId) as Record<string, unknown> | undefined;
  if (!header) return null;
  const lineRows = db
    .prepare("SELECT * FROM journal_entry_lines WHERE workspace_id = ? AND journal_id = ? ORDER BY id ASC")
    .all(workspaceId, journalId) as Array<Record<string, unknown>>;
  return {
    id: String(header.id),
    workspaceId: String(header.workspace_id),
    entryNumber: Number(header.entry_number ?? 1),
    entryDate: String(header.entry_date ?? ""),
    description: String(header.description ?? ""),
    currency: String(header.currency ?? "ريال"),
    exchangeRate: Number(header.exchange_rate ?? 1),
    postingStatus: String(header.posting_status ?? "posted") as JournalEntryRecord["postingStatus"],
    ...(header.idempotency_key ? { idempotencyKey: String(header.idempotency_key) } : {}),
    ...(header.reversed_journal_id ? { reversedJournalId: String(header.reversed_journal_id) } : {}),
    ...(header.reversal_journal_id ? { reversalJournalId: String(header.reversal_journal_id) } : {}),
    totalDebit: fromMinorUnits(Number(header.total_debit_minor ?? 0), 2),
    totalCredit: fromMinorUnits(Number(header.total_credit_minor ?? 0), 2),
    lines: lineRows.map((l) => ({
      id: Number(l.id),
      accountId: String(l.account_id),
      accountName: String(l.account_name ?? ""),
      debit: fromMinorUnits(Number(l.debit_minor ?? 0), 2),
      credit: fromMinorUnits(Number(l.credit_minor ?? 0), 2),
      description: String(l.description ?? ""),
    })),
    createdAt: String(header.created_at ?? ""),
  };
}

export function insertJournalEntryRow(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    id?: string;
    entryNumber?: number;
    entryDate: string;
    description?: string;
    currency?: string;
    exchangeRate?: number;
    postingStatus?: "draft" | "posted";
    idempotencyKey?: string;
    lines: readonly JournalLineInput[];
  },
): JournalEntryRecord {
  return writeJournalEntry(db, workspaceId, input, 'new');
}

// Only internal reversals mirror currency and account identity from the
// original persisted journal, even if account master data has since changed.
function writeJournalEntry(
  db: DatabaseSync, workspaceId: string, input: Parameters<typeof insertJournalEntryRow>[2],
  mode: 'new' | 'reversal',
): JournalEntryRecord {
  const entryDate = String(input.entryDate ?? "").trim();
  if (parseNormalizedDate(entryDate).iso !== entryDate) {
    throw new SqliteValidationError("تاريخ القيد اليومي يجب أن يكون تاريخًا ميلاديًا صالحًا بصيغة YYYY-MM-DD.");
  }
  const currency = String(input.currency ?? "ريال").trim() || "ريال";
  const rateRaw = input.exchangeRate === undefined ? 1 : input.exchangeRate;
  let exchangeRate: number;
  try {
    exchangeRate = parseFinancialNumber(rateRaw);
    if (exchangeRate <= 0) throw new RangeError("سعر الصرف غير موجب.");
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      throw new SqliteValidationError("سعر الصرف في القيد اليومي يجب أن يكون رقمًا صالحًا وموجبًا.");
    }
    throw error;
  }
  const postingStatus: "draft" | "posted" = input.postingStatus === "draft" ? "draft" : "posted";
  const idempotencyKey = postingOperationKey(input.idempotencyKey);

  if (!Array.isArray(input.lines) || input.lines.length < 2) {
    throw new SqliteValidationError("يجب أن يحتوي القيد اليومي على سطرين على الأقل (طرف مدين وطرف دائن).");
  }

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  const parsedLines: Array<{ accountId: string; debitMinor: number; creditMinor: number; description: string }> = [];

  for (const line of input.lines) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) throw new SqliteValidationError('سطر القيد اليومي غير صالح.');
    const debitRaw = line.debit ?? 0;
    const creditRaw = line.credit ?? 0;
    const debitExact = parseExactDecimal(debitRaw);
    const creditExact = parseExactDecimal(creditRaw);
    if (!debitExact || !creditExact) {
      throw new SqliteValidationError("جميع مبالغ سطور القيد اليومي يجب أن تكون أرقامًا منتهية وصالحة.");
    }
    if (debitExact.value < 0n || creditExact.value < 0n) {
      throw new SqliteValidationError("لا يُسمح بقيم سالبة في سطور القيد اليومي.");
    }
    let dMinor: number;
    let cMinor: number;
    try {
      if ([debitExact, creditExact].some(({ value, scale }) =>
          scale > 2 && value % (10n ** BigInt(scale - 2)) !== 0n)) {
        throw new SqliteValidationError("دقة المبلغ في سطر القيد تتجاوز منزلتين عشريتين.");
      }
      dMinor = toMinorUnits(debitRaw, 2);
      cMinor = toMinorUnits(creditRaw, 2);
      if ([dMinor, cMinor].some(minor =>
        !Number.isSafeInteger(minor) || toMinorUnits(fromMinorUnits(minor, 2), 2) !== minor)) {
        throw new SqliteValidationError("مبلغ سطر القيد اليومي يتجاوز نطاق الدقة النقدية المدعوم.");
      }
    } catch (error) {
      // Keep the journal service's validation contract when exact money helpers reject an amount.
      if (error instanceof RangeError) {
        throw new SqliteValidationError("مبلغ سطر القيد اليومي يتجاوز نطاق الدقة النقدية المدعوم.");
      }
      throw error;
    }
    if ((debitExact.value > 0n && creditExact.value > 0n) || (dMinor === 0 && cMinor === 0)) {
      throw new SqliteValidationError("كل سطر في القيد اليومي يجب أن يحتوي على قيمة موجبة في المدين فقط أو الدائن فقط.");
    }
    totalDebitMinor += dMinor;
    totalCreditMinor += cMinor;
    parsedLines.push({
      accountId: String(line.accountId ?? "").trim(),
      debitMinor: dMinor,
      creditMinor: cMinor,
      description: String(line.description ?? "").trim().slice(0, 300),
    });
  }

  if (!Number.isSafeInteger(totalDebitMinor) || !Number.isSafeInteger(totalCreditMinor)) {
    throw new SqliteValidationError("إجمالي القيد اليومي يتجاوز نطاق الدقة النقدية المدعوم.");
  }
  try {
    fromMinorUnits(totalDebitMinor, 2);
    fromMinorUnits(totalCreditMinor, 2);
  } catch (error) {
    if (error instanceof RangeError) throw new SqliteValidationError("إجمالي القيد اليومي يتجاوز نطاق الدقة النقدية المدعوم.");
    throw error;
  }
  if (totalDebitMinor <= 0 || totalDebitMinor !== totalCreditMinor) {
    throw new SqliteValidationError(
      `القيد اليومي غير متوازن: مجموع المدين (${fromMinorUnits(totalDebitMinor, 2)}) لا يساوي مجموع الدائن (${fromMinorUnits(totalCreditMinor, 2)}).`,
    );
  }

  const description = String(input.description ?? '').trim().slice(0, 500);
  const fingerprint = journalPostingFingerprint({entryDate, description, currency, exchangeRate, postingStatus}, parsedLines);
  return withTransaction(db, () => {
    ensureEmptyWorkspace(db, workspaceId);
    const existing = input.id?.trim()
      ? db.prepare('SELECT * FROM journal_entries WHERE workspace_id=? AND id=?').get(workspaceId, input.id.trim())
      : undefined;
    const byKey = idempotencyKey
      ? db.prepare('SELECT * FROM journal_entries WHERE workspace_id=? AND idempotency_key=?').get(workspaceId, idempotencyKey)
      : undefined;
    for (const row of [existing, byKey]) {
      if (!row) continue;
      const saved = fetchJournalEntryById(db, workspaceId, String(row.id))!;
      const savedFingerprint = row.request_fingerprint || journalPostingFingerprint({...saved, postingStatus: saved.postingStatus === 'reversed' ? 'posted' : saved.postingStatus}, saved.lines.map(l => ({...l, debitMinor: toMinorUnits(l.debit), creditMinor: toMinorUnits(l.credit)})));
      if (savedFingerprint !== fingerprint || (input.entryNumber !== undefined && input.entryNumber !== saved.entryNumber) || (input.id?.trim() && input.id.trim() !== saved.id)) {
        throw new SqliteValidationError('معرّف الطلب مستخدم لقيد يومية ببيانات مختلفة؛ راجع القيد المحفوظ.', 409);
      }
    }
    if (existing || byKey) return fetchJournalEntryById(db, workspaceId, String((existing || byKey)!.id))!;

    requirePostingRate(db, workspaceId, currency, input.exchangeRate);
    if (postingStatus === "posted") {
      assertNotInClosedPeriod(db, workspaceId, entryDate);
    }

    if (mode === 'new' && new Set(parsedLines.map(line => line.accountId)).size < 2) {
      throw new SqliteValidationError('يتطلب القيد اليومي حسابين مختلفين على الأقل.');
    }
    const findAcc = db.prepare("SELECT id, name, currency FROM accounts WHERE workspace_id = ? AND id = ?");
    const resolvedLines: Array<{ accountId: string; accountName: string; debitMinor: number; creditMinor: number; description: string }> = [];
    for (const pl of parsedLines) {
      const acc = findAcc.get(workspaceId, pl.accountId) as { id: string; name: string; currency: string } | undefined;
      if (!acc) {
        throw new SqliteValidationError(`الحساب (${pl.accountId}) غير موجود في دليل الحسابات.`);
      }
      if (mode === 'new' && acc.currency !== currency) throw new SqliteValidationError('عملة الحساب لا تطابق عملة القيد اليومي.');
      resolvedLines.push({ ...pl, accountName: acc.name });
    }

    const id = input.id?.trim() || makeId("jrn");
    const nextNum = reserveDocumentNumber(db, workspaceId, "journal", input.entryNumber);
    const now = nowIso();

    db.prepare(
      `INSERT INTO journal_entries (
         id, workspace_id, entry_number, entry_date, description, currency, exchange_rate,
         posting_status, idempotency_key, total_debit_minor, total_credit_minor, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      workspaceId,
      nextNum,
      entryDate,
      String(input.description ?? "").trim().slice(0, 500),
      currency,
      exchangeRate,
      postingStatus,
      idempotencyKey,
      totalDebitMinor,
      totalCreditMinor,
      now,
    );
    db.prepare('UPDATE journal_entries SET request_fingerprint=? WHERE workspace_id=? AND id=?').run(fingerprint, workspaceId, id);

    const insLine = db.prepare(
      `INSERT INTO journal_entry_lines (workspace_id, journal_id, account_id, account_name, debit_minor, credit_minor, description)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const rl of resolvedLines) {
      insLine.run(workspaceId, id, rl.accountId, rl.accountName, rl.debitMinor, rl.creditMinor, rl.description);
    }

    writeAudit(db, workspaceId, workspaceId, "journal_entries", id, "insert", {
      entryNumber: nextNum,
      postingStatus,
      totalDebit: fromMinorUnits(totalDebitMinor, 2),
      totalCredit: fromMinorUnits(totalCreditMinor, 2),
      linesCount: resolvedLines.length,
    });

    return fetchJournalEntryById(db, workspaceId, id)!;
  });
}

export function reverseJournalEntryRow(
  db: DatabaseSync,
  workspaceId: string,
  journalId: string,
  options?: { reason?: string; reversalDate?: string },
): { original: JournalEntryRecord; reversal: JournalEntryRecord } {
  return withTransaction(db, () => {
    const original = fetchJournalEntryById(db, workspaceId, journalId);
    if (!original) {
      throw new SqliteValidationError("القيد اليومي المطلوب عكسه غير موجود.");
    }
    if (db.prepare('SELECT 1 FROM journal_entries WHERE workspace_id=? AND id=? AND source_ledger_id IS NOT NULL').get(workspaceId,journalId))
      throw new SqliteValidationError('اعكس المستند الأصلي حتى يُعكس القيد والمخزون معًا.');
    if (db.prepare(`SELECT 1 FROM journal_entry_lines l JOIN accounts a ON a.workspace_id=l.workspace_id AND a.id=l.account_id
        WHERE l.workspace_id=? AND l.journal_id=? AND a.system_posting_role IN ('stockVariance','inventory')`).get(workspaceId,journalId)) {
      throw new SqliteValidationError("صحّح الجرد من حركة المخزون حتى تتطابق الكميات مع قيد التسوية.");
    }
    if (original.postingStatus !== "posted") {
      throw new SqliteValidationError("يمكن عكس القيود اليومية المرحلة فقط.");
    }
    const reversalDate = options?.reversalDate?.trim() || workspaceBusinessDate(db, workspaceId);
    assertNotInClosedPeriod(db, workspaceId, reversalDate);

    const reversal = writeJournalEntry(db, workspaceId, {
      entryDate: reversalDate,
      description: `${options?.reason || "قيد عكسي"} — عكس القيد اليومي #${original.entryNumber}`,
      currency: original.currency,
      exchangeRate: original.exchangeRate,
      postingStatus: "posted",
      lines: original.lines.map((l) => ({
        accountId: l.accountId,
        debit: l.credit,
        credit: l.debit,
        description: `عكس: ${l.description}`,
      })),
    }, 'reversal');

    db.prepare(
      "UPDATE journal_entries SET reversed_journal_id = ? WHERE workspace_id = ? AND id = ?",
    ).run(journalId, workspaceId, reversal.id);
    db.prepare(
      "UPDATE journal_entries SET posting_status = 'reversed', reversal_journal_id = ? WHERE workspace_id = ? AND id = ?",
    ).run(reversal.id, workspaceId, journalId);

    writeAudit(db, workspaceId, workspaceId, "journal_entries", journalId, "reverse", {
      reversalJournalId: reversal.id,
      reversalDate,
    });

    return {
      original: fetchJournalEntryById(db, workspaceId, journalId)!,
      reversal: fetchJournalEntryById(db, workspaceId, reversal.id)!,
    };
  });
}

export function insertCashTransferAtomic(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    fromAccountId: string;
    toAccountId: string;
    fromCashboxId?: number;
    toCashboxId?: number;
    amount: number;
    fromCurrency: string;
    toCurrency?: string;
    exchangeRate?: number;
    entryDate: string;
    details?: string;
    documentNumber?: string;
    idempotencyKey?: string;
  },
): { outEntry: LedgerEntryRecord; inEntry: LedgerEntryRecord; convertedAmount: number } {
  const fromCurr = String(input.fromCurrency || "ريال").trim();
  const toCurr = String(input.toCurrency || fromCurr).trim();
  const amount = currencyInput(input.amount, "مبلغ التحويل يجب أن يكون رقمًا صالحًا وأكبر من صفر.");
  if (amount <= 0) throw new SqliteValidationError("مبلغ التحويل يجب أن يكون أكبر من صفر.");
  const rateRaw = input.exchangeRate === undefined ? 1 : input.exchangeRate;
  const rate = financialField(rateRaw, "سعر الصرف للتحويل يجب أن يكون رقمًا صالحًا وموجبًا.");
  if (rate < 0.0001) throw new SqliteValidationError("سعر الصرف للتحويل يجب ألا يقل عن 0.0001.");
  if (fromCurr !== toCurr && input.exchangeRate === undefined) {
    throw new SqliteValidationError("يجب تحديد سعر صرف صريح ومعتمد عند التحويل بين عملتين مختلفتين.");
  }
  if (input.fromCashboxId != null && input.fromCashboxId === input.toCashboxId) {
    throw new SqliteValidationError('لا يمكن التحويل من الصندوق إلى نفسه.');
  }
  if (input.fromAccountId === input.toAccountId) {
    throw new SqliteValidationError("لا يمكن التحويل من نفس الحساب إلى نفسه.");
  }

  const sourceAmount = roundMoney(amount, 2);
  let convertedAmount: number;
  try { convertedAmount = fromCurr === toCurr ? sourceAmount : mulMoney(sourceAmount, rate, 2); }
  catch (error) {
    if (error instanceof RangeError) throw new SqliteValidationError("المبلغ المحوّل يتجاوز نطاق الدقة النقدية المدعوم.");
    throw error;
  }
  if (toMinorUnits(convertedAmount, 2) <= 0) {
    throw new SqliteValidationError("المبلغ المحوّل بعد تطبيق سعر الصرف يجب أن يكون أكبر من صفر.");
  }

  return withTransaction(db, () => {
    assertNotInClosedPeriod(db, workspaceId, input.entryDate);
    const fromAcc = db
      .prepare("SELECT id, name, currency, system_posting_role FROM accounts WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, input.fromAccountId) as { id: string; name: string; currency: string; system_posting_role: string | null } | undefined;
    const toAcc = db
      .prepare("SELECT id, name, currency, system_posting_role FROM accounts WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, input.toAccountId) as { id: string; name: string; currency: string; system_posting_role: string | null } | undefined;
    if (!fromAcc || !toAcc) {
      throw new SqliteValidationError("حساب المصدر أو حساب الوجهة للتحويل غير موجود.");
    }

    if (fromAcc.currency !== fromCurr || toAcc.currency !== toCurr ||
        fromAcc.system_posting_role === 'transferClearing' || toAcc.system_posting_role === 'transferClearing') {
      throw new SqliteValidationError("تحقق من حسابَي التحويل وعملة كل طرف.");
    }
    for (const [box, account] of [[input.fromCashboxId, fromAcc], [input.toCashboxId, toAcc]] as const) {
      if (box == null) continue;
      if (!Number.isSafeInteger(box) || !db.prepare(`SELECT 1 FROM cashboxes WHERE workspace_id=? AND id=?
          AND currency_code=? AND (account_id IS NULL OR account_id=?) AND state=1`)
          .get(workspaceId, box, account.currency, account.id))
        throw new SqliteValidationError("الصندوق لا يطابق الحساب والعملة أو غير نشط.");
    }

    // Determine replay before writing. Do not silently book legacy transfers
    // or complete a half-existing request with an unrelated second movement.
    const baseKey = postingOperationKey(input.idempotencyKey);
    const prior = baseKey ? db.prepare(`SELECT id FROM ledger_entries
      WHERE workspace_id=? AND idempotency_key IN (?,?)`).all(workspaceId, baseKey + ':out', baseKey + ':in') : [];
    if (prior.length === 1) throw new SqliteValidationError("معرّف الطلب يرتبط بتحويل غير مكتمل.", 409);
    const outEntry = writeLedgerEntry(db, workspaceId, {
      accountId: fromAcc.id,
      accountName: fromAcc.name,
      ...(input.fromCashboxId ? { cashboxId: input.fromCashboxId } : {}),
      kind: "transfer",
      typeLabel: fromCurr === toCurr ? "تحويل صادر" : `تحويل صادر (${fromCurr} → ${toCurr})`,
      payment: "cash",
      direction: "debit",
      settledOnReceipt: false,
      amount: sourceAmount,
      currency: fromCurr,
      exchangeRate: rate,
      entryDate: input.entryDate,
      details: input.details || `تحويل إلى ${toAcc.name} بسعر صرف ${rate}`,
      documentNumber: input.documentNumber || "",
      ...(baseKey ? { idempotencyKey: `${baseKey}:out` } : {}),
    }, 'cash-pair');

    const inEntry = writeLedgerEntry(db, workspaceId, {
      accountId: toAcc.id,
      accountName: toAcc.name,
      ...(input.toCashboxId ? { cashboxId: input.toCashboxId } : {}),
      kind: "transfer",
      typeLabel: fromCurr === toCurr ? "تحويل وارد" : `تحويل وارد (${fromCurr} → ${toCurr})`,
      payment: "cash",
      direction: "credit",
      settledOnReceipt: false,
      amount: convertedAmount,
      currency: toCurr,
      exchangeRate: rate,
      entryDate: input.entryDate,
      details: input.details || `تحويل من ${fromAcc.name} (${sourceAmount} ${fromCurr} × ${rate})`,
      documentNumber: input.documentNumber || "",
      ...(baseKey ? { idempotencyKey: `${baseKey}:in` } : {}),
    }, 'cash-pair');

    if (prior.length === 0) {
      // Cashbox directions describe cash flow, the reverse of asset debits.
      // One linked, balanced journal per movement excludes both document rows
      // from GL fallback. Never net a foreign currency against local units.
      const attach = db.prepare('UPDATE journal_entries SET source_ledger_id=? WHERE workspace_id=? AND id=?');
      for (const entry of [outEntry, inEntry]) {
        const clearing = stockSaleRole(db, workspaceId, 'transferClearing', entry.currency);
        const outgoing = entry.direction === 'debit';
        const journal = insertJournalEntryRow(db, workspaceId, {
          entryDate: parseNormalizedDate(entry.entryDate).iso!,
          currency: entry.currency, exchangeRate: entry.exchangeRate,
          description: `ترحيل ${entry.typeLabel} #${entry.entryNumber}`,
          lines: [
            {accountId: outgoing ? clearing : entry.accountId, debit: entry.amount},
            {accountId: outgoing ? entry.accountId : clearing, credit: entry.amount},
          ],
        });
        attach.run(entry.id, workspaceId, journal.id);
      }
      linkCashTransfer(db, workspaceId, outEntry.id, inEntry.id);
    }
    return { outEntry, inEntry, convertedAmount };
  });
}

export function getInventoryMovementsReport(
  db: DatabaseSync,
  workspaceId: string,
  options?: {
    warehouseId?: string;
    /** Keep the internal all-card matrix for reconciliation. Scope the HTTP report and export. */
    catalogScope?: "warehouse" | "workspace";
    itemId?: string;
    fromDate?: string;
    toDate?: string;
    currency?: string;
    profitBasis?: "avg" | "cost" | "last";
    movementOffset?: number;
    movementLimit?: number;
  },
) {
  // Keep legacy rows and source-linked proof on the same read snapshot while
  // allowing an existing WAL writer and preserving the caller's transaction.
  return withTransaction(db, () => {
  const warehouses = db
    .prepare("SELECT id, name FROM warehouses WHERE workspace_id = ? ORDER BY code_number ASC, name ASC")
    .all(workspaceId) as Array<{ id: string; name: string }>;
  const whNameById = new Map(warehouses.map((w) => [w.id, w.name]));

  const fromDate = options?.fromDate?.trim() || "";
  const toDate = options?.toDate?.trim() || "";
  const currency = options?.currency?.trim() || "";
  const profitBasis: "avg" | "cost" | "last" =
    options?.profitBasis === "cost" || options?.profitBasis === "last" ? options.profitBasis : "avg";

  // Newly received stock on a pending catalogue has no historical opening.
  // Use the same population for period, carry-forward and all-time offsets.
  // The movement detail queries below still expose every imported document.
  const liveInvoice = "(ii.legacy_stock_pending IS NULL OR le.source_origin='native')";
  const liveTransfer = "(ii.legacy_stock_pending IS NULL OR st.legacy_id IS NULL)";
  const invWhereParts = [
    liveInvoice,
    "le.workspace_id = ?",
    "le.deleted = 0",
    "le.posting_status IN ('posted', 'reversed')",
    "il.line_kind = 'item'",
    "il.inventory_item_id IS NOT NULL",
  ];
  const invParams: (string | number)[] = [workspaceId];
  if (options?.itemId) {
    invWhereParts.push("il.inventory_item_id = ?");
    invParams.push(options.itemId);
  }
  if (fromDate) {
    invWhereParts.push("le.entry_date >= ?");
    invParams.push(fromDate);
  }
  if (toDate) {
    invWhereParts.push("le.entry_date <= ?");
    invParams.push(toDate);
  }
  if (currency && !isAllCurrenciesMode(currency) && !isLocalReconciliationMode(currency)) {
    invWhereParts.push("le.currency = ?");
    invParams.push(currency);
  }

  const invoiceWhRows = db
    .prepare(
      `SELECT il.inventory_item_id AS item_id,
              COALESCE(NULLIF(il.warehouse_id, ''), NULLIF(le.warehouse_id, ''), ii.warehouse_id) AS wh_id,
              SUM(CASE WHEN le.doc_type IN (3, 9) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'credit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS purchases_qty,
              SUM(CASE WHEN le.doc_type IN (3, 9) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'credit')
                THEN il.total ELSE 0 END) AS purchases_val,
              SUM(CASE WHEN le.doc_type IN (2, 7) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'debit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS sales_qty,
              SUM(CASE WHEN le.doc_type IN (2, 7) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'debit')
                THEN il.total ELSE 0 END) AS sales_val,
              SUM(CASE WHEN le.doc_type = 4 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'credit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS sales_return_qty,
              SUM(CASE WHEN le.doc_type = 4 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'credit')
                THEN il.total ELSE 0 END) AS sales_return_val,
              SUM(CASE WHEN le.doc_type = 5 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'debit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS purchase_return_qty,
              SUM(CASE WHEN le.doc_type = 5 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'debit')
                THEN il.total ELSE 0 END) AS purchase_return_val
       FROM invoice_lines il
       JOIN ledger_entries le ON le.id = il.entry_id
       JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.workspace_id = il.workspace_id
       WHERE ${invWhereParts.join(" AND ")}
       GROUP BY il.inventory_item_id, wh_id`,
    )
    .all(...invParams) as Array<{
      item_id: string;
      wh_id: string;
      purchases_qty: number;
      purchases_val: number;
      sales_qty: number;
      sales_val: number;
      sales_return_qty: number;
      sales_return_val: number;
      purchase_return_qty: number;
      purchase_return_val: number;
    }>;

  const txBaseParts = [liveTransfer, "stl.workspace_id = ?", "stl.inventory_item_id IS NOT NULL"];
  const txBaseParams: (string | number)[] = [workspaceId];
  if (fromDate) {
    txBaseParts.push("st.transfer_date != '' AND st.transfer_date >= ?");
    txBaseParams.push(fromDate);
  }
  if (toDate) {
    txBaseParts.push("(st.transfer_date = '' OR st.transfer_date <= ?)");
    txBaseParams.push(toDate);
  }

  const transferOutRows = db
    .prepare(
      `SELECT stl.inventory_item_id AS item_id,
              st.from_warehouse_id AS wh_id,
              SUM(COALESCE(stl.posted_base_units, stl.quantity * (CASE COALESCE(stl.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END))) AS qty
       FROM stock_transfer_lines stl
       JOIN stock_transfers st ON st.id = stl.transfer_id AND st.workspace_id = stl.workspace_id
       JOIN inventory_items ii ON ii.id = stl.inventory_item_id AND ii.workspace_id = stl.workspace_id
       WHERE ${txBaseParts.join(" AND ")}${options?.itemId ? " AND stl.inventory_item_id = ?" : ""} AND st.from_warehouse_id IS NOT NULL
       GROUP BY stl.inventory_item_id, st.from_warehouse_id`,
    )
    .all(...txBaseParams, ...(options?.itemId ? [options.itemId] : [])) as Array<{ item_id: string; wh_id: string; qty: number }>;

  const transferInRows = db
    .prepare(
      `SELECT COALESCE(stl.destination_item_id, stl.inventory_item_id) AS item_id,
              st.to_warehouse_id AS wh_id,
              SUM(COALESCE(stl.posted_base_units, stl.quantity * (CASE COALESCE(stl.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END))) AS qty
       FROM stock_transfer_lines stl
       JOIN stock_transfers st ON st.id = stl.transfer_id AND st.workspace_id = stl.workspace_id
       JOIN inventory_items ii ON ii.id = COALESCE(stl.destination_item_id, stl.inventory_item_id) AND ii.workspace_id = stl.workspace_id
       WHERE ${txBaseParts.join(" AND ")}${options?.itemId ? " AND COALESCE(stl.destination_item_id, stl.inventory_item_id) = ?" : ""} AND st.to_warehouse_id IS NOT NULL
       GROUP BY COALESCE(stl.destination_item_id, stl.inventory_item_id), st.to_warehouse_id`,
    )
    .all(...txBaseParams, ...(options?.itemId ? [options.itemId] : [])) as Array<{ item_id: string; wh_id: string; qty: number }>;

  type StockAcc = {
    inventoryItemId: string;
    warehouseId: string;
    warehouseName: string;
    purchasesQty: number;
    purchasesValue: number;
    salesQty: number;
    salesValue: number;
    salesReturnQty: number;
    salesReturnValue: number;
    purchaseReturnQty: number;
    purchaseReturnValue: number;
    transferInQty: number;
    transferOutQty: number;
    netComputedQty: number;
  };
  // Keep exact, separate IDs (imported keys can contain "::"). The nested
  // maps preserve the per-item summation order without rescanning the catalog.
  function warehousesFor<T>(byItem: Map<string, Map<string, T>>, itemId: string): Map<string, T> {
    let group = byItem.get(itemId);
    if (!group) {
      group = new Map<string, T>();
      byItem.set(itemId, group);
    }
    return group;
  }
  const stockByItem = new Map<string, Map<string, StockAcc>>();
  // The public warehouse list follows the first appearance of each pair,
  // including transfer-only rows that can arrive after another item's rows.
  const orderedStock: StockAcc[] = [];
  const ensureAcc = (itemId: string, whId: string): StockAcc => {
    const byWarehouse = warehousesFor(stockByItem, itemId);
    let acc = byWarehouse.get(whId);
    if (!acc) {
      acc = {
        inventoryItemId: itemId,
        warehouseId: whId,
        warehouseName: whNameById.get(whId) ?? "مخزن غير معروف",
        purchasesQty: 0,
        purchasesValue: 0,
        salesQty: 0,
        salesValue: 0,
        salesReturnQty: 0,
        salesReturnValue: 0,
        purchaseReturnQty: 0,
        purchaseReturnValue: 0,
        transferInQty: 0,
        transferOutQty: 0,
        netComputedQty: 0,
      };
      byWarehouse.set(whId, acc);
      orderedStock.push(acc);
    }
    return acc;
  };

  // All-time invoice aggregates per item (for verified baseline stock offset & fallback average cost across sub-periods)
  const allTimeWhereParts = [
    liveInvoice,
    "le.workspace_id = ?",
    "le.deleted = 0",
    "le.posting_status IN ('posted', 'reversed')",
    "il.line_kind = 'item'",
    "il.inventory_item_id IS NOT NULL",
  ];
  const allTimeParams: (string | number)[] = [workspaceId];
  if (options?.itemId) {
    allTimeWhereParts.push("il.inventory_item_id = ?");
    allTimeParams.push(options.itemId);
  }
  const allTimeInvoiceNetByItem = new Map<string, number>();
  const allTimePurchaseTotals = new Map<string, { qty: number; val: number }>();
  for (const r of db
    .prepare(
      `SELECT il.inventory_item_id AS item_id,
              SUM(CASE WHEN le.doc_type IN (3, 9) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'credit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS purchases_qty,
              SUM(CASE WHEN le.doc_type IN (3, 9) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'credit')
                THEN il.total ELSE 0 END) AS purchases_val,
              SUM(CASE WHEN le.doc_type IN (2, 7) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'debit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS sales_qty,
              SUM(CASE WHEN le.doc_type = 4 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'credit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS sales_return_qty,
              SUM(CASE WHEN le.doc_type = 5 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'debit')
                THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                ELSE 0 END) AS purchase_return_qty,
              SUM(CASE WHEN le.doc_type = 5 OR (le.doc_type IS NULL AND le.kind = 'return' AND le.direction = 'debit')
                THEN il.total ELSE 0 END) AS purchase_return_val
       FROM invoice_lines il
       JOIN ledger_entries le ON le.id = il.entry_id
       JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.workspace_id = il.workspace_id
       WHERE ${allTimeWhereParts.join(" AND ")}
       GROUP BY il.inventory_item_id`,
    )
    .all(...allTimeParams) as Array<{
      item_id: string;
      purchases_qty: number;
      purchases_val: number;
      sales_qty: number;
      sales_return_qty: number;
      purchase_return_qty: number;
      purchase_return_val: number;
    }>) {
    const net =
      Number(r.purchases_qty ?? 0) +
      Number(r.sales_return_qty ?? 0) -
      Number(r.sales_qty ?? 0) -
      Number(r.purchase_return_qty ?? 0);
    allTimeInvoiceNetByItem.set(r.item_id, net);
    allTimePurchaseTotals.set(r.item_id, {
      qty: Number(r.purchases_qty ?? 0) - Number(r.purchase_return_qty ?? 0),
      val: Number(r.purchases_val ?? 0) - Number(r.purchase_return_val ?? 0),
    });
  }

  // All-time posted operational transfer net per item (where posted_base_units is recorded)
  const allTimePostedTransferNetByItem = new Map<string, number>();
  for (const r of db
    .prepare(
      `SELECT stl.inventory_item_id AS src_id,
              COALESCE(stl.destination_item_id, stl.inventory_item_id) AS dst_id,
              stl.posted_base_units AS qty
       FROM stock_transfer_lines stl
       WHERE stl.workspace_id = ? AND stl.posted_base_units IS NOT NULL`,
    )
    .all(workspaceId) as Array<{ src_id: string | null; dst_id: string | null; qty: number }>) {
    const qty = Number(r.qty ?? 0);
    if (!qty) continue;
    if (r.src_id) allTimePostedTransferNetByItem.set(r.src_id, (allTimePostedTransferNetByItem.get(r.src_id) ?? 0) - qty);
    if (r.dst_id) allTimePostedTransferNetByItem.set(r.dst_id, (allTimePostedTransferNetByItem.get(r.dst_id) ?? 0) + qty);
  }

  // Prior period net stock per (item, warehouse) strictly before fromDate
  const priorNetByItemWh = new Map<string, Map<string, number>>();
  const addPrior = (itemId: string, whId: string, quantity: number) => {
    const byWarehouse = warehousesFor(priorNetByItemWh, itemId);
    byWarehouse.set(whId, (byWarehouse.get(whId) ?? 0) + quantity);
  };
  if (fromDate) {
    const priorInvParts = [
      liveInvoice,
      "le.workspace_id = ?",
      "le.deleted = 0",
      "le.posting_status IN ('posted', 'reversed')",
      "il.line_kind = 'item'",
      "il.inventory_item_id IS NOT NULL",
      "le.entry_date < ?",
    ];
    const priorInvParams: (string | number)[] = [workspaceId, fromDate];
    if (options?.itemId) {
      priorInvParts.push("il.inventory_item_id = ?");
      priorInvParams.push(options.itemId);
    }
    if (currency && !isAllCurrenciesMode(currency) && !isLocalReconciliationMode(currency)) {
      priorInvParts.push("le.currency = ?");
      priorInvParams.push(currency);
    }
    for (const r of db
      .prepare(
        `SELECT il.inventory_item_id AS item_id,
                COALESCE(NULLIF(il.warehouse_id, ''), NULLIF(le.warehouse_id, ''), ii.warehouse_id) AS wh_id,
                SUM(CASE
                  WHEN le.doc_type IN (3, 9, 4) OR (le.doc_type IS NULL AND ((le.kind = 'invoice' AND le.direction = 'credit') OR (le.kind = 'return' AND le.direction = 'credit')))
                    THEN (il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                  WHEN le.doc_type IN (2, 7, 5) OR (le.doc_type IS NULL AND ((le.kind = 'invoice' AND le.direction = 'debit') OR (le.kind = 'return' AND le.direction = 'debit')))
                    THEN -(il.quantity * (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END) + COALESCE(il.bonus, 0))
                  ELSE 0
                END) AS net_qty
         FROM invoice_lines il
         JOIN ledger_entries le ON le.id = il.entry_id
         JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.workspace_id = il.workspace_id
         WHERE ${priorInvParts.join(" AND ")}
         GROUP BY il.inventory_item_id, wh_id`,
      )
      .all(...priorInvParams) as Array<{ item_id: string; wh_id: string; net_qty: number }>) {
      if (!r.wh_id) continue;
      addPrior(r.item_id, r.wh_id, Number(r.net_qty ?? 0));
    }

    const priorTxParts = [liveTransfer, "stl.workspace_id = ?", "stl.inventory_item_id IS NOT NULL", "(st.transfer_date = '' OR st.transfer_date < ?)"];
    const priorTxParams: (string | number)[] = [workspaceId, fromDate];
    for (const r of db
      .prepare(
        `SELECT COALESCE(stl.destination_item_id, stl.inventory_item_id) AS item_id, st.to_warehouse_id AS wh_id,
                SUM(COALESCE(stl.posted_base_units, stl.quantity * (CASE COALESCE(stl.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END))) AS qty
         FROM stock_transfer_lines stl
         JOIN stock_transfers st ON st.id = stl.transfer_id AND st.workspace_id = stl.workspace_id
         JOIN inventory_items ii ON ii.id = COALESCE(stl.destination_item_id, stl.inventory_item_id) AND ii.workspace_id = stl.workspace_id
         WHERE ${priorTxParts.join(" AND ")}${options?.itemId ? " AND COALESCE(stl.destination_item_id, stl.inventory_item_id) = ?" : ""} AND st.to_warehouse_id IS NOT NULL
         GROUP BY COALESCE(stl.destination_item_id, stl.inventory_item_id), st.to_warehouse_id`,
      )
      .all(...priorTxParams, ...(options?.itemId ? [options.itemId] : [])) as Array<{ item_id: string; wh_id: string; qty: number }>) {
      addPrior(r.item_id, r.wh_id, Number(r.qty ?? 0));
    }
    for (const r of db
      .prepare(
        `SELECT stl.inventory_item_id AS item_id, st.from_warehouse_id AS wh_id,
                SUM(COALESCE(stl.posted_base_units, stl.quantity * (CASE COALESCE(stl.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END))) AS qty
         FROM stock_transfer_lines stl
         JOIN stock_transfers st ON st.id = stl.transfer_id AND st.workspace_id = stl.workspace_id
         JOIN inventory_items ii ON ii.id = stl.inventory_item_id AND ii.workspace_id = stl.workspace_id
         WHERE ${priorTxParts.join(" AND ")}${options?.itemId ? " AND stl.inventory_item_id = ?" : ""} AND st.from_warehouse_id IS NOT NULL
         GROUP BY stl.inventory_item_id, st.from_warehouse_id`,
      )
      .all(...priorTxParams, ...(options?.itemId ? [options.itemId] : [])) as Array<{ item_id: string; wh_id: string; qty: number }>) {
      addPrior(r.item_id, r.wh_id, -Number(r.qty ?? 0));
    }
  }

  const globalPurchaseTotals = new Map<string, { qty: number; val: number }>();
  for (const r of invoiceWhRows) {
    if (r.wh_id) {
      const acc = ensureAcc(r.item_id, r.wh_id);
      acc.purchasesQty += Number(r.purchases_qty ?? 0);
      acc.purchasesValue += Number(r.purchases_val ?? 0);
      acc.salesQty += Number(r.sales_qty ?? 0);
      acc.salesValue += Number(r.sales_val ?? 0);
      acc.salesReturnQty += Number(r.sales_return_qty ?? 0);
      acc.salesReturnValue += Number(r.sales_return_val ?? 0);
      acc.purchaseReturnQty += Number(r.purchase_return_qty ?? 0);
      acc.purchaseReturnValue += Number(r.purchase_return_val ?? 0);
    }
    const g = globalPurchaseTotals.get(r.item_id) ?? { qty: 0, val: 0 };
    g.qty += Number(r.purchases_qty ?? 0) - Number(r.purchase_return_qty ?? 0);
    g.val += Number(r.purchases_val ?? 0) - Number(r.purchase_return_val ?? 0);
    globalPurchaseTotals.set(r.item_id, g);
  }
  for (const r of transferInRows) {
    ensureAcc(r.item_id, r.wh_id).transferInQty += Number(r.qty ?? 0);
  }
  for (const r of transferOutRows) {
    ensureAcc(r.item_id, r.wh_id).transferOutQty += Number(r.qty ?? 0);
  }

  for (const acc of orderedStock) {
    acc.netComputedQty =
      acc.purchasesQty + acc.salesReturnQty + acc.transferInQty - acc.salesQty - acc.purchaseReturnQty - acc.transferOutQty;
  }

  const warehouseStocks = options?.warehouseId
    ? orderedStock.filter((row) => row.warehouseId === options.warehouseId)
    : orderedStock;

  // Last purchase as of the report end. Keep purchases before fromDate,
  // and exclude an original only once its linked reversal takes effect.
  const lastPurchasePriceByItem = new Map<string, number>();
  if (!options?.itemId || options.profitBasis === "last") {
    const lpRows = db
      .prepare(
        `SELECT il.inventory_item_id AS item_id,
                (il.price / (CASE COALESCE(il.unit_num, 1) WHEN 2 THEN COALESCE(NULLIF(ii.count2, 0), 1) WHEN 3 THEN COALESCE(NULLIF(ii.count2, 0), 1) * COALESCE(NULLIF(ii.count3, 0), 1) ELSE 1 END)) AS unit_price
         FROM invoice_lines il
         JOIN ledger_entries le ON le.id = il.entry_id
         JOIN inventory_items ii ON ii.id = il.inventory_item_id AND ii.workspace_id = il.workspace_id
         WHERE le.workspace_id = ? AND le.deleted = 0 AND le.posting_status IN ('posted','reversed')
           AND ${liveInvoice}
           AND (le.doc_type IN (3, 9) OR (le.doc_type IS NULL AND le.kind = 'invoice' AND le.direction = 'credit'))
           AND il.price > 0 AND il.inventory_item_id IS NOT NULL
           AND le.reversed_entry_id IS NULL
           ${toDate ? "AND le.entry_date <= ?" : ""}
           AND NOT EXISTS (
             SELECT 1 FROM ledger_entries rev
             WHERE rev.id = le.reversal_entry_id AND rev.workspace_id = le.workspace_id
               AND rev.reversed_entry_id = le.id AND rev.deleted = 0 AND rev.posting_status = 'posted'
               ${toDate ? "AND rev.entry_date <= ?" : ""}
           )
         ORDER BY le.entry_date DESC, le.entry_number DESC, il.id DESC`,
      )
      .all(workspaceId, ...(toDate ? [toDate, toDate] : [])) as Array<{ item_id: string; unit_price: number }>;
    for (const r of lpRows) {
      if (!lastPurchasePriceByItem.has(r.item_id)) {
        lastPurchasePriceByItem.set(r.item_id, Number(r.unit_price ?? 0));
      }
    }
  }

  const catalogItems = db
    .prepare(
      `SELECT id, legacy_id, name, sku, unit, unit2, count2, avg_cost, valuation_minor, selling_price, quantity, quantity_unverified, warehouse_id, currency_code, expiry_date
       FROM inventory_items
       WHERE workspace_id = ?
       ORDER BY name DESC, COALESCE(legacy_id, 0) DESC`,
    )
    .all(workspaceId) as Array<{
      id: string;
      legacy_id: number | null;
      name: string;
      sku: string | null;
      unit: string;
      unit2: string | null;
      count2: number | null;
      avg_cost: number;
      valuation_minor: number | null;
      selling_price: number | null;
      quantity: number;
      quantity_unverified: number;
      warehouse_id: string | null;
      currency_code: string | null;
      expiry_date: string | null;
    }>;

  const round2 = (v: number) => Math.round(v * 100) / 100;
  const roundQty = (v: number) => roundMoney(v, 4);
  let totalSales = 0;
  let totalPurchases = 0;
  let totalProfit = 0;
  let totalRemainingValue = 0;
  let activeItemsCount = 0;
  const currencyTotalsMap = new Map<
    string,
    {
      currency: string;
      totalSales: number;
      totalPurchases: number;
      totalProfit: number;
      totalRemainingValue: number;
      totalRemainingQty: number;
      activeItemsCount: number;
    }
  >();
  const ensureCurrencyBucket = (curr: string) => {
    const key = curr.trim() || "ريال";
    let b = currencyTotalsMap.get(key);
    if (!b) {
      b = {
        currency: key,
        totalSales: 0,
        totalPurchases: 0,
        totalProfit: 0,
        totalRemainingValue: 0,
        totalRemainingQty: 0,
        activeItemsCount: 0,
      };
      currencyTotalsMap.set(key, b);
    }
    return b;
  };

  const catalogWarehouse = options?.catalogScope === "warehouse" ? options.warehouseId?.trim() : undefined;
  const scopedItems = catalogWarehouse ? catalogItems.filter(item => {
    const home = item.warehouse_id?.trim();
    // A legacy item may be used in several warehouses. A prior transfer also
    // establishes an opening stock relationship even without a current sale.
    return home === catalogWarehouse ||
      (!home && warehouses.length === 1 && warehouses[0].id === catalogWarehouse) ||
      stockByItem.get(item.id)?.has(catalogWarehouse) ||
      priorNetByItemWh.get(item.id)?.has(catalogWarehouse);
  }) : catalogItems;
  const itemRows = scopedItems.map((ci) => {
    let grossBuyQty = 0;
    let grossBuyVal = 0;
    let grossSellQty = 0;
    let grossSellVal = 0;
    let srQty = 0;
    let srVal = 0;
    let prQty = 0;
    let prVal = 0;
    let txIn = 0;
    let txOut = 0;

    const itemStock = stockByItem.get(ci.id);
    if (options?.warehouseId) {
      const acc = itemStock?.get(options.warehouseId);
      if (acc) {
        grossBuyQty = acc.purchasesQty;
        grossBuyVal = acc.purchasesValue;
        grossSellQty = acc.salesQty;
        grossSellVal = acc.salesValue;
        srQty = acc.salesReturnQty;
        srVal = acc.salesReturnValue;
        prQty = acc.purchaseReturnQty;
        prVal = acc.purchaseReturnValue;
        txIn = acc.transferInQty;
        txOut = acc.transferOutQty;
      }
    } else if (itemStock) {
      for (const acc of itemStock.values()) {
        grossBuyQty += acc.purchasesQty;
        grossBuyVal += acc.purchasesValue;
        grossSellQty += acc.salesQty;
        grossSellVal += acc.salesValue;
        srQty += acc.salesReturnQty;
        srVal += acc.salesReturnValue;
        prQty += acc.purchaseReturnQty;
        prVal += acc.purchaseReturnValue;
        txIn += acc.transferInQty;
        txOut += acc.transferOutQty;
      }
    }

    const buyQty = roundQty(grossBuyQty - prQty);
    const buyTotal = round2(grossBuyVal - prVal);
    const sellQty = roundQty(grossSellQty - srQty);
    const sellTotal = round2(grossSellVal - srVal);
    const transferInQty = roundQty(txIn);
    const transferOutQty = roundQty(txOut);

    const baselineOpening = ci.quantity_unverified
      ? 0
      : Number(ci.quantity ?? 0) - (allTimeInvoiceNetByItem.get(ci.id) ?? 0) - (allTimePostedTransferNetByItem.get(ci.id) ?? 0);
    const itemWhId = String(ci.warehouse_id ?? "").trim();
    const baselineForScope =
      !options?.warehouseId ||
      options.warehouseId === itemWhId ||
      (!itemWhId && warehouses.length === 1 && warehouses[0]?.id === options.warehouseId)
        ? baselineOpening
        : 0;
    let priorMovementNet = 0;
    const priorStock = priorNetByItemWh.get(ci.id);
    if (priorStock) {
      if (options?.warehouseId) {
        priorMovementNet = priorStock.get(options.warehouseId) ?? 0;
      } else {
        for (const qty of priorStock.values()) priorMovementNet += qty;
      }
    }
    const openingQty = roundQty(baselineForScope + priorMovementNet);
    const periodNetQty = roundQty(buyQty + transferInQty - sellQty - transferOutQty);
    const availableQty = roundQty(openingQty + periodNetQty);

    const gTot = globalPurchaseTotals.get(ci.id);
    const allTot = allTimePurchaseTotals.get(ci.id);
    const catalogCost = Number(ci.avg_cost ?? 0);
    const fallbackPurchaseAvg =
      gTot && gTot.qty > 0
        ? gTot.val / gTot.qty
        : allTot && allTot.qty > 0
          ? allTot.val / allTot.qty
          : 0;
    const fallbackCost = catalogCost > 0 ? catalogCost : fallbackPurchaseAvg;
    const localAvgCost =
      !ci.quantity_unverified && catalogCost > 0
        ? catalogCost
        : buyQty !== 0 && buyTotal / buyQty > 0
          ? buyTotal / buyQty
          : fallbackCost;
    const lastPrice = lastPurchasePriceByItem.get(ci.id) ?? localAvgCost;

    const unitCostBasis =
      profitBasis === "cost"
        ? catalogCost > 0
          ? catalogCost
          : localAvgCost
        : profitBasis === "last"
          ? lastPrice
          : localAvgCost;

    const remainingValue = profitBasis === "cost" && !ci.quantity_unverified && availableQty === ci.quantity && ci.valuation_minor != null
      ? fromMinorUnits(effectiveInventoryValuationMinor(availableQty, catalogCost, ci.valuation_minor))
      : mulMoney(availableQty, unitCostBasis, 2);
    const profit = subMoney(sellTotal, mulMoney(sellQty, unitCostBasis, 2));
    const hasMovement =
      grossBuyQty !== 0 ||
      prQty !== 0 ||
      grossSellQty !== 0 ||
      srQty !== 0 ||
      transferInQty !== 0 ||
      transferOutQty !== 0;

    const itemCurrency = (currency && currency !== "الكل" && currency !== "جميع العملات")
      ? currency
      : (String(ci.currency_code ?? "").trim() || "ريال");

    if (hasMovement || (!ci.quantity_unverified && openingQty !== 0) || Math.abs(availableQty) > 0.0001) {
      if (hasMovement) activeItemsCount += 1;
      totalSales += sellTotal;
      totalPurchases += buyTotal;
      totalProfit += profit;
      totalRemainingValue += remainingValue;
      const cb = ensureCurrencyBucket(itemCurrency);
      if (hasMovement) cb.activeItemsCount += 1;
      cb.totalSales += sellTotal;
      cb.totalPurchases += buyTotal;
      cb.totalProfit += profit;
      cb.totalRemainingValue += remainingValue;
      cb.totalRemainingQty += availableQty;
    }

    return {
      id: ci.id,
      code: ci.legacy_id ?? null,
      name: ci.name,
      sku: ci.sku || "",
      unit: ci.unit || "حبة",
      unit2: ci.unit2 || "",
      count2: ci.count2 ?? null,
      warehouseId: itemWhId,
      currencyCode: String(ci.currency_code ?? "").trim() || "ريال",
      ...(ci.expiry_date ? { expiryDate: String(ci.expiry_date) } : {}),
      openingQty,
      periodNetQty,
      buyQty,
      sellQty,
      transferInQty,
      transferOutQty,
      buyTotal,
      sellTotal,
      availableQty,
      unitCost: round2(unitCostBasis),
      remainingValue,
      profit,
      avgCost: Number(ci.avg_cost ?? 0),
      sellingPrice: ci.selling_price ?? undefined,
      catalogQuantity: Number(ci.quantity ?? 0),
      quantityUnverified: Boolean(ci.quantity_unverified),
      hasMovement,
    };
  });

  let movements: Array<{
    source: "invoice" | "transfer";
    refId: string;
    entryNumber?: number;
    date: string;
    label: string;
    accountName: string;
    warehouseName: string;
    warehouseId?: string;
    fromWarehouseId?: string;
    toWarehouseId?: string;
    quantity: number;
    unit: string;
    unitNum: number;
    baseQuantity: number;
    effectQty: number;
    price: number;
    total: number;
    bonus?: number;
    currency?: string;
    documentNumber?: string;
    details?: string;
    docType?: number | null;
    kind?: string;
  }> = [];

  let movementPage: { offset: number; limit: number; total: number; hasMore: boolean } | undefined;
  if (options?.itemId) {
    const scopeWhId = options?.warehouseId?.trim() || "";
    const invMoveWhere = ["le.workspace_id = ?", "le.deleted = 0", "le.posting_status != 'draft'", "il.inventory_item_id = ?"];
    const invMoveParams: (string | number)[] = [workspaceId, options.itemId];
    if (scopeWhId) {
      invMoveWhere.push("COALESCE(NULLIF(il.warehouse_id, ''), NULLIF(le.warehouse_id, ''), ii.warehouse_id) = ?");
      invMoveParams.push(scopeWhId);
    }
    if (fromDate) {
      invMoveWhere.push("le.entry_date >= ?");
      invMoveParams.push(fromDate);
    }
    if (toDate) {
      invMoveWhere.push("le.entry_date <= ?");
      invMoveParams.push(toDate);
    }

    const invMoves = db
      .prepare(
        `SELECT le.id AS ref_id, le.entry_number, le.entry_date AS dt, le.type_label, le.kind, le.doc_type,
                le.direction, le.account_name, le.currency, le.document_number, le.details,
                COALESCE(NULLIF(il.warehouse_id, ''), NULLIF(le.warehouse_id, ''), ii.warehouse_id) AS wh_id,
                le.warehouse_name, il.quantity, il.unit, il.unit_num, il.bonus, il.price, il.total,
                ii.count2, ii.count3
         FROM invoice_lines il
         JOIN ledger_entries le ON le.id = il.entry_id
         LEFT JOIN inventory_items ii ON ii.id = il.inventory_item_id
         WHERE ${invMoveWhere.join(" AND ")}
         ORDER BY le.entry_date DESC, le.entry_number DESC
         LIMIT 500`,
      )
      .all(...invMoveParams) as Array<Record<string, unknown>>;

    const txMoveWhere = ["stl.workspace_id = ?", "(stl.inventory_item_id = ? OR stl.destination_item_id = ?)"];
    const txMoveParams: (string | number)[] = [workspaceId, options.itemId, options.itemId];
    if (scopeWhId) {
      txMoveWhere.push("(st.from_warehouse_id = ? OR st.to_warehouse_id = ?)");
      txMoveParams.push(scopeWhId, scopeWhId);
    }
    if (fromDate) {
      txMoveWhere.push("(st.transfer_date != '' AND st.transfer_date >= ?)");
      txMoveParams.push(fromDate);
    }
    if (toDate) {
      txMoveWhere.push("(st.transfer_date != '' AND st.transfer_date <= ?)");
      txMoveParams.push(toDate);
    }

    const txMoves = db
      .prepare(
        `SELECT st.id AS tx_id, st.transfer_date AS dt, st.transfer_type, st.from_warehouse_id, st.to_warehouse_id,
                st.raw_from_store_id, st.raw_to_store_id, st.details, stl.inventory_item_id, stl.destination_item_id,
                stl.quantity, stl.unit, stl.unit_num, stl.posted_base_units, stl.posted_cost_minor,
                ii.count2, ii.count3
         FROM stock_transfer_lines stl
         JOIN stock_transfers st ON st.id = stl.transfer_id AND st.workspace_id = stl.workspace_id
         LEFT JOIN inventory_items ii ON ii.id = stl.inventory_item_id
         WHERE ${txMoveWhere.join(" AND ")}
         ORDER BY st.transfer_date DESC, st.id DESC
         LIMIT 500`,
      )
      .all(...txMoveParams) as Array<Record<string, unknown>>;

    const allMovements = [
      ...invMoves.map((m) => {
        const mult = unitMultiplierForItem(Number(m.unit_num ?? 1), Number(m.count2 ?? 0), Number(m.count3 ?? 0));
        const bonusVal = Number(m.bonus ?? 0);
        const baseQuantity = Number(m.quantity ?? 0) * mult + bonusVal;
        const sign = stockSignForEntry(String(m.kind ?? ""), String(m.direction ?? ""), m.doc_type as number | null);
        const whId = String(m.wh_id ?? "");
        return {
          source: "invoice" as const,
          refId: String(m.ref_id),
          entryNumber: Number(m.entry_number ?? 0),
          date: String(m.dt ?? ""),
          label: String(m.type_label ?? ""),
          accountName: String(m.account_name ?? ""),
          warehouseName: whNameById.get(whId) ?? (String(m.warehouse_name ?? "") || "—"),
          warehouseId: whId || undefined,
          quantity: Number(m.quantity ?? 0),
          unit: String(m.unit ?? "حبة"),
          unitNum: Number(m.unit_num ?? 1),
          baseQuantity,
          effectQty: sign * baseQuantity,
          price: Number(m.price ?? 0),
          total: Number(m.total ?? 0),
          bonus: bonusVal > 0 ? bonusVal : undefined,
          currency: String(m.currency ?? "").trim() || undefined,
          documentNumber: String(m.document_number ?? "").trim() || undefined,
          details: String(m.details ?? "").trim() || undefined,
          docType: m.doc_type !== null && m.doc_type !== undefined ? Number(m.doc_type) : null,
          kind: String(m.kind ?? "") || undefined,
        };
      }),
      ...txMoves.map((t) => {
        const mult = unitMultiplierForItem(Number(t.unit_num ?? 1), Number(t.count2 ?? 0), Number(t.count3 ?? 0));
        const baseQuantity = t.posted_base_units != null ? Number(t.posted_base_units) : Number(t.quantity ?? 0) * mult;
        const fromId = t.from_warehouse_id ? String(t.from_warehouse_id) : "";
        const toId = t.to_warehouse_id ? String(t.to_warehouse_id) : "";
        const fromName = fromId ? (whNameById.get(fromId) ?? fromId) : `مخزن #${String(t.raw_from_store_id ?? "?")}`;
        const toName = toId ? (whNameById.get(toId) ?? toId) : `مخزن #${String(t.raw_to_store_id ?? "?")}`;
        const dstItemId = t.destination_item_id ? String(t.destination_item_id) : "";
        const srcItemId = t.inventory_item_id ? String(t.inventory_item_id) : "";
        let scopedEffect = 0;
        if (scopeWhId) {
          scopedEffect = (toId === scopeWhId ? baseQuantity : 0) - (fromId === scopeWhId ? baseQuantity : 0);
        } else if (dstItemId && dstItemId !== srcItemId) {
          scopedEffect = options.itemId === dstItemId ? baseQuantity : options.itemId === srcItemId ? -baseQuantity : 0;
        }
        const isAdjustment = Number(t.transfer_type) === 3;
        const postedValue = t.posted_cost_minor != null ? fromMinorUnits(Number(t.posted_cost_minor)) : 0;
        return {
          source: "transfer" as const,
          refId: `tx-${String(t.tx_id)}`,
          date: String(t.dt ?? ""),
          label: isAdjustment
            ? "تسوية / جرد مخزني"
            : scopedEffect > 0
              ? "تحويل وارد"
              : scopedEffect < 0
                ? "تحويل صادر"
                : "تحويل مخزني",
          accountName: `${fromName} ⟵ ${toName}`,
          warehouseName: scopeWhId ? (whNameById.get(scopeWhId) ?? toName) : toName,
          warehouseId: scopeWhId || toId || undefined,
          fromWarehouseId: fromId || undefined,
          toWarehouseId: toId || undefined,
          quantity: Number(t.quantity ?? 0),
          unit: String(t.unit ?? "حبة"),
          unitNum: Number(t.unit_num ?? 1),
          baseQuantity,
          effectQty: scopedEffect,
          price: baseQuantity > 0 && postedValue > 0 ? round2(postedValue / baseQuantity) : 0,
          total: postedValue,
          details: String(t.details ?? "").trim() || undefined,
        };
      }),
    ].sort((a, b) => b.date.localeCompare(a.date));
    const safeOffset = Math.max(0, Math.floor(Number(options?.movementOffset ?? 0) || 0));
    const safeLimit = options?.movementLimit != null ? Math.min(500, Math.max(1, Math.floor(Number(options.movementLimit) || 50))) : allMovements.length || 50;
    movements = allMovements.slice(safeOffset, safeOffset + safeLimit);
    movementPage = {
      offset: safeOffset,
      limit: safeLimit,
      total: allMovements.length,
      hasMore: safeOffset + movements.length < allMovements.length,
    };
  }

  const unresolvedTransfers = db
    .prepare(
      `SELECT st.id, st.transfer_date, st.transfer_type, st.raw_from_store_id, st.raw_to_store_id, st.details,
              (SELECT COUNT(*) FROM stock_transfer_lines stl WHERE stl.transfer_id = st.id) AS lines_count
       FROM stock_transfers st
       WHERE st.workspace_id = ? AND (st.from_warehouse_id IS NULL OR st.to_warehouse_id IS NULL)
       ${catalogWarehouse ? "AND (st.from_warehouse_id = ? OR st.to_warehouse_id = ?)" : ""}
       ORDER BY st.id ASC`,
    )
    .all(workspaceId, ...(catalogWarehouse ? [catalogWarehouse, catalogWarehouse] : [])) as Array<Record<string, unknown>>;

  const negativeComputedItems = itemRows
    .filter((row) => row.availableQty < -0.0001)
    .map((row) => ({
      id: row.id,
      name: row.name,
      netComputedQty: row.availableQty,
    }))
    .slice(0, 50);

  const totalsByCurrency = [...currencyTotalsMap.values()].map((b) => ({
    currency: b.currency,
    totalSales: round2(b.totalSales),
    totalPurchases: round2(b.totalPurchases),
    totalProfit: round2(b.totalProfit),
    totalRemainingValue: round2(b.totalRemainingValue),
    totalRemainingQty: roundQty(b.totalRemainingQty),
    activeItemsCount: b.activeItemsCount,
  }));

  const legacy = {
    warehouses,
    warehouseStocks,
    itemRows,
    totals: {
      totalSales: round2(totalSales),
      totalPurchases: round2(totalPurchases),
      totalProfit: round2(totalProfit),
      totalRemainingValue: round2(totalRemainingValue),
      activeItemsCount,
      profitBasis,
    },
    totalsByCurrency,
    movements,
    ...(movementPage ? { movementPage } : {}),
    anomalies: {
      unverifiedItemsCount: scopedItems.reduce((total, item) => total + Number(item.quantity_unverified === 1), 0),
      unresolvedTransfersCount: unresolvedTransfers.length,
      unresolvedTransfers: unresolvedTransfers.map((u) => ({
        id: Number(u.id),
        transferDate: String(u.transfer_date ?? ""),
        transferType: Number(u.transfer_type ?? 1),
        rawFromStoreId: u.raw_from_store_id === null ? null : Number(u.raw_from_store_id),
        rawToStoreId: u.raw_to_store_id === null ? null : Number(u.raw_to_store_id),
        details: String(u.details ?? ""),
        linesCount: Number(u.lines_count ?? 0),
      })),
      negativeComputedItems,
    },
  };
  // The selected last-purchase basis is a comparison, not booked carrying
  // value. A specific dated item with a nonzero balance or sale cannot
  // silently use the current catalog average when no dated purchase exists.
  if (toDate && profitBasis === "last" && options?.itemId) {
    const selected = itemRows.find(row => row.id === options.itemId);
    if (selected && (selected.availableQty !== 0 || selected.sellQty !== 0) &&
        !lastPurchasePriceByItem.has(selected.id)) {
      throw new SqliteValidationError("HISTORICAL_COST_UNAVAILABLE: لا يوجد سعر شراء موثق حتى تاريخ التقرير.", 422);
    }
  }
  // Leave undated and explicitly comparative last-price reports on their
  // original contract. Only dated avg/cost can claim historical proof.
  if (!toDate || profitBasis === "last") return legacy;
  const scope = { currency, warehouseId: options?.warehouseId, itemId: options?.itemId };
  const proof = readHistoricalInventoryValuations(db, workspaceId, toDate, fromDate || undefined);
  const historical = projectHistoricalInventoryReport(legacy, proof, scope);
  const byId = new Map(historical.itemRows.map(row => [row.id, row]));
  const selectedCurrency = currency && currency !== "الكل" && currency !== "جميع العملات" ? currency : "";
  const deltas = new Map<string, { value: number; profit: number }>();
  const correctedRows = legacy.itemRows.map(row => {
    const proven = byId.get(row.id);
    if (!proven) throw new Error("Missing historical projection row");
    const verified = proven.costAvailability === "verified";
    // Compatibility fields remain numerical for old legacy consumers; the
    // explicit nullable actual fields are the only authoritative historical
    // valuation. Never convert unavailable actual cost into zero.
    const actual = {
      costAvailability: proven.costAvailability,
      historicalCostReason: proven.historicalCostReason,
      sourceLedgerIds: proven.sourceLedgerIds,
      actualUnitCost: proven.unitCost,
      actualRemainingValue: proven.remainingValue,
      actualProfit: proven.profit,
      valuationBasis: verified ? "posted_source" as const : "legacy_estimate" as const,
    };
    if (!verified) return {
      ...row, ...actual,
      legacyEstimate: {unitCost: row.unitCost, remainingValue: row.remainingValue, profit: row.profit},
    };
    const corrected = {
      ...row, ...actual, unitCost: proven.unitCost!, remainingValue: proven.remainingValue!, profit: proven.profit!,
    };
    const contributes = row.hasMovement || (!row.quantityUnverified && row.openingQty !== 0) ||
      Math.abs(row.availableQty) > 0.0001;
    const inScope = (!selectedCurrency || row.currencyCode === selectedCurrency) &&
      (!options?.itemId || row.id === options.itemId);
    if (contributes && inScope) {
      const key = selectedCurrency || row.currencyCode;
      const d = deltas.get(key) ?? {value: 0, profit: 0};
      d.value = addMoney(d.value, subMoney(corrected.remainingValue, row.remainingValue));
      d.profit = addMoney(d.profit, subMoney(corrected.profit, row.profit));
      deltas.set(key, d);
    }
    return corrected;
  });
  let compatibilityValue = legacy.totals.totalRemainingValue;
  let compatibilityProfit = legacy.totals.totalProfit;
  for (const d of deltas.values()) {
    compatibilityValue = addMoney(compatibilityValue, d.value);
    compatibilityProfit = addMoney(compatibilityProfit, d.profit);
  }
  const correctedBuckets = legacy.totalsByCurrency.map(bucket => {
    const d = deltas.get(bucket.currency);
    return d ? {
      ...bucket,
      totalRemainingValue: addMoney(bucket.totalRemainingValue, d.value),
      totalProfit: addMoney(bucket.totalProfit, d.profit),
    } : bucket;
  });
  return {
    ...legacy,
    itemRows: correctedRows,
    totals: {...legacy.totals, totalRemainingValue: compatibilityValue, totalProfit: compatibilityProfit},
    totalsByCurrency: correctedBuckets,
    // Old report fields are compatibility estimates wherever the source cannot
    // prove historical value. New consumers must use this explicitly scoped,
    // nullable actual projection for valuation and never pool currencies.
    historicalValuation: {
      scope: { fromDate: fromDate || null, toDate, currency: selectedCurrency || null,
        warehouseId: options?.warehouseId || null, itemId: options?.itemId || null },
      totals: historical.totals,
      totalsByCurrency: historical.totalsByCurrency,
      legacyNumericFieldsAreEstimates: historical.totals.costAvailability === "unavailable" ||
        historical.totals.mixedCurrenciesRequireApprovedConversion,
    },
  };
  }, "DEFERRED");
}

/** Explicit authoritative historical reader retained for callers requiring
 * nullable value/cost rather than the backwards-compatible report fields. */
export function getProvenanceInventoryMovementsReport(
  db: DatabaseSync,
  workspaceId: string,
  options: Omit<NonNullable<Parameters<typeof getInventoryMovementsReport>[2]>, "profitBasis"> & {
    toDate: string;
    profitBasis?: "avg" | "cost";
  },
) {
  // The optional projection performs additional proof reads after the primary
  // report. Share the same outer snapshot, including any caller-owned one.
  return withTransaction(db, () => {
  const original = getInventoryMovementsReport(db, workspaceId, options);
  const proof = readHistoricalInventoryValuations(db, workspaceId, options.toDate, options.fromDate);
  const { integrationStatus: _stagedStatus, ...actual } = projectHistoricalInventoryReport(original, proof, options);
  return { ...original, ...actual };
  }, "DEFERRED");
}

export function getCashboxesReport(
  db: DatabaseSync,
  workspaceId: string,
  options?: { currency?: string; fromDate?: string; toDate?: string },
) {
  const currency = options?.currency?.trim() || "";
  const fromDate = options?.fromDate?.trim() || "";
  const toDate = options?.toDate?.trim() || "";

  const scopeParts = [
    "le.deleted = 0",
    "le.posting_status IN ('posted', 'reversed')",
    "(le.settled_on_receipt = 1 OR le.payment = 'cash')",
    "(le.kind IN ('voucher', 'invoice', 'return') OR le.cashbox_id IS NOT NULL)",
  ];
  const scopeParams: (string | number)[] = [];
  if (currency && !isAllCurrenciesMode(currency) && !isLocalReconciliationMode(currency)) {
    scopeParts.push("le.currency = ?");
    scopeParams.push(currency);
  }
  if (fromDate) {
    scopeParts.push("le.entry_date >= ?");
    scopeParams.push(fromDate);
  }
  if (toDate) {
    scopeParts.push("le.entry_date <= ?");
    scopeParams.push(toDate);
  }
  const activeScope = scopeParts.join(" AND ");
  const inCondition = `((le.kind IN ('voucher', 'transfer', 'simple-entry') AND le.direction = 'credit') OR (le.kind NOT IN ('voucher', 'transfer', 'simple-entry') AND (le.doc_type IN (2, 7, 5) OR (le.doc_type IS NULL AND le.direction = 'debit'))))`;
  const outCondition = `((le.kind IN ('voucher', 'transfer', 'simple-entry') AND le.direction = 'debit') OR (le.kind NOT IN ('voucher', 'transfer', 'simple-entry') AND (le.doc_type IN (3, 9, 4) OR (le.doc_type IS NULL AND le.direction = 'credit'))))`;

  const rows = db
    .prepare(
      `SELECT cb.id, cb.name, cb.currency_code, cb.state, cb.box_type, cb.sort_order, cb.legacy_id,
              COALESCE(SUM(CASE WHEN ${activeScope} AND ${inCondition} THEN le.amount ELSE 0 END), 0) AS total_in,
              COALESCE(SUM(CASE WHEN ${activeScope} AND ${outCondition} THEN le.amount ELSE 0 END), 0) AS total_out,
              COUNT(CASE WHEN ${activeScope} THEN 1 END) AS entry_count
       FROM cashboxes cb
       LEFT JOIN ledger_entries le ON le.workspace_id = cb.workspace_id AND le.cashbox_id = cb.id
       WHERE cb.workspace_id = ?
       GROUP BY cb.id
       ORDER BY cb.sort_order ASC, cb.id ASC`,
    )
    .all(...scopeParams, ...scopeParams, ...scopeParams, workspaceId) as Array<Record<string, unknown>>;

  const unlinkedByCurrencyRows = db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(le.currency), ''), 'عملة غير معرّفة') AS currency,
              COALESCE(SUM(CASE WHEN ${inCondition} THEN le.amount ELSE 0 END), 0) AS unlinked_in,
              COALESCE(SUM(CASE WHEN ${outCondition} THEN le.amount ELSE 0 END), 0) AS unlinked_out,
              COUNT(*) AS unlinked_count
       FROM ledger_entries le
       WHERE le.workspace_id = ? AND le.cashbox_id IS NULL AND ${activeScope}
       GROUP BY COALESCE(NULLIF(TRIM(le.currency), ''), 'عملة غير معرّفة')`,
    )
    .all(workspaceId, ...scopeParams) as Array<{
      currency: string;
      unlinked_in: number;
      unlinked_out: number;
      unlinked_count: number;
    }>;

  const linkedByCurrencyRows = db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(le.currency), ''), NULLIF(TRIM(cb.currency_code), ''), 'عملة غير معرّفة') AS currency,
              COALESCE(SUM(CASE WHEN ${inCondition} THEN le.amount ELSE 0 END), 0) AS linked_in,
              COALESCE(SUM(CASE WHEN ${outCondition} THEN le.amount ELSE 0 END), 0) AS linked_out
       FROM ledger_entries le
       JOIN cashboxes cb ON cb.id = le.cashbox_id AND cb.workspace_id = le.workspace_id
       WHERE le.workspace_id = ? AND ${activeScope}
       GROUP BY COALESCE(NULLIF(TRIM(le.currency), ''), NULLIF(TRIM(cb.currency_code), ''), 'عملة غير معرّفة')`,
    )
    .all(workspaceId, ...scopeParams) as Array<{
      currency: string;
      linked_in: number;
      linked_out: number;
    }>;

  const mapped = rows.map((r) => {
    const totalIn = Number(r.total_in ?? 0);
    const totalOut = Number(r.total_out ?? 0);
    const state = Number(r.state ?? 1);
    return {
      id: Number(r.id),
      name: String(r.name ?? ""),
      currencyCode: String(r.currency_code ?? "ريال"),
      state,
      boxType: Number(r.box_type ?? 1),
      sortOrder: Number(r.sort_order ?? 0),
      isActive: state === 1,
      totalIn,
      totalOut,
      netBalance: totalIn - totalOut,
      entryCount: Number(r.entry_count ?? 0),
      ...(r.legacy_id !== null && r.legacy_id !== undefined ? { legacyId: Number(r.legacy_id) } : {}),
    };
  });

  const round2 = (v: number) => roundMoney(v, 2);
  const currencyRecMap = new Map<
    string,
    {
      currency: string;
      linkedCashboxesNet: number;
      unlinkedCashIn: number;
      unlinkedCashOut: number;
      unlinkedCashNet: number;
      unlinkedCashCount: number;
      totalCashNet: number;
    }
  >();
  const ensureCurrRec = (curr: string) => {
    const k = curr.trim() || "عملة غير معرّفة";
    let entry = currencyRecMap.get(k);
    if (!entry) {
      entry = {
        currency: k,
        linkedCashboxesNet: 0,
        unlinkedCashIn: 0,
        unlinkedCashOut: 0,
        unlinkedCashNet: 0,
        unlinkedCashCount: 0,
        totalCashNet: 0,
      };
      currencyRecMap.set(k, entry);
    }
    return entry;
  };
  let excludedCurrencyCount = 0;
  const unresolvedByCurrency: Array<{ currency: string; net: number; count: number }> = [];
  for (const r of linkedByCurrencyRows) {
    if (isUnknownCurrencyLabel(r.currency)) {
      unresolvedByCurrency.push({ currency: r.currency, net: round2(Number(r.linked_in ?? 0) - Number(r.linked_out ?? 0)), count: 1 });
      continue;
    }
    const rec = ensureCurrRec(r.currency);
    rec.linkedCashboxesNet = round2(rec.linkedCashboxesNet + Number(r.linked_in ?? 0) - Number(r.linked_out ?? 0));
  }
  for (const r of unlinkedByCurrencyRows) {
    if (isUnknownCurrencyLabel(r.currency)) {
      excludedCurrencyCount += Number(r.unlinked_count ?? 0);
      unresolvedByCurrency.push({ currency: r.currency, net: round2(Number(r.unlinked_in ?? 0) - Number(r.unlinked_out ?? 0)), count: Number(r.unlinked_count ?? 0) });
      continue;
    }
    const rec = ensureCurrRec(r.currency);
    rec.unlinkedCashIn = round2(rec.unlinkedCashIn + Number(r.unlinked_in ?? 0));
    rec.unlinkedCashOut = round2(rec.unlinkedCashOut + Number(r.unlinked_out ?? 0));
    rec.unlinkedCashNet = round2(rec.unlinkedCashIn - rec.unlinkedCashOut);
    rec.unlinkedCashCount += Number(r.unlinked_count ?? 0);
  }
  const totalsByCurrency = [...currencyRecMap.values()].map((rec) => ({
    ...rec,
    totalCashNet: round2(rec.linkedCashboxesNet + rec.unlinkedCashNet),
  }));

  const isSingleKnownCurrency = Boolean(currency && currency !== "الكل" && currency !== "جميع العملات");
  const knownUnlinkedRows = unlinkedByCurrencyRows.filter((r) => !isUnknownCurrencyLabel(r.currency));
  const linkedCashboxesNet = isSingleKnownCurrency || totalsByCurrency.length <= 1
    ? round2(mapped.reduce((sum, r) => sum + r.netBalance, 0))
    : 0;
  const unlinkedCashIn = isSingleKnownCurrency || totalsByCurrency.length <= 1
    ? round2(knownUnlinkedRows.reduce((sum, r) => sum + Number(r.unlinked_in ?? 0), 0))
    : 0;
  const unlinkedCashOut = isSingleKnownCurrency || totalsByCurrency.length <= 1
    ? round2(knownUnlinkedRows.reduce((sum, r) => sum + Number(r.unlinked_out ?? 0), 0))
    : 0;
  const unlinkedCashNet = round2(unlinkedCashIn - unlinkedCashOut);
  const unlinkedCashCount = knownUnlinkedRows.reduce((sum, r) => sum + Number(r.unlinked_count ?? 0), 0);
  const activeCount = mapped.filter((r) => r.isActive).length;

  return {
    cashboxes: mapped,
    reconciliation: {
      currencyFilter: currency || "الكل",
      fromDate: fromDate || null,
      toDate: toDate || null,
      linkedCashboxesNet,
      unlinkedCashIn,
      unlinkedCashOut,
      unlinkedCashNet,
      unlinkedCashCount,
      totalCashNet: round2(linkedCashboxesNet + unlinkedCashNet),
      activeCount,
      inactiveCount: mapped.length - activeCount,
      totalsByCurrency,
      excludedCurrencyCount,
      unresolvedByCurrency,
    },
  };
}

export function deleteLedgerEntryRow(db: DatabaseSync, workspaceId: string, entryId: string): void {
  const runDelete = () => {
    const existing = db
      .prepare("SELECT id, deleted, kind, direction, doc_type, posting_status FROM ledger_entries WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, entryId) as
      | { id: string; deleted: number; kind: string; direction: string; doc_type: number | null; posting_status: string }
      | undefined;
    if (!existing) return;

    const status = String(existing.posting_status ?? "posted");
    assertMutablePostingState(status);
    if (isFinancialPostingKind(existing.kind) && (status === "posted" || status === "reversed")) {
      throw new SqliteValidationError(
        "لا يمكن حذف قيد مرحّل نهائيًا؛ يجب إلغاء أثره عبر قيد عكسي معتمد للحفاظ على تسلسل الدفاتر.",
      );
    }

    retainLedgerNumber(db, workspaceId, entryId);
    db.prepare("DELETE FROM ledger_entries WHERE workspace_id = ? AND id = ?").run(workspaceId, entryId);
    writeAudit(db, workspaceId, workspaceId, "ledger_entries", entryId, "delete", {});
  };
  withTransaction(db, runDelete);
}

export function upsertWarehouseRow(
  db: DatabaseSync,
  workspaceId: string,
  warehouse: Partial<WarehouseRecord> & { name: string },
  existingId?: string,
): WarehouseRecord {
  ensureEmptyWorkspace(db, workspaceId);
  const id = existingId || makeId("wh");
  const clean = sanitizeWarehousePayload({ ...warehouse, ownerId: workspaceId });
  if(existingId&&!db.prepare('SELECT 1 FROM warehouses WHERE workspace_id=? AND id=?').get(workspaceId,existingId))throw new SqliteValidationError('المخزن غير موجود.');
  if(db.prepare('SELECT 1 FROM warehouses WHERE workspace_id=? AND name=? AND id<>?').get(workspaceId,clean.name,id))throw new SqliteValidationError('اسم المخزن مستخدم.');
  const now = nowIso();
  return withTransaction(db, () => {
    if (clean.isDefault) {
      db.prepare("UPDATE warehouses SET is_default = 0, updated_at = ? WHERE workspace_id = ?").run(now, workspaceId);
    }
    const existing = db.prepare("SELECT id FROM warehouses WHERE workspace_id = ? AND id = ?").get(workspaceId, id);
    if (existing) {
      db.prepare(
        "UPDATE warehouses SET name = ?, details = ?, is_default = ?, updated_at = ? WHERE workspace_id = ? AND id = ?",
      ).run(clean.name, clean.details, clean.isDefault ? 1 : 0, now, workspaceId, id);
      writeAudit(db, workspaceId, workspaceId, "warehouses", id, "update", { name: clean.name });
    } else {
      db.prepare(
        `INSERT INTO warehouses (id, workspace_id, code_number, name, details, is_default, state, legacy_ref, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ).run(id, workspaceId, clean.codeNumber, clean.name, clean.details, clean.isDefault ? 1 : 0, clean.legacyRef ?? null, now, now);
      writeAudit(db, workspaceId, workspaceId, "warehouses", id, "insert", { name: clean.name });
    }
    const row = db.prepare("SELECT * FROM warehouses WHERE workspace_id = ? AND id = ?").get(workspaceId, id) as Record<string, unknown>;
    return mapWarehouseRow(row);
  });
}

function normalizeCatalogUnits(input: Partial<InventoryItemRecord>, label: string) {
  const posNum = (v: unknown, field: string, decimals: number): number | null =>
    optionalNonNegativeFinancialField(v, `${field} للصنف «${label}»`, decimals, true) ?? null;
  const unit2 = String(input.unit2 ?? "").trim().slice(0, 32);
  const unit3 = String(input.unit3 ?? "").trim().slice(0, 32);
  const count2 = posNum(input.count2, "معامل الوحدة 2", 0);
  const count3 = posNum(input.count3, "معامل الوحدة 3", 0);
  const sprice2 = posNum(input.sprice2, "سعر الوحدة 2", 2);
  const sprice3 = posNum(input.sprice3, "سعر الوحدة 3", 2);
  if (unit3 && !unit2) {
    throw new SqliteValidationError(`الصنف «${label}»: لا يمكن تحديد الوحدة 3 دون الوحدة 2.`);
  }
  if (unit2 && !(count2 && Number.isSafeInteger(count2) && count2 > 0)) {
    throw new SqliteValidationError(`الصنف «${label}»: أدخل معامل التحويل للوحدة 2 (أكبر من صفر).`);
  }
  if (unit3 && !(count3 && Number.isSafeInteger(count3) && count3 > 0)) {
    throw new SqliteValidationError(`الصنف «${label}»: أدخل معامل التحويل للوحدة 3 (أكبر من صفر).`);
  }
  const defaultUnitRaw = financialField(input.defaultUnit ?? 1, "رقم وحدة الصنف غير صالح.");
  if (![1, 2, 3].includes(defaultUnitRaw)) throw new SqliteValidationError("رقم وحدة الصنف غير صالح.");
  const defaultUnit = defaultUnitRaw === 2 && unit2 ? 2 : defaultUnitRaw === 3 && unit3 ? 3 : 1;
  return {
    unit2,
    count2: unit2 ? count2 : null,
    sprice2: unit2 ? sprice2 : null,
    unit3,
    count3: unit3 ? count3 : null,
    sprice3: unit3 ? sprice3 : null,
    defaultUnit,
  };
}

function assertSkuAvailable(db: DatabaseSync, workspaceId: string, sku: string, exceptId?: string, familyMasterId?: string): void {
  if (!sku) return;
  const masterId = familyMasterId || exceptId || "";
  const dup = db
    .prepare(
      `SELECT id, name FROM inventory_items
       WHERE workspace_id = ? AND sku = ? AND id <> ? AND id <> ? AND COALESCE(catalog_source_item_id, '') <> ?
       LIMIT 1`,
    )
    .get(workspaceId, sku, exceptId ?? "", masterId, masterId) as { id: string; name: string } | undefined;
  if (dup) {
    throw new SqliteValidationError(`الباركود «${sku}» مستخدم مسبقًا للصنف «${dup.name}».`);
  }
}

/**
 * Resolves the authoritative warehouse-specific balance row for a catalog card.
 * - If a row for `(masterId, warehouseId)` already exists, returns its id.
 * - If `masterRow` is unassigned (`warehouse_id IS NULL`) and `createIfMissing` is true,
 *   binds `masterRow` in place when pristine (zero stock, zero history).
 * - If `masterRow` is assigned to another warehouse and `createIfMissing` is true,
 *   creates a linked location row (`catalog_source_item_id = masterId`) with zero initial
 *   stock/cost so a single catalog card can be stocked across multiple warehouses without
 *   duplicating master identity or barcodes.
 */
export function resolveOrCreateWarehouseItemRow(
  db: DatabaseSync,
  workspaceId: string,
  itemId: string,
  warehouseId: string,
  options: { createIfMissing: boolean; excludeEntryId?: string; allowUnverifiedRebind?: boolean } = { createIfMissing: false },
): string | null {
  const row = db
    .prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, itemId) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (String(row.warehouse_id ?? "") === warehouseId) return String(row.id);
  const masterId = String(row.catalog_source_item_id || row.id);
  const master = masterId === String(row.id)
    ? row
    : (db.prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, masterId) as Record<string, unknown> | undefined);
  if (!master) return null;

  const existingAtWh = db
    .prepare(
      `SELECT id FROM inventory_items
       WHERE workspace_id = ? AND warehouse_id = ? AND (id = ? OR catalog_source_item_id = ?)
       LIMIT 1`,
    )
    .get(workspaceId, warehouseId, masterId, masterId) as { id: string } | undefined;
  if (existingAtWh) return existingAtWh.id;

  if (!options.createIfMissing) return null;

  if (!db.prepare("SELECT 1 FROM warehouses WHERE workspace_id = ? AND id = ?").get(workspaceId, warehouseId)) {
    throw new SqliteValidationError("المخزن المحدد غير موجود في قاعدة البيانات.");
  }

  const masterWh = String(master.warehouse_id ?? "").trim();
  if (!masterWh) {
    if (
      Number(master.quantity ?? 0) !== 0 ||
      Number(master.avg_cost ?? 0) !== 0 ||
      Boolean(master.quantity_unverified) ||
      Boolean(master.legacy_ref)
    ) {
      throw new SqliteValidationError(`الصنف «${String(master.name)}» لا يخص مخزن الفاتورة؛ اختر رصيده من المخزن المحدد.`);
    }
    const exId = options.excludeEntryId ?? "";
    const hasHistory =
      db.prepare(
        `SELECT 1 FROM invoice_lines il JOIN ledger_entries le ON le.id=il.entry_id
         WHERE il.workspace_id=? AND il.inventory_item_id=? AND il.entry_id<>? AND le.posting_status<>'draft' LIMIT 1`,
      ).get(workspaceId, masterId, exId) ||
      db.prepare("SELECT 1 FROM stock_transfer_lines WHERE workspace_id=? AND (inventory_item_id=? OR destination_item_id=?) LIMIT 1").get(workspaceId, masterId, masterId) ||
      db.prepare("SELECT 1 FROM archived_document_lines WHERE workspace_id=? AND inventory_item_id=? LIMIT 1").get(workspaceId, masterId);
    if (hasHistory) {
      throw new SqliteValidationError("لا يمكن إعادة ربط صنف له تاريخ مخزني بمخزن آخر.");
    }
    db.prepare("UPDATE inventory_items SET warehouse_id = ?, updated_at = ? WHERE workspace_id = ? AND id = ?")
      .run(warehouseId, nowIso(), workspaceId, masterId);
    return masterId;
  }

  // Master already holds a balance/assignment in another warehouse; create a linked warehouse balance row.
  if (Boolean(master.quantity_unverified) || master.legacy_stock_pending != null) {
    // Allow explicit new location only when master is not an unresolved legacy row at the target warehouse
    if (Boolean(master.quantity_unverified)) {
      throw new SqliteValidationError(`الصنف «${String(master.name)}» يحتاج لاعتماد رصيده قبل توزيعه على مخزن جديد.`);
    }
  }
  const locId = `loc_${crypto.createHash("sha256").update(`${workspaceId}|${masterId}|${warehouseId}`).digest("hex").slice(0, 24)}`;
  const collision = db.prepare("SELECT id, warehouse_id, catalog_source_item_id FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, locId) as
    | { id: string; warehouse_id: string | null; catalog_source_item_id: string | null }
    | undefined;
  if (collision) {
    if (collision.warehouse_id === warehouseId && collision.catalog_source_item_id === masterId) return locId;
    throw new SqliteValidationError("تعذّر ربط رصيد الصنف بالمخزن المحدد.");
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO inventory_items (
       id, workspace_id, warehouse_id, catalog_source_item_id, name, classification, unit, quantity, avg_cost, valuation_minor,
       selling_price, min_threshold, sku, unit2, count2, sprice2, unit3, count3, sprice3, default_unit,
       expiry_date, has_expiry, currency_code, bstate, quantity_unverified, legacy_id, legacy_ref,
       created_at, updated_at, default_purchase_price_minor, catalog_reference_cost
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?)`,
  ).run(
    locId,
    workspaceId,
    warehouseId,
    masterId,
    String(master.name ?? ""),
    (master.classification as string | null | undefined) ?? null,
    String(master.unit ?? "حبة"),
    (master.selling_price as number | null | undefined) ?? null,
    (master.min_threshold as number | null | undefined) ?? 25,
    String(master.sku ?? ""),
    String(master.unit2 ?? ""),
    (master.count2 as number | null | undefined) ?? null,
    (master.sprice2 as number | null | undefined) ?? null,
    String(master.unit3 ?? ""),
    (master.count3 as number | null | undefined) ?? null,
    (master.sprice3 as number | null | undefined) ?? null,
    (master.default_unit as number | null | undefined) ?? 1,
    (master.expiry_date as string | null | undefined) ?? null,
    (master.has_expiry as number | null | undefined) ?? 0,
    String(master.currency_code ?? "ريال"),
    (master.bstate as number | null | undefined) ?? 1,
    (master.legacy_id as string | number | null | undefined) ?? null,
    now,
    now,
    (master.default_purchase_price_minor as number | null | undefined) ?? null,
    (master.catalog_reference_cost as number | null | undefined) ?? null,
  );
  writeAudit(db, workspaceId, workspaceId, "inventory_items", locId, "insert", {
    name: master.name,
    quantity: 0,
    sourceItemId: masterId,
    warehouseId,
  });
  return locId;
}

/** Operational creation. Catalogue-only cards have no journal. A physical opening
 * is counted and posted against opening equity in the same SQLite transaction. */
export function createInventoryItemRow(
  db: DatabaseSync, workspaceId: string, item: StockCountInput & { name: string },
): InventoryItemRecord {
  return countTransaction(db, () => {
    if (item.currencyCode === undefined) {
      const workspace = db.prepare('SELECT default_currency FROM workspaces WHERE id=?').get(workspaceId);
      if (workspace) item = {...item, currencyCode: String(workspace.default_currency)};
    }
    const { quantity = 0, avgCost = 0 } = normalizeInventoryFinancialFields(item);
    if (quantity == null || avgCost == null || item.quantityUnverified !== undefined && item.quantityUnverified !== false ||
        item.legacyStockPending !== undefined || item.legacyRef || item.legacyId != null) {
      throw new SqliteValidationError('تحقق من بيانات الصنف الجديد ورصيده الافتتاحي.');
    }
    if (quantity === 0) {
      if (item.defaultPurchasePrice != null && avgCost !== 0) {
        throw new SqliteValidationError("سعر الشراء الافتراضي مستقل عن تكلفة المخزون؛ استخدم صفرًا لتكلفة الصنف بلا رصيد.");
      }
      return insertInventoryItemRow(db, workspaceId, item);
    }
    const warehouseId = item.warehouseId || db.prepare(
      'SELECT id FROM warehouses WHERE workspace_id=? ORDER BY is_default DESC, code_number ASC LIMIT 1'
    ).get(workspaceId)?.id;
    if (!warehouseId || !avgCost || toMinorUnits(mulMoney(quantity, avgCost)) <= 0) {
      throw new SqliteValidationError('يتطلب الرصيد الافتتاحي مخزنًا وتكلفة موجبة قابلة للترحيل.');
    }
    const card = insertInventoryItemRow(db, workspaceId, { ...item, warehouseId: String(warehouseId), quantity: 0, avgCost: 0 });
    applyInventoryCount(db, workspaceId, card.id, { quantity, avgCost, exchangeRate: item.exchangeRate }, undefined, 'opening');
    return mapInventoryRow(db.prepare('SELECT * FROM inventory_items WHERE workspace_id=? AND id=?').get(workspaceId, card.id)!);
  });
}

/** Storage primitive for an existing balance or an empty card. Live API writes use createInventoryItemRow. */
export function insertInventoryItemRow(
  db: DatabaseSync,
  workspaceId: string,
  item: Partial<InventoryItemRecord> & { name: string; warehouseId?: string },
): InventoryItemRecord {
  ensureEmptyWorkspace(db, workspaceId);
  const id = makeId("inv");
  const defaultPurchasePriceMinor = catalogPurchasePriceMinor(item.defaultPurchasePrice);
  const clean = sanitizeInventoryPayload({ ...normalizeInventoryFinancialFields(item), ownerId: workspaceId });
  if (!clean.name) {
    throw new SqliteValidationError("اسم الصنف مطلوب.");
  }
  let resolvedWarehouseId: string | null = null;
  if (clean.warehouseId) {
    const whRow = db
      .prepare("SELECT id FROM warehouses WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, clean.warehouseId) as { id: string } | undefined;
    if (!whRow) {
      throw new SqliteValidationError("المخزن المحدد غير موجود في قاعدة البيانات.");
    }
    resolvedWarehouseId = whRow.id;
  } else if (clean.quantity !== 0) {
    const defaultWh = db
      .prepare("SELECT id FROM warehouses WHERE workspace_id = ? ORDER BY is_default DESC, code_number ASC LIMIT 1")
      .get(workspaceId) as { id: string } | undefined;
    resolvedWarehouseId = defaultWh?.id ?? null;
  }
  if (clean.quantity > 0 && !resolvedWarehouseId) {
    throw new SqliteValidationError("لا يمكن إدخال كمية مخزنية فعلية بدون تحديد مخزن. تعريف الصنف في سجل الأصناف يتم بكمية 0.");
  }
  assertSkuAvailable(db, workspaceId, clean.sku ?? "");
  const units = normalizeCatalogUnits(item, clean.name);
  const currencyCode = String(item.currencyCode ?? "ريال").trim().slice(0, 32) || "ريال";
  const bstate = item.isActive === false ? 0 : 1;
  const expiryDate = item.expiryDate ? String(item.expiryDate).trim().slice(0, 32) : null;
  const hasExpiry = expiryDate ? 1 : 0;
  const now = nowIso();
  const classification = item.classification ? String(item.classification).trim().slice(0, 80) : null;
  withTransaction(db, () => {
    const maxLegacy = Number(
      ((db.prepare("SELECT COALESCE(MAX(legacy_id), 0) AS m FROM inventory_items WHERE workspace_id = ?").get(workspaceId) as { m: number })?.m ?? 0),
    );
    const legacyId = typeof item.legacyId === "number" && item.legacyId > 0 ? item.legacyId : maxLegacy + 1;
    db.prepare(
      `INSERT INTO inventory_items (id, workspace_id, warehouse_id, name, classification, unit, quantity, avg_cost, selling_price, min_threshold, sku,
         unit2, count2, sprice2, unit3, count3, sprice3, default_unit, expiry_date, has_expiry, currency_code, bstate,
         quantity_unverified, legacy_id, legacy_ref, created_at, updated_at, default_purchase_price_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, workspaceId, resolvedWarehouseId, clean.name, classification, clean.unit, clean.quantity, clean.avgCost,
      clean.sellingPrice ?? null, clean.minThreshold, clean.sku ?? "",
      units.unit2, units.count2, units.sprice2, units.unit3, units.count3, units.sprice3, units.defaultUnit,
      expiryDate, hasExpiry, currencyCode, bstate,
      clean.quantityUnverified ? 1 : 0, legacyId, clean.legacyRef ?? null, now, now, defaultPurchasePriceMinor,
    );
    writeAudit(db, workspaceId, workspaceId, "inventory_items", id, "insert", { name: clean.name, quantity: clean.quantity });
  });
  const row = db.prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, id) as Record<string, unknown>;
  return mapInventoryRow(row);
}

export function importAccountCardsRows(db: DatabaseSync, workspaceId: string, accounts: (Partial<AccountRecord> & { name: string })[]) {
  if (!Array.isArray(accounts) || !accounts.length || accounts.length > MAX_IMPORT_ROWS) throw new SqliteValidationError(`اختر من 1 إلى ${MAX_IMPORT_ROWS} بطاقة حساب.`);
  return withTransaction(db, () => {
    let inserted = 0, skipped = 0;
    const seen = new Set<string>();
    for (const row of accounts) {
      if (!row || Object.keys(row).some(k => !["name","phone","category","currency","openingBalance","openingDirection"].includes(k)) ||
          typeof row.name !== "string" || !row.name.trim() || row.name.length > 100 ||
          typeof row.phone !== "string" || row.phone.length > 32 || typeof row.category !== "string" || !isValidCategory(row.category) ||
          (row.openingBalance ?? 0) !== 0 || !["credit","debit"].includes(row.openingDirection ?? "")) {
        throw new SqliteValidationError("حقول بطاقة الحساب غير صالحة؛ الأرصدة الافتتاحية تحتاج قيدًا منفصلًا. لم تُحفظ الدفعة.");
      }
      if (!db.prepare("SELECT 1 FROM currencies WHERE workspace_id = ? AND (code = ? OR name = ?)").get(workspaceId, row.currency ?? "", row.currency ?? "")) {
        throw new SqliteValidationError("عملة الحساب غير معرّفة في المنشأة؛ لم تُحفظ الدفعة.");
      }
      const key = `${row.category}|${row.name.trim()}`;
      if (seen.has(key)) throw new SqliteValidationError("حساب مكرر داخل الملف؛ لم تُحفظ الدفعة.");
      seen.add(key);
      const existing = db.prepare("SELECT currency FROM accounts WHERE workspace_id = ? AND name = ? AND category = ?").all(workspaceId, row.name.trim(), row.category!) as {currency:string}[];
      if (existing.length) {
        if (existing.some(a => a.currency !== row.currency)) throw new SqliteValidationError("حساب موجود بالاسم نفسه وعملة مختلفة؛ لم تُحفظ الدفعة.");
        skipped++; continue;
      }
      upsertAccountRow(db, workspaceId, row); inserted++;
    }
    return { inserted, skipped, total: accounts.length };
  });
}

export function importInventoryCatalogRows(
  db: DatabaseSync,
  workspaceId: string,
  items: readonly (Partial<InventoryItemRecord> & { name: string; warehouseId?: string })[],
  options: { mode?: "upsert" | "skip"; warehouseId?: string } = {},
): { inserted: number; updated: number; skipped: number; total: number; inventory: InventoryItemRecord[] } {
  ensureEmptyWorkspace(db, workspaceId);
  if (!Array.isArray(items) || items.length === 0) {
    throw new SqliteValidationError("لا توجد أصناف صالحة للاستيراد.");
  }
  if (items.length > MAX_IMPORT_ROWS) {
    throw new SqliteValidationError(`الحد الأقصى للاستيراد في الدفعة الواحدة هو ${MAX_IMPORT_ROWS} صنف.`);
  }

  const mode = options.mode === "skip" ? "skip" : "upsert";
  let defaultWarehouseId: string | null = null;
  if (options.warehouseId) {
    const whRow = db
      .prepare("SELECT id FROM warehouses WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, options.warehouseId) as { id: string } | undefined;
    defaultWarehouseId = whRow?.id ?? null;
  }

  const normKey = (v: string) =>
    v
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  withTransaction(db, () => {
    const knownCatalogCurrencies = new Set(
      (db.prepare("SELECT code, name FROM currencies WHERE workspace_id = ?").all(workspaceId) as Array<{ code: string; name: string }>)
        .flatMap((r) => [String(r.code ?? "").trim(), String(r.name ?? "").trim()])
        .filter((c) => Boolean(c) && c !== "عملة غير معرّفة" && !c.startsWith("عملة غير معرّفة ")),
    );
    const wsDefaultCur = String(
      (db.prepare("SELECT default_currency FROM workspaces WHERE id = ?").get(workspaceId) as { default_currency?: string } | undefined)?.default_currency ?? "ريال",
    ).trim() || "ريال";
    if (wsDefaultCur && wsDefaultCur !== "عملة غير معرّفة" && !wsDefaultCur.startsWith("عملة غير معرّفة ")) {
      knownCatalogCurrencies.add(wsDefaultCur);
    }

    for (const rawItem of items) {
      if (!String(rawItem?.name ?? "").trim()) continue;
      if ("currencyCode" in rawItem && rawItem.currencyCode !== undefined) {
        const curText = typeof rawItem.currencyCode === "string" ? rawItem.currencyCode.trim() : "";
        if (!curText || !isValidCurrency(curText) || curText === "عملة غير معرّفة" || curText.startsWith("عملة غير معرّفة ") || !knownCatalogCurrencies.has(curText)) {
          throw new SqliteValidationError("عملة الصنف غير معرّفة في المنشأة؛ لم تُحفظ الدفعة.");
        }
      }
    }

    const existingRows = db
      .prepare("SELECT id, name, sku, legacy_id FROM inventory_items WHERE workspace_id = ?")
      .all(workspaceId) as Array<{ id: string; name: string; sku: string | null; legacy_id: number | null }>;

    const bySku = new Map<string, string>();
    const byName = new Map<string, string>();
    const byNameWithoutSku = new Map<string, string>();
    const usedLegacyIds = new Set<number>();
    let maxLegacy = 0;

    for (const row of existingRows) {
      const skuTrim = String(row.sku ?? "").trim();
      if (skuTrim) bySku.set(skuTrim.toLowerCase(), row.id);
      const nameKey = normKey(String(row.name ?? ""));
      if (nameKey) {
        byName.set(nameKey, row.id);
        if (!skuTrim) byNameWithoutSku.set(nameKey, row.id);
      }
      const lid = Number(row.legacy_id ?? 0);
      if (Number.isFinite(lid) && lid > 0) {
        usedLegacyIds.add(lid);
        if (lid > maxLegacy) maxLegacy = lid;
      }
    }

    const insertStmt = db.prepare(
      `INSERT INTO inventory_items (id, workspace_id, warehouse_id, name, classification, unit, quantity, avg_cost, selling_price, min_threshold, sku,
         unit2, count2, sprice2, unit3, count3, sprice3, default_unit, expiry_date, has_expiry, currency_code, bstate,
         quantity_unverified, legacy_id, legacy_ref, created_at, updated_at, default_purchase_price_minor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const updateStmt = db.prepare(
      `UPDATE inventory_items
       SET name = ?, classification = COALESCE(?, classification), unit = ?, sku = ?,
           catalog_reference_cost = COALESCE(?, catalog_reference_cost),
           default_purchase_price_minor = COALESCE(?, default_purchase_price_minor),
           selling_price = ?, min_threshold = ?,
           unit2 = ?, count2 = ?, sprice2 = ?, unit3 = ?, count3 = ?, sprice3 = ?, default_unit = ?,
           currency_code = ?, bstate = ?, expiry_date = ?, has_expiry = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
    );

    const now = nowIso();

    for (const rawItem of items) {
      const cleanName = String(rawItem?.name ?? "").trim().slice(0, 120);
      if (!cleanName) {
        skipped += 1;
        continue;
      }
      const cleanClassification = rawItem.classification ? String(rawItem.classification).trim().slice(0, 80) : null;
      const cleanSku = String(rawItem.sku ?? "").trim().slice(0, 64);
      const cleanUnit = String(rawItem.unit ?? "").trim().slice(0, 32) || "حبة";
      if ((rawItem.quantity ?? 0) !== 0 || (rawItem.avgCost ?? 0) !== 0 || rawItem.quantityUnverified === true) {
        throw new SqliteValidationError("استيراد بطاقات الأصناف لا ينشئ كمية أو تكلفة مخزون؛ استخدم سعر الشراء المرجعي.");
      }
      const reference = optionalNonNegativeFinancialField(rawItem.catalogReferenceCost, "سعر الشراء المرجعي", 4) ?? null;
      const defaultPurchasePriceMinor = catalogPurchasePriceMinor(rawItem.defaultPurchasePrice);
      const avgCost = 0;
      const sellingRaw = optionalNonNegativeFinancialField(rawItem.sellingPrice, "سعر البيع", 2, true);
      const sellingPrice = sellingRaw === undefined ? null : roundMoney(sellingRaw, 2);
      const units = normalizeCatalogUnits(rawItem, cleanName);
      const { unit2, unit3, count2, count3, defaultUnit } = units;
      const sprice2 = units.sprice2 === null ? null : roundMoney(units.sprice2, 2);
      const sprice3 = units.sprice3 === null ? null : roundMoney(units.sprice3, 2);
      const currencyCode =
        rawItem.currencyCode !== undefined
          ? String(rawItem.currencyCode).trim().slice(0, 32)
          : "ريال";
      const bstate = rawItem.isActive === false ? 0 : 1;
      const expiryDate = rawItem.expiryDate ? String(rawItem.expiryDate).trim().slice(0, 32) : null;
      const hasExpiry = expiryDate ? 1 : 0;
      const minThreshold = optionalNonNegativeFinancialField(rawItem.minThreshold, "حد التنبيه", 4) ?? 0;

      const skuKey = cleanSku ? cleanSku.toLowerCase() : "";
      const nameKey = normKey(cleanName);
      const existingId = (skuKey ? bySku.get(skuKey) : undefined) ?? (skuKey ? byNameWithoutSku.get(nameKey) : byName.get(nameKey));

      if (existingId) {
        if (mode === "skip") {
          skipped += 1;
          continue;
        }
        // Prevent colliding with another item's SKU
        const skuOwner = skuKey ? bySku.get(skuKey) : undefined;
        const safeSku = skuOwner && skuOwner !== existingId ? "" : cleanSku;
        updateStmt.run(
          cleanName,
          cleanClassification,
          cleanUnit,
          safeSku,
          reference,
          defaultPurchasePriceMinor,
          sellingPrice,
          minThreshold,
          unit2,
          unit2 ? count2 : null,
          unit2 ? sprice2 : null,
          unit3,
          unit3 ? count3 : null,
          unit3 ? sprice3 : null,
          defaultUnit,
          currencyCode,
          bstate,
          expiryDate,
          hasExpiry,
          now,
          workspaceId,
          existingId,
        );
        if (safeSku) bySku.set(safeSku.toLowerCase(), existingId);
        byName.set(nameKey, existingId);
        updated += 1;
      } else {
        const id = makeId("inv");
        const requestedLegacy =
          typeof rawItem.legacyId === "number" && Number.isInteger(rawItem.legacyId) && rawItem.legacyId > 0
            ? rawItem.legacyId
            : null;
        let legacyId: number;
        if (requestedLegacy !== null && !usedLegacyIds.has(requestedLegacy)) {
          legacyId = requestedLegacy;
          if (legacyId > maxLegacy) maxLegacy = legacyId;
        } else {
          maxLegacy += 1;
          legacyId = maxLegacy;
        }
        usedLegacyIds.add(legacyId);

        insertStmt.run(
          id,
          workspaceId,
          defaultWarehouseId,
          cleanName,
          cleanClassification,
          cleanUnit,
          0,
          avgCost,
          sellingPrice,
          minThreshold,
          cleanSku,
          unit2,
          unit2 ? count2 : null,
          unit2 ? sprice2 : null,
          unit3,
          unit3 ? count3 : null,
          unit3 ? sprice3 : null,
          defaultUnit,
          expiryDate,
          hasExpiry,
          currencyCode,
          bstate,
          0,
          legacyId,
          null,
          now,
          now,
          defaultPurchasePriceMinor,
        );
        if(reference !== null) db.prepare("UPDATE inventory_items SET catalog_reference_cost = ? WHERE id = ?").run(reference,id);
        if (skuKey) bySku.set(skuKey, id);
        else byNameWithoutSku.set(nameKey, id);
        byName.set(nameKey, id);
        inserted += 1;
      }
    }

    writeAudit(db, workspaceId, workspaceId, "inventory_items", "batch-import", "import", {
      inserted,
      updated,
      skipped,
      total: inserted + updated,
    });
  });

  const inventory = listWorkspaceInventoryRows(db, workspaceId);
  return { inserted, updated, skipped, total: inserted + updated, inventory };
}

/**
 * Catalog-only update (الأصناف): name, classification, barcode, units, cost and prices.
 * Never touches quantity, warehouse or quantity_unverified, which belong to stock movement (حركة المخزون).
 */
export function updateInventoryCatalogRow(
  db: DatabaseSync,
  workspaceId: string,
  itemId: string,
  input: Partial<InventoryItemRecord> & { name: string },
): InventoryItemRecord {
  const existing = db
    .prepare(
      `SELECT id, catalog_source_item_id, classification, min_threshold, currency_code, bstate, expiry_date,
              quantity, avg_cost, valuation_minor, default_purchase_price_minor, unit, unit2, count2, unit3, count3
       FROM inventory_items WHERE workspace_id = ? AND id = ?`,
    )
    .get(workspaceId, itemId) as
    | {
        id: string;
        catalog_source_item_id: string | null;
        classification: string | null;
        min_threshold: number | null;
        quantity: number;
        avg_cost: number;
        valuation_minor: number | null;
        default_purchase_price_minor: number | null;
        currency_code: string | null;
        bstate: number | null;
        expiry_date: string | null;
        unit: string;
        unit2: string | null;
        count2: number | null;
        unit3: string | null;
        count3: number | null;
      }
    | undefined;
  if (!existing) {
    throw new SqliteValidationError("الصنف غير موجود في قاعدة البيانات.");
  }
  const masterId = existing.catalog_source_item_id || existing.id;
  const familyRows = db
    .prepare("SELECT id, quantity, valuation_minor FROM inventory_items WHERE workspace_id = ? AND (id = ? OR catalog_source_item_id = ?)")
    .all(workspaceId, masterId, masterId) as Array<{ id: string; quantity: number; valuation_minor: number | null }>;
  const familyHasBalance = familyRows.some((r) => Number(r.quantity ?? 0) !== 0 || r.valuation_minor != null);

  const name = String(input.name ?? "").trim().slice(0, 120);
  if (!name) throw new SqliteValidationError("اسم الصنف مطلوب.");
  const unit = String(input.unit ?? "").trim().slice(0, 32) || "حبة";
  const sku = String(input.sku ?? "").trim().slice(0, 64);
  const classification =
    input.classification !== undefined
      ? (String(input.classification ?? "").trim().slice(0, 80) || null)
      : (existing.classification ?? null);
  const minThreshold =
    input.minThreshold !== undefined
      ? (optionalNonNegativeFinancialField(input.minThreshold, "حد الطلب", 4) ?? 0)
      : Number(existing.min_threshold ?? 25);
  const avgCost = optionalNonNegativeFinancialField(input.avgCost, "سعر التكلفة", 4) ?? existing.avg_cost;
  const sellingPrice = optionalNonNegativeFinancialField(input.sellingPrice, "سعر البيع", 2, true) ?? null;
  const defaultPurchasePrice = input.defaultPurchasePrice === undefined
    ? existing.default_purchase_price_minor : catalogPurchasePriceMinor(input.defaultPurchasePrice);
  assertSkuAvailable(db, workspaceId, sku, itemId, masterId);
  const units = normalizeCatalogUnits(input, name);
  const currencyCode =
    input.currencyCode !== undefined
      ? (String(input.currencyCode).trim().slice(0, 32) || "ريال")
      : (existing.currency_code ?? "ريال");
  if (existing.default_purchase_price_minor != null && input.defaultPurchasePrice === undefined && currencyCode !== existing.currency_code) {
    throw new SqliteValidationError("أعد إدخال سعر الشراء الافتراضي أو امسحه قبل تغيير عملة الصنف.");
  }
  if (familyHasBalance && (avgCost !== existing.avg_cost || currencyCode !== existing.currency_code)) {
    throw new SqliteValidationError('عدّل تكلفة الرصيد من حركة المخزون. لا يمكن تغيير عملة صنف له رصيد.');
  }
  const bstate =
    input.isActive !== undefined
      ? (input.isActive ? 1 : 0)
      : (existing.bstate ?? 1);
  const expiryDate =
    input.expiryDate !== undefined
      ? (String(input.expiryDate).trim().slice(0, 32) || null)
      : (existing.expiry_date ?? null);
  const hasExpiry = expiryDate ? 1 : 0;
  const now = nowIso();
  withTransaction(db, () => {
    const result = db.prepare(
      `UPDATE inventory_items
       SET name = ?, classification = ?, unit = ?, sku = ?, avg_cost = ?, selling_price = ?, min_threshold = ?, default_purchase_price_minor = ?,
           unit2 = ?, count2 = ?, sprice2 = ?, unit3 = ?, count3 = ?, sprice3 = ?, default_unit = ?,
           currency_code = ?, bstate = ?, expiry_date = ?, has_expiry = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ? AND quantity=? AND avg_cost=? AND currency_code=? AND default_purchase_price_minor IS ?`,
    ).run(
      name, classification, unit, sku, avgCost, sellingPrice, minThreshold, defaultPurchasePrice,
      units.unit2, units.count2, units.sprice2, units.unit3, units.count3, units.sprice3, units.defaultUnit,
      currencyCode, bstate, expiryDate, hasExpiry,
      now, workspaceId, itemId, existing.quantity, existing.avg_cost, existing.currency_code, existing.default_purchase_price_minor,
    );
    if (result.changes !== 1) throw new SqliteValidationError("تغير الصنف. حدّث البيانات قبل التعديل.", 409);
    // Propagate master catalog attributes to all warehouse location rows of the same family
    // without touching each warehouse row's quantity, avg_cost, valuation_minor, or warehouse_id.
    db.prepare(
      `UPDATE inventory_items
       SET name = ?, classification = ?, unit = ?, sku = ?, selling_price = ?, min_threshold = ?, default_purchase_price_minor = ?,
           unit2 = ?, count2 = ?, sprice2 = ?, unit3 = ?, count3 = ?, sprice3 = ?, default_unit = ?,
           currency_code = ?, bstate = ?, expiry_date = ?, has_expiry = ?, updated_at = ?
       WHERE workspace_id = ? AND (id = ? OR catalog_source_item_id = ?) AND id <> ?`,
    ).run(
      name, classification, unit, sku, sellingPrice, minThreshold, defaultPurchasePrice,
      units.unit2, units.count2, units.sprice2, units.unit3, units.count3, units.sprice3, units.defaultUnit,
      currencyCode, bstate, expiryDate, hasExpiry,
      now, workspaceId, masterId, masterId, itemId,
    );
    writeAudit(db, workspaceId, workspaceId, "inventory_items", itemId, "catalog-update", { name });
  });
  const row = db.prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, itemId) as Record<string, unknown>;
  return mapInventoryRow(row);
}

export function deleteInventoryCatalogRow(
  db: DatabaseSync,
  workspaceId: string,
  itemId: string,
): void {
  withTransaction(db, () => {
    const existing = db
      .prepare("SELECT id, name, quantity, catalog_source_item_id FROM inventory_items WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, itemId) as { id: string; name: string; quantity: number; catalog_source_item_id: string | null } | undefined;
    if (!existing) {
      throw new SqliteValidationError("الصنف غير موجود في قاعدة البيانات.");
    }
    const masterId = existing.catalog_source_item_id || existing.id;
    const family = db
      .prepare("SELECT id, name, quantity FROM inventory_items WHERE workspace_id = ? AND (id = ? OR catalog_source_item_id = ?)")
      .all(workspaceId, masterId, masterId) as Array<{ id: string; name: string; quantity: number }>;
    for (const member of family) {
      assertMasterNotReferenced(db, workspaceId, member.id, ["inventoryItemId", "finishedItemId", "quickItemIds"]);
      const usedInLines = db
        .prepare("SELECT COUNT(*) AS c FROM invoice_lines WHERE workspace_id = ? AND inventory_item_id = ?")
        .get(workspaceId, member.id) as { c: number } | undefined;
      const usedInTransfers = db
        .prepare("SELECT COUNT(*) AS c FROM stock_transfer_lines WHERE workspace_id = ? AND (inventory_item_id = ? OR destination_item_id = ?)")
        .get(workspaceId, member.id, member.id) as { c: number } | undefined;
      const usedInOffers = db
        .prepare("SELECT COUNT(*) AS c FROM price_offer_lines WHERE workspace_id = ? AND inventory_item_id = ?")
        .get(workspaceId, member.id) as { c: number } | undefined;
      const usedInArchive = db
        .prepare("SELECT COUNT(*) AS c FROM archived_document_lines WHERE workspace_id = ? AND inventory_item_id = ?")
        .get(workspaceId, member.id) as { c: number } | undefined;
      if (
        Number(usedInLines?.c ?? 0) > 0 ||
        Number(usedInTransfers?.c ?? 0) > 0 ||
        Number(usedInOffers?.c ?? 0) > 0 ||
        Number(usedInArchive?.c ?? 0) > 0 ||
        Number(member.quantity ?? 0) !== 0
      ) {
        throw new SqliteValidationError(`لا يمكن حذف الصنف «${existing.name}» لارتباطه بحركات مخزنية أو رصيد فعلي.`);
      }
    }
    for (const member of family) {
      if (member.id !== masterId) {
        db.prepare("DELETE FROM inventory_items WHERE workspace_id = ? AND id = ?").run(workspaceId, member.id);
      }
    }
    db.prepare("DELETE FROM inventory_items WHERE workspace_id = ? AND id = ?").run(workspaceId, masterId);
    writeAudit(db, workspaceId, workspaceId, "inventory_items", masterId, "delete", { name: existing.name });
  });
}

export function deleteAccountRow(db: DatabaseSync, workspaceId: string, accountId: string): void {
  withTransaction(db, () => {
  assertMasterNotReferenced(db,workspaceId,accountId,['accountId','clientAccountId','supplierAccountId','counterpartAccountId']);
  if(db.prepare('SELECT 1 FROM accounts WHERE workspace_id=? AND id=? AND (opening_balance<>0 OR legacy_ref IS NOT NULL)').get(workspaceId,accountId)||
    db.prepare('SELECT 1 FROM journal_entry_lines WHERE workspace_id=? AND account_id=?').get(workspaceId,accountId)||
    db.prepare('SELECT 1 FROM cashboxes WHERE workspace_id=? AND account_id=?').get(workspaceId,accountId))throw new SqliteValidationError('الحساب مرتبط برصيد أو تاريخ مالي أو صندوق.');
  const existing = db
    .prepare("SELECT id, name FROM accounts WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, accountId) as { id: string; name: string } | undefined;
  if (!existing) {
    throw new SqliteValidationError("الحساب غير موجود في قاعدة البيانات.");
  }
  const refs = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM ledger_entries WHERE workspace_id = ? AND (account_id = ? OR counterpart_account_id = ?)",
    )
    .get(workspaceId, accountId, accountId) as { cnt: number } | undefined;
  if (Number(refs?.cnt ?? 0) > 0) {
    throw new SqliteValidationError("الحساب مرتبط بقيود أو فواتير محفوظة ولا يمكن حذفه.");
  }
  db.prepare("DELETE FROM accounts WHERE workspace_id = ? AND id = ?").run(workspaceId, accountId);
  writeAudit(db, workspaceId, workspaceId, "accounts", accountId, "delete", { name: existing.name });
  });
}

export function revokeAuthSessionHash(db: DatabaseSync, tokenHash: string, expiresAtMs: number): void {
  const now = Date.now();
  db.exec(
    "CREATE TABLE IF NOT EXISTS auth_revoked_tokens (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)",
  );
  db.prepare("DELETE FROM auth_revoked_tokens WHERE expires_at < ?").run(now);
  db.prepare(
    "INSERT INTO auth_revoked_tokens (token_hash, expires_at) VALUES (?, ?) ON CONFLICT(token_hash) DO UPDATE SET expires_at = excluded.expires_at",
  ).run(tokenHash, expiresAtMs);
}

export function isAuthSessionHashRevoked(db: DatabaseSync, tokenHash: string): boolean {
  try {
    const table = db
      .prepare("SELECT type FROM sqlite_master WHERE name = 'auth_revoked_tokens' COLLATE NOCASE")
      .get();
    if (!table) return false; // Lazy creation on first logout.
    if (table.type !== "table") return true;
    const row = db
      .prepare("SELECT expires_at FROM auth_revoked_tokens WHERE token_hash = ? AND expires_at >= ?")
      .get(tokenHash, Date.now()) as { expires_at: number } | undefined;
    return Boolean(row);
  } catch {
    // An unreadable revocation registry cannot authorize a session.
    return true;
  }
}

type StockCountInput = Partial<InventoryItemRecord> & { stockRevision?: string; exchangeRate?: number };

// A correction consumes or reinstates book value. Only reuse a historical basis that
// reconciles to this item's posted units AND cents. Never use today's quote,
// a neighbouring warehouse's receipts, the sales price or a catalogue cost.
function countExchangeRate(db: DatabaseSync, workspace: string, item: InventoryItemRecord, day: string,
  previousMinor: number, change: number, supplied: unknown): number {
  const currency = String(item.currencyCode);
  const quoted = supplied === undefined ? undefined : financialField(supplied, 'سعر صرف الجرد غير صالح.');
  if (quoted !== undefined && quoted <= 0) throw new SqliteValidationError('سعر صرف الجرد يجب أن يكون موجبًا.');
  if (isBookCurrency(db, workspace, currency)) {
    if (quoted !== undefined && quoted !== 1) throw new SqliteValidationError('سعر العملة الأساسية للجرد يساوي واحدًا.');
    return 1;
  }
  if (change > 0 && quoted !== undefined) return quoted;
  if (change > 0 && !previousMinor) throw new SqliteValidationError('أدخل سعر الصرف المثبت للرصيد الأجنبي الجديد.');
  let ticks = 0n, minor = 0n, rate: number | undefined;
  const unsupported = () => new SqliteValidationError('تعذّر تحديد تكلفة الجرد بالعملة الأساسية من الحركات الأصلية. لم يتغير المخزون.');
  const rows = db.prepare(`SELECT l.posted_base_units, l.posted_cost_minor, d.direction,
      d.currency, d.exchange_rate, d.entry_date, d.warehouse_id, j.exchange_rate AS booked_rate
    FROM invoice_lines l JOIN ledger_entries d ON d.workspace_id=l.workspace_id AND d.id=l.entry_id
    LEFT JOIN journal_entries j ON j.workspace_id=d.workspace_id AND j.source_ledger_id=d.id
      AND j.currency=d.currency AND j.posting_status='posted'
    WHERE l.workspace_id=? AND l.inventory_item_id=? AND l.line_kind='item'
      AND d.deleted=0 AND d.posting_status='posted' AND d.kind IN ('invoice','return')`);
  for (const row of rows.iterate(workspace, item.id)) {
    if (row.currency !== currency || row.warehouse_id !== item.warehouseId || String(row.entry_date) > day ||
        typeof row.booked_rate !== 'number' || row.booked_rate <= 0 || row.booked_rate !== row.exchange_rate ||
        rate !== undefined && rate !== row.booked_rate || typeof row.posted_base_units !== 'number' ||
        typeof row.posted_cost_minor !== 'number' || !Number.isSafeInteger(row.posted_cost_minor) || row.posted_cost_minor < 0) {
      throw unsupported();
    }
    rate = row.booked_rate;
    const sign = row.direction === 'credit' ? 1n : -1n;
    ticks += sign * stockQtyTicks(row.posted_base_units);
    minor += sign * BigInt(row.posted_cost_minor);
  }
  // Previous physical counts are inventory movements too. Their item
  // identity comes from the audit row, never the free-text journal label.
  const journals = db.prepare(`SELECT j.exchange_rate, l.debit_minor, l.credit_minor FROM journal_entries j
    JOIN journal_entry_lines l ON l.workspace_id=j.workspace_id AND l.journal_id=j.id
    JOIN accounts a ON a.workspace_id=l.workspace_id AND a.id=l.account_id AND a.system_posting_role='inventory'
    WHERE j.workspace_id=? AND j.id=? AND j.currency=? AND j.posting_status='posted'
      AND j.source_ledger_id IS NULL AND j.entry_date<=?`);
  for (const event of db.prepare(`SELECT summary_json FROM audit_log
      WHERE workspace_id=? AND table_name='inventory_items' AND action='stock-count' AND row_id=?`).iterate(workspace, item.id)) {
    let count;
    try { count = JSON.parse(String(event.summary_json)); } catch { throw unsupported(); }
    if (!count?.journalId) continue;
    const legs = journals.all(workspace, count.journalId, currency, day);
    if (legs.length !== 1 || count.warehouseId !== item.warehouseId || !(count.exchangeRate > 0) ||
        count.exchangeRate !== legs[0].exchange_rate || rate !== undefined && count.exchangeRate !== rate ||
        Number(legs[0].debit_minor) - Number(legs[0].credit_minor) !== count.valuation - count.previousValue) throw unsupported();
    rate = count.exchangeRate;
    ticks += stockQtyTicks(count.quantity) - stockQtyTicks(count.previousQuantity);
    minor += BigInt(legs[0].debit_minor as number) - BigInt(legs[0].credit_minor as number);
  }
  if (!rate || ticks !== stockQtyTicks(item.quantity) || minor !== BigInt(previousMinor) ||
      quoted !== undefined && quoted !== rate) throw unsupported();
  return rate;
}

function applyInventoryCount(
  db: DatabaseSync, workspace: string, id: string, input: StockCountInput, snapshot?: StockCountInput,
  contraRole: 'stockVariance' | 'opening' = 'stockVariance',
) {
  const row = db.prepare("SELECT * FROM inventory_items WHERE workspace_id=? AND id=?").get(workspace, id);
  if (!row || input.id && input.id !== id || input.ownerId && input.ownerId !== workspace) {
    throw new SqliteValidationError('الصنف غير موجود في مساحة العمل.');
  }
  const old = mapInventoryRow(row);
  // An exact retry can arrive after a close or restart. An older card with
  // different intent must never overwrite intervening sales or counts.
  const request = crypto.createHash('sha256').update(JSON.stringify(input, Object.keys(input).sort())).digest('hex');
  const stale = input.stockRevision !== undefined
    ? input.stockRevision !== old.stockRevision
    : snapshot && (snapshot.quantity !== old.quantity || snapshot.avgCost !== old.avgCost);
  if (stale) {
    const last = db.prepare(`SELECT summary_json FROM audit_log WHERE workspace_id=? AND table_name='inventory_items'
      AND row_id=? ORDER BY id DESC LIMIT 1`).get(workspace, id);
    if (last) {
      const saved = JSON.parse(String(last.summary_json));
      if (saved?.request === request && saved?.revision === old.stockRevision) return;
    }
    throw new SqliteValidationError('تغيّر رصيد الصنف. حدّث الجرد قبل الحفظ.', 409);
  }
  if (input.quantity === null || input.avgCost === null ||
      input.quantityUnverified !== undefined && typeof input.quantityUnverified !== 'boolean') {
    throw new SqliteValidationError('بيانات جرد الصنف غير صالحة.');
  }
  const clean = sanitizeInventoryPayload(normalizeInventoryFinancialFields({ ...old, ...input, ownerId: workspace }));
  const pending = Boolean(old.quantityUnverified);
  const verifiedNow = pending && input.quantityUnverified === false;
  const costChanged = clean.avgCost !== old.avgCost;
  const changed = verifiedNow || clean.quantity !== old.quantity || costChanged;
  if (!clean.name || clean.warehouseId !== old.warehouseId ||
      input.currencyCode && input.currencyCode !== old.currencyCode ||
      (old.quantity !== 0 && clean.unit !== old.unit)) {
    throw new SqliteValidationError('تحقق من اسم الصنف ومخزنه ووحدته وعملته قبل الجرد.');
  }
  if ((!pending && input.quantityUnverified) || (pending && changed && !verifiedNow) ||
      (verifiedNow && input.quantity === undefined)) {
    throw new SqliteValidationError('أدخل كمية الجرد الفعلية وأكّد اعتمادها أولًا.');
  }
  if (!changed && clean.name === old.name && clean.unit === old.unit && clean.sellingPrice === old.sellingPrice &&
      clean.minThreshold === old.minThreshold && clean.sku === (old.sku ?? '')) return;
  assertSkuAvailable(db, workspace, clean.sku ?? '', id);

  let avg = clean.avgCost, valuation = row.valuation_minor, reference = row.catalog_reference_cost;
  let day: string | undefined, journalId: string | undefined, exchangeRate: number | undefined;
  if (changed) {
    day = workspaceBusinessDate(db, workspace);
    assertNotInClosedPeriod(db, workspace, day);
    if (!old.isActive || !db.prepare('SELECT 1 FROM warehouses WHERE workspace_id=? AND id=?').get(workspace, old.warehouseId)) {
      throw new SqliteValidationError('تأكد من نشاط الصنف ومخزن الجرد.');
    }
    if (roundMoney(clean.quantity, 4) !== clean.quantity) throw new SqliteValidationError('الكمية تتجاوز أربع منازل عشرية.');
    const oldValue = pending ? 0 : effectiveInventoryValuationMinor(old.quantity, validatedStockCost(old.avgCost), row.valuation_minor == null ? null : Number(row.valuation_minor));
    if (row.valuation_minor != null && row.valuation_minor !== oldValue) {
      throw new SqliteValidationError('قيمة المخزون السابقة غير متطابقة مع رصيده.');
    }
    // A physical quantity alone is never evidence of the imported catalog cost.
    if (verifiedNow && !costChanged) {
      reference ??= old.avgCost > 0 ? old.avgCost : null;
      avg = 0;
      valuation = null;
    } else {
      validatedStockCost(avg);
      valuation = !costChanged && clean.quantity < old.quantity
        ? oldValue - proportionalMinorUnits(oldValue, stockQtyTicks(subMoney(old.quantity, clean.quantity, 4)), stockQtyTicks(old.quantity))
        : toMinorUnits(mulMoney(clean.quantity, avg));
      if (clean.quantity > 0) avg = exactAvgCostFromMinor(clean.quantity, Number(valuation));
      const change = Number(valuation) - oldValue;
      if (effectiveInventoryValuationMinor(clean.quantity, avg, Number(valuation)) !== valuation) {
        throw new SqliteValidationError('تعذّر حفظ الرصيد الجديد بالدقة النقدية المطلوبة.');
      }
      if (change) {
        const currency = String(row.currency_code);
        exchangeRate = countExchangeRate(db, workspace, old, day, oldValue, change, input.exchangeRate);
        const inventory = stockSaleRole(db, workspace, 'inventory', currency);
        const counterpart = stockSaleRole(db, workspace, contraRole, currency);
        const amount = fromMinorUnits(Math.abs(change));
        journalId = insertJournalEntryRow(db, workspace, {
          exchangeRate,
          entryDate: day, currency, description: `${contraRole === 'opening' ? 'رصيد افتتاحي' : 'تسوية جرد'} • ${old.name} • ${id}`,
          lines: [{ accountId: change > 0 ? inventory : counterpart, debit: amount },
                  { accountId: change > 0 ? counterpart : inventory, credit: amount }],
        }).id;
      }
    }
  }
  const saved = db.prepare(`UPDATE inventory_items SET name=?, unit=?, quantity=?, avg_cost=?, valuation_minor=?,
      catalog_reference_cost=?, selling_price=?, min_threshold=?, sku=?, quantity_unverified=?, updated_at=?
      WHERE workspace_id=? AND id=? RETURNING *`).get(clean.name, clean.unit, clean.quantity, avg, valuation, reference,
      clean.sellingPrice ?? null, clean.minThreshold, clean.sku ?? '', clean.quantityUnverified ? 1 : 0, nowIso(), workspace, id);
  if (!saved) throw new SqliteValidationError('تعذّر تثبيت جرد الصنف.');
  writeAudit(db, workspace, workspace, 'inventory_items', id, changed ? 'stock-count' : 'update', {
    request, revision: inventoryRevision(saved), day, journalId, exchangeRate, warehouseId: old.warehouseId,
    previousQuantity: old.quantity, quantity: clean.quantity, previousValue: row.valuation_minor, valuation,
  });
}

function countTransaction<T>(db: DatabaseSync, apply: () => T): T {
  try {
    return withTransaction(db, apply);
  } catch (error) {
    if (error instanceof RangeError) throw new SqliteValidationError('كمية الجرد أو تكلفته تتجاوز الدقة المالية المتاحة.');
    throw error;
  }
}

export function updateInventoryItemRow(
  db: DatabaseSync, workspaceId: string, itemId: string,
  item: StockCountInput & { name: string; warehouseId: string },
): void {
  countTransaction(db, () => applyInventoryCount(db, workspaceId, itemId, item));
}

export function batchUpdateInventoryItemRows(
  db: DatabaseSync, workspaceId: string,
  updates: readonly {
    item: InventoryItemRecord;
    exchangeRate?: number;
    quantity?: number;
    avgCost?: number;
    sellingPrice?: number;
    minThreshold?: number;
    quantityUnverified?: boolean;
  }[],
): void {
  countTransaction(db, () => {
    const seen = new Set<string>();
    for (const entry of updates) {
      if (!entry?.item?.id || seen.has(entry.item.id)) throw new SqliteValidationError('صنف الجرد مفقود أو مكرر.');
      const { item, ...patch } = entry;
      seen.add(item.id);
      applyInventoryCount(db, workspaceId, item.id, { ...item, ...patch }, item);
    }
  });
}

export function listWorkspaceStockTransfers(db: DatabaseSync, workspaceId: string) {
  ensureEmptyWorkspace(db, workspaceId);
  const warehouses = db
    .prepare("SELECT id, name FROM warehouses WHERE workspace_id = ?")
    .all(workspaceId) as Array<{ id: string; name: string }>;
  const whNames = new Map(warehouses.map((w) => [w.id, w.name]));
  const headers = db
    .prepare(
      `SELECT id, from_warehouse_id, to_warehouse_id, transfer_date, details, transfer_type, legacy_id
       FROM stock_transfers
       WHERE workspace_id = ?
       ORDER BY transfer_date DESC, id DESC
       LIMIT 200`,
    )
    .all(workspaceId) as Array<Record<string, unknown>>;
  const lineStmt = db.prepare(
    `SELECT stl.inventory_item_id, stl.destination_item_id, stl.quantity, stl.unit, stl.unit_num,
            stl.details, stl.expiry_date, stl.posted_base_units, stl.posted_cost_minor,
            ii.name AS item_name
     FROM stock_transfer_lines stl
     LEFT JOIN inventory_items ii ON ii.id = stl.inventory_item_id AND ii.workspace_id = stl.workspace_id
     WHERE stl.workspace_id = ? AND stl.transfer_id = ?
     ORDER BY stl.id ASC`,
  );
  return headers.map((h) => {
    const fromId = String(h.from_warehouse_id ?? "");
    const toId = String(h.to_warehouse_id ?? "");
    const lines = (lineStmt.all(workspaceId, Number(h.id)) as Array<Record<string, unknown>>).map((l) => ({
      inventoryItemId: String(l.inventory_item_id ?? ""),
      itemName: String(l.item_name ?? ""),
      quantity: Number(l.quantity ?? 0),
      unit: String(l.unit ?? "حبة"),
      unitNum: Number(l.unit_num ?? 1) as 1 | 2 | 3,
      details: String(l.details ?? ""),
      expiryDate: String(l.expiry_date ?? ""),
      ...(l.posted_base_units != null ? { postedBaseUnits: Number(l.posted_base_units) } : {}),
      ...(l.posted_cost_minor != null ? { postedCostMinor: Number(l.posted_cost_minor) } : {}),
    }));
    return {
      id: Number(h.id),
      fromWarehouseId: fromId,
      fromWarehouseName: whNames.get(fromId) ?? fromId,
      toWarehouseId: toId,
      toWarehouseName: whNames.get(toId) ?? toId,
      transferDate: String(h.transfer_date ?? ""),
      details: String(h.details ?? ""),
      lines,
      sourceOrigin: h.legacy_id != null ? ("legacy" as const) : ("native" as const),
    };
  });
}

export function createStockTransferAtomic(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    fromWarehouseId: string;
    toWarehouseId: string;
    transferDate?: string;
    details?: string;
    idempotencyKey?: string;
    lines: Array<{
      inventoryItemId: string;
      quantity: number;
      unitNum?: 1 | 2 | 3;
      details?: string;
    }>;
  },
) {
  ensureEmptyWorkspace(db, workspaceId);
  const fromWh = String(input.fromWarehouseId ?? "").trim();
  const toWh = String(input.toWarehouseId ?? "").trim();
  if (!fromWh || !toWh || fromWh === toWh) {
    throw new SqliteValidationError("اختر مخزنين مختلفين (المصدر والوجهة) لإتمام التحويل المخزني.");
  }
  const transferDate = parseNormalizedDate(String(input.transferDate || workspaceBusinessDate(db, workspaceId))).iso;
  if (!transferDate) {
    throw new SqliteValidationError("أدخل تاريخًا صالحًا للتحويل المخزني.");
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new SqliteValidationError("أضف صنفًا واحدًا على الأقل للتحويل المخزني.");
  }
  const idempotencyKey = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim().slice(0, 150) : "";
  const fingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify({ fromWh, toWh, transferDate, details: String(input.details ?? "").trim(), lines: input.lines }))
    .digest("hex");

  return countTransaction(db, () => {
    if (idempotencyKey) {
      const existingTx = db
        .prepare("SELECT id, request_fingerprint FROM stock_transfers WHERE workspace_id = ? AND idempotency_key = ? LIMIT 1")
        .get(workspaceId, idempotencyKey) as { id: number; request_fingerprint: string | null } | undefined;
      if (existingTx) {
        if (existingTx.request_fingerprint && existingTx.request_fingerprint !== fingerprint) {
          throw new SqliteValidationError("تعارض مفتاح عدم التكرار لعملية التحويل المخزني.", 409);
        }
        return listWorkspaceStockTransfers(db, workspaceId).find((t) => Number(t.id) === Number(existingTx.id))!;
      }
    }
    assertNotInClosedPeriod(db, workspaceId, transferDate);
    const whStmt = db.prepare("SELECT id, name FROM warehouses WHERE workspace_id = ? AND id = ?");
    const fromWhRow = whStmt.get(workspaceId, fromWh) as { id: string; name: string } | undefined;
    const toWhRow = whStmt.get(workspaceId, toWh) as { id: string; name: string } | undefined;
    if (!fromWhRow || !toWhRow) {
      throw new SqliteValidationError("المخزن المصدر أو الوجهة غير موجود في قاعدة البيانات.");
    }

    const now = nowIso();
    const txRes = db
      .prepare(
        `INSERT INTO stock_transfers (workspace_id, from_warehouse_id, to_warehouse_id, details, transfer_date, transfer_type, idempotency_key, request_fingerprint)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        workspaceId,
        fromWh,
        toWh,
        String(input.details ?? "").trim().slice(0, 600) || `تحويل مخزني من ${fromWhRow.name} إلى ${toWhRow.name}`,
        transferDate,
        idempotencyKey || null,
        fingerprint,
      );
    const transferId = Number(txRes.lastInsertRowid);

    const seenItems = new Set<string>();
    const updStock = db.prepare(
      "UPDATE inventory_items SET quantity = ?, avg_cost = ?, valuation_minor = ?, updated_at = ? WHERE workspace_id = ? AND id = ?",
    );
    const insLine = db.prepare(
      `INSERT INTO stock_transfer_lines (
         workspace_id, transfer_id, inventory_item_id, destination_item_id, quantity, unit, unit_num, details, expiry_date, posted_base_units, posted_cost_minor
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const line of input.lines) {
      const requestedId = String(line.inventoryItemId ?? "").trim();
      if (!requestedId) throw new SqliteValidationError("اختر صنفًا صالحًا للتحويل.");
      const srcId = resolveOrCreateWarehouseItemRow(db, workspaceId, requestedId, fromWh, { createIfMissing: false });
      if (!srcId) {
        throw new SqliteValidationError("لا يوجد رصيد للصنف المحدد في المخزن المصدر.");
      }
      if (seenItems.has(srcId)) {
        throw new SqliteValidationError("لا تكرر نفس الصنف في سطرين داخل عملية تحويل واحدة.");
      }
      seenItems.add(srcId);

      const srcRow = db
        .prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, srcId) as Record<string, unknown>;
      if (Number(srcRow.bstate ?? 1) === 0) {
        throw new SqliteValidationError(`الصنف «${String(srcRow.name)}» غير نشط ولا يمكن تحويله.`);
      }
      if (Boolean(srcRow.quantity_unverified) || srcRow.legacy_stock_pending != null) {
        throw new SqliteValidationError(`الصنف «${String(srcRow.name)}» يحتاج اعتماد رصيده وتكلفته قبل التحويل.`);
      }
      const unitNum = (line.unitNum === 2 || line.unitNum === 3 ? line.unitNum : 1) as 1 | 2 | 3;
      if (
        (unitNum > 1 && (!String(srcRow.unit2 ?? "").trim() || !Number.isSafeInteger(Number(srcRow.count2)) || Number(srcRow.count2) <= 0)) ||
        (unitNum === 3 && (!String(srcRow.unit3 ?? "").trim() || !Number.isSafeInteger(Number(srcRow.count3)) || Number(srcRow.count3) <= 0))
      ) {
        throw new SqliteValidationError(`وحدة الصنف «${String(srcRow.name)}» غير معرّفة؛ اختر وحدة معرفة في بطاقته.`);
      }
      const qty = financialField(line.quantity, "كمية التحويل غير صالحة.", 4);
      if (qty <= 0) {
        throw new SqliteValidationError("أدخل كمية موجبة للتحويل.");
      }
      const mult = unitMultiplierForItem(unitNum, Number(srcRow.count2 ?? 0), Number(srcRow.count3 ?? 0));
      const baseUnits = roundMoney(mulMoney(qty, mult, 4), 4);
      const srcQty = roundMoney(Number(srcRow.quantity ?? 0), 4);
      if (baseUnits <= 0 || srcQty < baseUnits) {
        throw new SqliteValidationError(
          `الرصيد المخزني غير كافٍ للصنف «${String(srcRow.name)}» في ${fromWhRow.name}: المتاح ${srcQty} والمطلوب ${baseUnits}.`,
        );
      }
      const srcAvg = validatedStockCost(srcRow.avg_cost ?? 0);
      const srcValMinor = effectiveInventoryValuationMinor(
        srcQty,
        srcAvg,
        srcRow.valuation_minor == null ? null : Number(srcRow.valuation_minor),
      );
      const transferTicks = stockQtyTicks(baseUnits);
      const srcQtyTicks = stockQtyTicks(srcQty);
      const nextSrcQty = roundMoney(srcQty - baseUnits, 4);
      const transferredMinor =
        nextSrcQty === 0 ? srcValMinor : proportionalMinorUnits(srcValMinor, transferTicks, srcQtyTicks);
      const nextSrcValMinor = srcValMinor - transferredMinor;
      const nextSrcAvg = nextSrcQty === 0 ? 0 : exactAvgCostFromMinor(nextSrcQty, nextSrcValMinor);

      updStock.run(nextSrcQty, nextSrcAvg, nextSrcValMinor, now, workspaceId, srcId);

      const dstId = resolveOrCreateWarehouseItemRow(db, workspaceId, srcId, toWh, { createIfMissing: true });
      if (!dstId || dstId === srcId) {
        throw new SqliteValidationError("تعذّر إنشاء رصيد الصنف في المخزن الوجهة.");
      }
      const dstRow = db
        .prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?")
        .get(workspaceId, dstId) as Record<string, unknown>;
      if (Boolean(dstRow.quantity_unverified)) {
        throw new SqliteValidationError(`رصيد الصنف «${String(dstRow.name)}» في المخزن الوجهة غير معتمد.`);
      }
      if (String(dstRow.currency_code ?? "ريال") !== String(srcRow.currency_code ?? "ريال")) {
        throw new SqliteValidationError("عملة الصنف بين المخزنين غير متطابقة.");
      }
      const dstQty = roundMoney(Number(dstRow.quantity ?? 0), 4);
      const dstAvg = validatedStockCost(dstRow.avg_cost ?? 0);
      const dstValMinor = effectiveInventoryValuationMinor(
        dstQty,
        dstAvg,
        dstRow.valuation_minor == null ? null : Number(dstRow.valuation_minor),
      );
      const nextDstQty = addMoney(dstQty, baseUnits, 4);
      const nextDstValMinor = dstValMinor + transferredMinor;
      const nextDstAvg = nextDstQty === 0 ? 0 : exactAvgCostFromMinor(nextDstQty, nextDstValMinor);

      updStock.run(nextDstQty, nextDstAvg, nextDstValMinor, now, workspaceId, dstId);

      const unitName =
        unitNum === 3
          ? String(srcRow.unit3 ?? srcRow.unit ?? "حبة")
          : unitNum === 2
            ? String(srcRow.unit2 ?? srcRow.unit ?? "حبة")
            : String(srcRow.unit ?? "حبة");
      insLine.run(
        workspaceId,
        transferId,
        srcId,
        dstId,
        qty,
        unitName,
        unitNum,
        String(line.details ?? "").trim().slice(0, 300),
        String(srcRow.expiry_date ?? ""),
        baseUnits,
        transferredMinor,
      );
    }

    writeAudit(db, workspaceId, workspaceId, "stock_transfers", String(transferId), "post", {
      fromWarehouseId: fromWh,
      toWarehouseId: toWh,
      transferDate,
      itemsCount: seenItems.size,
      idempotencyKey: idempotencyKey || undefined,
    });
    return listWorkspaceStockTransfers(db, workspaceId).find((t) => Number(t.id) === transferId)!;
  });
}

export function executeInventoryStockOperation(
  db: DatabaseSync,
  workspaceId: string,
  input: {
    operationKind: "opening-stock" | "stock-adjustment" | "reconciliation";
    itemId: string;
    warehouseId: string;
    quantity: number;
    mode?: "delta" | "set";
    unitNum?: 1 | 2 | 3;
    unitCost?: number;
    currency?: string;
    exchangeRate?: number;
    entryDate?: string;
    details?: string;
    idempotencyKey?: string;
  },
) {
  ensureEmptyWorkspace(db, workspaceId);
  const warehouseId = String(input.warehouseId ?? "").trim();
  const itemId = String(input.itemId ?? "").trim();
  if (!warehouseId || !itemId) {
    throw new SqliteValidationError("اختر الصنف والمخزن لتنفيذ العملية المخزنية.");
  }
  const idempotencyKey = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim().slice(0, 150) : "";
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");

  return countTransaction(db, () => {
    if (idempotencyKey) {
      const priorAudit = db
        .prepare(
          `SELECT summary_json FROM audit_log
           WHERE workspace_id = ? AND table_name = 'inventory_items' AND action = 'stock-count'
             AND json_extract(summary_json, '$.idempotencyKey') = ?
           ORDER BY id DESC LIMIT 1`,
        )
        .get(workspaceId, idempotencyKey) as { summary_json: string } | undefined;
      if (priorAudit) {
        const parsed = JSON.parse(priorAudit.summary_json) as { fingerprint?: string; rowId?: string };
        if (parsed.fingerprint && parsed.fingerprint !== fingerprint) {
          throw new SqliteValidationError("تعارض مفتاح عدم التكرار للعملية المخزنية.", 409);
        }
        return {
          ok: true,
          replayed: true,
          item: mapInventoryRow(
            db.prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, String(parsed.rowId ?? itemId))!,
          ),
        };
      }
    }

    const targetRowId = resolveOrCreateWarehouseItemRow(db, workspaceId, itemId, warehouseId, { createIfMissing: true });
    if (!targetRowId) {
      throw new SqliteValidationError("تعذّر العثور على بطاقة الصنف أو ربطها بالمخزن المحدد.");
    }
    const row = db
      .prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, targetRowId) as Record<string, unknown>;
    const old = mapInventoryRow(row);
    const unitNum = (input.unitNum === 2 || input.unitNum === 3 ? input.unitNum : 1) as 1 | 2 | 3;
    if (
      (unitNum > 1 && (!String(row.unit2 ?? "").trim() || !Number.isSafeInteger(Number(row.count2)) || Number(row.count2) <= 0)) ||
      (unitNum === 3 && (!String(row.unit3 ?? "").trim() || !Number.isSafeInteger(Number(row.count3)) || Number(row.count3) <= 0))
    ) {
      throw new SqliteValidationError("الوحدة المحددة غير معرّفة في بطاقة الصنف.");
    }
    const mult = unitMultiplierForItem(unitNum, Number(row.count2 ?? 0), Number(row.count3 ?? 0));
    const rawQty = financialField(input.quantity, "الكمية غير صالحة.", 4);
    const baseQty = roundMoney(mulMoney(rawQty, mult, 4), 4);
    const mode = input.mode === "delta" ? "delta" : input.operationKind === "opening-stock" ? "delta" : "set";
    if (input.operationKind === "opening-stock" && (old.quantity !== 0 || old.quantityUnverified)) {
      throw new SqliteValidationError(`الصنف «${old.name}» لديه رصيد مسجل مسبقًا في هذا المخزن؛ استخدم تسوية الجرد.`);
    }
    const nextQty = mode === "delta" ? roundMoney(old.quantity + baseQty, 4) : baseQty;
    if (nextQty < 0) {
      throw new SqliteValidationError("يمنع أن تكون الكمية المخزنية الناتجة سالبة.");
    }
    const rawUnitCost =
      input.unitCost !== undefined && input.unitCost !== null
        ? financialField(input.unitCost, "تكلفة الوحدة غير صالحة.", 4)
        : undefined;
    const baseUnitCost =
      rawUnitCost !== undefined ? roundMoney(rawUnitCost / mult, 4) : old.avgCost;
    if (input.operationKind === "opening-stock" && nextQty > 0 && baseUnitCost < 0) {
      throw new SqliteValidationError("تكلفة الرصيد الافتتاحي لا يمكن أن تكون سالبة.");
    }
    const contraRole = input.operationKind === "opening-stock" ? "opening" : "stockVariance";
    applyInventoryCount(
      db,
      workspaceId,
      targetRowId,
      {
        quantity: nextQty,
        avgCost: baseUnitCost,
        currencyCode: input.currency || old.currencyCode,
        exchangeRate: input.exchangeRate,
        quantityUnverified: old.quantityUnverified ? false : undefined,
        stockRevision: (old as { stockRevision?: string }).stockRevision,
      },
      undefined,
      contraRole,
    );
    if (idempotencyKey) {
      const latestAudit = db
        .prepare("SELECT id, summary_json FROM audit_log WHERE workspace_id = ? AND table_name = 'inventory_items' AND row_id = ? ORDER BY id DESC LIMIT 1")
        .get(workspaceId, targetRowId) as { id: number; summary_json: string } | undefined;
      if (latestAudit) {
        const summary = JSON.parse(latestAudit.summary_json) as Record<string, unknown>;
        summary.idempotencyKey = idempotencyKey;
        summary.fingerprint = fingerprint;
        summary.rowId = targetRowId;
        summary.operationKind = input.operationKind;
        db.prepare("UPDATE audit_log SET summary_json = ? WHERE id = ?").run(JSON.stringify(summary), latestAudit.id);
      }
    }
    return {
      ok: true,
      replayed: false,
      item: mapInventoryRow(
        db.prepare("SELECT * FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, targetRowId)!,
      ),
    };
  });
}

export function importOpeningStockRows(
  db: DatabaseSync,
  workspaceId: string,
  rows: readonly {
    warehouseId?: string;
    warehouseName?: string;
    itemId?: string;
    sku?: string;
    itemName?: string;
    unitNum?: 1 | 2 | 3;
    quantity: number;
    unitCost: number;
    currencyCode?: string;
    exchangeRate?: number;
    entryDate?: string;
  }[],
  options: { idempotencyKey?: string } = {},
) {
  ensureEmptyWorkspace(db, workspaceId);
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_IMPORT_ROWS) {
    throw new SqliteValidationError(`أدخل من 1 إلى ${MAX_IMPORT_ROWS} سطر رصيد افتتاحي صالح.`);
  }
  const idempotencyKey = typeof options.idempotencyKey === "string" ? options.idempotencyKey.trim().slice(0, 150) : "";
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex");

  return countTransaction(db, () => {
    if (idempotencyKey) {
      const prior = db
        .prepare(
          `SELECT summary_json FROM audit_log
           WHERE workspace_id = ? AND table_name = 'inventory_items' AND action = 'opening-stock-import'
             AND json_extract(summary_json, '$.idempotencyKey') = ?
           ORDER BY id DESC LIMIT 1`,
        )
        .get(workspaceId, idempotencyKey) as { summary_json: string } | undefined;
      if (prior) {
        const parsed = JSON.parse(prior.summary_json) as { fingerprint?: string; result?: Record<string, unknown> };
        if (parsed.fingerprint && parsed.fingerprint !== fingerprint) {
          throw new SqliteValidationError("تعارض مفتاح عدم التكرار لاستيراد الأرصدة الافتتاحية.", 409);
        }
        return { ...(parsed.result ?? {}), replayed: true, inventory: listWorkspaceInventoryRows(db, workspaceId) };
      }
    }

    const warehouses = db.prepare("SELECT id, name FROM warehouses WHERE workspace_id = ?").all(workspaceId) as Array<{ id: string; name: string }>;
    const whById = new Map(warehouses.map((w) => [w.id, w]));
    const whByName = new Map(warehouses.map((w) => [w.name.trim().toLowerCase(), w]));
    const seenPairs = new Set<string>();
    let insertedBalances = 0;
    const totalsByCurrency: Record<string, { rows: number; totalBaseUnits: number; totalMinor: number }> = {};

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const wh =
        (r.warehouseId ? whById.get(String(r.warehouseId).trim()) : undefined) ??
        (r.warehouseName ? whByName.get(String(r.warehouseName).trim().toLowerCase()) : undefined);
      if (!wh) {
        throw new SqliteValidationError(`السطر ${idx + 1}: المخزن غير موجود في قاعدة البيانات.`);
      }
      const itemRow =
        (r.itemId
          ? (db.prepare("SELECT id, catalog_source_item_id, name, currency_code, bstate, count2, count3 FROM inventory_items WHERE workspace_id = ? AND id = ?").get(workspaceId, String(r.itemId).trim()) as Record<string, unknown> | undefined)
          : undefined) ??
        (r.sku
          ? (db.prepare("SELECT id, catalog_source_item_id, name, currency_code, bstate, count2, count3 FROM inventory_items WHERE workspace_id = ? AND sku = ? AND catalog_source_item_id IS NULL LIMIT 1").get(workspaceId, String(r.sku).trim()) as Record<string, unknown> | undefined)
          : undefined);
      if (!itemRow) {
        throw new SqliteValidationError(`السطر ${idx + 1}: بطاقة الصنف غير موجودة؛ استورد ملف الأصناف أولًا.`);
      }
      const masterId = String(itemRow.catalog_source_item_id || itemRow.id);
      const pairKey = `${masterId}::${wh.id}`;
      if (seenPairs.has(pairKey)) {
        throw new SqliteValidationError(`السطر ${idx + 1}: تكرار الصنف والمخزن داخل الدفعة.`);
      }
      seenPairs.add(pairKey);

      const unitNum = (r.unitNum === 2 || r.unitNum === 3 ? r.unitNum : 1) as 1 | 2 | 3;
      const mult = unitMultiplierForItem(unitNum, Number(itemRow.count2 ?? 0), Number(itemRow.count3 ?? 0));
      const qty = financialField(r.quantity, `السطر ${idx + 1}: كمية غير صالحة.`, 4);
      const unitCost = financialField(r.unitCost, `السطر ${idx + 1}: تكلفة غير صالحة.`, 4);
      if (qty <= 0 || unitCost < 0) {
        throw new SqliteValidationError(`السطر ${idx + 1}: أدخل كمية موجبة وتكلفة غير سالبة.`);
      }
      const cur = String(r.currencyCode || itemRow.currency_code || "ريال").trim();
      executeInventoryStockOperation(db, workspaceId, {
        operationKind: "opening-stock",
        itemId: masterId,
        warehouseId: wh.id,
        quantity: qty,
        mode: "delta",
        unitNum,
        unitCost,
        currency: cur,
        exchangeRate: r.exchangeRate,
        entryDate: r.entryDate,
      });
      const baseUnits = roundMoney(mulMoney(qty, mult, 4), 4);
      const lineMinor = toMinorUnits(mulMoney(qty, unitCost, 2));
      const bucket = (totalsByCurrency[cur] ??= { rows: 0, totalBaseUnits: 0, totalMinor: 0 });
      bucket.rows += 1;
      bucket.totalBaseUnits = addMoney(bucket.totalBaseUnits, baseUnits, 4);
      bucket.totalMinor += lineMinor;
      insertedBalances += 1;
    }

    const summaryResult = {
      insertedBalances,
      reconciliationByCurrency: Object.entries(totalsByCurrency).map(([currencyCode, v]) => ({
        currencyCode,
        rowsCount: v.rows,
        totalBaseUnits: v.totalBaseUnits,
        totalValue: fromMinorUnits(v.totalMinor),
      })),
    };
    writeAudit(db, workspaceId, workspaceId, "inventory_items", "opening-stock-import", "opening-stock-import", {
      idempotencyKey: idempotencyKey || undefined,
      fingerprint,
      result: summaryResult,
    });
    return { ...summaryResult, replayed: false, inventory: listWorkspaceInventoryRows(db, workspaceId) };
  });
}

export function fetchInvoiceDetail(db: DatabaseSync, workspaceId: string, target: string) {
  const clean = String(target || "").trim();
  if (!clean) return null;
  let row = db.prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND id = ? LIMIT 1").get(workspaceId, clean) as Record<string, unknown> | undefined;
  if (!row && /^\d+$/.test(clean)) {
    row = db
      .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? AND (entry_number = ? OR legacy_id = ?) LIMIT 1")
      .get(workspaceId, Number(clean), Number(clean)) as Record<string, unknown> | undefined;
  }
  if (!row) return null;
  const entry = mappedDocument(db, row);
  const lines = (
    db.prepare(
      `SELECT l.*, w.name AS warehouse_name, i.sku AS sku
       FROM invoice_lines l
       LEFT JOIN warehouses w ON w.id = l.warehouse_id
       LEFT JOIN inventory_items i ON i.id = l.inventory_item_id
       WHERE l.workspace_id = ? AND l.entry_id = ?
       ORDER BY l.id ASC`,
    ).all(workspaceId, entry.id) as Record<string, unknown>[]
  ).map((l) => ({
    id: Number(l.id),
    lineKind: String(l.line_kind ?? "item") as "item" | "free",
    inventoryItemId: l.inventory_item_id ? String(l.inventory_item_id) : null,
    itemName: String(l.item_name ?? l.details ?? ""),
    sku: String(l.sku ?? ""),
    warehouseName: String(l.warehouse_name ?? entry.warehouseName ?? ""),
    price: Number(l.price ?? 0),
    quantity: Number(l.quantity ?? 0),
    total: Number(l.total ?? 0),
    discount: Number(l.discount ?? 0),
    bonus: Number(l.bonus ?? 0),
    unit: String(l.unit ?? ""),
    unitNum: Number(l.unit_num ?? 1),
    details: String(l.details ?? ""),
    expiryDate: String(l.expiry_date ?? ""),
  }));
  return { entry: { ...entry, lineCount: lines.length }, lines };
}

export function getProductPriceStats(db: DatabaseSync, workspaceId: string, inventoryItemId: string) {
  const agg = db
    .prepare(
      `SELECT MIN(CASE WHEN il.price > 0 THEN il.price END) AS min_price,
              MAX(il.price) AS max_price,
              COUNT(*) AS tx_count
       FROM invoice_lines il
       JOIN ledger_entries le ON le.id = il.entry_id AND le.workspace_id = il.workspace_id
       WHERE il.workspace_id = ? AND il.inventory_item_id = ? AND le.posting_status <> 'historical_unposted'`,
    )
    .get(workspaceId, inventoryItemId) as { min_price: number | null; max_price: number | null; tx_count: number } | undefined;

  const latest = db
    .prepare(
      `SELECT il.price AS last_price
       FROM invoice_lines il
       JOIN ledger_entries le ON le.id = il.entry_id AND le.workspace_id = il.workspace_id
       WHERE il.workspace_id = ? AND il.inventory_item_id = ? AND il.price > 0
         AND le.posting_status <> 'historical_unposted'
       ORDER BY le.entry_date DESC, il.id DESC
       LIMIT 1`,
    )
    .get(workspaceId, inventoryItemId) as { last_price: number | null } | undefined;

  const purchase = db.prepare(`SELECT il.price / CASE WHEN COALESCE(il.unit_num,1)=1 THEN 1.0
      WHEN il.unit_num=2 THEN i.count2 ELSE i.count2*i.count3 END AS price
    FROM invoice_lines il JOIN ledger_entries le ON le.id=il.entry_id
    JOIN inventory_items i ON i.id=il.inventory_item_id AND i.workspace_id=il.workspace_id
    WHERE il.workspace_id=? AND il.inventory_item_id=? AND il.price>0
      AND le.posting_status <> 'historical_unposted' AND le.kind='invoice' AND le.direction='credit' AND le.deleted=0
      AND le.currency=COALESCE(NULLIF(i.currency_code,''),'ريال')
      AND (COALESCE(il.unit_num,1)=1 OR (il.unit_num=2 AND i.count2>0) OR (il.unit_num=3 AND i.count2>0 AND i.count3>0))
    ORDER BY le.entry_date DESC,le.entry_number DESC,il.id DESC LIMIT 1`).get(workspaceId,inventoryItemId) as {price:number}|undefined;

  return {
    minPrice: Number(agg?.min_price ?? 0),
    maxPrice: Number(agg?.max_price ?? 0),
    lastPrice: Number(latest?.last_price ?? 0),
    txCount: Number(agg?.tx_count ?? 0),
    lastPurchasePrice: Math.round(Number(purchase?.price ?? 0)*100)/100,
  };
}

export function listUnifiedTablesMeta(db: DatabaseSync, workspaceId: string) {
  return UNIFIED_SQLITE_TABLES.map((name) => {
    const cols = db.prepare(`PRAGMA table_info(${name})`).all() as { name: string; type: string; pk: number; notnull: number }[];
    const hasWs = cols.some((c) => c.name === "workspace_id");
    const countRow = hasWs
      ? (db.prepare(`SELECT COUNT(*) AS c FROM ${name} WHERE workspace_id = ?`).get(workspaceId) as { c: number })
      : (db.prepare(`SELECT COUNT(*) AS c FROM ${name}`).get() as { c: number });
    return {
      name,
      rowsCount: Number(countRow?.c ?? 0),
      columns: cols.map((c) => ({ name: c.name, type: c.type || "TEXT", pk: Boolean(c.pk), nullable: !c.notnull })),
    };
  });
}

export function queryUnifiedTable(
  db: DatabaseSync,
  workspaceId: string,
  rawTable: string,
  q: string,
  limit: number,
  offset: number,
) {
  if (!(UNIFIED_SQLITE_TABLES as readonly string[]).includes(rawTable)) {
    throw new Error("اسم الجدول غير معروف.");
  }
  const table = rawTable as UnifiedSqliteTableName;
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  const colNames = cols.map((c) => c.name);
  const hasWs = colNames.includes("workspace_id");
  const searchCol = colNames.find((n) => ["name", "details", "account_name", "item_name", "company_name", "title", "source_name", "action"].includes(n));
  const safeLimit = Math.min(100, Math.max(1, limit || 40));
  const safeOffset = Math.max(0, offset || 0);

  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (hasWs) {
    clauses.push("workspace_id = ?");
    params.push(workspaceId);
  }
  const term = q.trim().slice(0, 120);
  if (term && searchCol) {
    clauses.push(`${searchCol} LIKE ?`);
    params.push(`%${term}%`);
  }
  const whereSql = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  const totalRow = db.prepare(`SELECT COUNT(*) AS c FROM ${table}${whereSql}`).get(...params) as { c: number };
  const orderCol = colNames.includes("id") ? "id DESC" : "rowid DESC";
  const rows = db
    .prepare(`SELECT * FROM ${table}${whereSql} ORDER BY ${orderCol} LIMIT ? OFFSET ?`)
    .all(...params, safeLimit, safeOffset) as Record<string, unknown>[];

  return {
    table,
    columns: colNames,
    total: Number(totalRow?.c ?? 0),
    rows,
  };
}

export async function exportCleanSqliteSnapshotBytes(
  db: DatabaseSync,
  destinationTempPath: string,
  workspaceId?: string,
): Promise<Uint8Array> {
  await sqliteBackup(db, destinationTempPath);
  const cleanWsId = workspaceId?.trim();
  const snapDb = new DatabaseSync(destinationTempPath);
  try {
    // Only the private copy may be sanitized. Never export server revocations,
    // including pages freed during cleanup. Fail closed on other internal tables.
    snapDb.exec("PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON; PRAGMA foreign_keys = OFF;");
    snapDb.exec("DROP TABLE IF EXISTS auth_revoked_tokens;");
    const tables = snapDb.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'",
    ).all() as Array<{ name: string }>;
    const allowed = new Set<string>([...UNIFIED_SQLITE_TABLES, "issued_document_numbers"]);
    for (const { name } of tables) {
      if (!allowed.has(name)) throw new SqliteValidationError("تعذّر تصدير نسخة آمنة لوجود جدول غير مدعوم.");
      if (cleanWsId) {
        const scopeColumn = name === "workspaces" ? "id" : "workspace_id";
        snapDb.prepare(`DELETE FROM "${name}" WHERE ${scopeColumn} IS NOT ?`).run(cleanWsId);
      }
    }
    // Do not impose a new column on older Web readers when this scoped
    // copy has no populated extension values. A populated extension must never be stripped.
    // Drop indexes referencing any all-NULL extension columns first so SQLite allows DROP COLUMN.
    const dropIfNull = (tableName: string, colName: string, indexNames: readonly string[] = []) => {
      const hasCol = (snapDb.prepare(`PRAGMA table_info(${tableName})`).all() as { name: string }[])
        .some((column) => column.name === colName);
      if (hasCol && !snapDb.prepare(`SELECT 1 FROM ${tableName} WHERE ${colName} IS NOT NULL LIMIT 1`).get()) {
        for (const idx of indexNames) snapDb.exec(`DROP INDEX IF EXISTS ${idx};`);
        snapDb.exec(`ALTER TABLE ${tableName} DROP COLUMN ${colName};`);
      }
    };
    dropIfNull("workspaces", "catalog_dictionaries_json");
    dropIfNull("inventory_items", "default_purchase_price_minor");
    dropIfNull("inventory_items", "catalog_source_item_id", ["idx_inventory_catalog_source", "idx_inventory_family_wh"]);
    dropIfNull("inventory_items", "classification");
    dropIfNull("stock_transfers", "idempotency_key", ["idx_stock_transfers_idempotency"]);
    dropIfNull("stock_transfers", "request_fingerprint");
    dropIfNull("stock_transfer_lines", "destination_item_id");
    dropIfNull("stock_transfer_lines", "posted_base_units");
    dropIfNull("stock_transfer_lines", "posted_cost_minor");
    snapDb.exec("PRAGMA foreign_keys = ON; VACUUM;");
  } finally {
    snapDb.close();
  }
  const bytes = fs.readFileSync(destinationTempPath);
  return new Uint8Array(bytes);
}

const VALID_JSON_BACKUP_FORMATS = new Set([
  "nasqo-unified-sqlite-export-v2",
  "nasqo-unified-sqlite-export-v1",
  "nasqo-pro-erp-backup",
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

export function exportWorkspaceJsonBackup(db: DatabaseSync, workspaceId: string) {
  const bundle = getFullWorkspaceBundle(db, workspaceId);

  const currencyRows = db
    .prepare("SELECT id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id FROM currencies WHERE workspace_id = ? ORDER BY id ASC")
    .all(workspaceId) as Record<string, unknown>[];

  const allCashboxRows = db
    .prepare("SELECT id, name, details, currency_code, state, box_type, sort_order, legacy_id, account_id FROM cashboxes WHERE workspace_id = ? ORDER BY sort_order ASC, id ASC")
    .all(workspaceId) as Record<string, unknown>[];

  const inventoryExtraRows = db
    .prepare(
      `SELECT id, expiry_date, has_expiry, currency_code, bstate
       FROM inventory_items
       WHERE workspace_id = ?`,
    )
    .all(workspaceId) as Array<{ id: string; expiry_date?: string | null; has_expiry?: number; currency_code?: string; bstate?: number }>;
  const invExtraById = new Map(inventoryExtraRows.map((r) => [String(r.id), r]));

  const linesByEntry = new Map<string, InvoiceLineInput[]>();
  for (const l of db
    .prepare(
      `SELECT entry_id, line_kind, inventory_item_id, warehouse_id, item_name,
              price, quantity, total, discount, bonus, unit, unit_num, details, expiry_date, legacy_id
       FROM invoice_lines
       WHERE workspace_id = ?
       ORDER BY id ASC`,
    )
    .all(workspaceId) as Record<string, unknown>[]) {
    const entryId = String(l.entry_id);
    const list = linesByEntry.get(entryId) ?? [];
    list.push({
      lineKind: l.line_kind === "free" ? "free" : "item",
      ...(l.inventory_item_id ? { inventoryItemId: String(l.inventory_item_id) } : {}),
      ...(l.warehouse_id ? { warehouseId: String(l.warehouse_id) } : {}),
      itemName: String(l.item_name ?? ""),
      unit: String(l.unit ?? "حبة"),
      unitNum: Number(l.unit_num ?? 1),
      quantity: Number(l.quantity ?? 0),
      price: Number(l.price ?? 0),
      total: Number(l.total ?? 0),
      discount: Number(l.discount ?? 0),
      bonus: Number(l.bonus ?? 0),
      details: String(l.details ?? ""),
      ...(l.expiry_date ? { expiryDate: String(l.expiry_date) } : {}),
      ...(l.legacy_id !== null && l.legacy_id !== undefined ? { legacyId: Number(l.legacy_id) } : {}),
    });
    linesByEntry.set(entryId, list);
  }

  const rawLedgerRows = db
    .prepare("SELECT * FROM ledger_entries WHERE workspace_id = ? ORDER BY created_at_ms ASC, entry_number ASC")
    .all(workspaceId) as Record<string, unknown>[];

  const ledgerWithLines = rawLedgerRows.map((r) => {
    const eid = String(r.id);
    const lines = linesByEntry.get(eid) ?? [];
    return {
      ...mapLedgerRow({ ...r, line_count: lines.length }),
      ...(Number(r.bonus ?? 0) !== 0 ? { bonus: Number(r.bonus) } : {}),
      ...(r.doc_type !== null && r.doc_type !== undefined ? { docType: Number(r.doc_type) } : {}),
      ...(r.bstate !== null && r.bstate !== undefined ? { bstate: Number(r.bstate) } : {}),
      ...(r.sender ? { sender: String(r.sender) } : {}),
      ...(r.receiver ? { receiver: String(r.receiver) } : {}),
      ...(r.company_name ? { companyName: String(r.company_name) } : {}),
      ...(r.legacy_id !== null && r.legacy_id !== undefined ? { legacyId: Number(r.legacy_id) } : {}),
      lines,
    };
  });

  const transferLinesByTx = new Map<number, Record<string, unknown>[]>();
  for (const stl of db
    .prepare("SELECT * FROM stock_transfer_lines WHERE workspace_id = ? ORDER BY id ASC")
    .all(workspaceId) as Record<string, unknown>[]) {
    const tid = Number(stl.transfer_id);
    const list = transferLinesByTx.get(tid) ?? [];
    list.push({
      ...(stl.inventory_item_id ? { inventoryItemId: String(stl.inventory_item_id) } : {}),
      ...(stl.raw_prod_id !== null && stl.raw_prod_id !== undefined ? { rawProdId: Number(stl.raw_prod_id) } : {}),
      quantity: Number(stl.quantity ?? 0),
      unit: String(stl.unit ?? "حبة"),
      unitNum: Number(stl.unit_num ?? 1),
      details: String(stl.details ?? ""),
      expiryDate: String(stl.expiry_date ?? ""),
      ...(stl.legacy_id !== null && stl.legacy_id !== undefined ? { legacyId: Number(stl.legacy_id) } : {}),
    });
    transferLinesByTx.set(tid, list);
  }
  const stockTransfers = (
    db.prepare("SELECT * FROM stock_transfers WHERE workspace_id = ? ORDER BY id ASC").all(workspaceId) as Record<string, unknown>[]
  ).map((st) => ({
    id: Number(st.id),
    ...(st.from_warehouse_id ? { fromWarehouseId: String(st.from_warehouse_id) } : {}),
    ...(st.to_warehouse_id ? { toWarehouseId: String(st.to_warehouse_id) } : {}),
    ...(st.raw_from_store_id !== null && st.raw_from_store_id !== undefined ? { rawFromStoreId: Number(st.raw_from_store_id) } : {}),
    ...(st.raw_to_store_id !== null && st.raw_to_store_id !== undefined ? { rawToStoreId: Number(st.raw_to_store_id) } : {}),
    details: String(st.details ?? ""),
    transferDate: String(st.transfer_date ?? ""),
    transferType: Number(st.transfer_type ?? 1),
    ...(st.user_legacy_id !== null && st.user_legacy_id !== undefined ? { userLegacyId: Number(st.user_legacy_id) } : {}),
    ...(st.legacy_id !== null && st.legacy_id !== undefined ? { legacyId: Number(st.legacy_id) } : {}),
    lines: transferLinesByTx.get(Number(st.id)) ?? [],
  }));

  const offerLinesByOffer = new Map<number, Record<string, unknown>[]>();
  for (const pol of db
    .prepare("SELECT * FROM price_offer_lines WHERE workspace_id = ? ORDER BY id ASC")
    .all(workspaceId) as Record<string, unknown>[]) {
    const oid = Number(pol.offer_id);
    const list = offerLinesByOffer.get(oid) ?? [];
    list.push({
      lineKind: pol.line_kind === "free" ? "free" : "item",
      ...(pol.inventory_item_id ? { inventoryItemId: String(pol.inventory_item_id) } : {}),
      ...(pol.raw_prod_id !== null && pol.raw_prod_id !== undefined ? { rawProdId: Number(pol.raw_prod_id) } : {}),
      price: Number(pol.price ?? 0),
      quantity: Number(pol.quantity ?? 0),
      total: Number(pol.total ?? 0),
      unit: String(pol.unit ?? "حبة"),
      unitNum: Number(pol.unit_num ?? 1),
      details: String(pol.details ?? ""),
      ...(pol.legacy_id !== null && pol.legacy_id !== undefined ? { legacyId: Number(pol.legacy_id) } : {}),
    });
    offerLinesByOffer.set(oid, list);
  }
  const priceOffers = (
    db.prepare("SELECT * FROM price_offers WHERE workspace_id = ? ORDER BY id ASC").all(workspaceId) as Record<string, unknown>[]
  ).map((po) => ({
    id: Number(po.id),
    ...(po.account_id ? { accountId: String(po.account_id) } : {}),
    ...(po.raw_acc_id !== null && po.raw_acc_id !== undefined ? { rawAccId: Number(po.raw_acc_id) } : {}),
    name: String(po.name ?? ""),
    offerType: Number(po.offer_type ?? 1),
    dain: Number(po.dain ?? 0),
    madin: Number(po.madin ?? 0),
    currency: String(po.currency ?? "ريال"),
    offerDate: String(po.offer_date ?? ""),
    details: String(po.details ?? ""),
    bonus: Number(po.bonus ?? 0),
    discount: Number(po.discount ?? 0),
    ...(po.legacy_id !== null && po.legacy_id !== undefined ? { legacyId: Number(po.legacy_id) } : {}),
    lines: offerLinesByOffer.get(Number(po.id)) ?? [],
  }));

  const isWorkspaceEmpty =
    bundle.accountGroups.length === 0 &&
    bundle.accounts.length === 0 &&
    bundle.warehouses.length === 0 &&
    bundle.inventory.length === 0 &&
    ledgerWithLines.length === 0 &&
    stockTransfers.length === 0 &&
    priceOffers.length === 0;

  return {
    sqliteSnapshot: captureWorkspaceSnapshot(db, workspaceId),
    format: "nasqo-unified-sqlite-export-v2",
    version: 2,
    exportedAt: nowIso(),
    emptyBackup: isWorkspaceEmpty,
    workspace: bundle.workspace,
    currencies: currencyRows.map((c) => ({
      id: Number(c.id),
      code: String(c.code ?? "ريال"),
      name: String(c.name ?? "ريال"),
      symbol: String(c.symbol ?? ""),
      ratePrimary: Number(c.rate_primary ?? 1),
      rateSecondary: Number(c.rate_secondary ?? 1),
      nameSecondary: String(c.name_secondary ?? ""),
      ...(c.legacy_id !== null && c.legacy_id !== undefined ? { legacyId: Number(c.legacy_id) } : {}),
    })),
    accountGroups: bundle.accountGroups,
    cashboxes: allCashboxRows.map((c) => ({
      id: Number(c.id),
      name: String(c.name ?? ""),
      details: String(c.details ?? ""),
      currencyCode: String(c.currency_code ?? "ريال") as CurrencyCode,
      state: Number(c.state ?? 1),
      boxType: Number(c.box_type ?? 1),
      sortOrder: Number(c.sort_order ?? 0),
      isActive: Number(c.state ?? 1) === 1,
    ...(c.account_id ? {accountId:String(c.account_id)} : {}),
      ...(c.legacy_id !== null && c.legacy_id !== undefined ? { legacyId: Number(c.legacy_id) } : {}),
    })),
    warehouses: bundle.warehouses,
    accounts: bundle.accounts.map(({stockCountVariances, ...account}) => account),
    inventory: bundle.inventory.map((item) => {
      const extra = invExtraById.get(item.id);
      return {
        ...item,
        ...(extra?.expiry_date ? { expiryDate: String(extra.expiry_date) } : {}),
        ...(extra?.has_expiry ? { hasExpiry: true } : {}),
        ...(extra?.currency_code ? { currencyCode: String(extra.currency_code) } : {}),
        ...(extra?.bstate !== undefined ? { bstate: Number(extra.bstate) } : {}),
      };
    }),
    ledger: ledgerWithLines,
    stockTransfers,
    priceOffers,
    erpData: bundle.erpData,
    backups: bundle.backups,
    stats: bundle.stats,
  };
}

export function validateUnifiedJsonBundle(payload: unknown): asserts payload is Record<string, unknown> {
  if (!isPlainObject(payload)) {
    throw new SqliteValidationError("ملف النسخة الاحتياطية غير صالح: يجب أن يكون كائن JSON من نسقو برو.");
  }
  const keys = Object.keys(payload);
  if (keys.length === 0) {
    throw new SqliteValidationError("تم رفض ملف JSON فارغ {} — لم يتم مسح أو تعديل أي سجل في قاعدة البيانات.");
  }

  const formatRaw = payload.format;
  if (formatRaw !== undefined) {
    if (typeof formatRaw !== "string" || !VALID_JSON_BACKUP_FORMATS.has(formatRaw)) {
      throw new SqliteValidationError(`صيغة النسخة الاحتياطية غير مدعومة (${String(formatRaw ?? "")}) — لم يتم تعديل البيانات.`);
    }
  }
  const hasKnownFormat = typeof formatRaw === "string" && VALID_JSON_BACKUP_FORMATS.has(formatRaw);

  if (payload.version !== undefined) {
    if (typeof payload.version !== "number" || !Number.isInteger(payload.version) || payload.version < 1 || payload.version > 2) {
      throw new SqliteValidationError("إصدار النسخة الاحتياطية غير مدعوم — يُسمح بالإصدار 1 أو 2 فقط.");
    }
  }

  if (payload.emptyBackup !== undefined && typeof payload.emptyBackup !== "boolean") {
    throw new SqliteValidationError("علامة النسخة الفارغة (emptyBackup) غير صالحة.");
  }
  const isExplicitEmpty = payload.emptyBackup === true;
  if (isExplicitEmpty && !hasKnownFormat) {
    throw new SqliteValidationError("لا يُقبل وسم النسخة الفارغة دون علامة صيغة نسقو برو المعتمدة.");
  }

  const arrayKeys = [
    "currencies",
    "accountGroups",
    "cashboxes",
    "warehouses",
    "accounts",
    "inventory",
    "ledger",
    "stockTransfers",
    "priceOffers",
  ] as const;
  for (const k of arrayKeys) {
    if (payload[k] !== undefined && !Array.isArray(payload[k])) {
      throw new SqliteValidationError(`بنية الحقل «${k}» غير صالحة: يجب أن يكون مصفوفة.`);
    }
  }
  if (payload.workspace !== undefined && !isPlainObject(payload.workspace)) {
    throw new SqliteValidationError("بنية بيانات مساحة العمل (workspace) غير صالحة.");
  }
  if (payload.erpData !== undefined && !isPlainObject(payload.erpData)) {
    throw new SqliteValidationError("بنية بيانات وحدات ERP (erpData) غير صالحة.");
  }

  if (!hasKnownFormat) {
    const wsObj = payload.workspace;
    const hasWsCompany = isPlainObject(wsObj) && typeof wsObj.companyName === "string" && wsObj.companyName.trim().length > 0;
    const hasCoreArrays =
      Array.isArray(payload.accounts) &&
      Array.isArray(payload.warehouses) &&
      (Array.isArray(payload.ledger) || Array.isArray(payload.inventory));
    if (!hasWsCompany || !hasCoreArrays) {
      throw new SqliteValidationError("ملف JSON لا يطابق هيكل نسخة نسقو برو الاحتياطية — لم يتم تعديل أي سجل.");
    }
  } else if (!isExplicitEmpty) {
    const hasAnyCollection =
      Array.isArray(payload.accounts) ||
      Array.isArray(payload.warehouses) ||
      Array.isArray(payload.inventory) ||
      Array.isArray(payload.ledger);
    if (!hasAnyCollection || !isPlainObject(payload.workspace)) {
      throw new SqliteValidationError("نسخة JSON لا تحتوي على الجداول الأساسية المطلوبة — لم يتم تعديل أي سجل.");
    }
  }

  const groupsIn = Array.isArray(payload.accountGroups) ? payload.accountGroups : [];
  const warehousesIn = Array.isArray(payload.warehouses) ? payload.warehouses : [];
  const accountsIn = Array.isArray(payload.accounts) ? payload.accounts : [];
  const inventoryIn = Array.isArray(payload.inventory) ? payload.inventory : [];
  const ledgerIn = Array.isArray(payload.ledger) ? payload.ledger : [];
  const transfersIn = Array.isArray(payload.stockTransfers) ? payload.stockTransfers : [];
  const offersIn = Array.isArray(payload.priceOffers) ? payload.priceOffers : [];

  if (
    isExplicitEmpty &&
    (groupsIn.length > 0 ||
      warehousesIn.length > 0 ||
      accountsIn.length > 0 ||
      inventoryIn.length > 0 ||
      ledgerIn.length > 0 ||
      transfersIn.length > 0 ||
      offersIn.length > 0)
  ) {
    throw new SqliteValidationError("تعارض في ملف النسخة: مصنفة كفارغة مع وجود سجلات فعلية.");
  }

  for (let i = 0; i < groupsIn.length; i += 1) {
    const g = groupsIn[i];
    if (!isPlainObject(g) || typeof g.name !== "string" || !g.name.trim()) {
      throw new SqliteValidationError(`مجموعة الحسابات رقم ${i + 1} غير صالحة أو بدون اسم.`);
    }
    if (g.category !== undefined && (typeof g.category !== "string" || !isValidCategory(g.category))) {
      throw new SqliteValidationError(`تصنيف مجموعة الحسابات «${g.name}» غير صالح.`);
    }
  }

  const whIds = new Set<string>();
  for (let i = 0; i < warehousesIn.length; i += 1) {
    const w = warehousesIn[i];
    if (!isPlainObject(w) || typeof w.name !== "string" || !w.name.trim()) {
      throw new SqliteValidationError(`المخزن رقم ${i + 1} غير صالح أو بدون اسم.`);
    }
    if (typeof w.id === "string" && w.id.trim()) whIds.add(w.id.trim());
  }

  const accIds = new Set<string>();
  for (let i = 0; i < accountsIn.length; i += 1) {
    const a = accountsIn[i];
    if (!isPlainObject(a) || typeof a.name !== "string" || !a.name.trim()) {
      throw new SqliteValidationError(`الحساب رقم ${i + 1} غير صالح أو بدون اسم.`);
    }
    if (a.category !== undefined && (typeof a.category !== "string" || !isValidCategory(a.category))) {
      throw new SqliteValidationError(`تصنيف الحساب «${a.name}» غير صالح.`);
    }
    if (a.openingBalance !== undefined && (typeof a.openingBalance !== "number" || !Number.isFinite(a.openingBalance) || a.openingBalance < 0)) {
      throw new SqliteValidationError(`الرصيد الافتتاحي للحساب «${a.name}» غير صالح.`);
    }
    if (typeof a.id === "string" && a.id.trim()) accIds.add(a.id.trim());
  }

  const invIds = new Set<string>();
  for (let i = 0; i < inventoryIn.length; i += 1) {
    const item = inventoryIn[i];
    if (!isPlainObject(item) || typeof item.name !== "string" || !item.name.trim()) {
      throw new SqliteValidationError(`الصنف رقم ${i + 1} غير صالح أو بدون اسم.`);
    }
    if (item.warehouseId !== undefined && typeof item.warehouseId === "string" && item.warehouseId.trim()) {
      if (warehousesIn.length > 0 && whIds.size > 0 && !whIds.has(item.warehouseId.trim())) {
        throw new SqliteValidationError(`الصنف «${item.name}» يشير إلى مخزن غير موجود (${item.warehouseId}).`);
      }
    }
    if (typeof item.id === "string" && item.id.trim()) invIds.add(item.id.trim());
  }

  for (let i = 0; i < ledgerIn.length; i += 1) {
    const e = ledgerIn[i];
    if (!isPlainObject(e) || typeof e.amount !== "number" || !Number.isFinite(e.amount) || e.amount < 0) {
      throw new SqliteValidationError(`القيد رقم ${i + 1} غير صالح: المبلغ مطلوب ويجب أن يكون رقمًا صحيحًا.`);
    }
    if (e.kind !== undefined && (typeof e.kind !== "string" || !isValidLedgerKind(e.kind))) {
      throw new SqliteValidationError(`نوع القيد رقم ${i + 1} غير صالح.`);
    }
    if (e.direction !== undefined && e.direction !== "debit" && e.direction !== "credit") {
      throw new SqliteValidationError(`اتجاه القيد رقم ${i + 1} غير صالح.`);
    }
    if (e.accountId !== undefined && typeof e.accountId === "string" && e.accountId.trim()) {
      if (accountsIn.length > 0 && accIds.size > 0 && !accIds.has(e.accountId.trim())) {
        throw new SqliteValidationError(`القيد رقم ${e.entryNumber ?? i + 1} يشير إلى حساب غير موجود (${e.accountId}).`);
      }
    }
    if (e.counterpartAccountId !== undefined && typeof e.counterpartAccountId === "string" && e.counterpartAccountId.trim()) {
      if (accIds.size > 0 && !accIds.has(e.counterpartAccountId.trim())) {
        throw new SqliteValidationError(`القيد رقم ${e.entryNumber ?? i + 1} يشير إلى حساب مقابل غير موجود (${e.counterpartAccountId}).`);
      }
    }
    if (e.warehouseId !== undefined && typeof e.warehouseId === "string" && e.warehouseId.trim()) {
      if (whIds.size > 0 && !whIds.has(e.warehouseId.trim())) {
        throw new SqliteValidationError(`القيد رقم ${e.entryNumber ?? i + 1} يشير إلى مخزن غير موجود (${e.warehouseId}).`);
      }
    }
    if (e.lines !== undefined) {
      if (!Array.isArray(e.lines)) {
        throw new SqliteValidationError(`بنود القيد رقم ${e.entryNumber ?? i + 1} يجب أن تكون مصفوفة.`);
      }
      for (let li = 0; li < e.lines.length; li += 1) {
        const line = e.lines[li];
        if (!isPlainObject(line) || typeof line.itemName !== "string") {
          throw new SqliteValidationError(`السطر رقم ${li + 1} في القيد ${e.entryNumber ?? i + 1} غير صالح.`);
        }
        if (
          typeof line.quantity !== "number" ||
          !Number.isFinite(line.quantity) ||
          line.quantity < 0 ||
          typeof line.price !== "number" ||
          !Number.isFinite(line.price) ||
          line.price < 0
        ) {
          throw new SqliteValidationError(`قيم الكمية أو السعر في السطر ${li + 1} من القيد ${e.entryNumber ?? i + 1} غير صالحة.`);
        }
        if (typeof line.inventoryItemId === "string" && line.inventoryItemId.trim() && invIds.size > 0) {
          if (!invIds.has(line.inventoryItemId.trim())) {
            throw new SqliteValidationError(`السطر «${line.itemName}» يشير إلى صنف غير موجود (${line.inventoryItemId}).`);
          }
        }
        if (typeof line.warehouseId === "string" && line.warehouseId.trim() && whIds.size > 0) {
          if (!whIds.has(line.warehouseId.trim())) {
            throw new SqliteValidationError(`السطر «${line.itemName}» يشير إلى مخزن غير موجود (${line.warehouseId}).`);
          }
        }
      }
    }
    if (
      formatRaw === "nasqo-unified-sqlite-export-v2" &&
      typeof e.lineCount === "number" &&
      e.lineCount > 0 &&
      (!Array.isArray(e.lines) || e.lines.length !== e.lineCount)
    ) {
      throw new SqliteValidationError(`القيد رقم ${e.entryNumber ?? i + 1} يدّعي وجود ${e.lineCount} سطرًا لكن سطوره ناقصة.`);
    }
  }

  for (let i = 0; i < transfersIn.length; i += 1) {
    const tx = transfersIn[i];
    if (!isPlainObject(tx)) {
      throw new SqliteValidationError(`تحويل المخزون رقم ${i + 1} غير صالح.`);
    }
    if (tx.lines !== undefined && !Array.isArray(tx.lines)) {
      throw new SqliteValidationError(`سطور تحويل المخزون رقم ${i + 1} غير صالحة.`);
    }
  }

  for (let i = 0; i < offersIn.length; i += 1) {
    const off = offersIn[i];
    if (!isPlainObject(off)) {
      throw new SqliteValidationError(`عرض السعر رقم ${i + 1} غير صالح.`);
    }
    if (off.lines !== undefined && !Array.isArray(off.lines)) {
      throw new SqliteValidationError(`سطور عرض السعر رقم ${i + 1} غير صالحة.`);
    }
  }
}

function validateLegacyBackupMoney(payload: Record<string, unknown>): void {
  const rows = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.filter(isPlainObject) : [];
  const fields = (row: Record<string, unknown>, amounts: string[], quantities: string[] = []) => {
    for (const [keys, decimals] of [[amounts, 2], [quantities, 4]] as const) {
      for (const key of keys) {
        const value = row[key];
        if (value == null) continue;
        const message = `قيمة مالية غير صالحة في النسخة (${key})؛ لم تتغير البيانات.`;
        if (typeof value !== "number" || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new SqliteValidationError(message);
        financialField(value, message, decimals);
      }
    }
  };
  for (const row of rows(payload.accounts)) fields(row, ["creditLimit", "openingBalance"]);
  for (const row of rows(payload.inventory)) {
    if (row.legacyStockPending) {
      throw new SqliteValidationError("تتطلب أرصدة المشتريات المنفصلة نسخة كاملة بجداولها وقيودها.");
    }
    catalogPurchasePriceMinor(row.defaultPurchasePrice);
    fields(row, ["avgCost", "sellingPrice", "sprice2", "sprice3"], ["quantity", "minThreshold", "count2", "count3"]);
  }
  for (const row of rows(payload.currencies)) {
    for (const key of ["ratePrimary", "rateSecondary"]) {
      if (row[key] !== undefined) assertBackupExchangeRate(row[key], key);
    }
  }
  for (const row of rows(payload.ledger)) {
    if (row.exchangeRate !== undefined) assertBackupExchangeRate(row.exchangeRate, "exchangeRate", row.sourceOrigin);
    fields(row, ["amount", "rawDain", "rawMadin", "discount", "taxAmount", "paidAmount"], ["bonus"]);
    for (const line of rows(row.lines)) fields(line, ["total", "discount"], ["price", "quantity", "bonus"]);
  }
  for (const row of rows(payload.stockTransfers)) for (const line of rows(row.lines)) fields(line, [], ["quantity"]);
  for (const row of rows(payload.priceOffers)) {
    fields(row, ["dain", "madin", "discount"], ["bonus"]);
    for (const line of rows(row.lines)) fields(line, ["total"], ["price", "quantity"]);
  }
}

export function restoreUnifiedJsonBundle(
  db: DatabaseSync,
  workspaceId: string,
  payload: unknown,
): {
  accountGroups: number;
  accounts: number;
  warehouses: number;
  inventory: number;
  ledger: number;
  invoiceLines: number;
  stockTransfers: number;
  priceOffers: number;
} {
  validateUnifiedJsonBundle(payload);
  if (payload.sqliteSnapshot !== undefined) return restoreWorkspaceSnapshot(db, workspaceId, payload.sqliteSnapshot);
  validateLegacyBackupMoney(payload);

  const now = nowIso();
  const wsIn = (isPlainObject(payload.workspace) ? payload.workspace : {}) as Partial<WorkspaceSettings> & { baseCurrency?: string };
  const currenciesIn = Array.isArray(payload.currencies) ? (payload.currencies as Record<string, unknown>[]) : [];
  const groupsIn = Array.isArray(payload.accountGroups) ? (payload.accountGroups as Partial<AccountGroupRecord>[]) : [];
  const cashboxesIn = Array.isArray(payload.cashboxes) ? (payload.cashboxes as Partial<CashboxRecord>[]) : [];
  const warehousesIn = Array.isArray(payload.warehouses) ? (payload.warehouses as Partial<WarehouseRecord>[]) : [];
  const accountsIn = Array.isArray(payload.accounts) ? (payload.accounts as Partial<AccountRecord>[]) : [];
  const inventoryIn = Array.isArray(payload.inventory) ? (payload.inventory as (Partial<InventoryItemRecord> & { expiryDate?: string; hasExpiry?: boolean; currencyCode?: string; bstate?: number })[]) : [];
  const ledgerIn = Array.isArray(payload.ledger) ? (payload.ledger as (Partial<LedgerEntryRecord> & { bonus?: number; bstate?: number; sender?: string; receiver?: string; companyName?: string; legacyId?: number })[]) : [];
  const transfersIn = Array.isArray(payload.stockTransfers) ? (payload.stockTransfers as Record<string, unknown>[]) : [];
  const offersIn = Array.isArray(payload.priceOffers) ? (payload.priceOffers as Record<string, unknown>[]) : [];
  const erpIn = isPlainObject(payload.erpData) ? (payload.erpData as Partial<ErpWorkspaceData>) : undefined;

  return withTransaction(db, () => {
    // A collection-only archive has no authoritative settings manifest.
    // Restoring older data must not silently reopen a closed financial period.
    const prior = db.prepare("SELECT closed_until_date, business_profile_json FROM workspaces WHERE id = ?").get(workspaceId);
    const existingLock = validatedFiscalCutoff(prior?.closed_until_date);
    const incomingLock = validatedFiscalCutoff(wsIn.closedUntilDate);
    const cutoff = existingLock && (!incomingLock || existingLock > incomingLock) ? existingLock : incomingLock;
    const profile = wsIn.businessProfile == null
      ? workspaceProfile(prior?.business_profile_json)
      : workspaceProfile(JSON.stringify(wsIn.businessProfile));
    db.prepare("DELETE FROM workspaces WHERE id = ?").run(workspaceId);

    const rawCompanyName = String(wsIn.companyName || "نسقو برو").trim() || "نسقو برو";
    const companyName = rawCompanyName === "نسقو برو ERP" ? "نسقو برو" : rawCompanyName;
    const defaultCurrency = String(wsIn.defaultCurrency || wsIn.baseCurrency || "ريال").trim() || "ريال";
    db.prepare(
      `INSERT INTO workspaces (id, owner_id, company_name, default_currency, whatsapp_provider, whatsapp_instant_enabled, whatsapp_phone, closed_until_date, business_profile_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      workspaceId,
      workspaceId,
      companyName,
      defaultCurrency,
      String(wsIn.whatsappProvider || "nasqo"),
      wsIn.whatsappInstantEnabled ? 1 : 0,
      String(wsIn.whatsappPhone || ""),
      cutoff,
      profile ? JSON.stringify(profile) : null,
      now,
      now,
    );

    const insCurrency = db.prepare(
      `INSERT INTO currencies (workspace_id, code, name, symbol, rate_primary, rate_secondary, name_secondary, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    if (currenciesIn.length > 0) {
      for (const cur of currenciesIn) {
        insCurrency.run(
          workspaceId,
          String(cur.code || defaultCurrency),
          String(cur.name || cur.code || defaultCurrency),
          String(cur.symbol ?? ""),
          Number(cur.ratePrimary ?? 1),
          Number(cur.rateSecondary ?? 1),
          String(cur.nameSecondary ?? ""),
          cur.legacyId !== undefined && cur.legacyId !== null ? Number(cur.legacyId) : null,
        );
      }
    } else {
      insCurrency.run(workspaceId, defaultCurrency, defaultCurrency, "ر.ي", 1, 1, "", null);
    }

    const groupIdMap = new Map<number, number>();
    const groupByCat = new Map<AccountCategory, number>();
    const insGroup = db.prepare(
      `INSERT INTO account_groups (workspace_id, name, category, currency_code, has_bill, is_employee, sort_order, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let groupsCount = 0;
    for (let i = 0; i < groupsIn.length; i += 1) {
      const g = groupsIn[i];
      if (!g || !String(g.name || "").trim()) continue;
      const cat = (g.category || "shop") as AccountCategory;
      const res = insGroup.run(
        workspaceId,
        String(g.name).trim(),
        cat,
        String(g.currencyCode || defaultCurrency),
        g.hasBill ? 1 : 0,
        g.isEmployee ? 1 : 0,
        Number(g.sortOrder ?? i + 1),
        g.legacyId ?? g.id ?? i + 1,
      );
      const newId = Number(res.lastInsertRowid);
      if (typeof g.id === "number") groupIdMap.set(g.id, newId);
      if (!groupByCat.has(cat)) groupByCat.set(cat, newId);
      groupsCount += 1;
    }

    if (groupsCount === 0 && accountsIn.length > 0) {
      const catLabels: Record<AccountCategory, string> = {
        sales: "المبيعات",
        purchases: "المشتريات",
        clients: "العملاء",
        employees: "الموظفين",
        transfers: "الحوالات",
        shop: "المحل",
      };
      const seenCats = new Set<AccountCategory>();
      let idx = 1;
      for (const a of accountsIn) {
        const cat = (a.category || "shop") as AccountCategory;
        if (seenCats.has(cat)) continue;
        seenCats.add(cat);
        const res = insGroup.run(workspaceId, catLabels[cat] ?? "حسابات", cat, defaultCurrency, 0, cat === "employees" ? 1 : 0, idx, idx);
        groupByCat.set(cat, Number(res.lastInsertRowid));
        groupsCount += 1;
        idx += 1;
      }
    }

    const cashboxMap = new Map<number, number>();
    const insCb = db.prepare(
      `INSERT INTO cashboxes (workspace_id, name, details, state, currency_code, box_type, sort_order, legacy_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (let i = 0; i < cashboxesIn.length; i += 1) {
      const cb = cashboxesIn[i];
      if (!cb || !String(cb.name || "").trim()) continue;
      const state = cb.state !== undefined ? Number(cb.state) : cb.isActive === false ? 0 : 1;
      const res = insCb.run(
        workspaceId,
        String(cb.name).trim(),
        String(cb.details || ""),
        state,
        String(cb.currencyCode || defaultCurrency),
        Number(cb.boxType ?? 1),
        Number(cb.sortOrder ?? i),
        cb.legacyId ?? cb.id ?? i + 1,
      );
      if (typeof cb.id === "number") cashboxMap.set(cb.id, Number(res.lastInsertRowid));
    }

    const whMap = new Map<string, string>();
    const insWh = db.prepare(
      `INSERT INTO warehouses (id, workspace_id, code_number, name, details, is_default, state, legacy_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    );
    let whCount = 0;
    for (let i = 0; i < warehousesIn.length; i += 1) {
      const w = warehousesIn[i];
      if (!w || !String(w.name || "").trim()) continue;
      const clean = sanitizeWarehousePayload({ ...w, name: String(w.name), ownerId: workspaceId });
      const wid = w.id && !String(w.id).includes("/") ? String(w.id) : makeId("wh");
      insWh.run(wid, workspaceId, clean.codeNumber || i + 1, clean.name, clean.details, clean.isDefault ? 1 : 0, clean.legacyRef ?? null, now, now);
      if (w.id) whMap.set(String(w.id), wid);
      whCount += 1;
    }

    const isArchiveUnknownCurrency = (val: unknown): boolean => {
      if (typeof val !== "string") return false;
      const clean = val.trim();
      return clean === "عملة غير معرّفة" || clean.startsWith("عملة غير معرّفة ");
    };

    const accMap = new Map<string, { id: string; name: string; currencyKnown: boolean }>();
    const insAcc = db.prepare(
      `INSERT INTO accounts (
         id, workspace_id, group_id, code_number, name, category, phone, credit_limit, currency,
         is_cash_account, account_image, sort_order, settlement, document_number_required,
         message_method, send_mode, note, opening_balance, opening_direction, legacy_ref, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let accCount = 0;
    for (const a of accountsIn) {
      if (!a || !String(a.name || "").trim()) continue;
      const clean = sanitizeAccountPayload({ ...a, name: String(a.name), ownerId: workspaceId });
      const aid = a.id && !String(a.id).includes("/") ? String(a.id) : makeId("acc");
      const mappedGroupId =
        (typeof a.groupId === "number" ? groupIdMap.get(a.groupId) : undefined) ??
        groupByCat.get(clean.category) ??
        null;
      const explicitNullOrBlank = "currency" in a && (a.currency == null || String(a.currency).trim() === "");
      const accountCurrency = explicitNullOrBlank
        ? "عملة غير معرّفة"
        : isArchiveUnknownCurrency(a.currency)
          ? String(a.currency).trim().slice(0, 64)
          : clean.currency;
      const accountCurrencyKnown = !isArchiveUnknownCurrency(accountCurrency);
      insAcc.run(
        aid, workspaceId, mappedGroupId, clean.codeNumber, clean.name, clean.category, clean.phone, clean.creditLimit,
        accountCurrency, clean.isCashAccount ? 1 : 0, clean.accountImage, clean.sortOrder, clean.settlement ? 1 : 0,
        clean.documentNumberRequired ? 1 : 0, clean.messageMethod, clean.sendMode, clean.note, clean.openingBalance,
        clean.openingDirection, clean.legacyRef ?? null, now, now,
      );
      if (a.id) accMap.set(String(a.id), { id: aid, name: clean.name, currencyKnown: accountCurrencyKnown });
      accCount += 1;
    }

    const invMap = new Map<string, string>();
    const firstWhId = [...whMap.values()][0] || "";
    const insInv = db.prepare(
      `INSERT INTO inventory_items (
         id, workspace_id, warehouse_id, name, classification, unit, quantity, avg_cost, selling_price, min_threshold, sku,
         unit2, count2, sprice2, unit3, count3, sprice3, default_unit, expiry_date, has_expiry, currency_code,
         bstate, quantity_unverified, legacy_id, legacy_ref, created_at, updated_at, default_purchase_price_minor
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let invCount = 0;
    const pendingCatalogLinks: Array<{ childId: string; oldSourceId: string }> = [];
    for (const item of inventoryIn) {
      if (!item || !String(item.name || "").trim()) continue;
      const mappedWh = item.warehouseId ? (whMap.get(String(item.warehouseId)) ?? null) : null;
      const clean = sanitizeInventoryPayload({ ...item, name: String(item.name), warehouseId: mappedWh ?? "", ownerId: workspaceId });
      if (!mappedWh && (clean.quantity !== 0 || clean.avgCost !== 0)) continue;
      const iid = item.id && !String(item.id).includes("/") ? String(item.id) : makeId("inv");
      insInv.run(
        iid, workspaceId, mappedWh, clean.name, clean.classification ?? null, clean.unit, clean.quantity, clean.avgCost,
        clean.sellingPrice ?? null, clean.minThreshold, clean.sku ?? "",
        String(item.unit2 ?? ""), item.count2 ?? null, item.sprice2 ?? null,
        String(item.unit3 ?? ""), item.count3 ?? null, item.sprice3 ?? null,
        Number(item.defaultUnit ?? 1), item.expiryDate ? String(item.expiryDate) : null, item.hasExpiry ? 1 : 0,
        String(item.currencyCode || defaultCurrency), Number(item.bstate ?? 1),
        clean.quantityUnverified ? 1 : 0, item.legacyId ?? null, clean.legacyRef ?? null, now, now, catalogPurchasePriceMinor(item.defaultPurchasePrice),
      );
      if (item.id) invMap.set(String(item.id), iid);
      if (item.catalogSourceItemId) {
        pendingCatalogLinks.push({ childId: iid, oldSourceId: String(item.catalogSourceItemId) });
      }
      invCount += 1;
    }
    for (const link of pendingCatalogLinks) {
      const mappedSource = invMap.get(link.oldSourceId);
      if (mappedSource && mappedSource !== link.childId) {
        db.prepare("UPDATE inventory_items SET catalog_source_item_id = ? WHERE workspace_id = ? AND id = ?")
          .run(mappedSource, workspaceId, link.childId);
      }
    }

    const insEnt = db.prepare(
      `INSERT INTO ledger_entries (
         id, workspace_id, account_id, account_name, counterpart_account_id, counterpart_account_name, cashbox_id,
         kind, type_label, payment, direction, amount, raw_dain, raw_madin, settled_on_receipt, currency, exchange_rate,
         legacy_currency_id, source_exchange_rate,
         details, document_number, warehouse_id, warehouse_name, invoice_content, entry_number, deleted, entry_date,
         due_date, expense_category, delivery_days, sender, receiver, company_name, discount, tax_amount, bonus,
         doc_type, bstate, source_origin, posting_status, created_at_ms, legacy_id, legacy_ref
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insLine = db.prepare(
      `INSERT INTO invoice_lines (
         workspace_id, entry_id, line_kind, inventory_item_id, warehouse_id, item_name,
         price, quantity, total, discount, bonus, unit, unit_num, details, expiry_date, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let ledgerCount = 0;
    let invoiceLinesCount = 0;
    for (const e of ledgerIn) {
      if (!e || typeof e.amount !== "number") continue;
      const accRef = (e.accountId && accMap.get(String(e.accountId))) || [...accMap.values()][0];
      if (!accRef) continue;
      const counterpartRef = e.counterpartAccountId ? accMap.get(String(e.counterpartAccountId)) : undefined;
      const clean = sanitizeLedgerPayload({
        ...e,
        accountId: accRef.id,
        accountName: e.accountName || accRef.name,
        counterpartAccountId: counterpartRef?.id ?? e.counterpartAccountId ?? "",
        counterpartAccountName: counterpartRef?.name ?? e.counterpartAccountName ?? "",
        ownerId: workspaceId,
      });
      const eid = e.id && !String(e.id).includes("/") ? String(e.id) : makeId("ent");
      const mappedCb = typeof e.cashboxId === "number" ? (cashboxMap.get(e.cashboxId) ?? null) : null;
      const mappedWh = (clean.warehouseId && whMap.get(clean.warehouseId)) || clean.warehouseId || firstWhId;
      // Archive labels (both "عملة غير معرّفة" and parameterized numeric IDs) can
      // exceed 32 characters and must stay unposted outside posted balances.
      const explicitNullOrBlank = "currency" in e && (e.currency == null || String(e.currency).trim() === "");
      const currency = explicitNullOrBlank
        ? "عملة غير معرّفة"
        : isArchiveUnknownCurrency(e.currency)
          ? String(e.currency).trim().slice(0, 64)
          : clean.currency;
      const entryCurrencyKnown = !isArchiveUnknownCurrency(currency) && accRef.currencyKnown;
      const status =
        e.postingStatus === "draft"
          ? "draft"
          : e.postingStatus === "historical_unposted" || !entryCurrencyKnown
            ? "historical_unposted"
            : e.postingStatus === "reversed"
              ? "reversed"
              : "posted";
      insEnt.run(
        eid, workspaceId, clean.accountId, clean.accountName, clean.counterpartAccountId, clean.counterpartAccountName, mappedCb,
        clean.kind, clean.typeLabel, clean.payment, clean.direction, clean.amount, e.rawDain ?? null, e.rawMadin ?? null,
        // Collection backups may omit FX. Every supplied rate has passed restore validation.
        e.settledOnReceipt ? 1 : 0, currency, e.exchangeRate ?? 1, e.legacyCurrencyId ?? null, e.sourceExchangeRate ?? null, clean.details, clean.documentNumber, mappedWh,
        clean.warehouseName, clean.invoiceContent, clean.entryNumber, clean.deleted ? 1 : 0, clean.entryDate,
        clean.dueDate ?? null, clean.expenseCategory ?? null, clean.deliveryDays ?? null,
        String(e.sender ?? ""), String(e.receiver ?? ""), String(e.companyName ?? ""),
        Number(e.discount ?? 0), Number(e.taxAmount ?? 0), Number(e.bonus ?? 0),
        e.docType ?? null, e.bstate ?? null, String(e.sourceOrigin || "native"),
        status,
        Number(e.createdAtMs || Date.now()), e.legacyId ?? null, clean.legacyRef ?? null,
      );
      if (Array.isArray(e.lines)) {
        for (const l of e.lines) {
          const mappedItem = l.inventoryItemId ? (invMap.get(String(l.inventoryItemId)) ?? null) : null;
          const mappedLineWh = (l.warehouseId && whMap.get(String(l.warehouseId))) || mappedWh || null;
          const lineKind = l.lineKind === "free" ? "free" : mappedItem ? "item" : "free";
          const unitNum = l.unitNum === 2 || l.unitNum === 3 ? l.unitNum : 1;
          insLine.run(
            workspaceId, eid, lineKind, mappedItem, mappedLineWh, l.itemName,
            Number(l.price || 0), Number(l.quantity || 0), Number(l.total || 0), Number(l.discount || 0),
            Number(l.bonus || 0), l.unit || "حبة", unitNum, l.details ?? "",
            String(l.expiryDate ?? ""), l.legacyId ?? null,
          );
          invoiceLinesCount += 1;
        }
      }
      ledgerCount += 1;
    }

    const insTx = db.prepare(
      `INSERT INTO stock_transfers (
         workspace_id, from_warehouse_id, to_warehouse_id, raw_from_store_id, raw_to_store_id,
         details, transfer_date, transfer_type, user_legacy_id, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insTxLine = db.prepare(
      `INSERT INTO stock_transfer_lines (
         workspace_id, transfer_id, inventory_item_id, raw_prod_id, quantity, unit, unit_num, details, expiry_date, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let stockTransfersCount = 0;
    for (const tx of transfersIn) {
      const fromWh = tx.fromWarehouseId ? (whMap.get(String(tx.fromWarehouseId)) ?? null) : null;
      const toWh = tx.toWarehouseId ? (whMap.get(String(tx.toWarehouseId)) ?? null) : null;
      const txRes = insTx.run(
        workspaceId,
        fromWh,
        toWh,
        tx.rawFromStoreId !== undefined && tx.rawFromStoreId !== null ? Number(tx.rawFromStoreId) : null,
        tx.rawToStoreId !== undefined && tx.rawToStoreId !== null ? Number(tx.rawToStoreId) : null,
        String(tx.details ?? ""),
        String(tx.transferDate ?? ""),
        Number(tx.transferType ?? 1),
        tx.userLegacyId !== undefined && tx.userLegacyId !== null ? Number(tx.userLegacyId) : null,
        tx.legacyId !== undefined && tx.legacyId !== null ? Number(tx.legacyId) : null,
      );
      const txId = Number(txRes.lastInsertRowid);
      if (Array.isArray(tx.lines)) {
        for (const l of tx.lines as Record<string, unknown>[]) {
          const itemId = l.inventoryItemId ? (invMap.get(String(l.inventoryItemId)) ?? null) : null;
          insTxLine.run(
            workspaceId,
            txId,
            itemId,
            l.rawProdId !== undefined && l.rawProdId !== null ? Number(l.rawProdId) : null,
            Number(l.quantity ?? 0),
            String(l.unit ?? "حبة"),
            Number(l.unitNum ?? 1),
            String(l.details ?? ""),
            String(l.expiryDate ?? ""),
            l.legacyId !== undefined && l.legacyId !== null ? Number(l.legacyId) : null,
          );
        }
      }
      stockTransfersCount += 1;
    }

    const insOffer = db.prepare(
      `INSERT INTO price_offers (
         workspace_id, account_id, raw_acc_id, name, offer_type, dain, madin, currency, offer_date, details, bonus, discount, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insOfferLine = db.prepare(
      `INSERT INTO price_offer_lines (
         workspace_id, offer_id, line_kind, inventory_item_id, raw_prod_id, price, quantity, total, unit, unit_num, details, legacy_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let priceOffersCount = 0;
    for (const po of offersIn) {
      const accId = po.accountId ? (accMap.get(String(po.accountId))?.id ?? null) : null;
      const poRes = insOffer.run(
        workspaceId,
        accId,
        po.rawAccId !== undefined && po.rawAccId !== null ? Number(po.rawAccId) : null,
        String(po.name ?? ""),
        Number(po.offerType ?? 1),
        Number(po.dain ?? 0),
        Number(po.madin ?? 0),
        String(po.currency ?? defaultCurrency),
        String(po.offerDate ?? ""),
        String(po.details ?? ""),
        Number(po.bonus ?? 0),
        Number(po.discount ?? 0),
        po.legacyId !== undefined && po.legacyId !== null ? Number(po.legacyId) : null,
      );
      const poId = Number(poRes.lastInsertRowid);
      if (Array.isArray(po.lines)) {
        for (const l of po.lines as Record<string, unknown>[]) {
          const itemId = l.inventoryItemId ? (invMap.get(String(l.inventoryItemId)) ?? null) : null;
          insOfferLine.run(
            workspaceId,
            poId,
            l.lineKind === "free" ? "free" : itemId ? "item" : "free",
            itemId,
            l.rawProdId !== undefined && l.rawProdId !== null ? Number(l.rawProdId) : null,
            Number(l.price ?? 0),
            Number(l.quantity ?? 0),
            Number(l.total ?? 0),
            String(l.unit ?? "حبة"),
            Number(l.unitNum ?? 1),
            String(l.details ?? ""),
            l.legacyId !== undefined && l.legacyId !== null ? Number(l.legacyId) : null,
          );
        }
      }
      priceOffersCount += 1;
    }

    const empty = createEmptyErpData();
    saveErpDataRows(db, workspaceId, {
      ...empty,
      ...(erpIn ?? {}),
      employees: Array.isArray(erpIn?.employees) ? erpIn.employees : [],
      leaveRequests: Array.isArray(erpIn?.leaveRequests) ? erpIn.leaveRequests : [],
      deals: Array.isArray(erpIn?.deals) ? erpIn.deals : [],
      purchaseOrders: Array.isArray(erpIn?.purchaseOrders) ? erpIn.purchaseOrders : [],
      boms: Array.isArray(erpIn?.boms) ? erpIn.boms : [],
      productionOrders: Array.isArray(erpIn?.productionOrders) ? erpIn.productionOrders : [],
      costCenters: Array.isArray(erpIn?.costCenters) ? erpIn.costCenters : [],
    });

    if (wsIn.referenceDefaults) {
      const r=wsIn.referenceDefaults;
      validateReferenceDefaultsShape(r);
      const mapBoxes=(values:Record<string,number>, remap:(id:string)=>string|undefined) => Object.fromEntries(Object.entries(values).flatMap(([id,b]) => {
        const key=remap(id), box=cashboxMap.get(b); return key && box ? [[key,box]] : [];
      }));
      saveWorkspaceSettingsRow(db,workspaceId,{referenceDefaults:{
        warehouseId: whMap.get(r.warehouseId) ?? '', accountId: accMap.get(r.accountId)?.id ?? '',
        systemCashboxes: mapBoxes(r.systemCashboxes,id=>id),
        accountCashboxes: mapBoxes(r.accountCashboxes,id=>accMap.get(id)?.id),
        groupCashboxes: mapBoxes(r.groupCashboxes,id=>{const g=groupIdMap.get(Number(id));return g===undefined?undefined:String(g);}),
      }});
    }
    if (wsIn.businessProfile) {
      validateBusinessProfile(wsIn.businessProfile);
      db.prepare('UPDATE workspaces SET business_profile_json=? WHERE id=?').run(JSON.stringify(wsIn.businessProfile), workspaceId);
    }
    if (wsIn.userPreferences) {
      const p=wsIn.userPreferences;
      validateUserPreferences(p);
      if ((p.defaultWarehouseId && !whMap.has(p.defaultWarehouseId)) ||
          (p.defaultCashboxId !== null && !cashboxMap.has(p.defaultCashboxId))) {
        throw new SqliteValidationError("مراجع التفضيلات لا تطابق سجلات النسخة؛ لم تتغير بيانات العمل.");
      }
      saveWorkspaceSettingsRow(db,workspaceId,{userPreferences:{...p,defaultWarehouseId:whMap.get(p.defaultWarehouseId)??'',
        defaultCashboxId:p.defaultCashboxId===null?null:cashboxMap.get(p.defaultCashboxId)??null}});
    }
    if (wsIn.cashierSettings) {
      const c = wsIn.cashierSettings;
      if (!Array.isArray(c.quickItemIds)) throw new SqliteValidationError("أصناف الكاشير في النسخة غير صالحة.");
      saveWorkspaceSettingsRow(db, workspaceId, { cashierSettings: { ...c,
        warehouseId: c.warehouseId ? whMap.get(c.warehouseId) ?? "" : "",
        accountId: c.accountId ? accMap.get(c.accountId)?.id ?? "" : "",
        cashboxId: c.cashboxId === null ? null : cashboxMap.get(c.cashboxId) ?? null,
        quickItemIds: c.quickItemIds.map(id => invMap.get(id)).filter((id): id is string => Boolean(id)),
      } });
    }

    writeAudit(db, workspaceId, workspaceId, "restore_json", "bundle", "restore", {
      groupsCount,
      accCount,
      whCount,
      invCount,
      ledgerCount,
      invoiceLinesCount,
      stockTransfersCount,
      priceOffersCount,
    });

    return {
      accountGroups: groupsCount,
      accounts: accCount,
      warehouses: whCount,
      inventory: invCount,
      ledger: ledgerCount,
      invoiceLines: invoiceLinesCount,
      stockTransfers: stockTransfersCount,
      priceOffers: priceOffersCount,
    };
  });
}
