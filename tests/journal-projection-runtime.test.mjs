import assert from 'node:assert/strict';
import test from 'node:test';
import { getTrialBalanceReport, readJournalProjections } from '../server/financialReports.ts';
import { closeSqliteDb, ensureEmptyWorkspace, getSqliteDb, insertJournalEntryRow,
  upsertAccountRow, SqliteValidationError } from '../server/sqliteDb.ts';

function fixture(t) {
  const db = getSqliteDb(':memory:');
  t.after(closeSqliteDb);
  const ws = 'projection-qa';
  for (const scope of [ws, 'isolated']) {
    ensureEmptyWorkspace(db, scope);
    const accounts = ['debit', 'credit'].map(name => upsertAccountRow(db, scope,
      {name, category:'shop', currency:'دولار'}));
    for (const day of [2, 1]) {
      insertJournalEntryRow(db, scope, {
        entryDate: '2026-01-0'+day, description: 'entry '+day, currency:'دولار',
        exchangeRate:0.00001, idempotencyKey:'perf-'+scope+'-'+day,
        lines:[{accountId:accounts[0].id, debit:day+0.21}, {accountId:accounts[1].id, credit:day+0.21}],
      });
    }
  }
  return {db,ws};
}

for (const [field, sql] of [
  ['total_credit_minor', 'UPDATE journal_entries SET total_credit_minor=9007199254740992 WHERE workspace_id=?'],
  ['leg id', 'UPDATE journal_entry_lines SET id=9007199254740992 WHERE id=(SELECT min(id) FROM journal_entry_lines WHERE workspace_id=?)'],
  ['total_debit_minor', 'UPDATE journal_entries SET total_debit_minor=9007199254740992 WHERE workspace_id=?'],
  ['line debit', 'UPDATE journal_entry_lines SET debit_minor=9007199254740992 WHERE workspace_id=? AND debit_minor>0'],
]) {
  test('unsafe '+field+' still blocks projections and trial balance without writes', t => {
    const {db,ws} = fixture(t);
    db.prepare(sql).run(ws);
    const changes = db.prepare('SELECT total_changes() AS n');
    const count = changes.get().n;
    assert.throws(()=>readJournalProjections(db,ws),{code:'ERR_OUT_OF_RANGE'});
    assert.throws(()=>getTrialBalanceReport(db,ws),{code:'ERR_OUT_OF_RANGE'});
    assert.equal(changes.get().n,count);
    assert.equal(db.isTransaction,false);
    assert.equal(readJournalProjections(db,'isolated').length,2);
  });
}

test('journal projections avoid staging entire SQLite result sets', t => {
  const {db,ws} = fixture(t);
  const prepare = db.prepare.bind(db);
  const queries = [];
  db.prepare = sql => {
    const stmt = prepare(sql);
    queries.push(sql);
    stmt.all = () => assert.fail('Eager materialization of journal rows');
    return stmt;
  };
  assert.equal(readJournalProjections(db,ws).length,2);
  assert.equal(queries.length,2);
  for (const sql of queries) assert.doesNotMatch(sql,/SELECT\s+\*/i);
});

test('ordered, isolated journal projections preserve amounts, FX and source filtering without writes', t => {
  const {db,ws} = fixture(t);
  const accounts = db.prepare('SELECT id FROM accounts WHERE workspace_id=? ORDER BY name DESC').all(ws);
  const before = db.prepare('SELECT total_changes() AS n');
  const changes = before.get().n;
  const rows = readJournalProjections(db,ws);
  assert.deepEqual(rows.map(r=>[r.details,r.currency,r.exchangeRate,r.amount]), [
    ['entry 1','دولار',0.00001,1.21], ['entry 2','دولار',0.00001,2.21]
  ]);
  for (const [i,row] of rows.entries()) {
    const minor = 121 + i*100;
    assert.deepEqual(row.journalLines,[
      {accountId:accounts[0].id,debitMinor:minor,creditMinor:0},
      {accountId:accounts[1].id,debitMinor:0,creditMinor:minor},
    ]);
  }
  assert.equal(before.get().n,changes);
  db.prepare(`INSERT INTO ledger_entries (id,workspace_id,account_id,account_name,kind,type_label,payment,
    direction,amount,entry_date,created_at_ms) VALUES ('linked',?,?,'debit','invoice','sale','credit','debit',1.21,'2026-01-01',1)`)
    .run(ws,accounts[0].id);
  db.prepare("UPDATE journal_entries SET source_ledger_id='linked' WHERE workspace_id=? AND description='entry 1'").run(ws);
  assert.deepEqual(readJournalProjections(db,ws),rows.slice(1));
  assert.deepEqual(readJournalProjections(db,ws,true),rows);
  // Linked legs must still fail validation even in the standalone-only projection.
  db.prepare(`UPDATE journal_entry_lines SET debit_minor=1.5 WHERE debit_minor>0 AND journal_id IN
    (SELECT id FROM journal_entries WHERE source_ledger_id='linked')`).run();
  const after = before.get().n;
  assert.throws(()=>readJournalProjections(db,ws),SqliteValidationError);
  assert.equal(before.get().n,after);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
