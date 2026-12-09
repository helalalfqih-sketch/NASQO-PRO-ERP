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
