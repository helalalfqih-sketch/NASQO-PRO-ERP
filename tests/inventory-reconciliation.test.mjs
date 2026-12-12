import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as sql from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';
import { getTrialBalanceReport } from '../server/financialReports.ts';

const w = 'qa-count', unit = 'حبة';
function fixture(t, currency = 'ريال') {
  const dir = mkdtempSync(join(tmpdir(), 'qa-count-'));
  const file = join(dir, 'qa.sqlite');
  t.after(() => { sql.closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  const db = () => sql.getSqliteDb(file);
  sql.ensureEmptyWorkspace(db(), w);
  const today = sql.workspaceBusinessDate(db(), w);
  const wh = sql.upsertWarehouseRow(db(), w, { name: 'A' });
  const party = sql.upsertAccountRow(db(), w, { name: 'Supplier', category: 'purchases', currency });
  const create = (name, props = {}) => sql.insertInventoryItemRow(db(), w,
    { name, unit, warehouseId: wh.id, quantity: 0, avgCost: 0, currencyCode: currency, ...props });
  const item = create('Material', { unit2: 'box', count2: 3 });
  const current = () => sql.getFullWorkspaceBundle(db(), w).inventory.find(i => i.id === item.id);
  const get = (s, ...args) => db().prepare(s).get(...args);
  const stock = () => Object.values(get('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?', item.id));
  const balance = role => get(`SELECT coalesce(sum(l.debit_minor-l.credit_minor),0) v FROM journal_entry_lines l
    JOIN accounts a ON a.id=l.account_id WHERE a.workspace_id=? AND a.system_posting_role=? AND a.currency=?`, w, role, currency).v;
  const snap = () => captureWorkspaceSnapshot(db(), w).sha256;
  const reject = (op, reason = sql.SqliteValidationError) => {
    const before = snap(); assert.throws(op, reason); assert.equal(snap(), before);
  };
  const restore = () => {
    const before = snap();
    const pack = JSON.parse(JSON.stringify(sql.exportWorkspaceJsonBackup(db(), w)));
    sql.restoreUnifiedJsonBundle(db(), w, pack);
    sql.closeSqliteDb();
    assert.equal(snap(), before);
    assert.equal(get('PRAGMA integrity_check').integrity_check, 'ok');
    assert.deepEqual(db().prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(getTrialBalanceReport(db(), w, { currency }).netDifference, 0);
  };
  const post = (kind, quantity, price, extra = {}) => sql.insertLedgerEntryRow(db(), w, {
    accountId: party.id, accountName: party.name, kind, direction: kind === 'invoice' ? 'credit' : 'debit',
    currency, payment: 'credit', entryDate: today, invoiceContent: 'items', warehouseId: wh.id, exchangeRate: 1,
    amount: quantity * price,
    lines: [{ inventoryItemId: item.id, itemName: item.name, unit, quantity, price, total: quantity * price }],
    ...extra,
  });
  const buy = (q,p,extra) => post('invoice',q,p,extra);
  const ret = (q,p,source,extra) => post('return',q,p,{ originalInvoiceId: source, ...extra });
  const batch = updates => sql.batchUpdateInventoryItemRows(db(), w, updates);
  const edit = data => sql.updateInventoryItemRow(db(), w, item.id, data);
  const reverse = id => sql.reverseLedgerEntryRow(db(), w, id, { reversalDate: today });
  const report = (warehouseId = wh.id) => sql.getInventoryMovementsReport(db(), w,
    { warehouseId, currency, itemId: item.id, profitBasis: 'cost' });
  return { db, today, wh, item, create, current, get, stock, balance, snap, reject, restore, buy, ret, batch, edit, reverse, report };
}

for (const currency of ['ريال', 'دولار']) test('physical count, valuation, correcting count, durable retry and GL in '+currency, t => {
  const f = fixture(t, currency);
  f.buy(2,10);
  const request = { ...f.current(), quantity: 1 };
  f.edit(request);
  assert.deepEqual(f.stock(), [1,1000]);
  assert.equal(f.balance('inventory'), 1000);
  assert.equal(f.balance('stockVariance'), 1000);
  const journal = f.get('SELECT id FROM journal_entries WHERE source_ledger_id IS NULL');
  f.reject(() => sql.reverseJournalEntryRow(f.db(), w, journal.id));
  f.restore();
  const saved = f.snap(); f.edit(request); assert.equal(f.snap(),saved);
  const count = [{ item: f.current(), quantity: 2, avgCost: 12.5 }];
  f.batch(count);
  assert.deepEqual(f.stock(), [2,2500]);
  assert.equal(f.balance('inventory'),2500);
  assert.equal(f.balance('stockVariance'),-500);
  f.reject(() => f.edit(request));
  const counted = f.snap(); f.batch(count); assert.equal(f.snap(), counted);
  f.batch([{ item: f.current(), quantity: 0 }]);
  f.restore();
  assert.deepEqual(f.stock(), [0,0]); assert.equal(f.balance('inventory'),0);
});

test('count rollback covers duplicate, missing, stale, foreign, inactive and malformed cards and journal failure', t => {
  const f=fixture(t); f.buy(2,10);
  const item=f.current(), op={item,quantity:1};
  f.reject(()=>f.batch([op,op]));
  f.reject(()=>f.batch([op,{item:{...item,id:'missing'},quantity:2}]));
  sql.ensureEmptyWorkspace(f.db(),'other');
  const foreign=sql.insertInventoryItemRow(f.db(),'other',{name:'Foreign',quantity:0});
  f.reject(()=>f.batch([op,{item:foreign,quantity:2}]));
  for(const change of [{warehouseId:'foreign'},{quantity:-1},{avgCost:'x'},{quantity:0.00001},{quantity:1e12,avgCost:1e10}]) {
    f.reject(()=>f.edit({...item,...change}));
  }
  f.db().exec("CREATE TEMP TRIGGER interrupt BEFORE INSERT ON journal_entry_lines BEGIN SELECT RAISE(ABORT,'count fault'); END");
  f.reject(()=>f.batch([op]), /count fault/);
  f.db().exec('DROP TRIGGER interrupt');
  f.buy(1,20);
  f.reject(()=>f.batch([op]));
  f.db().prepare('UPDATE inventory_items SET bstate=0 WHERE id=?').run(item.id);
  f.reject(()=>f.edit({...f.current(),quantity:2}));
  assert.deepEqual(f.stock(), [3,4000]); assert.equal(f.balance('inventory'),4000);
});

test('fiscal close protects direct and bulk adjustments, catalog metadata cannot rewrite stock',t=>{
  const f=fixture(t);f.buy(2,10);
  const item=f.current();
  sql.setWorkspaceClosedUntilDate(f.db(),w,f.today);
  f.reject(()=>f.edit({...item,quantity:3}));
  f.reject(()=>f.batch([{item,avgCost:20}]));
  f.reject(()=>sql.updateInventoryCatalogRow(f.db(),w,item.id,{...item,avgCost:25}));
  f.edit({...item,minThreshold:4});assert.equal(f.current().minThreshold,4);
  assert.deepEqual(f.stock(),[2,2000]);f.restore();
});

test('imported quantity approval alone cannot value stock at a reference price or replay old movements',t=>{
  const f=fixture(t);
  const item=f.create('Legacy',{quantityUnverified:true,avgCost:1.234567});
  const op=[{item,quantity:14,quantityUnverified:false}];
  f.batch(op);f.restore();const saved=f.snap();f.batch(op);assert.equal(f.snap(),saved);
  assert.deepEqual(Object.values(f.get('SELECT quantity,quantity_unverified,avg_cost,catalog_reference_cost,valuation_minor FROM inventory_items WHERE id=?',item.id)),[14,0,0,1.234567,null]);
  assert.equal(f.get('SELECT count(*) n FROM journal_entries').n,0);
});

test('linked purchase return uses original acquisition cost and reverses the exact same amount',t=>{
  const f=fixture(t);const first=f.buy(1,10), second=f.buy(1,20);
  const ret=f.ret(1,10,first.id,{idempotencyKey:'qa-return'});
  assert.deepEqual(f.stock(),[1,2000]);assert.equal(f.balance('inventory'),2000);
  assert.equal(f.get('SELECT posted_cost_minor FROM invoice_lines WHERE entry_id=?',ret.id).posted_cost_minor,1000);
  f.reject(()=>f.ret(1,10,first.id));
  f.reject(()=>f.ret(1,10,second.id,{idempotencyKey:'qa-return'}));
  f.reject(()=>f.reverse(first.id));
  f.restore();f.reverse(ret.id);f.restore();
  assert.deepEqual(f.stock(),[2,3000]);assert.equal(f.balance('inventory'),3000);
  f.reject(()=>f.reverse(ret.id));
});

test('partial supplier returns allocate the last cent, reject conflicting references and preserve existing costs',t=>{
  const f=fixture(t);const src=f.buy(3,1,{discount:2,amount:1});f.buy(1,4);
  f.reject(()=>f.ret(1,1,'missing'));
  f.reject(()=>f.ret(1,1,src.id,{exchangeRate:2}));
  const costs=[];
  for(let i=0;i<3;i++){
    const ret=f.ret(1,1,src.id);
    costs.push(f.get('SELECT posted_cost_minor FROM invoice_lines WHERE entry_id=?',ret.id).posted_cost_minor);
    assert.equal(f.balance('inventory'),f.stock()[1]);
  }
  assert.deepEqual(costs,[33,34,33]);f.restore();
  assert.deepEqual(f.stock(),[1,400]);assert.equal(f.balance('purchaseVariance'),-200);
});

test('unlinked supplier return books actual WAC and refund difference, including reversal',t=>{
  const f=fixture(t);f.buy(1,10);f.buy(1,20);
  const ret=f.ret(1,10);
  assert.deepEqual(f.stock(),[1,1500]);assert.equal(f.balance('inventory'),1500);
  assert.equal(f.balance('purchaseVariance'),500);
  f.restore();f.reverse(ret.id);f.restore();
  assert.deepEqual(f.stock(),[2,3000]);assert.equal(f.balance('inventory'),3000);assert.equal(f.balance('purchaseVariance'),0);
});

test('fractional purchase and restored pack transfer reconcile quantities and exact costs', t=>{
  const f=fixture(t);f.buy(1.125,100);
  const b=sql.upsertWarehouseRow(f.db(),w,{name:'B'});
  const tx=f.db().prepare('INSERT INTO stock_transfers (workspace_id,from_warehouse_id,to_warehouse_id,transfer_date,transfer_type) VALUES (?,?,?,?,1)').run(w,f.wh.id,b.id,f.today);
  f.db().prepare("INSERT INTO stock_transfer_lines (workspace_id,transfer_id,inventory_item_id,quantity,unit,unit_num) VALUES (?,?,?,0.125,'box',2)").run(w,tx.lastInsertRowid,f.item.id);
  f.restore();
  const a=f.report().itemRows[0],dest=f.report(b.id).itemRows[0];
  assert.deepEqual([a.buyQty,a.transferOutQty,dest.transferInQty,a.availableQty,dest.availableQty],[1.125,0.375,0.375,0.75,0.375]);
  assert.equal(f.report(b.id).totalsByCurrency[0].totalRemainingQty,0.375);
  assert.equal((a.remainingValue+dest.remainingValue)*100,f.balance('inventory'));
});
