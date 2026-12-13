import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const target=process.env.NASQO_REVIEW_TARGET;
if(!target) throw new Error('NASQO_REVIEW_TARGET required');
const sql = await import(pathToFileURL(resolve(target,'server/sqliteDb.ts')).href);
const {mountSqliteApi} = await import(pathToFileURL(resolve(target,'server/sqliteApi.ts')).href);
const {captureWorkspaceSnapshot} = await import(pathToFileURL(resolve(target,'server/workspaceSnapshot.ts')).href);

// Independent latest-owner schema diagnostic using the real mounted HTTP route.
// Does not replace, relax or approve the earlier proposal or original acceptance contract.
// Verifies actual nullable fields separately from retained numeric compatibility estimates.
// All expected amounts below are independent integer fixture arithmetic.
async function fixture(run) {
  sql.closeSqliteDb();
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-v61-report-'));
  const dbPath = join(dir, 'synthetic.sqlite');
  const changes = { NODE_ENV: 'development', NASQO_SQLITE_PATH: dbPath,
    NASQO_AUTO_BOOTSTRAP_SQL: '0', NASQO_SKIP_AUTO_SQL_IMPORT: '1',
    K_SERVICE: undefined, NASQO_SQLITE_STRICT_PRODUCTION: undefined };
  const previous = Object.fromEntries(Object.keys(changes).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const workspace = sql.DEFAULT_WORKSPACE_ID, currency = 'ريال';
  let db = sql.getSqliteDb(dbPath);
  let server;
  try {
    sql.ensureEmptyWorkspace(db, workspace);
    const warehouse = sql.upsertWarehouseRow(db, workspace, { name: 'Synthetic report warehouse' });
    const vendor = sql.upsertAccountRow(db, workspace, { name: 'Synthetic supplier', category: 'purchases', currency });
    const customer = sql.upsertAccountRow(db, workspace, { name: 'Synthetic customer', category: 'clients', currency });
    const card = name => sql.createInventoryItemRow(db, workspace, { name, unit: 'each',
      quantity: 0, avgCost: 0, warehouseId: warehouse.id, currencyCode: currency,
      defaultPurchasePrice: 2500, sellingPrice: 3500 });
    const good = card('Source-linked stock');
    const post = (direction, quantity, price, entryDate) => {
      const account = direction === 'credit' ? vendor : customer;
      return sql.insertLedgerEntryRow(db, workspace, { accountId: account.id, accountName: account.name,
        kind: 'invoice', direction, payment: 'credit', currency, exchangeRate: 1,
        entryDate, invoiceContent: 'items', warehouseId: warehouse.id, amount: quantity * price,
        lines: [{ inventoryItemId: good.id, itemName: good.name, unit: 'each', quantity, price, total: quantity * price }] });
    };
    const app = express(); mountSqliteApi(app);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const base = `http://127.0.0.1:${server.address().port}/api/db/workspace/${workspace}/inventory/report`;
    const report = async basis => {
      const before = captureWorkspaceSnapshot(db, workspace);
      const response = await fetch(base + '?' + new URLSearchParams({
        warehouseId: warehouse.id, currency, fromDate: '2026-11-01', toDate: '2026-11-30', profitBasis: basis,
      }), { signal: AbortSignal.timeout(15000) });
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.deepEqual(captureWorkspaceSnapshot(db, workspace), before, 'report must not mutate any canonical row');
      return body;
    };
    const reopen = () => {
      const before = captureWorkspaceSnapshot(db, workspace);
      sql.closeSqliteDb(); db = sql.getSqliteDb(dbPath);
      assert.deepEqual(captureWorkspaceSnapshot(db, workspace), before);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    };
    await run({ get db() { return db; }, workspace, currency, warehouse, good, card, post, report, reopen });
  } finally {
    if (server) {
      const ended = new Promise(resolve => server.close(resolve));
      server.closeAllConnections(); await ended;
    }
    sql.closeSqliteDb(); rmSync(dir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

for (const laterSale of [false, true]) test(`mounted dated report preserves source cost after later purchase, equal-current-quantity=${laterSale}`, async () => fixture(async f => {
  const purchase = f.post('credit', 1, 10, '2026-11-01');
  f.post('credit', 1, 30, '2026-12-01');
  if (laterSale) f.post('debit', 1, 40, '2026-12-02');
  const inventoryLeg = f.db.prepare(`SELECT l.debit_minor,l.credit_minor FROM journal_entry_lines l
    JOIN journal_entries j ON j.id=l.journal_id AND j.workspace_id=l.workspace_id
    JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE j.source_ledger_id=? AND a.system_posting_role='inventory'`).all(purchase.id);
  assert.deepEqual(inventoryLeg.map(x => [x.debit_minor, x.credit_minor]), [[1000, 0]]);
  for (const phase of ['initial', 'reopened']) {
    if (phase === 'reopened') f.reopen();
    for (const basis of ['cost', 'avg']) {
      const report = await f.report(basis);
      const row = report.itemRows.find(x => x.id === f.good.id);
      assert.equal(row.availableQty, 1);
      assert.equal(row.remainingValue, 10);
      assert.equal(row.actualRemainingValue, 10);
      assert.equal(row.actualUnitCost, 10);
      assert.equal(row.valuationBasis, 'posted_source');
      assert.equal(report.historicalValuation.totals.totalRemainingValue, 10);
      assert.equal(report.historicalValuation.legacyNumericFieldsAreEstimates, false);
      assert.equal(row.costAvailability, 'verified');
      assert.equal(report.totals.totalRemainingValue, 10);
    }
  }
}));

test('mounted dated report retains verified rows and legitimate zero while unavailable cost makes totals incomplete', async () => fixture(async f => {
  f.post('credit', 1, 10, '2026-11-01');
  const zero = f.card('Known zero card'), unknown = f.card('Unproven historical card');
  // Synthetic historical fixture only; no repair writes or invented source cost.
  f.db.prepare('UPDATE inventory_items SET quantity=1,avg_cost=30,valuation_minor=3000 WHERE id=?').run(unknown.id);
  for (const phase of ['initial', 'reopened']) {
    if (phase === 'reopened') f.reopen();
    for (const basis of ['cost', 'avg']) {
      const report = await f.report(basis);
      const rows = new Map(report.itemRows.map(row => [row.id, row]));
      assert.equal(rows.get(f.good.id).remainingValue, 10);
      assert.equal(rows.get(f.good.id).costAvailability, 'verified');
      assert.equal(rows.get(zero.id).remainingValue, 0);
      assert.equal(rows.get(zero.id).costAvailability, 'verified');
      assert.equal(rows.get(unknown.id).actualRemainingValue, null);
      assert.equal(rows.get(unknown.id).actualUnitCost, null);
      assert.equal(rows.get(unknown.id).actualProfit, null);
      assert.equal(rows.get(unknown.id).remainingValue, 30);
      assert.equal(rows.get(unknown.id).unitCost, 30);
      assert.equal(rows.get(unknown.id).legacyEstimate.remainingValue, 30);
      assert.equal(rows.get(unknown.id).valuationBasis, 'legacy_estimate');
      assert.equal(rows.get(f.good.id).actualRemainingValue, 10);
      assert.equal(rows.get(zero.id).actualRemainingValue, 0);
      assert.equal(report.historicalValuation.legacyNumericFieldsAreEstimates, true);
      assert.equal(rows.get(unknown.id).costAvailability, 'unavailable');
      assert.equal(report.totals.totalRemainingValue, 40);
      assert.equal(report.historicalValuation.totals.totalRemainingValue, null);
      assert.equal(report.historicalValuation.totals.totalProfit, null);
      assert.equal(report.historicalValuation.totals.unavailableItemCount, 1);
      assert.equal(report.historicalValuation.totalsByCurrency[0].unavailableRows, 1);
      assert.equal(report.historicalValuation.totalsByCurrency[0].totalRemainingValue, null);
      assert.equal(report.itemRows.length, 3);
    }
  }
}));

test('mounted dated sold-out report retains actual source-linked COGS and profit after reopen', async () => fixture(async f => {
  f.post('credit', 1, 10, '2026-11-01');
  const sale = f.post('debit', 1, 30, '2026-11-02');
  const cost = f.db.prepare(`SELECT l.debit_minor,l.credit_minor FROM journal_entry_lines l
    JOIN journal_entries j ON j.id=l.journal_id AND j.workspace_id=l.workspace_id
    JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE j.source_ledger_id=? AND a.system_posting_role='cost'`).all(sale.id);
  assert.deepEqual(cost.map(x => [x.debit_minor, x.credit_minor]), [[1000, 0]]);
  f.reopen();
  for (const basis of ['cost', 'avg']) {
    const report = await f.report(basis);
    assert.equal(report.itemRows[0].remainingValue, 0);
    assert.equal(report.itemRows[0].profit, 20);
    assert.equal(report.itemRows[0].actualProfit, 20);
    assert.equal(report.itemRows[0].actualRemainingValue, 0);
    assert.equal(report.totals.totalProfit, 20);
    assert.equal(report.historicalValuation.totals.totalProfit, 20);
  }
}));
