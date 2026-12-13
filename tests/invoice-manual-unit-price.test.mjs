import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const source=readFileSync(new URL('../src/Prototype.tsx',import.meta.url),'utf8');
const fn=source.match(/^  const handleRowUnitNumChange = [\s\S]*?^  };/m)[0];
function apply(kind,row,nextUnitNum,linked=true) {
  const item={id:'sku-a',unit:'حبة',unit2:'عبوة',count2:12,unit3:'صندوق',count3:4};
  const current={rowId:'draft-a',inventoryItemId:linked?item.id:undefined,unitNum:1,unit:'حبة',quantity:'10',discount:'1.25',priceLookupKey:'pending',...row};
  let result;let suggestions=0;
  const update=(id,patch)=>{assert.equal(id,current.rowId);result={...current,...patch};};
  const defaultPrice=(_,unit,mode)=>{suggestions++;return mode==='sale'?3500*(unit===2?12:1):2500*(unit===2?12:1);};
  const run=Function('kind','currency','inventoryById','updateRow','unitPriceForProduct','parseArabicNumber',
    stripTypeScriptTypes(fn)+';return handleRowUnitNumChange;')(kind,'ريال',new Map([[item.id,item]]),update,defaultPrice,Number);
  run(current,nextUnitNum);return {row:result,suggestions};
}
test('sales override stays at exact manually entered amount instead of becoming the 12-pack default',()=>{
  const {row,suggestions}=apply('sale',{price:'3200',priceEdited:true,priceSuggested:false},2);
  assert.deepEqual([row.unit,row.unitNum,row.price,row.priceEdited,row.priceSuggested,row.priceLookupKey,row.quantity,row.discount],['عبوة',2,'3200',true,false,undefined,'10','1.25']);
  assert.equal(suggestions,0);
});
test('purchase override preserves Arabic decimal and invalidates old pending lookup',()=>{
  const {row,suggestions}=apply('purchase',{price:'٢٤٠٠٫٥٠',priceEdited:true,priceSuggested:false},3);
  assert.deepEqual([row.unit,row.unitNum,row.price,row.priceEdited,row.priceLookupKey],['صندوق',3,'٢٤٠٠٫٥٠',true,undefined]);
  assert.equal(suggestions,0);
});
test('explicit user zero and cleared price stay for existing validation',()=>{
  for(const value of ['٠','']) {
    const {row}=apply('sale',{price:value,priceEdited:true,priceSuggested:false},2);
    assert.equal(row.price,value);assert.equal(row.priceEdited,true);
  }
});
test('untouched catalog suggestion is refreshed for the chosen pack; unlinked row is unaffected',()=>{
  const suggested=apply('sale',{price:'3500',priceSuggested:true},2);
  assert.deepEqual([suggested.row.price,suggested.row.priceSuggested,suggested.row.priceLookupKey,suggested.suggestions],['42000',true,undefined,1]);
  const free=apply('purchase',{price:'210',priceEdited:true},2,false);
  assert.deepEqual([free.row.price,free.row.unitNum,free.suggestions],['210',2,0]);
});
