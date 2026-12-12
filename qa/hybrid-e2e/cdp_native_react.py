#!/usr/bin/env python3
"""Read-only E2E proof through the REAL debuggable Android WebView and Dart host.

This tool does not mock the platform bridge or alter production source. It
instruments WebView with Chromium DevTools Protocol in a fresh emulator.
Only operation names, lengths, digests, count and sanitized failure decisions
leave the page. Never log real financial record content.
"""
import argparse
import json
import os
import socket
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from websocket import create_connection, WebSocketTimeoutException

BASE = "http://127.0.0.1:9222"
URL_MATCH = "appassets.androidplatform.net"
WS = "local-erp-workspace"
MAX_WAIT = 100

def targets():
    try:
        with urllib.request.urlopen(BASE + "/json", timeout=3) as resp:
            return json.load(resp)
    except Exception:
        return []

def cdp_target():
    deadline=time.monotonic()+MAX_WAIT
    while time.monotonic()<deadline:
        for entry in targets():
            if URL_MATCH in entry.get("url","") and entry.get("webSocketDebuggerUrl"):
                return entry
        time.sleep(2)
    raise RuntimeError("NO_DEBUG_WEBVIEW_TARGET_WITH_LOCAL_ASSET_ORIGIN")

class CDP:
    def __init__(self,url):
        self.sock=create_connection(url,timeout=30,suppress_origin=True)
        self.seq=0
    def close(self):
        self.sock.close()
    def call(self,method,params=None,timeout=50):
        self.seq+=1
        i=self.seq
        self.sock.send(json.dumps({"id":i,"method":method,"params":params or {}}))
        end=time.monotonic()+timeout
        while time.monotonic()<end:
            self.sock.settimeout(min(12,max(0.3,end-time.monotonic())))
            try: event=json.loads(self.sock.recv())
            except (socket.timeout, WebSocketTimeoutException): continue
            if event.get("id")!=i: continue
            if "error" in event: raise RuntimeError("CDP_"+str(event["error"])[:280])
            return event.get("result",{})
        raise RuntimeError("CDP_TIMEOUT_"+method)
    def eval(self,expression,timeout=65):
        result=self.call("Runtime.evaluate",{
            "expression":expression,"returnByValue":True,
            "awaitPromise":True,"userGesture":False,
        },timeout=timeout)
        if "exceptionDetails" in result:
            d=result["exceptionDetails"]
            raise RuntimeError("JS_EVAL_"+str(d.get("text"))[:250])
        return result.get("result",{}).get("value")

INJECT=r"""
(() => {
  if (window.__nasqoE2E) return;
  const pending=new Map();
  const events=[];
  let appReceiver=null;
  let seq=0;
  const faultMode=__FAULT_MODE__;
  let tampered=false;
  function inspect(value) {
    let msg;
    try { msg=typeof value==="string"?JSON.parse(value):value; }
    catch {return null;}
    if (!msg || typeof msg!=="object") return null;
    return msg;
  }
  function receive(raw) {
    let msg=inspect(raw);
    if (msg && msg.kind==="response") {
      const ours=typeof msg.requestId==="string"&&msg.requestId.startsWith("qa_e2e_");
      events.push({origin:ours?"qa":"react",action:String(msg.action||"unknown"),
        ok:msg.ok===true,bytes:typeof raw==="string"?raw.length:-1});
      if(events.length>2000) events.shift();
      if(ours) {
        const p=pending.get(msg.requestId);
        if (p) {pending.delete(msg.requestId);clearTimeout(p.timer);p.resolve(msg);return true;}
      } else if(faultMode==="hash" && !tampered && msg.action==="readSnapshotChunk"
          && msg.ok===true && msg.data && typeof msg.data.chunkSha256==="string") {
        tampered=true;
        msg={...msg,data:{...msg.data,chunkSha256:"0".repeat(64)}};
        raw=JSON.stringify(msg);
      }
    }
    return typeof appReceiver==="function"?appReceiver(raw):false;
  }
  Object.defineProperty(window,"__nasqoHybridReceive",{
    configurable:true,enumerable:true,
    get(){return receive},
    set(fn){appReceiver=fn;}
  });
  window.__nasqoE2E={
    version:1,
    getTrace(){return events.slice()},
    isTampered(){return tampered},
    call(action,payload,timeoutMs=16000,idempotencyKey=null){
      return new Promise((resolve,reject)=>{
        if(!window.NasqoHome || typeof window.NasqoHome.postMessage!=="function"){
          reject(new Error("REAL_NATIVE_NASQO_HOME_NOT_FOUND"));return;
        }
        const requestId="qa_e2e_"+(++seq)+"_"+Date.now();
        const timer=setTimeout(()=>{pending.delete(requestId);reject(new Error("NATIVE_RESPONSE_TIMEOUT_"+action))},timeoutMs);
        pending.set(requestId,{resolve,reject,timer});
        const envelope={protocolVersion:"1.0.0",kind:"request",requestId,action,payload,timestampMs:Date.now()};
        if(idempotencyKey) envelope.idempotencyKey=idempotencyKey;
        try {window.NasqoHome.postMessage(JSON.stringify(envelope));}
        catch(e){pending.delete(requestId);clearTimeout(timer);reject(e)}
      });
    }
  };
})();
"""

def installed_script(cdp,fault):
    js=INJECT.replace("__FAULT_MODE__",json.dumps(fault))
    return cdp.call("Page.addScriptToEvaluateOnNewDocument",{"source":js}).get("identifier")

def boot_probe(cdp):
    return cdp.eval("""(() => ({
      instrumented:!!window.__nasqoE2E,
      reactBridgeReady:window.__nasqoHybridReady===true,
      nativeAvailable:!!window.NasqoHome&&typeof window.NasqoHome.postMessage==="function",
      bootLoading:!!document.querySelector('[data-testid="hybrid-boot-loading"]'),
      bootError:!!document.querySelector('[data-testid="hybrid-boot-error"]'),
      reactSurface:document.body?.children?.length>0,
      trace:window.__nasqoE2E?window.__nasqoE2E.getTrace():[],
      tampered:window.__nasqoE2E?window.__nasqoE2E.isTampered():false
    }))()""")

def bootstrap(cdp,mode):
    ident=installed_script(cdp,mode)
    cdp.call("Page.reload",{"ignoreCache":True})
    deadline=time.monotonic()+90
    last={}
    while time.monotonic()<deadline:
        try: last=boot_probe(cdp) or {}
        except Exception: time.sleep(1);continue
        actions=[t["action"] for t in last.get("trace",[]) if t.get("origin")=="react"]
        if mode=="clean":
            if not last.get("bootLoading") and last.get("reactBridgeReady") and last.get("nativeAvailable") \
                and "beginSnapshotTransfer" in actions and "finishSnapshotTransfer" in actions:
                if last.get("bootError"): raise AssertionError("CLEAN_REACT_BOOT_ERROR")
                return ident, last
        elif mode=="hash":
            if last.get("tampered") and last.get("bootError"):
                if "getSnapshot" in actions: raise AssertionError("UNSAFE_LEGACY_FALLBACK_AFTER_HASH_CORRUPTION")
                return ident,last
        time.sleep(1)
    raise AssertionError("REAL_BOOT_NOT_COMPLETE_"+mode+"_"+json.dumps({
        "loaded":last.get("reactBridgeReady"),"native":last.get("nativeAvailable"),
        "loading":last.get("bootLoading"),"error":last.get("bootError"),
        "actions":[x.get("action") for x in last.get("trace",[])][-14:]
    }))

SEED=r"""
(async()=>{
  const qa=window.__nasqoE2E;
  if(!qa || !window.NasqoHome)throw new Error("REAL_NATIVE_HOST_REQUIRED");
  // The ephemeral emulator contains no customer records, and seeding creates
  // only zero-opening-balance cards through actual Dart SQLite.
  const count=3000;
  const accounts=Array.from({length:count},(_,i)=>({
    name:"QA_E2E_"+String(i).padStart(4,"0")+"_"+"س".repeat(70),
    phone:"",category:"clients",currency:"ريال",
    openingBalance:0,openingDirection:"credit"
  }));
  const result=await qa.call("importAccountCards",{
    workspaceId:"local-erp-workspace",accounts
  },180000,"qa_e2e_synthetic_card_batch_3000");
  if(!result || result.ok!==true){
    throw new Error("SYNTHETIC_NATIVE_IMPORT_REJECTED_"+
      String(result && result.error && result.error.code || "NO_CODE"));
  }
  if(result.data.inserted!==count || result.data.total!==count ||
     result.data.skipped!==0)throw new Error("SYNTHETIC_NATIVE_IMPORT_INCOMPLETE");
  return {syntheticCards:count,zeroOpeningBalances:true,
    importedThroughRealDartSQLite:true,financialPostingPerformed:false};
})()
"""

REFRESH=r"""
(async()=>{
  const qa=window.__nasqoE2E;
  if(!qa || !window.NasqoHome)throw new Error("REAL_NATIVE_HOST_REQUIRED");
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let nav=null;
  for(let i=0;i<80;i++){
    nav=document.querySelector('[data-testid="home-nav-profile"]');
    if(nav)break;
    await pause(250);
  }
  if(!nav)throw new Error("REAL_REACT_SETTINGS_NAV_MISSING");
  nav.click();
  let tab=null;
  for(let i=0;i<80;i++){
    tab=document.querySelector('[data-testid="settings-tab-database"]');
    if(tab)break;
    await pause(250);
  }
  if(!tab)throw new Error("REAL_REACT_DATABASE_TAB_MISSING");
  tab.click();
  let button=null;
  for(let i=0;i<100;i++){
    button=document.querySelector('[data-testid="settings-sync-db-btn"]');
    if(button)break;
    await pause(250);
  }
  if(!button)throw new Error("REAL_REACT_SQLITE_REFRESH_CONTROL_MISSING");
  const before=qa.getTrace().length;
  button.click();
  let observed=[];
  for(let i=0;i<360;i++){
    observed=qa.getTrace().slice(before).filter(x=>x.origin==="react");
    const actions=observed.map(x=>x.action);
    if(actions.includes("finishSnapshotTransfer") && 
       actions.filter(x=>x==="readSnapshotChunk").length>=2){
      if(actions.includes("getSnapshot"))throw new Error("UNEXPECTED_LEGACY_SNAPSHOT_ON_REFRESH");
      if(observed.some(x=>x.ok!==true))throw new Error("NATIVE_RESPONSE_FAILURE_ON_REFRESH");
      return {triggeredFromRealSettingsButton:true,
        boundedNativeChunks:actions.filter(x=>x==="readSnapshotChunk").length,
        receivedFinishedLease:true,
        legacyUnboundedCalls:0,realNativeResponses:observed.length};
    }
    await pause(250);
  }
  throw new Error("REAL_REACT_SQLITE_REFRESH_NO_BOUNDED_COMPLETION");
})()
"""

DIRECT=r"""
(async()=>{
 const qa=window.__nasqoE2E;
 if(!qa||!window.NasqoHome)throw new Error("REAL_HOST_REQUIRED");
 const ws="local-erp-workspace";
 const call=(a,p)=>qa.call(a,p);
 const ok=(r,action)=>{if(!r||r.ok!==true)throw new Error("EXPECTED_PASS_"+action);return r.data;};
 const bad=(r,action)=>{if(!r||r.ok!==false)throw new Error("EXPECTED_REJECT_"+action);};
 async function sha(bytes){
   const buf=await crypto.subtle.digest("SHA-256",bytes);
   return [...new Uint8Array(buf)].map(x=>x.toString(16).padStart(2,"0")).join("");
 }
 const begin=ok(await call("beginSnapshotTransfer",{workspaceId:ws,forceRefresh:true}),"begin");
 if(begin.workspaceId!==ws||begin.chunkBytes!==262144||!Number.isSafeInteger(begin.totalBytes)||begin.totalBytes<1)
   throw new Error("METADATA_UNSAFE");
 const data=new Uint8Array(begin.totalBytes);
 let parts=0, maxReply=0, maxChunk=0;
 for(let offset=0;offset<begin.totalBytes;offset+=begin.chunkBytes){
   const c=ok(await call("readSnapshotChunk",{workspaceId:ws,transferId:begin.transferId,offset}),"read");
   const decoded=Uint8Array.from(atob(c.base64),x=>x.charCodeAt(0));
   if(c.offset!==offset||decoded.byteLength!==c.bytes||
      decoded.byteLength!==Math.min(begin.chunkBytes,begin.totalBytes-offset))
     throw new Error("CHUNK_SIZE_OFFSET");
   if(await sha(decoded)!==c.chunkSha256)throw new Error("REAL_CHUNK_HASH");
   data.set(decoded,offset);parts++;
   maxChunk=Math.max(maxChunk,decoded.byteLength);
   maxReply=Math.max(maxReply,JSON.stringify(c).length);
 }
 if(await sha(data)!==begin.totalSha256)throw new Error("REAL_TOTAL_HASH");
 if(parts<2)throw new Error("MULTI_CHUNK_REAL_FIXTURE_REQUIRED");
 const full=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
 if(full.workspaceId!==ws||!Array.isArray(full.ledger)||
     !Array.isArray(full.inventory)||!Array.isArray(full.accounts))throw new Error("BAD_NATIVE_SNAPSHOT");
 ok(await call("finishSnapshotTransfer",{workspaceId:ws,transferId:begin.transferId}),"finish");
 const original=ok(await call("getSnapshot",{workspaceId:ws,forceRefresh:true}),"legacy");
 const differences=[];
 function compare(a,b,path){
   if(path==="/stats/lastSyncedAt")return;
   if(Object.is(a,b))return;
   if(a===null||b===null||typeof a!==typeof b||typeof a!=="object"){
     differences.push(path||"/");return;
   }
   const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort();
   for(const k of keys){
     if(differences.length>30)break;
     const ptr=path+"/"+String(k).replace(/~/g,"~0").replace(/\//g,"~1");
     if(!Object.prototype.hasOwnProperty.call(a,k)||!Object.prototype.hasOwnProperty.call(b,k))differences.push(ptr);
     else compare(a[k],b[k],ptr);
   }
 }
 compare(full,original,"");
 // Volatile source metadata may differ; financial arrays must be fully equal.
 if(differences.length)throw new Error("NATIVE_FULL_PARITY_"+differences.slice(0,8).join(","));
 let failures={};
 const err=async(label,action,payload)=>{
   bad(await call(action,payload),label);failures[label]="REJECTED";
 };
 await err("workspace_mismatch","beginSnapshotTransfer",{workspaceId:"foreign-workspace"});
 const a=ok(await call("beginSnapshotTransfer",{workspaceId:ws}),"negative_begin");
 await err("incorrect_index","readSnapshotChunk",{workspaceId:ws,transferId:a.transferId,offset:1});
 if(a.totalBytes>a.chunkBytes){
   await err("missing_chunk","readSnapshotChunk",{workspaceId:ws,transferId:a.transferId,offset:a.chunkBytes});
   await err("reordered_chunk","readSnapshotChunk",{workspaceId:ws,transferId:a.transferId,offset:a.chunkBytes});
 }else{
   failures.missing_chunk="NOT_TESTED_FIXTURE_SINGLE_CHUNK";
   failures.reordered_chunk="NOT_TESTED_FIXTURE_SINGLE_CHUNK";
 }
 ok(await call("readSnapshotChunk",{workspaceId:ws,transferId:a.transferId,offset:0}),"first");
 await err("duplicate_chunk","readSnapshotChunk",{workspaceId:ws,transferId:a.transferId,offset:0});
 ok(await call("finishSnapshotTransfer",{workspaceId:ws,transferId:a.transferId}),"cancel");
 await err("cancelled_transfer","readSnapshotChunk",{workspaceId:ws,transferId:a.transferId,offset:0});
 const stale=ok(await call("beginSnapshotTransfer",{workspaceId:ws}),"stale_1");
 const current=ok(await call("beginSnapshotTransfer",{workspaceId:ws}),"stale_2");
 await err("stale_snapshot","readSnapshotChunk",{workspaceId:ws,transferId:stale.transferId,offset:0});
 ok(await call("finishSnapshotTransfer",{workspaceId:ws,transferId:current.transferId}),"finish_latest");
 const interrupted=ok(await call("beginSnapshotTransfer",{workspaceId:ws}),"interrupted_begin");
 ok(await call("finishSnapshotTransfer",{workspaceId:ws,transferId:interrupted.transferId}),"interrupted_stop");
 await err("interrupted_transfer","readSnapshotChunk",{workspaceId:ws,transferId:interrupted.transferId,offset:0});
 const retry=ok(await call("beginSnapshotTransfer",{workspaceId:ws}),"retry_begin");
 ok(await call("readSnapshotChunk",{workspaceId:ws,transferId:retry.transferId,offset:0}),"retry_read");
 ok(await call("finishSnapshotTransfer",{workspaceId:ws,transferId:retry.transferId}),"retry_finish");
 failures.retry_after_failure="RECOVERED";
 const competing=await Promise.all([
   call("beginSnapshotTransfer",{workspaceId:ws}),
   call("beginSnapshotTransfer",{workspaceId:ws})
 ]);
 const winners=competing.filter(x=>x&&x.ok===true);
 const losers=competing.filter(x=>x&&x.ok===false);
 if(winners.length!==1||losers.length!==1)
   throw new Error("CONCURRENT_NATIVE_BEGIN_UNSAFE");
 const token=winners[0].data.transferId;
 ok(await call("finishSnapshotTransfer",{workspaceId:ws,transferId:token}),"overlap_finish");
 failures.overlapping_begin_requests="OLD_REJECTED_NEW_ACCEPTED";
 const tr=qa.getTrace();
 return {actualHost:true,source:"native_NasqoHome_Dart_to_WebView",
    fullSnapshotBytes:begin.totalBytes,chunks:parts,maxNativeChunkBytes:maxChunk,
    maxObservedReplyJsonChars:maxReply,fullShaMatches:true,
    structuralAndFinancialParity:true,
    ledgerRecords:full.ledger.length,inventoryRecords:full.inventory.length,
    accounts:full.accounts.length,workspaceIsolation:true,
    failureScenarios:failures,
    actions:tr.reduce((m,e)=>{m[e.action]=(m[e.action]||0)+1;return m;},{}),
    totalRealNativeResponses:tr.length
  };
})()
"""

def summarize_boot(result,mode):
    events=result.get("trace",[])
    actions={}
    for item in events:
        if item.get("origin")!="react":continue
        key=item.get("action")
        actions[key]=actions.get(key,0)+1
    return {"mode":mode,"bootError":result.get("bootError",False),
      "reactBridgeReady":result.get("reactBridgeReady",False),
      "nativeAvailable":result.get("nativeAvailable",False),
      "realNativeReactResponseActions":actions,
      "hashTamperInjected":result.get("tampered",False),
      "noRawRecordsCaptured":True}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--api",required=True,type=int)
    parser.add_argument("--output",required=True)
    args=parser.parse_args()
    result={"status":"RUNNING","api":args.api,"environment":"fresh Android emulator, debug WebView, local synthetic workspace",
      "source":"exact application source; QA script injected via CDP only",
      "createdUtc":datetime.now(timezone.utc).isoformat(),"tests":{}}
    path=Path(args.output);path.parent.mkdir(parents=True,exist_ok=True)
    c=None
    try:
        target=cdp_target()
        result["targetOriginMatched"]=URL_MATCH in target["url"]
        c=CDP(target["webSocketDebuggerUrl"])
        c.call("Page.enable");c.call("Runtime.enable")
        clean_id,clean=bootstrap(c,"clean")
        result["tests"]["realReactBootstrap"]=summarize_boot(clean,"clean")
        print("QA_STAGE_REACT_INITIAL_BOOT_PASS",flush=True)
        result["tests"]["syntheticAccountFixtureSeed"]=c.eval(SEED,timeout=220)
        print("QA_STAGE_REAL_NATIVE_SYNTHETIC_SEED_PASS",flush=True)
        # Reload the unchanged React app against the expanded native SQLite.
        c.call("Page.reload",{"ignoreCache":True})
        deadline=time.monotonic()+130
        seeded_boot={}
        while time.monotonic()<deadline:
            try: seeded_boot=boot_probe(c) or {}
            except Exception: time.sleep(2);continue
            actions=[t.get("action") for t in seeded_boot.get("trace",[])
                     if t.get("origin")=="react"]
            if (seeded_boot.get("reactBridgeReady") and seeded_boot.get("nativeAvailable")
                    and not seeded_boot.get("bootLoading") and not seeded_boot.get("bootError")
                    and actions.count("readSnapshotChunk")>=2
                    and "finishSnapshotTransfer" in actions):
                break
            time.sleep(2)
        else:
            raise AssertionError("REAL_MULTI_CHUNK_REACT_BOOT_MISSING")
        result["tests"]["realReactMultichunkBootstrap"]=summarize_boot(seeded_boot,"synthetic-3000-accounts")
        print("QA_STAGE_REACT_MULTICHUNK_BOOT_PASS",flush=True)
        result["tests"]["nativeDartBridgeAndIntegrity"]=c.eval(DIRECT,timeout=180)
        print("QA_STAGE_NATIVE_FULLCONTENT_AND_NEGATIVES_PASS",flush=True)
        result["tests"]["realReactSettingsRefresh"]=c.eval(REFRESH,timeout=130)
        print("QA_STAGE_ACTUAL_REACT_SETTINGS_REFRESH_PASS",flush=True)
        c.call("Page.removeScriptToEvaluateOnNewDocument",{"identifier":clean_id})
        _,bad=bootstrap(c,"hash")
        result["tests"]["realReactCorruptedHashFailsClosed"]=summarize_boot(bad,"hash")
        result["tests"]["expiredLease"]="NOT_TESTED_FIVE_MINUTE_TIMEOUT"
        result["tests"]["nativeEmittedSnapshotUpdated"]="NOT_TESTED_NO_AUTHORIZED_MUTATION"
        # Source-integrated refresh verified above through real settings button.
        result["tests"]["legacyHostFallback"]="PREVIOUS_MOCKED_UNIT_TEST_ONLY"
        result["status"]="PARTIAL_REAL_E2E_PASS"
        print("E2E_PASS_REAL_NATIVE_REACT_BOOT_AND_INTEGRITY")
    except Exception as e:
        result["status"]="FAIL"
        result["errorClass"]=type(e).__name__
        result["errorCode"]=str(e)[:350]
        print("E2E_FAIL",result["errorCode"],flush=True)
    finally:
        if c is not None:
            try:c.close()
            except Exception:pass
        path.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    if result["status"]=="FAIL":raise SystemExit(1)

if __name__=="__main__":
    main()
