import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, insertLedgerEntryRow,
  setWorkspaceClosedUntilDate, upsertAccountRow } from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';
import * as legacy from '../server/legacyHttpFinance.ts';
import { liveId, livePrefix, legacyRef } from '../server/sqliteRuntimeSupport.ts';

const w = 'test';
const sha = 'abc123def456'.padEnd(64, '0');
const prefix = livePrefix(sha);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-legacy-lock-'));
  t.after(() => { closeSqliteDb(); rmSync(dir, {recursive: true, force: true}); });
  const db = getSqliteDb(join(dir, 'test.sqlite'));
  ensureEmptyWorkspace(db, w);
  const account = upsertAccountRow(db,w,{name:'Test', category:'clients', currency:'ريال'});
  const sample = {accountId: account.id, accountName: account.name, kind: 'voucher',
    direction: 'debit', amount: 8, payment: 'balance', currency: 'ريال'};
  const entry = (key, entryDate) => ({...sample, id: liveId(sha, 'ent', key),
    entryNumber: key, legacyRef: legacyRef(sha, 'input_move', key), entryDate});
  const post = (...entries) => legacy.postLegacyEntryRows(db, w, {entries});
  const rollback = (key = prefix) => legacy.rollbackLegacyLiveRows(db, w, key);
  const snapshot = () => captureWorkspaceSnapshot(db,w);
  return {db, sample, entry, post, rollback, snapshot};
}

test('legacy posting validates the entire workspace calendar, including localized dates, atomically', t => {
  const {db, entry, post, snapshot} = fixture(t);
  setWorkspaceClosedUntilDate(db, w, '2026-08-31');
  const before = snapshot();
  for (const date of [undefined, '', ' ', '2026-07-30', '٢٠٢٦-٠٧-٣٠', '۳۱/۰۸/۲۰۲۶', '2026-02-30']) {
    assert.throws(() => post(entry(1, '2026-09-01'), entry(2, date)), /فترة مالية|الفترة المالية/);
    assert.deepEqual(snapshot(), before);
  }
  assert.equal(post(entry(3, '٢٠٢٦-٠٩-٠١')).added, 1);
  assert.equal(db.prepare('SELECT entry_date FROM ledger_entries').get().entry_date, '٢٠٢٦-٠٩-٠١');
});

test('rollback preserves native and adjacent IDs and removes only proven live batch records', t => {
  const {db, sample, entry, post, rollback, snapshot} = fixture(t);
  for (const id of ['summer2_new-draft', prefix + '2_ent_7', prefix + '_ent_8']) {
    insertLedgerEntryRow(db, w, {...sample, id, postingStatus:'draft', entryDate:'2026-07-30'});
  }
  const before = snapshot();
  assert.equal(rollback('summer').ledgerRemoved, 0);
  assert.deepEqual(snapshot(), before);
  const card = (kind, source) => ({id:liveId(sha,kind,1), name:'Imported', codeNumber:2,
    legacyRef:legacyRef(sha,source,1)});
  const account = {...card('acc','customers'),category:'clients'};
  const warehouse = card('wh','stores');
  legacy.mergeLegacyMasterRows(db, w, {accounts:[account], warehouses:[warehouse],
    inventory:[{...card('inv','products'),warehouseId:warehouse.id,quantity:0}]});
  post({...entry(1, '2026-08-31'), accountId:account.id});
  assert.deepEqual(rollback(), {ledgerRemoved:1, accountsRemoved:1, inventoryRemoved:1, warehousesRemoved:1});
  assert.deepEqual(snapshot().tables.ledger_entries, before.tables.ledger_entries);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const after = snapshot();
  assert.equal(rollback().ledgerRemoved, 0);
  assert.deepEqual(snapshot(), after);
});

test('fiscal lock and conflicting source signatures each block the whole rollback without mutation', t => {
  const {db, entry, post, rollback, snapshot} = fixture(t);
  post(entry(1, '2026-09-01'), entry(2, '٣١/٠٨/٢٠٢٦'));
  setWorkspaceClosedUntilDate(db, w, '2026-08-31');
  const locked = snapshot();
  assert.throws(() => rollback(), /فترة مالية/);
  assert.deepEqual(snapshot(), locked);
  setWorkspaceClosedUntilDate(db, w, null);
  const collision = sha.slice(0, 10) + 'ff';
  post({...entry(3, '2026-09-02'), legacyRef:legacyRef(collision, 'input_move', 3)});
  const mixed = snapshot();
  assert.throws(() => rollback(), /مصدر/);
  assert.deepEqual(snapshot(), mixed);
});

test('a later reference blocks deletion and rolls back the batch without detaching other records', t => {
  const {db, entry, post, rollback, snapshot} = fixture(t);
  const id = liveId(sha, 'acc', 1);
  legacy.mergeLegacyMasterRows(db, w, {accounts:[{id, name:'Imported', category:'clients', codeNumber:2,
    legacyRef:legacyRef(sha,'customers',1)}]});
  post({...entry(1,'2026-09-01'), accountId:id});
  db.prepare("INSERT INTO alerts(workspace_id,account_id) VALUES (?,?)").run(w,id);
  const before = snapshot();
  assert.throws(() => rollback(), /مرتبطة/);
  assert.deepEqual(snapshot(), before);
});
