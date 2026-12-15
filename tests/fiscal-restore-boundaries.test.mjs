import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import {
  closeSqliteDb, DEFAULT_WORKSPACE_ID as w, ensureEmptyWorkspace, exportWorkspaceJsonBackup,
  getSqliteDb, insertLedgerEntryRow, restoreUnifiedJsonBundle, saveWorkspaceSettingsRow,
  setWorkspaceClosedUntilDate, upsertAccountRow, workspaceBusinessDate,
} from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot, restoreWorkspaceSnapshot, snapshotFromTables } from '../server/workspaceSnapshot.ts';
import { defaultBusinessProfile } from '../src/utils/businessSetup.ts';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nasqo-fiscal-'));
  t.after(() => { closeSqliteDb(); rmSync(dir, {recursive: true, force: true}); });
  const file = join(dir, 'qa.sqlite');
  const db = getSqliteDb(file);
  ensureEmptyWorkspace(db, w);
  const account = upsertAccountRow(db, w, { name: 'Test', category: 'clients', currency: 'ريال' });
  function post(entryDate) {
    return insertLedgerEntryRow(db, w, { accountId: account.id, accountName: account.name,
      kind: 'voucher', direction: 'debit', amount: 8, payment: 'balance', currency: 'ريال', entryDate });
  }
  function archive() {
    const copy = exportWorkspaceJsonBackup(db, w);
    delete copy.sqliteSnapshot;
    return copy;
  }
  const lock = () => db.prepare('SELECT closed_until_date FROM workspaces WHERE id=?').get(w).closed_until_date;
  return { db, file, archive, lock, post };
}

test('FISC-001: collection restore retains the fiscal lock and calendar through restart', t => {
  const {db, file, post, archive, lock} = fixture(t);
  db.prepare('UPDATE workspaces SET business_profile_json=? WHERE id=?')
    .run(JSON.stringify({...defaultBusinessProfile(), timezone: 'UTC'}), w);
  setWorkspaceClosedUntilDate(db, w, '2024-02-29');
  const copy = archive();
  setWorkspaceClosedUntilDate(db, w, null);
  db.prepare('UPDATE workspaces SET business_profile_json=NULL WHERE id=?').run(w);
  restoreUnifiedJsonBundle(db, w, copy);
  assert.equal(lock(), '2024-02-29');
  const instant = new Date('2024-02-29T22:00:00Z');
  assert.equal(workspaceBusinessDate(db, w, instant), '2024-02-29');
  const before = captureWorkspaceSnapshot(db, w);
  assert.throws(() => post('٢٩/٠٢/٢٠٢٤'), /فترة مالية/);
  assert.deepEqual(captureWorkspaceSnapshot(db, w), before);
  assert.equal(post('2024-03-01').entryDate, '2024-03-01');
  closeSqliteDb();
  const reopened = getSqliteDb(file);
  assert.equal(reopened.prepare('SELECT closed_until_date FROM workspaces WHERE id=?').get(w).closed_until_date, '2024-02-29');
  assert.equal(workspaceBusinessDate(reopened, w, instant), '2024-02-29');
  assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), []);
});

test('FISC-001: legacy collections and pre-lock table manifests cannot silently reopen a closed period', t => {
  const {db, archive, lock} = fixture(t);
  const copy = archive();
  const tables = captureWorkspaceSnapshot(db, w).tables;
  delete tables.workspaces[0].closed_until_date;
  setWorkspaceClosedUntilDate(db, w, '2026-12-01');
  for (const until of [undefined, null, '2026-11-30']) {
    copy.workspace.closedUntilDate = until;
    restoreUnifiedJsonBundle(db, w, copy);
    assert.equal(lock(), '2026-12-01');
  }
  restoreWorkspaceSnapshot(db, w, snapshotFromTables(tables));
  assert.equal(lock(), '2026-12-01');
});

test('FISC-001: malformed fiscal settings reject full and collection restore before replacement', t => {
  const {db, archive} = fixture(t);
  const copy = archive();
  const tables = captureWorkspaceSnapshot(db, w).tables;
  setWorkspaceClosedUntilDate(db, w, '2026-12-01');
  const before = captureWorkspaceSnapshot(db, w);
  for (const bad of ['2026-02-30', '2026-1-1', '', ' ', 20260101]) {
    tables.workspaces[0].closed_until_date = bad;
    copy.workspace.closedUntilDate = bad;
    assert.throws(() => restoreWorkspaceSnapshot(db, w, snapshotFromTables(tables)), /تاريخ/);
    assert.throws(() => restoreUnifiedJsonBundle(db, w, copy), /تاريخ/);
    assert.deepEqual(captureWorkspaceSnapshot(db, w), before);
  }
  for (const bad of [[], ' ', ['2026-12-05']]) {
    assert.throws(() => saveWorkspaceSettingsRow(db, w, {closedUntilDate: bad}), /تاريخ/);
    assert.deepEqual(captureWorkspaceSnapshot(db, w), before);
  }
  const invalid = archive();
  invalid.workspace.businessProfile = {...defaultBusinessProfile(), timezone: 'Invalid/Zone'};
  assert.throws(() => restoreUnifiedJsonBundle(db, w, invalid));
  assert.deepEqual(captureWorkspaceSnapshot(db, w), before);
});

test('FISC-001: invalid posting dates or damaged stored lock fail before mutation', t => {
  const {db, post} = fixture(t);
  const before = captureWorkspaceSnapshot(db, w);
  for (const bad of ['not-a-date', '2026-02-30']) assert.throws(() => post(bad), /تاريخ/);
  assert.deepEqual(captureWorkspaceSnapshot(db, w), before);
  for (const bad of ['2026-02-30', ' ', '2026-1-1']) {
    db.prepare('UPDATE workspaces SET closed_until_date=? WHERE id=?').run(bad, w);
    const damaged = captureWorkspaceSnapshot(db, w);
    assert.throws(() => post('2026-03-01'), /تاريخ/);
    assert.deepEqual(captureWorkspaceSnapshot(db, w), damaged);
  }
});
