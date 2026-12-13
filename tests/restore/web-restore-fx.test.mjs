import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeAccountSummary } from '../../src/accounting.ts';
import { readJournalProjections } from '../../server/financialReports.ts';
import {
  closeSqliteDb, DEFAULT_WORKSPACE_ID as workspace, ensureEmptyWorkspace,
  exportWorkspaceJsonBackup, getFullWorkspaceBundle, getSqliteDb,
  insertCashTransferAtomic, insertJournalEntryRow, insertLedgerEntryRow, restoreUnifiedJsonBundle,
  SqliteValidationError, upsertAccountRow,
} from '../../server/sqliteDb.ts';
import { captureWorkspaceSnapshot, snapshotFromTables } from '../../server/workspaceSnapshot.ts';

const conversion = 'مصارفة الكل بعملة ريال';
const date = '2026-12-01';

function isolated(run) {
  const directory = mkdtempSync(join(tmpdir(), 'nasqo-phase-a-web-fx-'));
  const file = join(directory, 'fixture.sqlite');
  try {
    const db = getSqliteDb(file);
    ensureEmptyWorkspace(db, workspace);
    const account = upsertAccountRow(db, workspace, { name: 'QA customer', category: 'clients', currency: 'دولار' });
    const other = upsertAccountRow(db, workspace, { name: 'QA counterpart', category: 'shop', currency: 'دولار' });
    run({ db, account, other, reopen() { closeSqliteDb(); return getSqliteDb(file); } });
  } finally {
    closeSqliteDb();
    rmSync(directory, { recursive: true, force: true });
  }
}

function journal(db, account, other, rate) {
  return insertJournalEntryRow(db, workspace, {
    entryDate: date, currency: 'دولار', exchangeRate: rate,
    lines: [{ accountId: account.id, debit: 400 }, { accountId: other.id, credit: 400 }],
  });
}

function voucher(db, account) {
  return insertLedgerEntryRow(db, workspace, {
    accountId: account.id, kind: 'voucher', direction: 'debit', payment: 'balance',
    amount: 400, currency: 'دولار', entryDate: date, exchangeRate: 1,
  });
}

function checkSqlite(db) {
  assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check), ['ok']);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
}

function exactArchive(db, change) {
  const archive = exportWorkspaceJsonBackup(db, workspace);
  const tables = structuredClone(archive.sqliteSnapshot.tables);
  change(tables);
  archive.sqliteSnapshot = snapshotFromTables(tables);
  return archive;
}

test('restored historical journals keep sub-floor rates and aggregate before display after restart', () => {
  isolated(({ db, account, other, reopen }) => {
    journal(db, account, other, 0.00001);
    journal(db, account, other, 0.00001);
    const archive = exportWorkspaceJsonBackup(db, workspace);
    restoreUnifiedJsonBundle(db, workspace, archive);
    const restored = reopen();
    checkSqlite(restored);
    const entries = readJournalProjections(restored, workspace);
    assert.deepEqual(entries.map(e => e.exchangeRate), [0.00001, 0.00001]);
    const report = computeAccountSummary(account, entries, conversion);
    assert.equal(report.debitTotalExact, '0.008');
    assert.equal(report.presentation.debitTotal, 0.01);
    assert.deepEqual(captureWorkspaceSnapshot(restored, workspace), archive.sqliteSnapshot);
  });
});

test('cross-currency transfer requires a supported explicit rate and preserves both legs across restore', () => {
  isolated(({ db, account, reopen }) => {
    const dest = upsertAccountRow(db, workspace, { name: 'QA local cash', category: 'shop', currency: 'ريال' });
    const args = { fromAccountId: account.id, toAccountId: dest.id, fromCurrency: 'دولار',
      toCurrency: 'ريال', amount: 200, entryDate: date };
    const before = captureWorkspaceSnapshot(db, workspace);
    for (const input of [args, { ...args, exchangeRate: 0.00001 }]) {
      assert.throws(() => insertCashTransferAtomic(db, workspace, input), SqliteValidationError);
      assert.deepEqual(captureWorkspaceSnapshot(db, workspace), before);
    }
    const transfer = insertCashTransferAtomic(db, workspace, { ...args, exchangeRate: 0.0001 });
    assert.equal(transfer.convertedAmount, 0.02);
    const archive = exportWorkspaceJsonBackup(db, workspace);
    restoreUnifiedJsonBundle(db, workspace, archive);
    const restored = reopen();
    checkSqlite(restored);
    const entries = getFullWorkspaceBundle(restored, workspace, true).ledger;
    assert.equal(entries.length, 2);
    const legs = [transfer.outEntry.id, transfer.inEntry.id].map(id => {
      const entry = entries.find(e => e.id === id);
      return [entry.currency, entry.amount, entry.exchangeRate];
    });
    assert.deepEqual(legs, [['دولار', 200, 0.0001], ['ريال', 0.02, 0.0001]]);
  });
});

for (const source of ['legacy_sqlite', 'smartpro_sql']) {
  test('exact restore preserves the historical zero sentinel for ' + source, () => {
    isolated(({ db, account, reopen }) => {
      // Imported historical vouchers predate native settlement journals.
      // Seed the original register format without fabricating a native GL link.
      db.prepare(`INSERT INTO ledger_entries(id,workspace_id,account_id,account_name,kind,type_label,
        payment,direction,amount,entry_number,entry_date,created_at_ms,currency,exchange_rate,raw_dain,raw_madin,source_origin)
        VALUES ('legacy',?,?,?,'voucher','history','balance','debit',400,1001,?,1,'دولار',0,400,0,?)`)
        .run(workspace, account.id, account.name, date, source);
      const archive = exportWorkspaceJsonBackup(db, workspace);
      assert.equal(archive.sqliteSnapshot.tables.journal_entries.length, 0);
      restoreUnifiedJsonBundle(db, workspace, archive);
      const restored = reopen();
      checkSqlite(restored);
      const ledger = getFullWorkspaceBundle(restored, workspace, true).ledger;
      assert.equal(ledger[0].exchangeRate, 0);
      assert.equal(ledger[0].sourceOrigin, source);
      assert.equal(computeAccountSummary(account, ledger, conversion).debitTotalExact, '400');
    });
  });
}

const invalidCases = [
  { name: 'exact journal', exact: true, journal: true },
  { name: 'exact modern register', exact: true, journal: false },
  { name: 'collection-format modern register', exact: false, journal: false },
];

for (const spec of invalidCases) {
  test('reject explicit zero in ' + spec.name + ' before replacement, including after restart', () => {
    isolated(({ db, account, other, reopen }) => {
      if (spec.journal) journal(db, account, other, 1);
      else voucher(db, account);
      let archive;
      if (spec.exact) {
        archive = exactArchive(db, tables => {
          const rows = spec.journal ? tables.journal_entries : tables.ledger_entries;
          assert.equal(rows.length, 1);
          rows[0].exchange_rate = 0;
        });
      } else {
        archive = exportWorkspaceJsonBackup(db, workspace);
        delete archive.sqliteSnapshot;
        assert.equal(archive.ledger[0].sourceOrigin, 'native');
        archive.ledger[0].exchangeRate = 0;
      }
      // This valid, newer destination row makes accidental replacement observable.
      const marker = upsertAccountRow(db, workspace, { name: 'QA destination only', category: 'clients' });
      const before = captureWorkspaceSnapshot(db, workspace);
      let rejected = false;
      try {
        restoreUnifiedJsonBundle(db, workspace, archive);
      } catch (error) {
        if (!(error instanceof SqliteValidationError) || error.status !== 400) throw error;
        rejected = true;
      }

      const restored = reopen();
      checkSqlite(restored);
      let reportReadable = true;
      try {
        const entries = spec.journal ? readJournalProjections(restored, workspace)
          : getFullWorkspaceBundle(restored, workspace, true).ledger;
        computeAccountSummary(account, entries, conversion);
      } catch (error) {
        if (!(error instanceof SqliteValidationError || error instanceof RangeError)) throw error;
        reportReadable = false;
      }
      const rateQuery = spec.journal ? 'SELECT exchange_rate FROM journal_entries WHERE workspace_id=?'
        : 'SELECT exchange_rate FROM ledger_entries WHERE workspace_id=?';
      const storedRate = restored.prepare(rateQuery).get(workspace).exchange_rate;
      const markerPresent = Boolean(restored.prepare('SELECT id FROM accounts WHERE id=? AND workspace_id=?').get(marker.id, workspace));
      assert.deepEqual({
        rejected, storedRate, markerPresent, reportReadable,
        snapshotPreserved: captureWorkspaceSnapshot(restored, workspace).sha256 === before.sha256,
      }, { rejected: true, storedRate: 1, markerPresent: true, reportReadable: true, snapshotPreserved: true });
    });
  });
}
