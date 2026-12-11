import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { reportXlsxBytes, reportSummaryText } from '../src/utils/reportDocument';
import { outputNativeDocument } from '../src/hybrid/documentOutput';
import { hybridBridge } from '../src/hybrid/bridge';
import { validateHybridInboundMessage, HYBRID_PROTOCOL_VERSION } from '../src/hybrid/contracts';

const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const exact='0.124691356902469056';
const huge='45035996273703.45';
const report=()=>({
  title:'Synthetic Phase A serialization',kind:'statement',scope:{currency:'ريال'},
  columns:['البيان','المبلغ'],rows:[
    {id:'exact',currency:'ريال',cells:['historical',exact]},
    {id:'large',currency:'ريال',cells:['large',huge]},
    {id:'ordinary',currency:'ريال',cells:['ordinary',12.5]}
  ],
  totals:[{currency:'ريال',debit:12.5,credit:0.3,balance:12.2}]
});
test('actual XLSX exporter preserves exact decimal text and ordinary number cells',async()=>{
  const bytes=await reportXlsxBytes(report());
  const book=XLSX.read(bytes,{type:'array'});
  const sheet=book.Sheets['التقرير'];
  assert.deepEqual([sheet.B2.t,sheet.B2.v],['s',exact]);
  assert.deepEqual([sheet.B3.t,sheet.B3.v],['s',huge]);
  assert.deepEqual([sheet.B4.t,sheet.B4.v],['n',12.5]);
  const totals=book.Sheets['الأرصدة'];
  assert.equal(totals.B2.v,12.5);
  assert.equal(totals.C2.v,0.3);
  assert.equal(totals.D2.v,12.2);
  assert.match(reportSummaryText(report()),/12\.2/);
});
test('report XLSX exporter refuses nonfinite amount cells rather than emitting an invalid workbook',async()=>{
  const r=report();r.rows[0].cells[1]=NaN;
  await assert.rejects(()=>reportXlsxBytes(r));
});
test('report XLSX exporter refuses nonfinite totals rather than emitting an invalid workbook',async()=>{
  const r=report();r.totals[0].balance=Infinity;
  await assert.rejects(()=>reportXlsxBytes(r));
});
test('hybrid report response preserves exact decimal strings and rejects equivalent lossy raw number',()=>{
  const text=JSON.stringify({protocolVersion:HYBRID_PROTOCOL_VERSION,kind:'response',requestId:'qa-exact-report',ok:true,data:{amount:exact}});
  const parsed=validateHybridInboundMessage(text);
  assert.equal(parsed.valid,true);
  assert.equal(parsed.value.data.amount,exact);
  const lossy=text.replace('"'+exact+'"',exact);
  assert.equal(validateHybridInboundMessage(lossy).valid,false);
});
test('actual document-output client transports generated workbook bytes unchanged through mock native transport',async()=>{
  const bytes=await reportXlsxBytes(report());
  const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{value:{__nasqoHybridReady:true},configurable:true});
  const chunks: Buffer[]=[];
  let count=0,received=0;
  hybridBridge.setTransportForTesting({postMessage(raw){
    count++;
    const req=JSON.parse(raw);
    let data: unknown;
    if(req.action==='beginDocumentExport'){
      assert.equal(req.payload.sizeBytes,bytes.length);
      assert.equal(req.payload.mimeType,mime);
      data={exportId:'synthetic-export'};
    }else if(req.action==='appendDocumentExport'){
      assert.equal(req.payload.offset,received);
      const chunk=Buffer.from(req.payload.base64,'base64');chunks.push(chunk);received+=chunk.length;
      data={received};
    }else if(req.action==='finishDocumentExport'){
      data={completed:true,mode:'save'};
    }else throw Error('unexpected action '+req.action);
    queueMicrotask(()=>hybridBridge.handleInbound(JSON.stringify({protocolVersion:HYBRID_PROTOCOL_VERSION,kind:'response',requestId:req.requestId,action:req.action,ok:true,data})));
  }});
  try {
    assert.equal(await outputNativeDocument(bytes,'qa-report.xlsx',mime,'save'),true);
    assert(count>=3);
    assert.deepEqual(Buffer.concat(chunks),Buffer.from(bytes));
    const workbook=XLSX.read(Buffer.concat(chunks),{type:'buffer'});
    assert.equal(workbook.Sheets['التقرير'].B2.v,exact);
  }finally{
    hybridBridge.resetForTesting();
    if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');
  }
});
