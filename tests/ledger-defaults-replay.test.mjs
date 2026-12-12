import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import * as sql from '../server/sqliteDb.ts';

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'nasqo-defaults-'));
  const path=join(dir,'test.sqlite');
  const w=sql.DEFAULT_WORKSPACE_ID;
  const db=sql.getSqliteDb(path);
  t.after(()=>{sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});});
  sql.ensureEmptyWorkspace(db,w);
  const account=sql.upsertAccountRow(db,w,{name:'QA client',category:'clients',currency:'ريال'});
  const entry={accountId:account.id,accountName:account.name,kind:'voucher',direction:'debit',amount:8,payment:'balance',currency:'ريال'};
  return {db,path,w,entry};
}

test('date-less retry after Aden midnight retains its first posting date without accepting a changed request',t=>{
  const {db,path,w,entry}=setup(t);
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-05-12T20:59:59Z')});
  const input={...entry,idempotencyKey:'implicit-date'};
  const original=sql.insertLedgerEntryRow(db,w,input);
  assert.equal(original.entryDate,'2026-05-12');
  sql.closeSqliteDb();
  t.mock.timers.tick(2000);
  const after=sql.getSqliteDb(path);
  const retry=sql.insertLedgerEntryRow(after,w,input);
  assert.equal(retry.id,original.id);
  assert.equal(retry.entryNumber,original.entryNumber);
  assert.equal(retry.entryDate,original.entryDate);
  assert.throws(()=>sql.insertLedgerEntryRow(after,w,{...input,entryDate:'2026-05-13'}),sql.SqliteValidationError);
  assert.throws(()=>sql.insertLedgerEntryRow(after,w,{...input,amount:9}),sql.SqliteValidationError);
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM ledger_entries').get().n,1);
  const next=sql.insertLedgerEntryRow(after,w,{...input,idempotencyKey:'next-day'});
  assert.equal(next.entryDate,'2026-05-13');
});

test('a draft edit with no rate preserves the original, including a precise historical import',t=>{
  const {db,w,entry}=setup(t);
  const draft=sql.insertLedgerEntryRow(db,w,{...entry,id:'fx',exchangeRate:1.234567,postingStatus:'draft'});
  const update=(values={})=>sql.updateLedgerEntryRow(db,w,draft.id,{...entry,details:'updated',...values});
  assert.equal(update().exchangeRate,1.234567);
  db.prepare('UPDATE ledger_entries SET exchange_rate=? WHERE id=?').run(0.00001,draft.id);
  assert.equal(update().exchangeRate,0.00001);
  for (const exchangeRate of [0,'٠',null,-1,0.00001]) {
    assert.throws(()=>update({exchangeRate}),sql.SqliteValidationError);
    assert.equal(db.prepare('SELECT exchange_rate rate FROM ledger_entries WHERE id=?').get(draft.id).rate,0.00001);
  }
  assert.equal(update({exchangeRate:'٢٫٢٥'}).exchangeRate,2.25);
  assert.equal(sql.insertLedgerEntryRow(db,w,entry).exchangeRate,1);
});
