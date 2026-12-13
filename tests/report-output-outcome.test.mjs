import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const read = path => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const bytes = new Uint8Array([1,2,3]);

function outputHarness(overrides = {}) {
  const source = read('src/utils/reportDocument.ts').match(/^export async function outputBytes[\s\S]*?^}/m)[0].replace(/^export /,'');
  const calls = [];
  const deps = {
    usesNativeDocumentOutput: ()=>false,
    outputNativeDocument: async (...args)=>{calls.push(['native',...args]);return true;},
    URL: {createObjectURL: ()=> 'blob:synthetic', revokeObjectURL: ()=>{}},
    setTimeout: ()=>0,
    document: {createElement: ()=>({click(){calls.push(['download',this.href,this.download]);}})},
    window: {open: (...args)=>{calls.push(['open',...args]);return null;}},
    navigator: {canShare:()=>true, share:async()=>{calls.push(['share']);}},
    ...overrides,
  };
  return {calls, output: Function(...Object.keys(deps), stripTypeScriptTypes(source)+';return outputBytes;')(...Object.values(deps))};
}
test('browser click on an XLSX download requests transfer, not a saved file', async ()=>{
  const {calls,output}=outputHarness();
  assert.equal(await output(bytes,'report.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','save'),'download-requested');
  assert.deepEqual(calls,[['download','blob:synthetic','report.xlsx']]);
});
test('browser return of null from noopener cannot prove preview opened or a print occurred',async()=>{
  const {calls,output}=outputHarness();
  assert.equal(await output(bytes,'report.pdf','application/pdf','print'),'preview-requested');
  assert.deepEqual(calls,[['open','blob:synthetic','_blank','noopener']]);
});
test('Web Share resolution does not claim delivery; user cancellation stays distinct', async ()=>{
  assert.equal(await outputHarness().output(bytes,'report.pdf','application/pdf','share'),'share-requested');
  assert.equal(await outputHarness({navigator:{canShare:()=>true,share:async()=>{throw new DOMException('cancel','AbortError');}}}).output(bytes,'report.pdf','application/pdf','share'),'cancelled');
});
test('native save, native print handoff, and native cancellation preserve bridge arguments',async()=>{
  const {calls,output}=outputHarness({usesNativeDocumentOutput:()=>true});
  assert.equal(await output(bytes,'report.pdf','application/pdf','save'),'saved');
  assert.equal(await output(bytes,'report.pdf','application/pdf','print'),'preview-requested');
  assert.equal(await outputHarness({usesNativeDocumentOutput:()=>true,outputNativeDocument:async()=>false}).output(bytes,'report.pdf','application/pdf','save'),'cancelled');
  assert.deepEqual(calls,[['native',bytes,'report.pdf','application/pdf','save'],['native',bytes,'report.pdf','application/pdf','print']]);
});
test('all three UI callers use outcome-based feedback; image export preserves cancellation across pages',()=>{
  const prototype = read('src/Prototype.tsx'), erp = read('src/components/erp/ErpFinanceScreen.tsx'), report = read('src/utils/reportDocument.ts');
  assert.ok(prototype.includes('showToast(reportOutputOutcomeText(result))'));
  assert.ok(prototype.includes('ctx.showToast(reportOutputOutcomeText(result, "قالب الأصناف CSV"))'));
  assert.ok(erp.includes('onToast(reportOutputOutcomeText(result, "مصنف Excel"))'));
  assert.match(report,/if\(result==='cancelled'\)return result/);
});
test('multipage PNG output exits on cancellation and does not request further pages', async()=>{
  const source=read('src/utils/reportDocument.ts').match(/^export async function exportReport[\s\S]*?^}/m)[0].replace(/^export /,'');
  const calls=[];
  const exportReport=Function('renderReportPages','reportXlsxBytes','outputBytes',
    stripTypeScriptTypes(source)+';return exportReport;')(
    async()=>Array.from({length:3},()=>({toBlob:callback=>callback(new Blob([bytes]))})),
    async()=>{throw Error('unexpected XLSX generation');},
    async (payload,name,mime,mode)=>{calls.push({size:payload.length,name,mime,mode});return calls.length===2?'cancelled':'saved';});
  assert.equal(await exportReport({kind:'supplier'},'image','save'),'cancelled');
  assert.equal(calls.length,2);
  assert.match(calls[0].name,/-1-of-3\.png$/);
  assert.match(calls[1].name,/-2-of-3\.png$/);
  assert.ok(calls.every(call=>call.size===3&&call.mime==='image/png'&&call.mode==='save'));
});
