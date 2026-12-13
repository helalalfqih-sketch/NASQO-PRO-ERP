import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const target=process.env.NASQO_REVIEW_TARGET;
if(!target)throw new Error('NASQO_REVIEW_TARGET required');
const sql=await import(pathToFileURL(resolve(target,'server/sqliteDb.ts')).href);
sql.closeSqliteDb();
const dir=mkdtempSync(join(tmpdir(),'nasqo-report-review-lock-'));
const file=join(dir,'synthetic.sqlite');
let db,writer;
try {
  db=sql.getSqliteDb(file);
  sql.ensureEmptyWorkspace(db,sql.DEFAULT_WORKSPACE_ID);
  db.exec('PRAGMA busy_timeout=0');
  writer=new DatabaseSync(file);
  writer.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
  let result;
  try {
    const report=sql.getInventoryMovementsReport(db,sql.DEFAULT_WORKSPACE_ID,{toDate:'2026-11-30',profitBasis:'avg'});
    result={read_under_other_writer:'PASS',item_rows:report.itemRows.length};
  } catch(error) {
    result={read_under_other_writer:'FAIL',error:String(error),code:error.code};
  }
  writer.exec('ROLLBACK');
  result.integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
  result.foreign_keys=db.prepare('PRAGMA foreign_key_check').all();
  console.log(JSON.stringify({target,...result},null,2));
} finally {
  if(writer)writer.close();
  sql.closeSqliteDb();
  rmSync(dir,{recursive:true,force:true});
}

