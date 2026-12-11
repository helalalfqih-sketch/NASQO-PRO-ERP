import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow, upsertWarehouseRow,
  insertInventoryItemRow, insertLedgerEntryRow, exportWorkspaceJsonBackup} from '../server/sqliteDb.ts';

const dest = process.env.PR15_TMP;
assert.ok(dest);
fs.mkdirSync(dest,{recursive:true});
const filename=path.join(dest,'previous.db');
assert.ok(!fs.existsSync(filename),'Seed a new synthetic database only');
const db=getSqliteDb(filename), ws='qa-prev';
try {
  ensureEmptyWorkspace(db,ws);
  const buyer=upsertAccountRow(db,ws,{name:'QA Customer',category:'clients',currency:'ريال'});
  const wh=upsertWarehouseRow(db,ws,{name:'QA WH'});
  const item=insertInventoryItemRow(db,ws,{name:'historic-stock',warehouseId:wh.id,quantity:2,avgCost:10});
  const precise=insertInventoryItemRow(db,ws,{name:'historic-precision',warehouseId:wh.id,quantity:4,avgCost:1.234567});
  const sale=insertLedgerEntryRow(db,ws,{id:'historic-sale',kind:'invoice',direction:'debit',payment:'credit',
    currency:'ريال',entryDate:'2024-03-01',postingStatus:'posted',invoiceContent:'items',amount:25,
    accountId:buyer.id,accountName:buyer.name,warehouseId:wh.id,
    lines:[{quantity:1,price:25,itemName:item.name,inventoryItemId:item.id}]});
  assert.equal(sale.postingStatus,'posted');
  assert.ok(!db.prepare('pragma table_info(invoice_lines)').all().some(x=>x.name==='posted_cost_minor'));
  assert.equal(db.prepare('select avg_cost from inventory_items where id=?').get(precise.id).avg_cost,1.234567);
  fs.writeFileSync(path.join(dest,'previous.json'),JSON.stringify(exportWorkspaceJsonBackup(db,ws)));
  fs.writeFileSync(path.join(dest,'keys.json'),JSON.stringify({item:item.id,precise:precise.id}));
} finally { closeSqliteDb(); }
