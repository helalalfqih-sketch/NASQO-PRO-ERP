import test from 'node:test';
import assert from 'node:assert/strict';
import {readHistoricalInventoryValuations as read} from '../server/historicalInventoryValuation.ts';
import {fixture,sql} from './audit03-fixture.mjs';
const at=(f,date='2026-11-30')=>read(f.db,f.workspace,date).get(f.item.id);
function verified(f,qty,value,date) {
  const before=f.snapshot(), row=at(f,date);
  assert.equal(f.snapshot(),before,'reader must never mutate');
  assert.equal(row?.costAvailability,'verified',JSON.stringify(row));
  assert.equal(row.quantity,qty);assert.equal(row.remainingValue,value);
  assert.equal(row.valueMinor,Number(BigInt(String(Math.round(value*100)))));
  return row;
}
for(const sellLater of [false,true]) test(`later movements cannot reprice earlier inventory (equal quantity=${sellLater})`,t=>{
 const f=fixture(t);f.post('credit',1,10);f.post('credit',1,30,'2026-12-01');
 if(sellLater)f.post('debit',1,40,'2026-12-02');
 const row=verified(f,1,10);assert.equal(row.unitCost,10);assert.equal(row.sourceLedgerIds.length,1);
});
test('before the first receipt is a proven zero, not the current catalog cost',t=>{
 const f=fixture(t);f.post('credit',2,30);verified(f,0,0,'2026-10-31');
});
test('empty catalog prices do not create carrying value or journals',t=>{
 const f=fixture(t);verified(f,0,0);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM journal_entries').get().n,0);
});
test('source-linked purchase reversal is effective on its own date',t=>{
 const f=fixture(t);f.post('credit',1,10);const p=f.post('credit',1,30,'2026-11-15');
 sql.reverseLedgerEntryRow(f.db,f.workspace,p.id,{reversalDate:'2026-12-02'});
 verified(f,2,40);verified(f,1,10,'2026-12-02');
});
test('repeated item lines conserve the single allocated posted cost',t=>{
 const f=fixture(t);f.post('credit',3,10,'2026-11-01',{lines:[1,2].map(quantity=>({inventoryItemId:f.item.id,itemName:f.item.name,unit:'each',quantity,price:10,total:quantity*10}))});
 const costs=f.db.prepare('SELECT posted_cost_minor c FROM invoice_lines ORDER BY id').all().map(r=>r.c);
 assert.deepEqual(costs,[3000,0]);verified(f,3,30);
});
test('recorded base units survive later optional-unit metadata changes',t=>{
 const f=fixture(t);f.post('credit',1,100,'2026-11-01',{lines:[{inventoryItemId:f.item.id,itemName:f.item.name,unit:'pack',unitNum:2,quantity:1,price:100,total:100}]});
 f.db.prepare('UPDATE inventory_items SET count2=20 WHERE id=?').run(f.item.id);
 verified(f,10,100);
});
test('minor-unit totals are independent of binary decimal addition',t=>{
 const f=fixture(t);f.post('credit',1,0.1);f.post('credit',1,0.2);
 const row=verified(f,2,0.3);assert.equal(row.valueMinor,30);
});
test('restart retains dated exact values and source identities',t=>{
 const f=fixture(t);f.post('credit',100,2400);f.post('debit',22,3200,'2026-11-02');
 const before=verified(f,78,187200);f.restart();assert.deepEqual(at(f),before);
 assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
const corruptions=[
 ['missing posted cost',f=>f.db.prepare('UPDATE invoice_lines SET posted_cost_minor=NULL WHERE inventory_item_id=?').run(f.item.id)],
 ['missing recorded base units',f=>f.db.prepare('UPDATE invoice_lines SET posted_base_units=NULL WHERE inventory_item_id=?').run(f.item.id)],
 ['conflicting currency',f=>f.db.prepare("UPDATE ledger_entries SET currency='دولار' WHERE workspace_id=?").run(f.workspace)],
 ['conflicting warehouse',f=>f.db.prepare("UPDATE ledger_entries SET warehouse_id='other' WHERE workspace_id=?").run(f.workspace)],
 ['missing zero-origin proof',f=>f.db.prepare("DELETE FROM audit_log WHERE table_name='inventory_items' AND row_id=? AND action='insert'").run(f.item.id)],
 ['unverified opening',f=>f.db.prepare('UPDATE inventory_items SET quantity_unverified=1 WHERE id=?').run(f.item.id)],
 ['unreconciled current value',f=>f.db.prepare('UPDATE inventory_items SET valuation_minor=9999 WHERE id=?').run(f.item.id)],
 ['unreconciled current quantity',f=>f.db.prepare('UPDATE inventory_items SET quantity=99 WHERE id=?').run(f.item.id)],
 ['unbalanced journal header',f=>f.db.prepare('UPDATE journal_entries SET total_debit_minor=9999 WHERE workspace_id=?').run(f.workspace)],
 ['wrong inventory account role',f=>f.db.prepare("UPDATE accounts SET system_posting_role=NULL WHERE workspace_id=? AND system_posting_role='inventory'").run(f.workspace)],
 ['missing source journal',f=>f.db.prepare('UPDATE journal_entries SET source_ledger_id=NULL WHERE workspace_id=?').run(f.workspace)],
 ['legacy source without native provenance',f=>f.db.prepare("UPDATE ledger_entries SET source_origin='legacy' WHERE workspace_id=?").run(f.workspace)],
 ['draft with persisted stock effects',f=>f.db.prepare("UPDATE ledger_entries SET posting_status='draft' WHERE workspace_id=?").run(f.workspace)],
 ['unknown count operation',f=>f.db.prepare("INSERT INTO audit_log(workspace_id,actor_uid,table_name,row_id,action,summary_json,created_at) VALUES (?,?,'inventory_items',?,'stock-count','{}','2026-11-02')").run(f.workspace,f.workspace,f.item.id)],
];
for(const [name,corrupt] of corruptions) test(`${name} is explicitly unavailable without fallback or mutation`,t=>{
 const f=fixture(t);f.post('credit',1,10);corrupt(f);const hash=f.snapshot();const value=at(f);
 assert.equal(value.costAvailability,'unavailable',JSON.stringify(value));
 assert.equal(value.valueMinor,null);assert.equal(value.remainingValue,null);assert.equal(value.unitCost,null);
 assert.equal(f.snapshot(),hash);
});
test('foreign workspace cannot see the item or its financial evidence',t=>{
 const f=fixture(t);f.post('credit',1,10);assert.equal(read(f.db,'not-this-workspace','2026-11-30').size,0);
});
test('invalid date and empty workspace are rejected without writes',t=>{
 const f=fixture(t),hash=f.snapshot();
 for(const date of ['2026-02-30','2026-13-01','2026-1-2','not a date']) assert.throws(()=>read(f.db,f.workspace,date),/scope\/date/);
 assert.throws(()=>read(f.db,'','2026-11-30'),/scope\/date/);assert.equal(f.snapshot(),hash);
});
test('sales return retains the source sale cost after a higher priced purchase',t=>{
 const f=fixture(t);f.post('credit',10,10);const sale=f.post('debit',2,30,'2026-11-02');f.post('credit',10,20,'2026-12-01');
 f.post('credit',1,30,'2026-12-03',{kind:'return',accountId:f.customer.id,accountName:f.customer.name,originalInvoiceId:sale.id,documentNumber:sale.id});
 verified(f,8,80);verified(f,19,290,'2026-12-03');
});
test('a return with a conflicting source customer is not accepted by the historical reader',t=>{
 const f=fixture(t);f.post('credit',10,10);const sale=f.post('debit',2,30,'2026-11-02');
 const ret=f.post('credit',1,30,'2026-11-03',{kind:'return',accountId:f.customer.id,accountName:f.customer.name,originalInvoiceId:sale.id,documentNumber:sale.id});
 f.db.prepare('UPDATE ledger_entries SET account_id=? WHERE id=?').run(f.vendor.id,ret.id);
 assert.equal(at(f).costAvailability,'unavailable');
});
test('a missing original return link cannot be guessed from matching money',t=>{
 const f=fixture(t);f.post('credit',10,10);const sale=f.post('debit',2,30,'2026-11-02');
 const ret=f.post('credit',1,30,'2026-11-03',{kind:'return',accountId:f.customer.id,accountName:f.customer.name,originalInvoiceId:sale.id,documentNumber:sale.id});
 f.db.prepare("UPDATE ledger_entries SET original_invoice_id=NULL,document_number='' WHERE id=?").run(ret.id);
 assert.equal(at(f).costAvailability,'unavailable');
});
test('linked supplier return removes recorded acquisition cost, not the current average',t=>{
 const f=fixture(t);const p=f.post('credit',10,10);f.post('credit',10,20,'2026-11-02');
 f.post('debit',2,10,'2026-11-03',{kind:'return',accountId:f.vendor.id,accountName:f.vendor.name,originalInvoiceId:p.id,documentNumber:p.id});
 verified(f,18,280);
});
test('period COGS uses individual source-linked cost journal legs, not closing average times sales',t=>{
 const f=fixture(t);f.post('credit',1,10);f.post('debit',1,30,'2026-11-02');f.post('credit',1,20,'2026-11-03');
 const row=read(f.db,f.workspace,'2026-11-30','2026-11-01').get(f.item.id);
 assert.equal(row.costAvailability,'verified');assert.equal(row.costOfGoodsSoldMinor,1000);
 const later=read(f.db,f.workspace,'2026-11-30','2026-11-03').get(f.item.id);
 assert.equal(later.costOfGoodsSoldMinor,0);assert.equal(later.valueMinor,2000);
});
