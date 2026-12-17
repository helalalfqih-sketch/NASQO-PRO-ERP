import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as sql from "../server/sqliteDb.ts";
import { saveCashboxRecord } from "../server/masterCrud.ts";
import { assertMasterOnlyItemCandidate } from "../src/utils/catalogEntryContract.ts";
import { saveErpRecords } from "../server/erpRecords.ts";
import {
  canCreateQuickEntity,
  MAX_QUICK_CREATE_DEPTH,
  QUICK_CREATE_FIELD_REGISTRY,
} from "../src/utils/quickCreateRegistry.ts";
import { validateErpRecord } from "../src/erpRecordRules.ts";

test("QUICK_CREATE_FIELD_REGISTRY covers all ERP modules with valid classifications and zero gaps", () => {
  assert.ok(QUICK_CREATE_FIELD_REGISTRY.length >= 45, "Expected full-system registry coverage");

  const validClasses = new Set(["EXISTING", "ELIGIBLE", "RESTRICTED", "UNSUPPORTED", "NOT_APPLICABLE"]);
  const seenIds = new Set<string>();
  const modulesCovered = new Set<string>();

  for (const entry of QUICK_CREATE_FIELD_REGISTRY) {
    assert.ok(!seenIds.has(entry.id), `Duplicate registry id: ${entry.id}`);
    seenIds.add(entry.id);
    assert.ok(validClasses.has(entry.classification), `Invalid classification for ${entry.id}`);
    assert.ok(entry.module.trim().length > 0);
    assert.ok(entry.screen.trim().length > 0);
    assert.ok(entry.sourceFile.trim().length > 0);
    assert.ok(entry.serviceContract.trim().length > 0);
    modulesCovered.add(entry.module);
    if (entry.classification === "EXISTING" || entry.classification === "ELIGIBLE") {
      assert.ok(entry.entityKind, `Active/eligible entry ${entry.id} must specify entityKind`);
    }
    if (entry.classification === "RESTRICTED" || entry.classification === "NOT_APPLICABLE") {
      assert.ok(entry.restrictionReason, `Restricted/N-A entry ${entry.id} must explain reason`);
    }
  }

  for (const requiredModule of [
    "invoices",
    "returns",
    "vouchers",
    "expenses",
    "journal",
    "currency-exchange",
    "transfers",
    "accounts",
    "opening-balances",
    "cashboxes",
    "inventory",
    "inventory-reports",
    "settings",
    "pos-settings",
    "pos",
    "crm",
    "hr",
    "procurement",
    "manufacturing",
    "smartpro-archive",
  ]) {
    assert.ok(modulesCovered.has(requiredModule), `Missing required ERP module in registry: ${requiredModule}`);
  }
});

test("QuickCreatePermissionGuard prevents unauthorized writes, locks, recursion loops, and depth overflow", () => {
  // Read-only session blocked
  assert.equal(
    canCreateQuickEntity({ entityKind: "account", canWrite: false }).allowed,
    false,
  );
  // Locked document blocked
  assert.equal(
    canCreateQuickEntity({ entityKind: "warehouse", isLocked: true }).allowed,
    false,
  );
  // Self-recursion blocked (e.g. currency -> currency)
  assert.equal(
    canCreateQuickEntity({ entityKind: "currency", activeStack: ["invoice", "currency"] as never }).allowed,
    false,
  );
  // Legitimate nested chain permitted (e.g. accountGroup -> currency)
  assert.equal(
    canCreateQuickEntity({ entityKind: "currency", activeStack: ["accountGroup"] }).allowed,
    true,
  );
  // Stack depth overflow blocked
  assert.equal(
    canCreateQuickEntity({
      entityKind: "currency",
      activeStack: Array(MAX_QUICK_CREATE_DEPTH).fill("warehouse"),
    }).allowed,
    false,
  );
});

test("Web quick-create buttons & wrappers exist across every eligible UI screen and enforce 48px CSS hit targets", () => {
  const prototypeSrc = readFileSync(new URL("../src/Prototype.tsx", import.meta.url), "utf8");
  const transferSrc = readFileSync(new URL("../src/components/TransferModal.tsx", import.meta.url), "utf8");
  const invoiceFormSrc = readFileSync(new URL("../src/components/InvoiceForm.tsx", import.meta.url), "utf8");
  const erpMgrSrc = readFileSync(new URL("../src/components/erp/ErpRecordManager.tsx", import.meta.url), "utf8");
  const erpPosSrc = readFileSync(new URL("../src/components/erp/ErpCrmPosScreen.tsx", import.meta.url), "utf8");
  const cssSrc = readFileSync(new URL("../src/prototype.css", import.meta.url), "utf8");

  for (const testId of [
    "invoice-warehouse-quick-create",
    "invoice-cashbox-quick-create",
    "invoice-currency-quick-create",
    "invoice-item-quick-create",
    "invoice-item-empty-quick-create",
    "simple-entry-from-account-add",
    "simple-entry-to-account-add",
    "simple-entry-currency-quick-create",
    "exchange-from-currency-quick-create",
    "exchange-to-currency-quick-create",
    "exchange-cashbox-quick-create",
    "voucher-cashbox-quick-create",
    "voucher-currency-quick-create",
    "account-compact-currency-quick-create",
    "account-opening-currency-quick-create",
    "catalog-currency-quick-create",
    "inventory-report-warehouse-quick-create",
    "inventory-report-currency-quick-create",
    "defaults-currency-quick-create",
    "defaults-warehouse-quick-create",
    "defaults-box-currency-quick-create",
    "defaults-group-quick-create",
    "cashier-item-quick-create",
    "cashier-warehouse-quick-create",
    "cashier-cashbox-quick-create",
    "cashier-account-quick-create",
    "cashier-currency-quick-create",
  ]) {
    assert.ok(prototypeSrc.includes(testId), `Expected testId ${testId} in src/Prototype.tsx`);
  }

  for (const testId of [
    "transfer-currency-quick-create",
    "transfer-commission-currency-quick-create",
    "transfer-cash-account-quick-create",
    "transfer-cashbox-quick-create",
  ]) {
    assert.ok(transferSrc.includes(testId), `Expected testId ${testId} in TransferModal.tsx`);
  }

  assert.ok(invoiceFormSrc.includes("erp-invoice-warehouse-quick-create"));
  assert.ok(invoiceFormSrc.includes("erp-invoice-item-quick-create"));
  assert.ok(erpPosSrc.includes("pos-customer-quick-create"));
  assert.ok(erpPosSrc.includes("pos-warehouse-quick-create"));
  assert.ok(erpMgrSrc.includes("erp-qc-${collection}-${key}"));
  assert.ok(erpMgrSrc.includes("nested-editor-${nested.collection}"));

  // Verify 48x48px CSS target rules in src/prototype.css
  assert.ok(prototypeSrc.includes("invoice-warehouse-quick-create"));
  assert.match(cssSrc, /\.nasqo-quick-create-btn[\s\S]*min-width:\s*48px;\s*min-height:\s*48px;/);
});

test("src/Prototype.tsx has zero duplicate useKeyboard or duplicate top-level const/let declarations and zero TDZ on anyReferenceOpen", () => {
  const src = readFileSync(new URL("../src/Prototype.tsx", import.meta.url), "utf8");
  const lines = src.split("\n");
  const fns: Array<{ name: string; start: number }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(?:export )?(?:default )?(?:async )?function ([A-Za-z0-9_]+)/);
    if (m) fns.push({ name: m[1], start: i });
  }

  for (let f = 0; f < fns.length; f += 1) {
    const start = fns[f].start;
    const end = f + 1 < fns.length ? fns[f + 1].start - 1 : lines.length - 1;
    const bodyText = lines.slice(start, end + 1).join("\n");
    const kbDecls = bodyText.match(/\bconst\s+keyboard\s*=\s*useKeyboard\s*\(/g) ?? [];
    assert.ok(kbDecls.length <= 1, `Duplicate keyboard declaration in ${fns[f].name}: found ${kbDecls.length}`);

    const decls = new Map<string, number>();
    for (let i = start + 1; i <= end; i += 1) {
      const m = lines[i].match(/^  (const|let) (\[[^\]]+\]|\{[^}]+\}|[A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=/);
      if (!m) continue;
      const lhs = m[2];
      const ids = /^[[\]{]/.test(lhs)
        ? lhs.replace(/^[\[{]|[\]}]$/g, "").split(",").map((s) => s.trim().replace(/^\.\.\./, "").split(":").pop()?.split("=")[0].trim() ?? "").filter(Boolean)
        : [lhs];
      for (const id of ids) {
        if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id)) continue;
        assert.equal(decls.has(id), false, `Duplicate declaration "${id}" in ${fns[f].name} at line ${i + 1} (first at ${decls.get(id)})`);
        decls.set(id, i + 1);
      }
    }
  }

  const anyRefDecl = lines.findIndex((l) => l.includes("const anyReferenceOpen ="));
  const anyRefUse = lines.findIndex((l) => l.includes("!anyReferenceOpen"));
  assert.ok(anyRefDecl >= 0 && anyRefUse > anyRefDecl, "anyReferenceOpen must be declared before first use");
});

test("SQLite quick-create persists all master entities cleanly with ZERO ledger, journal, or stock side effects", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-quick-create-sqlite-"));
  t.after(() => {
    sql.closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  });

  const dbPath = join(dir, "synthetic.sqlite");
  const ws = "qa-quick-create";
  const db = sql.getSqliteDb(dbPath);
  sql.ensureEmptyWorkspace(db, ws);

  const countBefore = {
    ledger: (db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE workspace_id=?").get(ws) as { n: number }).n,
    journal: (db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id=?").get(ws) as { n: number }).n,
  };
  assert.equal(countBefore.ledger, 0);
  assert.equal(countBefore.journal, 0);

  // 1. Quick-create Currency
  const savedCurrency = sql.upsertCurrencyRow(db, ws, {
    name: "درهم",
    symbol: "AED",
    nameSecondary: "فلس",
    ratePrimary: 1.02,
    rateSecondary: 1.02,
  });
  assert.equal(savedCurrency.name, "درهم");

  // 2. Quick-create Account Group referencing Currency
  const savedGroup = sql.upsertAccountGroupRow(db, ws, {
    name: "عملاء الجملة",
    category: "clients",
    currencyCode: "درهم",
  });
  assert.equal(savedGroup.name, "عملاء الجملة");
  assert.equal(savedGroup.currencyCode, "درهم");

  // 3. Quick-create Account referencing Account Group & Currency (zero opening balance)
  const savedAccount = sql.upsertAccountRow(db, ws, {
    name: "شركة النخبة التجارية",
    category: "clients",
    currency: "درهم",
    groupId: savedGroup.id,
    openingBalance: 0,
    openingDirection: "debit",
    isCashAccount: false,
  });
  assert.equal(savedAccount.name, "شركة النخبة التجارية");
  assert.equal(savedAccount.openingBalance, 0);

  // 4. Quick-create Cashbox (automatically provisions dedicated cash posting account if omitted)
  const cashbox = saveCashboxRecord(db, ws, {
    name: "صندوق الدرهم السريع",
    currencyCode: "درهم",
    isActive: true,
  });
  assert.equal(cashbox.name, "صندوق الدرهم السريع");
  assert.equal(cashbox.currencyCode, "درهم");

  // 5. Quick-create Warehouse
  const warehouse = sql.upsertWarehouseRow(db, ws, {
    name: "مستودع الميناء",
    details: "جدة",
    isDefault: false,
    codeNumber: 9,
  });
  assert.equal(warehouse.name, "مستودع الميناء");

  // 6. Quick-create Master-Only Catalog Item (enforcing quantity = 0, avgCost = 0)
  const masterItem = assertMasterOnlyItemCandidate({
    name: "طابعة حرارية X200",
    sku: "00445566",
    unit: "حبة",
    quantity: 0,
    avgCost: 0,
    defaultPurchasePrice: 410.5,
    sellingPrice: 525,
    currencyCode: "درهم",
    warehouseId: warehouse.id,
    catalogOnly: true,
  });
  const createdItem = sql.createInventoryItemRow(db, ws, masterItem);
  assert.equal(createdItem.quantity, 0);
  assert.equal(createdItem.avgCost, 0);
  assert.equal(createdItem.defaultPurchasePrice, 410.5);
  assert.equal(createdItem.sellingPrice, 525);
  assert.equal(createdItem.sku, "00445566");

  // Master-only contract must reject any attempt to smuggle quantity or avgCost > 0
  assert.throws(
    () => assertMasterOnlyItemCandidate({ name: "صنف مرفوض", quantity: 5, avgCost: 0 }),
    /كمية مخزون/,
  );
  assert.throws(
    () => assertMasterOnlyItemCandidate({ name: "صنف مرفوض", quantity: 0, avgCost: 15 }),
    /تكلفة مخزون/,
  );

  // 7. Nested ERP collections: Employee + BOM + Cost Center persisted via saveErpRecords
  const employee = {
    id: "emp_qc_1",
    name: "أحمد القحطاني",
    roleTitle: "محاسب",
    department: "المالية",
    basicSalary: 5000,
    allowances: 500,
    deductions: 0,
    hireDate: "2026-12-16",
    leaveBalanceDays: 21,
    status: "active",
    attendanceToday: "present",
    accountId: savedAccount.id,
  };
  validateErpRecord("employees", employee);

  const rawMaterialCandidate = assertMasterOnlyItemCandidate({
    name: "رأس طباعة حراري",
    sku: "00445567",
    unit: "قطعة",
    quantity: 0,
    avgCost: 0,
    defaultPurchasePrice: 80,
    sellingPrice: 120,
    currencyCode: "درهم",
    warehouseId: warehouse.id,
    catalogOnly: true,
  });
  const createdComponentItem = sql.createInventoryItemRow(db, ws, rawMaterialCandidate);

  const bom = {
    id: "bom_qc_1",
    name: "وصفة تجهيز طابعة",
    finishedItemId: createdItem.id,
    finishedItemName: createdItem.name,
    finishedUnit: createdItem.unit,
    components: [{ inventoryItemId: createdComponentItem.id, itemName: createdComponentItem.name, unit: createdComponentItem.unit, quantityPerUnit: 1 }],
  };
  validateErpRecord("boms", bom);

  // Verify self-referencing BOM is rejected
  assert.throws(
    () =>
      validateErpRecord("boms", {
        ...bom,
        id: "bom_qc_invalid",
        components: [{ inventoryItemId: createdItem.id, itemName: createdItem.name, unit: createdItem.unit, quantityPerUnit: 1 }],
      }),
    /نفسه/,
  );

  const costCenter = {
    id: "cc_qc_1",
    code: "CC-901",
    name: "مركز التجهيز",
    managerName: "أحمد",
    budget: 25000,
    extraPostedSpend: 0,
    linkedCategories: ["مصروفات تشغيلية"],
    status: "active",
  };
  validateErpRecord("costCenters", costCenter);

  saveErpRecords(db, ws, [
    { collection: "employees", operation: "create", record: employee, expectedRevision: 0 },
    { collection: "boms", operation: "create", record: bom, expectedRevision: 0 },
    { collection: "costCenters", operation: "create", record: costCenter, expectedRevision: 0 },
  ]);

  // Verify persisted records read back from SQLite
  const empRows = sql.loadErpDataRows(db, ws);
  assert.ok(empRows.employees.some((e) => e.id === "emp_qc_1" && e.accountId === savedAccount.id));
  assert.ok(empRows.boms.some((b) => b.id === "bom_qc_1" && b.finishedItemId === createdItem.id));
  assert.ok(empRows.costCenters.some((c) => c.id === "cc_qc_1" && c.code === "CC-901"));

  // Verify zero financial/journal/ledger records were implicitly created by any quick-create
  const countAfter = {
    ledger: (db.prepare("SELECT COUNT(*) AS n FROM ledger_entries WHERE workspace_id=?").get(ws) as { n: number }).n,
    journal: (db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id=?").get(ws) as { n: number }).n,
  };
  assert.equal(countAfter.ledger, 0);
  assert.equal(countAfter.journal, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
