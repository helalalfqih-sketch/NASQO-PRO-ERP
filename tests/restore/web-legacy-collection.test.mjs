import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeAccountSummary } from '../../src/accounting.ts';
import {
  closeSqliteDb, DEFAULT_WORKSPACE_ID as workspace, ensureEmptyWorkspace,
  exportWorkspaceJsonBackup, getFullWorkspaceBundle, getSqliteDb,
  insertLedgerEntryRow, restoreUnifiedJsonBundle, upsertAccountRow,
} from '../../server/sqliteDb.ts';

for (const origin of ['legacy_sqlite', 'smartpro_sql']) {
  test('collection restore preserves the recorded zero FX sentinel from ' + origin, t => {
    const directory = mkdtempSync(join(tmpdir(), 'nasqo-legacy-currency-'));
    const file = join(directory, 'test.sqlite');
    t.after(() => {
      closeSqliteDb();
      rmSync(directory, { recursive: true, force: true });
    });
    const db = getSqliteDb(file);
    ensureEmptyWorkspace(db, workspace);
    const account = upsertAccountRow(db, workspace, { name: 'QA legacy account', category: 'clients', currency: 'دولار' });
    const voucher = insertLedgerEntryRow(db, workspace, {
      accountId: account.id, kind: 'voucher', direction: 'debit', payment: 'balance',
      amount: 400, currency: 'دولار', exchangeRate: 1, entryDate: '2026-12-01',
    });
    // Model the stored legacy row, before exporting through the normal service.
    const seeded = db.prepare('UPDATE ledger_entries SET source_origin=?, exchange_rate=0, raw_dain=400, raw_madin=0 WHERE workspace_id=? AND id=?')
      .run(origin, workspace, voucher.id);
    assert.equal(seeded.changes, 1);
    const archive = exportWorkspaceJsonBackup(db, workspace);
    assert.equal(archive.ledger[0].exchangeRate, 0);
    assert.equal(archive.ledger[0].sourceOrigin, origin);
    delete archive.sqliteSnapshot; // Older unified exports have only collections.
    restoreUnifiedJsonBundle(db, workspace, archive);
    closeSqliteDb();
    const reopened = getSqliteDb(file);
    assert.equal(reopened.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(reopened.prepare('PRAGMA foreign_key_check').all(), []);
    const ledger = getFullWorkspaceBundle(reopened, workspace, true).ledger;
    assert.equal(ledger.length, 1);
    const entry = ledger[0];
    const report = computeAccountSummary(account, ledger, 'مصارفة الكل بعملة ريال');
    assert.deepEqual({ rate: entry.exchangeRate, source: entry.sourceOrigin, debit: report.debitTotalExact },
      { rate: 0, source: origin, debit: '400' });
  });
}
