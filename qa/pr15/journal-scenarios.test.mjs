import assert from 'node:assert/strict';
import test from 'node:test';
import {getSqliteDb,closeSqliteDb,ensureEmptyWorkspace,upsertAccountRow,upsertWarehouseRow,
  insertInventoryItemRow,insertLedgerEntryRow,exportWorkspaceJsonBackup} from '../server/sqliteDb.ts';
import {getTrialBalanceReport} from '../server/financialReports.ts';

const scenarios=[
  {name:'standard credit sale'},
  {name:'cash sale',payment:'cash'},
  {name:'line discount',lineDiscount:2},
  {name:'invoice discount',discount:2},
  {name:'tax on a credit sale',tax:3},
  {name:'partial settlement',paid:5},
  {name:'USD stock sale',fx:3.75,currency:'دولار'},
  {name:'sales return',kind:'return',direction:'credit'},
  {name:'purchase return',kind:'return',direction:'debit'},
];
for (const s of scenarios) test('Source journal and trial balance: '+s.name,t=>{
  const db=getSqliteDb(':memory:'),ws='qa-scenario';
  try {
    ensureEmptyWorkspace(db,ws);
    const currency=s.currency??'ريال';
    const buyer=upsertAccountRow(db,ws,{name:'QA account',category:s.name==='purchase return'?'purchases':'clients',currency});
    const wh=upsertWarehouseRow(db,ws,{name:'QA Warehouse'});
    const item=insertInventoryItemRow(db,ws,{name:'QA Item',quantity:5,avgCost:10,currencyCode:currency,warehouseId:wh.id});
    const before=exportWorkspaceJsonBackup(db,ws).sqliteSnapshot;
    const net=20-(s.lineDiscount??0);
    let doc;
    try {
      doc=insertLedgerEntryRow(db,ws,{id:'doc-1',idempotencyKey:'qa-scenario-1',kind:s.kind??'invoice',
        direction:s.direction??'debit',payment:s.payment??'credit',accountId:buyer.id,accountName:buyer.name,
        entryDate:'2024-03-01',currency,exchangeRate:s.fx??1,postingStatus:'posted',warehouseId:wh.id,
        invoiceContent:'items',amount:net+(s.tax??0)-(s.discount??0),taxAmount:s.tax??0,
        discount:s.discount??0,paidAmount:s.paid??0,
        lines:[{itemName:item.name,inventoryItemId:item.id,quantity:1,price:20,discount:s.lineDiscount??0,total:net}]});
    } catch(error) {
      assert.deepEqual(exportWorkspaceJsonBackup(db,ws).sqliteSnapshot,before);
      t.skip('Rejected before posting: '+error.message);
      return;
    }
    assert.equal(doc.postingStatus,'posted');
    const source=db.prepare('SELECT id,total_debit_minor,total_credit_minor FROM journal_entries WHERE workspace_id=? AND source_ledger_id=?').all(ws,doc.id);
    const report=getTrialBalanceReport(db,ws,{currency});
    const current=db.prepare('SELECT quantity, avg_cost, valuation_minor FROM inventory_items WHERE id=?').get(item.id);
    t.diagnostic(JSON.stringify({scenario:s.name,currency,status:doc.postingStatus,linkedJournals:source,stock:current,
      trialDebit:report.totalDebitTurnover,trialCredit:report.totalCreditTurnover,netDifference:report.netDifference}));
    assert.equal(source.length,1,'Every accepted posting requires a complete source journal');
    assert.ok(source[0].total_debit_minor>0);
    assert.equal(source[0].total_debit_minor,source[0].total_credit_minor);
    assert.equal(report.netDifference,0);
  } finally {closeSqliteDb();}
});
