import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, createDecipheriv } from 'node:crypto';
import { _android, expect, type Page } from '@playwright/test';

const product='949ce3c19426fdb96725fb1cb8785ffc828169c1';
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
assert.match(manifest,/^[0-9a-f]{64}$/,'APK receipt SHA256');
const ownerArtifactId=Number(process.env.OWNER_ARTIFACT_ID);
assert.ok(Number.isSafeInteger(ownerArtifactId)&&ownerArtifactId>0,'Exact producer artifact ID');
const ownerArtifactZipSha256=(process.env.OWNER_ARTIFACT_DIGEST??'').replace(/^sha256:/,'');
assert.match(ownerArtifactZipSha256,/^[0-9a-f]{64}$/);
const ownerArtifact=JSON.parse(fs.readFileSync('qa-evidence/v85/owner-artifact.json','utf8'));
assert.equal(ownerArtifact.id,ownerArtifactId);
assert.equal(ownerArtifact.digest,'sha256:'+ownerArtifactZipSha256);
const producerQa=process.env.OWNER_PRODUCER_QA_SHA;
assert.match(producerQa??'',/^[0-9a-f]{40}$/,'Producer QA identity');
assert.equal(ownerArtifact.workflow_run.head_sha,producerQa);
assert.equal(ownerArtifact.workflow_run.id,Number(process.env.OWNER_PRODUCER_RUN_ID));
assert.equal(fs.readFileSync('candidate/qa.sha','utf8').trim(),producerQa);
assert.equal(fs.readFileSync('qa-evidence/v85/producer-qa.sha','utf8').trim(),producerQa);
assert.equal(fs.readFileSync('candidate/producer-workflow.blob','utf8').trim(),
  execFileSync('git',['rev-parse',producerQa+':.github/workflows/audit06-cr-bkp-001-debug.yml'],{encoding:'utf8'}).trim());
if(producerQa!==qa){
  assert.equal(producerQa,'30e67e690fc60c109eea37b6770a581d9a1afdbc');
  assert.equal(process.env.OWNER_PRODUCER_RUN_ID,'49333469892');
  assert.equal(process.env.OWNER_PRODUCER_RUN_ATTEMPT,'1');
  assert.equal(ownerArtifactId,16779067998);
  assert.equal(ownerArtifactZipSha256,'42f7a2f166adc9ac74c8d1cb96daf6a1c3c6e44cc07ed7cbab8179ff805ea1cf');
  assert.equal(manifest,'47d20b1ac66e601b92d5b953294b292abf2145fa5455d412b84acd0f3fb1719a');
}
assert.equal(fs.readFileSync('candidate/source-tree.sha','utf8').trim(),'6807070ba2f9ed32a5821841eb3f9bd95c6e0abd');
assert.equal(fs.readFileSync('candidate/producer-run.id','utf8').trim(),process.env.OWNER_PRODUCER_RUN_ID);
assert.equal(fs.readFileSync('candidate/producer-attempt.id','utf8').trim(),process.env.OWNER_PRODUCER_RUN_ATTEMPT);
assert.equal(process.env.OWNER_APK_SHA256,manifest,'Workflow APK digest');
assert.equal(hash(fs.readFileSync('candidate/app-debug.apk')),manifest);
const key=Buffer.from(Array.from({length:32},(_,i)=>i)); // public synthetic test vector, never a user key
function stopNativeInputDriver(){
  // Stop only the disposable Playwright input helper, never the tested app.
  adb('shell','am','force-stop','com.microsoft.playwright.androiddriver');
  assert.equal(adb('shell','pidof com.microsoft.playwright.androiddriver || true'),'','Native input driver released');
}
let [device]=await _android.devices();assert(device);
// Install/warm the native input helper while the application is idle. A second
// UiAutomation owner cannot coexist with standalone uiautomator dump.
await device.wait({pkg},{timeout:30000});
try{await device.close();}finally{stopNativeInputDriver();}
[device]=await _android.devices({omitDriverInstall:true});assert(device);
let page=await (await device.webView({pkg},{timeout:60000})).page();page.setDefaultTimeout(30000);
const records:Record<string,any>[]=[];const restoreTimings:Record<string,any>[]=[];const passedCases:string[]=[];let phase='start',keyDialogOpen=false,restoreAckRecoveryEndpointVerified=false;
const deviceApk=adb('shell','pm','path',pkg).split('\n').find(x=>x.endsWith('/base.apk'))?.slice(8);
assert.ok(deviceApk?.startsWith('/data/app/'),'Actual installed package path');
assert.equal(adb('shell','sha256sum',deviceApk!).split(/\s+/)[0],manifest,'Installed APK binary identity');
fs.writeFileSync(out+'/installed-apk.json',JSON.stringify({package:pkg,path:deviceApk,sha256:manifest}));
const dimensions=[...adb('shell','wm','size').matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/g)].pop();
assert.ok(dimensions,'Measured emulator display dimensions');
const screenWidth=Number(dimensions[1]),screenHeight=Number(dimensions[2]);
const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
function xml(){
  adb('shell','rm','-f','/sdcard/v85-window.xml');
  assert.match(adb('shell','uiautomator','dump','/sdcard/v85-window.xml'),/dumped to:.*v85-window\.xml/,'Fresh native hierarchy');
  return adb('shell','cat','/sdcard/v85-window.xml');
}
function nodes(raw:string){
  return [...raw.matchAll(/<node\b([^>]*?)>/g)].map(m=>Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a=>[a[1],a[2]])));
}
function visible(x:Record<string,string>){
  const b=x.bounds?.match(/-?\d+/g)?.map(Number);
  return x.enabled==='true'&&b?.length===4&&b[2]>b[0]&&b[3]>b[1]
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
const ordinarySaveMessage='تم تصدير الملف. النسخة غير مشفرة ويمكن لأي شخص يمتلك الملف قراءتها؛ احتفظ بها في مكان آمن.';
const ordinarySaveConfirmation=(x:Record<string,string>)=>x.package===pkg&&
  [x.text,x['content-desc']].some(value=>value===ordinarySaveMessage);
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
  // InputMethodManager may retain mInputShown after its surface disappeared.
  // BACK is allowed only for an actually displayed IME window.
  const windows=adb('shell','dumpsys','window','windows').split(/(?=  Window #)/);
  const shown=windows.some(x=>/Window\{[^\n]*\bInputMethod\}/.test(x)
    &&/mViewVisibility=0x0\b/.test(x)&&/mHasSurface=true/.test(x)&&/isReadyForDisplay\(\)=true/.test(x));
  if(shown)adb('shell','input','keyevent','4');
}
async function cancelPicker(){
  await picker();
  await hideNativeKeyboard();
  if(providerVisible())adb('shell','input','keyevent','4');
  await expect.poll(()=>{try{return !providerVisible();}catch{return false;}},{timeout:30000}).toBe(true);
}
async function listBackups(){
  const raw=adb('shell',"find /sdcard/Download /sdcard/Documents -type f -name '*.back' 2>/dev/null || true");
  return raw?raw.split('\n').filter(Boolean).sort():[];
}
const providerSaveOcr=String.raw`import pathlib,sys,json,hashlib,subprocess,collections
from PIL import Image
image_path=pathlib.Path(sys.argv[1]);prefix=pathlib.Path(sys.argv[2])
im=Image.open(image_path).convert('RGB');width,height=im.size
assert (width,height)==(int(sys.argv[3]),int(sys.argv[4])),'Screenshot/display size mismatch'
pixels=im.load()
blue=set()
for y in range(height*2//3,height):
    for x in range(width//2,width):
        r,g,b=pixels[x,y]
        if b>r+40 and g>r+20 and b>g+25:blue.add((x,y))
candidates=[]
while blue:
    seed=blue.pop();queue=collections.deque([seed]);component=[seed]
    while queue:
        x,y=queue.popleft()
        for pt in ((x-1,y),(x+1,y),(x,y-1),(x,y+1)):
            if pt in blue:blue.remove(pt);queue.append(pt);component.append(pt)
    left=min(p[0] for p in component);right=max(p[0] for p in component)+1
    top=min(p[1] for p in component);bottom=max(p[1] for p in component)+1
    w,h=right-left,bottom-top
    if w<100 or h<40 or len(component)<w*h*.35:continue
    crop=im.crop((left+3,top+3,right-3,bottom-3))
    threshold=Image.new('L',crop.size)
    threshold.putdata([0 if min(rgb)>220 else 255 for rgb in crop.getdata()])
    crop_path=pathlib.Path(str(prefix)+'-'+str(len(candidates))+'-label.png')
    threshold.save(crop_path)
    tsv=subprocess.check_output(['tesseract',str(crop_path),'stdout','--psm','7','-l','eng','tsv'],text=True,stderr=subprocess.DEVNULL)
    pathlib.Path(str(crop_path)+'.tsv').write_text(tsv)
    words=[row.split('\t') for row in tsv.splitlines()[1:] if len(row.split('\t'))>=12 and row.split('\t')[11].strip()]
    if len(words)!=1 or words[0][11].strip()!='SAVE' or float(words[0][10])<85:continue
    candidates.append({'bounds':[left,top,right,bottom],'label':'SAVE','confidence':float(words[0][10])})
assert len(candidates)==1,{'uniqueVisibleSaveCandidates':len(candidates)}
result={'method':'native-enabled-control-plus-live-screenshot-ocr','screenshotSha256':hashlib.sha256(image_path.read_bytes()).hexdigest(),'screen':[width,height],**candidates[0]}
pathlib.Path(str(prefix)+'.json').write_text(json.dumps(result,indent=2));print(json.dumps(result))
`;
async function savePicker(){
  await picker();
  // Do not send BACK here: a stale IME flag canceled the actual API36 picker.
  const save=(x:Record<string,string>)=>/^(com\.google\.android\.documentsui|com\.android\.documentsui)$/.test(x.package||'')
    &&(/(:id\/action_menu_save|:id\/button_save)$/.test(x['resource-id']||'')||x.text==='Save'||x.text==='SAVE'||x.text==='حفظ')
    &&x.enabled==='true'&&x.clickable==='true';
  let raw='';
  await expect.poll(()=>{try{raw=xml();return nodes(raw).filter(save).length;}catch{return -1;}},{timeout:45000}).toBe(1);
  assert.equal(nodes(raw).filter(save).length,1,'Unique enabled native SAVE');
  if(nodes(raw).some(x=>save(x)&&visible(x))){
    await tapNode(save);
    await expect.poll(()=>{try{return !providerVisible();}catch{return false;}},{timeout:45000}).toBe(true);return;
  }
  // Either supported SDK may expose unusable accessibility geometry.
  // Require the live native control plus independently measured visible target.
  assert.ok(providerVisible(),'Live document provider');
  assert.equal(nodes(raw).filter(save).length,1,'Unique enabled native SAVE');
  const prefix=out+'/'+phase+'-visual-save',screen=prefix+'.png';
  fs.writeFileSync(prefix+'-native.xml',raw);
  fs.writeFileSync(screen,execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:16*1024*1024}));
  const target=JSON.parse(execFileSync('python3',['-c',providerSaveOcr,screen,prefix,String(screenWidth),String(screenHeight)],{encoding:'utf8',timeout:10000}));
  assert.equal(target.screenshotSha256,hash(fs.readFileSync(screen)));
  assert.equal(target.label,'SAVE');assert.ok(target.confidence>=85);
  assert.deepEqual(target.screen,[screenWidth,screenHeight]);
  const [left,top,right,bottom]=target.bounds as number[];
  assert.ok(left>=0&&top>=0&&right>left&&bottom>top&&right<=screenWidth&&bottom<=screenHeight);
  assert.ok(providerVisible(),'Provider still visible before measured tap');
  adb('shell','input','tap',String(Math.round((left+right)/2)),String(Math.round((top+bottom)/2)));
  await expect.poll(()=>{try{return !providerVisible();}catch{return false;}},{timeout:45000}).toBe(true);
}
async function reconnectWebView(){
  page=await (await device.webView({pkg},{timeout:60000})).page();
  page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
}
async function nativeFingerTap(tapX:number,tapY:number){
  // Android 11 DocumentsUI GridDocumentHolder ignores adb input tap (TOOL_TYPE_UNKNOWN).
  // Inject a real TOOL_TYPE_FINGER event via UiDevice while keeping UiAutomation exclusive.
  await device.close();
  [device]=await _android.devices({omitDriverInstall:true});assert(device);
  try{
    await device.input.tap({x:tapX,y:tapY});
  }finally{
    try{await device.close();}finally{stopNativeInputDriver();}
    [device]=await _android.devices({omitDriverInstall:true});assert(device);
  }
}
async function selectBackup(path:string){
  await picker();
  const name=path.split('/').pop();assert.ok(name);
  const filePred=(x:Record<string,string>)=>x.text===name&&/documentsui$/.test(x.package||'');
  // Files saved by ACTION_CREATE_DOCUMENT are registered in Downloads.
  // Open the observed Downloads root if the provider starts in Recent.
  if(!nodes(xml()).some(x=>filePred(x)&&visible(x))){
    await tapNode(x=>/Show roots|إظهار الجذور/.test(x['content-desc']||''));
    await tapNode(x=>/^(Downloads|التنزيلات)$/.test(x.text||'')&&visible(x));
  }
  for(let attempt=0;attempt<3;attempt++){
    if(!providerVisible()){
      await reconnectWebView();
      return;
    }
    const confirmPred=(x:Record<string,string>)=>/documentsui$/.test(x.package||'')&&/^(SELECT|OPEN|تحديد|فتح)$/i.test((x.text||x['content-desc']||'').trim());
    const currentNodes=nodes(xml());
    const confirmBtn=currentNodes.find(x=>confirmPred(x)&&visible(x));
    const targetNode=confirmBtn??await nativeNode(filePred);
    const b=targetNode.bounds.match(/\d+/g)?.map(Number);
    assert.equal(b?.length,4,'Visible DocumentsUI target bounds');
    const tapX=Math.round((b![0]+b![2])/2),tapY=Math.round((b![1]+b![3])/2);
    assert.ok(tapX>=0&&tapX<=screenWidth&&tapY>=0&&tapY<=screenHeight,'Measured tap inside screen');
    await nativeFingerTap(tapX,tapY);
    try{
      await expect.poll(()=>{try{return !providerVisible();}catch{return false;}},{timeout:15000}).toBe(true);
      await reconnectWebView();
      return;
    }catch{}
  }
  await expect.poll(()=>{try{return !providerVisible();}catch{return false;}},{timeout:45000}).toBe(true);
  await reconnectWebView();
}
async function enterRecoveryKey(value:Buffer){
  keyDialogOpen=true;
  await nativeNode(label('مفتاح استرداد النسخة'));
  await tapNode(x=>/EditText$/.test(x.class||''));
  const field=(x:Record<string,string>)=>x.package===pkg&&/EditText$/.test(x.class||'')&&x.focused==='true';
  const initial=await nativeNode(field);assert.equal(initial.text,'','Empty recovery-key field');
  const encoded=value.toString('base64url')+'=';assert.equal(encoded.length,44);
  const started=Date.now();
  // Native UiObject2.setText fills the actual Android field. Keep its
  // UiAutomation session exclusive and stop it before fresh XML capture.
  await device.close();
  [device]=await _android.devices({omitDriverInstall:true});assert(device);
  try{
    await device.fill({pkg,clazz:'android.widget.EditText',enabled:true,focused:true},encoded,{timeout:10000});
  }finally{
    try{await device.close();}finally{stopNativeInputDriver();}
    [device]=await _android.devices({omitDriverInstall:true});assert(device);
    page=await (await device.webView({pkg},{timeout:60000})).page();page.setDefaultTimeout(30000);
    page.on('pageerror',e=>errors.push(e.message));
  }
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
async function rejectedManualPrompt(p:Page){
  return p.evaluate(()=>new Promise<any>((resolve,reject)=>{
    const w=window as any,prior=w.__nasqoHybridReceive,id='cr-bkp-policy-'+Date.now();
    if(typeof prior!=='function'){reject(new Error('Missing native response receiver'));return;}
    const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error('Manual policy ACK missing'));},20000);
    w.__nasqoHybridReceive=(raw:any)=>{
      const a=typeof raw==='string'?JSON.parse(raw):raw;
      if(a.requestId===id){clearTimeout(timer);w.__nasqoHybridReceive=prior;resolve(a);return true;}
      return prior(raw);
    };
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId:id,action:'backupWorkspace',payload:{workspaceId:'local-erp-workspace',target:'local-prompt',backupName:'cr-bkp-policy'}}));
  }));
}
async function queryRestoreStatus(p:Page,requestId?:string){
  return p.evaluate((reqId)=>new Promise<any>((resolve,reject)=>{
    const w=window as any,prior=w.__nasqoHybridReceive,id='v141-status-'+Date.now()+'-'+Math.random();
    if(typeof prior!=='function'){reject(new Error('Missing native response receiver'));return;}
    const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error('Restore status ACK missing'));},20000);
    w.__nasqoHybridReceive=(raw:any)=>{
      const a=typeof raw==='string'?JSON.parse(raw):raw;
      if(a.requestId===id){clearTimeout(timer);w.__nasqoHybridReceive=prior;resolve(a);return true;}
      return prior(raw);
    };
    const payload:Record<string,unknown>={workspaceId:'local-erp-workspace',operation:'restoreStatus'};
    if(reqId)payload.requestId=reqId;
    (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId:id,action:'localToolsAction',payload}));
  }),requestId);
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
const modal=()=>page.getByTestId('backup-name-modal');
async function openModal(){
  await page.getByTestId('settings-backup-modal-btn').click();
  await expect(modal()).toBeVisible();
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
  const restoreStartedAt=Date.now();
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
  const restoreCompletedAt=Date.now();
  restoreTimings.push({phase,startedAt:restoreStartedAt,completedAt:restoreCompletedAt,elapsedMs:restoreCompletedAt-restoreStartedAt,naturalReload:true});
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:60000});
  await expect(page.getByTestId('business-setup-modal')).toBeHidden();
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
  const remoteBefore=adb('shell','sha256sum',path).split(/\s+/)[0];
  const bytes=execFileSync('adb',['exec-out','cat',path],{timeout:30000,maxBuffer:128*1024*1024});
  assert.ok(bytes.length>0);assert.equal(hash(bytes),remoteBefore,'Actual provider file read-back');
  assert.equal(adb('shell','sha256sum',path).split(/\s+/)[0],remoteBefore,'Provider file stable after read-back');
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
  await modal().getByTestId('backup-save-local-btn').click();await cancelPicker();
  await expect(modal().getByTestId('backup-save-notice')).toContainText('أُلغي الحفظ');
  assert.equal(await timestamp(),stamp);assert.deepEqual(await listBackups(),files);await preserved(before);
  captureDb(phase);records.push({kind:phase,actualProviderCancelled:true});passCase();
  phase='manual-encryption-absent';
  await expect(modal().getByTestId('backup-save-protection-btn')).toHaveCount(0);
  await expect(modal().getByTestId('backup-save-local-btn')).toHaveCount(1);
  await expect(modal().getByTestId('backup-unencrypted-notice')).toContainText('غير مشفّر ويمكن لأي شخص يمتلك الملف قراءته');
  const policyResponse=await rejectedManualPrompt(page);
  assert.equal(policyResponse.ok,false);assert.equal(policyResponse.error.code,'VALIDATION_ERROR');
  const policyNodes=nodes(xml());
  assert.ok(!policyNodes.some(x=>/documentsui$/.test(x.package||'')&&visible(x)),'Rejected local-prompt must not open provider');
  assert.ok(!policyNodes.some(x=>label('مفتاح استرداد النسخة')(x)&&visible(x)),'Rejected local-prompt must not ask for a key');
  fs.writeFileSync(out+'/manual-policy-response.json',JSON.stringify(policyResponse,null,2));
  await modal().screenshot({path:out+'/manual-ordinary-only.png'});
  assert.equal(await timestamp(),stamp);assert.deepEqual(await listBackups(),files);
  await preserved(before);captureDb(phase);passCase();
  phase='ordinary-real-save';await modal().getByTestId('backup-save-local-btn').click();await savePicker();
  const confirmation=await nativeNode(ordinarySaveConfirmation);
  fs.writeFileSync(out+'/ordinary-save-confirmation.json',JSON.stringify(confirmation,null,2));
  fs.writeFileSync(out+'/ordinary-save-confirmation.png',execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:16*1024*1024}));
  await tapNode(label('موافق'));await expect(modal()).toBeHidden();
  assert.ok(await timestamp());assert.notEqual(await timestamp(),stamp);
  const plain=await newFile(files,'ordinary');assert.ok(!plain.subarray(0,21).equals(Buffer.from('NASQO-DRIVE-BACKUP-V1')));
  assert.match(savedPath('ordinary'),/\.back$/);assert.doesNotMatch(savedPath('ordinary'),/\.encrypted\.back$/);
  const ordinaryTables=archive(plain);await preserved(before);captureDb(phase);passCase();
  fs.writeFileSync(out+'/export-result.json',JSON.stringify({sourceSha:product,qaSha:qa,status:'PASS',passedCases:[...passedCases],records},null,2));

  // Immutable legacy-format fixture produced on the host from historical synthetic evidence,
  // NOT a new encrypted manual export through the changed application.
  phase='legacy-fixture-verified';
  const legacy=fs.readFileSync('qa-evidence/cr-bkp-history/legacy.encrypted.back');
  const legacyPlain=fs.readFileSync('qa-evidence/cr-bkp-history/ordinary.back');
  const historicalProjection=JSON.parse(fs.readFileSync('qa-evidence/cr-bkp-history/projection-before.json','utf8'));
  assert.equal(hash(legacy),'7a08566e852f5663fef5497f8584c577fbf7023e8d2484db6996ee28d0309998');
  assert.equal(hash(legacyPlain),'951e904727a51cce678d43d63f4ae67e25cc6689e41e29a9bff4019597c15f1c');
  assert.deepEqual(decrypt(legacy,key),legacyPlain);archive(legacyPlain);
  assert.throws(()=>decrypt(legacy,Buffer.alloc(32,255)));
  const changed=Buffer.from(legacy);changed[changed.length-1]^=1;
  assert.throws(()=>decrypt(changed,key));
  fs.writeFileSync(out+'/tampered.back',changed);
  const encryptedPath='/sdcard/Download/cr-bkp-legacy.encrypted.back';
  const tamperedPath='/sdcard/Download/cr-bkp-tampered.encrypted.back';
  assert.ok(!(await listBackups()).includes(encryptedPath));assert.ok(!(await listBackups()).includes(tamperedPath));
  adb('push','qa-evidence/cr-bkp-history/legacy.encrypted.back',encryptedPath);
  adb('push',out+'/tampered.back',tamperedPath);
  assert.equal(adb('shell','sha256sum',encryptedPath).split(/\s+/)[0],hash(legacy));
  assert.equal(adb('shell','sha256sum',tamperedPath).split(/\s+/)[0],hash(changed));
  records.push({kind:'protected',path:encryptedPath,bytes:legacy.length,sha256:hash(legacy),historicalSyntheticFixture:true});
  const savedStamp=await timestamp(),savedFiles=await listBackups();
  assert.ok(savedFiles.includes(encryptedPath)&&savedFiles.includes(tamperedPath));
  await preserved(before);captureDb(phase);passCase();
  phase='cancel-restore-provider';
  await page.getByTestId('settings-restore-backup-btn').click();await cancelPicker();
  const statusAfterCancel=await queryRestoreStatus(page,'v141-probe-after-cancel');
  assert.equal(statusAfterCancel.ok,true);assert.equal(statusAfterCancel.data.busy,false);
  assert.ok(['idle','completed'].includes(statusAfterCancel.data.state));
  assert.equal(await timestamp(),savedStamp);assert.deepEqual(await listBackups(),savedFiles);
  await preserved(before);captureDb(phase);passCase();
  phase='reject-wrong-key';
  await page.getByTestId('settings-restore-backup-btn').click();await selectBackup(encryptedPath);
  await enterRecoveryKey(Buffer.alloc(32,255));
  await nativeNode(label('رُفضت النسخة دون تعديل البيانات. مفتاح الاسترداد غير صحيح أو الملف تالف.'));
  await tapNode(label('موافق'));
  assert.equal(await timestamp(),savedStamp);await preserved(before);captureDb(phase);passCase();
  phase='reject-tampered';
  await page.getByTestId('settings-restore-backup-btn').click();await selectBackup(tamperedPath);
  await enterRecoveryKey(key);
  await nativeNode(label('رُفضت النسخة دون تعديل البيانات. مفتاح الاسترداد غير صحيح أو الملف تالف.'));
  await tapNode(label('موافق'));
  assert.equal(await timestamp(),savedStamp);assert.deepEqual(await listBackups(),savedFiles);
  await preserved(before);captureDb(phase);passCase();
  assert.equal(adb('shell','sha256sum',encryptedPath).split(/\s+/)[0],hash(legacy));
  assert.equal(adb('shell','sha256sum',tamperedPath).split(/\s+/)[0],hash(changed));
  // Occupied destination: prove that canceling the real safety-copy provider prevents replacement.
  phase='cancel-safety-copy';
  await page.getByTestId('settings-restore-backup-btn').click();await selectBackup(encryptedPath);
  await enterRecoveryKey(key);
  await nativeNode(label('استعادة قاعدة بيانات NASQO Android'));await tapNode(label('استعادة'));
  await nativeNode(label('توجد بيانات عمل محلية'));await tapNode(label('حفظ نسخة الأمان'));
  await cancelPicker();
  await expect(page.getByTestId('settings-restore-backup-btn')).toBeVisible();
  assert.ok(!nodes(xml()).some(x=>label('تأكيد استبدال قاعدة العمل')(x)&&visible(x)),'Cancellation must not authorize replacement');
  assert.equal(await timestamp(),savedStamp);assert.deepEqual(await listBackups(),savedFiles);
  await preserved(before);captureDb(phase);passCase();

  // Retained encrypted safety copy must be written and authenticated BEFORE replacement.
  phase='safety-copy-before-confirm';
  await page.getByTestId('settings-restore-backup-btn').click();await selectBackup(encryptedPath);
  await enterRecoveryKey(key);
  await nativeNode(label('استعادة قاعدة بيانات NASQO Android'));await tapNode(label('استعادة'));
  await nativeNode(label('توجد بيانات عمل محلية'));await tapNode(label('حفظ نسخة مشفّرة'));
  await enterRecoveryKey(key);await savePicker();
  await nativeNode(label('تأكيد استبدال قاعدة العمل'));
  const safety=await newFile(savedFiles,'safety-copy');
  assert.match(savedPath('safety-copy'),/nasqo-before-restore-.*\.encrypted\.back$/);
  assert.deepEqual(archive(decrypt(safety,key)),ordinaryTables);
  await preserved(before);captureDb(phase);passCase();
  phase='occupied-restore-protected';
  const occupiedStartedAt=Date.now();
  const reloaded=page.waitForEvent('domcontentloaded',{timeout:60000});
  await tapNode(label('استبدال واستعادة'));await nativeNode(label('تمت استعادة النسخة المحلية بنجاح.'));
  captureDb(phase+'-committed');
  await tapNode(label('موافق'));await reloaded;
  const occupiedCompletedAt=Date.now();
  restoreTimings.push({phase,startedAt:occupiedStartedAt,completedAt:occupiedCompletedAt,elapsedMs:occupiedCompletedAt-occupiedStartedAt,naturalReload:true});
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:60000});
  const statusAfterOccupied=await queryRestoreStatus(page);
  assert.equal(statusAfterOccupied.ok,true);assert.equal(statusAfterOccupied.data.busy,false);assert.equal(statusAfterOccupied.data.state,'idle');
  restoreAckRecoveryEndpointVerified=true;
  await preserved(historicalProjection);captureDb(phase);passCase();
  // Both actual fresh isolated restore journeys and process restart are still required.
  await freshRestore('ordinary',before);
  await freshRestore('protected',historicalProjection);
  assert.deepEqual(errors,[]);fs.writeFileSync(out+'/result.json',JSON.stringify({sourceSha:product,qaSha:qa,ownerArtifactId,ownerArtifactZipSha256,apkSha256:manifest,sdk,platform:'ACTUAL_INSTALLED_ANDROID_DOCUMENT_PROVIDER',status:'PASS',cases:passedCases.length,passedCases,isolatedRestore:true,manualEncryptedExportAbsent:true,mandatoryEncryptedSafetyCopyVerified:true,tableComparatorSeparate:true,nativeWrongKeyRejected:true,nativeTamperRejected:true,ordinaryChecksum:true,protectedAuthenticated:true,wrongKeyRejected:true,tamperRejected:true,allExportedTablesEqual:true,financialProjectionEqual:true,restoreAckRecoveryEndpointVerified,restoreTimings,records,errors},null,2));
}catch(error){
  fs.writeFileSync(out+'/failure.json',JSON.stringify({sourceSha:product,qaSha:qa,ownerArtifactId,ownerArtifactZipSha256,apkSha256:manifest,sdk,phase,status:'FAIL',message:String(error),passedCases,records,errors},null,2));
  // Only synthetic UI: do not capture the recovery-key field or its screen.
  if(!keyDialogOpen){try{
    fs.writeFileSync(out+'/failure-window.xml',xml());
    fs.writeFileSync(out+'/failure-screen.png',execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:16*1024*1024}));
  }catch{}}
  fs.writeFileSync(out+'/failure-focus.txt',adb('shell','dumpsys','window','windows'));
  throw error;
}finally{await device.close();}
