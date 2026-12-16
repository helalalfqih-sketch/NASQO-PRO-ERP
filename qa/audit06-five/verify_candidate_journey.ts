/** Full installed-candidate acceptance journey on clean API 30 & API 36 emulators:
 *  - First usable Home + Arabic/RTL + Offline Hybrid bridge
 *  - Invoice creation/posting (`100 SAR`) + legitimate second currencies (`عملة 2`, `دولار`)
 *  - Arabic rejection messages & clean recovery
 *  - SQLite persistence across `am force-stop` & cold restart
 *  - Ordinary local SAF backup & SAF restore round-trip (`DocumentsUI` + `TOOL_TYPE_FINGER`)
 *  - Historical unposted (`25 SAR`) & unknown-currency isolation while preserving records
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { _android, expect, type Page } from '@playwright/test';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Isolated CI emulator only');
const pkg = 'com.indexesstore.nasqo_pro_erp';
const out = 'acc001-installed-evidence';
fs.mkdirSync(out, { recursive: true });

const adb = (...args: string[]) =>
  execFileSync('adb', args, { timeout: 30000, maxBuffer: 16 * 1024 * 1024 }).toString().trim();
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

assert.match(adb('get-serialno'), /^emulator-/);
assert.equal(adb('shell', 'getprop', 'ro.kernel.qemu'), '1', 'Emulator only');
const sdk = adb('shell', 'getprop', 'ro.build.version.sdk');
assert.ok(['30', '36'].includes(sdk), `Expected API 30 or 36, got ${sdk}`);
const webview = adb('shell', 'dumpsys', 'webviewupdate');
fs.writeFileSync(`${out}/webview.txt`, webview);
if (sdk === '30') {
  assert.match(webview, /Current WebView package.*83\./, 'API 30 must exercise WebView 83');
}

// Verify installed APK binary SHA-256 on device matches candidate build
const apkMeta = JSON.parse(fs.readFileSync('candidate/apk-manifest-verification.json', 'utf8'));
assert.equal(apkMeta.sourceSha, process.env.GITHUB_SHA, 'Candidate APK sourceSha must match GITHUB_SHA');
const deviceApk = adb('shell', 'pm', 'path', pkg).split('\n').find((l: string) => l.endsWith('/base.apk'))?.slice(8);
assert.ok(deviceApk?.startsWith('/data/app/'), `Unexpected installed APK path: ${deviceApk}`);
assert.equal(adb('shell', 'sha256sum', deviceApk!).split(/\s+/)[0], apkMeta.apkSha256, 'Device APK digest mismatch');

// Enforce offline emulator radio state
adb('shell', 'svc', 'wifi', 'disable');
adb('shell', 'svc', 'data', 'disable');

const dimensions = [...adb('shell', 'wm', 'size').matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/g)].pop();
assert.ok(dimensions, 'Display dimensions missing');
const screenWidth = Number(dimensions[1]);
const screenHeight = Number(dimensions[2]);

function diagnostics() {
  for (const [name, args] of [
    ['activity.txt', ['shell', 'dumpsys', 'activity', 'activities']],
    ['logcat.txt', ['logcat', '-d', '-t', '1500']],
    ['sockets.txt', ['shell', 'cat', '/proc/net/unix']],
  ] as const) {
    try {
      fs.writeFileSync(`${out}/${name}`, execFileSync('adb', [...args], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }));
    } catch {}
  }
  try {
    fs.writeFileSync(`${out}/device.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }));
  } catch {}
}

function stopNativeInputDriver() {
  adb('shell', 'am', 'force-stop', 'com.microsoft.playwright.androiddriver');
  assert.equal(adb('shell', 'pidof com.microsoft.playwright.androiddriver || true'), '', 'Native input driver released');
}

async function verifyWebViewAssets(page: Page) {
  const assetRoot = 'https://appassets.androidplatform.net/offline/flutter_assets/assets/web/';
  await page.waitForURL(/appassets\.androidplatform\.net\/offline\/flutter_assets\/assets\/web\//, { timeout: 30000 });
  const entry = await page.locator('script[type=module][src]').first().getAttribute('src', { timeout: 15000 });
  if (!entry) throw new Error('Candidate module script src missing in WebView');
  const key = new URL(entry, assetRoot).href.slice(assetRoot.length).split('?')[0];
  const fetched = await page.evaluate(async (moduleRel: string) => {
    const readText = async (u: string) => {
      const res = await fetch(u, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Asset fetch failed ${u}: ${res.status}`);
      return await res.text();
    };
    return {
      indexHtml: await readText('./index.html'),
      manifestJson: await readText('./hybrid-manifest.json'),
      moduleJs: await readText(moduleRel),
    };
  }, entry as string);
  const actualIndexSha = hash(Buffer.from(fetched.indexHtml, 'utf8'));
  const actualManifestSha = hash(Buffer.from(fetched.manifestJson, 'utf8'));
  const actualJsSha = hash(Buffer.from(fetched.moduleJs, 'utf8'));
  assert.equal(actualIndexSha, apkMeta.webAssets['index.html'], 'Served WebView index.html mismatch vs APK');
  assert.equal(actualManifestSha, apkMeta.hybridManifestSha256, 'Served WebView manifest mismatch vs APK');
  assert.equal(actualJsSha, apkMeta.webAssets[key], `Served WebView JS ${key} mismatch vs APK`);
  fs.appendFileSync(
    'device-evidence/bundles.jsonl',
    JSON.stringify({
      sha: process.env.GITHUB_SHA,
      apkSha256: apkMeta.apkSha256,
      entry: key,
      indexSha256: actualIndexSha,
      jsSha256: actualJsSha,
      manifestSha256: actualManifestSha,
    }) + '\n',
  );
  fs.appendFileSync(
    'device-evidence/starts.jsonl',
    JSON.stringify({
      sha: process.env.GITHUB_SHA,
      apkSha256: apkMeta.apkSha256,
      sdk,
      mode: 'installed-candidate-journey',
    }) + '\n',
  );
}

let device: any;
let page!: Page;
const errors: string[] = [];

async function launchAndConnect(installDriverFirst = false) {
  adb('shell', 'am', 'start', '-W', '-n', `${pkg}/.MainActivity`);
  if (installDriverFirst) {
    const [d0] = await _android.devices();
    assert(d0, 'Android device missing');
    await d0.wait({ pkg }, { timeout: 30000 });
    try {
      await d0.close();
    } finally {
      stopNativeInputDriver();
    }
  }
  const [d] = await _android.devices({ omitDriverInstall: true });
  assert(d, 'Android device missing after omitDriverInstall');
  device = d;
  const view = await device.webView({ pkg }, { timeout: 60000 });
  page = await view.page();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await verifyWebViewAssets(page);
}

async function reconnectWebView() {
  const view = await device.webView({ pkg }, { timeout: 60000 });
  page = await view.page();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await verifyWebViewAssets(page);
}

async function bridgeCommand(action: string, payload: unknown, allowError = false): Promise<any> {
  const res = await page.evaluate(
    ({ action, payload }) =>
      new Promise<any>((resolve, reject) => {
        const w = window as any;
        const prior = w.__nasqoHybridReceive;
        const id = `journey-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const timer = setTimeout(() => {
          w.__nasqoHybridReceive = prior;
          reject(new Error(`Bridge timeout: ${action}`));
        }, 25000);
        w.__nasqoHybridReceive = (raw: unknown) => {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : (raw as any);
          if (parsed.requestId === id) {
            clearTimeout(timer);
            w.__nasqoHybridReceive = prior;
            resolve(parsed);
            return true;
          }
          return prior(raw);
        };
        (w.NasqoHome ?? w.NasqoFlutterBridge).postMessage(
          JSON.stringify({
            protocolVersion: '1.0.0',
            kind: 'request',
            requestId: id,
            action,
            payload,
            idempotencyKey: id,
          }),
        );
      }),
    { action, payload },
  );
  if (!allowError && !res.ok) {
    throw new Error(`Bridge ${action} failed: ${JSON.stringify(res.error)}`);
  }
  return allowError ? res : res.data;
}

async function expectFreshHome() {
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات', { timeout: 30000 });
}

function captureAndVerifySqlite(label: string) {
  adb('shell', 'am', 'force-stop', pkg);
  const dir = `${out}/db-${label}`;
  fs.mkdirSync(dir, { recursive: true });
  const names = adb('shell', 'run-as', pkg, 'ls', '-1', 'databases').split(/\s+/);
  assert.ok(names.includes('nasqo_pro_erp.db'), 'nasqo_pro_erp.db missing');
  const digests: Record<string, string> = {};
  for (const name of ['nasqo_pro_erp.db', 'nasqo_pro_erp.db-wal', 'nasqo_pro_erp.db-shm']) {
    if (!names.includes(name)) continue;
    const before = adb('shell', 'run-as', pkg, 'sha256sum', `databases/${name}`).split(/\s+/)[0];
    const bytes = execFileSync('adb', ['exec-out', 'run-as', pkg, 'cat', `databases/${name}`], {
      timeout: 30000,
      maxBuffer: 64 * 1024 * 1024,
    });
    assert.equal(hash(bytes), before, `DB capture hash mismatch ${label}/${name}`);
    fs.writeFileSync(`${dir}/${name}`, bytes);
    digests[name] = before;
  }
  // Verify SQLite integrity & foreign keys on host copy
  const reportJson = execFileSync(
    'python3',
    [
      '-c',
      `import sqlite3, json, sys
con = sqlite3.connect(sys.argv[1])
ic = con.execute("PRAGMA integrity_check").fetchall()
fk = con.execute("PRAGMA foreign_key_check").fetchall()
led = [dict(zip([d[0] for d in con.execute("SELECT * FROM ledger_entries LIMIT 0").description], r)) for r in con.execute("SELECT id, amount, currency, postingStatus, deleted FROM ledger_entries ORDER BY entryNumber").fetchall()]
acc = [dict(zip([d[0] for d in con.execute("SELECT * FROM accounts LIMIT 0").description], r)) for r in con.execute("SELECT id, name, currency FROM accounts").fetchall()]
assert ic == [("ok",)], f"integrity_check failed: {ic}"
assert fk == [], f"foreign_key_check failed: {fk}"
print(json.dumps({"integrity": ic[0][0], "fkErrors": len(fk), "ledger": led, "accountsCount": len(acc)}, ensure_ascii=False))`,
      `${dir}/nasqo_pro_erp.db`,
    ],
    { encoding: 'utf8', timeout: 15000 },
  );
  const parsed = JSON.parse(reportJson);
  fs.writeFileSync(`${dir}/sqlite-check.json`, JSON.stringify({ digests, ...parsed }, null, 2));
  return parsed;
}

function xml() {
  adb('shell', 'rm', '-f', '/sdcard/v143-window.xml');
  assert.match(adb('shell', 'uiautomator', 'dump', '/sdcard/v143-window.xml'), /dumped to:.*v143-window\.xml/);
  return adb('shell', 'cat', '/sdcard/v143-window.xml');
}
function nodes(raw: string) {
  return [...raw.matchAll(/<node\b([^>]*?)>/g)].map((m) =>
    Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]])),
  );
}
function visible(x: Record<string, string>) {
  const b = x.bounds?.match(/-?\d+/g)?.map(Number);
  return (
    x.enabled === 'true' &&
    b?.length === 4 &&
    b[2] > b[0] &&
    b[3] > b[1] &&
    b[0] >= 0 &&
    b[1] >= 0 &&
    b[2] <= screenWidth &&
    b[3] <= screenHeight
  );
}
async function nativeNode(predicate: (x: Record<string, string>) => boolean) {
  let result: Record<string, string> | undefined;
  await expect
    .poll(
      () => {
        try {
          result = nodes(xml()).find((x) => predicate(x) && visible(x));
          return Boolean(result);
        } catch {
          return false;
        }
      },
      { timeout: 45000 },
    )
    .toBe(true);
  assert(result);
  return result;
}
async function tapNode(predicate: (x: Record<string, string>) => boolean) {
  const n = await nativeNode(predicate);
  const b = n.bounds.match(/\d+/g)?.map(Number);
  assert.equal(b?.length, 4);
  adb('shell', 'input', 'tap', String(Math.round((b![0] + b![2]) / 2)), String(Math.round((b![1] + b![3]) / 2)));
}
const label = (s: string) => (x: Record<string, string>) => x.text === s || x['content-desc'] === s;
function providerVisible() {
  return nodes(xml()).some(
    (x) => /^(com\.google\.android\.documentsui|com\.android\.documentsui)$/.test(x.package || '') && visible(x),
  );
}
const providerSaveOcr = String.raw`import pathlib,sys,json,hashlib,subprocess,collections
from PIL import Image
image_path=pathlib.Path(sys.argv[1]);prefix=pathlib.Path(sys.argv[2])
im=Image.open(image_path).convert('RGB');width,height=im.size
assert (width,height)==(int(sys.argv[3]),int(sys.argv[4]))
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
    words=[row.split('\t') for row in tsv.splitlines()[1:] if len(row.split('\t'))>=12 and row.split('\t')[11].strip()]
    if len(words)!=1 or words[0][11].strip()!='SAVE' or float(words[0][10])<85:continue
    candidates.append({'bounds':[left,top,right,bottom],'label':'SAVE','confidence':float(words[0][10])})
assert len(candidates)==1,{'uniqueVisibleSaveCandidates':len(candidates)}
print(json.dumps({'bounds':candidates[0]['bounds']}))
`;

async function savePicker(tag: string) {
  await expect.poll(() => { try { return providerVisible(); } catch { return false; } }, { timeout: 45000 }).toBe(true);
  const save = (x: Record<string, string>) =>
    /^(com\.google\.android\.documentsui|com\.android\.documentsui)$/.test(x.package || '') &&
    (/(:id\/action_menu_save|:id\/button_save)$/.test(x['resource-id'] || '') ||
      x.text === 'Save' || x.text === 'SAVE' || x.text === 'حفظ') &&
    x.enabled === 'true' &&
    x.clickable === 'true';
  let raw = '';
  await expect.poll(() => { try { raw = xml(); return nodes(raw).filter(save).length; } catch { return -1; } }, { timeout: 45000 }).toBe(1);
  if (nodes(raw).some((x) => save(x) && visible(x))) {
    await tapNode(save);
    await expect.poll(() => { try { return !providerVisible(); } catch { return false; } }, { timeout: 45000 }).toBe(true);
    return;
  }
  const prefix = `${out}/${tag}-save`;
  const screen = `${prefix}.png`;
  fs.writeFileSync(screen, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 16 * 1024 * 1024 }));
  const target = JSON.parse(execFileSync('python3', ['-c', providerSaveOcr, screen, prefix, String(screenWidth), String(screenHeight)], { encoding: 'utf8', timeout: 15000 }));
  const [left, top, right, bottom] = target.bounds as number[];
  adb('shell', 'input', 'tap', String(Math.round((left + right) / 2)), String(Math.round((top + bottom) / 2)));
  await expect.poll(() => { try { return !providerVisible(); } catch { return false; } }, { timeout: 45000 }).toBe(true);
}

async function nativeFingerTap(tapX: number, tapY: number) {
  await device.close();
  [device] = await _android.devices({ omitDriverInstall: true });
  assert(device);
  try {
    await device.input.tap({ x: tapX, y: tapY });
  } finally {
    try {
      await device.close();
    } finally {
      stopNativeInputDriver();
    }
    [device] = await _android.devices({ omitDriverInstall: true });
    assert(device);
  }
}

async function selectBackupInDownloads(fileName: string) {
  await expect.poll(() => { try { return providerVisible(); } catch { return false; } }, { timeout: 45000 }).toBe(true);
  const filePred = (x: Record<string, string>) =>
    /documentsui$/.test(x.package || '') &&
    (x.text === fileName || x['content-desc'] === fileName || (x.text || '').includes(fileName));
  if (!nodes(xml()).some((x) => filePred(x) && visible(x))) {
    await tapNode((x) => /Show roots|إظهار الجذور/.test(x['content-desc'] || ''));
    await tapNode((x) => /^(Downloads|التنزيلات)$/.test(x.text || '') && visible(x));
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!providerVisible()) {
      await reconnectWebView();
      return;
    }
    const confirmPred = (x: Record<string, string>) =>
      /documentsui$/.test(x.package || '') && /^(SELECT|OPEN|تحديد|فتح)$/i.test((x.text || x['content-desc'] || '').trim());
    const currentNodes = nodes(xml());
    const confirmBtn = currentNodes.find((x) => confirmPred(x) && visible(x));
    const targetNode = confirmBtn ?? (await nativeNode(filePred));
    const b = targetNode.bounds.match(/\d+/g)?.map(Number);
    assert.equal(b?.length, 4);
    await nativeFingerTap(Math.round((b![0] + b![2]) / 2), Math.round((b![1] + b![3]) / 2));
    try {
      await expect.poll(() => { try { return !providerVisible(); } catch { return false; } }, { timeout: 15000 }).toBe(true);
      await reconnectWebView();
      return;
    } catch {}
  }
  await expect.poll(() => { try { return !providerVisible(); } catch { return false; } }, { timeout: 45000 }).toBe(true);
  await reconnectWebView();
}

async function listBackups() {
  const raw = adb('shell', "find /sdcard/Download /sdcard/Documents -type f -name '*.back' 2>/dev/null || true");
  return raw ? raw.split('\n').filter(Boolean).sort() : [];
}

const summary: Record<string, unknown> = { sdk, sourceSha: process.env.GITHUB_SHA, apkSha256: apkMeta.apkSha256, checks: {} };
const workspaceId = 'local-erp-workspace';

try {
  // 1. Cold start + First usable Home screen + Arabic/RTL + Offline Hybrid bridge
  await launchAndConnect(true);
  const setup = page.getByTestId('business-setup-modal');
  await expect(setup).toBeVisible({ timeout: 60000 });
  await setup.getByLabel('اسم المنشأة', { exact: true }).fill('شركة نسقو اختبار أندرويد');
  const next = setup.getByRole('button', { name: 'التالي', exact: true });
  for (const heading of ['إعداد التشغيل', 'تفضيلاتي', 'المراجعة']) {
    await next.click();
    await expect(setup.locator('header small')).toContainText(heading);
  }
  await setup.getByRole('button', { name: 'إكمال التهيئة', exact: true }).click();
  await expect(setup).toBeHidden({ timeout: 30000 });
  await expectFreshHome();

  const rtlState = await page.evaluate(() => ({
    dir: document.documentElement.dir || getComputedStyle(document.documentElement).direction,
    lang: document.documentElement.lang,
    origin: location.origin,
  }));
  assert.equal(rtlState.dir, 'rtl', 'WebView must present RTL layout');
  assert.equal(rtlState.lang, 'ar', 'WebView must declare Arabic language');
  assert.equal(rtlState.origin, 'https://appassets.androidplatform.net');

  const initialSnap = await bridgeCommand('getSnapshot', { workspaceId });
  assert.equal(initialSnap.capabilities?.offlineReady, true);
  assert.equal(initialSnap.ledger.length, 0);

  const today = await page.evaluate(() => {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Aden',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    return ['year', 'month', 'day'].map((t) => parts.find((p) => p.type === t)!.value).join('-');
  });
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);

  // 2. Financial validation + Arabic rejection feedback + clean recovery
  const badRes = await bridgeCommand(
    'createLedgerEntry',
    {
      workspaceId,
      payload: {
        id: 'bad-inv-1',
        accountId: initialSnap.accounts[0]?.id ?? 'missing',
        accountName: 'عميل',
        kind: 'invoice',
        direction: 'debit',
        payment: 'credit',
        currency: 'عملة غير معرّفة (9)',
        amount: -50,
        entryDate: today,
        entryNumber: 9001,
      },
    },
    true,
  );
  assert.equal(badRes.ok, false, 'Invalid financial payload must be rejected');
  const errMsg = String(badRes.error?.message || '');
  assert.ok(/[\u0600-\u06FF]/.test(errMsg), `Rejection message must be Arabic, got: ${errMsg}`);
  assert.ok(!/(SQL|sqlite|Exception|Error:)/i.test(errMsg), `Error must not leak raw internals: ${errMsg}`);

  // 3. Register legitimate 'عملة 2' & 'دولار', create SAR (100 SAR), Currency 2 (40), and USD (20) accounts & invoices
  await bridgeCommand('saveCurrency', {
    workspaceId,
    payload: { name: 'عملة 2', symbol: 'ع2', nameSecondary: '', ratePrimary: 2.5, rateSecondary: 2.5 },
  });
  await bridgeCommand('saveCurrency', {
    workspaceId,
    payload: { name: 'دولار', symbol: '$', nameSecondary: '', ratePrimary: 3.75, rateSecondary: 3.75 },
  });
  const accSar = (await bridgeCommand('saveAccount', { workspaceId, payload: { name: 'عميل ريال رحلة', category: 'clients', currency: 'ريال', isCashAccount: false } })).snapshot.accounts.find((a: any) => a.name === 'عميل ريال رحلة');
  const accC2 = (await bridgeCommand('saveAccount', { workspaceId, payload: { name: 'عميل عملة 2 رحلة', category: 'clients', currency: 'عملة 2', isCashAccount: false } })).snapshot.accounts.find((a: any) => a.name === 'عميل عملة 2 رحلة');
  const accUsd = (await bridgeCommand('saveAccount', { workspaceId, payload: { name: 'عميل دولار رحلة', category: 'clients', currency: 'دولار', isCashAccount: false } })).snapshot.accounts.find((a: any) => a.name === 'عميل دولار رحلة');
  assert(accSar && accC2 && accUsd, 'Multi-currency accounts including عملة 2 must succeed natively');

  for (const [id, acc, cur, amount, num] of [
    ['jrn-sar-100', accSar, 'ريال', 100, 101],
    ['jrn-c2-40', accC2, 'عملة 2', 40, 102],
    ['jrn-usd-20', accUsd, 'دولار', 20, 103],
  ] as const) {
    const created = await bridgeCommand('createLedgerEntry', {
      workspaceId,
      payload: {
        id,
        accountId: acc.id,
        accountName: acc.name,
        kind: 'invoice',
        invoiceContent: 'free',
        payment: 'credit',
        direction: 'debit',
        currency: cur,
        amount,
        entryDate: today,
        entryNumber: num,
        warehouseId: '',
        lines: [{ itemName: 'خدمة رحلة', unit: 'خدمة', quantity: 1, price: amount, total: amount }],
      },
    });
    assert.equal(created.entry.amount, amount);
    assert.equal(created.entry.currency, cur);
  }

  // Reload WebView and check SAR KPI
  await page.reload();
  await expectFreshHome();
  await expect(page.getByTestId('home-kpi-sales')).toContainText('100');

  // 4. Verify SQLite persistence across force-stop & cold restart
  await device.close();
  const dbBeforeRestart = captureAndVerifySqlite('before-restart');
  assert.equal(dbBeforeRestart.ledger.length, 3);
  await launchAndConnect(false);
  await expectFreshHome();
  await expect(page.getByTestId('home-kpi-sales')).toContainText('100');
  const snapAfterRestart = await bridgeCommand('getSnapshot', { workspaceId });
  assert.equal(snapAfterRestart.ledger.find((e: any) => e.id === 'jrn-c2-40')?.amount, 40);
  assert.equal(snapAfterRestart.ledger.find((e: any) => e.id === 'jrn-usd-20')?.amount, 20);

  // 5. Ordinary Local SAF Backup + pm clear + Ordinary SAF Restore round-trip
  await page.getByTestId('home-nav-profile').click();
  await page.getByTestId('settings-tab-database').click();
  const priorFiles = await listBackups();
  await page.getByTestId('settings-backup-modal-btn').click();
  const modal = page.getByTestId('backup-name-modal');
  await expect(modal).toBeVisible();
  await modal.getByTestId('backup-save-local-btn').click();
  await savePicker('ordinary');
  await nativeNode(
    (x) =>
      x.package === pkg &&
      [x.text, x['content-desc']].some((v) =>
        v === 'تم تصدير الملف. النسخة غير مشفرة ويمكن لأي شخص يمتلك الملف قراءتها؛ احتفظ بها في مكان آمن.',
      ),
  );
  await tapNode(label('موافق'));
  await expect(modal).toBeHidden();

  const newBackups = (await listBackups()).filter((f) => !priorFiles.includes(f));
  assert.equal(newBackups.length, 1, 'Expected one exported .back file');
  const ordinaryFileName = newBackups[0].split('/').pop()!;

  // Reset app data, cold-launch, and restore exported backup via real DocumentsUI SAF picker
  await device.close();
  adb('shell', 'am', 'force-stop', pkg);
  assert.equal(adb('shell', 'pm', 'clear', pkg), 'Success');
  await launchAndConnect(false);
  const setupAfterClear = page.getByTestId('business-setup-modal');
  await expect(setupAfterClear).toBeVisible({ timeout: 60000 });
  await setupAfterClear.getByRole('button', { name: 'استيراد نسخة احتياطية', exact: true }).click();
  await selectBackupInDownloads(ordinaryFileName);
  await nativeNode(label('استعادة قاعدة بيانات NASQO Android'));
  await tapNode(label('استعادة'));
  await nativeNode(label('تمت استعادة النسخة المحلية بنجاح.'));
  const reloadedPromise = page.waitForEvent('domcontentloaded', { timeout: 60000 });
  await tapNode(label('موافق'));
  await reloadedPromise;
  await expectFreshHome();
  const snapAfterOrdinaryRestore = await bridgeCommand('getSnapshot', { workspaceId });
  assert.equal(snapAfterOrdinaryRestore.ledger.length, 3);
  assert.equal(snapAfterOrdinaryRestore.ledger.find((e: any) => e.id === 'jrn-c2-40')?.currency, 'عملة 2');
  await expect(page.getByTestId('home-kpi-sales')).toContainText('100');

  // 6. Push synthetic unified JSON backup with 100 SAR posted + 25 SAR historical_unposted + unknown currency + 60 'عملة 2'
  const isoHostPath = `${out}/v143-isolation.back`;
  fs.writeFileSync(
    isoHostPath,
    JSON.stringify({
      format: 'nasqo-unified-sqlite-export-v2',
      version: 2,
      workspace: { companyName: 'اختبار العزل المالي', defaultCurrency: 'ريال' },
      currencies: [
        { id: 1, name: 'ريال', code: 'ريال', ratePrimary: 1, rateSecondary: 1 },
        { id: 2, name: 'عملة 2', code: 'عملة 2', ratePrimary: 2.5, rateSecondary: 2.5 },
      ],
      accountGroups: [],
      cashboxes: [
        { id: 1, name: 'صندوق ريال', currencyCode: 'ريال', isActive: true },
        { id: 2, name: 'صندوق عملة 2', currencyCode: 'عملة 2', isActive: true },
      ],
      accounts: [
        { id: 'iso-acc-sar', name: 'مبيعات ريال', category: 'sales', currency: 'ريال', codeNumber: 1, openingBalance: 0, openingDirection: 'credit', creditLimit: 0 },
        { id: 'iso-acc-c2', name: 'مبيعات عملة 2', category: 'sales', currency: 'عملة 2', codeNumber: 2, openingBalance: 0, openingDirection: 'credit', creditLimit: 0 },
        { id: 'iso-acc-unk', name: 'حساب مجهول 7', category: 'clients', currency: 'عملة غير معرّفة (7)', codeNumber: 3, openingBalance: 0, openingDirection: 'debit', creditLimit: 0 },
      ],
      warehouses: [{ id: 'iso-wh-1', name: 'المخزن الرئيسي', isDefault: true }],
      inventory: [],
      ledger: [
        { id: 'iso-sar-100', accountId: 'iso-acc-sar', accountName: 'مبيعات ريال', kind: 'invoice', payment: 'cash', cashboxId: 1, settledOnReceipt: true, direction: 'debit', amount: 100, rawDain: 100, rawMadin: 0, currency: 'ريال', exchangeRate: 1, entryNumber: 1, entryDate: today, invoiceContent: 'free', postingStatus: 'posted', deleted: false },
        { id: 'iso-sar-hist-25', accountId: 'iso-acc-sar', accountName: 'مبيعات ريال', kind: 'invoice', payment: 'credit', direction: 'debit', amount: 25, rawDain: 25, rawMadin: 0, currency: 'ريال', exchangeRate: 1, entryNumber: 2, entryDate: today, invoiceContent: 'free', postingStatus: 'historical_unposted', deleted: false },
        { id: 'iso-unk-777', accountId: 'iso-acc-unk', accountName: 'حساب مجهول 7', kind: 'invoice', payment: 'credit', direction: 'debit', amount: 777, rawDain: 777, rawMadin: 0, currency: 'عملة غير معرّفة (7)', exchangeRate: 1, entryNumber: 3, entryDate: today, invoiceContent: 'none', postingStatus: 'historical_unposted', deleted: false },
        { id: 'iso-c2-60', accountId: 'iso-acc-c2', accountName: 'مبيعات عملة 2', kind: 'invoice', payment: 'cash', cashboxId: 2, settledOnReceipt: true, direction: 'debit', amount: 60, rawDain: 60, rawMadin: 0, currency: 'عملة 2', exchangeRate: 1, entryNumber: 4, entryDate: today, invoiceContent: 'free', postingStatus: 'posted', deleted: false },
      ],
    }),
  );
  const remoteIsoPath = '/sdcard/Download/v143-isolation.back';
  adb('push', isoHostPath, remoteIsoPath);
  adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', `file://${remoteIsoPath}`);

  await device.close();
  adb('shell', 'am', 'force-stop', pkg);
  assert.equal(adb('shell', 'pm', 'clear', pkg), 'Success');
  await launchAndConnect(false);
  const setupIso = page.getByTestId('business-setup-modal');
  await expect(setupIso).toBeVisible({ timeout: 60000 });
  await setupIso.getByRole('button', { name: 'استيراد نسخة احتياطية', exact: true }).click();
  await selectBackupInDownloads('v143-isolation.back');
  // Unified restore opens 'استعادة بيانات العمل' with action 'استعادة وبدء العمل'
  await nativeNode(label('استعادة بيانات العمل'));
  await tapNode(label('استعادة وبدء العمل'));
  await nativeNode(label('تمت استعادة البيانات وتجهيز المخزون والحسابات. يمكنك بدء العمل الآن.'));
  const isoReload = page.waitForEvent('domcontentloaded', { timeout: 60000 });
  await tapNode(label('موافق'));
  await isoReload;
  await expectFreshHome();

  // SAR KPI must display 100 (NOT 125 from historical_unposted 25 SAR, NOT 877 from unknown 777!)
  await expect(page.getByTestId('home-kpi-sales')).toContainText('100');
  const isoSnap = await bridgeCommand('getSnapshot', { workspaceId });
  assert.equal(isoSnap.ledger.find((e: any) => e.id === 'iso-sar-hist-25')?.amount, 25);
  assert.equal(isoSnap.ledger.find((e: any) => e.id === 'iso-sar-hist-25')?.postingStatus, 'historical_unposted');
  assert.equal(isoSnap.ledger.find((e: any) => e.id === 'iso-c2-60')?.currency, 'عملة 2');
  assert.equal(isoSnap.accounts.find((a: any) => a.id === 'iso-acc-unk')?.currency, 'عملة غير معرّفة (7)');

  await device.close();
  const dbAfterIso = captureAndVerifySqlite('after-isolation-restore');
  const hist25Row = dbAfterIso.ledger.find((r: any) => r.id === 'iso-sar-hist-25');
  assert.equal(hist25Row.amount, 25);
  assert.equal(hist25Row.postingStatus, 'historical_unposted');
  assert.equal(dbAfterIso.ledger.find((r: any) => r.id === 'iso-c2-60').currency, 'currency2');
  assert.equal(dbAfterIso.ledger.find((r: any) => r.id === 'iso-unk-777').currency, 'unresolved');

  assert.deepEqual(errors, [], `Uncaught WebView errors: ${errors.join(' | ')}`);
  summary.checks = {
    firstUsableHome: true,
    arabicRtl: rtlState,
    offlineBridge: true,
    arabicRejectionAndRecovery: errMsg,
    currency2AndUsdPosted: true,
    sqlitePersistenceAfterForceStop: true,
    ordinarySafBackupAndRestore: ordinaryFileName,
    historicalUnposted25SarIsolatedOnDevice: true,
    unknownCurrencyIsolatedAsUnresolved: true,
  };
  fs.writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2));
} catch (err) {
  diagnostics();
  throw err;
} finally {
  try {
    await device?.close();
  } catch {}
  stopNativeInputDriver();
}
