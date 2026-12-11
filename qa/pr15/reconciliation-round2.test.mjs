import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeSqliteDb, ensureEmptyWorkspace, exportWorkspaceJsonBackup, getSqliteDb,
  insertInventoryItemRow, insertLedgerEntryRow, postDraftLedgerEntryRow,
  reverseLedgerEntryRow, upsertAccountRow, upsertWarehouseRow,
} from '../server/sqliteDb.ts';
import {getTrialBalanceReport} from '../server/financialReports.ts';

const workspace='independent-reconciliation';
function fixture(t, {qty=0, unitCost=0, currency='ريال', fx=1}={}) {
  const db=getSqliteDb(':memory:');
  t.after(()=>closeSqliteDb());
  ensureEmptyWorkspace(db,workspace);
  const customer=upsertAccountRow(db,workspace,{name:'Synthetic customer',category:'clients',currency});
  const vendor=upsertAccountRow(db,workspace,{name:'Synthetic vendor',category:'purchases',currency});
  const wh=upsertWarehouseRow(db,workspace,{name:'Synthetic warehouse'});
  const item=insertInventoryItemRow(db,workspace,{name:'Synthetic unit',quantity:qty,avgCost:unitCost,currencyCode:currency,warehouseId:wh.id});
  const post=(id, options={})=>{
    const {account=customer, price=25, ...rest}=options;
    return insertLedgerEntryRow(db,workspace,{id,idempotencyKey:id,accountId:account.id,accountName:account.name,
      kind:'invoice',direction:'debit',payment:'credit',currency,exchangeRate:fx,
      postingStatus:'posted',entryDate:'2024-03-01',amount:price,warehouseId:wh.id,invoiceContent:'items',
      lines:[{inventoryItemId:item.id,itemName:item.name,quantity:1,unit:'حبة',price,total:price}],...rest});
  };
  const stock=()=>{const row=db.prepare('SELECT quantity,avg_cost,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
    return {quantity:row.quantity,valueMinor:row.valuation_minor??Math.round(row.quantity*row.avg_cost*100)};};
  const net=(predicate,param)=>Number(db.prepare('SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS net FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id WHERE a.workspace_id=? AND '+predicate).get(workspace,param).net);
  const role=(name)=>net('a.system_posting_role=?',name);
  return {db,post,stock,role,customer,vendor,customerNet:()=>net('a.id=?',customer.id)};
}

test('Full customer return at the original sale price restores original cost and clears COGS',t=>{
  const {post,stock,role}=fixture(t,{qty:2,unitCost:10});
  const before=stock();
  post('original');
  const sold=stock();
  post('customer-return',{kind:'return',direction:'credit'});
  const returned=stock(),cogs=role('cost'),inventoryAccount=role('inventory');
  t.diagnostic(JSON.stringify({before,sold,returned,cogs,inventoryAccount}));
  assert.deepEqual({returned,cogs,inventoryAccount},{returned:before,cogs:0,inventoryAccount:0});
});

test('Discounted purchase from zero reconciles subsidiary inventory and its GL asset',t=>{
  const {post,stock,role,vendor}=fixture(t);
  post('discount-buy',{account:vendor,price:20,amount:18,direction:'credit',discount:2});
  const inventory=stock(),asset=role('inventory');
  t.diagnostic(JSON.stringify({inventory,asset}));
  assert.deepEqual({quantity:inventory.quantity,value:inventory.valueMinor,asset},{quantity:1,value:1800,asset:1800});
});

for(const timing of ['direct','draft']) test(timing+' posting records a 5 payment on a 20 credit invoice exactly once',t=>{
  const {db,post,customerNet,role}=fixture(t,{qty:2,unitCost:10});
  const req={price:20,amount:20,paidAmount:5,postingStatus:timing==='draft'?'draft':'posted'};
  post('partly-paid',req);
  if(timing==='draft'){
    postDraftLedgerEntryRow(db,workspace,'partly-paid');
    postDraftLedgerEntryRow(db,workspace,'partly-paid');
  }else{
    post('partly-paid',req);
  }
  const vouchers=Number(db.prepare("SELECT count(*) AS n FROM ledger_entries WHERE kind='voucher' AND posting_status='posted'").get().n);
  const actual={vouchers,customerMinor:customerNet(),cashMinor:role('cash')};
  t.diagnostic(JSON.stringify(actual));
  assert.deepEqual(actual,{vouchers:1,customerMinor:1500,cashMinor:500});
});

for(const mode of ['free','items']) test('Immediate USD '+mode+' invoice reversal retains the source FX rate and net exposure',t=>{
  const {db,post,stock}=fixture(t,{currency:'دولار',fx:3.75,qty:2,unitCost:10});
  const prior=stock();
  const inv=post('fx-sale',{price:20,invoiceContent:mode,...(mode==='free'?{lines:[]}:{})});
  const before=exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot;
  const originalJournal=db.prepare('SELECT exchange_rate FROM journal_entries WHERE source_ledger_id=?').get(inv.id);
  assert.equal(originalJournal.exchange_rate,3.75);
  let reversal;
  try{reversal=reverseLedgerEntryRow(db,workspace,inv.id,{reversalDate:'2024-03-02'});}
  catch(error){
    assert.deepEqual(exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot,before);
    t.diagnostic(JSON.stringify({sourceRate:originalJournal.exchange_rate,reason:error.message,unchangedOnRejection:true}));
    throw error;
  }
  const reversed=db.prepare('SELECT exchange_rate FROM journal_entries WHERE source_ledger_id=?').get(reversal.reversal.id);
  const restored=stock();
  t.diagnostic(JSON.stringify({sourceRate:originalJournal.exchange_rate,reversalRate:reversed?.exchange_rate,restored}));
  assert.equal(reversed.exchange_rate,originalJournal.exchange_rate);
  assert.deepEqual(restored,prior);
});

test('A monetary simple entry without its counterpart is rejected atomically or has a complete source journal',t=>{
  const {db,post}=fixture(t);
  const before=exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot;
  let entry;
  try{entry=post('simple',{kind:'simple-entry',payment:'balance',amount:20,invoiceContent:'none',lines:[]});}
  catch(error){
    assert.deepEqual(exportWorkspaceJsonBackup(db,workspace).sqliteSnapshot,before);
    t.diagnostic(JSON.stringify({outcome:'rejected',reason:error.message}));
    return;
  }
  const sources=db.prepare('SELECT total_debit_minor AS d,total_credit_minor AS c FROM journal_entries WHERE source_ledger_id=?').all(entry.id);
  const tb=getTrialBalanceReport(db,workspace,{currency:'ريال'});
  t.diagnostic(JSON.stringify({posting:entry.postingStatus,sources,debit:tb.totalDebitTurnover,credit:tb.totalCreditTurnover}));
  assert.equal(sources.length,1);
  assert.equal(sources[0].d,sources[0].c);
  assert.equal(tb.netDifference,0);
});
