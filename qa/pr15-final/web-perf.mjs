// PERF-001. Standalone server benchmark. Run from an evidence tree:
// QA_TARGET=/absolute/path/to/checkout node --experimental-strip-types --expose-gc web-perf.mjs > web-perf.json
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readFileSync } from 'node:fs';
import { tmpdir, cpus, freemem, totalmem, arch, platform, release, availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

assert(process.env.QA_TARGET, 'QA_TARGET must be a NASQO source checkout');
const target = resolve(process.env.QA_TARGET);
const script = fileURLToPath(import.meta.url);
const load = name => import(pathToFileURL(join(target, name + '.ts')).href);
const moduleStart = performance.now();
const sql = await load('server/sqliteDb');
const { UNIFIED_SQLITE_TABLES, SQLITE_SCHEMA_VERSION } = await load('server/sqliteSchema');
const { captureWorkspaceSnapshot } = await load('server/workspaceSnapshot');
const { importLegacySqliteIntoUnifiedDb } = await load('server/legacySqliteImporter');
const { getTrialBalanceReport } = await load('server/financialReports');
const { readHomeDashboard } = await load('server/homeDashboard');
const { stringifyFinancialJson } = await load('src/utils/financialJson');
const { parseFinancialJson } = await load('server/financialJson');
const hybrid = await load('src/hybrid/contracts');
const modulesMs = performance.now() - moduleStart;
const ws = sql.DEFAULT_WORKSPACE_ID;
const fixedTime = '2026-12-12T12:00:00.000Z';
const elapsed = start => Number((performance.now() - start).toFixed(3));
const memory = () => ({ ...process.memoryUsage(), peakRssKiB: process.resourceUsage().maxRSS });
const cents = n => Math.round(n * 100);
const sample = (measurements, label, operation) => {
  const start = performance.now();
  const result = operation();
  (measurements[label] ??= []).push(elapsed(start));
  return result;
};

// Fixture setup uses prepared inserts, never timed as posting API throughput.
// One pair is a credit purchase of two units of each of two SKUs followed by
// a credit sale of one unit of each. All movements have linked balanced GL.
function populate(db, size) {
  sql.ensureEmptyWorkspace(db, ws, 'تجريبي');
  const pairs = size / 16;
  // 14 per pair (2 documents, 4 lines, 2 journals, 6 legs); 7 fixed records
  // (workspace, ERP metadata, currency and 4 warehouses), remainder masters.
  const items = 4 * Math.floor((size - 14 * pairs - 7 - size / 100) / 4);
  const accounts = size - 14 * pairs - 7 - items;
  const parties = (accounts - 3) / 2;
  const account = db.prepare(`INSERT INTO accounts
    (id,workspace_id,code_number,name,category,system_posting_role,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?)`);
  const warehouse = db.prepare(`INSERT INTO warehouses (id,workspace_id,code_number,name,is_default,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?)`);
  const product = db.prepare(`INSERT INTO inventory_items
    (id,workspace_id,warehouse_id,name,sku,quantity,avg_cost,selling_price,valuation_minor,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const ledger = db.prepare(`INSERT INTO ledger_entries (id,workspace_id,account_id,account_name,kind,type_label,
    payment,direction,amount,document_number,warehouse_id,warehouse_name,invoice_content,entry_number,
    entry_date,doc_type,created_at_ms) VALUES (?,?,?,?,'invoice',?,'credit',?,?,?,?,?,'items',?,?,?,?)`);
  const line = db.prepare(`INSERT INTO invoice_lines
    (workspace_id,entry_id,inventory_item_id,warehouse_id,item_name,price,quantity,total,unit,
    unit_cost_at_sale,posted_base_units,posted_cost_minor) VALUES (?,?,?,?,?,?,?,?,'حبة',?,?,?)`);
  const header = db.prepare(`INSERT INTO journal_entries
    (id,workspace_id,source_ledger_id,entry_number,entry_date,total_debit_minor,total_credit_minor,created_at)
    VALUES (?,?,?,?,?,?,?,?)`);
  const leg = db.prepare(`INSERT INTO journal_entry_lines
    (workspace_id,journal_id,account_id,account_name,debit_minor,credit_minor) VALUES (?,?,?,?,?,?)`);
  const masters = [], stock = [], orders = [];
  const expected = { pairs, accounts, items, purchasesMinor: 0, salesMinor: 0, stockMinor: 0,
    turnoverMinor: 0, todaySalesMinor: 0, todayPurchasesMinor: 0 };
  sql.withTransaction(db, () => {
    db.prepare('UPDATE workspaces SET created_at=?,updated_at=? WHERE id=?').run(fixedTime,fixedTime,ws);
    db.prepare('UPDATE erp_meta SET updated_at=? WHERE workspace_id=?').run(fixedTime,ws);
    for (let id = 0; id < 4; id++) {
      warehouse.run('W'+id, ws, id+1, 'مخزن '+id, Number(id===0), fixedTime, fixedTime);
    }
    function addAccount(name, category, role = null) {
      const id = 'A' + masters.length;
      account.run(id,ws,masters.length+1,name,category,role,fixedTime,fixedTime);
      masters.push({id,name});
    }
    addAccount('المخزون','shop','inventory');
    addAccount('المبيعات','sales','revenue');
    addAccount('تكلفة البضاعة المباعة','purchases','cost');
    for (let i = 0; i < parties; i++) {
      addAccount('مورد تجريبي ' + i, 'purchases');
      addAccount('عميل تجريبي ' + i, 'clients');
    }
    for (let i = 0; i < items; i++) {
      stock.push({id:'I'+i,wh:i%4,name:'صنف تجريبي '+i,cost:1000+i%499,qty:0});
    }
    for (let i = 0; i < pairs; i++) {
      const wh = i % 4;
      const first = (8 * Math.floor(i / 4) + wh) % items;
      const batch = [stock[first],stock[(first+4)%items]];
      for (const item of batch) item.qty++;
      orders.push(batch);
    }
    for (const p of stock) {
      const value = p.cost * p.qty;
      expected.stockMinor += value;
      product.run(p.id,ws,'W'+p.wh,p.name,'QA-'+p.id,p.qty,p.cost/100,(p.cost+500)/100,value,fixedTime,fixedTime);
    }
    for (let i = 0; i < pairs; i++) {
      const date = new Date(Date.UTC(2026,0,1) + Math.floor(345*i/(pairs-1))*86400000);
      const iso = date.toISOString().slice(0,10);
      const batch = orders[i], wh = i % 4;
      const cost = batch[0].cost + batch[1].cost;
      for (const sale of [false,true]) {
        const number = i*2 + (sale ? 2 : 1);
        const doc = 'D'+number, journal = 'J'+number, qty = sale ? 1 : 2;
        const party = masters[3 + (i % parties)*2 + Number(sale)];
        const gross = sale ? cost+1000 : 2*cost;
        const turnover = sale ? gross+cost : gross;
        const instant = date.valueOf() + number;
        expected.turnoverMinor += turnover;
        expected[sale ? 'salesMinor' : 'purchasesMinor'] += gross;
        if (iso === fixedTime.slice(0,10)) expected[sale ? 'todaySalesMinor' : 'todayPurchasesMinor'] += gross;
        ledger.run(doc,ws,party.id,party.name,sale?'فاتورة بيع آجل':'فاتورة شراء آجل',sale?'debit':'credit',
          gross/100,'QA-'+doc,'W'+wh,'مخزن '+wh,number,iso,sale?2:3,instant);
        for (const p of batch) {
          assert.equal(p.wh,wh);
          const price = sale ? p.cost + 500 : p.cost;
          line.run(ws,doc,p.id,'W'+wh,p.name,price/100,qty,price*qty/100,sale?p.cost/100:0,qty,p.cost*qty);
        }
        header.run(journal,ws,doc,number,iso,turnover,turnover,new Date(instant).toISOString());
        const write = (account,debit,credit) => leg.run(ws,journal,account.id,account.name,debit,credit);
        if (sale) {
          write(party,gross,0); write(masters[1],0,gross);
          write(masters[2],cost,0); write(masters[0],0,cost);
        } else {
          write(masters[0],gross,0); write(party,0,gross);
        }
      }
    }
  });
  return expected;
}

function verify(db, expected, size) {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const counts = Object.fromEntries(UNIFIED_SQLITE_TABLES.map(table =>
    [table,db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n]));
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),size);
  assert.equal(counts.journal_entries, expected.pairs*2);
  assert.equal(counts.invoice_lines, expected.pairs*4);
  assert.equal(counts.journal_entry_lines, expected.pairs*6);
  assert.equal(counts.inventory_items,expected.items);
  assert.equal(counts.accounts,expected.accounts);
  const mismatches = db.prepare(`SELECT COUNT(*) AS n FROM (
    SELECT j.id FROM journal_entries j LEFT JOIN journal_entry_lines l ON j.id=l.journal_id
    GROUP BY j.id HAVING COUNT(l.id)<2 OR SUM(l.debit_minor)!=SUM(l.credit_minor)
      OR SUM(l.debit_minor)!=j.total_debit_minor OR SUM(l.credit_minor)!=j.total_credit_minor)`).get().n;
  assert.equal(mismatches,0);
  assert.equal(db.prepare('SELECT SUM(valuation_minor) AS n FROM inventory_items').get().n,expected.stockMinor);
  const sha256 = captureWorkspaceSnapshot(db,ws).sha256;
  return { sha256, counts };
}

async function run(size) {
  assert([10_000,50_000,100_000].includes(size));
  const directory = mkdtempSync(join(tmpdir(),'nasqo-web-perf-'));
  const file = join(directory,'source.sqlite');
  const timings = {}, mem = {initial:memory()}, bytes = {};
  const timed = (label,fn) => sample(timings,label,fn);
  const timedAsync = async (label,fn) => {
    const start = performance.now();
    const result = await fn();
    (timings[label] ??= []).push(elapsed(start));
    return result;
  };
  const open = where => sql.getSqliteDb(where);
  const close = () => sql.closeSqliteDb();
  let db;
  try {
    const fresh = timed('schemaInitEmpty',() => open(file));
    const expected = timed('seedFixture',() => populate(fresh,size));
    const original = verify(fresh,expected,size);
    close();
    bytes.sqliteFile = statSync(file).size;
    const cold = child('startup',file);
    assert.equal(cold.documents,expected.pairs*2);
    assert.equal(cold.items,expected.items);
    db = timed('schemaInitPopulated',() => open(file));
    const read = () => sql.getFullWorkspaceBundle(db,ws,true);
    const bundle = timed('firstBundleAfterReopen', read);
    for (let i = 0; i < 3; i++) assert.equal(timed('warmBundle',read).ledger.length,expected.pairs*2);
    const {stats,backups,...records} = bundle;
    const snapshot = {workspaceId:ws,...records};
    assert(hybrid.validateHybridSnapshot(snapshot).valid);
    const envelope = {protocolVersion:hybrid.HYBRID_PROTOCOL_VERSION,kind:'event',event:'snapshotUpdated',payload:snapshot};
    const encoded = timed('hybridEncode',() => stringifyFinancialJson(envelope));
    bytes.hybridSnapshotEventUtf8 = Buffer.byteLength(encoded);
    assert(timed('hybridDecodeAndValidate',() => hybrid.validateHybridInboundMessage(encoded)).valid);
    mem.afterHybrid = memory();
    const verifyHome = async () => {
      const home = await readHomeDashboard(db,ws,{currency:'ريال'},new Date(fixedTime));
      assert.equal(cents(home.kpis.find(k=>k.id==='sales').value),expected.todaySalesMinor);
      assert.equal(cents(home.kpis.find(k=>k.id==='purchases').value),expected.todayPurchasesMinor);
      bytes.dashboardUtf8 = Buffer.byteLength(JSON.stringify(home));
    };
    await timedAsync('dashboard', verifyHome);
    for (let i = 0; i < 9; i++) {
      const item = 'I'+(i*53 % expected.items);
      const detail = timed('invoiceById',()=>sql.fetchInvoiceDetail(db,ws,'D'+(i+1)));
      assert.equal(detail.lines.length,2);
      const page = timed('pageFirst',()=>sql.queryUnifiedTable(db,ws,'ledger_entries','',50,0));
      assert.equal(page.rows.length,50);
      assert.equal(page.total,expected.pairs*2);
      const tail = timed('pageLast',()=>sql.queryUnifiedTable(db,ws,'ledger_entries','',50,page.total-50));
      assert.equal(tail.rows.length,50);
      assert.notEqual(tail.rows[0].id,page.rows[0].id);
      const search = timed('arabicSearch',()=>sql.queryUnifiedTable(db,ws,'ledger_entries','عميل تجريبي',50,0));
      assert.equal(search.total,expected.pairs);
      const prices = timed('inventoryPriceLookup',()=>sql.getProductPriceStats(db,ws,item));
      assert(prices);
    }
    const report = timed('trialBalance',()=>getTrialBalanceReport(db,ws,{currency:'ريال'}));
    assert.equal(report.netDifference,0);
    assert.equal(cents(report.totalDebitTurnover),expected.turnoverMinor);
    assert.equal(cents(report.totalCreditTurnover),expected.turnoverMinor);
    const inventory = timed('inventoryReport',()=>sql.getInventoryMovementsReport(db,ws,{currency:'ريال'}));
    assert.equal(cents(inventory.totals.totalSales),expected.salesMinor);
    assert.equal(cents(inventory.totals.totalPurchases),expected.purchasesMinor);
    assert.equal(cents(inventory.totals.totalRemainingValue),expected.stockMinor);
    const filtered = timed('warehouseDateFilter',()=>sql.getInventoryMovementsReport(db,ws,
      {currency:'ريال',warehouseId:'W1',fromDate:'2026-07-01',toDate:'2026-12-12'}));
    assert(filtered.totals.totalSales>0 && filtered.totals.totalSales<inventory.totals.totalSales);
    mem.afterReports = memory();

    // Bounded read soak. Capture every operation and GC-normalized checkpoints.
    const checkpoints = [], sessionStart = performance.now();
    for(let i=0;i<=300;i++){
      if(i%50===0){
        global.gc?.();
        checkpoints.push({operations:i,elapsedMs:elapsed(sessionStart),memory:memory()});
      }
      if(i===300) break;
      if(i%3===0){
        const entry = timed('sessionInvoice',()=>sql.fetchInvoiceDetail(db,ws,'D'+(1+(i*37)%(expected.pairs*2))));
        assert.equal(entry.lines.length,2);
      } else if(i%3===1){
        const page = timed('sessionPage',()=>sql.queryUnifiedTable(db,ws,'inventory_items','',25,(i*11)%(expected.items-25)));
        assert.equal(page.rows.length,25);
      } else {
        const result = timed('sessionSearch',()=>sql.queryUnifiedTable(db,ws,'ledger_entries','مورد تجريبي',25,0));
        assert.equal(result.total,expected.pairs);
      }
    }
    await timedAsync('dashboardAfterSoak',verifyHome);
    assert.equal(captureWorkspaceSnapshot(db,ws).sha256,original.sha256);
    const json = timed('jsonBackupWithEncode',()=>stringifyFinancialJson(sql.exportWorkspaceJsonBackup(db,ws)));
    bytes.jsonBackupUtf8 = Buffer.byteLength(json);
    const sqlite = await timedAsync('sqliteBackup',()=>sql.exportCleanSqliteSnapshotBytes(db,join(directory,'portable.sqlite'),ws));
    bytes.sqliteBackup = sqlite.byteLength;
    mem.afterBackup = memory();
    close();
    const restored = {};
    for(const format of ['json','sqlite']){
      const dest = join(directory,format+'-restored.sqlite');
      db = open(dest);
      sql.ensureEmptyWorkspace(db,ws);
      if(format==='json'){
        const payload = timed('jsonDecode',()=>parseFinancialJson(json));
        timed('jsonRestore',()=>sql.restoreUnifiedJsonBundle(db,ws,payload));
      } else {
        timed('sqliteRestore',()=>importLegacySqliteIntoUnifiedDb(db,sqlite,{workspaceId:ws,replaceExisting:true}));
      }
      close();
      db = timed(format+'Reopen',()=>open(dest));
      const check = verify(db,expected,size);
      assert.equal(check.sha256,original.sha256);
      restored[format] = check.sha256;
      mem[format+'Restored'] = memory();
      close();
    }
    const summaryMs = Object.fromEntries(Object.entries(timings).map(([label,raw])=>{
      const sorted = [...raw].sort((a,b)=>a-b);
      return [label,{n:raw.length,p50:sorted[Math.ceil(raw.length*0.5)-1],p95:sorted[Math.ceil(raw.length*0.95)-1],max:sorted.at(-1)}];
    }));
    return {size,expected,original,restored,cold,bytes,rawMs:timings,summaryMs,mem,checkpoints};
  } finally {
    close();
    rmSync(directory,{recursive:true,force:true});
  }
}

function child(mode,arg) {
  return JSON.parse(execFileSync(process.execPath,[...process.execArgv,script,mode,String(arg)],
    {encoding:'utf8',stdio:['ignore','pipe','inherit'],maxBuffer:8*1024*1024}));
}
const [mode,arg] = process.argv.slice(2);
if(mode==='startup'){
  const db = sql.getSqliteDb(arg);
  const ready = process.uptime()*1000;
  const bundle = sql.getFullWorkspaceBundle(db,ws,true);
  const firstBundle = process.uptime()*1000;
  sql.closeSqliteDb();
  console.log(JSON.stringify({modulesMs,nodeStartToOpenMs:ready,nodeStartToFirstBundleMs:firstBundle,
    documents:bundle.ledger.length,items:bundle.inventory.length}));
} else if(mode==='scale'){
  console.log(JSON.stringify(await run(Number(arg))));
} else {
  const meta = {
    gate:'PERF-001',source:execFileSync('git',['-C',target,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    command:'QA_TARGET=/path/to/source node --experimental-strip-types --expose-gc web-perf.mjs',
    platform:platform(),release:release(),arch:arch(),cpu:cpus()[0]?.model,parallelism:availableParallelism(),
    totalMemoryBytes:totalmem(),freeAtStartBytes:freemem(),node:process.version,v8:process.versions.v8,
    sqlite:process.versions.sqlite,schema:SQLITE_SCHEMA_VERSION,gcExposed:!!global.gc,
    scope:'Isolated synthetic server service calls. No HTTP, Android, browser rendering or production data.',
    startup:'Cold = fresh Node process through populated DB initialization and first workspace read. OS cache not cleared. Warm = same process and connection.',
    bridge:'UTF-8 size of a validated Hybrid snapshotUpdated envelope assembled from real server rows. No physical bridge transfer measured.',
    report:'Per scale: 4 warehouses, one currency, two-item credit purchases and subsequent sales, linked double-entry journals, fixed 2026-01-01 to 2026-12-12.',
    stability:'300 consecutive operations per scale. This short soak cannot establish multi-hour stability.',
    correctness:'Exact trial balance and inventory totals, integrity and FK checks, ordered workspace snapshot checksum equality after both formats are restored and reopened.',
    units:'Milliseconds. Memory in bytes except peakRssKiB. Raw samples for all timed calls. No acceptance thresholds assumed.',
    notVerified:['Android frame timing','physical device','native bridge transport','multi-hour stability'],
  };
  try {meta.cgroupMemoryMax = readFileSync('/sys/fs/cgroup/memory.max','utf8').trim();} catch {}
  const results = [];
  for(const size of [10000,50000,100000]){
    const result = child('scale',size);
    results.push(result);
    console.error('Verified',size,'rows. Trial balance ms:',result.rawMs.trialBalance[0], 'JSON restore ms:',result.rawMs.jsonRestore[0]);
  }
  console.log(JSON.stringify({meta,results},null,2));
}
