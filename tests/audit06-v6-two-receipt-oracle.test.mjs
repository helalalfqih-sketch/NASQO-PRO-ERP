import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sql } from './audit03-fixture.mjs';

// IAIL V6 case C: use actual posted receipts, not an opening-balance shortcut.
// Expected monetary minor units are independent integer arithmetic.
test('V6 C: two posted receipts conserve 301 minor units, exact journal legs and restart', t => {
  const f = fixture(t, 'v6-c-two-receipts');
  assert.equal(f.item.quantity, 0);
  assert.equal(f.item.avgCost, 0);
  const expectedFirst = 2n * 100n;
  const expectedSecond = 1n * 101n;
  const expectedTotal = expectedFirst + expectedSecond;
  const first = f.post('credit', 2, 1.00, '2026-11-01');
  const second = f.post('credit', 1, 1.01, '2026-11-02');
  assert.notEqual(first.id, second.id);
  const check = () => {
    const row = f.db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=? AND workspace_id=?').get(f.item.id,f.workspace);
    assert.equal(row.quantity,3);
    assert.equal(BigInt(row.valuation_minor),expectedTotal);
    const item = sql.listWorkspaceInventoryRows(f.db,f.workspace).find(i=>i.id===f.item.id);
    assert.equal(item.defaultPurchasePrice,2500);
    assert.equal(item.sellingPrice,3500);
    const legs = id => f.db.prepare(`SELECT l.account_id,a.note,l.debit_minor,l.credit_minor FROM journal_entry_lines l
      JOIN journal_entries j ON j.id=l.journal_id AND j.workspace_id=l.workspace_id
      JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id
      WHERE l.workspace_id=? AND j.source_ledger_id=?`).all(f.workspace,id)
      .map(r=>[r.account_id===f.vendor.id?'AP':r.note,r.debit_minor,r.credit_minor]).sort();
    const firstLegs = legs(first.id), secondLegs = legs(second.id);
    assert.deepEqual(firstLegs,[['AP',0,Number(expectedFirst)],['nasqo:system:inventory',Number(expectedFirst),0]]);
    assert.deepEqual(secondLegs,[['AP',0,Number(expectedSecond)],['nasqo:system:inventory',Number(expectedSecond),0]]);
    const report = sql.getInventoryMovementsReport(f.db,f.workspace,{currency:f.currency,warehouseId:f.warehouse.id,itemId:f.item.id,profitBasis:'cost'});
    assert.equal(report.itemRows[0].availableQty,3);
    assert.equal(report.totals.totalRemainingValue,3.01);
    assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
    console.log(JSON.stringify({case:'V6-C',expectedMinor:expectedTotal.toString(),actualMinor:row.valuation_minor,quantity:row.quantity,reportValue:report.totals.totalRemainingValue,firstLegs,secondLegs}));
  };
  check();
  f.restart();
  check();
});
