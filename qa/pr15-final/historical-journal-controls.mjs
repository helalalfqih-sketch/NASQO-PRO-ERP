import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [main, previous, candidate, fixtures, output] = process.argv.slice(2);
const sources = {main, previous, candidate};
const results = [];
for (const [seed, mode, writer] of [
  ['main', 'first-return', 'main'], ['main', 'first-return', 'candidate'],
  ['previous', 'consumed-return', 'previous'], ['previous', 'consumed-return', 'candidate'],
]) {
  const sql = await import(pathToFileURL(path.resolve(sources[writer], 'server/sqliteDb.ts')));
  const ws = sql.DEFAULT_WORKSPACE_ID;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr15-historical-control-'));
  const file = path.join(dir, 'copy.sqlite');
  fs.copyFileSync(path.join(fixtures, seed, 'original.sqlite'), file);
  const ids = JSON.parse(fs.readFileSync(path.join(fixtures, seed, 'ids.json'), 'utf8'));
  const item = mode === 'first-return' ? ids.fresh : ids.item;
  const source = mode === 'first-return' ? 'old-unreturned' : 'old-sale';
  const posting = 'qa-return-control';
  try {
    let db = sql.getSqliteDb(file);
    const stock = () => {
      const row = db.prepare('SELECT * FROM inventory_items WHERE id=?').get(item);
      return {quantity: row.quantity, unitCost: row.avg_cost, exactMinor: row.valuation_minor ?? null};
    };
    const before = stock();
    let error = null;
    try {
      sql.insertLedgerEntryRow(db, ws, {id:posting, idempotencyKey:posting, accountId:ids.customer, payment:'credit',
        kind:'return', direction:'credit', currency:'ريال', exchangeRate:1, postingStatus:'posted', entryDate:'2025-06-02',
        warehouseId:ids.wh, invoiceContent:'items', documentNumber:source, originalInvoiceId:source, amount:25,
        lines:[{inventoryItemId:item, itemName:'Synthetic unit', unit:'حبة', quantity:1, price:25, total:25}]});
    } catch (e) { error = e.message; }
    sql.closeSqliteDb();
    db = sql.getSqliteDb(file);
    const journals = db.prepare('SELECT id FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?').all(ws, posting);
    const legs = db.prepare(`SELECT a.system_posting_role AS role,l.debit_minor AS debit,l.credit_minor AS credit
      FROM journal_entries j JOIN journal_entry_lines l ON j.id=l.journal_id JOIN accounts a ON a.id=l.account_id
      WHERE j.workspace_id=? AND j.source_ledger_id=? ORDER BY l.debit_minor,l.credit_minor,role`).all(ws,posting);
    const ledgerRows = db.prepare('SELECT count(*) AS n FROM ledger_entries WHERE workspace_id=? AND id=?').get(ws,posting).n;
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    assert.equal(integrity,'ok'); assert.deepEqual(fk,[]);
    results.push({seed,mode,writer,before,after:stock(),error,ledgerRows,journalCount:journals.length,legs,integrity,foreignKeyErrors:fk.length});
  } finally { sql.closeSqliteDb(); fs.rmSync(dir,{recursive:true,force:true}); }
}
fs.writeFileSync(output, JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results));
const [priorFirst, candidateFirst, priorDuplicate, candidateDuplicate] = results;
assert.equal(priorFirst.error,null); assert.equal(priorFirst.after.quantity,5);
assert.equal(priorDuplicate.before.quantity,4);
const issues = [];
if (candidateFirst.error || candidateFirst.ledgerRows !== 1 || candidateFirst.after.quantity !== 5) issues.push('A legitimate historical first return failed to post.');
if (candidateDuplicate.error === null || candidateDuplicate.ledgerRows || candidateDuplicate.journalCount || candidateDuplicate.after.quantity !== 4) issues.push('An exhausted historical return changed stock or accounting.');
assert.deepEqual(issues,[]);
