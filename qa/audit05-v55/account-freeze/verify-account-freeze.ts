/**
 * UI-FREEZE-001 evidence only. Reuses the installed Home harness's Android
 * DevTools connection and real native protocol. No product code is modified.
 * Run only after the original Home acceptance succeeds on a fresh CI emulator.
 */
import { _android, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { discoverNasqoPage } from '../discover-nasqo-webview.ts';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Fresh synthetic CI emulator only');
const pkg = 'com.indexesstore.nasqo_pro_erp';
const workspaceId = 'local-erp-workspace';
const out = 'account-freeze-evidence';
const actionDeadlineMs = 30_000; // Original Home assertion deadline; not a performance budget.
const source = process.env.NASQO_PRODUCT_SHA ?? process.env.GITHUB_SHA ?? '';
const harnessSource = process.env.GITHUB_SHA ?? '';
assert.match(source, /^[a-f0-9]{40}$/);
assert.match(harnessSource, /^[a-f0-9]{40}$/);
assert.equal(fs.readFileSync('home-android-evidence/product.sha', 'utf8').trim(), source);
assert.equal(JSON.parse(fs.readFileSync('home-android-evidence/result.json', 'utf8')).passed, true,
  'Reuse the original successful installed Home fixture, never a user workspace');
const adb = (...args: string[]) => execFileSync('adb', args, { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
const adbText = (...args: string[]) => adb(...args).toString().trim();
assert.match(adbText('get-serialno'), /^emulator-/);
assert.equal(adbText('shell', 'getprop', 'ro.kernel.qemu'), '1');
const sdk = adbText('shell', 'getprop', 'ro.build.version.sdk');
assert(['30', '36'].includes(sdk));
const webview = adbText('shell', 'dumpsys', 'webviewupdate');
if (sdk === '30') assert.match(webview, /Current WebView package.*83\./);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(`${out}/source.sha`, `${source}\n`);
fs.writeFileSync(`${out}/apk.sha256`, fs.readFileSync('home-android-evidence/apk.sha256'));
fs.writeFileSync(`${out}/webview.txt`, webview);
fs.writeFileSync(`${out}/device-properties.txt`, adb('shell', 'getprop'));

type Metric = Record<string, unknown>;
const metrics: Metric[] = [];
const scenarios: Metric[] = [];
const errors: string[] = [];
let phase = 'connect';
let requestSequence = 0;
function save() {
  const groups: Record<string, number[]> = {};
  for (const metric of metrics) {
    const match = String(metric.phase).match(/^(accounts-\d+-(?:open|cancel))-\d+$/);
    if (metric.type === 'renderedAction' && match && typeof metric.elapsedMs === 'number') {
      (groups[match[1]] ??= []).push(metric.elapsedMs);
    }
  }
  const summaries = Object.fromEntries(Object.entries(groups).map(([name, rawSamplesMs]) => {
    const sorted = [...rawSamplesMs].sort((a, b) => a - b);
    return [name, { rawSamplesMs, sampleCount: sorted.length,
      p50Ms: sorted[Math.ceil(sorted.length * 0.5) - 1],
      p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
      estimator: 'nearest-rank; descriptive only, three samples are not a robust performance budget' }];
  }));
  fs.writeFileSync(`${out}/result.json`, JSON.stringify({
    requirement: 'UI-FREEZE-001', source, harnessSource, sdk, phase,
    evidenceClass: 'ACTUAL_DEBUG_EMULATOR_DIAGNOSTIC_NOT_PHYSICAL_PROFILE',
    performanceBudgetsApproved: false,
    acceptance: 'NO_PERMANENT_ACCEPTANCE_CLAIM',
    scenarios, metrics, summaries, pageErrors: errors,
    unavailable: ['separate SQLite query phase', 'Flutter render/commit phase', 'sampled peak memory'],
  }, null, 2));
}
async function connect() {
  const [device] = await _android.devices({ omitDriverInstall: true });
  assert(device, 'The isolated Android emulator must be attached');
  try {
    const page = await discoverNasqoPage(device, pkg, out);
    page.setDefaultTimeout(actionDeadlineMs);
    await page.waitForURL(/appassets\.androidplatform\.net/, { timeout: 30_000 });
    page.on('pageerror', error => errors.push(error.message));
    return { device, page };
  } catch (error) { await device.close(); throw error; }
}
let { device, page } = await connect();
async function expectFreshHome() {
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('home-freshness')).toContainText('محدّث من السجلات', { timeout: 30_000 });
}
async function native(action: string, payload: unknown) {
  const id = `freeze-${++requestSequence}`;
  const timeoutMs = action === 'importAccountCards' ? 120_000 : 20_000;
  const started = performance.now();
  const response = await page.evaluate(({ action, payload, id, timeoutMs }) => new Promise<any>((resolve, reject) => {
    const w = window as any;
    const prior = w.__nasqoHybridReceive;
    if (typeof prior !== 'function') throw new Error('Native response callback missing');
    const timer = setTimeout(() => {
      w.__nasqoHybridReceive = prior;
      reject(new Error(`Native command timeout: ${action}; request ${id}`));
    }, timeoutMs);
    w.__nasqoHybridReceive = (raw: unknown) => {
      const result = typeof raw === 'string' ? JSON.parse(raw) : raw as any;
      if (result.requestId === id) {
        clearTimeout(timer); w.__nasqoHybridReceive = prior;
        const bytes = new TextEncoder().encode(typeof raw === 'string' ? raw : JSON.stringify(raw)).byteLength;
        result.ok ? resolve({ data: result.data, responseBytes: bytes }) : reject(new Error(JSON.stringify(result.error)));
        return true;
      }
      return prior(raw);
    };
    const transport = w.NasqoHome ?? w.NasqoFlutterBridge;
    if (!transport || typeof transport.postMessage !== 'function') {
      clearTimeout(timer); w.__nasqoHybridReceive = prior; reject(new Error('Native transport missing')); return;
    }
    transport.postMessage(JSON.stringify({ protocolVersion: '1.0.0', kind: 'request', requestId: id,
      action, payload, idempotencyKey: id }));
  }), { action, payload, id, timeoutMs });
  metrics.push({ phase, type: 'nativeRoundTrip', requestId: id, action,
    elapsedMs: performance.now() - started, responseBytes: response.responseBytes,
    measurementScope: 'whole native command plus transport; not SQLite query latency' });
  save();
  return response.data;
}
async function installObservers() {
  await page.evaluate(() => {
    const w = window as any;
    w.__freezeDiagnostics?.stop();
    const samples = { frameGapsMs: [] as number[], inputToNextFrameMs: [] as number[],
      longTasksMs: [] as number[], supportedLongTasks: false, droppedFrameSamples: 0 };
    let previous = performance.now();
    let raf = 0;
    // Object methods avoid tsx's external __name helper in serialized browser functions.
    const handlers = {
      tick(now: number) {
        if (samples.frameGapsMs.length < 4096) samples.frameGapsMs.push(now - previous);
        else samples.droppedFrameSamples++;
        previous = now; raf = requestAnimationFrame(handlers.tick);
      },
      input() {
        const started = performance.now();
        requestAnimationFrame(() => samples.inputToNextFrameMs.push(performance.now() - started));
      },
    };
    raf = requestAnimationFrame(handlers.tick);
    document.addEventListener('input', handlers.input, true);
    let observer: PerformanceObserver | undefined;
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) samples.longTasksMs.push(entry.duration);
      });
      observer.observe({ entryTypes: ['longtask'] }); samples.supportedLongTasks = true;
    }
    w.__freezeDiagnostics = { samples, stop() {
      cancelAnimationFrame(raf); document.removeEventListener('input', handlers.input, true); observer?.disconnect();
    } };
  });
}
async function observe(name: string, operation: () => Promise<void>) {
  phase = name; save();
  await installObservers();
  const started = performance.now();
  let error: unknown;
  try { await operation(); } catch (value) { error = value; }
  const elapsedMs = performance.now() - started;
  let browserMetrics: unknown;
  try {
    browserMetrics = await page.evaluate(() => {
      const probe = (window as any).__freezeDiagnostics;
      probe?.stop();
      const active = document.activeElement as HTMLElement | null;
      const rows = document.querySelectorAll('[data-testid="reference-account-manager"] .reference-manager-row').length;
      const memory = (performance as any).memory;
      return { ...probe?.samples, renderedRows: rows,
        observerPresent: Boolean(probe),
        focusedTag: active?.tagName, focusedLabel: active?.getAttribute('aria-label'),
        innerWidth, innerHeight, visualViewportHeight: window.visualViewport?.height,
        heap: memory ? { usedJSHeapSize: memory.usedJSHeapSize, totalJSHeapSize: memory.totalJSHeapSize,
          jsHeapSizeLimit: memory.jsHeapSizeLimit } : null,
        dialogs: Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).map(node => {
          const rect = node.getBoundingClientRect();
          return { role: node.getAttribute('role'), width: rect.width, height: rect.height,
            hidden: Boolean(node.closest('[hidden], [inert], [aria-hidden="true"]')) };
        }) };
    });
  } catch (value) { browserMetrics = { unavailable: String(value) }; }
  metrics.push({ type: 'renderedAction', phase: name, elapsedMs, browserMetrics,
    status: error ? 'FAIL' : 'PASS', error: error ? String(error) : null });
  save();
  if (error) throw error;
}
function deviceSample(label: string) {
  for (const [suffix, args] of [
    ['ime', ['shell', 'dumpsys', 'input_method']],
    ['memory', ['shell', 'dumpsys', 'meminfo', pkg]],
    ['frames', ['shell', 'dumpsys', 'gfxinfo', pkg, 'framestats']],
  ] as const) fs.writeFileSync(`${out}/${label}-${suffix}.txt`, adb(...args));
}
function imeShown() {
  const raw = adbText('shell', 'dumpsys', 'input_method');
  const match = raw.match(/\bmInputShown=(true|false)\b/);
  if (!match) {
    fs.writeFileSync(`${out}/${phase}-ime-unavailable.txt`, raw);
    throw new Error('IME state unavailable; Back priority cannot be asserted from focus alone');
  }
  return match[1] === 'true';
}
function financialProjection(snapshot: any) {
  return Object.fromEntries(['accounts', 'ledger', 'inventory', 'warehouses', 'currencies', 'cashboxes', 'accountGroups']
    .map(key => { assert(Array.isArray(snapshot[key]), `Missing authoritative ${key}`); return [key, snapshot[key]]; }));
}
const nameFor = (n: number) => `QA-Freeze-${String(n).padStart(5, '0')}`;
const invoice = () => page.getByTestId('invoice-modal');
const manager = () => page.getByTestId('reference-account-manager');
async function assertDraft(note: string) {
  await expect(invoice()).toBeVisible();
  await expect(invoice().getByLabel('بيان الفاتورة')).toHaveValue(note);
  await expect(invoice().getByLabel('عملة الفاتورة', { exact: true })).toHaveValue('دولار');
}
async function openManager() {
  await invoice().getByTestId('invoice-account-add').click();
  await expect(manager()).toBeVisible();
  await expect(manager().getByLabel('بحث الحساب المرجعي', { exact: true })).toHaveValue('');
  await expect(manager().getByRole('button', { name: 'إلغاء والعودة', exact: true })).toBeEnabled();
  await expect(manager().getByRole('button', { name: 'إضافة حساب', exact: true })).toBeEnabled();
}
async function closeInvoice() {
  await invoice().getByRole('button', { name: 'إغلاق', exact: true }).click();
  const prompt = page.getByTestId('invoice-unsaved-dialog');
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'تجاهل التعديلات', exact: true }).click();
  await expect(invoice()).toBeHidden();
  await expectFreshHome();
}
try {
  phase = 'verify_original_synthetic_fixture';
  await expectFreshHome();
  let snapshot = await native('getSnapshot', { workspaceId });
  assert.equal(snapshot.workspace.companyName, 'QA Home Android');
  assert.equal(snapshot.ledger.length, 2);
  assert(snapshot.ledger.every((entry: any) => /^home-qa-/.test(entry.id)));
  assert(snapshot.inventory.every((item: any) => /^QA Home Bolts/.test(item.name)));
  assert.equal(snapshot.accounts.filter((account: any) => /^QA-Freeze-/.test(account.name)).length, 0,
    'Never append to an existing unknown account fixture');
  fs.writeFileSync(`${out}/original-fixture.json`, JSON.stringify(snapshot));
  phase = 'fixture_usd_catalog';
  if (!snapshot.currencies.some((currency: any) => currency.name === 'دولار')) {
    const currencyResult = await native('saveCurrency', { workspaceId, payload: {
      name: 'دولار', symbol: 'USD', nameSecondary: '', ratePrimary: 1, rateSecondary: 1,
    } });
    assert(currencyResult.snapshot.currencies.some((currency: any) => currency.name === 'دولار'));
    assert.deepEqual(currencyResult.snapshot.ledger, snapshot.ledger, 'Currency fixture must not post documents');
    assert.deepEqual(currencyResult.snapshot.inventory, snapshot.inventory, 'Currency fixture must not change stock');
    await page.reload(); await expectFreshHome();
    snapshot = await native('getSnapshot', { workspaceId });
  }
  assert(snapshot.currencies.some((currency: any) => currency.name === 'دولار'));
  fs.writeFileSync(`${out}/fixture-with-usd-catalog.json`, JSON.stringify(snapshot));
  // Native readiness can create system accounts for a supported currency.
  // Retain them and report their actual count; never claim an empty database.
  const initialUsdAccounts = snapshot.accounts.filter((account: any) => account.currency === 'دولار').length;
  let inserted = 0;
  for (const target of [0, 1, 100, 1000, 10000]) {
    const scenario: Metric = { targetSyntheticAccounts: target, baselineUsdAccounts: initialUsdAccounts,
      source, status: 'STARTED', samples: 3, sqliteQueryLatency: 'NOT_INSTRUMENTED',
      emptyDatabaseClaim: false, exactSyntheticMatchScope: 'QA-Freeze-',
      peakNativeMemory: 'NOT_MEASURED; point samples retained',
      completeAccountActionAcceptance: 'NOT_CLAIMED; open/search/select/cancel/Back/child-editor cancellation only' };
    scenarios.push(scenario); save();
    phase = `accounts-${target}-fixture`;
    if (target > inserted) {
      const accounts = Array.from({ length: target - inserted }, (_, index) => ({
        name: nameFor(inserted + index + 1), category: 'clients', currency: 'دولار', openingBalance: 0,
      }));
      const before = snapshot;
      const result = await native('importAccountCards', { workspaceId, accounts });
      assert.equal(result.inserted, accounts.length); assert.equal(result.skipped, 0);
      assert.deepEqual(result.snapshot.ledger, before.ledger, 'Fixture import must not post financial documents');
      assert.deepEqual(result.snapshot.inventory, before.inventory, 'Account cards must not change stock');
      inserted = target;
      await observe(`accounts-${target}-reload-to-fresh-home`, async () => {
        await page.reload(); await expectFreshHome();
      });
    }
    snapshot = await native('getSnapshot', { workspaceId });
    assert.equal(snapshot.accounts.filter((a: any) => /^QA-Freeze-/.test(a.name)).length, target);
    const totalScoped = snapshot.accounts.filter((a: any) => a.currency === 'دولار').length;
    scenario.totalScopedAccounts = totalScoped;
    const expectedAccounts = snapshot.accounts.map((a: any) => ({ id: a.id, name: a.name, currency: a.currency }));
    fs.writeFileSync(`${out}/accounts-${target}-identities.json`, JSON.stringify(expectedAccounts));
    const before = financialProjection(snapshot);
    await page.getByTestId('home-action-sale').click();
    await expect(invoice()).toBeVisible();
    await expect(invoice().getByLabel('عملة الفاتورة', { exact: true }).locator('option').filter({ hasText: /^دولار$/ })).toHaveCount(1);
    await invoice().getByLabel('عملة الفاتورة', { exact: true }).selectOption('دولار');
    const note = `QA freeze preserved invoice ${target}`;
    await invoice().getByLabel('بيان الفاتورة').fill(note);
    await expect(page.getByTestId('invoice-draft-status')).toContainText('حُفظت المسودة');
    deviceSample(`accounts-${target}-before`);
    for (let sample = 0; sample < 3; sample++) {
      await observe(`accounts-${target}-open-${sample}`, async () => {
        await openManager();
        const rendered = await manager().locator('.reference-manager-row').count();
        assert(totalScoped ? rendered > 0 && rendered <= totalScoped : rendered === 0);
        metrics.push({ phase, type: 'listRenderSize', totalScopedAccounts: totalScoped, renderedRows: rendered });
      });
      await observe(`accounts-${target}-cancel-${sample}`, async () => {
        await manager().getByRole('button', { name: 'إلغاء والعودة', exact: true }).click();
        await expect(manager()).toBeHidden(); await assertDraft(note);
      });
    }
    await observe(`accounts-${target}-synthetic-scope-search`, async () => {
      await openManager();
      await manager().getByLabel('بحث الحساب المرجعي', { exact: true }).fill('QA-Freeze-');
      if (target <= 1) await expect(manager().locator('.reference-manager-row')).toHaveCount(target);
      else await expect(manager().locator('.reference-manager-row').first()).toBeVisible();
      const rendered = await manager().locator('.reference-manager-row').count();
      assert(target ? rendered > 0 && rendered <= target : rendered === 0);
      metrics.push({ phase, type: 'syntheticScopeRenderSize', logicalMatches: target, renderedRows: rendered,
        unfilteredScopedRows: totalScoped, baselineSystemRowsRetained: initialUsdAccounts });
      await manager().getByRole('button', { name: 'إلغاء والعودة', exact: true }).click();
      await expect(manager()).toBeHidden(); await assertDraft(note);
    });
    await observe(`accounts-${target}-search-native-input-cancel`, async () => {
      await openManager();
      const query = manager().getByLabel('بحث الحساب المرجعي', { exact: true });
      await query.click();
      await expect(query).toBeFocused();
      const targetName = target ? nameFor(target) : 'QA-Freeze-none';
      adb('shell', 'input', 'text', targetName);
      await expect(query).toHaveValue(targetName);
      await expect(manager().locator('.reference-manager-row')).toHaveCount(target ? 1 : 0);
      fs.writeFileSync(`${out}/accounts-${target}-search-ime.txt`, adb('shell', 'dumpsys', 'input_method'));
      await manager().getByRole('button', { name: 'إلغاء والعودة', exact: true }).click();
      await expect(manager()).toBeHidden(); await assertDraft(note);
    });
    await observe(`accounts-${target}-android-back`, async () => {
      await openManager();
      await expect.poll(imeShown, { timeout: 10_000, message: 'Back without IME requires IME hidden' }).toBe(false);
      adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
      await expect(manager()).toBeHidden(); await assertDraft(note);
    });
    await observe(`accounts-${target}-ime-back-priority`, async () => {
      await openManager();
      const query = manager().getByLabel('بحث الحساب المرجعي', { exact: true });
      await query.click();
      await expect(query).toBeFocused();
      await expect.poll(imeShown, { timeout: 10_000, message: 'IME must be visible before its Back assertion' }).toBe(true);
      fs.writeFileSync(`${out}/accounts-${target}-ime-before-back.txt`, adb('shell', 'dumpsys', 'input_method'));
      adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
      await expect.poll(imeShown, { timeout: 10_000 }).toBe(false);
      await expect(manager()).toBeVisible();
      adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
      await expect(manager()).toBeHidden(); await assertDraft(note);
    });
    await observe(`accounts-${target}-header-close`, async () => {
      await openManager();
      await manager().getByRole('button', { name: 'رجوع من إدارة الحساب المرجعي', exact: true }).click();
      await expect(manager()).toBeHidden(); await assertDraft(note);
    });
    await observe(`accounts-${target}-add-cancel`, async () => {
      await openManager();
      await manager().getByRole('button', { name: 'إضافة حساب', exact: true }).click();
      const editor = page.getByTestId('account-form-extended');
      await expect(editor).toBeVisible();
      await expect(editor.getByRole('heading', { name: 'إضافة حساب جديد', exact: true })).toBeVisible();
      await expect(editor.getByLabel('اسم الحساب', { exact: true })).toHaveValue('');
      await editor.getByRole('button', { name: 'إلغاء', exact: true }).click();
      await expect(editor).toBeHidden(); await expect(manager()).toBeVisible();
      await manager().getByRole('button', { name: 'إلغاء والعودة', exact: true }).click();
      await assertDraft(note);
    });
    if (target) {
      const targetName = nameFor(target);
      const targetId = snapshot.accounts.find((a: any) => a.name === targetName)?.id;
      assert(targetId);
      await observe(`accounts-${target}-edit-cancel`, async () => {
        await openManager();
        await manager().getByLabel('بحث الحساب المرجعي', { exact: true }).fill(targetName);
        await manager().getByRole('button', { name: `تعديل ${targetName}`, exact: true }).click();
        const editor = page.getByTestId('account-form-extended');
        await expect(editor).toBeVisible();
        await expect(editor.getByRole('heading', { name: 'تعديل بيانات حساب', exact: true })).toBeVisible();
        await expect(editor.getByLabel('اسم الحساب', { exact: true })).toHaveValue(targetName);
        await editor.getByRole('button', { name: 'إلغاء', exact: true }).click();
        await expect(editor).toBeHidden(); await expect(manager()).toBeVisible();
        await manager().getByRole('button', { name: 'إلغاء والعودة', exact: true }).click();
        await assertDraft(note);
      });
      await observe(`accounts-${target}-delete-cancel`, async () => {
        await openManager();
        await manager().getByLabel('بحث الحساب المرجعي', { exact: true }).fill(targetName);
        await manager().getByRole('button', { name: `حذف ${targetName}`, exact: true }).click();
        await expect(manager().getByRole('alertdialog')).toBeVisible();
        await manager().getByRole('button', { name: 'إلغاء الحذف', exact: true }).click();
        await manager().getByRole('button', { name: 'إلغاء والعودة', exact: true }).click();
        await assertDraft(note);
      });
      await observe(`accounts-${target}-select-return-stable-id`, async () => {
        await openManager();
        await manager().getByLabel('بحث الحساب المرجعي', { exact: true }).fill(targetName);
        await manager().getByRole('button', { name: `${targetName} — اختيار والعودة`, exact: true }).click();
        await expect(manager()).toBeHidden(); await assertDraft(note);
        const trigger = invoice().getByTestId('invoice-account-trigger');
        await expect(trigger).toContainText(targetName);
        await trigger.click();
        await expect(invoice().getByTestId('invoice-account-list').locator('[role="option"][aria-selected="true"]'))
          .toHaveAttribute('data-account-id', targetId);
        await invoice().locator('.nasqo-account-combo-close-text').click();
      });
    }
    // A real pointer/typing operation after modal close detects an invisible blocker.
    await invoice().getByLabel('بيان الفاتورة').click();
    await expect(invoice().getByLabel('بيان الفاتورة')).toBeFocused();
    await assertDraft(note);
    await closeInvoice();
    const after = await native('getSnapshot', { workspaceId });
    assert.deepEqual(financialProjection(after), before,
      'Selection/cancel/child-editor cancellation must preserve every authoritative financial/account field');
    fs.writeFileSync(`${out}/accounts-${target}-financial-before.json`, JSON.stringify(before));
    fs.writeFileSync(`${out}/accounts-${target}-financial-after.json`, JSON.stringify(financialProjection(after)));
    deviceSample(`accounts-${target}-after`);
    scenario.status = 'MEASURED_WITHOUT_PERFORMANCE_BUDGET';
    scenario.authoritativeProjectionEqual = true;
    scenario.nativeSqliteWholeTableOracle = 'NOT_EXECUTED; projection equality is not complete DB acceptance';
    snapshot = after;
    save();
  }
  assert.deepEqual(errors, []);
  phase = 'diagnostic_scenarios_complete'; save();
} catch (error) {
  errors.push(`${phase}: ${String(error)}`);
  const current = scenarios.at(-1);
  if (current) current.status = 'FAIL';
  save();
  fs.writeFileSync(`${out}/failure.txt`, `${String(error)}\n${error instanceof Error ? error.stack : ''}`);
  try { await page.screenshot({ path: `${out}/failure.png` }); } catch { /* Diagnostics must not replace the failure. */ }
  throw error;
} finally {
  try { fs.writeFileSync(`${out}/logcat.txt`, adb('logcat', '-d', '-t', '5000')); } catch { /* Original outcome retained. */ }
  const checksums = fs.readdirSync(out).filter(name => name !== 'SHA256SUMS').sort().map(name => {
    const file = path.join(out, name);
    return fs.statSync(file).isFile() ? `${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}  ${name}` : '';
  }).filter(Boolean);
  fs.writeFileSync(`${out}/SHA256SUMS`, `${checksums.join('\n')}\n`);
  await device.close();
}
