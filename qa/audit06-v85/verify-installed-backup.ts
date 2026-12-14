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
let [device]=await _android.devices({omitDriverInstall:true});assert(device);
let page=await (await device.webView({pkg},{timeout:60000})).page();page.setDefaultTimeout(30000);
const records:Record<string,any>[]=[];const passedCases:string[]=[];let phase='start',keyDialogOpen=false;
const deviceApk=adb('shell','pm','path',pkg).split('\n').find(x=>x.endsWith('/base.apk'))?.slice(8);
assert.ok(deviceApk?.startsWith('/data/app/'),'Actual installed package path');
assert.equal(adb('shell','sha256sum',deviceApk!).split(/\s+/)[0],manifest,'Installed APK binary identity');
fs.writeFileSync(out+'/installed-apk.json',JSON.stringify({package:pkg,path:deviceApk,sha256:manifest}));
const dimensions=[...adb('shell','wm','size').matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/g)].pop();
assert.ok(dimensions,'Measured emulator display dimensions');
const screenWidth=Number(dimensions[1]),screenHeight=Number(dimensions[2]);
const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
function xml(){adb('shell','uiautomator','dump','/sdcard/v85-window.xml');return adb('shell','cat','/sdcard/v85-window.xml');}
function nodes(raw:string){
  return [...raw.matchAll(/<node\b([^>]*?)>/g)].map(m=>Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a=>[a[1],a[2]])));
}
function visible(x:Record<string,string>){
  const b=x.bounds?.match(/-?\d+/g)?.map(Number);
  return x.enabled!=='false'&&b?.length===4&&b[2]>b[0]&&b[3]>b[1]
    &&b[0]>=0&&b[1]>=0&&b[2]<=screenWidth&&b[3]<=screenHeight;
}
async function nativeNode(predicate:(x:Record<string,string>)=>boolean){
  let result:Record<string,string>|undefined;
  await expect.poll(()=>{try{result=nodes(xml()).find(x=>predicate(x)&&visible(x));return Boolean(result);}catch{return false;}},{timeout:45000}).toBe(true);
  assert(result);return result;
}
async function tapNode(predicate:(x:Record<string,string>)=>boolean){
  const n=await nativeNode(predicate);const b=n.bounds.match(/\d+/g)?.map(Number);assert.equal(b?.length,4);
  adb('shell','input','tap',String(Math.round((b![0]+b![2])/2)),String(Math.round((b![1]+b![3])/2)));
}
const label=(s:string)=>(x:Record<string,string>)=>x.text===s||x['content-desc']===s;
function providerVisible(){
  return nodes(xml()).some(x=>/^(com\.google\.android\.documentsui|com\.android\.documentsui)$/.test(x.package||'')&&visible(x));
}
async function picker(){
  // Android versions do not expose focus in the same dumpsys subsection.
  // Require the real visible system DocumentsUI hierarchy, never an app mock.
  await expect.poll(()=>{try{return providerVisible();}catch{return false;}},{timeout:45000}).toBe(true);
  fs.writeFileSync(out+'/'+phase+'-provider.xml',xml());
}
async function hideNativeKeyboard(){
  const input=adb('shell','dumpsys','input_method');
  if(/(?:mInputShown|mIsInputViewShown|mInputViewShown)\s*=\s*true/.test(input)){
    adb('shell','input','keyevent','4');
  }
}
async function cancelPicker(){
  await picker();
  await hideNativeKeyboard();
  if(providerVisible())adb('shell','input','keyevent','4');
  await expect.poll(()=>{try{return providerVisible();}catch{return false;}},{timeout:30000}).toBe(false);
}
async function listBackups(){
  const raw=adb('shell',"find /sdcard/Download /sdcard/Documents -type f -name '*.back' 2>/dev/null || true");
  return raw?raw.split('\n').filter(Boolean).sort():[];
}
async function savePicker(){
  await picker();
  await hideNativeKeyboard();
  const save=(x:Record<string,string>)=>/^(com\.google\.android\.documentsui|com\.android\.documentsui)$/.test(x.package||'')
    &&(/(:id\/action_menu_save|:id\/button_save)$/.test(x['resource-id']||'')||x.text==='Save'||x.text==='SAVE'||x.text==='حفظ')
    &&x.enabled==='true'&&x.clickable==='true';
  let raw=xml();
  if(nodes(raw).some(x=>save(x)&&visible(x))){await tapNode(save);return;}
  // API30 reports zero accessibility bounds for the visibly rendered SAVE.
  // Keyboard focus activates the observed native control without coordinates.
  assert.equal(sdk,'30','Unexpected provider geometry');
  assert.equal(nodes(raw).filter(save).length,1,'Unique enabled native SAVE');
  for(let step=0;step<16;step++){
    assert.ok(nodes(raw).some(x=>/documentsui$/.test(x.package||'')&&visible(x)),'Live document provider');
    if(nodes(raw).some(x=>save(x)&&x.focused==='true')){
      fs.writeFileSync(out+'/'+phase+'-save-keyboard-focus.xml',raw);
      adb('shell','input','keyevent','66');return;
    }
    adb('shell','input','keyevent','61');raw=xml();
  }
  throw new Error('Native SAVE never acquired keyboard focus');
}
async function selectBackup(path:string){
  await picker();
  const name=path.split('/').pop();assert.ok(name);
  // Files saved by ACTION_CREATE_DOCUMENT are registered in Downloads.
  // Open the observed Downloads root if the provider starts in Recent.
  if(!nodes(xml()).some(x=>x.text===name&&visible(x))){
    await tapNode(x=>/Show roots|إظهار الجذور/.test(x['content-desc']||''));
    await tapNode(x=>/^(Downloads|التنزيلات)$/.test(x.text||'')&&visible(x));
  }
  await tapNode(x=>x.text===name&&/documentsui$/.test(x.package||''));
}
async function enterRecoveryKey(value:Buffer){
  keyDialogOpen=true;
  await nativeNode(label('مفتاح استرداد النسخة'));
  await tapNode(x=>/EditText$/.test(x.class||''));
  const field=(x:Record<string,string>)=>x.package===pkg&&/EditText$/.test(x.class||'')&&x.focused==='true';
  const initial=await nativeNode(field);assert.equal(initial.text,'','Empty recovery-key field');
  const encoded=value.toString('base64url')+'=';assert.equal(encoded.length,44);
  const started=Date.now();
  // A burst of adb key events was observed to drop characters in Flutter.
  // Deliver each native input separately and verify all masked characters.
  for(const character of encoded)adb('shell','input','text',character);
  const entered=await nativeNode(x=>field(x)&&x.text.length===encoded.length);
  assert.equal(entered.password,'true','Recovery key stays masked');
  fs.writeFileSync(out+'/'+phase+'-key-input.json',JSON.stringify({characters:entered.text.length,masked:true,elapsedMs:Date.now()-started}));
  await hideNativeKeyboard();
  await tapNode(label('متابعة'));
  await expect.poll(()=>nodes(xml()).some(x=>label('مفتاح استرداد النسخة')(x)&&visible(x)),{timeout:15000}).toBe(false);
  keyDialogOpen=false;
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
  const digests:Record<string,string>={};
  // Capture only while the app is idle. Verify each device file before and
  // after transfer; the independent SQLite oracle includes every table.
  for(const name of ['nasqo_pro_erp.db','nasqo_pro_erp.db-wal','nasqo_pro_erp.db-shm']){
    if(!names.includes(name))continue;
    const remote=()=>adb('shell','run-as',pkg,'sha256sum','databases/'+name).split(/\s+/)[0];
    const prior=remote();
    const bytes=execFileSync('adb',['exec-out','run-as',pkg,'cat','databases/'+name],{timeout:30000,maxBuffer:128*1024*1024});
    assert.equal(hash(bytes),prior,'Database transfer identity '+label+'/'+name);
    assert.equal(remote(),prior,'Database changed during capture '+label+'/'+name);
    fs.writeFileSync(dir+'/'+name,bytes);digests[name]=prior;
  }
  fs.writeFileSync(dir+'/device-sha256.json',JSON.stringify(digests,null,2));
}
const modal=page.getByTestId('backup-name-modal');
async function openModal(){
  await page.getByTestId('settings-backup-modal-btn').click();
  await expect(modal).toBeVisible();
}
const timestamp=()=>page.evaluate(()=>localStorage.getItem('nasqo-last-backup-at'));
async function preserved(before:unknown){
  const actual=projection(await snapshot(page));
  fs.writeFileSync(out+'/projection-'+phase+'.json',JSON.stringify(actual,null,2));
  assert.deepEqual(actual,before,'Exact financial projection '+phase);
}
function passCase(){
  assert.ok(!passedCases.includes(phase));passedCases.push(phase);
  fs.writeFileSync(out+'/case-progress.json',JSON.stringify({sourceSha:product,qaSha:qa,passedCases,records},null,2));
}
function savedPath(kind:string){
  const result=records.find(x=>x.kind===kind&&x.path);assert.ok(result);return result.path as string;
}
async function freshRestore(kind:'ordinary'|'protected',before:unknown){
  const path=savedPath(kind);
  assert.equal(process.env.AUDIT06_FRESH_INSTALL,'true','Only workflow-created disposable installation may be reset');
  assert.equal(fs.readFileSync('qa-evidence/v85/fresh-install.txt','utf8').trim(),
    'Package absent before this isolated job; all application data are synthetic test data.');
  const home=JSON.parse(fs.readFileSync('home-android-evidence/result.json','utf8'));
  assert.equal(home.passed,true);assert.equal(home.productionDataTouched,false);assert.equal(home.records,2);
  assert.match(adb('get-serialno'),/^emulator-/);
  assert.equal(adb('shell','sha256sum',deviceApk!).split(/\s+/)[0],manifest);
  await device.close();adb('shell','am','force-stop',pkg);
  // The workflow proved this package absent before installation. All data
  // here were created by the unchanged synthetic Home fixture in this job.
  // Preserve source evidence first; never use this reset for upgrade testing.
  assert.equal(adb('shell','pm','clear',pkg),'Success');
  adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
  [device]=await _android.devices({omitDriverInstall:true});assert(device);
  page=await (await device.webView({pkg},{timeout:60000})).page();page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.waitForURL(/appassets\.androidplatform\.net/);
  const setup=page.getByTestId('business-setup-modal');await expect(setup).toBeVisible({timeout:60000});
  const empty=projection(await snapshot(page));
  assert.deepEqual(empty.ledger,[]);assert.deepEqual(empty.inventory,[]);
  fs.writeFileSync(out+'/projection-empty-'+kind+'.json',JSON.stringify(empty,null,2));
  captureDb('empty-'+kind);
  phase='restore-'+kind;
  await setup.getByRole('button',{name:'استيراد نسخة احتياطية',exact:true}).click();
  await selectBackup(path);
  if(kind==='protected')await enterRecoveryKey(key);
  await nativeNode(label('استعادة قاعدة بيانات NASQO Android'));
  // A genuinely fresh workspace requires no replacement/safety-export prompt.
  await tapNode(label('استعادة'));
  await nativeNode(label('تمت استعادة النسخة المحلية بنجاح.'));
  captureDb(phase+'-committed');
  const reloaded=page.waitForEvent('domcontentloaded',{timeout:60000});
  await tapNode(label('موافق'));await reloaded;
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:60000});
  await expect(setup).toBeHidden();
  await preserved(before);captureDb(phase);passCase();
  await device.close();adb('shell','am','force-stop',pkg);adb('shell','am','start','-W','-n',pkg+'/.MainActivity');
  [device]=await _android.devices({omitDriverInstall:true});assert(device);
  page=await (await device.webView({pkg},{timeout:60000})).page();page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:60000});
  phase='restart-'+kind;await preserved(before);captureDb(phase);passCase();
}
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
  fs.writeFileSync(out+'/projection-before.json',JSON.stringify(before,null,2));
  const stamp=await timestamp(),files=await listBackups();captureDb('before');
  phase='cancel-ordinary-provider';await openModal();
  await modal.getByTestId('backup-save-local-btn').click();await cancelPicker();
  await expect(modal.getByTestId('backup-save-notice')).toContainText('أُلغي الحفظ');
  assert.equal(await timestamp(),stamp);assert.deepEqual(await listBackups(),files);await preserved(before);
  captureDb(phase);records.push({kind:phase,actualProviderCancelled:true});passCase();
  phase='cancel-protected-choice';await modal.getByTestId('backup-save-protection-btn').click();
  await nativeNode(label('حفظ نسخة مشفّرة'));await tapNode(label('إلغاء'));
  await expect(modal.getByTestId('backup-save-notice')).toContainText('أُلغي الحفظ');
  assert.equal(await timestamp(),stamp);assert.deepEqual(await listBackups(),files);await preserved(before);
  captureDb(phase);records.push({kind:phase,cancelled:true});passCase();
  phase='ordinary-real-save';await modal.getByTestId('backup-save-local-btn').click();await savePicker();
  await tapNode(label('موافق'));await expect(modal).toBeHidden();
  assert.ok(await timestamp());assert.notEqual(await timestamp(),stamp);
  const plain=await newFile(files,'ordinary');const ordinaryTables=archive(plain);await preserved(before);captureDb(phase);passCase();
  phase='protected-real-save';const afterPlain=await listBackups();await openModal();
  await modal.getByTestId('backup-save-protection-btn').click();await tapNode(label('حفظ نسخة مشفّرة'));
  await enterRecoveryKey(key);await savePicker();await tapNode(label('موافق'));
  await expect(modal).toBeHidden();
  const encrypted=await newFile(afterPlain,'protected');
  const decoded=decrypt(encrypted,key);assert.deepEqual(archive(decoded),ordinaryTables);
  assert.throws(()=>decrypt(encrypted,Buffer.alloc(32,255)));
  const changed=Buffer.from(encrypted);changed[changed.length-1]^=1;assert.throws(()=>decrypt(changed,key));
  await preserved(before);captureDb('after');passCase();
  fs.writeFileSync(out+'/export-result.json',JSON.stringify({sourceSha:product,qaSha:qa,status:'PASS',passedCases:[...passedCases],records},null,2));
  const encryptedPath=savedPath('protected'),savedStamp=await timestamp(),savedFiles=await listBackups();
  phase='cancel-restore-provider';
  await page.getByTestId('settings-restore-backup-btn').click();await cancelPicker();
  assert.equal(await timestamp(),savedStamp);assert.deepEqual(await listBackups(),savedFiles);
  await preserved(before);captureDb(phase);passCase();
  phase='reject-wrong-key';
  await page.getByTestId('settings-restore-backup-btn').click();await selectBackup(encryptedPath);
  await enterRecoveryKey(Buffer.alloc(32,255));
  await nativeNode(label('رُفضت النسخة دون تعديل البيانات. مفتاح الاسترداد غير صحيح أو الملف تالف.'));
  await tapNode(label('موافق'));
  assert.equal(await timestamp(),savedStamp);await preserved(before);captureDb(phase);passCase();
  phase='reject-tampered';
  fs.writeFileSync(out+'/tampered.back',changed);
  adb('push',out+'/tampered.back',encryptedPath);
  assert.equal(adb('shell','sha256sum',encryptedPath).split(/\s+/)[0],hash(changed));
  await page.getByTestId('settings-restore-backup-btn').click();await selectBackup(encryptedPath);
  await enterRecoveryKey(key);
  await nativeNode(label('رُفضت النسخة دون تعديل البيانات. مفتاح الاسترداد غير صحيح أو الملف تالف.'));
  await tapNode(label('موافق'));
  assert.equal(await timestamp(),savedStamp);await preserved(before);captureDb(phase);passCase();
  adb('push',out+'/protected.back',encryptedPath);
  assert.equal(adb('shell','sha256sum',encryptedPath).split(/\s+/)[0],hash(encrypted));
  assert.deepEqual(await listBackups(),savedFiles);
  await freshRestore('ordinary',before);
  await freshRestore('protected',before);
  assert.deepEqual(errors,[]);fs.writeFileSync(out+'/result.json',JSON.stringify({sourceSha:product,qaSha:qa,ownerArtifactId:16755165499,ownerArtifactZipSha256:'f35674310c5030ff5761f2ebf05ef76225f437253e1a880e16e0619419c5ee18',apkSha256:manifest,sdk,platform:'ACTUAL_INSTALLED_ANDROID_DOCUMENT_PROVIDER',status:'PASS',cases:passedCases.length,passedCases,isolatedRestore:true,nativeWrongKeyRejected:true,nativeTamperRejected:true,ordinaryChecksum:true,protectedAuthenticated:true,wrongKeyRejected:true,tamperRejected:true,allExportedTablesEqual:true,financialProjectionEqual:true,records,errors},null,2));
}catch(error){
  fs.writeFileSync(out+'/failure.json',JSON.stringify({sourceSha:product,qaSha:qa,ownerArtifactId:16755165499,ownerArtifactZipSha256:'f35674310c5030ff5761f2ebf05ef76225f437253e1a880e16e0619419c5ee18',apkSha256:manifest,sdk,phase,status:'FAIL',message:String(error),passedCases,records,errors},null,2));
  // Only synthetic UI: do not capture the recovery-key field or its screen.
  if(!keyDialogOpen){try{
    fs.writeFileSync(out+'/failure-window.xml',xml());
    fs.writeFileSync(out+'/failure-screen.png',execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:16*1024*1024}));
  }catch{}}
  fs.writeFileSync(out+'/failure-focus.txt',adb('shell','dumpsys','window','windows'));
  throw error;
}finally{await device.close();}
