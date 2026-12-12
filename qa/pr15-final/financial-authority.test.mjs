import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const candidate = await import(process.env.QA_TARGET
  ? pathToFileURL(path.resolve(process.env.QA_TARGET, 'server/sqliteDb.ts')).href
  : './server/sqliteDb.ts');
const historic = await import('./baseline/server/sqliteDb.ts');
const workspace = 'financial-peer-synthetic';

function fixture(t, start = candidate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nasqo-financial-peer-'));
  let file = path.join(dir, 'isolated.sqlite');
  let api = start, db = api.getSqliteDb(file);
  api.ensureEmptyWorkspace(db, workspace);
  const account = name => api.upsertAccountRow(db, workspace, { name, category: 'clients', currency: 'ريال' });
  const customer = account('Synthetic customer A'), other = account('Synthetic customer B');
  const wh = api.upsertWarehouseRow(db, workspace, { name: 'Synthetic warehouse' });
  t.after(() => { api.closeSqliteDb(); fs.rmSync(dir, { recursive: true, force: true }); });
  function reopen() {
    api.closeSqliteDb();
    api = candidate; db = api.getSqliteDb(file);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  }
  function item(name, cost, quantity = 8) {
    return api.insertInventoryItemRow(db, workspace, {
      name, quantity, avgCost: cost, warehouseId: wh.id, currencyCode: 'ريال',
    });
  }
  function post(id, op, rows, extra = {}) {
    const lines = rows.map(([item, quantity, price = 10, bonus = 0]) => ({
      inventoryItemId: item.id, itemName: item.name, quantity, bonus, price, unit: 'حبة', total: quantity * price,
    }));
    return api.insertLedgerEntryRow(db, workspace, {
      id, idempotencyKey: id, accountId: customer.id, accountName: customer.name, warehouseId: wh.id,
      kind: op === 'sell' || op === 'buy' ? 'invoice' : 'return',
      direction: op === 'sell' || op === 'supplier-return' ? 'debit' : 'credit',
      entryDate: '2025-06-02', currency: 'ريال', exchangeRate: 1, payment: 'credit',
      postingStatus: 'posted', invoiceContent: 'items', amount: lines.reduce((n, v) => n + v.total, 0),
      ...(op === 'customer-return' ? { originalInvoiceId: 'sale', documentNumber: 'sale' } : {}),
      lines, ...extra,
    });
  }
  function stock(item) {
    const r = db.prepare('SELECT quantity,valuation_minor,avg_cost FROM inventory_items WHERE id=?').get(item.id);
    return [r.quantity, r.valuation_minor ?? Math.round(r.quantity * r.avg_cost * 100)];
  }
  function cogs(id) {
    return db.prepare(`SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS n FROM journal_entry_lines l
      JOIN journal_entries j ON l.journal_id=j.id AND l.workspace_id=j.workspace_id
      JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
      WHERE j.workspace_id=? AND a.system_posting_role='cost' AND (? IS NULL OR j.source_ledger_id=?)`).get(workspace,id??null,id??null).n;
  }
  function costs(id) {
    return Object.fromEntries(db.prepare(`SELECT inventory_item_id AS id, SUM(posted_cost_minor) AS n FROM invoice_lines
      WHERE workspace_id=? AND entry_id=? GROUP BY inventory_item_id`).all(workspace,id).map(r => [r.id,r.n]));
  }
  function snapshot() { return api.exportWorkspaceJsonBackup(db, workspace).sqliteSnapshot; }
  function restore() {
    const archive = api.exportWorkspaceJsonBackup(db, workspace);
    api.closeSqliteDb();
    file = path.join(dir, 'restored.sqlite');
    db = api.getSqliteDb(file);
    api.restoreUnifiedJsonBundle(db, workspace, archive);
    reopen();
  }
  function rejectAtomically(write) {
    const before = snapshot();
    let error;
    try { write(); } catch (e) { error = e; }
    reopen();
    assert.ok(error, 'Posting unexpectedly committed');
    assert.deepEqual(snapshot(), before);
  }
  function reverse(id) { return api.reverseLedgerEntryRow(db, workspace, id, {reversalDate: '2025-06-03'}); }
  return {get db() {return db;}, item, post, stock, cogs, costs, snapshot, reopen, restore, rejectAtomically, reverse, customer, other};
}

const actualPrevious = await import('./previous-writer/server/sqliteDb.ts');

test('source caps cannot fabricate a different allocation from a prior writer that actually returned current WAC', t => {
  const f=fixture(t,actualPrevious), a=f.item('Old zero cost',0,4), b=f.item('Positive original cost',10,4);
  f.post('sale','sell',[[a,2,50],[b,2,50]]);
  assert.deepEqual(f.costs('sale'),{[a.id]:0,[b.id]:2000});
  f.post('purchase','buy',[[a,2,20],[b,2,0]]);
  f.post('prior','customer-return',[[a,1,50],[b,1,50]]);
  assert.deepEqual(f.costs('prior'),{[a.id]:1000,[b.id]:500});
  assert.equal(f.cogs('prior'),-1500);
  f.reopen();
  f.rejectAtomically(()=>f.post('with-exact-cost','customer-return',[[a,1,50],[b,1,50]]));
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='prior'").run();
  f.reopen();
  const before=f.snapshot();
  let error;
  try { f.post('with-omitted-cost','customer-return',[[a,1,50],[b,1,50]]); } catch(e) {error=e;}
  f.reopen();
  if (!error) {
    const later=f.costs('with-omitted-cost');
    t.diagnostic(JSON.stringify({actualPrior:[1000,500],allocatedFinal:[later[a.id],later[b.id]],netCogs:f.cogs(),
      ending:[f.stock(a),f.stock(b)],conservedStock:[[6,4000],[6,4000]]}));
  }
  assert.ok(error,'A source cap cannot prove which costs an older implementation actually restored');
  assert.deepEqual(f.snapshot(),before);
});

test('a native first-line allocation remains conclusive when checking a reciprocal reversal with a missing zero sibling', t => {
  const f=fixture(t), a=f.item('Repeated A',5), b=f.item('Repeated B',15);
  f.post('sale','sell',[[a,2,50],[b,2,50]]);
  f.post('prior','customer-return',[[a,1,50],[b,1,50],[a,1,50],[b,1,50]]);
  const rev=f.reverse('prior').reversal.id;
  f.reopen();
  const offsets=id=>f.db.prepare('SELECT id,posted_cost_minor AS n FROM invoice_lines WHERE entry_id=? ORDER BY id').all(id);
  const forward=offsets('prior'), inverse=offsets(rev);
  assert.deepEqual(forward.map(r=>r.n),[1000,3000,0,0]);
  assert.deepEqual(inverse.map(r=>r.n),[1000,3000,0,0]);
  for(const [index,amount] of [[0,900],[1,3100]]) f.db.prepare('UPDATE invoice_lines SET posted_cost_minor=? WHERE id=?').run(amount,inverse[index].id);
  for(const row of [forward[2],forward[3],inverse[2],inverse[3]]) f.db.prepare('UPDATE invoice_lines SET posted_cost_minor=NULL WHERE id=?').run(row.id);
  f.restore();
  assert.deepEqual(f.costs('prior'),{[a.id]:1000,[b.id]:3000});
  assert.deepEqual(f.costs(rev),{[a.id]:900,[b.id]:3100});
  assert.equal(f.cogs('prior'),-4000); assert.equal(f.cogs(rev),4000);
  f.rejectAtomically(()=>f.post('replacement','customer-return',[[a,2,50],[b,2,50]]));
});
