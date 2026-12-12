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

for (const masquerade of ['customer return marked reversed', 'customer return labeled supplier reversal']) {
  test('contradictory reciprocal headers must not erase consumed stock: ' + masquerade, t => {
    const f = fixture(t), a = f.item('Returned product', 10), b = f.item('Other product', 20);
    f.post('sale', 'sell', [[a, 1, 50]]);
    f.post('prior', 'customer-return', [[a, 1, 50]]);
    f.post('unrelated-debit', 'supplier-return', [[b, 1, 50]]);
    assert.deepEqual(f.stock(a), [8, 8000]);
    assert.equal(f.cogs(), 0);
    if (masquerade === 'customer return marked reversed') {
      f.db.prepare("UPDATE ledger_entries SET posting_status='reversed',reversal_entry_id='unrelated-debit' WHERE id='prior'").run();
      f.db.prepare("UPDATE ledger_entries SET reversed_entry_id='prior' WHERE id='unrelated-debit'").run();
    } else {
      f.db.prepare("UPDATE ledger_entries SET posting_status='reversed',reversal_entry_id='prior' WHERE id='unrelated-debit'").run();
      f.db.prepare("UPDATE ledger_entries SET reversed_entry_id='unrelated-debit' WHERE id='prior'").run();
    }
    f.reopen();
    const evidence = f.db.prepare(`SELECT source_ledger_id AS source,posting_status AS status,reversed_journal_id AS reversed,
      reversal_journal_id AS reversal FROM journal_entries WHERE source_ledger_id IN ('prior','unrelated-debit') ORDER BY source`).all();
    assert.deepEqual(evidence.map(r => [r.source,r.status,r.reversed,r.reversal]), [
      ['prior','posted',null,null], ['unrelated-debit','posted',null,null],
    ]);
    const before = f.snapshot();
    let rejected = false;
    try { f.post('excess', 'customer-return', [[a, 1, 50]]); } catch { rejected = true; }
    f.reopen();
    t.diagnostic(JSON.stringify({masquerade, rejected, returnedSku: f.stock(a), otherSku: f.stock(b), cogsMinor: f.cogs(),
      before: [8,8000], posted: f.db.prepare("SELECT count(*) AS n FROM ledger_entries WHERE id='excess'").get().n}));
    assert.ok(rejected, 'Contradictory open journals and distinct SKUs allowed a second full customer return');
    assert.deepEqual(f.snapshot(), before);
  });
}

test('genuine journal and quantity reversal permits the correctly sourced replacement return', t => {
  const f = fixture(t), a = f.item('Linked A', 10);
  f.post('sale','sell',[[a,1,50]]); f.post('prior','customer-return',[[a,1,50]]);
  const outcome = f.reverse('prior');
  f.reopen();
  assert.deepEqual(f.stock(a), [7,7000]); assert.equal(f.cogs(),1000);
  const pair = f.db.prepare('SELECT id,reversed_journal_id,reversal_journal_id FROM journal_entries WHERE source_ledger_id IN (?,?) ORDER BY reversed_journal_id IS NOT NULL').all('prior',outcome.reversal.id);
  assert.equal(pair[0].reversal_journal_id,pair[1].id); assert.equal(pair[1].reversed_journal_id,pair[0].id);
  f.post('replacement','customer-return',[[a,1,50]]); f.reopen();
  assert.deepEqual(f.stock(a), [8,8000]); assert.equal(f.cogs(),0);
  f.rejectAtomically(() => f.post('excess','customer-return',[[a,1,50]]));
});

for (const retainZero of [false,true]) {
  test('true pre-column repeated base-unit sale with ' + (retainZero ? 'surviving sibling zeros' : 'all cost columns missing'), t => {
    const f = fixture(t,historic);
    const a = f.item('Old A', 11.25), b = f.item('Old B', 2.5);
    f.post('sale','sell',[[a,1,32,0.5],[b,1,24],[a,1.5,32],[b,1,24]]);
    assert.equal(f.cogs('sale'),3875);
    f.reopen();
    const rows = f.db.prepare("SELECT id,inventory_item_id,posted_cost_minor FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all();
    assert.ok(rows.every(r=>r.posted_cost_minor===null));
    if (retainZero) {
      f.db.prepare('UPDATE invoice_lines SET posted_cost_minor=0 WHERE id IN (?,?)').run(rows[2].id,rows[3].id);
    }
    f.db.prepare("UPDATE invoice_lines SET posted_base_units=NULL WHERE entry_id='sale'").run();
    const old = f.db.prepare("SELECT * FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all();
    f.post('buy','buy',[[a,1,60],[b,1,80]]);
    f.reopen();
    f.post('one','customer-return',[[a,1],[b,0.5]]);
    f.reopen();
    assert.deepEqual(f.costs('one'),{[a.id]:1125,[b.id]:125});
    f.post('last','customer-return',[[a,2],[b,1.5]]);
    f.reopen();
    assert.deepEqual(f.costs('last'),{[a.id]:2250,[b.id]:375});
    assert.equal(f.cogs(),0);
    assert.deepEqual(f.stock(a),[9,15000]); assert.deepEqual(f.stock(b),[9,10000]);
    assert.deepEqual(f.db.prepare("SELECT * FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all(),old);
    f.rejectAtomically(() => f.post('excess','customer-return',[[a,0.1]]));
  });
}

test('multi-item sale cannot substitute a different item allocation which happens to match the journal total', t => {
  const f=fixture(t);
  const a=f.item('Rounding plus',1.0025,2), b=f.item('Rounding minus',1.0075,3);
  f.post('sale','sell',[[a,1,50],[b,2,50]]);
  f.reopen();
  const posted=f.costs('sale');
  assert.deepEqual(posted,{[a.id]:101,[b.id]:201});
  assert.equal(f.cogs('sale'),302);
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='sale'").run();
  f.reopen();
  const before=f.snapshot();
  let error;
  try { f.post('return-all','customer-return',[[a,1,50],[b,2,50]]); } catch(e) {error=e;}
  f.reopen();
  if (error) {
    assert.deepEqual(f.snapshot(),before);
    return;
  }
  const restored=f.costs('return-all');
  t.diagnostic(JSON.stringify({saleCost:[posted[a.id],posted[b.id]],restored:[restored[a.id],restored[b.id]],
    saleCogs:f.cogs('sale'),netCogs:f.cogs(),stock:[f.stock(a),f.stock(b)],expectedStock:[[2,201],[3,302]]}));
  assert.deepEqual(restored,posted, 'Source aggregate cannot validate a different per-item split');
  assert.deepEqual(f.stock(a),[2,201]); assert.deepEqual(f.stock(b),[3,302]);
});

test('native proven first-line zero, nonzero residual, and saved amounts survive a partial return', t => {
  const f=fixture(t), a=f.item('Zero at sale',0), b=f.item('Paid at sale',7.25);
  f.post('sale','sell',[[a,3,90],[b,3,90]]); f.post('buy','buy',[[a,2,20],[b,2,80]]);
  f.post('prior','customer-return',[[a,1,35],[b,1,35],[a,1,35]]);
  const aRows=f.db.prepare("SELECT id,posted_cost_minor AS n FROM invoice_lines WHERE entry_id='prior' AND inventory_item_id=? ORDER BY id").all(a.id);
  assert.deepEqual(aRows.map(r=>r.n),[0,0]);
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE entry_id='prior' AND (id=? OR inventory_item_id=?)").run(aRows[1].id,b.id);
  f.reopen();
  f.post('last','customer-return',[[a,1,33],[b,2,18]]); f.restore();
  assert.deepEqual(f.costs('last'),{[a.id]:0,[b.id]:1450});
  assert.deepEqual(f.stock(a),[10,4000]); assert.deepEqual(f.stock(b),[10,21800]); assert.equal(f.cogs(),0);
  const header=f.db.prepare("SELECT amount,original_invoice_id,posting_status FROM ledger_entries WHERE id='last'").get();
  assert.deepEqual([header.amount,header.original_invoice_id,header.posting_status],[69,'sale','posted']);
  assert.equal(f.db.prepare("SELECT sum(posted_base_units) AS n FROM invoice_lines WHERE entry_id='last'").get().n,3);
  f.rejectAtomically(() => f.post('excess','customer-return',[[a,0.1,20]]));
});

for (const positiveResidual of [false,true]) {
  test((positiveResidual?'positive residual with two true unknown owners fails atomically':'several partial lower bounds each equal the true cost when aggregate remainder is zero'), t => {
    const f=fixture(t), a=f.item('Lower A',2.75),b=f.item('Lower B',6.25);
    f.post('sale','sell',[[a,3],[b,3]]);
    f.post('buy','buy',[[a,1,35],[b,1,25]]);
    f.post('prior','customer-return',[[a,1],[b,1],[a,1],[b,1]]);
    const rows=f.db.prepare("SELECT id,posted_cost_minor AS n FROM invoice_lines WHERE entry_id='prior' ORDER BY id").all();
    assert.deepEqual(rows.map(r=>r.n),[550,1250,0,0]);
    f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL WHERE id IN (?,?)").run(rows[0].id,rows[1].id);
    f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=? WHERE id=?").run(positiveResidual?549:550,rows[2].id);
    f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=? WHERE id=?").run(1250,rows[3].id);
    f.reopen();
    if (positiveResidual) {
      f.rejectAtomically(() => f.post('final','customer-return',[[a,1],[b,1]]));
    } else {
      f.post('final','customer-return',[[a,1],[b,1]]); f.reopen();
      assert.deepEqual(f.costs('final'),{[a.id]:275,[b.id]:625}); assert.equal(f.cogs(),0);
      assert.deepEqual(f.stock(a),[9,5700]); assert.deepEqual(f.stock(b),[9,7500]);
    }
  });
}

for (const state of ['clean draft','draft with posted zero line','wrong customer on active prior','unknown lifecycle']) {
  test('historic state validity: '+state, t => {
    const f=fixture(t), a=f.item('Lifecycle',10);
    f.post('sale','sell',[[a,1]]);
    if (state.includes('draft')) {
      f.post('prior','customer-return',[[a,1]],{postingStatus:'draft',accountId:f.other.id,accountName:f.other.name});
      if (state==='draft with posted zero line') f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=0 WHERE entry_id='prior'").run();
    } else {
      f.post('prior','customer-return',[[a,1]]);
      if (state==='wrong customer on active prior') f.db.prepare("UPDATE ledger_entries SET account_id=? WHERE id='prior'").run(f.other.id);
      if (state==='unknown lifecycle') f.db.prepare("UPDATE ledger_entries SET posting_status='unsupported' WHERE id='prior'").run();
    }
    f.reopen();
    if (state==='clean draft') {
      f.post('replacement','customer-return',[[a,1]]); f.reopen();
      assert.deepEqual(f.stock(a),[8,8000]); assert.equal(f.cogs(),0);
      assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE source_ledger_id='prior'").get().n,0);
    } else f.rejectAtomically(() => f.post('replacement','customer-return',[[a,1]]));
  });
}

test("a genuine supplier reversal carrying only an external reference cannot poison another customer's sale", t => {
  const f=fixture(t), a=f.item('Customer product',10), b=f.item('Supplier product',20);
  f.post('sale','sell',[[a,1,50]]);
  f.post('supplier','supplier-return',[[b,1,50]],{
    accountId:f.other.id, accountName:f.other.name, documentNumber:'sale',
  });
  const reversed=f.reverse('supplier');
  f.reopen();
  assert.deepEqual(f.stock(b),[8,16000]);
  const supplierReversal=f.db.prepare('SELECT original_invoice_id,document_number,account_id FROM ledger_entries WHERE id=?').get(reversed.reversal.id);
  assert.deepEqual([supplierReversal.original_invoice_id,supplierReversal.document_number,supplierReversal.account_id],[null,'sale',f.other.id]);
  f.post('genuine-customer-return','customer-return',[[a,1,50]]);
  f.reopen(); assert.deepEqual(f.stock(a),[8,8000]); assert.equal(f.cogs(),0);
});

test('JSON-restored reversed headers and reciprocal journal pointers cannot authorize different SKUs and GL legs', t => {
  const f=fixture(t), a=f.item('Sold item',10), b=f.item('Unrelated debit item',20);
  f.post('sale','sell',[[a,1,50]]); f.post('prior','customer-return',[[a,1,50]]);
  f.post('other','supplier-return',[[b,1,50]]);
  f.db.prepare("UPDATE ledger_entries SET posting_status='reversed',reversal_entry_id='other' WHERE id='prior'").run();
  f.db.prepare("UPDATE ledger_entries SET reversed_entry_id='prior' WHERE id='other'").run();
  const jc=f.db.prepare("SELECT id FROM journal_entries WHERE source_ledger_id='prior'").get().id;
  const jd=f.db.prepare("SELECT id FROM journal_entries WHERE source_ledger_id='other'").get().id;
  f.db.prepare("UPDATE journal_entries SET posting_status='reversed',reversal_journal_id=? WHERE id=?").run(jd,jc);
  f.db.prepare("UPDATE journal_entries SET reversed_journal_id=? WHERE id=?").run(jc,jd);
  f.restore();
  assert.equal(f.cogs('prior'),-1000); assert.equal(f.cogs('other'),0); assert.deepEqual(f.stock(a),[8,8000]);
  f.rejectAtomically(() => f.post('duplicate','customer-return',[[a,1,50]]));
});

test('a balanced four-leg sale with unresolved stock account roles cannot prove zero COGS', t => {
  const f=fixture(t), a=f.item('Positive source cost',10);
  f.post('sale','sell',[[a,1,50]]);
  assert.equal(f.cogs('sale'),1000); assert.deepEqual(f.stock(a),[7,7000]);
  const journal=f.db.prepare("SELECT id,total_debit_minor,total_credit_minor FROM journal_entries WHERE source_ledger_id='sale'").get();
  const originalLegs=f.db.prepare('SELECT account_id,debit_minor,credit_minor FROM journal_entry_lines WHERE journal_id=? ORDER BY id').all(journal.id);
  assert.equal(originalLegs.length,4);
  assert.deepEqual([journal.total_debit_minor,journal.total_credit_minor],[6000,6000]);
  f.db.prepare("UPDATE invoice_lines SET posted_cost_minor=NULL,posted_base_units=NULL WHERE entry_id='sale'").run();
  f.db.prepare("UPDATE accounts SET system_posting_role=NULL WHERE workspace_id=? AND system_posting_role IN ('cost','inventory')").run(workspace);
  f.reopen();
  const expected=f.snapshot();
  let error;
  try { f.post('return-all','customer-return',[[a,1,50]]); } catch(e){error=e;}
  f.reopen();
  if (error) { assert.deepEqual(f.snapshot(),expected); return; }
  const returned=f.costs('return-all')[a.id];
  t.diagnostic(JSON.stringify({posted:returned,original:1000,quantityAndValue:f.stock(a),originalJournal:6000,documentAmountMinor:5000}));
  assert.equal(returned,1000,'The unexplained balanced pair cannot be proof of zero inventory cost');
  assert.deepEqual(f.stock(a),[8,8000]);
});
