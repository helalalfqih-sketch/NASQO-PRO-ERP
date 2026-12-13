import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

// Execute the actual fetch effect with controlled hooks and manually
// scheduled timers. This is a source-layer race test, not a mounted React,
// Flutter, WebView, physical Profile, or measured production timeout test.
const file = new URL('./repo/src/dashboard/useHomeDashboard.ts',import.meta.url);
const body = readFileSync(file,'utf8').replace(/^import .*;\n/gm,'').replace('export function ','function ');
const refs=[],states=[],effects=[];let stateIx=0,refIx=0,effectIx=0;
const activeTimers=new Map(), pending=[], saved=[];
let id=0, visibleSummary=null;
const useState=value=>{const n=stateIx++;if(!(n in states))states[n]=value;return [states[n],next=>{states[n]=typeof next==='function'?next(states[n]):next;if(n===0)visibleSummary=states[n]?.marker??null;}];};
const useRef=value=>{const n=refIx++;return refs[n]??=( {current:value} );};
const useEffect=(fn,deps)=>{const n=effectIx++;const last=effects[n];if(!last||!deps.every((a,i)=>Object.is(a,last.deps[i]))||deps.length!==last.deps.length){last?.remove?.();effects[n]={deps,remove:fn()};}};
const noop=()=>{};
const scope={currency:'ريال',branchId:'synthetic'};
const keyFns={
  useState,useRef,useEffect,useCallback:fn=>fn,businessToday:()=> '2026-12-13',SETUP_TIMEZONES:['Asia/Aden'],
  fetchHomeDashboard:(_uid,opts)=>new Promise(resolve=>pending.push({resolve,opts})),
  readUiState:(_who,_slot,initial)=>initial,writeUiState:(_who,_slot,v)=>{saved.push(v.data.marker);return true;},
  setTimeout:fn=>{const k=++id;activeTimers.set(k,fn);return k;},
  clearTimeout:k=>activeTimers.delete(k),setInterval:()=>0,clearInterval:noop,
  window:{addEventListener:noop,removeEventListener:noop},document:{addEventListener:noop,removeEventListener:noop},
};
// Model hook identity for the React dependency arrays.
const stable=new Map();
keyFns.useCallback=(fn,deps)=>{const k=deps.join('|');if(!stable.has(k))stable.set(k,fn);return stable.get(k);};
const hook=Function(...Object.keys(keyFns),stripTypeScriptTypes(body)+'\nreturn useHomeDashboard')(...Object.values(keyFns));
const render=()=>{stateIx=refIx=effectIx=0;return hook('synthetic','android-local',scope,[]);};
const flush=()=>{for(const [k,fn] of activeTimers){activeTimers.delete(k);fn();}};
const settle=async()=>{for(let i=0;i<4;i++)await Promise.resolve();};
const result=marker=>({principal:{id:'synthetic:owner'},source:'android-local',marker});
const a=render();flush();
assert.equal(pending.length,1);
a.refresh();render();flush();
assert.equal(pending.length,2,'same-scope refresh starts while original awaits bridge reply');
pending[1].resolve(result('new'));await settle();
pending[0].resolve(result('old'));await settle();
assert.deepEqual(saved,['new']);
assert.equal(visibleSummary,'new');
console.log(JSON.stringify({case:'same-scope overlapping dashboard reads',source:'actual hook with controlled timers; no platform',requests:pending.length,visibleSummary,persisted:saved,conclusion:'overlap reproducible; outdated response ignored; no timeout root-cause claim'}));
