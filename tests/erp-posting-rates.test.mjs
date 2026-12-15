import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { executeErpAction } from "../server/erpActions.ts";
import { saveErpRecords } from "../server/erpRecords.ts";
import { getTrialBalanceReport } from "../server/financialReports.ts";
import {
  closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, insertInventoryItemRow, loadErpDataRows,
  upsertAccountRow, upsertCurrencyRow, upsertWarehouseRow, workspaceBusinessDate,
} from "../server/sqliteDb.ts";
import { captureWorkspaceSnapshot } from "../server/workspaceSnapshot.ts";
import { erpRows, ErpValidationError } from "../src/erpRecordRules.ts";

const w = "qa-erp-fx";
const foreign = "دولار";
const sample = JSON.parse(readFileSync(new URL("./fixtures/erp-crud.json", import.meta.url), "utf8"));

function fixture(t, action, mixed = false) {
  const dir = mkdtempSync(join(tmpdir(), "nasqo-erp-rate-"));
  t.after(() => { closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  const db = () => getSqliteDb(join(dir, "qa.sqlite"));
  ensureEmptyWorkspace(db(), w);
  upsertCurrencyRow(db(), w, { name: foreign, ratePrimary: 4, rateSecondary: 4 });
  const category = { convertDeal: "clients", receivePurchaseOrder: "purchases", postPayroll: "employees" }[action];
  const party = upsertAccountRow(db(), w, { name: "QA party", category, currency: foreign });
  const wh = upsertWarehouseRow(db(), w, { name: "QA shop", isDefault: true });
  const sku = insertInventoryItemRow(db(), w, {
    name: "QA stock", warehouseId: wh.id, unit: "حبة", currencyCode: foreign, quantity: 0, avgCost: 0,
  });
  const collection = { convertDeal: "deals", receivePurchaseOrder: "purchaseOrders", postPayroll: "employees" }[action];
  const record = {
    deals: { ...sample.deals, value: 20, stage: "won", currency: foreign, clientAccountId: party.id },
    purchaseOrders: {
      ...sample.purchaseOrders, status: "approved", supplierAccountId: party.id, warehouseId: wh.id,
      currency: foreign, lines: [{ ...sample.purchaseOrders.lines[0], inventoryItemId: sku.id, unitCost: 10 }],
    },
    employees: { ...sample.employees, accountId: party.id, basicSalary: 20, allowances: 0 },
  }[collection];
  const create = record => saveErpRecords(db(), w, [{ collection, record, operation: "create", expectedRevision: 0 }]);
  create(record);
  if (mixed) create({ ...sample.employees, id: "no-account", name: "QA unlinked", basicSalary: 20 });
  const input = action === "postPayroll"
    ? { action, currency: foreign, month: workspaceBusinessDate(db(), w).slice(0, 7) }
    : { action, id: record.id, expectedRevision: erpRows(loadErpDataRows(db(), w), collection)[0]._revision };
  return {
    db, capture: () => captureWorkspaceSnapshot(db(), w).sha256,
    post: extra => executeErpAction(db(), w, { ...input, ...extra }),
  };
}

for (const action of ["convertDeal", "receivePurchaseOrder", "postPayroll"]) {
  test(action + " must not silently assume foreign parity or use a master quote", t => {
    const { post, capture } = fixture(t, action);
    const before = capture();
    for (const invalid of [undefined, null, "", "١٬٢٣", 0, -1, 0.00001, true, Number.MAX_VALUE]) {
      assert.throws(() => post(invalid === undefined ? {} : { exchangeRate: invalid }), ErpValidationError);
      assert.equal(capture(), before);
    }
  });

  for (const [rate, expected] of [["٣٫٧٥", 75], [1, 20]]) {
    test(action + " retains the confirmed transaction rate " + rate + " across retry and restart", t => {
      const { post, capture, db } = fixture(t, action);
      post({ exchangeRate: rate });
      const after = capture();
      post({ exchangeRate: rate });
      closeSqliteDb();
      assert.equal(capture(), after);
      for (const table of ["ledger_entries", "journal_entries"]) {
        const rows = db().prepare("SELECT currency, exchange_rate FROM " + table + " WHERE workspace_id=?").all(w);
        assert.deepEqual(rows.map(row => [row.currency, row.exchange_rate]), [[foreign, expected / 20]]);
      }
      const trial = getTrialBalanceReport(db(), w, { currency: "الكل" });
      assert.deepEqual([trial.totalDebitTurnover, trial.totalCreditTurnover, trial.netDifference], [expected, expected, 0]);
      assert.equal(getTrialBalanceReport(db(), w, { currency: foreign }).totalDebitTurnover, 20);
      assert.deepEqual(db().prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(db().prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    });
  }
}

test("a single batch may not relabel or mix payroll denominations", t => {
  const { post, capture } = fixture(t, "postPayroll", true);
  const before = capture();
  for (const currency of [foreign, "ريال"]) {
    assert.throws(() => post({ currency }), ErpValidationError);
    assert.throws(() => post({ currency, exchangeRate: 1 }), ErpValidationError);
    assert.equal(capture(), before);
  }
});
