// File-backed synthetic ERP exercise. No source writes, live endpoints or private fixtures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { arch, availableParallelism, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';

const sha = process.env.QA_SOURCE || 'ab37d44c562c5e9c8f894815d753eaf2b95dd314';
const days = Number(process.env.QA_DAYS || 720);
assert.match(sha, /^[0-9a-f]{40}$/);
assert(Number.isSafeInteger(days) && days > 0 && days <= 730);
const target = resolve(process.env.QA_TARGET || '.');
const dir = mkdtempSync(join(tmpdir(), 'nasqo-soak-'));
const start = performance.now();
const round = n => Number(n.toFixed(3));
const elapsed = () => round(performance.now() - start);
const memory = () => ({ ...process.memoryUsage(), peakRssKiB: process.resourceUsage().maxRSS });
const output = {
  run: { sha, days, scriptSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),
    command: 'QA_TARGET=/path/to/repository QA_SOURCE=' + sha + ' QA_DAYS=' + days +
      ' node --experimental-strip-types erp-session.mjs > erp-session.json',
    platform: platform(), release: release(), arch: arch(), cpu: cpus()[0].model,
    cores: availableParallelism(), totalMemoryBytes: totalmem(), node: process.version,
    sqlite: process.versions.sqlite, v8: process.versions.v8, startMemory: memory(),
    mode: 'isolated server commands, synchronous single writer, temporary SQLite, no forced GC or UI' },
  status: 'INCOMPLETE', counts: {}, checkpoints: [], samplesMs: {},
};
let db, sql, currentDay = 0;
const count = (k, n = 1) => { output.counts[k] = (output.counts[k] || 0) + n; };
const timed = (k, fn) => {
  const t0 = performance.now();
  const result = fn();
  (output.samplesMs[k] ??= []).push(round(performance.now() - t0));
  return result;
};
const cents = v => Math.round(v * 100);
const share = (price, qty, total) => Number((BigInt(price) * BigInt(qty) + BigInt(total) / 2n) / BigInt(total));
const read = (s, ...p) => db.prepare(s).get(...p);
const rows = (s, ...p) => db.prepare(s).all(...p);
const amount = n => n / 100;
const size = f => existsSync(f) ? statSync(f).size : 0;

try {
  // Pin a read-only Git archive even if a later integration is checked out concurrently.
  const source = execFileSync('git', ['-C', target, 'archive', sha, 'server', 'src', 'package.json'], {maxBuffer: 128 << 20});
  execFileSync('tar', ['-x', '-C', dir], {input: source});
  const load = name => import(pathToFileURL(join(dir, name + '.ts')).href);
  sql = await load('server/sqliteDb');
  const { getTrialBalanceReport } = await load('server/financialReports');
  const { captureWorkspaceSnapshot } = await load('server/workspaceSnapshot');
  const { completeBusinessSetup } = await load('server/businessSetup');
  const { defaultBusinessProfile, defaultUserPreferences } = await load('src/utils/businessSetup');
  const { saveErpRecords } = await load('server/erpRecords');
  const { executeErpAction } = await load('server/erpActions');
  const { UNIFIED_SQLITE_TABLES } = await load('server/sqliteSchema');
  const ws = 'qa-long-session', sar = 'ريال', usd = 'دولار';
  const file = join(dir,'synthetic.sqlite');
  const day = d => new Date(Date.UTC(2024, 0, 1 + d)).toISOString().slice(0, 10);
  db = timed('coldOpen', () => sql.getSqliteDb(file));
  output.run.journalMode = read('PRAGMA journal_mode').journal_mode;
  output.run.synchronous = read('PRAGMA synchronous').synchronous;
  const input = {companyName:'QA Trading', currency:sar, warehouseName:'QA Main', cashboxName:'QA Cash',
    bankName:'QA Bank', profile:defaultBusinessProfile(), preferences:defaultUserPreferences()};
  const bundle = timed('setup', () => completeBusinessSetup(db, ws, input));
  assert.equal(bundle.warehouses.length, 1);
  assert.equal(bundle.cashboxes.length, 2);
  const wh = bundle.warehouses[0];
  const register = read('SELECT account_id FROM cashboxes WHERE workspace_id=? AND id=?', ws, bundle.workspace.userPreferences.defaultCashboxId).account_id;
  const make = (name, category, currency = sar, isCashAccount = false) =>
    sql.upsertAccountRow(db, ws, {name, category, currency, isCashAccount});
  const customers = Array.from({length: 5}, (_,i) => make('QA customer '+i, 'clients'));
  const vendors = Array.from({length: 3}, (_,i) => make('QA supplier '+i, 'purchases'));
  const equity = make('QA capital','shop'), rent = make('QA rent','shop');
  const usdCash = make('USD cash','shop',usd,true), usdCapital = make('USD capital','shop',usd);
  const products = ['A','B','C'].map((name,i) => sql.insertInventoryItemRow(db,ws,{
    name, sku:'QA-'+name, unit:'حبة', warehouseId:wh.id, currencyCode:sar, quantity:0,
    avgCost:0, ...(i === 0 ? {unit2:'علبة',count2:3} : {}),
  }));
  const stock = products.map(() => ({qty:0, value:0}));
  const snap = () => captureWorkspaceSnapshot(db,ws).sha256;
  const unchanged = (key, fn, reason) => {
    const before = snap();
    assert.throws(fn, reason);
    assert.equal(snap(), before, key + ' mutated committed rows or number reservations');
    count(key);
  };
  const book = new Map(), currencyByKey = new Map();
  const legs = (currency, pairs) => {
    assert.equal(pairs.reduce((n,[,v])=>n+v,0),0);
    for (const [id,v] of pairs) {
      if (v === 0) continue;
      const accum = book.get(id) || [0,0];
      accum[v<0 ? 1:0] += Math.abs(v);
      book.set(id,accum);
      currencyByKey.set(id,currency);
    }
  };
  const plus = id => (book.get(id)?.[0] || 0) - (book.get(id)?.[1] || 0);
  const standalone = (id, date, currency, fx, debit, credit, value) => {
    const command = { idempotencyKey:id, entryDate:date, description:id, currency, exchangeRate:fx,
      lines:[{accountId:debit, debit:amount(value)}, {accountId:credit,credit:amount(value)}]};
    const j = timed('journal',()=>sql.insertJournalEntryRow(db,ws,command));
    assert.equal(sql.insertJournalEntryRow(db,ws,command).id,j.id);
    assert.equal(j.exchangeRate,fx);
    legs(currency,[[debit,value],[credit,-value]]);
    count('standalone'); count('retries');
  };
  standalone('opening',day(0),sar,1,register,equity.id,5000000);
  const line = (i,q,price,pack=1) => ({inventoryItemId:products[i].id,itemName:products[i].name,
    quantity:q,unitNum:pack===1?1:2,unit:pack===1?'حبة':'علبة',price:amount(price),total:amount(q*price)});
  const payload = (id,account,type,payment,lines,{tax=0,discount=0,paid=0,draft=false,source}={}) => ({
    id,idempotencyKey:id,accountId:account.id,accountName:account.name,
    kind:type==='sale'||type==='buy'?'invoice':'return',direction:type==='sale'||type==='purchaseReturn'?'debit':'credit',
    payment,currency:sar,exchangeRate:1,entryDate:day(currentDay),warehouseId:wh.id,invoiceContent:'items',
    postingStatus:draft?'draft':'posted',lines,taxAmount:amount(tax),discount:amount(discount),paidAmount:amount(paid),
    amount:amount(lines.reduce((n,l)=>n+cents(l.total),0)+tax-discount),
    ...(source ? {originalInvoiceId:source,documentNumber:source}:{}),
  });
  function checkLegs(id,pairs) {
    const actual = rows(`SELECT COALESCE(a.system_posting_role,a.id) AS k,l.debit_minor-l.credit_minor AS n
      FROM journal_entries j JOIN journal_entry_lines l ON l.journal_id=j.id AND l.workspace_id=j.workspace_id
      JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
      WHERE j.workspace_id=? AND j.source_ledger_id=?`,ws,id).map(r=>[r.k,r.n]);
    assert.deepEqual(actual.sort(), pairs.filter(([,v])=>v).sort(), 'journal mismatch ' + id);
    legs(sar,pairs); count('linked');
  }
  function assertInvoice(command, pairs, expectedCosts) {
    const {id, accountId, paidAmount, direction} = command;
    const header = read('SELECT * FROM ledger_entries WHERE workspace_id=? AND id=?',ws,id);
    assert.equal(header.posting_status,'posted');
    assert.equal(header.account_id,accountId);
    for (const [key,field] of [['amount','amount'],['discount','discount'],['tax_amount','taxAmount'],['paid_amount','paidAmount']]) {
      assert.equal(cents(header[key]), cents(command[field]), id+' '+key);
    }
    const lines = rows('SELECT inventory_item_id,posted_cost_minor,quantity,price FROM invoice_lines WHERE workspace_id=? AND entry_id=? ORDER BY id',ws,id);
    assert.equal(lines.length, command.lines.length);
    for(let i=0;i<lines.length;i++){
      assert.equal(lines[i].inventory_item_id,command.lines[i].inventoryItemId);
      assert.equal(lines[i].quantity,command.lines[i].quantity);
      assert.equal(cents(lines[i].price),cents(command.lines[i].price));
      assert.equal(lines[i].posted_cost_minor,expectedCosts[i],id+' cost '+i);
      count('itemLines');
    }
    checkLegs(id,pairs);
    if (paidAmount) {
      const ppv=read('SELECT amount,account_id FROM ledger_entries WHERE workspace_id=? AND id=?',ws,'ppv:'+id);
      assert.equal(cents(ppv.amount),cents(paidAmount)); assert.equal(ppv.account_id,accountId);
      const v=(direction==='debit'?-1:1)*cents(paidAmount);
      checkLegs('ppv:'+id,[[accountId,v],['cash',-v]]); count('partialSettlementVouchers');
    }
    checkStock();
  }
  const checkStock = () => {
    const actual = rows('SELECT id,quantity,valuation_minor FROM inventory_items WHERE workspace_id=? ORDER BY name',ws);
    assert.equal(actual.length,stock.length);
    actual.forEach((r,i)=>{
      assert.equal(r.id,products[i].id); assert.equal(r.quantity,stock[i].qty);
      assert.equal(r.valuation_minor??0,stock[i].value,'valuation '+i+' day '+currentDay);
    });
    assert.equal(plus('inventory'),stock.reduce((n,r)=>n+r.value,0),'stock GL variance');
    count('stockChecks');
  };
  function post(key,command) {
    const doc = timed(key,()=>sql.insertLedgerEntryRow(db,ws,command));
    assert.equal(doc.id,command.id);
    if(command.postingStatus==='draft'){
      assert.equal(doc.postingStatus,'draft'); checkStock();
      assert.equal(read('SELECT COUNT(*) AS n FROM journal_entries WHERE source_ledger_id=?',doc.id).n,0);
      timed('postDraft',()=>sql.postDraftLedgerEntryRow(db,ws,doc.id));
      assert.equal(sql.postDraftLedgerEntryRow(db,ws,doc.id).id,doc.id); count('retries');
    } else {
      const retry=timed('retry',()=>sql.insertLedgerEntryRow(db,ws,command));
      assert.equal(retry.id,doc.id); count('retries');
    }
    count(key); return doc;
  }
  function reconcile(label) {
    const t0=performance.now();
    checkStock();
    assert.equal(read('PRAGMA integrity_check').integrity_check,'ok');
    assert.deepEqual(rows('PRAGMA foreign_key_check'),[]);
    const stats = read(`SELECT count(*) n, count(DISTINCT entry_number) numbered,
      SUM(posting_status='draft') drafts FROM ledger_entries WHERE workspace_id=?`,ws);
    assert.equal(stats.n,output.counts.linked); assert.equal(stats.numbered,stats.n); assert.equal(stats.drafts,0);
    assert.equal(read('SELECT COUNT(*) n FROM journal_entries WHERE workspace_id=?',ws).n,stats.n+output.counts.standalone);
    assert.equal(read(`SELECT COUNT(*) n FROM (SELECT j.id FROM journal_entries j LEFT JOIN journal_entry_lines l
      ON l.journal_id=j.id AND l.workspace_id=j.workspace_id WHERE j.workspace_id=? GROUP BY j.id
      HAVING COUNT(l.id)<2 OR SUM(l.debit_minor)<>SUM(l.credit_minor) OR SUM(l.debit_minor)<>j.total_debit_minor
      OR SUM(l.credit_minor)<>j.total_credit_minor)`,ws).n,0);
    const accounts = new Map(rows('SELECT id,system_posting_role FROM accounts WHERE workspace_id=?',ws).map(a=>[a.id,a.system_posting_role||a.id]));
    const reports={};
    for (const currency of [sar,usd]) {
      const tb = timed('trialBalance',()=>getTrialBalanceReport(db,ws,{currency}));
      assert.equal(tb.netDifference,0);
      const expected = new Map([...book.entries()].filter(([k])=>currencyByKey.get(k)===currency));
      for (const r of tb.rows) {
        const key=accounts.get(r.accountId);
        const [d,c]=expected.get(key)||[0,0];
        assert.deepEqual([cents(r.debitTurnover),cents(r.creditTurnover),cents(r.closingDebit),cents(r.closingCredit)],
          [d,c,Math.max(0,d-c),Math.max(0,c-d)],'trial balance '+r.accountName);
        expected.delete(key);
      }
      assert.equal(expected.size,0,JSON.stringify([currency,[...expected.entries()]]));
      reports[currency]={debits:cents(tb.totalDebitTurnover),credits:cents(tb.totalCreditTurnover),closingDebit:cents(tb.totalClosingDebit),closingCredit:cents(tb.totalClosingCredit)};
    }
    const inv = timed('inventoryReport',()=>sql.getInventoryMovementsReport(db,ws,{warehouseId:wh.id,currency:sar,profitBasis:'cost'}));
    for(const [i,p] of products.entries()){
      const item=inv.itemRows.find(x=>x.id===p.id);
      assert.equal(item.availableQty,stock[i].qty,'report quantity '+i);
      assert.equal(cents(item.remainingValue),stock[i].value,'report valuation '+i);
    }
    assert.equal(cents(inv.totals.totalRemainingValue),plus('inventory'));
    output.checkpoints.push({label,day:currentDay+1,elapsedMs:elapsed(),reconcileMs:round(performance.now()-t0),
      documents:stats.n,stock:structuredClone(stock),inventoryMinor:plus('inventory'),cogsMinor:plus('cost'),
      arMinor:customers.map(c=>plus(c.id)),apMinor:vendors.map(c=>-plus(c.id)),cashMinor:plus('cash'),
      reports,memory:memory(),databaseBytes:size(db.location?.()??file),walBytes:size((db.location?.()??file)+'-wal')});
  }
  function reopen(path){
    sql.closeSqliteDb();
    db = timed('reopen',()=>sql.getSqliteDb(path));
    count('reopens');
  }
  const begin=performance.now();
  for(currentDay=0;currentDay<days;currentDay++){
    const i = currentDay, t0 = performance.now(), customer = customers[i%5], vendor = vendors[i%3];
    const bulk = i%10===0, costA=850+(i*7)%139, costB=1100+(i*13)%211;
    const purchaseLines=[line(0,2,3*costA,3),line(1,4,costB)];
    if (bulk) purchaseLines.push(line(2,3,600));
    const buyCash=i%4===0, buyPaid=i%4===1?1200:0;
    const buy=payload('purchase-'+i,vendor,'buy',buyCash?'cash':'credit',purchaseLines,{paid:buyPaid});
    const buyGross=cents(buy.amount);
    post(buyCash?'cashPurchase':'creditPurchase',buy);
    const inbound = [6*costA,4*costB,...(bulk?[1800]:[])];
    inbound.forEach((v,index)=>{stock[index].value+=v;stock[index].qty+=[6,4,3][index];});
    assertInvoice(buy,[['inventory',buyGross],[buyCash?'cash':vendor.id,-buyGross]],inbound);
    if (bulk) {
      const ret=payload('supplier-return-'+i,vendor,'purchaseReturn',buy.payment,[line(2,1,600)]);
      post('purchaseReturn',ret);
      stock[2].value-=600; stock[2].qty-=1;
      assertInvoice(ret,[[buyCash?'cash':vendor.id,600],['inventory',-600]],[600]);
    }
    const saleCash=i%4===2, tax=i%3===1?425:0, discount=i%3===1?275:0, paid=i%4===3?1500:0;
    const saleLines=[line(0,5,1700),line(1,3,2100),...(bulk?[line(2,2,1250)]:[])];
    const sale=payload('sale-'+i,customer,'sale',saleCash?'cash':'credit',saleLines,
      {tax,discount,paid,draft:i%7===4});
    if (i===0) {
      db.exec("CREATE TEMP TRIGGER fail_soak BEFORE INSERT ON journal_entry_lines BEGIN SELECT RAISE(ABORT,'soak interruption'); END");
      unchanged('journalFailureRollback',()=>sql.insertLedgerEntryRow(db,ws,sale),/soak interruption/);
      db.exec('DROP TRIGGER fail_soak');
    }
    const out=saleLines.map((l,index)=>share(stock[index].value,l.quantity,stock[index].qty));
    const cogs=out.reduce((a,b)=>a+b,0), gross=cents(sale.amount);
    post(saleCash?'cashSale':'creditSale',sale);
    out.forEach((v,index)=>{stock[index].value-=v;stock[index].qty-=saleLines[index].quantity;});
    assertInvoice(sale,[[saleCash?'cash':customer.id,gross],['revenue',tax-gross],['tax',-tax],['cost',cogs],['inventory',-cogs]],out);
    if (tax) count('taxAndDiscountSales');
    if (i%3===0) {
      const ret=payload('customer-return-'+i,customer,'saleReturn',sale.payment,[line(0,1,1700),line(1,1,2100)],{source:sale.id});
      const restored=[share(out[0],1,5),share(out[1],1,3)];
      const released=restored[0]+restored[1];
      post('salesReturn',ret);
      restored.forEach((v,index)=>{stock[index].value+=v;stock[index].qty++;});
      assertInvoice(ret,[['revenue',3800],[saleCash?'cash':customer.id,-3800],['inventory',released],['cost',-released]],restored);
    }
    if (i%30===0) {
      const expense = {id:'expense-'+i,idempotencyKey:'expense-'+i,accountId:rent.id,accountName:rent.name,
        kind:'voucher',direction:'debit',payment:'cash',entryDate:day(i),currency:sar,exchangeRate:1,amount:75.25};
      post('cashExpense',expense);
      checkLegs(expense.id,[[rent.id,7525],['cash',-7525]]);
      if (i%90===0) {
        const rev=timed('reverseVoucher',()=>sql.reverseLedgerEntryRow(db,ws,expense.id,{reversalDate:day(i)}));
        checkLegs(rev.reversal.id,[[rent.id,-7525],['cash',7525]]);
        count('reversals');
        unchanged('duplicateReversalRejected',()=>sql.reverseLedgerEntryRow(db,ws,expense.id,{reversalDate:day(i)}));
      }
      standalone('usd-'+i,day(i),usd,3.75,usdCash.id,usdCapital.id,8035);
    }
    if ((i+1)%90===0 || i+1===days) {
      unchanged('insufficientStockRollback',()=>sql.insertLedgerEntryRow(db,ws,
        payload('overdraw-'+i,customer,'sale','credit',[line(0,1,1500),line(1,stock[1].qty+1,1800)])),/كمية|رصيد|مخزون|متاح/);
      unchanged('conflictingRetryRejected',()=>sql.insertLedgerEntryRow(db,ws,{...buy,details:'changed intent'}),/معرّف الطلب/);
      sql.setWorkspaceClosedUntilDate(db,ws,day(i));
      unchanged('closedPeriodRejected',()=>sql.insertLedgerEntryRow(db,ws,{...buy,id:'late-'+i,idempotencyKey:'late-'+i}),/فترة مالية/);
      const before=snap();
      reopen(file);
      assert.equal(snap(),before);
      assert.equal(sql.insertLedgerEntryRow(db,ws,buy).id,buy.id);
      assert.equal(snap(),before);
      count('durableRetries');
      reconcile('reopened');
    } else if ((i+1)%30===0 || i===0) reconcile('active');
    (output.samplesMs.dayIncludingChecks??=[]).push(round(performance.now()-t0));
  }
  currentDay=days-1;
  output.cycleWallMs=round(performance.now()-begin);
  const employee={id:'qa-employee',name:'QA Employee',roleTitle:'Cashier',department:'Retail',basicSalary:1000,allowances:50,
    deductions:0,status:'active',hireDate:'2024-01-01',leaveBalanceDays:21,attendanceToday:'present'};
  saveErpRecords(db,ws,[{collection:'employees',operation:'create',expectedRevision:0,record:employee}]);
  const month=sql.workspaceBusinessDate(db,ws).slice(0,7);
  const pay={action:'postPayroll',currency:sar,month};
  timed('payroll',()=>executeErpAction(db,ws,pay));
  const payDoc=read('SELECT id,account_id,amount FROM ledger_entries WHERE workspace_id=? AND idempotency_key=?',ws,'erp-payroll:'+month);
  assert.equal(cents(payDoc.amount),105000);
  checkLegs(payDoc.id,[[payDoc.account_id,105000],['cash',-105000]]);
  count('payroll');
  const saved = snap();
  executeErpAction(db,ws,pay);
  assert.equal(snap(),saved); count('retries');
  reconcile('afterPayroll');
  const backup=timed('jsonExport',()=>JSON.stringify(sql.exportWorkspaceJsonBackup(db,ws)));
  output.backupBytes=Buffer.byteLength(backup);
  const restored=join(dir,'restored.sqlite');
  reopen(restored);
  timed('jsonRestore',()=>sql.restoreUnifiedJsonBundle(db,ws,JSON.parse(backup)));
  reopen(restored);
  assert.equal(snap(),saved);
  reconcile('restoredAndReopened');
  output.portableTables=UNIFIED_SQLITE_TABLES.length;
  output.originalAndRestoredSha256=saved;
  output.status='PASS';
} catch(e) {
  output.status='FAIL';
  output.failure={currentDay,error:e.message,stack:e.stack,actual:e.actual,expected:e.expected};
  process.exitCode=1;
} finally {
  sql?.closeSqliteDb();
  rmSync(dir,{recursive:true,force:true});
  output.elapsedMs=elapsed();
  output.endMemory=memory();
  output.summaryMs=Object.fromEntries(Object.entries(output.samplesMs).map(([name,values])=>{
    const a=[...values].sort((x,y)=>x-y);
    const p = f=>a[Math.ceil(f*a.length)-1];
    return [name,{n:a.length,p50:p(0.5),p95:p(.95),p99:p(.99),max:a.at(-1)}];
  }));
  console.log(JSON.stringify(output,null,2));
}
