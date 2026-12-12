import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import * as old from './baseline/server/sqliteDb.ts';

const candidate = await import(process.env.QA_TARGET
  ? pathToFileURL(path.resolve(process.env.QA_TARGET,'server/sqliteDb.ts')).href
  : './server/sqliteDb.ts');

test('true pre-column sale reversal restores source journal cost rounded once per item across repeated lines', t => {
  const w='historical-reversal', folder=fs.mkdtempSync(path.join(os.tmpdir(),'independently-reverse-'));
  const file=path.join(folder,'test.sqlite');
  t.after(()=>{old.closeSqliteDb();candidate.closeSqliteDb();fs.rmSync(folder,{recursive:true,force:true});});
  let db=old.getSqliteDb(file);
  old.ensureEmptyWorkspace(db,w);
  const buyer=old.upsertAccountRow(db,w,{name:'Synthetic buyer',category:'clients',currency:'ريال'});
  const wh=old.upsertWarehouseRow(db,w,{name:'Synthetic warehouse'});
  const item=old.insertInventoryItemRow(db,w,{name:'Synthetic repeated product',warehouseId:wh.id,currencyCode:'ريال',quantity:4,avgCost:1.234567});
  const line={inventoryItemId:item.id,itemName:item.name,quantity:1,price:20,unit:'حبة',total:20};
  old.insertLedgerEntryRow(db,w,{id:'sale',idempotencyKey:'sale',accountId:buyer.id,accountName:buyer.name,
    kind:'invoice',direction:'debit',payment:'credit',currency:'ريال',exchangeRate:1,warehouseId:wh.id,
    entryDate:'2025-06-01',amount:40,invoiceContent:'items',lines:[line,line]});
  old.closeSqliteDb();
  db=candidate.getSqliteDb(file);
  const cogs=id=>db.prepare(`SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) AS n FROM journal_entry_lines l
    JOIN journal_entries j ON j.id=l.journal_id JOIN accounts a ON a.id=l.account_id WHERE j.source_ledger_id=? AND a.system_posting_role='cost'`).get(id).n;
  assert.equal(cogs('sale'),247);
  const original=db.prepare("SELECT posted_base_units,unit_cost_at_sale,posted_cost_minor FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all();
  assert.deepEqual(original.map(r=>[r.posted_base_units,r.unit_cost_at_sale,r.posted_cost_minor]),[[1,1.234567,null],[1,1.234567,null]]);
  const {reversal}=candidate.reverseLedgerEntryRow(db,w,'sale',{reversalDate:'2025-06-02'});
  candidate.closeSqliteDb(); db=candidate.getSqliteDb(file);
  const stock=db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
  const posted=db.prepare('SELECT SUM(posted_cost_minor) AS n FROM invoice_lines WHERE entry_id=?').get(reversal.id).n;
  t.diagnostic(JSON.stringify({sourceJournal:cogs('sale'),reversalJournal:cogs(reversal.id),postedStockCost:posted,stock:[stock.quantity,stock.valuation_minor],expected:[4,494]}));
  assert.equal(cogs(reversal.id),-247); assert.equal(posted,247);
  assert.deepEqual([stock.quantity,stock.valuation_minor],[4,494]);
  assert.deepEqual(db.prepare("SELECT posted_base_units,unit_cost_at_sale,posted_cost_minor FROM invoice_lines WHERE entry_id='sale' ORDER BY id").all(),original);
});
