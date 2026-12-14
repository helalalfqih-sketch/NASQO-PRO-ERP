import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, createDecipheriv } from 'node:crypto';
import { _android, expect, type Page } from '@playwright/test';

const product='8a27596c6be75dcd798aa9e2c21db63faaf99bb4';
const pkg='com.indexesstore.nasqo_pro_erp',out='qa-evidence/v85-installed';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.AUDIT02_SYNTHETIC_DEVICE,'true');
// The workflow event identifies the QA runner, not the checked-out product.
const qa=process.env.QA_SHA;
assert.match(qa??'',/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_SHA,qa,'QA event identity');
assert.equal(process.env.PRODUCT_SHA,product,'Pinned product identity');
assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),product,'Product checkout identity');
assert.equal(fs.readFileSync('qa-evidence/v85/qa.sha','utf8').trim(),qa,'QA receipt identity');
assert.equal(fs.readFileSync('qa-evidence/v85/product.sha','utf8').trim(),product,'Product receipt identity');
assert.equal(fs.readFileSync('candidate/source.sha','utf8').trim(),product,'APK source receipt identity');
const qaPath='qa/audit06-v85/verify-installed-backup.ts';
assert.equal(execFileSync('git',['hash-object',qaPath],{encoding:'utf8'}).trim(),
  execFileSync('git',['rev-parse',qa+':'+qaPath],{encoding:'utf8'}).trim(),'QA script blob identity');
fs.mkdirSync(out,{recursive:true});
const adb=(...args:string[])=>execFileSync('adb',args,{timeout:30000,maxBuffer:16*1024*1024}).toString().trim();
assert.match(adb('get-serialno'),/^emulator-/);
const sdk=adb('shell','getprop','ro.build.version.sdk');
assert.ok(['30','36'].includes(sdk));
const webview=adb('shell','dumpsys','webviewupdate');
if(sdk==='30')assert.match(webview,/Current WebView package.*83\./);
fs.writeFileSync(out+'/webview.txt',webview);
const hash=(x:Buffer|string)=>createHash('sha256').update(x).digest('hex');
const manifest=fs.readFileSync('candidate/SHA256SUMS','utf8').trim().split(/\s+/)[0];
assert.equal(manifest,'bb83641bddef02d52af3f4361b900d3738fe97022fccf3fcf35804bed65ebf68','Pinned owner APK digest');
assert.equal(process.env.OWNER_APK_SHA256,manifest,'Workflow APK digest');
assert.equal(hash(fs.readFileSync('candidate/app-debug.apk')),manifest);
const key=Buffer.from(Array.from({length:32},(_,i)=>i)); // public synthetic test vector, never a user key
const [device]=await _android.devices({omitDriverInstall:true});assert(device);
const view=await device.webView({pkg},{timeout:60000});const page=await view.page();page.setDefaultTimeout(30000);
const records:unknown[]=[];let phase='start';
const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
function xml(){adb('shell','uiautomator','dump','/sdcard/v85-window.xml');return adb('shell','cat','/sdcard/v85-window.xml');}
function nodes(raw:string){
  return [...raw.matchAll(/<node\b([^>]*?)>/g)].map(m=>Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a=>[a[1],a[2]])));
}
async function nativeNode(predicate:(x:Record<string,string>)=>boolean){
  let result:Record<string,string>|undefined;
  await expect.poll(()=>{try{result=nodes(xml()).find(x=>predicate(x)&&x.enabled!=='false'&&!!x.bounds);return Boolean(result);}catch{return false;}},{timeout:45000}).toBe(true);
  assert(result);return result;
}
async function tapNode(predicate:(x:Record<string,string>)=>boolean){
  const n=await nativeNode(predicate);const b=n.bounds.match(/\d+/g)?.map(Number);assert.equal(b?.length,4);
  adb('shell','input','tap',String(Math.round((b![0]+b![2])/2)),String(Math.round((b![1]+b![3])/2)));
}
const label=(s:string)=>(x:Record<string,string>)=>x.text===s||x['content-desc']===s;
async function picker(){
  await expect.poll(()=>adb('shell','dumpsys','window','windows').split('\n').some(l=>/mCurrentFocus|mFocusedApp/.test(l)&&/documentsui/i.test(l)),{timeout:45000}).toBe(true);
}
async function listBackups(){
  const raw=adb('shell',"find /sdcard/Download /sdcard/Documents -type f -name '*.back' 2>/dev/null || true");
  return raw?raw.split('\n').filter(Boolean).sort():[];
}
async function savePicker(){
  await picker();
  await tapNode(x=>/(:id\/action_menu_save|:id\/button_save)$/.test(x['resource-id']||'')||x.text==='Save'||x.text==='SAVE'||x.text==='حفظ');
}
async function snapshot(p:Page){
  return p.evaluate(()=>new Promise<any>((resolve,reject)=>{
    const w=window as any,prior=w.__nasqoHybridReceive,id='v85-read-'+Date.now()+'-'+Math.random();
    const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error('Snapshot ACK missing'));},20000);
    w.__nasqoHybridReceive=(raw:any)=>{const a=typeof raw==='string'?JSON.parse(raw):raw;if(a.requestId===id){clearTimeout(timer);w.__nasqoHybridReceive=prior;a.ok?resolve(a.data):reject(new Error('Snapshot refused'));return true;}return prior(raw);};
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId:id,action:'getSnapshot',payload:{workspaceId:'local-erp-workspace'}}));
  }));
}
function projection(s:any){
  const result:Record<string,unknown>={workspaceId:s.workspaceId,workspace:s.workspace?.id};
  for(const k of ['accounts','accountGroups','ledger','inventory','warehouses','cashboxes','currencies']){assert.ok(Array.isArray(s[k]),k);result[k]=s[k];}
  return result;
}
function captureDb(label:string){
  const dir=out+'/db-'+label;fs.mkdirSync(dir,{recursive:true});
  const names=adb('shell','run-as',pkg,'ls','databases').split('\n');
  assert.ok(names.includes('nasqo_pro_erp.db'));
  for(const name of ['nasqo_pro_erp.db','nasqo_pro_erp.db-wal','nasqo_pro_erp.db-shm']){
    if(!names.includes(name))continue;
    const bytes=execFileSync('adb',['exec-out','run-as',pkg,'cat','databases/'+name],{timeout:30000,maxBuffer:128*1024*1024});
    fs.writeFileSync(dir+'/'+name,bytes);
  }
}
const modal=page.getByTestId('backup-name-modal');
async function openModal(){
  await page.getByTestId('settings-backup-modal-btn').click();
  await expect(modal).toBeVisible();
}
const timestamp=()=>page.evaluate(()=>localStorage.getItem('nasqo-last-backup-at'));
async function preserved(before:unknown){assert.deepEqual(projection(await snapshot(page)),before);}
async function newFile(before:string[],kind:string){
  let files:string[]=[];
  await expect.poll(async()=>{files=(await listBackups()).filter(x=>!before.includes(x));return files.length;},{timeout:45000}).toBe(1);
  const path=files[0];
  assert.match(path,/^\/sdcard\/(?:Download|Documents)\/[^ \r\n]+\.back$/);
  const bytes=execFileSync('adb',['exec-out','cat',path],{timeout:30000,maxBuffer:128*1024*1024});
  assert.ok(bytes.length>0);
  fs.writeFileSync(out+'/'+kind+'.back',bytes);
  records.push({kind,path,bytes:bytes.length,sha256:hash(bytes)});
  return bytes;
}
function archive(bytes:Buffer){
  const root=JSON.parse(bytes.toString('utf8'));assert.equal(root.format,'nasqo-android-backup-v1');
  assert.equal(hash(root.payload),root.sha256);
  const payload=JSON.parse(root.payload);assert.equal(payload.schemaVersion,11);
  assert.ok(Object.keys(payload.tables).length>15);
  assert.equal(payload.tables.ledger_entries.length,2);
  assert.equal(payload.tables.inventory_items.length,2);
  return payload.tables;
}
function decrypt(bytes:Buffer,k:Buffer){
  const header=Buffer.from('NASQO-DRIVE-BACKUP-V1');assert.ok(bytes.subarray(0,header.length).equals(header));
  const i=header.length,dec=createDecipheriv('aes-256-gcm',k,bytes.subarray(i,i+12));
  dec.setAAD(header);dec.setAuthTag(bytes.subarray(i+12,i+28));
  return Buffer.concat([dec.update(bytes.subarray(i+28)),dec.final()]);
}
try{
  await page.waitForURL(/appassets\.androidplatform\.net/);
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات');
  await page.getByTestId('home-nav-profile').click();
  await page.getByTestId('settings-tab-database').click();
  await expect(page.getByTestId('settings-tab-database')).toHaveAttribute('aria-selected','true');
  const before=projection(await snapshot(page));assert.equal((before.ledger as any[]).length,2);
  assert.equal((before.inventory as any[]).length,2);
  const stamp=await timestamp(),files=await listBackups();captureDb('before');
  phase='cancel-ordinary-provider';await openModal();
  await modal.getByTestId('backup-save-local-btn').click();await picker();adb('shell','input','keyevent','4');
  await expect(modal.getByTestId('backup-save-notice')).toContainText('أُلغي الحفظ');
  assert.equal(await timestamp(),stamp);assert.deepEqual(await listBackups(),files);await preserved(before);
  records.push({kind:phase,actualProviderCancelled:true});
  phase='cancel-protected-choice';await modal.getByTestId('backup-save-protection-btn').click();
  await nativeNode(label('حفظ نسخة مشفّرة'));await tapNode(label('إلغاء'));
  await expect(modal.getByTestId('backup-save-notice')).toContainText('أُلغي الحفظ');
  assert.equal(await timestamp(),stamp);assert.deepEqual(await listBackups(),files);await preserved(before);
  records.push({kind:phase,cancelled:true});
  phase='ordinary-real-save';await modal.getByTestId('backup-save-local-btn').click();await savePicker();
  await tapNode(label('موافق'));await expect(modal).toBeHidden();
  assert.ok(await timestamp());assert.notEqual(await timestamp(),stamp);
  const plain=await newFile(files,'ordinary');const ordinaryTables=archive(plain);await preserved(before);
  phase='protected-real-save';const afterPlain=await listBackups();await openModal();
  await modal.getByTestId('backup-save-protection-btn').click();await tapNode(label('حفظ نسخة مشفّرة'));
  await tapNode(x=>/EditText$/.test(x.class||''));
  adb('shell','input','text',key.toString('base64url')+'=');
  await tapNode(label('متابعة'));await savePicker();await tapNode(label('موافق'));
  await expect(modal).toBeHidden();
  const encrypted=await newFile(afterPlain,'protected');
  const decoded=decrypt(encrypted,key);assert.deepEqual(archive(decoded),ordinaryTables);
  assert.throws(()=>decrypt(encrypted,Buffer.alloc(32,255)));
  const changed=Buffer.from(encrypted);changed[changed.length-1]^=1;assert.throws(()=>decrypt(changed,key));
  await preserved(before);captureDb('after');
  assert.deepEqual(errors,[]);fs.writeFileSync(out+'/result.json',JSON.stringify({sourceSha:product,qaSha:qa,ownerArtifactId:16755165499,ownerArtifactZipSha256:'f35674310c5030ff5761f2ebf05ef76225f437253e1a880e16e0619419c5ee18',apkSha256:manifest,sdk,platform:'ACTUAL_INSTALLED_ANDROID_DOCUMENT_PROVIDER',status:'PASS',cases:4,ordinaryChecksum:true,protectedAuthenticated:true,wrongKeyRejected:true,tamperRejected:true,allExportedTablesEqual:true,financialProjectionEqual:true,records,errors},null,2));
}catch(error){
  fs.writeFileSync(out+'/failure.json',JSON.stringify({sourceSha:product,qaSha:qa,ownerArtifactId:16755165499,ownerArtifactZipSha256:'f35674310c5030ff5761f2ebf05ef76225f437253e1a880e16e0619419c5ee18',apkSha256:manifest,sdk,phase,status:'FAIL',message:String(error),records,errors},null,2));
  // Only synthetic UI: do not capture the recovery-key field or its screen.
  if(phase!=='protected-real-save'){try{fs.writeFileSync(out+'/failure-window.xml',xml());}catch{}}
  throw error;
}finally{await device.close();}
