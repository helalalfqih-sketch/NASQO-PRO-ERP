import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir=process.argv[2],read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
const percentile=(v,p)=>{const a=[...v].sort((x,y)=>x-y);return a[Math.ceil(a.length*p)-1];};
const reports={};
for(const mode of ['before','after']){
  const native=read(mode+'-native.json'),js=read(mode+'-client.json'),samples=js.samples.filter(x=>!x.warmup);
  assert.equal(samples.length,5);assert.equal(native.reads.length,6);
  assert.equal(native.nativeMessages.length,js.samples.reduce((n,s)=>n+s.messages.length,0));
  assert.deepEqual(native.nativeMessages.map(m=>[m.action,m.requestBytes,m.responseBytes]),js.samples.flatMap(s=>s.messages.map(m=>[m.action,m.requestBytes,m.responseBytes])));
  let cursor=0;
  const aligned=js.samples.map((s,i)=>{
    const msgs=native.nativeMessages.slice(cursor,cursor+s.messages.length);cursor+=s.messages.length;
    const nativeHandlerMs=msgs.reduce((a,m)=>a+m.handlerPlusUtf8Ms,0);
    return {...s,nativeRead:native.reads[i],nativeHandlerMs,serializationHashProtocolAndUtf8Ms:nativeHandlerMs-native.reads[i].snapshotReadMs,nativeSampledRssMaxBytes:Math.max(native.reads[i].rssBytes,...msgs.map(m=>m.rssBytes))};
  }).filter(s=>!s.warmup);
  const vals=f=>aligned.map(f);
  const metric=f=>({median:percentile(vals(f),.5),p95:percentile(vals(f),.95),raw:vals(f)});
  reports[mode]={sourceSha:native.sourceSha,clientHash:aligned[0].financialHash,maxMessageBytes:Math.max(...aligned.flatMap(s=>s.messages.flatMap(m=>[m.requestBytes,m.responseBytes]))),totalTransferBytes:metric(s=>s.totalRequestBytes+s.totalResponseBytes),responseBytes:metric(s=>s.totalResponseBytes),latencyMs:metric(s=>s.elapsedMs),snapshotReadMs:metric(s=>s.nativeRead.snapshotReadMs),snapshotReadQueryCalls:metric(s=>s.nativeRead.snapshotReadQueryCalls),nativeHandlerMs:metric(s=>s.nativeHandlerMs),nativeSerializationHashProtocolAndUtf8Ms:metric(s=>s.serializationHashProtocolAndUtf8Ms),clientInboundMs:metric(s=>s.clientInboundMs),nativeSampledRssMaxBytes:Math.max(...aligned.map(s=>s.nativeSampledRssMaxBytes)),nativeProcessHwmBytes:Math.max(...native.nativeMessages.map(m=>m.processHwmBytes),native.nativeProcessMemoryAfter.processHwmBytes),jsProcessHwmBytes:Math.max(...aligned.flatMap(s=>[s.beforeMemory.processHwmBytes,s.afterMemory.processHwmBytes,...s.messages.map(m=>m.processHwmBytes)])),jsSampledHeapMaxBytes:Math.max(...aligned.map(s=>s.sampledJsHeapMaxBytes)),nativeSerializationProbeMs:native.serializationProbeMs,nativeSerializationProbeBytes:native.serializationProbeBytes,readCalls:aligned.length,requestCount:aligned[0].messages.length,n:native.n,pct:native.pct,sqlite:native.sqlite};
}
assert.equal(reports.before.clientHash,reports.after.clientHash,'Full financial snapshot mismatch');
const result={status:'HOST_RUNTIME_PARITY_PASS',scope:'actual native SQLite FFI + production Dart protocol and JS bootstrap consumer over loopback; NOT Android/React rendered UI',fixtureHash:fs.readFileSync(path.join(dir,'fixture.sha256'),'utf8').trim().split(/\s+/)[0],permittedMetadataException:'/stats/lastSyncedAt',n:reports.before.n,pct:reports.before.pct,before:reports.before,after:reports.after,financialEquivalence:true,firstUsableScreenLatencyMs:null,peakReactRendererMemoryBytes:null,frameTiming:null,physicalDevice:'NOT_TESTED',androidEmulator:'NOT_TESTED'};
fs.writeFileSync(path.join(dir,'matrix-row.json'),JSON.stringify(result,null,2));
console.log('PERF_MATRIX_ROW '+JSON.stringify(result));
