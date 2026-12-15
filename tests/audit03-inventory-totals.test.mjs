import assert from 'node:assert/strict';
import test from 'node:test';
import * as accounting from '../src/accounting.ts';
import {fixture, sql} from './audit03-fixture.mjs';

const large = 45035996273704.50;
const expected = 45035996273704.54;

for (const largestFirst of [true, false]) {
  test('ACC-002 inventory and currency totals preserve four cents with largest row ' + (largestFirst ? 'first' : 'last'), t => {
    const f = fixture(t);
    // Five supported, posted opening cards. The report orders names descending.
    const rows = [[largestFirst ? 'Z' : 'A', 100, 450359962737.045], ...['B','C','D','E'].map(name => [name,1,0.01])];
    for (const [name, quantity, avgCost] of rows) {
      sql.createInventoryItemRow(f.db, f.workspace, {name, quantity, avgCost,
        warehouseId:f.warehouse.id, currencyCode:f.currency});
    }
    const before = f.snapshot();
    for (let pass = 0; pass < 2; pass++) {
      const booked = f.db.prepare('SELECT SUM(valuation_minor) AS amount FROM inventory_items WHERE workspace_id=?').get(f.workspace);
      assert.equal(booked.amount, 4503599627370454);
      for (const profitBasis of ['cost','avg']) {
        const report = sql.getInventoryMovementsReport(f.db, f.workspace, {currency:f.currency, profitBasis});
        const amounts = report.itemRows.filter(row => row.availableQty > 0).map(row => row.remainingValue);
        assert.deepEqual(amounts, largestFirst ? [large,0.01,0.01,0.01,0.01] : [0.01,0.01,0.01,0.01,large]);
        assert.deepEqual([report.totals.totalRemainingValue, report.totalsByCurrency[0].totalRemainingValue],
          [expected, expected]);
        assert.equal(report.totalsByCurrency[0].totalRemainingQty, 104);
      }
      assert.equal(f.snapshot(), before);
      assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
      f.restart();
    }
  });
}

test('ACC-002 display totals preserve sub-cent history, zero, cancellation and exact ordering', () => {
  const sum = accounting.sumReportAmounts;
  assert.equal(sum([large,0.01,0.01,0.01,0.01]), expected);
  assert.equal(sum([0.01,0.01,0.01,0.01,large]), expected);
  assert.equal(sum([0.004,0.004,0.004,0.123456789]), 0.135456789);
  assert.equal(sum([large, 0.00001, -large]), 0.00001);
  assert.equal(sum([]), 0);
  assert.throws(() => sum([NaN]), TypeError);
  assert.throws(() => sum([90071992547409.61, 0.02]), RangeError);
});

for (const [firstQty, firstPrice, secondQty, secondPrice, value] of [[2,1,1,1.01,3.01], [10,100,3,150,1450]]) {
  test('INV-001 two receipts preserve booked WAC in the Web totals and per currency for ' + value, t => {
    const f = fixture(t);
    f.post('credit', firstQty, firstPrice);
    f.post('credit', secondQty, secondPrice);
    const before = f.snapshot();
    f.restart();
    const report = sql.getInventoryMovementsReport(f.db, f.workspace, {currency:f.currency, profitBasis:'cost'});
    assert.deepEqual([report.totals.totalRemainingValue, report.totalsByCurrency[0].totalRemainingValue,
      report.totals.totalPurchases, report.totalsByCurrency[0].totalPurchases], [value,value,value,value]);
    assert.equal(f.snapshot(), before);
  });
}
