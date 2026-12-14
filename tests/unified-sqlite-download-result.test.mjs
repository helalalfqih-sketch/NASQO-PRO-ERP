import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {requireNativeBackupSaved} from '../src/utils/nativeBackupAcknowledgment.ts';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const loader = (_, run) => run();
function helper(path, deps) {
  const fn=read(path).match(/^export async function downloadUnifiedSqliteFile[\s\S]*?^}/m)?.[0].replace(/^export /,'');
  assert.ok(fn);
  return Function(...Object.keys(deps), stripTypeScriptTypes(fn)+';return downloadUnifiedSqliteFile;')(...Object.values(deps));
}
test('Web fetch and browser click returns requested, not saved',async()=>{
 let clicks=0;
 const web=helper('src/firebase.ts',{LOCAL_WORKSPACE_UID:'qa',runWithBrandLoader:loader,apiBase:()=>'/mock',
   effectiveUid:uid=>uid,fetch:async()=>({ok:true,blob:async()=>new Blob(['synthetic'])}),
   URL:{createObjectURL:()=> 'blob:synthetic',revokeObjectURL(){}},
   document:{createElement:()=>({click(){clicks++;}}),body:{appendChild(){},removeChild(){}}},
   window:{setTimeout(){}}});
 assert.equal(await web('qa'),'requested');assert.equal(clicks,1);
});
test('native confirmed save and picker cancellation have different outcomes',async()=>{
 let reply={saved:true};const native=helper('src/hybrid/serviceAdapter.ts',{LOCAL_WORKSPACE_UID:'qa',runWithBrandLoader:loader,hybridBridge:{invoke:async()=>reply},mapBridgeError:e=>e,requireNativeBackupSaved});
 assert.equal(await native('qa'),'saved');reply={saved:false};assert.equal(await native('qa'),'cancelled');
});
test('native missing or malformed save acknowledgment is not a cancellation or success',async()=>{
 let reply;let calls=0;
 const native=helper('src/hybrid/serviceAdapter.ts',{LOCAL_WORKSPACE_UID:'qa',runWithBrandLoader:loader,
   hybridBridge:{invoke:async()=>{calls++;return reply;}},mapBridgeError:e=>e,requireNativeBackupSaved});
 const invalid=[undefined,null,{},true,false,[],{saved:null},{saved:'true'},{saved:'false'},
   {saved:0},{saved:1},Object.create({saved:true}),{detail:'PRIVATE_PATH_SENTINEL'}];
 for(const value of invalid){
   reply=value;
   await assert.rejects(native('qa'),{message:'لم يُؤكَّد حفظ النسخة. تحقّق من الوجهة قبل إعادة المحاولة.'});
 }
 assert.equal(calls,invalid.length,'Unknown outcomes must not retry automatically');
});
test('settings and database modal both describe the real outcome',()=>{
 const code=read('src/Prototype.tsx'), modal=read('src/components/FullSqliteImportModal.tsx');
 assert.ok(/downloadUnifiedSqliteFile\(ctx\.uid\)\s*\.then\(\(result\) => ctx\.showToast\(localBackupOutcomeText\(result\)\)\)/.test(code), 'Settings explains the actual outcome');
 assert.ok(/const result = await downloadUnifiedSqliteFile\(workspaceId\);\s*const message = localBackupOutcomeText\(result\);\s*setNotice\(message\);\s*onNotify\(message\);/.test(modal), 'Database modal explains the actual outcome');
});
