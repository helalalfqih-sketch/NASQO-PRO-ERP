// The upstream Home acceptance seeds the disposable app and asserts a restart.
import { _android, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
const pkg = 'com.indexesstore.nasqo_pro_erp';
const adb = (...args) => execFileSync('adb', ['shell', ...args], {encoding:'utf8'}).trim();
assert.match(execFileSync('adb',['get-serialno'],{encoding:'utf8'}), /^emulator-/);
const home = JSON.parse(readFileSync('home-android-evidence/result.json'));
assert.ok(home.passed && home.offline && home.records === 2);
const samples = [];
let snapshotHash;
let previousDocument;
async function activePage(view) {
  // Playwright's AndroidWebView.page() caches pages()[0]. During a warm
  // recreation that can still be the outgoing document in the same process.
  const first = await view.page();
  const context = first.context();
  let current;
  await expect.poll(async () => {
    for (const candidate of context.pages()) {
      if (candidate.isClosed() || !candidate.url().startsWith('https://appassets.androidplatform.net/')) continue;
      try {
        const info = await candidate.evaluate(() => ({start:performance.timeOrigin, visible:!document.hidden}));
        if (info.visible && Number.isFinite(info.start) && info.start !== previousDocument) {
          current = candidate;
          previousDocument = info.start;
          return true;
        }
      } catch (error) {
        if (!candidate.isClosed() && !String(error).includes('Execution context was destroyed')) throw error;
      }
    }
    return false;
  }, {timeout:30000, message:'A different visible NASQO WebView document must be loaded'}).toBe(true);
  return current;
}
for (let i = 0; i < 3; i++) {
  for (const cold of [true,false]) {
    const pid = adb('pidof',pkg);
    if (cold) adb('am','force-stop',pkg);
    else adb('dumpsys','gfxinfo',pkg,'reset');
    const start = performance.now();
    // CLEAR_TASK + NEW_TASK recreates the activity. Keep only real OS warm starts.
    const launch = adb('am','start','-W','-f','0x10008000','-n',pkg+'/.MainActivity');
    const [device] = await _android.devices({omitDriverInstall:true});
    assert.ok(device);
    try {
      const view = await device.webView({pkg},{timeout:60000});
      const page = await activePage(view);
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      await Promise.all([
        expect(page.getByTestId('dashboard-screen')).toBeVisible({timeout:30000}),
        expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات',{timeout:30000}),
      ]);
      await expect(page.getByTestId('home-kpi-sales')).toContainText('320');
      await expect(page.getByTestId('home-action-sale')).toBeEnabled();
      const observedHomeMs = performance.now()-start;
      const actualPid = adb('pidof',pkg);
      const snap = await page.evaluate(()=>new Promise((resolve,reject)=>{
        const prior = window.__nasqoHybridReceive, id = 'perf-read-'+Date.now();
        const started = performance.now();
        window.__nasqoHybridReceive = raw => {
          const r = typeof raw==='string'?JSON.parse(raw):raw;
          if(r.requestId!==id) return prior(raw);
          window.__nasqoHybridReceive = prior;
          if(!r.ok) return reject(new Error('getSnapshot failed'));
          const elapsed = performance.now()-started;
          resolve({elapsed, bytes:new TextEncoder().encode(JSON.stringify(r.data)).byteLength,
            ledger:r.data.ledger, inventory:r.data.inventory});
          return true;
        };
        (window.NasqoHome??window.NasqoFlutterBridge).postMessage(JSON.stringify({
          protocolVersion:'1.0.0',kind:'request',requestId:id,action:'getSnapshot',
          payload:{workspaceId:'local-erp-workspace'}}));
      }));
      assert.equal(snap.ledger.length,2);
      assert.equal(snap.inventory.length,2);
      const digest = createHash('sha256').update(JSON.stringify([snap.ledger,snap.inventory])).digest('hex');
      snapshotHash ??= digest;
      assert.equal(digest,snapshotHash);
      const mem = adb('dumpsys','meminfo',pkg);
      const gfx = adb('dumpsys','gfxinfo',pkg);
      const state = launch.match(/LaunchState:\s*(\w+)/)?.[1];
      assert.deepEqual(errors,[]);
      const row = {state, reusedPid:pid===actualPid, observedHomeMs, nativeMs:Number(launch.match(/TotalTime:\s*(\d+)/)?.[1]),
        snapshotMs:snap.elapsed, snapshotBytes:snap.bytes, pssKiB:Number(mem.match(/TOTAL PSS:\s*(\d+)/)?.[1] ?? mem.match(/TOTAL\s+(\d+)/)?.[1]),
        frames:gfx.split('\n').filter(s=>/Total frames rendered|Janky frames:|50th percentile|95th percentile/.test(s))};
      console.log('DEVICE_SAMPLE', JSON.stringify(row));
      samples.push(row);
      writeFileSync('home-android-evidence/runtime.json',JSON.stringify({
        mode:'installed Debug emulator offline', source:process.env.APK_SOURCE, apk:process.env.APK_SHA,
        harness:process.env.GITHUB_SHA, sdk:home.sdk, webview:home.webview, model:adb('getprop','ro.product.model'),
        os:adb('getprop','ro.build.fingerprint'),snapshotHash,samples},null,2));
      assert.ok(row.nativeMs>0 && row.pssKiB>0);
      assert.ok(row.frames.some(line=>line.includes('95th percentile')));
      assert.equal(state,cold?'COLD':'WARM');
      assert.equal(pid===actualPid,!cold);
    } catch(error) {
      console.log('LAUNCH_FAILURE',i,launch,adb('pidof',pkg));
      writeFileSync('home-android-evidence/failure-activity.txt',adb('dumpsys','activity','activities'));
      writeFileSync('home-android-evidence/failure-logcat.txt',adb('logcat','-d','-t','500'));
      throw error;
    } finally { await device.close(); }
  }
}
console.log('DEVICE_DIGEST',snapshotHash,home.webview.split('\n').find(s=>s.includes('Current WebView package')));
