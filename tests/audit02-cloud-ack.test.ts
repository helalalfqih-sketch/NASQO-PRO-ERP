import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

const source=readFileSync(new URL('../src/Prototype.tsx',import.meta.url),'utf8');
function callback({native=false,result={id:'synthetic-file'},failure=false,recordFailure=false}:{native?:boolean;result?:unknown;failure?:boolean;recordFailure?:boolean}={}){
 const block=source.slice(source.indexOf('  const saveCloudNamedBackup = useCallback('));
 const start=block.indexOf('    async '), end=block.indexOf('\n    },\n    [',start);
 assert.ok(start>=0&&end>start,'current actual callback body is extractable');
 const fn=stripTypeScriptTypes(block.slice(start,end)+'\n    }');
 const calls:string[]=[];
 const names=['runWithLoader','hybrid','getGoogleAccessToken','connectGoogleDrive','findOrCreateDriveFolder','nativeDriveCall','uploadFileToDrive','buildLocalBackupDownloadName','buildBackupJsonString','recordLastBackupNow','setLastBackupIso','showToast','createCloudBackupRecord','user','accounts','ledger','warehouses','inventory','DriveAuthExpiredError'];
 class Expired extends Error {}
 const provider=async()=>{calls.push('upload');if(failure)throw new Error('synthetic failure');return result;};
 const args=[(_label:string,fn:()=>unknown)=>fn(),{isHybrid:native},()=> 'SYNTHETIC_TOKEN',async()=>({accessToken:'SYNTHETIC_TOKEN'}),async()=>({id:'synthetic-folder'}),provider,provider,(name:string)=>name+'.json',async()=>'{"synthetic":true}',()=>{calls.push('timestamp');return '2026-12-13T00:00:00Z';},()=>{},(message:string)=>calls.push('notice:'+message),async()=>{calls.push('record');if(recordFailure)throw new Error('synthetic record failure');},{uid:'synthetic'},[],[],[],[],Expired];
 return {run:Function(...names,'return ('+fn+');')(...args) as (name:string)=>Promise<unknown>,calls};
}
for(const native of [false,true]){
 test(`cloud ${native?'native adapter':'Web service'} returns saved only after a file id`,async()=>{
  const c=callback({native});assert.equal(await c.run('QA'), 'saved');assert.equal(c.calls.filter(x=>x==='upload').length,1);assert.equal(c.calls.filter(x=>x==='timestamp').length,1);
 });
 test(`cloud ${native?'native adapter':'Web service'} missing acknowledgment is not recorded as successful`,async()=>{
  const c=callback({native,result:{}});const outcome=await c.run('QA');assert.equal(outcome,undefined);assert.equal(c.calls.filter(x=>x==='upload').length,1);assert.equal(c.calls.includes('timestamp'),false);assert.equal(c.calls.includes('record'),false);assert.equal(c.calls.some(x=>x.startsWith('notice:تم حفظ')),false);
 });
 test(`cloud ${native?'native adapter':'Web service'} failure has no success or automatic retry`,async()=>{
  const c=callback({native,failure:true});await assert.rejects(()=>c.run('QA'));assert.equal(c.calls.filter(x=>x==='upload').length,1);assert.equal(c.calls.includes('timestamp'),false);
 });
}
test('native cloud picker cancellation is explicitly different from confirmed save',async()=>{
 const c=callback({native:true,result:{cancelled:true}});assert.equal(await c.run('QA'),'cancelled');assert.equal(c.calls.includes('timestamp'),false);
});
test('confirmed uploaded file remains a saved file when optional local tracking fails',async()=>{
 const c=callback({recordFailure:true});assert.equal(await c.run('QA'),'saved');assert.equal(c.calls.filter(x=>x==='upload').length,1);assert.ok(c.calls.some(x=>x.includes('تعذر تحديث سجل')));
});
