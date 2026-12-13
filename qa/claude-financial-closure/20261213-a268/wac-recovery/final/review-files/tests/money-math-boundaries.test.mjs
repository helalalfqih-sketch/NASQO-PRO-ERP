import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseErpNumber} from '../src/erpInput.ts';
import {getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow, insertJournalEntryRow, exportWorkspaceJsonBackup, SqliteValidationError, DEFAULT_WORKSPACE_ID as w} from '../server/sqliteDb.ts';
import assert from "node:assert/strict";
import test from "node:test";
import * as server from "../server/moneyMath.ts";
import * as client from "../src/utils/moneyMath.ts";

for (const [name, math] of [["server", server], ["client", client]]) {
  test(`${name}: exact safe minor-unit boundary in both signs`, () => {
    assert.equal(math.toMinorUnits("90071992547409.91"), Number.MAX_SAFE_INTEGER);
    assert.equal(math.toMinorUnits("-90071992547409.91"), -Number.MAX_SAFE_INTEGER);
    for (const raw of ["90071992547409.92", "90071992547409.93", "-90071992547409.92", "-90071992547409.93"]) {
      assert.throws(() => math.toMinorUnits(raw), RangeError);
    }
  });
  test(`${name}: reject unsafe arithmetic results`, () => {
    assert.throws(() => math.roundMoney("90071992547409.93"), RangeError);
    assert.throws(() => math.mulMoney("90071992547409.93", 1), RangeError);
    assert.throws(() => math.divMoney("90071992547409.93", 1), RangeError);
    assert.throws(() => math.computeWeightedAverageCost(1, 1e14, 1, 1e14), RangeError);
    assert.throws(() => math.addMoney(6e13, 6e13), RangeError);
    assert.throws(() => math.subMoney(-6e13, 6e13), RangeError);
    assert.throws(() => math.fromMinorUnits(Number.MAX_SAFE_INTEGER + 1), RangeError);
    assert.throws(() => math.fromMinorUnits(Infinity), RangeError);
  });
  test(`${name}: reject lossy major-unit representation even for safe minor integers`, () => {
    assert.throws(() => math.roundMoney("90071992547409.91"), RangeError);
    assert.throws(() => math.fromMinorUnits(-Number.MAX_SAFE_INTEGER), RangeError);
    const representable = 9007199254740990;
    assert.equal(math.toMinorUnits(math.fromMinorUnits(representable)), representable);
  });
  test(`${name}: preserve normal rounding and financial operations`, () => {
    assert.equal(math.roundMoney(1.005), 1.01);
    assert.equal(math.roundMoney(-1.005), -1.01);
    assert.equal(math.toMinorUnits("١٬٢٣٤٫٥٦"), 123456);
    assert.equal(math.addMoney(0.1, 0.2), 0.3);
    assert.equal(math.subMoney(10, 0.01), 9.99);
    assert.equal(math.mulMoney(2.5, 3.05), 7.63);
    assert.equal(math.divMoney(1, 3), 0.33);
    assert.equal(math.computeExactLineNet(2, 5, 1.25), 8.75);
    assert.equal(math.computeWeightedAverageCost(2, 10, 2, 12), 11);
    assert.equal(math.fromMinorUnits(1234), 12.34);
  });
}

test("client: exact aggregation rejects unsafe totals", () => {
  assert.equal(client.sumMoney([0.1, 0.2, 0.3]), 0.6);
  assert.throws(() => client.sumMoney([6e13, 6e13]), RangeError);
});

test("server: journal precision rejection retains the domain error contract and all stored rows", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow,
    insertJournalEntryRow, reverseJournalEntryRow, exportWorkspaceJsonBackup,
    SqliteValidationError, DEFAULT_WORKSPACE_ID: w } = await import("../server/sqliteDb.ts");
  const dir = mkdtempSync(join(tmpdir(), "nasqo-journal-precision-"));
  try {
    const db = getSqliteDb(join(dir, "qa.sqlite"));
    ensureEmptyWorkspace(db, w);
    const debit = upsertAccountRow(db, w, { name: "QA Debit", category: "shop", currency: "ريال" });
    const credit = upsertAccountRow(db, w, { name: "QA Credit", category: "shop", currency: "ريال" });
    const before = exportWorkspaceJsonBackup(db, w).sqliteSnapshot;
    const post = (lines) => insertJournalEntryRow(db, w, { entryDate: "2026-11-01", currency: "ريال", lines });
    const rejects = (lines, message) => {
      assert.throws(() => post(lines), error =>
        error instanceof SqliteValidationError && error.status === 400 && message.test(error.message));
      assert.deepEqual(exportWorkspaceJsonBackup(db, w).sqliteSnapshot, before);
    };
    for (const amount of [100_000_000_000_000, "90071992547409.93", "90071992547409.91"]) {
      rejects([{ accountId: debit.id, debit: amount }, { accountId: credit.id, credit: amount }], /الدقة النقدية/);
    }
    rejects([
      { accountId: debit.id, debit: 50_000_000_000_000 }, { accountId: debit.id, debit: 50_000_000_000_000 },
      { accountId: credit.id, credit: 50_000_000_000_000 }, { accountId: credit.id, credit: 50_000_000_000_000 },
    ], /إجمالي القيد اليومي/);
    const saved = post([{ accountId: debit.id, debit: 0.1 }, { accountId: debit.id, debit: 0.2 },
      { accountId: credit.id, credit: 0.3 }]);
    assert.equal(saved.totalDebit, 0.3);
    assert.equal(reverseJournalEntryRow(db, w, saved.id).reversal.totalCredit, 0.3);
  } finally {
    closeSqliteDb();
    rmSync(dir, { recursive: true, force: true });
  }
});


const invalid = ['1,23', '1 2', '١٬٢٣', '1,,234', '1,234,56', '1٬234,567', '1٬234.56', '1,234٫56', '1.2.3', '--1', '1-2', '12abc', '0x10', '1e6', '1e999999999', '', '  ', 'NaN', 'Infinity', '1\u200b2', '9'.repeat(257), null, undefined, true, {}, NaN, Infinity];
const valid = [['1,234.56', 123456], ['١٬٢٣٤٫٥٦', 123456], ['۱٬۲۳۴٫۵۶', 123456], ['۱۲.۵', 1250], ['-١٢٫٣٤', -1234], [' +2. ', 200], ['.5', 50], ['٫٥', 50], [0,0], [1.005,101], [1e-7,0], ['0.00',0]];

for (const [name, math] of [['server', server], ['client', client]]) {
  test(`${name}: malformed input never normalizes to a financial value`, () => {
    for (const raw of invalid) {
      assert.equal(math.parseExactDecimal(raw), null, String(raw));
      assert.equal(math.isStrictlyFiniteNumeric(raw), false, String(raw));
    }
  });
  test(`${name}: required financial arithmetic rejects invalid operands`, () => {
    for (const raw of ['1,23', '1 2', '١٬٢٣', 'x', '', NaN, null, undefined]) {
      assert.throws(() => math.toMinorUnits(raw), TypeError, String(raw));
      assert.throws(() => math.roundMoney(raw), TypeError, String(raw));
      assert.throws(() => math.mulMoney(raw, 1), TypeError, String(raw));
      assert.throws(() => math.mulMoney(1, raw), TypeError, String(raw));
      assert.throws(() => math.divMoney(raw, 1), TypeError, String(raw));
      assert.throws(() => math.divMoney(1, raw), TypeError, String(raw));
    }
  });
  test(`${name}: valid locale grammar and native scientific number representation are preserved`, () => {
    for (const [raw, minor] of valid) {
      assert.equal(math.isStrictlyFiniteNumeric(raw), true, String(raw));
      assert.equal(math.toMinorUnits(raw), minor, String(raw));
    }
  });
  test(`${name}: reject zero denominator and fractional minor units`, () => {
    assert.throws(() => math.divMoney(1, 0), /صفر/);
    assert.throws(() => math.fromMinorUnits(12.5), RangeError);
  });
}

test('client/server numeric grammar and exact parse are identical over deterministic cases', () => {
  const alphabet = ['0', '1', '٢', '۳', '.', '٫', ',', '٬', '+', '-', ' ', 'e'];
  for (let n = 0; n < 1728; n++) {
    const raw = alphabet[n % 12] + alphabet[Math.floor(n / 12) % 12] + alphabet[Math.floor(n / 144) % 12];
    assert.deepEqual(server.parseExactDecimal(raw), client.parseExactDecimal(raw), raw);
  }
});

test('editor rejects ambiguous or lossy decimal strings, preserves legitimate formatting', () => {
  for (const raw of ['1,23', '١٬٢٣', '1 2', '1,234٫56', '90071992547409.93', '0.10000000000000001']) assert.throws(() => parseErpNumber(raw, 'المبلغ'), /المبلغ/, raw);
  for (const [raw, amount] of [['1,234.56',1234.56], ['١٬٢٣٤٫٥٦',1234.56], ['۱۲.۵',12.5], ['2.',2], ['.5',0.5], ['0',0]]) assert.equal(parseErpNumber(raw,'المبلغ'), amount);
});

test('actual journal service rejects malformed inputs atomically and preserves legitimate locale amounts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-strict-journal-'));
  try {
    const db = getSqliteDb(join(dir, 'qa.sqlite'));
    ensureEmptyWorkspace(db,w);
    const a = upsertAccountRow(db,w,{name:'QA Debit',category:'shop',currency:'ريال'});
    const b = upsertAccountRow(db,w,{name:'QA Credit',category:'shop',currency:'ريال'});
    const before = exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    const post = (amount, rate = 1) => insertJournalEntryRow(db,w,{entryDate:'2026-11-01',currency:'ريال',exchangeRate:rate,lines:[{accountId:a.id,debit:amount},{accountId:b.id,credit:amount}]});
    for (const raw of ['1,23','1 2','١٬٢٣','1,,234','x','','1e6','-٠٫٠٠١']) {
      assert.throws(()=>post(raw), e=>e instanceof SqliteValidationError && e.status===400, String(raw));
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before, String(raw));
    }
    for (const raw of ['1,23','1 2','١٬٢٣','x','1e6']) {
      assert.throws(()=>post(1,raw),e=>e instanceof SqliteValidationError && e.status===400,String(raw));
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before,String(raw));
    }
    const saved = post('١٬٢٣٤٫٥٦','١٫٠');
    assert.equal(saved.totalDebit,1234.56);
    assert.equal(saved.totalCredit,1234.56);
    assert.equal(saved.exchangeRate,1);
  } finally { closeSqliteDb(); rmSync(dir,{recursive:true,force:true}); }
});

test('ledger and transfer services validate before normalization and preserve valid locale values', async () => {
  const {insertLedgerEntryRow, updateLedgerEntryRow, insertCashTransferAtomic} = await import('../server/sqliteDb.ts');
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-strict-documents-'));
  try {
    const db = getSqliteDb(join(dir, 'qa.sqlite'));
    ensureEmptyWorkspace(db,w);
    const a = upsertAccountRow(db,w,{name:'QA A',category:'clients',currency:'ريال'});
    const b = upsertAccountRow(db,w,{name:'QA B',category:'clients',currency:'ريال'});
    const base = {accountId:a.id,accountName:a.name,kind:'invoice',direction:'debit',payment:'credit',currency:'ريال',entryDate:'2026-11-01',invoiceContent:'free',amount:12.5,lines:[{itemName:'QA Service',quantity:1,price:12.5,total:12.5}]};
    const snapshot = () => exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    const rejects = action => {
      const before = snapshot();
      assert.throws(action, e => e instanceof SqliteValidationError && e.status===400);
      assert.deepEqual(snapshot(),before);
    };
    for (const [field, raw] of [['amount','1,23'],['discount','1 2'],['taxAmount','١٬٢٣'],['paidAmount','1e6'],['exchangeRate','0x10'],['amount','90071992547409.93'],['amount','90071992547409.91']]) {
      rejects(()=>insertLedgerEntryRow(db,w,{...base,[field]:raw}));
    }
    for (const [field,raw] of [['quantity','1,23'],['price','1 2'],['discount','١٬٢٣'],['bonus','x'],['price','90071992547409.93'],['quantity','1.00000000000000001']]) {
      rejects(()=>insertLedgerEntryRow(db,w,{...base,lines:[{...base.lines[0],[field]:raw}]}));
    }
    rejects(()=>insertLedgerEntryRow(db,w,{...base,lines:[{itemName:'',quantity:false,price:0}]}));
    rejects(()=>insertLedgerEntryRow(db,w,{...base,amount:undefined,lines:[{itemName:'QA 1',quantity:1,price:5e13},{itemName:'QA 2',quantity:1,price:5e13}]}));
    const invoice = insertLedgerEntryRow(db,w,{...base,amount:'١٬٢٣٤٫٥٦',exchangeRate:'١٫٠',lines:[{itemName:'QA Service',quantity:'۱',price:'١٬٢٣٤٫٥٦',total:1234.56}]});
    assert.equal(invoice.amount,1234.56);
    assert.equal(invoice.exchangeRate,1);
    const draft = insertLedgerEntryRow(db,w,{...base,postingStatus:'draft'});
    rejects(()=>updateLedgerEntryRow(db,w,draft.id,{...base,amount:'1,23'}));
    const updated = updateLedgerEntryRow(db,w,draft.id,{...base,amount:'١٢٫٥٠',lines:[{...base.lines[0],quantity:'۱',price:'١٢٫٥'}]});
    assert.equal(updated.amount,12.5);
    const transfer = {fromAccountId:a.id,toAccountId:b.id,fromCurrency:'ريال',toCurrency:'ريال',entryDate:'2026-11-01',amount:12.5};
    for (const raw of ['1,23','1 2','١٬٢٣','90071992547409.93','90071992547409.91']) rejects(()=>insertCashTransferAtomic(db,w,{...transfer,amount:raw}));
    rejects(()=>insertCashTransferAtomic(db,w,{...transfer,exchangeRate:'1e6'}));
    const moved = insertCashTransferAtomic(db,w,{...transfer,amount:'١٢٫٥٠',exchangeRate:'۱'});
    assert.equal(moved.convertedAmount,12.5);
    assert.equal(moved.outEntry.amount,12.5);
    assert.equal(moved.inEntry.amount,12.5);
  } finally { closeSqliteDb(); rmSync(dir,{recursive:true,force:true}); }
});

test('master data and catalog import reject malformed numbers atomically without changing approved cost', async () => {
  const {upsertCurrencyRow, upsertWarehouseRow, insertInventoryItemRow, updateInventoryItemRow,
    batchUpdateInventoryItemRows, updateInventoryCatalogRow, importInventoryCatalogRows} = await import('../server/sqliteDb.ts');
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-strict-catalog-'));
  try {
    const db = getSqliteDb(join(dir,'qa.sqlite'));
    ensureEmptyWorkspace(db,w);
    const wh = upsertWarehouseRow(db,w,{name:'QA Warehouse'});
    const snapshot = () => exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    const rejects = action => {
      const before = snapshot();
      assert.throws(action, e => e instanceof SqliteValidationError && e.status===400);
      assert.deepEqual(snapshot(),before);
    };
    const account = {name:'QA Account',category:'clients',currency:'ريال'};
    for (const field of ['openingBalance','creditLimit']) for (const raw of ['1,23','x','90071992547409.93']) rejects(()=>upsertAccountRow(db,w,{...account,[field]:raw}));
    assert.equal(upsertAccountRow(db,w,{...account,openingBalance:'١٢٫٥٠'}).openingBalance,12.5);
    for (const raw of ['0x10','1 2',true,'1e6']) rejects(()=>upsertCurrencyRow(db,w,{name:'QA FX',ratePrimary:raw}));
    assert.equal(upsertCurrencyRow(db,w,{name:'QA FX',ratePrimary:'١٫٢٥'}).ratePrimary,1.25);
    const card = {name:'QA Card',warehouseId:wh.id,unit:'حبة',quantity:0,avgCost:0.123456789};
    for (const field of ['quantity','avgCost','sellingPrice','minThreshold']) rejects(()=>insertInventoryItemRow(db,w,{...card,[field]:'1,23'}));
    rejects(()=>insertInventoryItemRow(db,w,{...card,unit2:'box',count2:'0x10'}));
    const saved = insertInventoryItemRow(db,w,card);
    rejects(()=>updateInventoryItemRow(db,w,saved.id,{...card,quantity:'x'}));
    rejects(()=>batchUpdateInventoryItemRows(db,w,[{item:saved,quantity:'١٬٢٣'}]));
    rejects(()=>updateInventoryCatalogRow(db,w,saved.id,{...card,sellingPrice:'1e6'}));
    const edited = updateInventoryCatalogRow(db,w,saved.id,{...card,sellingPrice:'١٢٫٥'});
    assert.equal(edited.avgCost,0.123456789);
    assert.equal(edited.sellingPrice,12.5);
    const imported = {name:'QA Valid',unit:'حبة',sellingPrice:'١٢٫٥',catalogReferenceCost:10,sku:'QA-A'};
    for (const [field,raw] of [['sellingPrice','x'],['sprice2','1,23'],['minThreshold','1 2'],['count2','0x10'],['catalogReferenceCost',1e14]]) {
      rejects(()=>importInventoryCatalogRows(db,w,[imported,{...imported,name:'QA Invalid',sku:'QA-B',unit2:'box',count2:2,[field]:raw}],{mode:'skip'}));
    }
    const result=importInventoryCatalogRows(db,w,[imported],{mode:'skip'});
    assert.equal(result.inserted,1);
    assert.equal(db.prepare('SELECT selling_price FROM inventory_items WHERE sku=?').get('QA-A').selling_price,12.5);
  } finally { closeSqliteDb(); rmSync(dir,{recursive:true,force:true}); }
});

test('exact and legacy restore reject invalid monetary records before replacing a workspace', async () => {
  const { restoreUnifiedJsonBundle } = await import('../server/sqliteDb.ts');
  const { snapshotFromTables } = await import('../server/workspaceSnapshot.ts');
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-strict-restore-'));
  try {
    const db = getSqliteDb(join(dir, 'qa.sqlite'));
    ensureEmptyWorkspace(db, w);
    upsertAccountRow(db, w, { name: 'QA restore seed', openingBalance: 12.5 });
    const backup = exportWorkspaceJsonBackup(db, w);
    const reject = (invalid) => {
      assert.throws(() => restoreUnifiedJsonBundle(db, w, invalid), err => err instanceof SqliteValidationError);
      assert.deepEqual(exportWorkspaceJsonBackup(db, w).sqliteSnapshot, backup.sqliteSnapshot);
    };
    for (const amount of ['1,23', '12.5', 9e14]) {
      const tables = structuredClone(backup.sqliteSnapshot.tables);
      tables.accounts[0].opening_balance = amount;
      reject({...backup, sqliteSnapshot: snapshotFromTables(tables)});
    }
    const legacy = structuredClone(backup);
    delete legacy.sqliteSnapshot;
    legacy.accounts[0].creditLimit = '1 2';
    reject(legacy);
    legacy.accounts[0].creditLimit = 9e14;
    reject(legacy);
    restoreUnifiedJsonBundle(db, w, backup);
    assert.deepEqual(exportWorkspaceJsonBackup(db, w).sqliteSnapshot, backup.sqliteSnapshot);
  } finally { closeSqliteDb(); rmSync(dir,{recursive:true,force:true}); }
});

// Synthetic archive tests exercise real import/restore services, never user files.
const legacyFields = {dain:'1234.56', lim:'0.00', cost:'0.123456789', lineAmount:'2', rate:'0.00001'};
function withLegacyDb(run) {
  const dir=mkdtempSync(join(tmpdir(),'nasqo-legacy-finance-'));
  try {
    const db=getSqliteDb(join(dir,'live.sqlite'));
    ensureEmptyWorkspace(db,w);
    upsertAccountRow(db,w,{name:'QA live before import',openingBalance:12.5});
    return run(db,dir);
  } finally { closeSqliteDb(); rmSync(dir,{recursive:true,force:true}); }
}
async function legacySqliteBytes(dir, fields) {
  const {DatabaseSync}=await import('node:sqlite');
  const {readFileSync,unlinkSync}=await import('node:fs');
  const path=join(dir,'source.sqlite');
  const db=new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE boxes(id INTEGER PRIMARY KEY,name TEXT);
      CREATE TABLE customers(id INTEGER PRIMARY KEY,name TEXT,type INTEGER,lim TEXT);
      CREATE TABLE stores(id INTEGER PRIMARY KEY,name TEXT);
      CREATE TABLE currencies(id INTEGER PRIMARY KEY,name TEXT);
      CREATE TABLE products(id INTEGER PRIMARY KEY,name TEXT,unit TEXT,price TEXT,price2 TEXT);
      CREATE TABLE input_move(id INTEGER PRIMARY KEY,per_id INTEGER,bill_type INTEGER,cur INTEGER,year INTEGER,month INTEGER,day INTEGER,dain TEXT,madin TEXT,curprice TEXT);
      CREATE TABLE bill_details(id INTEGER PRIMARY KEY,bill_id INTEGER,prod_id INTEGER,store_id INTEGER,amount TEXT,price TEXT,total TEXT);
      INSERT INTO boxes VALUES(1,'العملاء'); INSERT INTO stores VALUES(3,'QA archive warehouse'); INSERT INTO currencies VALUES(1,'ريال');`);
    db.prepare("INSERT INTO customers VALUES(10,'QA archive account',1,?)").run(fields.lim);
    db.prepare("INSERT INTO products VALUES(20,'QA archive item','حبة','5',?)").run(fields.cost);
    db.prepare("INSERT INTO input_move VALUES(30,10,2,1,2026,11,1,?,'0',?)").run(fields.dain,fields.rate);
    db.prepare("INSERT INTO bill_details VALUES(40,30,20,3,?,'5','10')").run(fields.lineAmount);
  } finally {db.close();}
  const bytes=readFileSync(path); unlinkSync(path); return bytes;
}
function legacySqlDump(fields) {
  return `CREATE TABLE \`boxes\` (\`id\` int,\`name\` text);
INSERT INTO \`boxes\` VALUES(1,'العملاء');
CREATE TABLE \`accounts\` (\`id\` int,\`name\` text,\`box_id\` int,\`lim\` text);
INSERT INTO \`accounts\` VALUES(10,'QA archive account',1,'${fields.lim}');
CREATE TABLE \`stores\` (\`id\` int,\`name\` text);
INSERT INTO \`stores\` VALUES(3,'QA archive warehouse');
CREATE TABLE \`currencies\` (\`id\` int,\`name\` text);
INSERT INTO \`currencies\` VALUES(1,'ريال');
CREATE TABLE \`products\` (\`id\` int,\`name\` text,\`unit\` text,\`sell_price\` text,\`buy_price\` text);
INSERT INTO \`products\` VALUES(20,'QA archive item','حبة','5','${fields.cost}');
CREATE TABLE \`bounds\` (\`id\` int,\`acc_id\` int,\`doc_type\` int,\`cur_id\` int,\`date\` text,\`dain\` text,\`madin\` text,\`curprice\` text);
INSERT INTO \`bounds\` VALUES(30,10,2,1,'2026-11-01','${fields.dain}','0','${fields.rate}');
CREATE TABLE \`bill_details\` (\`id\` int,\`bill_id\` int,\`prod_id\` int,\`store_id\` int,\`amount\` text,\`price\` text,\`total\` text);
INSERT INTO \`bill_details\` VALUES(40,30,20,3,'${fields.lineAmount}','5','10');`;
}

for(const kind of ['sqlite','sql']) {
  test(`legacy ${kind} rejects malformed financial source fields without replacing live data`,async()=>{
    const {importLegacySqliteIntoUnifiedDb}=await import('../server/legacySqliteImporter.ts');
    const {importSmartProSqlDump}=await import('../server/smartproSqlImporter.ts');
    const dir=mkdtempSync(join(tmpdir(),'nasqo-legacy-invalid-'));
    try {
      const db=getSqliteDb(join(dir,'live.sqlite'));
      ensureEmptyWorkspace(db,w);
      upsertAccountRow(db,w,{name:'QA live before import',openingBalance:12.5});
      const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
      for(const [field,raw] of [['dain','1,23'],['dain','1 2'],['dain','١٬٢٣'],['lim','bad'],['cost','90071992547409.93'],['lineAmount','1e999999999'],['rate','0x10']]) {
        const data={...legacyFields,[field]:raw};
        const source=kind==='sqlite'?await legacySqliteBytes(dir,data):legacySqlDump(data);
        assert.throws(()=>kind==='sqlite'?importLegacySqliteIntoUnifiedDb(db,source,{workspaceId:w,replaceExisting:true}):importSmartProSqlDump(db,source,{workspaceId:w,replaceExisting:true}),e=>e instanceof SqliteValidationError,`${kind} ${field}`);
        assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before,`${kind} ${field}`);
      }
    } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
  });
  test(`legacy ${kind} preserves valid archive decimal, exponent, precise cost and small rate`,async()=>{
    const {importLegacySqliteIntoUnifiedDb}=await import('../server/legacySqliteImporter.ts');
    const {importSmartProSqlDump}=await import('../server/smartproSqlImporter.ts');
    const dir=mkdtempSync(join(tmpdir(),'nasqo-legacy-valid-'));
    try {
      const db=getSqliteDb(join(dir,'live.sqlite'));
      const data={...legacyFields,dain:'١٬٢٣٤٫٥٦',lim:'1.25e1',rate:'1e-5'};
      const source=kind==='sqlite'?await legacySqliteBytes(dir,data):legacySqlDump(data);
      if(kind==='sqlite')importLegacySqliteIntoUnifiedDb(db,source,{workspaceId:w,replaceExisting:true});
      else importSmartProSqlDump(db,source,{workspaceId:w,replaceExisting:true});
      const acc=db.prepare("SELECT credit_limit FROM accounts WHERE name='QA archive account'").get();
      const inv=db.prepare("SELECT avg_cost FROM inventory_items WHERE name='QA archive item'").get();
      const row=db.prepare("SELECT amount,raw_dain,exchange_rate FROM ledger_entries WHERE legacy_id=30").get();
      assert.equal(acc.credit_limit,12.5);
      assert.equal(inv.avg_cost,0.123456789);
      assert.equal(row.amount,1234.56);
      assert.equal(row.raw_dain,1234.56);
      assert.equal(row.exchange_rate,0.00001);
    } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
  });
}

test('legacy JSON and exact snapshots preserve a legitimate historical exchange rate below the new-entry floor',async()=>{
  const {insertLedgerEntryRow,restoreUnifiedJsonBundle}=await import('../server/sqliteDb.ts');
  withLegacyDb(db=>{
    const acc=upsertAccountRow(db,w,{name:'QA historical account'});
    const entry=insertLedgerEntryRow(db,w,{accountId:acc.id,accountName:acc.name,kind:'voucher',direction:'debit',payment:'balance',amount:100,currency:'ريال',exchangeRate:1,entryDate:'2026-11-01'});
    // A historical below-floor rate must be identical on both sides of
    // the live voucher-to-journal link, otherwise the snapshot is corrupt.
    db.prepare('UPDATE ledger_entries SET exchange_rate=? WHERE id=?').run(0.00001,entry.id);
    assert.equal(db.prepare('UPDATE journal_entries SET exchange_rate=? WHERE source_ledger_id=?').run(0.00001,entry.id).changes,1);
    const backup=exportWorkspaceJsonBackup(db,w);
    const rate=()=>db.prepare('SELECT exchange_rate FROM ledger_entries WHERE id=?').get(entry.id).exchange_rate;
    restoreUnifiedJsonBundle(db,w,backup);
    assert.equal(rate(),0.00001);
    assert.equal(db.prepare('SELECT exchange_rate FROM journal_entries WHERE source_ledger_id=?').get(entry.id).exchange_rate,0.00001);
    const legacy=structuredClone(backup);delete legacy.sqliteSnapshot;
    restoreUnifiedJsonBundle(db,w,legacy);
    assert.equal(rate(),0.00001);
  });
});

test('new financial text rejects scientific notation and current ledger rate floor rejects instead of clamping',async()=>{
  const {insertLedgerEntryRow,insertCashTransferAtomic}=await import('../server/sqliteDb.ts');
  withLegacyDb(db=>{
    const a=upsertAccountRow(db,w,{name:'QA rate A'}),b=upsertAccountRow(db,w,{name:'QA rate B'});
    const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    const base={accountId:a.id,accountName:a.name,kind:'voucher',direction:'debit',payment:'balance',amount:100,currency:'ريال',entryDate:'2026-11-01'};
    assert.throws(()=>insertLedgerEntryRow(db,w,{...base,exchangeRate:'1e-4'}),SqliteValidationError);
    assert.throws(()=>insertLedgerEntryRow(db,w,{...base,exchangeRate:'0.00001'}),SqliteValidationError);
    assert.throws(()=>insertCashTransferAtomic(db,w,{fromAccountId:a.id,toAccountId:b.id,fromCurrency:'ريال',toCurrency:'ريال',amount:100,exchangeRate:0.00001,entryDate:'2026-11-01'}),SqliteValidationError);
    assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
    const saved=insertLedgerEntryRow(db,w,{...base,exchangeRate:'0.0001'});
    assert.equal(saved.exchangeRate,0.0001);
  });
});

for (const kind of ['sqlite','sql']) {
  test(`legacy ${kind} rejects a negative exchange rate before replacing records`,async()=>{
    const {importLegacySqliteIntoUnifiedDb}=await import('../server/legacySqliteImporter.ts');
    const {importSmartProSqlDump}=await import('../server/smartproSqlImporter.ts');
    const dir=mkdtempSync(join(tmpdir(),'nasqo-legacy-rate-'));
    try {
      const db=getSqliteDb(join(dir,'live.sqlite'));
      ensureEmptyWorkspace(db,w);
      upsertAccountRow(db,w,{name:'QA existing account',openingBalance:5});
      const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
      const data={...legacyFields,rate:'-0.001'};
      const source=kind==='sqlite'?await legacySqliteBytes(dir,data):legacySqlDump(data);
      assert.throws(()=>kind==='sqlite'?importLegacySqliteIntoUnifiedDb(db,source,{workspaceId:w,replaceExisting:true}):importSmartProSqlDump(db,source,{workspaceId:w,replaceExisting:true}),SqliteValidationError);
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
    } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
  });
}

test('legacy JSON and exact snapshot restore reject negative exchange rates without changing data',async()=>{
  const {insertLedgerEntryRow,restoreUnifiedJsonBundle}=await import('../server/sqliteDb.ts');
  const {snapshotFromTables}=await import('../server/workspaceSnapshot.ts');
  withLegacyDb(db=>{
    const acc=upsertAccountRow(db,w,{name:'QA restore rate account'});
    const entry=insertLedgerEntryRow(db,w,{accountId:acc.id,accountName:acc.name,kind:'voucher',direction:'debit',payment:'balance',amount:100,currency:'ريال',exchangeRate:1,entryDate:'2026-11-01'});
    const backup=exportWorkspaceJsonBackup(db,w);
    const tables=structuredClone(backup.sqliteSnapshot.tables);
    tables.ledger_entries.find(row=>row.id===entry.id).exchange_rate=-0.001;
    assert.throws(()=>restoreUnifiedJsonBundle(db,w,{...backup,sqliteSnapshot:snapshotFromTables(tables)}),SqliteValidationError);
    assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,backup.sqliteSnapshot);
    const legacy=structuredClone(backup);delete legacy.sqliteSnapshot;
    legacy.ledger.find(row=>row.id===entry.id).exchangeRate=-0.001;
    assert.throws(()=>restoreUnifiedJsonBundle(db,w,legacy),SqliteValidationError);
    assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,backup.sqliteSnapshot);
  });
});

for(const [name,math] of [['server',server],['client',client]]) {
  test(`${name}: WAC rejects nonfinite operands rather than substituting zero`,()=>{
    for(let index=0;index<4;index++) for(const raw of [NaN,Infinity,-Infinity,null,'1,23',true]) {
      const args=[2,10,2,12];args[index]=raw;
      assert.throws(()=>math.computeWeightedAverageCost(...args),TypeError);
    }
  });
  test(`${name}: WAC rejects negative costs or inbound quantity, retains legitimate no-op and negative opening stock behavior`,()=>{
    for(const args of [[2,-1,2,12],[2,10,2,-1],[2,10,-1,12]]) assert.throws(()=>math.computeWeightedAverageCost(...args),RangeError);
    assert.equal(math.computeWeightedAverageCost(2,10,0,12),10);
    assert.equal(math.computeWeightedAverageCost(-2,10,2,12),12);
    assert.equal(math.computeWeightedAverageCost(2,10,2,12),11);
    assert.equal(math.computeWeightedAverageCost(2,0.125,2,0.375,4),0.25);
  });
}

test('purchase WAC rejects invalid stored cost through the financial error contract', async () => {
  const { insertInventoryItemRow, upsertWarehouseRow, insertLedgerEntryRow } = await import('../server/sqliteDb.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-wac-service-'));
  try {
    const db=getSqliteDb(join(dir,'qa.sqlite'));ensureEmptyWorkspace(db,w);
    const account=upsertAccountRow(db,w,{name:'QA WAC supplier',category:'purchases',currency:'ريال'});
    const wh=upsertWarehouseRow(db,w,{name:'QA WAC warehouse'});
    const item=insertInventoryItemRow(db,w,{name:'QA WAC item',unit:'حبة',quantity:2,avgCost:10,warehouseId:wh.id});
    const entry={accountId:account.id,accountName:account.name,kind:'invoice',direction:'credit',payment:'credit',entryDate:'2026-11-01',currency:'ريال',amount:24,invoiceContent:'items',warehouseId:wh.id,lines:[{inventoryItemId:item.id,itemName:item.name,warehouseId:wh.id,unit:'حبة',quantity:2,price:12,total:24}]};
    for(const invalid of [-1,-0.001,'1,23']) {
      db.prepare('UPDATE inventory_items SET avg_cost=? WHERE id=?').run(invalid,item.id);
      const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
      assert.throws(()=>insertLedgerEntryRow(db,w,entry),error=>error instanceof SqliteValidationError && error.status===400);
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
    }
    db.prepare('UPDATE inventory_items SET avg_cost=10 WHERE id=?').run(item.id);
    insertLedgerEntryRow(db,w,entry);
    const saved=db.prepare('SELECT quantity,avg_cost FROM inventory_items WHERE id=?').get(item.id);
    assert.equal(saved.quantity,4);assert.equal(saved.avg_cost,11);
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});

test('reports convert original journal minor units exactly before rounding the result', async () => {
  const {computeAccountSummary}=await import('../src/accounting.ts');
  const account={id:'qa-report',openingBalance:0,currency:'ريال'};
  const entry={id:'qa-entry',accountId:'',counterpartAccountId:'',kind:'simple-entry',postingStatus:'posted',currency:'ريال',exchangeRate:0.5,journalLines:[{accountId:account.id,debitMinor:Number.MAX_SAFE_INTEGER,creditMinor:0}]};
  const converted=computeAccountSummary(account,[entry],'مصارفة الكل بعملة ريال');
  assert.equal(converted.debitTotalExact,'45035996273704.955');
  assert.equal(converted.presentation.debitTotal,45035996273704.96);
  assert.throws(()=>converted.debitTotal,RangeError);
  const unconverted=computeAccountSummary(account,[entry]);
  assert.equal(unconverted.debitTotalExact,'90071992547409.91');
  assert.throws(()=>unconverted.debitTotal,RangeError);
  assert.throws(()=>unconverted.presentation.debitTotal,RangeError);
  const exact={...entry,journalLines:[{accountId:account.id,debitMinor:Number.MAX_SAFE_INTEGER-1,creditMinor:0}]};
  assert.equal(computeAccountSummary(account,[exact]).debitTotal,90071992547409.9);
  for(const invalid of [1.5,-1,Number.MAX_SAFE_INTEGER+1,'12']) {
    assert.throws(()=>computeAccountSummary(account,[{...entry,journalLines:[{accountId:account.id,debitMinor:invalid,creditMinor:0}]}]),RangeError);
  }
  const lowRate={...entry,exchangeRate:0.00001,journalLines:[{accountId:account.id,debitMinor:123456,creditMinor:0}]};
  const lowRateSummary=computeAccountSummary(account,[lowRate],'مصارفة الكل بعملة ريال');
  assert.equal(lowRateSummary.debitTotalExact,'0.0123456');
  assert.equal(lowRateSummary.debitTotal,0.0123456);
  assert.equal(lowRateSummary.presentation.debitTotal,0.01);
});

test('journal projection serialization rejects a lossy major amount without rewriting the historical row', async () => {
  const {readJournalProjections,getTrialBalanceReport}=await import('../server/financialReports.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-report-precision-'));
  try {
    const db=getSqliteDb(join(dir,'qa.sqlite'));ensureEmptyWorkspace(db,w);
    const a=upsertAccountRow(db,w,{name:'QA report debit',category:'shop',currency:'ريال'});
    const b=upsertAccountRow(db,w,{name:'QA report credit',category:'shop',currency:'ريال'});
    const journal=insertJournalEntryRow(db,w,{entryDate:'2026-11-01',currency:'ريال',lines:[{accountId:a.id,debit:12.5},{accountId:b.id,credit:12.5}]});
    const storeMinor=minor=>{
      db.prepare('UPDATE journal_entries SET total_debit_minor=?,total_credit_minor=? WHERE id=?').run(minor,minor,journal.id);
      db.prepare('UPDATE journal_entry_lines SET debit_minor=? WHERE journal_id=? AND account_id=?').run(minor,journal.id,a.id);
      db.prepare('UPDATE journal_entry_lines SET credit_minor=? WHERE journal_id=? AND account_id=?').run(minor,journal.id,b.id);
    };
    storeMinor(Number.MAX_SAFE_INTEGER);
    const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    assert.throws(()=>readJournalProjections(db,w),error=>error instanceof SqliteValidationError && error.status===400);
    assert.throws(()=>getTrialBalanceReport(db,w),error=>error instanceof SqliteValidationError && error.status===400);
    assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
    storeMinor(Number.MAX_SAFE_INTEGER-1);
    const report=getTrialBalanceReport(db,w,{currency:'ريال'});
    assert.equal(report.totalDebitTurnover,90071992547409.9);
    assert.equal(report.totalCreditTurnover,90071992547409.9);
    assert.equal(report.netDifference,0);
    const projection=readJournalProjections(db,w)[0];
    assert.equal(projection.amount,90071992547409.9);
    assert.equal(projection.journalLines[0].debitMinor,Number.MAX_SAFE_INTEGER-1);
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});

test('client backup inspection rejects lossy source tokens before reserializing to the server', async () => {
  const { inspectBackupBytes } = await import('../src/utils/backupFormat.ts');
  const { parseFinancialJson } = await import('../server/financialJson.ts');
  const { restoreUnifiedJsonBundle } = await import('../server/sqliteDb.ts');
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-client-backup-precision-'));
  try {
    const db = getSqliteDb(join(dir, 'qa.sqlite')); ensureEmptyWorkspace(db,w);
    const a = upsertAccountRow(db,w,{name:'QA backup source',openingBalance:12.5});
    const original = exportWorkspaceJsonBackup(db,w);
    const legacy = structuredClone(original); delete legacy.sqliteSnapshot;
    const source = JSON.stringify(legacy).replace('"openingBalance":12.5','"openingBalance":90071992547409.91');
    assert(source.includes('"openingBalance":90071992547409.91'));
    const inspect = raw => inspectBackupBytes(new TextEncoder().encode(raw),'qa.back');
    const result = inspect(source);
    // Exercise the actual caller's decode/re-encode/restore boundary if it incorrectly accepts the file.
    if (result.kind === 'json') restoreUnifiedJsonBundle(db,w,parseFinancialJson(JSON.stringify(result.payload)));
    assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,original.sqliteSnapshot);
    assert.equal(result.kind,'invalid-json');
    for (const token of ['9007199254740993','1e309','1e-400','0.10000000000000001']) {
      assert.equal(inspect(source.replace('90071992547409.91',token)).kind,'invalid-json',token);
    }
    const valid = inspect(source.replace('90071992547409.91','12.50'));
    assert.equal(valid.kind,'json');
    assert.equal(valid.payload.accounts.find(row=>row.id===a.id).openingBalance,12.5);
    const historical = inspect(JSON.stringify({format:'nasqo-unified-sqlite-export-v2',version:2,workspace:{companyName:'QA 9007199254740993'},accounts:[],inventory:[{avgCost:0.123456789,note:'quote " 90071992547409.91'}],ledger:[{exchangeRate:0.00001,amount:12.5}]}).replace('"exchangeRate":0.00001','"exchangeRate":1e-5'));
    assert.equal(historical.kind,'json');
    assert.equal(historical.payload.inventory[0].avgCost,0.123456789);
    assert.equal(historical.payload.ledger[0].exchangeRate,0.00001);
    assert.equal(historical.payload.ledger[0].amount,12.5);
  } finally { closeSqliteDb(); rmSync(dir,{recursive:true,force:true}); }
});

test('reports reject explicit invalid conversion rates but preserve historical small positive rates', async () => {
  const {computeAccountSummary}=await import('../src/accounting.ts');
  const {computeCashReconciliation}=await import('../src/erp.ts');
  const account={id:'qa-fx-report',openingBalance:0,currency:'ريال',category:'purchases'};
  const entry={id:'qa-fx-entry',accountId:account.id,counterpartAccountId:'',kind:'voucher',direction:'credit',payment:'cash',postingStatus:'posted',currency:'دولار',amount:1234.56};
  for(const exchangeRate of [0,-1,NaN,Infinity,'1,23']) {
    const invalid={...entry,exchangeRate};
    assert.throws(()=>computeAccountSummary(account,[invalid],'مصارفة الكل بعملة ريال'),RangeError);
    assert.throws(()=>computeCashReconciliation([], [invalid], []),RangeError);
  }
  for (const exchangeRate of [0.00001,0.5,1,undefined]) {
    const valid={...entry,exchangeRate};const expected=client.mulMoney(entry.amount,exchangeRate??1);
    const summary=computeAccountSummary(account,[valid],'مصارفة الكل بعملة ريال');
    const exact=exchangeRate===0.00001?0.0123456:exchangeRate===0.5?617.28:1234.56;
    assert.equal(summary.creditTotal,exact);
    assert.equal(summary.creditTotalExact,String(exact));
    assert.equal(summary.presentation.creditTotal,expected);
    assert.equal(computeCashReconciliation([], [valid], []).unassignedCashIn,expected);
  }
  // Legacy import explicitly retains its zero-rate sentinel semantics.
  const historical={...entry,sourceOrigin:'legacy_sqlite',exchangeRate:0};
  assert.equal(computeAccountSummary(account,[historical],'مصارفة الكل بعملة ريال').creditTotal,1234.56);
  assert.equal(computeCashReconciliation([], [historical], []).unassignedCashIn,1234.56);
});

test('cash reconciliation accumulates already rounded money exactly and refuses lossy totals', async () => {
  const {computeCashReconciliation}=await import('../src/erp.ts');
  const base={accountId:'a',kind:'voucher',direction:'credit',payment:'cash',postingStatus:'posted',currency:'ريال',exchangeRate:1};
  const entry=(amount,cashboxId)=>({...base,amount,cashboxId});
  const cashbox={id:1,name:'QA box',currencyCode:'ريال',isActive:true};
  const valid=computeCashReconciliation([], [entry(0.1,1),entry(0.2,1),entry(0.1),entry(0.2)], [cashbox]);
  assert.equal(valid.linkedCashboxesNet,0.3);
  assert.equal(valid.unassignedCashIn,0.3);
  assert.equal(valid.totalCashFlowNet,0.6);
  for(const id of [1,undefined]) {
    assert.equal(computeCashReconciliation([], [entry(90071992547409.62,id),entry(0.04,id)], [cashbox]).totalCashFlowNet,90071992547409.66);
    assert.throws(()=>computeCashReconciliation([], [entry(90071992547409.61,id),entry(0.02,id)], [cashbox]),RangeError);
  }
});

test('journal report projection refuses invalid stored rate and preserves tiny historical rates',async()=>{
  const {readJournalProjections}=await import('../server/financialReports.ts');
  withLegacyDb(db=>{
    const a=upsertAccountRow(db,w,{name:'QA projection rate debit'}),b=upsertAccountRow(db,w,{name:'QA projection rate credit'});
    const journal=insertJournalEntryRow(db,w,{currency:'ريال',entryDate:'2026-11-01',lines:[{accountId:a.id,debit:12.5},{accountId:b.id,credit:12.5}]});
    for(const raw of [0,-1,'malformed']) {
      db.prepare('UPDATE journal_entries SET exchange_rate=? WHERE id=?').run(raw,journal.id);
      const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
      assert.throws(()=>readJournalProjections(db,w),error=>error instanceof SqliteValidationError&&error.status===400);
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
    }
    db.prepare('UPDATE journal_entries SET exchange_rate=? WHERE id=?').run(0.00001,journal.id);
    const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    assert.equal(readJournalProjections(db,w)[0].exchangeRate,0.00001);
    assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
  });
});

test('supplier and expense cost center reports aggregate monetary results without binary float drift',async()=>{
  const {computeSupplierPerformance,computeExpenseTrendsByCategory}=await import('../src/accounting.ts');
  const {computeCostCenterMetrics}=await import('../src/erp.ts');
  const category='مشتريات بضائع';
  const a={id:'qa-report-supplier',name:'QA supplier',category:'purchases',openingBalance:0,openingDirection:'credit',currency:'ريال',codeNumber:1};
  const base={accountId:a.id,accountName:a.name,kind:'invoice',direction:'credit',payment:'credit',postingStatus:'posted',currency:'ريال',exchangeRate:1,entryDate:'2026-11-01',expenseCategory:category};
  const entries=[{...base,id:'a',amount:0.1},{...base,id:'b',amount:0.2}];
  assert.equal(computeSupplierPerformance([a],entries)[0].totalSpend,0.3);
  assert.equal(computeExpenseTrendsByCategory([a],entries,'all',new Date('2026-12-01')).totalSpend,0.3);
  const cc={id:'qa-cc',linkedCategories:[category],budget:0.5,extraPostedSpend:0};
  const report=computeCostCenterMetrics([cc],[a],entries)[0];
  assert.equal(report.actualSpend,0.3);assert.equal(report.remaining,0.2);
});

// ACC-002: these are independent decimal expectations, not production-money
// helper outputs. Preserve the existing report scope and historical precision.
test('inventory summary retains exact products and sums without rounding historical cost', async () => {
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const item=(id,quantity,avgCost,extra={})=>({id,quantity,avgCost,warehouseId:'qa-main',currencyCode:'ريال',...extra});
  assert.equal(computeInventorySummary([item('one',1,0.1),item('two',1,0.2)]).totalValue,0.3);
  assert.equal(computeInventorySummary([item('fraction',0.1,0.2)]).totalValue,0.02);
  const rows=[item('fraction',0.1,0.2),item('one',1,0.1),item('two',1,0.2),
    item('zero',1,0),item('unverified',100,99,{quantityUnverified:true}),
    item('other-warehouse',1,100,{warehouseId:'qa-other'})];
  const report=computeInventorySummary(rows,'qa-main');
  assert.equal(report.totalValue,0.32);
  assert.equal(report.verifiedCount,4);
  assert.equal(report.unverifiedCount,1);
  assert.equal(computeInventorySummary([item('precise',1,0.123456789),
    item('pending',999,900,{costUnverified:true,approvedStockValue:0.00001})]).totalValue,0.123466789);
  assert.equal(computeInventorySummary([item('zero',0,0)]).totalValue,0);
});

function summaryPrecisionEntries(amounts) {
  return amounts.map((amount,index)=>({id:`qa-summary-${index}`,accountId:'qa-sales',
    kind:'invoice',direction:'debit',payment:'credit',postingStatus:'posted',
    currency:'ريال',exchangeRate:1,amount,entryDate:'2026-12-13',createdAtMs:index,entryNumber:index+1}));
}

test('dashboard and seven-day sales preserve exact additions and return amounts',async()=>{
  const {computeDashboardSummary,computeSalesTrend7Days}=await import('../src/accounting.ts');
  const accounts=[{id:'qa-sales',category:'sales',openingBalance:0.01,currency:'ريال'}];
  const entries=[...summaryPrecisionEntries([0.1,0.2]),
    {...summaryPrecisionEntries([0.03])[0],id:'qa-return',kind:'return',direction:'credit',originalInvoiceId:'qa-summary-0'}];
  const summary=computeDashboardSummary(accounts,entries,[],[]);
  assert.equal(summary.totalSales,0.28);
  assert.equal(summary.totalInvoicesVolume,0.3);
  assert.equal(summary.salesInvoiceCount,2);
  assert.equal(computeSalesTrend7Days(accounts,entries,new Date('2026-12-13T12:00:00Z'),'UTC').at(-1).salesTotal,0.27);
  const empty=computeDashboardSummary([],[],[],[]);
  assert.equal(empty.totalSales,0);assert.equal(empty.totalInvoicesVolume,0);
});

test('dashboard and sales trends preserve supported historical precision and legitimate zero',async()=>{
  const {computeDashboardSummary,computeSalesTrend7Days}=await import('../src/accounting.ts');
  const entries=summaryPrecisionEntries([0.123456789,0.00001,0]);
  const summary=computeDashboardSummary([],entries,[],[]);
  assert.equal(summary.totalSales,0.123466789);
  assert.equal(summary.totalInvoicesVolume,0.123466789);
  assert.equal(computeSalesTrend7Days([],entries,new Date('2026-12-13T12:00:00Z'),'UTC').at(-1).salesTotal,0.123466789);
});

test('inventory, dashboard and trend reports reject unrepresentable totals without silent loss',async()=>{
  const {computeInventorySummary,computeDashboardSummary,computeSalesTrend7Days}=await import('../src/accounting.ts');
  const summaries=amounts=>[
    ()=>computeInventorySummary(amounts.map((avgCost,id)=>({id:String(id),quantity:1,avgCost}))).totalValue,
    ()=>computeDashboardSummary([],summaryPrecisionEntries(amounts),[],[]).totalSales,
    ()=>computeSalesTrend7Days([],summaryPrecisionEntries(amounts),new Date('2026-12-13T12:00:00Z'),'UTC').at(-1).salesTotal,
  ];
  for(const amounts of [[6e13,6e13],[90071992547409.61,0.02]]) {
    for(const report of summaries(amounts)) assert.throws(report,RangeError,JSON.stringify(amounts));
  }
  for(const report of summaries([90071992547409.62,0.04])) assert.equal(report(),90071992547409.66);
});

test('actual persisted invoice summary remains exact and read-only after database reopen',async()=>{
  const {computeDashboardSummary,computeSalesTrend7Days}=await import('../src/accounting.ts');
  const {insertLedgerEntryRow,getFullWorkspaceBundle}=await import('../server/sqliteDb.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-summary-precision-'));
  try {
    const file=join(dir,'qa.sqlite');
    let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
    const account=upsertAccountRow(db,w,{name:'QA exact summary customer',category:'sales',currency:'ريال'});
    for(const [index,amount] of [0.1,0.2].entries()) insertLedgerEntryRow(db,w,{
      id:`qa-summary-posted-${index}`,accountId:account.id,accountName:account.name,
      kind:'invoice',direction:'debit',payment:'credit',currency:'ريال',exchangeRate:1,
      entryDate:'2026-12-13',invoiceContent:'free',amount,
      lines:[{itemName:'QA synthetic service',quantity:1,price:amount,total:amount}],
    });
    const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    for(let phase=0;phase<2;phase++) {
      const bundle=getFullWorkspaceBundle(db,w);
      const summary=computeDashboardSummary(bundle.accounts,bundle.ledger,bundle.warehouses,bundle.inventory);
      assert.equal(summary.totalSales,0.3);
      assert.equal(summary.totalInvoicesVolume,0.3);
      assert.equal(computeSalesTrend7Days(bundle.accounts,bundle.ledger,new Date('2026-12-13T12:00:00Z'),'UTC').at(-1).salesTotal,0.3);
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
    }
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});

test('inventory summary preserves posted WAC carrying value after database reopen',async()=>{
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const {createInventoryItemRow,upsertWarehouseRow,insertLedgerEntryRow,getFullWorkspaceBundle}=await import('../server/sqliteDb.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-summary-wac-'));
  try {
    const file=join(dir,'qa.sqlite');
    let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
    const supplier=upsertAccountRow(db,w,{name:'QA summary WAC supplier',category:'purchases',currency:'ريال'});
    const east=upsertWarehouseRow(db,w,{name:'QA East'});
    const west=upsertWarehouseRow(db,w,{name:'QA West'});
    const item=createInventoryItemRow(db,w,{name:'QA East stock',warehouseId:east.id,unit:'حبة',quantity:10,avgCost:100});
    createInventoryItemRow(db,w,{name:'QA West stock',warehouseId:west.id,unit:'حبة',quantity:70,avgCost:80});
    insertLedgerEntryRow(db,w,{accountId:supplier.id,accountName:supplier.name,warehouseId:east.id,
      kind:'invoice',invoiceContent:'items',entryDate:'2026-12-13',payment:'credit',direction:'credit',amount:450,currency:'ريال',
      lines:[{itemName:item.name,inventoryItemId:item.id,unit:'حبة',warehouseId:east.id,unitNum:1,quantity:3,price:150,discount:0,total:450}]});
    const before=exportWorkspaceJsonBackup(db,w).sqliteSnapshot;
    for(let phase=0;phase<2;phase++) {
      // Independent oracle: the actual opening 1000 plus posted purchase 450.
      const saved=db.prepare('SELECT quantity,avg_cost,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
      assert.deepEqual({...saved},{quantity:13,avg_cost:111.53846153846153,valuation_minor:145000});
      const bundle=getFullWorkspaceBundle(db,w,true);
      const summary=computeInventorySummary(bundle.inventory,east.id);
      assert.equal(summary.totalQuantity,13);
      assert.equal(summary.totalValue,1450);
      assert.deepEqual(summary.items.map(row=>row.id),[item.id]);
      assert.deepEqual(exportWorkspaceJsonBackup(db,w).sqliteSnapshot,before);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
    }
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});

test('inventory summary validates recorded carrying units while preserving zero, pending and legacy costs',async()=>{
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const item={id:'qa-carrying',quantity:13,avgCost:111.53846153846153,warehouseId:'qa-east',currencyCode:'ريال'};
  assert.equal(computeInventorySummary([{...item,carryingValueMinor:145000}]).totalValue,1450);
  assert.equal(computeInventorySummary([{...item,quantity:0,carryingValueMinor:0}]).totalValue,0);
  assert.equal(computeInventorySummary([{...item,carryingValueMinor:10},{...item,id:'qa-second',carryingValueMinor:20}]).totalValue,0.3);
  // Native historical inventory supports signed deficits; journal legs and
  // Web persisted valuation remain nonnegative under their separate contracts.
  assert.equal(computeInventorySummary([{...item,quantity:-10000000,avgCost:999,carryingValueMinor:-999000000000}]).totalValue,-9990000000);
  assert.equal(computeInventorySummary([{...item,carryingValueMinor:-1}]).totalValue,-0.01);
  for(const invalid of [0.5,-0.5,NaN,Infinity,-Infinity,Number.MAX_SAFE_INTEGER+1,-Number.MAX_SAFE_INTEGER-1,'145000',null]) {
    assert.throws(()=>computeInventorySummary([{...item,quantity:1,avgCost:1,carryingValueMinor:invalid}]),RangeError,String(invalid));
  }
  assert.throws(()=>computeInventorySummary([{...item,carryingValueMinor:Number.MAX_SAFE_INTEGER}]),RangeError);
  assert.throws(()=>computeInventorySummary([{...item,carryingValueMinor:-Number.MAX_SAFE_INTEGER}]),RangeError);
  assert.throws(()=>computeInventorySummary([{...item,carryingValueMinor:6000000000000000},
    {...item,id:'qa-overflow',carryingValueMinor:6000000000000000}]),RangeError);
  assert.equal(computeInventorySummary([{...item,carryingValueMinor:9007199254740990}]).totalValue,90071992547409.9);
  assert.throws(()=>computeInventorySummary([{...item,quantity:1,avgCost:1,carryingValueUnavailable:true}]),RangeError);
  assert.throws(()=>computeInventorySummary([{...item,carryingValueUnavailable:true,carryingValueMinor:145000}]),RangeError);
  assert.equal(computeInventorySummary([{...item,quantity:1,avgCost:0.123456789}]).totalValue,0.123456789);
  assert.equal(computeInventorySummary([{...item,costUnverified:true,approvedStockValue:0.00001,carryingValueUnavailable:true,carryingValueMinor:145000}]).totalValue,0.00001);
  assert.equal(computeInventorySummary([{...item,quantityUnverified:true,carryingValueUnavailable:true,carryingValueMinor:145000}]).totalValue,0);
});

test('inventory carrying projection marks corrupt stored value unavailable without mutation after reopen',async()=>{
  const {createInventoryItemRow,upsertWarehouseRow,getFullWorkspaceBundle}=await import('../server/sqliteDb.ts');
  const {captureWorkspaceSnapshot}=await import('../server/workspaceSnapshot.ts');
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-carrying-invalid-'));
  try {
    const file=join(dir,'qa.sqlite');
    let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
    const warehouse=upsertWarehouseRow(db,w,{name:'QA carrying validation'});
    const item=createInventoryItemRow(db,w,{name:'QA carrying stock',warehouseId:warehouse.id,unit:'حبة',quantity:10,avgCost:100});
    for(const state of [
      {quantity:10,avgCost:100,minor:-1},
      {quantity:10,avgCost:100,minor:0.5},
      {quantity:10,avgCost:100,minor:'invalid'},
      {quantity:0,avgCost:100,minor:100000},
      {quantity:10,avgCost:100,minor:90000},
    ]) {
      // Corrupt only an isolated synthetic record to verify fail-closed reads.
      db.prepare('UPDATE inventory_items SET quantity=?,avg_cost=?,valuation_minor=? WHERE id=?')
        .run(state.quantity,state.avgCost,state.minor,item.id);
      const before=captureWorkspaceSnapshot(db,w);
      for(let phase=0;phase<2;phase++) {
        const rawBackup=exportWorkspaceJsonBackup(db,w);
        assert.deepEqual(rawBackup.sqliteSnapshot,before,'raw preservation must not approve the invalid display projection');
        assert.equal(Object.hasOwn(rawBackup.inventory.find(row=>row.id===item.id),'carryingValueMinor'),false);
        assert.equal(Object.hasOwn(rawBackup.inventory.find(row=>row.id===item.id),'carryingValueUnavailable'),false);
        const record=getFullWorkspaceBundle(db,w,true).inventory.find(row=>row.id===item.id);
        assert.equal(record.carryingValueUnavailable,true);
        assert.equal(Object.hasOwn(record,'carryingValueMinor'),false);
        assert.throws(()=>computeInventorySummary([record]),RangeError);
        assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
        assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
        if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
      }
    }
    // Compatibility controls for the existing read/valuation contract. These
    // synthetic stored bases are not new journal or historical-cost evidence.
    for(const state of [
      {quantity:0,avgCost:100,minor:0,total:0},
      {quantity:8,avgCost:0.123456789,minor:99,total:0.99},
      {quantity:10,avgCost:100,minor:100001,total:1000.01},
      {quantity:7,avgCost:12867427506772.844,minor:9007199254740990,total:90071992547409.9},
    ]) {
      db.prepare('UPDATE inventory_items SET quantity=?,avg_cost=?,valuation_minor=? WHERE id=?')
        .run(state.quantity,state.avgCost,state.minor,item.id);
      const before=captureWorkspaceSnapshot(db,w);
      for(let phase=0;phase<2;phase++) {
        const record=getFullWorkspaceBundle(db,w,true).inventory.find(row=>row.id===item.id);
        assert.equal(record.avgCost,state.avgCost);assert.equal(record.carryingValueMinor,state.minor);
        assert.equal(computeInventorySummary([record]).totalValue,state.total);
        assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
        if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
      }
    }
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});

test('mounted inventory HTTP transports recorded carrying value and ignores injected read-only inputs after reopen',async()=>{
  const {default:express}=await import('express');
  const {once}=await import('node:events');
  const {mountSqliteApi}=await import('../server/sqliteApi.ts');
  const {upsertWarehouseRow}=await import('../server/sqliteDb.ts');
  const {captureWorkspaceSnapshot}=await import('../server/workspaceSnapshot.ts');
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-carrying-http-'));
  const previousPath=process.env.NASQO_SQLITE_PATH;
  const file=join(dir,'qa.sqlite');
  let server;
  closeSqliteDb();process.env.NASQO_SQLITE_PATH=file;
  try {
    let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
    const supplier=upsertAccountRow(db,w,{name:'QA HTTP WAC supplier',category:'purchases',currency:'ريال'});
    const warehouse=upsertWarehouseRow(db,w,{name:'QA HTTP East'});
    const app=express();mountSqliteApi(app);
    server=app.listen(0,'127.0.0.1');await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port+'/api/db/workspace/'+w;
    const request=async(method,route,body,status)=>{
      const response=await fetch(base+route,{method,headers:{'content-type':'application/json','x-nasqo-csrf':'1'},
        ...(body===undefined?{}:{body:JSON.stringify(body)})});
      const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;
    };
    const {item}=await request('POST','/inventory',{item:{name:'QA HTTP WAC item',sku:'QA-HTTP-WAC',
      warehouseId:warehouse.id,unit:'حبة',quantity:10,avgCost:100,carryingValueMinor:999,carryingValueUnavailable:true}},201);
    assert.equal(item.carryingValueMinor,100000);
    await request('POST','/ledger',{entry:{accountId:supplier.id,accountName:supplier.name,warehouseId:warehouse.id,
      kind:'invoice',invoiceContent:'items',entryDate:'2026-12-13',payment:'credit',direction:'credit',amount:450,currency:'ريال',
      lines:[{itemName:item.name,inventoryItemId:item.id,unit:'حبة',warehouseId:warehouse.id,unitNum:1,quantity:3,price:150,discount:0,total:450}]}},201);
    const posted=captureWorkspaceSnapshot(db,w);
    for(const forged of [999,0,-1,null,'forged']) {
      await request('PATCH','/inventory/'+item.id,{item:{name:item.name,warehouseId:warehouse.id,carryingValueMinor:forged,carryingValueUnavailable:true}},200);
      assert.deepEqual(captureWorkspaceSnapshot(db,w),posted,'read-only projection injection must not change a stock count');
    }
    await request('PATCH','/inventory/'+item.id+'/catalog',{item:{name:item.name,carryingValueMinor:999,carryingValueUnavailable:true}},200);
    await request('POST','/inventory/import',{items:[{name:item.name,sku:'QA-HTTP-WAC',carryingValueMinor:999,carryingValueUnavailable:true},
      {name:'QA HTTP imported card',sku:'QA-HTTP-NEW',carryingValueMinor:999,carryingValueUnavailable:true}],mode:'upsert'},201);
    const afterMetadata=captureWorkspaceSnapshot(db,w);
    for(const [table,rows] of Object.entries(posted.tables)) {
      if(table!=='inventory_items' && table!=='audit_log') assert.deepEqual(afterMetadata.tables[table],rows,table);
    }
    assert.deepEqual(afterMetadata.issuedNumbers,posted.issuedNumbers);
    for(let phase=0;phase<2;phase++) {
      const before=captureWorkspaceSnapshot(db,w);
      const bundle=await request('GET','',undefined,200);
      const record=bundle.inventory.find(row=>row.id===item.id);
      assert.equal(record.quantity,13);assert.equal(record.avgCost,111.53846153846153);
      assert.equal(record.carryingValueMinor,145000);
      assert.equal(record.carryingValueUnavailable,undefined);
      const imported=bundle.inventory.find(row=>row.sku==='QA-HTTP-NEW');
      assert.equal(imported.quantity,0);assert.equal(imported.carryingValueMinor,undefined);
      assert.equal(computeInventorySummary([record],warehouse.id).totalValue,1450);
      const report=await request('GET','/inventory/report?warehouseId='+encodeURIComponent(warehouse.id),undefined,200);
      assert.equal(report.itemRows.find(row=>row.id===item.id).remainingValue,1450);
      assert.deepEqual(captureWorkspaceSnapshot(db,w),before,'HTTP read and summary must preserve all persisted tables');
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
    }
    db.prepare('UPDATE inventory_items SET valuation_minor=90000 WHERE id=?').run(item.id);
    const inconsistent=captureWorkspaceSnapshot(db,w);
    const unavailable=await request('GET','?projectInventoryCarryingValue=false',undefined,200);
    const invalidRecord=unavailable.inventory.find(row=>row.id===item.id);
    assert.equal(invalidRecord.carryingValueUnavailable,true);
    assert.equal(Object.hasOwn(invalidRecord,'carryingValueMinor'),false);
    assert.throws(()=>computeInventorySummary([invalidRecord]),RangeError);
    assert.deepEqual(captureWorkspaceSnapshot(db,w),inconsistent);
    const currencyResult=await request('POST','/currencies',{currency:{name:'QA carrying currency',symbol:'QA',ratePrimary:1,rateSecondary:1}},201);
    assert(currencyResult.currencies.some(row=>row.name==='QA carrying currency'));
    const afterCurrency=captureWorkspaceSnapshot(db,w);
    for(const [table,rows] of Object.entries(inconsistent.tables)) {
      if(table!=='currencies' && table!=='audit_log') assert.deepEqual(afterCurrency.tables[table],rows,table);
    }
    assert.equal(afterCurrency.tables.currencies.length,inconsistent.tables.currencies.length+1);
    assert.equal(afterCurrency.tables.audit_log.length,inconsistent.tables.audit_log.length+1);
    assert.deepEqual(afterCurrency.tables.currencies.slice(0,-1),inconsistent.tables.currencies);
    assert.deepEqual(afterCurrency.tables.audit_log.slice(0,-1),inconsistent.tables.audit_log);
    const review=await request('POST','/restore/prepare',{},200);
    const safety=await request('GET','/restore/safety/'+review.token,undefined,200);
    assert.equal(JSON.stringify(safety.sqliteSnapshot),JSON.stringify(afterCurrency));
    assert.equal(Object.hasOwn(safety.inventory.find(row=>row.id===item.id),'carryingValueMinor'),false);
    assert.equal(Object.hasOwn(safety.inventory.find(row=>row.id===item.id),'carryingValueUnavailable'),false);
    closeSqliteDb();db=getSqliteDb(file);
    assert.deepEqual(captureWorkspaceSnapshot(db,w),afterCurrency,'safety backup must preserve the invalid source without changing it');
    const reopened=await request('GET','',undefined,200);
    assert.equal(reopened.inventory.find(row=>row.id===item.id).carryingValueUnavailable,true);
  } finally {
    if(server) {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    closeSqliteDb();
    if(previousPath===undefined) delete process.env.NASQO_SQLITE_PATH;
    else process.env.NASQO_SQLITE_PATH=previousPath;
    rmSync(dir,{recursive:true,force:true});
  }
});

test('inventory carrying projection stays outside backups and cannot authorize exact or legacy restore value',async()=>{
  const {createInventoryItemRow,upsertWarehouseRow,getFullWorkspaceBundle,restoreUnifiedJsonBundle}=await import('../server/sqliteDb.ts');
  const {captureWorkspaceSnapshot}=await import('../server/workspaceSnapshot.ts');
  const {computeInventorySummary}=await import('../src/accounting.ts');
  const dir=mkdtempSync(join(tmpdir(),'nasqo-carrying-backup-'));
  try {
    const file=join(dir,'qa.sqlite');
    let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
    const schema=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all();
    const warehouse=upsertWarehouseRow(db,w,{name:'QA backup warehouse'});
    const item=createInventoryItemRow(db,w,{name:'QA backup stock',warehouseId:warehouse.id,unit:'حبة',quantity:10,avgCost:100});
    const before=captureWorkspaceSnapshot(db,w);
    const backup=exportWorkspaceJsonBackup(db,w);
    assert.equal(Object.hasOwn(backup.inventory.find(row=>row.id===item.id),'carryingValueMinor'),false);
    assert.equal(Object.hasOwn(backup.inventory.find(row=>row.id===item.id),'carryingValueUnavailable'),false);
    assert.deepEqual(backup.sqliteSnapshot,before);
    const injected=structuredClone(backup);
    injected.inventory.find(row=>row.id===item.id).carryingValueMinor=999;
    injected.inventory.find(row=>row.id===item.id).carryingValueUnavailable=true;
    restoreUnifiedJsonBundle(db,w,injected);
    closeSqliteDb();db=getSqliteDb(file);
    assert.deepEqual(captureWorkspaceSnapshot(db,w),before);
    assert.equal(getFullWorkspaceBundle(db,w,true).inventory.find(row=>row.id===item.id).carryingValueMinor,100000);

    const legacy={format:'nasqo-unified-sqlite-export-v1',version:1,
      workspace:{companyName:'QA legacy carrying',defaultCurrency:'ريال'},
      warehouses:[{id:'qa-legacy-wh',name:'QA legacy warehouse'}],accounts:[],ledger:[],
      inventory:[{id:'qa-legacy-item',name:'QA precise legacy item',warehouseId:'qa-legacy-wh',unit:'حبة',quantity:1,
        avgCost:0.123456789,currencyCode:'ريال',carryingValueMinor:999,carryingValueUnavailable:true}]};
    restoreUnifiedJsonBundle(db,w,legacy);
    const restored=captureWorkspaceSnapshot(db,w);
    for(let phase=0;phase<2;phase++) {
      const record=getFullWorkspaceBundle(db,w,true).inventory[0];
      assert.equal(record.quantity,1);assert.equal(record.avgCost,0.123456789);
      assert.equal(record.carryingValueMinor,undefined);
      assert.equal(record.carryingValueUnavailable,undefined);
      assert.equal(db.prepare('SELECT valuation_minor FROM inventory_items WHERE id=?').get(record.id).valuation_minor,null);
      assert.equal(computeInventorySummary([record]).totalValue,0.123456789);
      assert.deepEqual(captureWorkspaceSnapshot(db,w),restored);
      assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),schema);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
      if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
    }
  } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
});

for(const action of ['catalog update','catalog import']) {
  test(`unavailable carrying projection preserves truthful ${action} success and exact intended changes`,async()=>{
    const {createInventoryItemRow,upsertWarehouseRow,updateInventoryCatalogRow,importInventoryCatalogRows,getFullWorkspaceBundle}=await import('../server/sqliteDb.ts');
    const {captureWorkspaceSnapshot}=await import('../server/workspaceSnapshot.ts');
    const {computeInventorySummary}=await import('../src/accounting.ts');
    const dir=mkdtempSync(join(tmpdir(),'nasqo-carrying-atomic-'));
    try {
      const file=join(dir,'qa.sqlite');
      let db=getSqliteDb(file);ensureEmptyWorkspace(db,w);
      const warehouse=upsertWarehouseRow(db,w,{name:'QA atomic carrying warehouse'});
      const item=createInventoryItemRow(db,w,{name:'QA atomic stock',sku:'QA-CARRYING-ATOMIC',warehouseId:warehouse.id,
        unit:'حبة',quantity:10,avgCost:100});
      db.prepare('UPDATE inventory_items SET valuation_minor=90000 WHERE id=?').run(item.id);
      const before=captureWorkspaceSnapshot(db,w);
      const result=action==='catalog update'
        ? updateInventoryCatalogRow(db,w,item.id,{name:'QA accepted rename',sku:'QA-CARRYING-ATOMIC'})
        : importInventoryCatalogRows(db,w,[{name:'QA accepted rename',sku:'QA-CARRYING-ATOMIC'},
          {name:'QA accepted new card',sku:'QA-CARRYING-NEW'}],{mode:'upsert'});
      const projected=action==='catalog update'?result:result.inventory.find(row=>row.id===item.id);
      assert.equal(projected.name,'QA accepted rename');
      assert.equal(projected.carryingValueUnavailable,true);
      assert.equal(Object.hasOwn(projected,'carryingValueMinor'),false);
      if(action==='catalog import') {
        assert.equal(result.inserted,1);assert.equal(result.updated,1);assert.equal(result.skipped,0);
        const added=result.inventory.find(row=>row.sku==='QA-CARRYING-NEW');
        assert.equal(added.quantity,0);assert.equal(added.avgCost,0);
        assert.equal(added.carryingValueMinor,undefined);assert.equal(added.carryingValueUnavailable,undefined);
      }
      const after=captureWorkspaceSnapshot(db,w);
      for(const [table,rows] of Object.entries(before.tables)) {
        if(table!=='inventory_items' && table!=='audit_log') assert.deepEqual(after.tables[table],rows,table);
      }
      assert.deepEqual(after.issuedNumbers,before.issuedNumbers);
      const previous=before.tables.inventory_items.find(row=>row.id===item.id);
      const changed=after.tables.inventory_items.find(row=>row.id===item.id);
      assert.equal(changed.name,'QA accepted rename');
      const withoutEditableMetadata=({name,updated_at,...row})=>row;
      assert.deepEqual(withoutEditableMetadata(changed),withoutEditableMetadata(previous));
      assert.equal(after.tables.inventory_items.length,before.tables.inventory_items.length+(action==='catalog import'?1:0));
      assert.equal(after.tables.audit_log.length,before.tables.audit_log.length+1);
      assert.deepEqual(after.tables.audit_log.slice(0,-1),before.tables.audit_log);
      assert.equal(after.tables.audit_log.at(-1).action,action==='catalog update'?'catalog-update':'import');
      for(let phase=0;phase<2;phase++) {
        const record=getFullWorkspaceBundle(db,w,true).inventory.find(row=>row.id===item.id);
        assert.equal(record.carryingValueUnavailable,true);
        assert.throws(()=>computeInventorySummary([record]),RangeError);
        assert.deepEqual(captureWorkspaceSnapshot(db,w),after,'report rejection must not change the successfully committed metadata');
        assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
        if(phase===0) {closeSqliteDb();db=getSqliteDb(file);}
      }
    } finally {closeSqliteDb();rmSync(dir,{recursive:true,force:true});}
  });
}

test('Hybrid JSON export strips carrying projections without changing cached or legacy values',async()=>{
  const {applyHybridSnapshot,fetchUnifiedJsonExport,LOCAL_WORKSPACE_UID}=await import('../src/hybrid/serviceAdapter.ts');
  const inventory=[
    {id:'qa-hybrid-carrying',name:'QA approved',quantity:13,avgCost:111.53846153846153,warehouseId:'qa',carryingValueMinor:145000},
    {id:'qa-hybrid-unavailable',name:'QA unavailable',quantity:10,avgCost:100,warehouseId:'qa',carryingValueUnavailable:true},
    {id:'qa-hybrid-historical',name:'QA historical',quantity:1,avgCost:0.123456789,warehouseId:'qa'},
  ];
  const snapshot={workspaceId:LOCAL_WORKSPACE_UID,accounts:[],ledger:[],warehouses:[],inventory};
  const before=structuredClone(snapshot);
  const cached=applyHybridSnapshot(snapshot);
  const exported=await fetchUnifiedJsonExport(LOCAL_WORKSPACE_UID);
  const expected=inventory.map(({carryingValueMinor,carryingValueUnavailable,...item})=>item);
  assert.deepEqual(exported.inventory,expected);
  assert.deepEqual(snapshot,before);
  assert.equal(cached.inventory[0].carryingValueMinor,145000);
  assert.equal(cached.inventory[1].carryingValueUnavailable,true);
  assert.equal(exported.inventory[2].avgCost,0.123456789);
});
