import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const target = process.env.NASQO_REVIEW_TARGET;
assert.ok(target, 'NASQO_REVIEW_TARGET must name the source checkout');
const {computeInventorySummary, computeDashboardSummary, computeSalesTrend7Days} =
  await import(pathToFileURL(resolve(target, 'src/accounting.ts')).href);
const sales = {id:'review-sales', category:'sales', openingBalance:0, currency:'ريال'};
const reference = new Date('2026-12-13T12:00:00.000Z');
const item = (id, quantity, avgCost, extra={}) => ({id, name:id, ownerId:'review-workspace',
  unit:'حبة', quantity, avgCost, warehouseId:'review-wh', currencyCode:'ريال', ...extra});
const entry = (id, amount, extra={}) => ({id, ownerId:'review-workspace', accountId:sales.id,
  kind:'invoice', amount, direction:'debit', currency:'ريال', exchangeRate:1, payment:'credit',
  postingStatus:'posted', entryDate:'2026-12-13', createdAtMs:1, entryNumber:1, ...extra});
const dashboard = (entries, options={}, accounts=[sales]) =>
  computeDashboardSummary(accounts, entries, [], [], {referenceDate:reference, timeZone:'UTC', ...options});
const trend = entries => computeSalesTrend7Days([sales],entries,reference,'UTC');

test('independent: signed historical inventory products cancel exactly', () => {
  const report=computeInventorySummary([item('negative',-0.1,0.2),item('positive',0.1,0.3)]);
  // -1/10 * 1/5 + 1/10 * 3/10 = 1/100, independently derived.
  assert.equal(report.totalValue,0.01);
  assert.equal(report.totalQuantity,0);
});

test('independent: pending-cost purchases and unknown quantities retain existing scope', () => {
  const rows=[item('pending',999,111,{costUnverified:true,approvedStockValue:0.7}),
    item('unknown',100,999,{quantityUnverified:true,costUnverified:true,approvedStockValue:999}),
    item('pending-no-purchases',100,999,{costUnverified:true}),
    item('exact-product',0.1,0.2),
    item('other-warehouse',100,999,{warehouseId:'review-other'})];
  const original=structuredClone(rows);
  const report=computeInventorySummary(rows,'review-wh');
  assert.equal(report.totalValue,0.72);
  assert.equal(report.verifiedCount,3);
  assert.equal(report.unverifiedCount,1);
  assert.equal(report.items.length,4);
  assert.deepEqual(rows,original);
});

test('independent: subnormal positive cost survives while underflowing product rejects', () => {
  assert.equal(computeInventorySummary([item('tiny',1,1e-300)]).totalValue,1e-300);
  assert.throws(()=>computeInventorySummary([item('underflow',0.1,Number.MIN_VALUE)]),RangeError);
});

test('independent: malformed and nonfinite report operands reject, legitimate zeros survive', () => {
  for(const value of ['1,23','١٬٢٣',NaN,Infinity,undefined]) {
    assert.throws(()=>computeInventorySummary([item('invalid',1,value)]),TypeError);
    assert.throws(()=>dashboard([entry('invalid',value)]),TypeError);
    assert.throws(()=>trend([entry('invalid',value)]),TypeError);
  }
  assert.equal(computeInventorySummary([item('zero',0,0.123456789)]).totalValue,0);
  assert.equal(dashboard([entry('zero',0)]).totalSales,0);
  assert.equal(trend([entry('zero',0)]).at(-1).salesTotal,0);
});

test('independent: report magnitude guards both signs and exact representable boundary', () => {
  for(const value of [1e14,-1e14]) {
    assert.throws(()=>computeInventorySummary([item('too-large',1,value)]),RangeError);
    assert.throws(()=>dashboard([entry('too-large',value)]),RangeError);
    assert.throws(()=>trend([entry('too-large',value)]),RangeError);
  }
  for(const sign of [1,-1]) {
    const value=sign*90071992547409.9;
    assert.equal(computeInventorySummary([item('valid',1,value)]).totalValue,value);
    assert.equal(dashboard([entry('valid',value)]).totalSales,value);
    assert.equal(trend([entry('valid',value)]).at(-1).salesTotal,value);
  }
});

test('independent: return floor remains sequential and zero does not retain floating residue', () => {
  const sequential=[entry('first',0.1),entry('over-return',0.3,{kind:'return',direction:'credit'}),
    entry('second',0.2)];
  assert.equal(dashboard(sequential).totalSales,0.2);
  assert.equal(trend(sequential).at(-1).salesTotal,0.2);
  const exactClear=[entry('first',0.1),entry('second',0.2),
    entry('return',0.3,{kind:'return',direction:'credit'})];
  assert.equal(dashboard(exactClear).totalSales,0);
  assert.equal(trend(exactClear).at(-1).salesTotal,0);
});

test('independent: periods, deleted rows, opening inclusion and historical precision remain distinct', () => {
  const entries=[
    entry('outside-month',0.4,{entryDate:'2026-11-12'}),
    entry('month-cutoff',0.1,{entryDate:'2026-11-13'}),
    entry('outside-week',0.2,{entryDate:'2026-12-05'}),
    entry('week-cutoff',0.3,{entryDate:'2026-12-06'}),
    entry('trend-start',0.04,{entryDate:'2026-12-07'}),
    entry('today',0.123456789),
    entry('deleted',999,{deleted:true}),
    entry('quote',999,{kind:'quote'}),
    entry('voucher',0.00001,{kind:'voucher'}),
  ];
  const accounts=[{...sales,openingBalance:0.05}];
  assert.equal(dashboard(entries,{period:'all'},accounts).totalSales,1.213466789);
  assert.equal(dashboard(entries,{period:'month'},accounts).totalSales,0.763466789);
  assert.equal(dashboard(entries,{period:'week'},accounts).totalSales,0.463466789);
  assert.equal(dashboard(entries,{period:'week'},accounts).totalInvoicesVolume,0.463456789);
  const points=trend(entries);
  assert.equal(points[0].dateIso,'2026-12-07');
  assert.equal(points[0].salesTotal,0.04);
  assert.equal(points.at(-1).salesTotal,0.123466789);
  assert.equal(points.at(-1).invoiceCount,1);
});

test('independent: exact report functions do not mutate synthetic inputs', () => {
  const entries=[entry('a',0.1),entry('b',0.2),entry('r',0.03,{kind:'return',direction:'credit'})];
  const rows=[item('a',0.1,0.2),item('b',1,0.3)];
  const before=structuredClone({entries,rows});
  dashboard(entries);trend(entries);computeInventorySummary(rows);
  assert.deepEqual({entries,rows},before);
});

