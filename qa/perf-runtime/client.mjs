// Actual production client transport/decoder, NOT a mocked response.
// Loopback HTTP substitutes only for the platform message delivery.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [mode,url,root,out,nText,pctText]=process.argv.slice(2);
const n=Number(nText),pct=Number(pctText),ws='local-erp-workspace';
const {hybridBridge}=await import(pathToFileURL(path.join(root,'src/hybrid/bridge.ts')).href);
const {validateHybridSnapshot}=await import(pathToFileURL(path.join(root,'src/hybrid/contracts.ts')).href);
const read=mode==='after'?(await import(pathToFileURL(path.join(root,'src/hybrid/bootstrapSnapshot.ts')).href)).readBootstrapSnapshot:(id,timeoutMs)=>hybridBridge.invoke('getSnapshot',{workspaceId:id,forceRefresh:true},{timeoutMs});
const memory=()=>({rssBytes:process.memoryUsage().rss,heapUsedBytes:process.memoryUsage().heapUsed,externalBytes:process.memoryUsage().external,processHwmBytes:process.resourceUsage().maxRSS*1024});
function digest(v){
  // Exactly one allowed exception; verify it is a timestamp before removing.
  if(v.stats&&Object.hasOwn(v.stats,'lastSyncedAt')){
    const t=v.stats.lastSyncedAt;
    assert.equal(typeof t,'string');assert.equal(new Date(t).toISOString(),t);
    v={...v,stats:{...v.stats}};delete v.stats.lastSyncedAt;
  }
  return createHash('sha256').update(JSON.stringify(v)).digest('hex');
}
let current,transportError;
hybridBridge.setTransportForTesting({postMessage(raw){
  const request=JSON.parse(raw),started=performance.now(),requestBytes=Buffer.byteLength(raw);
  const slot=current;
  void (async()=>{
    try{
      const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:raw,signal:AbortSignal.timeout(120000)});
      assert.equal(response.status,200);
      const text=await response.text(),responseBytes=Buffer.byteLength(text);
      const received=performance.now();
      const handled=hybridBridge.handleInbound(text);
      const completed=performance.now();
      slot.messages.push({action:request.action,requestBytes,responseBytes,loopbackMs:received-started,clientInboundMs:completed-received,...memory()});
      assert.equal(handled,true,'Production receiver rejected response');
    }catch(e){transportError=String(e);console.error('PERF_TRANSPORT_ERROR',transportError);}
  })();
}});
const samples=[];
try{
  for(let i=0;i<6;i++){
    current={messages:[]};transportError=undefined;
    const before=memory(),start=performance.now();
    let result=await read(ws,120000);
    const validated=validateHybridSnapshot(result);
    assert.equal(validated.valid,true,validated.reason);
    const end=performance.now();
    assert.equal(transportError,undefined);
    assert.equal(result.workspaceId,ws);
    assert.equal(result.ledger.length,n);
    assert.equal(result.inventory.length,n/10);
    assert.equal(result.inventory.filter(x=>x.quantityUnverified===true).length,n/10*pct/100);
    const legCount=result.ledger.reduce((s,e)=>s+(e.journalLines?.length??0),0);
    assert.equal(legCount,n*2);
    const debit=result.ledger.reduce((s,e)=>s+e.journalLines.reduce((a,l)=>a+l.debitMinor,0),0);
    const credit=result.ledger.reduce((s,e)=>s+e.journalLines.reduce((a,l)=>a+l.creditMinor,0),0);
    assert.equal(debit,n*901);assert.equal(credit,n*901);
    const actions=current.messages.map(m=>m.action);
    assert.equal(actions[0],mode==='after'?'beginSnapshotTransfer':'getSnapshot');
    if(mode==='after'){assert.equal(actions.at(-1),'finishSnapshotTransfer');assert.ok(actions.includes('readSnapshotChunk'));assert.ok(!actions.includes('getSnapshot'));}
    else assert.deepEqual(actions,['getSnapshot']);
    const evidence={sample:i,warmup:i===0,elapsedMs:end-start,beforeMemory:before,afterMemory:memory(),maxResponseBytes:Math.max(...current.messages.map(m=>m.responseBytes)),totalRequestBytes:current.messages.reduce((s,m)=>s+m.requestBytes,0),totalResponseBytes:current.messages.reduce((s,m)=>s+m.responseBytes,0),sampledJsHeapMaxBytes:Math.max(before.heapUsedBytes,...current.messages.map(m=>m.heapUsedBytes),memory().heapUsedBytes),clientInboundMs:current.messages.reduce((s,m)=>s+m.clientInboundMs,0),financialHash:digest(result),ledger:n,inventory:n/10,unverified:n/10*pct/100,debitMinor:debit,creditMinor:credit,messages:current.messages};
    samples.push(evidence);
    result=null;
    console.log('PERF_SAMPLE '+JSON.stringify({...evidence,messages:undefined}));
  }
  assert.equal(new Set(samples.map(s=>s.financialHash)).size,1);
  fs.writeFileSync(out,JSON.stringify({mode,n,pct,node:process.version,platform:process.platform,arch:process.arch,samplePolicy:{warmups:1,measured:5,p95:'nearest rank (max of five)'},scope:'production JS bridge and snapshot consumer; no React rendering; host loopback',samples},null,2));
}finally{hybridBridge.setTransportForTesting(null);}
