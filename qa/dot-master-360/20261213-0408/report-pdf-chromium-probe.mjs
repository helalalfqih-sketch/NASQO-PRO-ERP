import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {chromium} from './repo/node_modules/playwright/index.mjs';
const src=readFileSync(new URL('./repo/src/utils/reportDocument.ts',import.meta.url),'utf8');
const code=stripTypeScriptTypes([
 src.match(/^function wrap\([\s\S]*?^}/m)[0],
 src.match(/^export async function renderReportPages[\s\S]*?^}/m)[0].replace(/^export /,''),
 src.match(/^export async function exportReport[\s\S]*?^}/m)[0].replace(/^export /,'').replace("await import('jspdf')","globalThis.jspdf"),
].join('\n'));
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,chromiumSandbox:true});
try {
 const page=await browser.newPage({viewport:{width:1200,height:800}});
 await page.addScriptTag({path:new URL('./repo/node_modules/jspdf/dist/jspdf.umd.min.js',import.meta.url).pathname});
 const result=await page.evaluate(async code=>{
   const captures=new WeakMap();
   const original=CanvasRenderingContext2D.prototype.fillText;
   CanvasRenderingContext2D.prototype.fillText=function(text,...args){
     if(!captures.has(this.canvas))captures.set(this.canvas,[]);
     captures.get(this.canvas).push(String(text));
     return original.apply(this,[text,...args]);
   };
   const result={};
   const render=Function('hasFiniteJsonNumbers','outputBytes',code+';return {renderReportPages,exportReport};')(
     ()=>true,async (bytes,name,mime,mode)=>{result.output={name,mime,mode,base64:btoa(Array.from(bytes).map(b=>String.fromCharCode(b)).join(''))};});
   const row=(id,text)=>({id,currency:'ريال',cells:[text]});
   const target=Array.from({length:6},(_,i)=>'مورد نهاية الصفحة '+(i+1));
   const report={kind:'supplier',title:'تقرير الموردين',scope:{currency:'ريال'},columns:['البيان'],totals:[],rows:[
     ...Array.from({length:34},(_,i)=>row('prior-'+i,'سطر '+i)),row('target',target.join('\n'))]};
   const pages=await render.renderReportPages(report);
   result.lines=pages.map(canvas=>captures.get(canvas).filter(text=>target.includes(text)));
   await render.exportReport(report,'pdf','save');
   return {...result,target};
 },code);
 assert.deepEqual(result.lines,[[],result.target]);
 assert.equal(result.output.mime,'application/pdf');assert.equal(result.output.mode,'save');
 const pdf=Buffer.from(result.output.base64,'base64');
 assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
 writeFileSync(new URL('./report-pagination-synthetic.pdf',import.meta.url),pdf);
 console.log(JSON.stringify({pages:result.lines.length,lastRowLinesByPage:result.lines.map(x=>x.length),outputBytes:pdf.length}));
} finally { await browser.close(); }
