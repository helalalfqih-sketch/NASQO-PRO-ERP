import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

function makeRenderer() {
  const source=readFileSync(new URL('../src/utils/reportDocument.ts',import.meta.url),'utf8');
  const functions = [
    source.match(/^function wrap\([\s\S]*?^}/m)[0],
    source.match(/^export async function renderReportPages[\s\S]*?^}/m)[0].replace(/^export /,''),
  ];
  const document={fonts:{ready:Promise.resolve()},createElement(type){
    assert.equal(type,'canvas');
    const printed=[];
    const ctx={
      measureText(text){return {width:[...text].length*8};},
      fillText(text,x,y){assert.ok(y>=0&&y<=1754);printed.push([String(text),x,y]);},
      fillRect(){},
    };
    return {printed,getContext:()=>ctx};
  }};
  return Function('document','hasFiniteJsonNumbers',stripTypeScriptTypes(functions.join('\n'))+';return renderReportPages;')(document,()=>true);
}
const row=(id,text)=>({id,currency:'ريال',cells:[text]});
const report=rows=>({kind:'supplier',title:'تقرير الموردين',scope:{currency:'ريال'},columns:['البيان'],totals:[],rows});
const markers=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+' '+(i+1));
test('a supplier row that fits one page remains intact when the first page is nearly full',async()=>{
  const target=markers('مورد نهاية الصفحة',6);
  const p=await makeRenderer()(report([...Array.from({length:34},(_,i)=>row('before-'+i,'سطر '+i)),row('target',target.join('\n'))]));
  assert.equal(p.length,2);
  assert.deepEqual(p.map(page=>page.printed.map(x=>x[0]).filter(s=>target.includes(s))),[[],target]);
});
test('a supplier row taller than the usable page still splits without loss or duplicate lines',async()=>{
  const target=markers('تفصيل طويل',86);
  const p=await makeRenderer()(report([row('large',target.join('\n'))]));
  assert.ok(p.length>1);
  assert.deepEqual(p.flatMap(page=>page.printed.map(x=>x[0]).filter(s=>target.includes(s))),target);
  for (const [i,page] of p.entries()) assert.ok(page.printed.some(([text])=>text===`صفحة ${i+1} من ${p.length}`));
});
test('a row that fits the current page does not force an extra page',async()=>{
  const p=await makeRenderer()(report([row('one','أولًا\nثانيًا')]));
  assert.equal(p.length,1);
  assert.ok(p[0].printed.some(([text])=>text==='ثانيًا'));
});
