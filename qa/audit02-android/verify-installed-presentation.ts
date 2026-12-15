/** Runs only after the repository's existing home acceptance on a fresh CI emulator. */
import { _android, expect, type Page } from '@playwright/test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
assert.equal(process.env.GITHUB_ACTIONS,'true','No personal devices');
assert.equal(process.env.AUDIT02_SYNTHETIC_DEVICE,'true','Explicit fresh synthetic CI only');
const pkg='com.indexesstore.nasqo_pro_erp',out='qa-evidence/audit02-installed';
mkdirSync(out,{recursive:true});
const adb=(...args:string[])=>execFileSync('adb',args,{timeout:30000,maxBuffer:8*1024*1024}).toString().trim();
assert.match(adb('get-serialno'),/^emulator-/);
const sha=execFileSync('git',['rev-parse','HEAD']).toString().trim();
assert.equal(sha,process.env.GITHUB_SHA);
assert.equal(readFileSync('candidate/source.sha','utf8').trim(),sha);
const apk=readFileSync('candidate/app-debug.apk'),apkSha=createHash('sha256').update(apk).digest('hex');
assert.equal(readFileSync('candidate/SHA256SUMS','utf8').split(/\s+/)[0],apkSha);
const sdk=adb('shell','getprop','ro.build.version.sdk');
const provider=adb('shell','dumpsys','webviewupdate');
if(sdk==='30')assert.match(provider,/Current WebView package.*83\./,'No substitution for supported WebView83');
writeFileSync(out+'/webview.txt',provider);
writeFileSync(out+'/package-before.txt',adb('shell','dumpsys','package',pkg));
async function connect(){
 const [device]=await _android.devices({omitDriverInstall:true});assert(device);
 const view=await device.webView({pkg},{timeout:60000});const page=await view.page();page.setDefaultTimeout(20000);
 await page.waitForURL(/appassets\.androidplatform\.net/);await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:30000});
 return{device,page};
}
async function snapshot(page:Page){
 return page.evaluate(()=>new Promise<any>((resolve,reject)=>{
  const w=window as any,prior=w.__nasqoHybridReceive,id='audit02-snapshot-'+Date.now();
  const timer=setTimeout(()=>{w.__nasqoHybridReceive=prior;reject(new Error('Native snapshot acknowledgment missing'));},20000);
  w.__nasqoHybridReceive=(raw:any)=>{const r=typeof raw==='string'?JSON.parse(raw):raw;if(r.requestId===id){clearTimeout(timer);w.__nasqoHybridReceive=prior;r.ok?resolve(r.data):reject(new Error('Native snapshot failed'));return true;}return prior(raw);};
  (w.NasqoHome??w.NasqoFlutterBridge).postMessage(JSON.stringify({protocolVersion:'1.0.0',kind:'request',requestId:id,action:'getSnapshot',payload:{workspaceId:'local-erp-workspace'}}));
 }));
}
function diagnostics(label:string){
 for(const [name,args] of [['logcat',['logcat','-d','-t','1200']],['ime',['shell','dumpsys','input_method']],['activity',['shell','dumpsys','activity','activities']]] as const){
  try{writeFileSync(`${out}/${label}-${name}.txt`,adb(...args));}catch{/* Best-effort evidence, never acceptance. */}
 }
 try{writeFileSync(`${out}/${label}.png`,execFileSync('adb',['exec-out','screencap','-p'],{timeout:20000,maxBuffer:8*1024*1024}));}catch{/* Diagnostic only. */}
}
let {device,page}=await connect();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
let tabs=0;
try{
 const before=await snapshot(page);assert.equal(before.workspace.companyName,'QA Home Android');
 assert.equal(before.ledger.length,2,'Only the dedicated pre-created synthetic home fixture');
 writeFileSync(out+'/before.json',JSON.stringify(before,null,2));
 await page.getByRole('button',{name:'تفضيلات الرئيسية',exact:true}).click();
 const preferences=page.getByRole('dialog',{name:'تفضيلات الرئيسية',exact:true});await expect(preferences).toBeVisible();
 for(const key of [...Array(14).fill('Tab'),...Array(14).fill('Shift+Tab')]){await page.keyboard.press(key);assert(await preferences.evaluate(e=>e.contains(document.activeElement)));tabs++;}
 await page.screenshot({path:out+'/preferences-focused.png'});
 adb('shell','input','keyevent','4');await expect(preferences).toBeHidden();
 await expect(page.getByTestId('dashboard-screen')).toBeVisible();
 await page.getByTestId('home-action-purchase').click();
 const dialog=page.getByTestId('invoice-modal').getByRole('dialog');await expect(dialog).toBeVisible();
 for(const key of [...Array(16).fill('Tab'),...Array(16).fill('Shift+Tab')]){await page.keyboard.press(key);assert(await dialog.evaluate(e=>e.contains(document.activeElement)));tabs++;}
 const search=page.getByTestId('invoice-item-search');await search.click();
 adb('shell','input','text','QA-IME-02');await expect(search).toHaveValue('QA-IME-02');
 await expect.poll(()=>adb('shell','dumpsys','input_method'),{timeout:10000}).toMatch(/(?:mInputShown=true|isInputViewShown=true|mIsInputViewShown=true|mImeWindowVis=0x3)/);
 diagnostics('native-ime-visible');
 adb('shell','input','keyevent','4');await expect(dialog).toBeVisible();
 await search.fill('');
 await dialog.getByRole('button',{name:'إغلاق',exact:true}).click();await expect(dialog).toBeHidden();
 await expect(page.getByTestId('dashboard-screen')).toBeVisible();
 const afterActions=await snapshot(page);
 assert.deepEqual(afterActions.ledger,before.ledger);assert.deepEqual(afterActions.inventory,before.inventory);
 assert.equal(afterActions.workspace.userPreferences.theme,before.workspace.userPreferences.theme);
 await device.close();adb('shell','am','force-stop',pkg);adb('shell','am','start','-W','-n',`${pkg}/.MainActivity`);
 ({device,page}=await connect());page.on('pageerror',e=>errors.push(e.message));
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 const after=await snapshot(page);assert.deepEqual(after.ledger,before.ledger);assert.deepEqual(after.inventory,before.inventory);
 assert.equal(after.workspace.id,before.workspace.id);assert.equal(after.workspace.userPreferences.theme,'dark');
 assert.deepEqual(errors,[]);writeFileSync(out+'/after.json',JSON.stringify(after,null,2));diagnostics('restart-offline');
 writeFileSync(out+'/result.json',JSON.stringify({status:'PASS',sourceSha:sha,apkSha256:apkSha,sdk,platform:'INSTALLED_ANDROID_DEBUG_WEBVIEW',productionUpgradeAcceptance:false,keyboardTabs:tabs,nativeImeInput:'QA-IME-02',nativeBack:true,offlineRestart:true,financialRecordsUnchanged:true,independentAcceptance:false},null,2));
} catch(e){
 diagnostics('failure');await page.screenshot({path:out+'/failure-webview.png'}).catch(()=>{});
 writeFileSync(out+'/failure.json',JSON.stringify({status:'FAIL',sourceSha:sha,apkSha256:apkSha,sdk,message:e instanceof Error?e.message:String(e),errors,tabs},null,2));throw e;
} finally {await device.close();}
