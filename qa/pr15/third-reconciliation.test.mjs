import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { closeSqliteDb, ensureEmptyWorkspace, exportWorkspaceJsonBackup, getSqliteDb,
  insertInventoryItemRow, insertLedgerEntryRow, postDraftLedgerEntryRow, reverseLedgerEntryRow,
  upsertAccountRow, upsertWarehouseRow } from '../server/sqliteDb.ts';
import {getTrialBalanceReport} from '../server/financialReports.ts';

const ws='round3-synthetic';
function fixture(t,quantity=2,cost=10,currency='ريال'){
  const dir=mkdtempSync(join(tmpdir(),'pr15-third-gates-'));
  const file=join(dir,'acceptance.sqlite');
  let db=getSqliteDb(file);
  t.after(()=>{closeSqliteDb();rmSync(dir,{recursive:true,force:true});});
  ensureEmptyWorkspace(db,ws);
  const account=(name,curr=currency,category='clients')=>upsertAccountRow(db,ws,{name,category,currency:curr});
  const buyer=account('Independent customer'),vendor=account('Independent vendor',currency,'purchases');
  const wh=upsertWarehouseRow(db,ws,{name:'Independent warehouse'});
  function item(name,quantity=0,avgCost=0){return insertInventoryItemRow(db,ws,{name,quantity,avgCost,currencyCode:currency,warehouseId:wh.id});}
  const first=item('Independent item',quantity,cost);
  const line=(i,qty,price)=>({inventoryItemId:i.id,itemName:i.name,quantity:qty,unit:'حبة',price,total:Math.round(qty*price*100)/100});
  function write(id,{qty=1,price=25,mode='sale',lines=[line(first,qty,price)],account=mode==='buy'?vendor:buyer,...overrides}={}){
    return insertLedgerEntryRow(db,ws,{id,idempotencyKey:id,accountId:account.id,accountName:account.name,
      kind:mode==='return'?'return':'invoice',direction:mode==='sale'?'debit':'credit',payment:'credit',
      ...(mode==='return'?{originalInvoiceId:'source-sale',documentNumber:'source-sale'}:{}),
      currency,exchangeRate:currency==='ريال'?1:3.75,postingStatus:'posted',entryDate:'2025-06-01',warehouseId:wh.id,
      amount:lines.reduce((s,x)=>s+x.total,0),invoiceContent:'items',lines,...overrides});
  }
  function reopen(){closeSqliteDb();db=getSqliteDb(file);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);}
  function stock(i=first){const row=db.prepare('SELECT quantity, valuation_minor, avg_cost FROM inventory_items WHERE id=?').get(i.id);return [row.quantity,row.valuation_minor??Math.round(row.quantity*row.avg_cost*100)];}
  function role(r){return db.prepare('SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS n FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id WHERE a.workspace_id=? AND a.system_posting_role=?').get(ws,r).n;}
  function lineCost(id){return db.prepare('SELECT SUM(posted_cost_minor) AS cents FROM invoice_lines WHERE workspace_id=? AND entry_id=?').get(ws,id).cents;}
  function snap(){return exportWorkspaceJsonBackup(db,ws).sqliteSnapshot;}
  function prove(actual,expected){t.diagnostic(JSON.stringify({expected,actual}));assert.deepEqual(actual,expected);}
  return {get db(){return db;},buyer,first,vendor,account,item,line,write,reopen,stock,role,lineCost,snap,prove};
}

for(const sample of [
  {name:'return after intervening purchase',initial:[2,10],buy:30,original:1000,expected:[3,5000]},
  {name:'return to empty stock',initial:[1,10],original:1000,expected:[1,1000]},
  {name:'real zero posted cost followed by a valued purchase',initial:[1,0],buy:30,original:0,expected:[2,3000]},
])test('INV original-cost '+sample.name,t=>{
  const f=fixture(t,...sample.initial);
  f.write('source-sale');
  if(sample.buy)f.write('intervening-purchase',{mode:'buy',price:sample.buy});
  f.reopen();
  assert.equal(f.lineCost('source-sale'),sample.original);
  f.write('customer-return',{mode:'return'});f.reopen();
  f.prove({stock:f.stock(),original:f.lineCost('source-sale'),cogs:f.role('cost'),inventoryGLMovement:f.role('inventory')},
    {stock:sample.expected,original:sample.original,cogs:0,inventoryGLMovement:(sample.buy??0)*100});
});

test('INV partial and cumulative returns after later purchase and sale restore the source cost',t=>{
  const f=fixture(t,4,10);
  f.write('source-sale',{qty:2});f.write('later-purchase',{mode:'buy',qty:2,price:30});f.write('later-sale',{price:40});
  f.reopen();assert.equal(f.lineCost('source-sale'),2000);assert.equal(f.lineCost('later-sale'),2000);
  const pre=f.stock();
  f.write('return-a',{mode:'return'});f.reopen();const partial=f.stock();
  const once=f.snap();f.write('return-a',{mode:'return'});assert.deepEqual(f.snap(),once);
  f.write('return-b',{mode:'return'});f.reopen();
  f.prove({pre,partial,full:f.stock(),netCogs:f.role('cost')},{pre:[3,6000],partial:[4,7000],full:[5,8000],netCogs:2000});
});

for(const excess of [false,true])test('INV reject '+(excess?'a cumulative excess return':'a return exceeding full original quantity')+' atomically',t=>{
  const f=fixture(t,3,10);f.write('source-sale');
  if(excess)f.write('accepted-original-return',{mode:'return'});
  const before=f.snap();
  let error;try{f.write('excess-return',{mode:'return',qty:excess?1:2});}catch(e){error=e.message;}
  f.reopen();const unchanged=JSON.stringify(before)===JSON.stringify(f.snap());
  t.diagnostic(JSON.stringify({quantity:f.stock(),error:error??null,unchanged,sourceSold:1}));
  assert.ok(error,'Accepted a customer return exceeding original sold quantity');assert.ok(unchanged);
});

test('INV historical high-precision issue and cumulative fractional-cent cost return reconcile after reopen',t=>{
  const f=fixture(t,3,1);
  // Emulate an actual pre-valuation populated row. Only fixture setup writes directly.
  f.db.prepare('UPDATE inventory_items SET avg_cost=?,valuation_minor=NULL WHERE id=?').run(1.234567,f.first.id);
  f.reopen();
  assert.equal(f.db.prepare('SELECT avg_cost FROM inventory_items WHERE id=?').get(f.first.id).avg_cost,1.234567);
  f.write('source-sale',{qty:3});assert.equal(f.lineCost('source-sale'),370);
  f.write('historical-return1',{mode:'return'});f.reopen();const one=f.stock();
  f.write('historical-return2',{mode:'return',qty:2});f.reopen();
  f.prove({originalCost:f.lineCost('source-sale'),quantityAfterOne:one[0],stock:f.stock(),cogs:f.role('cost')},
    {originalCost:370,quantityAfterOne:1,stock:[3,370],cogs:0});
});

for(const [name,prices,discount,net] of [['ordinary remainder',[1,2,3],0.01,599],['four half-cent shares',[0.01,0.01,0.01,0.01],0.02,2]])
test('INV purchase discount with '+name+' must reconcile to the asset journal cent for cent',t=>{
  const f=fixture(t,0,0);const items=prices.map((p,i)=>f.item('Discount '+i));
  f.write('discount-buy',{mode:'buy',lines:items.map((x,i)=>f.line(x,1,prices[i])),discount,amount:net/100});
  f.reopen();const values=items.map(i=>f.stock(i)[1]);
  t.diagnostic(JSON.stringify({discountMinor:Math.round(discount*100),postedEach:values}));
  assert.ok(values.every(n=>Number.isSafeInteger(n)&&n>=0));
  f.prove({stock:values.reduce((a,b)=>a+b,0),posted:f.lineCost('discount-buy'),asset:f.role('inventory')},{stock:net,posted:net,asset:net});
});

for(const timing of ['direct','draft'])test('JOURNAL '+timing+' partial payment is atomic, deterministic, retryable, persisted',t=>{
  const f=fixture(t);const options={amount:20,price:20,paidAmount:5,postingStatus:timing==='draft'?'draft':'posted'};
  if(timing==='draft')f.write('partial',options);
  const post=()=>timing==='draft'?postDraftLedgerEntryRow(f.db,ws,'partial'):f.write('partial',options);
  const before=f.snap();
  f.db.exec("CREATE TEMP TRIGGER qa_voucher_fault BEFORE INSERT ON ledger_entries WHEN NEW.id='ppv:partial' BEGIN SELECT RAISE(ABORT,'qa-voucher-write-fault'); END;");
  assert.throws(post,/qa-voucher-write-fault/);assert.deepEqual(f.snap(),before);
  f.reopen();assert.deepEqual(f.snap(),before);
  post();f.reopen();const once=f.snap();post();assert.deepEqual(f.snap(),once);
  const rows=f.db.prepare('SELECT id,amount FROM ledger_entries WHERE workspace_id=? ORDER BY id').all(ws).map(x=>[x.id,x.amount]);
  const journals=f.db.prepare('SELECT source_ledger_id,count(*) AS n FROM journal_entries WHERE workspace_id=? GROUP BY source_ledger_id ORDER BY source_ledger_id').all(ws).map(x=>[x.source_ledger_id,x.n]);
  const customer=f.db.prepare('SELECT SUM(debit_minor-credit_minor) AS n FROM journal_entry_lines WHERE account_id=?').get(f.buyer.id).n;
  f.prove({rows,journals,customer,cash:f.role('cash')},{rows:[['partial',20],['ppv:partial',5]],journals:[['partial',1],['ppv:partial',1]],customer:1500,cash:500});
});

for(const timing of ['direct','draft'])test('JOURNAL '+timing+' refuses an unrelated occupied settlement identity',t=>{
  const f=fixture(t);f.write('ppv:partial',{price:3,invoiceContent:'free',lines:[],amount:3});
  const opts={price:20,amount:20,paidAmount:5,postingStatus:timing==='draft'?'draft':'posted'};
  if(timing==='draft')f.write('partial',opts);
  const before=f.snap();let error;try{if(timing==='draft')postDraftLedgerEntryRow(f.db,ws,'partial');else f.write('partial',opts);}catch(e){error=e.message;}
  f.reopen();const unchanged=JSON.stringify(f.snap())===JSON.stringify(before);
  const existing=f.db.prepare('SELECT kind,amount FROM ledger_entries WHERE id=?').get('ppv:partial');
  t.diagnostic(JSON.stringify({error:error??null,existing,cash:f.role('cash'),unchanged}));
  assert.ok(error,'Unrelated persisted document silently substitutes for a payment voucher');assert.ok(unchanged);
});

for(const params of [['simple-entry','balance','missing'],['simple-entry','balance','self'],['simple-entry','balance','unknown'],['simple-entry','balance','foreign'],['voucher','balance','foreign'],['voucher','cash','foreign']])
test('JOURNAL invalid counterpart rejected atomically '+params.join('/'),t=>{
  const f=fixture(t);const [kind,payment,reason]=params;
  const other=f.account('USD counterpart','دولار');
  const ids={missing:'',self:f.buyer.id,unknown:'missing-account-id',foreign:other.id};
  const before=f.snap();let error;try{f.write('invalid-counterpart',{kind,payment,amount:8,invoiceContent:'none',lines:[],counterpartAccountId:ids[reason]});}catch(e){error=e.message;}
  f.reopen();const unchanged=JSON.stringify(before)===JSON.stringify(f.snap());
  t.diagnostic(JSON.stringify({kind,payment,reason,error:error??null,unchanged,acceptedJournals:f.db.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE source_ledger_id='invalid-counterpart'").get().n}));
  assert.ok(error,'Silently accepted an invalid counterpart');assert.ok(unchanged);
});

test('JOURNAL foreign-currency stock reversal mirrors source legs, cost and cross-references on reopen',t=>{
  const f=fixture(t,2,10,'دولار');f.write('source-sale');
  const reversed=reverseLedgerEntryRow(f.db,ws,'source-sale',{reversalDate:'2025-06-02'}).reversal.id;
  f.reopen();
  const header=id=>f.db.prepare('SELECT * FROM journal_entries WHERE source_ledger_id=?').get(id);
  const orig=header('source-sale'),rev=header(reversed);
  assert.equal(rev.reversed_journal_id,orig.id);assert.equal(orig.reversal_journal_id,rev.id);
  assert.equal(orig.currency,'دولار');assert.equal(rev.currency,orig.currency);assert.equal(rev.exchange_rate,3.75);
  const legs=j=>f.db.prepare('SELECT account_id,debit_minor,credit_minor FROM journal_entry_lines WHERE journal_id=? ORDER BY account_id').all(j);
  const originalLegs=legs(orig.id).map(x=>[x.account_id,x.credit_minor,x.debit_minor]);
  assert.deepEqual(legs(rev.id).map(x=>[x.account_id,x.debit_minor,x.credit_minor]),originalLegs);
  const report=getTrialBalanceReport(f.db,ws,{currency:'دولار'});
  const sum=f.db.prepare('SELECT SUM(l.debit_minor) AS d,SUM(l.credit_minor) AS c FROM journal_entries h JOIN journal_entry_lines l ON l.journal_id=h.id WHERE h.workspace_id=? AND h.currency=?').get(ws,'دولار');
  f.prove({stock:f.stock(),originalCost:f.lineCost('source-sale'),reversedCost:f.lineCost(reversed),report:[report.totalDebitTurnover,report.totalCreditTurnover],sqlite:[sum.d/100,sum.c/100],netCogs:f.role('cost')},
    {stock:[2,2000],originalCost:1000,reversedCost:1000,report:[sum.d/100,sum.c/100],sqlite:[sum.d/100,sum.c/100],netCogs:0});
});

test('JOURNAL later revaluation: apply the documented inventory guard without partial reversal',t=>{
  const f=fixture(t,2,10,'دولار');f.write('source-sale');f.write('purchase',{mode:'buy',price:30});
  const before=f.snap();
  assert.throws(()=>reverseLedgerEntryRow(f.db,ws,'source-sale',{reversalDate:'2025-06-02'}),/تغير تقييم/);
  f.reopen();assert.deepEqual(f.snap(),before);assert.deepEqual(f.stock(),[2,4000]);
});
