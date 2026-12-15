import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

// The production SQL is extracted verbatim from both read paths.
// Uses synthetic, in-memory SQLite only; never reads or mutates user data.
const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.resolve(here, '../../server/sqliteDb.ts'), 'utf8');
const sqlRegex = /`(SELECT il\.inventory_item_id AS item_id,[\s\S]*?GROUP BY il\.inventory_item_id)`/g;
const predicate = 'AND il.inventory_item_id IN (SELECT id FROM inventory_items WHERE workspace_id = ? AND quantity_unverified = 1)';
const queries = [...source.matchAll(sqlRegex)]
  .map(m => ({text: m[1], start: m.index + m[0].length}))
  .filter(q => q.text.includes(predicate));

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE inventory_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, quantity_unverified INTEGER NOT NULL, count2 REAL, count3 REAL);
  CREATE TABLE ledger_entries (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, deleted INTEGER NOT NULL, posting_status TEXT NOT NULL, doc_type INTEGER, kind TEXT, direction TEXT);
  CREATE TABLE invoice_lines (entry_id TEXT, inventory_item_id TEXT, line_kind TEXT, quantity REAL, bonus REAL, unit_num INTEGER);
`);
const insertItem=db.prepare('INSERT INTO inventory_items VALUES (?,?,?,?,?)');
insertItem.run('u','A',1,10,1);
insertItem.run('v','A',0,10,1);
insertItem.run('foreign','B',1,10,1);
const insertLedger=db.prepare('INSERT INTO ledger_entries VALUES (?,?,?,?,?,?,?)');
const insertLine=db.prepare('INSERT INTO invoice_lines VALUES (?,?,?,?,?,?)');
const txn=(id,ws,docType,quantity,item,opts={})=>{
 insertLedger.run(id,ws,opts.deleted||0,opts.status||'posted',docType,'invoice','credit');
 insertLine.run(id,item,'item',quantity,opts.bonus||0,opts.unit||1);
};
txn('purchase','A',3,2,'u');
txn('sale','A',2,1,'u');
txn('unitConversion','A',3,1,'u',{unit:2,bonus:1});
txn('draft','A',3,70,'u',{status:'draft'});
txn('deleted','A',3,60,'u',{deleted:1});
txn('verified','A',3,5,'v');
txn('foreign','B',3,6,'foreign');
txn('forgedReference','A',3,99,'foreign');
const run=(sql,ws='A')=>db.prepare(sql).all(ws,ws).map(r=>({item_id:r.item_id,net_qty:r.net_qty}));

test('both production SQL sites retain two parameters and unverified scope',()=>{
 assert.equal(queries.length,2);
 for(const q of queries){
   assert.ok(q.text.includes(predicate));
   assert.match(source.slice(q.start,q.start+100),/\.all\(workspaceId, workspaceId\)/);
 }
});
test('both production read paths use the same aggregate SQL',()=>assert.equal(queries[0].text,queries[1].text));
test('purchase, sale, unit conversion and bonus aggregate correctly',()=>assert.deepEqual(run(queries[0].text),[{item_id:'u',net_qty:12}]));
test('verified items stay out of unverified aggregate',()=>assert.ok(!run(queries[0].text).some(r=>r.item_id==='v')));
test('draft and deleted ledger entries are ignored',()=>assert.equal(run(queries[0].text)[0].net_qty,12));
test('cross-workspace item references cannot leak into aggregate',()=>{
 assert.deepEqual(run(queries[0].text,'B'),[{item_id:'foreign',net_qty:6}]);
 assert.deepEqual(run(queries[0].text,'A'),[{item_id:'u',net_qty:12}]);
});
test('zero unverified items yields empty aggregate without changing documents',()=>{
 const before=db.prepare('SELECT COUNT(*) AS n FROM invoice_lines').get().n;
 db.exec("UPDATE inventory_items SET quantity_unverified=0 WHERE id='u'");
 assert.deepEqual(run(queries[0].text),[]);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoice_lines').get().n,before);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
});
