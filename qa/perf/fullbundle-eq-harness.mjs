// PERF-001 deterministic source-vs-source FullBundle check on one reusable
// synthetic SQLite fixture. No customer data, production credentials or writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
const [mode, repoRoot, dbPath, argument, unverifiedPercentText] = process.argv.slice(2);
if (!['seed','capture'].includes(mode) || !repoRoot || !dbPath || !argument) {
  console.error('Usage: node fullbundle-eq-harness.mjs seed|capture repoDir dbPath records|outputFile [unverifiedPercent]');
  process.exit(2);
}
const sql = await import(pathToFileURL(path.resolve(repoRoot,'server/sqliteDb.ts')).href);
const ws = sql.DEFAULT_WORKSPACE_ID;
let db;
try {
  db = sql.getSqliteDb(dbPath);
  if (mode==='seed') {
    const n=Number(argument), unverifiedPercent=Number(unverifiedPercentText||0);
    if (!Number.isSafeInteger(n)||n<10||n>100000 || ![0,5].includes(unverifiedPercent)) throw Error('Invalid synthetic fixture parameters');
    sql.ensureEmptyWorkspace(db,ws);
    const acc=sql.upsertAccountRow(db,ws,{name:'Synthetic perf account',category:'clients',currency:'ريال',openingBalance:0,codeNumber:9001});
    const items=Math.max(1000,Math.floor(n/10)), now='2026-01-01T00:00:00.000Z';
    db.exec('BEGIN');
    try {
      const item=db.prepare('INSERT INTO inventory_items (id,workspace_id,name,quantity,avg_cost,selling_price,quantity_unverified,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)');
      const ledger=db.prepare('INSERT INTO ledger_entries (id,workspace_id,account_id,account_name,kind,type_label,payment,direction,amount,entry_date,entry_number,doc_type,invoice_content,created_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      const line=db.prepare('INSERT INTO invoice_lines (workspace_id,entry_id,line_kind,inventory_item_id,item_name,price,quantity,total,unit_cost_at_sale) VALUES (?,?,?,?,?,?,?,?,?)');
      for(let i=0;i<items;i++) item.run('it'+i,ws,'Synthetic item '+i,100,5,9,i%100<unverifiedPercent?1:0,now,now);
      for(let i=0;i<n;i++) {
        const sale=i%2===0;
        ledger.run('le'+i,ws,acc.id,'Synthetic perf account','invoice',sale?'مبيعات':'مشتريات','credit',sale?'credit':'debit',9,'2026-01-'+String(1+i%28).padStart(2,'0'),i+1,sale?3:2,'items',1700000000000+i);
        line.run(ws,'le'+i,'item','it'+(i%items),'Synthetic item '+(i%items),9,1,9,5);
      }
      db.exec('COMMIT');
    } catch(e) {db.exec('ROLLBACK'); throw e;}
    const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
    if(integrity!=='ok' || db.prepare('PRAGMA foreign_key_check').all().length) throw Error('Synthetic fixture integrity failure');
    console.log(JSON.stringify({mode,n,items,unverifiedPercent,integrity,source:path.resolve(repoRoot)}));
  } else {
    const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
    if(integrity!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length) throw Error('Invalid source fixture');
    const actual=sql.getFullWorkspaceBundle(db,ws,true);
    const json=JSON.stringify(actual);
    fs.writeFileSync(argument,json);
    console.log(JSON.stringify({mode,source:path.resolve(repoRoot),bytes:Buffer.byteLength(json),sha256:crypto.createHash('sha256').update(json).digest('hex'),integrity}));
  }
} finally {
  sql.closeSqliteDb();
}
