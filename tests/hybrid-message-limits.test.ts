import test from 'node:test';
import assert from 'node:assert/strict';
import { NasqoHybridBridge, HybridBridgeError } from '../src/hybrid/bridge';
import { hybridRequestLengthLimit } from '../src/hybrid/messageLimits';
import { HYBRID_PROTOCOL_VERSION } from '../src/hybrid/contracts';

test('large card and CRUD requests reach transport; oversized controls fail immediately without a write',async()=>{
 const bridge=new NasqoHybridBridge();let calls=0;
 bridge.setTransportForTesting({postMessage(raw){calls++;const req=JSON.parse(raw);queueMicrotask(()=>bridge.handleInbound({protocolVersion:HYBRID_PROTOCOL_VERSION,kind:'response',requestId:req.requestId,action:req.action,ok:true,data:{saved:true}}));}});
 const items=Array.from({length:10000},(_,i)=>({name:`Synthetic ${i}`,sku:`000${i}`,unit:'حبة',sellingPrice:25}));
 assert(JSON.stringify(items).length>32768);
 assert.deepEqual(await bridge.invoke('importInventoryItems',{workspaceId:'local-erp-workspace',items,mode:'insert-only'}),{saved:true});
 assert.deepEqual(await bridge.invoke('saveErpRecords',{workspaceId:'local-erp-workspace',changes:[{note:'x'.repeat(40000)}] as any}),{saved:true});
 await assert.rejects(()=>bridge.invoke('getSnapshot',{note:'x'.repeat(40000)} as any),e=>e instanceof HybridBridgeError&&e.code==='VALIDATION_ERROR');
 await assert.rejects(()=>bridge.invoke('importInventoryItems',{workspaceId:'local-erp-workspace',items:[{name:'x'.repeat(hybridRequestLengthLimit('importInventoryItems'))}],mode:'insert-only'}),e=>e instanceof HybridBridgeError&&e.code==='VALIDATION_ERROR');
 assert.equal(calls,2);bridge.resetForTesting();
});

test('hybrid financial requests must not serialize nonfinite operands as null',async()=>{
 const bridge=new NasqoHybridBridge();let calls=0;
 bridge.setTransportForTesting({postMessage(raw){calls++;const req=JSON.parse(raw);queueMicrotask(()=>bridge.handleInbound({protocolVersion:HYBRID_PROTOCOL_VERSION,kind:'response',requestId:req.requestId,ok:true,data:req.payload}));}});
 try {
  for(const amount of [NaN,Infinity,-Infinity]) {
   await assert.rejects(()=>bridge.invoke('createLedgerEntry',{workspaceId:'local-erp-workspace',payload:{accountId:'a',accountName:'QA',amount}} as any),e=>e instanceof HybridBridgeError&&e.code==='VALIDATION_ERROR');
   await assert.rejects(()=>bridge.invoke('importInventoryItems',{workspaceId:'local-erp-workspace',items:[{name:'QA valid',sellingPrice:12.5},{name:'QA invalid',sellingPrice:amount}]}),e=>e instanceof HybridBridgeError&&e.code==='VALIDATION_ERROR');
  }
  assert.equal(calls,0);
  const valid=await bridge.invoke('createLedgerEntry',{workspaceId:'local-erp-workspace',payload:{accountId:'a',accountName:'QA',amount:12.5,exchangeRate:0.00001}} as any);
  assert.deepEqual(valid,{workspaceId:'local-erp-workspace',payload:{accountId:'a',accountName:'QA',amount:12.5,exchangeRate:0.00001}});
  assert.equal(calls,1);
 } finally {bridge.resetForTesting();}
});

test('hybrid raw response and event decoding rejects lossy financial number tokens',async()=>{
 const {validateHybridInboundMessage}=await import('../src/hybrid/contracts.ts');
 const response='{"protocolVersion":"1.0.0","kind":"response","requestId":"qa-report","ok":true,"data":{"amount":90071992547409.91}}';
 const event='{"protocolVersion":"1.0.0","kind":"event","event":"snapshotUpdated","payload":{"inventory":[{"avgCost":0.10000000000000001}]}}';
 assert.equal(validateHybridInboundMessage(response).valid,false);
 assert.equal(validateHybridInboundMessage(event).valid,false);
 const exact=validateHybridInboundMessage(response.replace('90071992547409.91','90071992547409.90'));
 assert.equal(exact.valid,true);
 const valid=validateHybridInboundMessage(event.replace('0.10000000000000001','0.123456789'));
 assert.equal(valid.valid,true);
 assert.equal(validateHybridInboundMessage({protocolVersion:'1.0.0',kind:'response',requestId:'qa-report',ok:true,data:{amount:Infinity}}).valid,false);
});
