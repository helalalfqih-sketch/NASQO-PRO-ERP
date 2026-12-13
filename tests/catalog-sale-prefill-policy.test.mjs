import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// Isolate the real selector without mounting the React app or executing any posting path.
const definition = readFileSync(new URL('../src/Prototype.tsx', import.meta.url), 'utf8')
  .match(/^function unitPriceForProduct\([^\n]+\n[\s\S]*?^}/m)?.[0];
assert.ok(definition, 'expected catalog selector in Prototype');
const price = Function('getCatalogReferenceCost', stripTypeScriptTypes(definition) + '; return unitPriceForProduct;')(
  item => item.catalogReferenceCost,
);
test('a missing sale default remains unset regardless of accounting cost or selected unit', () => {
  assert.deepEqual([1, 2, 3].map(unit => price({ avgCost: 2400, count2: 10, count3: 6 }, unit, 'sale', 'ريال')), [0, 0, 0]);
});
test('explicit sale defaults by unit and an explicit zero remain unchanged', () => {
  const item = { avgCost: 2400, sellingPrice: 3500, sprice2: 32000, sprice3: 175000, count2: 10, count3: 6 };
  assert.deepEqual([1, 2, 3].map(unit => price(item, unit, 'sale', 'ريال')), [3500, 32000, 175000]);
  assert.equal(price({ avgCost: 2400, sellingPrice: 0 }, 1, 'sale', 'ريال'), 0);
});
test('base sale default scales by the configured units when no unit price is configured', () => {
  assert.deepEqual([1, 2, 3].map(unit => price({ avgCost: 2400, sellingPrice: 3500, count2: 10, count3: 6 }, unit, 'sale', 'ريال')), [3500, 35000, 210000]);
});
