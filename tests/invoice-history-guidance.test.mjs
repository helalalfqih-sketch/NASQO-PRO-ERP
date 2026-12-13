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
      latestPriceHintRequest:{current:null}, priceContext:{current:{open:true, kind:'purchase', warehouseId, currency}},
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

for (const mode of ['later selection', 'closed and reopened scope']) {
  test(`late purchase history cannot overwrite the hint after ${mode}`, async () => {
    let rows = [{rowId:'qa-row',itemName:'',quantity:'1'}], hint;
    const warehouseId='qa-warehouse', currency='ريال';
    const scope={open:true,kind:'purchase',warehouseId,currency};
    const priceContext={current:scope};
    const first={id:'a',name:'Alpha',unit:'حبة',avgCost:1000};
    const second={id:'b',name:'Beta',unit:'حبة',avgCost:2000};
    const pending=new Map();
    const bindings={
      hybridLocal:false,warehouseId,currency,kind:'purchase',ctx:{uid:'qa',inventory:[first,second]},
      invoiceItemAtWarehouse:(_,item)=>item,keyboard:{hide(){}},setFormError(){},
      unitPriceForProduct:item=>item.avgCost,setRows:fn=>{rows=fn(rows);},
      parseArabicNumber:Number,setItemSearch(){},setPriceHint:value=>{hint=value;},requestAnimationFrame(){},
      latestPriceHintRequest:{current:null},priceContext,
      fetchProductPriceStats:(_,id)=>new Promise(resolve=>{pending.set(id,resolve);}),
    };
    const pick=Function(...Object.keys(bindings),
      stripTypeScriptTypes(handler)+'\nreturn pickProductIntoInvoice;')(...Object.values(bindings));
    pick(first);
    if(mode==='later selection'){
      pick(second);
      pending.get('b')({txCount:1,minPrice:2100,maxPrice:2500,lastPrice:2200});
      await Promise.resolve();
      assert.equal(hint.name,'Beta');
    } else {
      priceContext.current={...scope,open:false};
      priceContext.current={...scope};
    }
    const before=hint;
    pending.get('a')({txCount:1,minPrice:1100,maxPrice:1500,lastPrice:1200});
    await Promise.resolve();
    assert.deepEqual(hint,before);
    assert.deepEqual(rows.map(row=>row.price),mode==='later selection'?['1000','2000']:['1000']);
  });
}
