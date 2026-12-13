import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const source = readFileSync(new URL('../src/Prototype.tsx', import.meta.url), 'utf8');
const handler = source.match(/^  const pickProductIntoInvoice = [\s\S]*?^  };/m)[0];

for (const [name, defaultPrice, manual] of [
  ['configured default', 2500, undefined],
  ['no configured default', 0, undefined],
  ['manual override', 2500, '٢٤٠٠'],
]) {
  test(`purchase history remains guidance only: ${name}`, async () => {
    const item = {id:'item-a', name:'QA item', unit:'حبة', avgCost:1100, sellingPrice:3500};
    const warehouseId = 'qa-warehouse', currency = 'ريال';
    let rows = [{rowId:'qa-row', itemName:'', quantity:'1'}];
    let hint;
    let finish;
    const historical = new Promise(resolve => { finish = resolve; });
    const bindings = {
      hybridLocal:false, warehouseId, currency, kind:'purchase', ctx:{uid:'qa', inventory:[item]},
      invoiceItemAtWarehouse:(_, selected) => selected, keyboard:{hide(){}}, setFormError(){},
      unitPriceForProduct:() => defaultPrice, setRows:apply => { rows = apply(rows); },
      parseArabicNumber:Number, setItemSearch(){}, setPriceHint:next => { hint = next; },
      requestAnimationFrame(){}, fetchProductPriceStats:() => historical,
      priceContext:{current:{open:true, kind:'purchase', warehouseId, currency}},
    };
    const pick = Function(...Object.keys(bindings),
      stripTypeScriptTypes(handler) + '\nreturn pickProductIntoInvoice;')(...Object.values(bindings));
    pick(item);
    const expected = defaultPrice ? String(defaultPrice) : '';
    assert.equal(rows[0].price, expected);
    if (manual !== undefined) rows[0] = {...rows[0], price:manual, priceEdited:true, priceSuggested:false};
    finish({txCount:1, lastPurchasePrice:1400, minPrice:1300, maxPrice:1500, lastPrice:1400});
    await historical;
    await Promise.resolve();
    assert.deepEqual(hint, {name:item.name,minPrice:1300,maxPrice:1500,lastPrice:1400});
    assert.equal(rows[0].price, manual ?? expected);
    assert.equal(rows[0].quantity, '1');
  });
}
