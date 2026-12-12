import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const sha = process.env.QA_SOURCE || 'c4b0512226efe8364c16c2b06aa5765b61c6bdec';
assert.match(sha,/^[0-9a-f]{40}$/);
const target=resolve(process.env.QA_TARGET||'.'), dir=mkdtempSync(join(tmpdir(),'nasqo-ops-'));
const results={sha,node:process.version,sqlite:process.versions.sqlite,runnerSha256:createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),cases:[]};
let db,sql;
try {
 const source=execFileSync('git',['-C',target,'archive',sha,'server','src','package.json'],{maxBuffer:128<<20});
 execFileSync('tar',['-x','-C',dir],{input:source});
 const load=name=>import(pathToFileURL(join(dir,name+'.ts')).href);
 sql=await load('server/sqliteDb');
 const {getTrialBalanceReport}=await load('server/financialReports');
 const {captureWorkspaceSnapshot}=await load('server/workspaceSnapshot');
 const {completeBusinessSetup}=await load('server/businessSetup');
 const {defaultBusinessProfile,defaultUserPreferences}=await load('src/utils/businessSetup');
 const {saveErpRecords}=await load('server/erpRecords');
 const {executeErpAction}=await load('server/erpActions');
 const {erpRows}=await load('src/erpRecordRules');
 const w='qa-ops',currency='ريال', usd='دولار', rows=(s,...p)=>db.prepare(s).all(...p),one=(s,...p)=>db.prepare(s).get(...p);
 const digest=()=>captureWorkspaceSnapshot(db,w).sha256;
 const journal=()=>rows(`SELECT j.currency, COALESCE(a.system_posting_role,a.name) account, sum(debit_minor-credit_minor) netDebit
 FROM journal_entries j JOIN journal_entry_lines l ON j.id=l.journal_id JOIN accounts a ON l.account_id=a.id
 WHERE j.workspace_id=? GROUP BY j.currency,account ORDER BY j.currency,account`,w);
 const make=(name,category='clients',curr=currency,isCashAccount=false)=>sql.upsertAccountRow(db,w,{name,category,currency:curr,isCashAccount});
 const cents=n=>Math.round(n*100);
 const docCount=()=>one('SELECT count(*) n FROM ledger_entries').n;
 function run(name,fn){
  const result={name}, file=join(dir,name+'.sqlite'); results.cases.push(result);
  try{
   db=sql.getSqliteDb(file);
   const b=completeBusinessSetup(db,w,{companyName:'QA',currency,warehouseName:'QA Main',cashboxName:'QA Cash',
     bankName:'QA Bank',profile:defaultBusinessProfile(),preferences:defaultUserPreferences()});
   const wh=b.warehouses[0],today=sql.workspaceBusinessDate(db,w);
   const reject=(key,operation,match)=>{
    const hash=digest();assert.throws(operation,match);assert.equal(digest(),hash);result[key]='rejected unchanged';
   };
   const reopen=()=>{
    const hash=digest();sql.closeSqliteDb();db=sql.getSqliteDb(file);assert.equal(digest(),hash);
    assert.equal(one('PRAGMA integrity_check').integrity_check,'ok');assert.deepEqual(rows('PRAGMA foreign_key_check'),[]);
    assert.equal(one(`SELECT COUNT(*) n FROM (SELECT j.id FROM journal_entries j LEFT JOIN journal_entry_lines l ON j.id=l.journal_id GROUP BY j.id
      HAVING COUNT(l.id)<2 OR SUM(l.debit_minor)<>SUM(l.credit_minor) OR SUM(l.debit_minor)<>j.total_debit_minor
      OR SUM(l.credit_minor)<>j.total_credit_minor)`).n,0);
    result.tb=[];const mismatch=[];
    for(const c of [currency,usd]){
     const tb=getTrialBalanceReport(db,w,{currency:c});assert.equal(tb.netDifference,0);
     for(const row of tb.rows){
      const net=one(`SELECT COALESCE(sum(l.debit_minor-l.credit_minor),0) v FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.journal_id WHERE account_id=? AND j.currency=?`,row.accountId,c).v;
      (result.tb??=[]).push([row.accountName,row.closingDebit,row.closingCredit,net]);
      if(cents(row.closingDebit-row.closingCredit)!==net) mismatch.push(row.accountName);
     }
    }
    result.reopen={trialMismatches:mismatch,snapshotMatches:true,documents:docCount(),journals:one('select count(*) n from journal_entries').n,balances:journal()};
   };
   fn({result,b,wh,today,reopen,reject});assert.deepEqual(result.reopen.trialMismatches,[]);result.status="PASS";
  }catch(e){result.status='FAIL';result.error=e.message;result.where=e.stack.split('\n').find(x=>x.includes('business-ops.mjs:'))?.split('business-ops.mjs:')[1];process.exitCode=1;}
  finally{sql.closeSqliteDb();}
 }
 const cashArgs=today=>{
   const [from,to]=rows('SELECT id, account_id FROM cashboxes ORDER BY name DESC');
   return {fromAccountId:from.account_id,toAccountId:to.account_id,fromCashboxId:from.id,toCashboxId:to.id,
    fromCurrency:currency,toCurrency:currency,amount:28.75,exchangeRate:1,entryDate:today,idempotencyKey:'qa-out'};
 };
 run('register-to-bank',({result,today,reopen,reject})=>{
  const args=cashArgs(today);
  const capital=make('Capital','shop');
  sql.insertJournalEntryRow(db,w,{entryDate:today,description:'Open register',currency,exchangeRate:1,
    lines:[{accountId:args.fromAccountId,debit:100},{accountId:capital.id,credit:100}]});
  reject('invalidDestination',()=>sql.insertCashTransferAtomic(db,w,{...args,toCashboxId:99999}),/الصندوق/);
  const a=sql.insertCashTransferAtomic(db,w,args),saved=digest(),b=sql.insertCashTransferAtomic(db,w,args);
  assert.equal(a.outEntry.id,b.outEntry.id);assert.equal(a.inEntry.id,b.inEntry.id);assert.equal(digest(),saved);
  assert.equal(a.convertedAmount,28.75);assert.equal(docCount(),2);
  reject('conflict',()=>sql.insertCashTransferAtomic(db,w,{...args,amount:40}),/معرّف الطلب/);
  reopen();
  const boxes=sql.getCashboxesReport(db,w,{currency});
  result.boxes=boxes.cashboxes.map(c=>[c.name,c.netBalance]);assert.equal(boxes.cashboxes.find(c=>c.id===args.fromCashboxId).netBalance,-28.75);assert.equal(boxes.cashboxes.find(c=>c.id===args.toCashboxId).netBalance,28.75);
  const net=id=>one('SELECT SUM(debit_minor-credit_minor) n FROM journal_entry_lines WHERE account_id=?',id).n;
  assert.deepEqual([net(args.fromAccountId),net(args.toAccountId)],[7125,2875]);
 });
 const get=(c,id)=>erpRows(sql.loadErpDataRows(db,w),c).find(r=>r.id===id);
 const save=(c,r)=>{
  const old=get(c,r.id);
  saveErpRecords(db,w,[{collection:c,record:r,operation:old?'update':'create',expectedRevision:old?._revision||0}]);
 };
 const action=(name,c,id)=>executeErpAction(db,w,{action:name,id,expectedRevision:get(c,id)._revision});
 const net=id=>one('SELECT COALESCE(SUM(debit_minor-credit_minor),0) n FROM journal_entry_lines WHERE account_id=?',id).n;
 const getStock=()=>rows('select name,quantity,avg_cost,valuation_minor from inventory_items order by name');
 function supply(wh,today){
  const vendor=make('QA Supplier','purchases');
  const item=name=>sql.insertInventoryItemRow(db,w,{name,warehouseId:wh.id,quantity:0,avgCost:0,unit:'حبة',unit2:'علبة',count2:3});
  const raw=item('A Raw'),fg=item('B Finished');
  const po={id:'qa-po',poNumber:'PO-A',supplierAccountId:vendor.id,supplierName:vendor.name,warehouseId:wh.id,
   warehouseName:wh.name,currency,orderDate:today,expectedDate:today,status:'draft',
   lines:[{inventoryItemId:raw.id,itemName:raw.name,unit:raw.unit,quantity:12,unitCost:4.25}],notes:'QA supply'};
  save('purchaseOrders',po);save('purchaseOrders',{...po,status:'approved'});
  const receive=()=>action('receivePurchaseOrder','purchaseOrders',po.id);
  receive();const before=digest();receive();assert.equal(digest(),before);
  assert.equal(net(vendor.id),-5100);assert.equal(getStock()[0].valuation_minor,5100);
  assert.equal(get('purchaseOrders',po.id).status,'received');
  return {vendor,raw,fg};
 }
 run('order-pack-sale-and-settlement',({result,today,wh,reopen,reject})=>{
  const {vendor,raw}=supply(wh,today),customer=make('QA Customer');
  const sale={idempotencyKey:'qa-sale',accountId:customer.id,accountName:customer.name,kind:'invoice',payment:'credit',direction:'debit',amount:40,
   currency,exchangeRate:1,warehouseId:wh.id,invoiceContent:'items',entryDate:today,lines:[{inventoryItemId:raw.id,itemName:raw.name,
    quantity:2,unitNum:2,unit:'علبة',price:20,total:40}]};
  const doc=sql.insertLedgerEntryRow(db,w,sale);
  assert.equal(one('SELECT posted_cost_minor FROM invoice_lines WHERE entry_id=?',doc.id).posted_cost_minor,2550);
  assert.equal(net(customer.id),4000);
  function settle(account,direction,amount,id){
   const cmd={accountId:account.id,accountName:account.name,kind:'voucher',direction,payment:'cash',amount,entryDate:today,
    idempotencyKey:id,currency,exchangeRate:1};
   const d=sql.insertLedgerEntryRow(db,w,cmd);
   assert.equal(sql.insertLedgerEntryRow(db,w,cmd).id,d.id);
  }
  settle(customer,'credit',16,'qa-collected');settle(vendor,'debit',25.5,'qa-paid');
  assert.equal(net(customer.id),2400);assert.equal(net(vendor.id),-2550);
  settle(customer,'credit',24,'qa-collected2');settle(vendor,'debit',25.5,'qa-paid2');
  sql.setWorkspaceClosedUntilDate(db,w,today);
  reject('closedSettlement',()=>settle(vendor,'debit',12,'late'),/فترة مالية/);
  reopen();
  assert.equal(net(customer.id),0);assert.equal(net(vendor.id),0);
  assert.equal(docCount(),6);
  result.stock=getStock();assert.equal(result.stock[0].valuation_minor,2550);assert.equal(result.stock[0].quantity,6);
  const balances=Object.fromEntries(journal().map(j=>[j.account,j.netDebit]));
  assert.deepEqual([balances.cost,balances.inventory,balances.cash,balances.revenue],[2550,2550,-1100,-4000]);
 });
 for(const closed of [false,true]) run(closed?'manufacture-closed':'manufacture-open',({result,today,wh,reopen,reject})=>{
  const {raw,fg}=supply(wh,today);
  const bom={id:'qa-bom',name:'QA recipe',finishedItemId:fg.id,finishedItemName:fg.name,finishedUnit:fg.unit,
    components:[{inventoryItemId:raw.id,itemName:raw.name,unit:raw.unit,quantityPerUnit:2}]};
  save('boms',bom);
  const mo={id:'qa-mo',orderNumber:'MO-A',bomId:bom.id,bomName:bom.name,finishedItemId:fg.id,finishedItemName:fg.name,
   quantityToProduce:3,warehouseId:wh.id,status:'planned',createdDate:today};
  save('productionOrders',mo);
  const produce=()=>action('completeProduction','productionOrders',mo.id);
  db.exec("CREATE TEMP TRIGGER interrupt BEFORE UPDATE ON erp_production_orders BEGIN SELECT RAISE(ABORT,'qa interrupt'); END");
  reject('rollback',produce,/qa interrupt/);db.exec('DROP TRIGGER interrupt');
  if(closed)sql.setWorkspaceClosedUntilDate(db,w,today);
  const original=digest();
  let error;
  try{produce();}catch(e){error=e.message;}
  result.errorOnPost=error||null;
  if(!error){const saved=digest();produce();assert.equal(saved,digest());}
  reopen();result.stock=getStock();result.documentStatus=get('productionOrders',mo.id).status;result.mutated=original!==digest();
  if(closed){assert.match(error||'',/فترة مالية/);assert.equal(result.mutated,false);return;}
  assert.equal(error,undefined);assert.equal(result.documentStatus,'completed');
  assert.deepEqual(result.stock.map(s=>[s.quantity,cents(s.avg_cost),s.valuation_minor]),[[6,425,2550],[3,850,2550]]);
 });
 for(const closed of [false,true]) run(closed?'payroll-closed':'payroll-open',({result,today,reopen,reject})=>{
  for(const [i,status] of ['active','active','inactive'].entries()){
   save('employees',{id:'qa-emp-'+i,name:'QA Employee '+i,roleTitle:'Sales',department:'QA',basicSalary:1000+i*200,allowances:75.5,deductions:15.25,
    status,hireDate:today,leaveBalanceDays:20,attendanceToday:'present'});
  }
  const pay=()=>executeErpAction(db,w,{action:'postPayroll',month:today.slice(0,7),currency});
  if(closed){
   sql.setWorkspaceClosedUntilDate(db,w,today);reject('closedPayroll',pay,/فترة مالية/);reopen();assert.equal(docCount(),0);return;
  }
  db.exec("CREATE TEMP TRIGGER interrupt BEFORE UPDATE ON erp_meta BEGIN SELECT RAISE(ABORT,'qa interrupt'); END");
  reject('rollback',pay,/qa interrupt/);db.exec('DROP TRIGGER interrupt');
  pay();const saved=digest();pay();assert.equal(digest(),saved);
  reopen();pay();assert.equal(digest(),saved);
  assert.equal(docCount(),1);
  assert.equal(one('SELECT amount FROM ledger_entries').amount,2320.5);
  assert.deepEqual(journal().map(j=>j.netDebit).sort((a,b)=>a-b),[-232050,232050]);
 });
 run('restored-warehouse-history',({result,today,reopen})=>{
  const fixture={accounts:[],workspace:{id:w,companyName:'Warehouse QA',defaultCurrency:currency},warehouses:[{id:'qa-1',name:'A',isDefault:true},{id:'qa-2',name:'B'}],
   inventory:[{id:'qa-it',name:'Transfer QA',warehouseId:'qa-1',unit:'حبة',unit2:'علبة',count2:3,quantity:12,avgCost:4.25,currencyCode:currency}],
   stockTransfers:[{fromWarehouseId:'qa-1',toWarehouseId:'qa-2',transferDate:today,transferType:1,lines:[{inventoryItemId:'qa-it',unitNum:2,unit:'علبة',quantity:2}]}]};
  sql.restoreUnifiedJsonBundle(db,w,fixture);
  const whs=rows('SELECT id FROM warehouses ORDER BY name').map(r=>r.id);
  const report=()=>[...whs,undefined].map(warehouseId=>{
   const r=sql.getInventoryMovementsReport(db,w,{warehouseId,currency,profitBasis:'cost'}).itemRows[0];
   return [r.transferInQty,r.transferOutQty,r.availableQty,cents(r.remainingValue)];
  });
  result.qty=report();
  reopen();assert.deepEqual(result.qty,report());assert.equal(docCount(),0);
  assert.equal(one('SELECT count(*) n FROM stock_transfers').n,1);
  assert.deepEqual(result.qty,[[0,6,6,2550],[6,0,6,2550],[6,6,12,5100]]);
 });
 const {validateStockTransfer}=await load('server/smartproTransfer');
 run('smartpro-validation-only',({reopen,reject,result,today})=>{
  const line={productId:'7',quantity:'2.375'},req={requestId:'00000000-0000-4000-9000-000000000001',
   sourceStoreId:'1',destinationStoreId:'2',date:today,lines:[line]};
  const valid=validateStockTransfer(req);
  assert.equal(Number(valid.lines[0].quantity),2.375);
  reject('sameStore',()=>validateStockTransfer({...req,destinationStoreId:'1'}),/يختلفا/);
  reject('duplicate',()=>validateStockTransfer({...req,lines:[line,line]}),/مكرر/);
  reject('excessPrecision',()=>validateStockTransfer({...req,lines:[{...line,quantity:'2.37501'}]}),/أربع/);
  result.scope='Pure validator only. No SmartPro connection or committed transfer.';
  reopen();
 });
}finally{sql?.closeSqliteDb();rmSync(dir,{recursive:true,force:true});console.log(JSON.stringify(results,null,2));}
