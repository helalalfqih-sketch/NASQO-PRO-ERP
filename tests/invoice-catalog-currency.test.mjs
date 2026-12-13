import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const src=readFileSync(new URL('../src/Prototype.tsx',import.meta.url),'utf8');
const extract=pattern=>{const m=src.match(pattern);assert.ok(m);return m[0];};
const selector=extract(/^function unitPriceForProduct\([^\n]+\n[\s\S]*?^}/m);
const mock=(name,source,bindings)=>Function(...Object.keys(bindings),stripTypeScriptTypes(source)+'\nreturn '+name)(...Object.values(bindings));
const primary={id:'qa-item',name:'صنف تجريبي',unit:'حبة',unit2:'عبوة',count2:10,currencyCode:'ريال',defaultPurchasePrice:2500,sellingPrice:3500,avgCost:2400,sprice2:34000};
const price=mock('unitPriceForProduct',selector,{getCatalogReferenceCost:()=>null});
const pick=extract(/^  const pickProductIntoInvoice = [\s\S]*?^  };/m);
const choose=extract(/^  const chooseCurrency = [\s\S]*?^  };/m);
const unit=extract(/^  const handleRowUnitNumChange = [\s\S]*?^  };/m);
const base={rowId:'row',inventoryItemId:primary.id,unitNum:1,unit:'حبة',quantity:'1',price:'٢٤٠٠',priceEdited:true};

for(const [kind,each,pack] of [['purchase',2500,25000],['sale',3500,34000]]){
  test(kind+' defaults are same-currency only, with no automatic conversion',()=>{
    assert.equal(price(primary,1,kind,'ريال'),each);
    assert.equal(price(primary,2,kind,'ريال'),pack);
    assert.equal(price(primary,1,kind,'USD'),0);
    assert.equal(price(primary,2,kind,'USD'),0);
  });
  test(kind+' rejects conflicting selection before any row or history mutation',()=>{
    let rows=[{rowId:'new',itemName:'',quantity:'1'}],hint='old',lookups=0,error;
    const request={current:Symbol()};
    const exec=mock('pickProductIntoInvoice',pick,{
      invoiceItemAtWarehouse:(_,i)=>i,ctx:{inventory:[primary],uid:'qa'},warehouseId:'qa',hybridLocal:false,
      keyboard:{hide(){}},setFormError:e=>{error=e;},currency:'USD',kind,unitPriceForProduct:price,
      setRows:f=>{rows=f(rows);},setItemSearch(){},setPriceHint:v=>{hint=v;},parseArabicNumber:Number,
      requestAnimationFrame(){},priceContext:{current:{open:true}},latestPriceHintRequest:request,
      fetchProductPriceStats:()=>{lookups++;return Promise.resolve({txCount:0});},
    });
    exec(primary);
    assert.deepEqual(rows,[{rowId:'new',itemName:'',quantity:'1'}]);
    assert.equal(hint,null);
    assert.equal(lookups,0);
    assert.equal(request.current,null);
    assert.match(error?.message??'',/عملة الصنف/);
  });
}

test('currency change refuses to relabel linked manual or automatic lines without altering the draft',()=>{
  for(const [content,priceEdited] of [['items',true],['items',false],['free',true]]){
    const rows=[{...base,priceEdited,priceSuggested:!priceEdited}];
    const before=structuredClone(rows);let selected='ريال',hint='keep',error;
    const exec=mock('chooseCurrency',choose,{
      content,currency:'ريال',rows,inventoryById:new Map([[primary.id,primary]]),
      setCurrency:v=>{selected=v;},setFormError:e=>{error=e;},setPriceHint:v=>{hint=v;},
      latestPriceHintRequest:{current:Symbol()},manualCashbox:{current:true},
      accountId:'vendor',cashboxId:1,ctx:{cashboxes:[]},setCashboxId(){},eligibleCashbox(){},
    });
    exec('USD');
    assert.equal(selected,'ريال');assert.deepEqual(rows,before);assert.equal(hint,'keep');
    assert.match(error?.message??'',/عملة/);
  }
});

test('a permitted currency change clears the old hint and cancels its pending response',()=>{
  let selected='ريال',hint='old',cleared=false;
  const latestPriceHintRequest={current:Symbol()};
  const exec=mock('chooseCurrency',choose,{
    content:'items',currency:'ريال',rows:[],inventoryById:new Map(),
    setCurrency:v=>{selected=v;},setFormError:update=>{cleared=typeof update==='function'&&update({field:'currency'})===null&&update({field:'exchangeRate'}).field==='exchangeRate';},setPriceHint:v=>{hint=v;},
    latestPriceHintRequest,manualCashbox:{current:true},cashboxId:1,ctx:{cashboxes:[]},
    setCashboxId(){},eligibleCashbox(){},
  });
  exec('USD');
  assert.equal(selected,'USD');assert.equal(hint,null);assert.equal(latestPriceHintRequest.current,null);assert.equal(cleared,true);
});

test('changing unit cannot relabel a legacy line price from a different item currency',()=>{
  let patch,error;
  const exec=mock('handleRowUnitNumChange',unit,{
    kind:'purchase',currency:'USD',inventoryById:new Map([[primary.id,primary]]),
    updateRow:(_,value)=>{patch=value;},setFormError:value=>{error=value;},
    unitPriceForProduct:price,parseArabicNumber:Number,
  });
  exec({...base,price:'2400',priceEdited:false},2);
  assert.equal(patch,undefined);assert.match(error?.message??'',/عملة الصنف/);
});

test('all four production selector calls pass invoice currency, including legacy rows and search display',()=>{
  const args=[...src.matchAll(/unitPriceForProduct\(([^\n)]*)\)/g)].map(m=>m[1]).filter(a=>!a.includes('item: InventoryItemRecord'));
  assert.equal(args.length,4);assert.ok(args.every(a=>/\bcurrency$/.test(a)),JSON.stringify(args));
});
