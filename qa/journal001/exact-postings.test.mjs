import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as sql from '../../server/sqliteDb.ts';
import { captureWorkspaceSnapshot, restoreWorkspaceSnapshot, snapshotFromTables } from '../../server/workspaceSnapshot.ts';
import { getTrialBalanceReport } from '../../server/financialReports.ts';

const w = sql.DEFAULT_WORKSPACE_ID;
const entryDate = '2026-03-31';
const reverse = { reversalDate: '2026-04-01' };
const local = 'ريال', usd = 'دولار';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-settlement-'));
  t.after(() => { sql.closeSqliteDb(); rmSync(dir, { recursive: true, force: true }); });
  const file = join(dir, 'isolated.sqlite');
  let db = sql.getSqliteDb(file);
  sql.ensureEmptyWorkspace(db, w);
  sql.upsertCurrencyRow(db, w, { name: usd, ratePrimary: 3.75, rateSecondary: 1 });
  function account(name, currency = local, cash = false) {
    return sql.upsertAccountRow(db, w, { name, currency, isCashAccount: cash, category: cash ? 'transfers' : 'clients' }).id;
  }
  const party = account('Party'), other = account('Other'), foreign = account('Foreign', usd);
  const till = account('Till', local, true);
  const cashboxId = Number(db.prepare('INSERT INTO cashboxes (workspace_id,name,currency_code,state,sort_order,account_id) VALUES (?,?,?,1,1,?)')
    .run(w, 'Register', local, till).lastInsertRowid);
  const base = { accountId: party, accountName: 'Party', kind: 'invoice', direction: 'debit',
    payment: 'credit', invoiceContent: 'free', amount: 20, currency: local, exchangeRate: 1, entryDate };
  const snapshot = () => captureWorkspaceSnapshot(db, w);
  return {
    get db() { return db; }, party, other, foreign, till, cashboxId, base,
    post(fields) { return sql.insertLedgerEntryRow(db, w, { ...base, ...fields }); },
    journal(lines) { return sql.insertJournalEntryRow(db, w, { entryDate, currency: local, lines }); },
    net(id) { return db.prepare('SELECT COALESCE(SUM(debit_minor-credit_minor),0) n FROM journal_entry_lines WHERE account_id=?').get(id).n; },
    cash() { return sql.getCashboxesReport(db, w, { currency: local }).cashboxes.find(box => box.id === cashboxId).netBalance; },
    reject(fn, expected = sql.SqliteValidationError) {
      const before = snapshot();
      assert.throws(fn, expected);
      assert.deepEqual(snapshot(), before);
    },
    reopen() {
      const before = snapshot();
      sql.closeSqliteDb();
      db = sql.getSqliteDb(file);
      assert.deepEqual(snapshot(), before);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    },
  };
}


function lines(f, doc, expected, currency=local, rate=1) {
  const h=f.db.prepare('SELECT * FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?').all(w,doc);
  assert.equal(h.length,1);
  const j=h[0];
  assert.equal(j.currency,currency); assert.equal(j.exchange_rate,rate);
  const rows=f.db.prepare(`SELECT l.account_id,a.system_posting_role,l.debit_minor,l.credit_minor
    FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
    WHERE l.workspace_id=? AND l.journal_id=?`).all(w,j.id);
  const actual=rows.map(x=>[x.system_posting_role??x.account_id,x.debit_minor,x.credit_minor]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const oracle=expected.slice().sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  console.log('JOURNAL_RAW '+JSON.stringify({doc,currency,rate,journal:j.id,expected:oracle,actual,raw:rows}));
  assert.deepEqual(actual,oracle);
  assert.equal(j.total_debit_minor,expected.reduce((s,x)=>s+x[1],0));
  assert.equal(j.total_credit_minor,expected.reduce((s,x)=>s+x[2],0));
  assert.equal(j.total_debit_minor,j.total_credit_minor);
}
test('J001: exact compound sale, two independent invoice allocations, linked reversal, cross-customer and fiscal rejection',t=>{
  const f=setup(t);
  f.post({id:'sale-a',cashboxId:f.cashboxId,paidAmount:6,taxAmount:2,discount:1});
  f.post({id:'sale-b',cashboxId:f.cashboxId,paidAmount:4});
  const invoiceA=[[f.party,2000,0],['revenue',0,1800],['tax',0,200]];
  const invoiceB=[[f.party,2000,0],['revenue',0,2000]];
  const paymentA=[[f.till,600,0],[f.party,0,600]];
  const paymentB=[[f.till,400,0],[f.party,0,400]];
  lines(f,'sale-a',invoiceA); lines(f,'sale-b',invoiceB);
  lines(f,'ppv:sale-a',paymentA); lines(f,'ppv:sale-b',paymentB);
  for(const id of ['sale-a','sale-b']){
    const row=f.db.prepare('SELECT original_invoice_id,account_id,currency,exchange_rate FROM ledger_entries WHERE id=?').get('ppv:'+id);
    assert.equal(row.original_invoice_id,id);assert.equal(row.account_id,f.party);assert.equal(row.currency,local);assert.equal(row.exchange_rate,1);
  }
  assert.equal(f.net(f.party),3000);assert.equal(f.net(f.till),1000);
  f.db.prepare("UPDATE ledger_entries SET account_id=? WHERE id='ppv:sale-a'").run(f.other);
  const undo=()=>sql.reverseLedgerEntryRow(f.db,w,'sale-a',reverse);
  f.reject(undo);
  f.db.prepare("UPDATE ledger_entries SET account_id=? WHERE id='ppv:sale-a'").run(f.party);
  sql.setWorkspaceClosedUntilDate(f.db,w,reverse.reversalDate);
  f.reject(undo); sql.setWorkspaceClosedUntilDate(f.db,w,null);
  f.reopen();
  const result=undo();
  const reversedVoucher=f.db.prepare("SELECT id FROM ledger_entries WHERE reversed_entry_id='ppv:sale-a'").get();
  assert.ok(reversedVoucher);
  const swap=rows=>rows.map(([id,d,c])=>[id,c,d]);
  lines(f,result.reversal.id,swap(invoiceA));lines(f,reversedVoucher.id,swap(paymentA));
  f.reject(undo);f.reopen();
  assert.equal(f.net(f.party),1600);assert.equal(f.net(f.till),400);
  lines(f,'sale-b',invoiceB);lines(f,'ppv:sale-b',paymentB);
});
test('J001: historical pre-link voucher reversal requires source evidence and retains exact journal legs',t=>{
  const f=setup(t);f.post({id:'historic',paidAmount:6,cashboxId:f.cashboxId});
  const payment=[[f.till,600,0],[f.party,0,600]];
  lines(f,'ppv:historic',payment);
  f.db.exec("UPDATE ledger_entries SET original_invoice_id=NULL WHERE id='ppv:historic'");
  const undo=()=>sql.reverseLedgerEntryRow(f.db,w,'historic',reverse);
  const audit=f.db.prepare("SELECT summary_json FROM audit_log WHERE row_id='ppv:historic' AND action='insert_partial_payment'").get();
  f.db.exec("UPDATE audit_log SET summary_json='{}' WHERE row_id='ppv:historic'");
  f.reject(undo);
  f.db.prepare("UPDATE audit_log SET summary_json=? WHERE row_id='ppv:historic' AND action='insert_partial_payment'").run(audit.summary_json);
  f.reopen(); undo();
  const r=f.db.prepare("SELECT id FROM ledger_entries WHERE reversed_entry_id='ppv:historic'").get();
  lines(f,r.id,payment.map(([id,d,c])=>[id,c,d]));
  f.reopen(); assert.equal(f.net(f.party),0);assert.equal(f.net(f.till),0);
});
test('J001: currency transfer preserves each currency, peer linkage, exact conversion and reversal',t=>{
  const f=setup(t);
  const request={fromAccountId:f.foreign,toAccountId:f.party,fromCurrency:usd,toCurrency:local,amount:12.34,exchangeRate:3.75,entryDate,idempotencyKey:'fx-qa'};
  const pair=sql.insertCashTransferAtomic(f.db,w,request);
  // Independent integer oracle: 1234 * 375 / 100 = 4627.5 -> 4628.
  assert.equal(pair.convertedAmount,46.28);
  lines(f,pair.outEntry.id,[['transferClearing',1234,0],[f.foreign,0,1234]],usd,3.75);
  lines(f,pair.inEntry.id,[[f.party,4628,0],['transferClearing',0,4628]],local,3.75);
  for(const [a,b] of [[pair.outEntry.id,pair.inEntry.id],[pair.inEntry.id,pair.outEntry.id]]){
    assert.equal(f.db.prepare('SELECT transfer_peer_id FROM journal_entries WHERE source_ledger_id=?').get(a).transfer_peer_id,b);
  }
  f.reopen();assert.equal(sql.insertCashTransferAtomic(f.db,w,request).outEntry.id,pair.outEntry.id);
  sql.reverseLedgerEntryRow(f.db,w,pair.outEntry.id,reverse);f.reopen();
  assert.equal(f.net(f.foreign),0);assert.equal(f.net(f.party),0);
  console.log('JOURNAL_SCOPE '+JSON.stringify({conversion:'tested',realizedFxGainLoss:'not established by conversion'}));
});

test('J001 diagnostic: later foreign invoice-linked settlement at a different rate is rejected; ordinary receipt stays separate',t=>{
  const f=setup(t);
  const usdTill=sql.upsertAccountRow(f.db,w,{name:'USD till',currency:usd,isCashAccount:true,category:'transfers'}).id;
  const usdBox=Number(f.db.prepare('INSERT INTO cashboxes (workspace_id,name,currency_code,state,sort_order,account_id) VALUES (?,?,?,1,2,?)').run(w,'USD register',usd,usdTill).lastInsertRowid);
  const doc=f.post({id:'foreign-invoice',accountId:f.foreign,accountName:'Foreign',currency:usd,exchangeRate:3.75,amount:100});
  lines(f,doc.id,[[f.foreign,10000,0],['revenue',0,10000]],usd,3.75);
  const voucher={id:'later-receipt',kind:'voucher',invoiceContent:'none',direction:'credit',payment:'cash',accountId:f.foreign,accountName:'Foreign',currency:usd,exchangeRate:4,amount:100,cashboxId:usdBox,entryDate:'2026-04-01'};
  f.reject(()=>f.post({...voucher,originalInvoiceId:doc.id}),/ربط سند دفعة الفاتورة/);
  const v=f.post(voucher);
  lines(f,v.id,[[usdTill,10000,0],[f.foreign,0,10000]],usd,4);
  const row=f.db.prepare('SELECT original_invoice_id,exchange_rate FROM ledger_entries WHERE id=?').get(v.id);
  assert.equal(row.original_invoice_id,null);assert.equal(row.exchange_rate,4);
  assert.equal(f.net(f.foreign),0);
  f.reopen();
  console.log('JOURNAL_SCOPE '+JSON.stringify({diagnostic:'foreign-settlement',invoice:doc.id,receipt:v.id,invoiceRate:3.75,receiptRate:4,expectedDifferenceMinorIfLinkedInBaseCurrency:2500,invoiceLinkRejected:true,separateReceiptLink:row.original_invoice_id,realizedFxAcceptance:'NOT_ESTABLISHED'}));
});
