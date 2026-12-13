/** QA-only discovery; product behavior and Home assertions are unchanged. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { AndroidDevice, Page } from '@playwright/test';

const NASQO_PACKAGE = 'com.indexesstore.nasqo_pro_erp';
const DISCOVERY_TIMEOUT_MS = 60_000;
let attempt = 0;
type Device = Pick<AndroidDevice, 'serial' | 'webView' | 'webViews'>;
type Dependencies = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  runAdb?: (args: string[], timeout: number) => string;
};
type Observation = { pidof: string; ps: string; sockets: string };

function runAdb(args: string[], timeout: number): string {
  try {
    return execFileSync('adb', args, { timeout, maxBuffer: 8 * 1024 * 1024 }).toString();
  } catch (error) {
    const result = error as { status?: number; stdout?: Buffer; stderr?: Buffer };
    // Android pidof uses status 1 for no matching process. All other ADB errors fail.
    if (args.at(-2) === 'pidof' && result.status === 1 &&
        !result.stdout?.toString().trim() && !result.stderr?.toString().trim()) return '';
    throw error;
  }
}

function verifiedPid(raw: Observation, pkg: string): number | undefined {
  const pids = raw.pidof.trim().split(/\s+/).filter(Boolean);
  if (pids.length === 0) return undefined;
  assert.equal(pids.length, 1, 'Expected exactly one NASQO main process');
  assert.match(pids[0], /^[1-9]\d*$/, 'Invalid pidof response');
  const pid = Number(pids[0]);
  assert(Number.isSafeInteger(pid), 'PID must be a safe positive integer');
  const lines = raw.ps.trim().split(/\r?\n/);
  const columns = lines.shift()!.trim().split(/\s+/);
  const pidColumn = columns.indexOf('PID'), nameColumn = columns.indexOf('NAME');
  assert(pidColumn >= 0 && nameColumn >= 0, 'Unrecognized Android ps columns');
  const rows = lines.map(line => line.trim().split(/\s+/))
    .filter(row => row[pidColumn] === String(pid));
  assert.equal(rows.length, 1, 'Exact NASQO PID must occur once in ps');
  assert.equal(rows[0][nameColumn], pkg, 'Exact PID must belong to the NASQO main process');
  return pid;
}

function hasExactSocket(raw: string, socketName: string): boolean {
  const rows = raw.split(/\r?\n/).map(line => line.trim().split(/\s+/))
    .filter(columns => columns.at(-1) === `@${socketName}`);
  let listeners = 0;
  for (const columns of rows) {
    assert(columns.length === 8 && /^[\da-f]+:$/i.test(columns[0]) &&
      columns.slice(1, 4).every(value => /^[\da-f]{8}$/i.test(value)) &&
      /^[\da-f]{4}$/i.test(columns[4]) && /^[\da-f]{2}$/i.test(columns[5]) &&
      /^\d+$/.test(columns[6]), 'Malformed exact NASQO WebView socket row');
    assert.equal(columns[4], '0001', 'NASQO WebView endpoint must be a stream socket');
    const flags = Number.parseInt(columns[3], 16);
    assert(flags === 0 || flags === 0x10000, 'Unrecognized NASQO socket flags');
    if (flags === 0x10000) {
      assert.equal(columns[5], '01', 'Malformed NASQO listening socket state');
      listeners++;
    }
    // Accepted stream connections repeat the bound name with flags=0/state=03.
    // Only the listening endpoint is a candidate; connected rows do not add one.
  }
  assert(listeners <= 1, 'Ambiguous exact NASQO WebView listening socket');
  return listeners === 1;
}

export async function discoverNasqoPage(
  device: Device, pkg: string, out: string, dependencies: Dependencies = {},
): Promise<Page> {
  const now = dependencies.now ?? (() => performance.now());
  const sleep = dependencies.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const adb = dependencies.runAdb ?? runAdb;
  const started = now(), deadline = started + DISCOVERY_TIMEOUT_MS;
  const remaining = () => {
    const value = Math.floor(deadline - now());
    assert(value > 0, 'NASQO WebView discovery exceeded its original 60000ms deadline');
    return value;
  };
  assert.equal(pkg, NASQO_PACKAGE, 'This helper is restricted to NASQO');
  const serial = device.serial();
  assert.match(serial, /^emulator-\d+$/, 'An isolated CI emulator is required');
  fs.mkdirSync(out, { recursive: true });
  const prefix = `${out}/webview-discovery-${++attempt}`;
  const metadata = () => device.webViews().map(view => ({ pid: view.pid(), pkg: view.pkg() }));
  const trace: Record<string, unknown> = { package: pkg, serial, deadlineMs: DISCOVERY_TIMEOUT_MS,
    observedAt: new Date().toISOString(), sdkWebViewsAtStart: metadata(), result: 'pending' };
  let before: Observation | undefined, beforeAttach: Observation | undefined, after: Observation | undefined;
  const observe = (): Observation => {
    const shell = (...args: string[]) => adb(['-s', serial, 'shell', ...args], Math.min(5000, remaining()));
    return { pidof: shell('pidof', pkg), ps: shell('ps', '-A'), sockets: shell('cat', '/proc/net/unix') };
  };
  const persist = () => {
    for (const [phase, observation] of [['before', before], ['before-attach', beforeAttach], ['after', after]] as const) {
      if (!observation) continue;
      for (const [name, content] of Object.entries(observation)) fs.writeFileSync(`${prefix}-${phase}-${name}.txt`, content);
    }
    trace.elapsedMs = now() - started;
    trace.sdkWebViewsAtEnd = metadata();
    fs.writeFileSync(`${prefix}.json`, JSON.stringify(trace, null, 2));
  };
  try {
    while (true) {
      before = observe();
      trace.beforeObservedAtMs = now() - started;
      const pid = verifiedPid(before, pkg);
      const socketName = pid === undefined ? undefined : `webview_devtools_remote_${pid}`;
      if (socketName && hasExactSocket(before.sockets, socketName)) {
        trace.pid = pid; trace.socketName = socketName;
        trace.sdkWebViewsBeforeSelection = metadata();
        trace.selectionStartedAtMs = now() - started;
        // Playwright 1.61.1 supports socketName; passing pkg too would take precedence.
        const view = await device.webView({ socketName }, { timeout: remaining() });
        trace.selectionCompletedAtMs = now() - started;
        remaining();
        assert.equal(view.pid(), pid, 'Selected WebView PID must match the verified main process');
        beforeAttach = observe();
        trace.beforeAttachObservedAtMs = now() - started;
        assert.equal(verifiedPid(beforeAttach, pkg), pid, 'NASQO process changed before WebView attachment');
        assert(hasExactSocket(beforeAttach.sockets, socketName), 'NASQO socket disappeared before attachment');
        let timer: ReturnType<typeof setTimeout> | undefined;
        let page: Page;
        try {
          page = await Promise.race([
            view.page(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('NASQO WebView attachment exceeded its original 60000ms deadline')), remaining());
            }),
          ]);
        } finally { if (timer !== undefined) clearTimeout(timer); }
        remaining();
        after = observe();
        trace.afterAttachObservedAtMs = now() - started;
        assert.equal(verifiedPid(after, pkg), pid, 'NASQO process changed during WebView attachment');
        assert(hasExactSocket(after.sockets, socketName), 'NASQO socket disappeared during attachment');
        trace.sdkPackageLabel = view.pkg();
        trace.sdkPackageLabelMismatch = view.pkg() !== pkg;
        trace.result = 'selected-exact-verified-socket';
        persist();
        remaining();
        return page;
      }
      await sleep(Math.min(250, remaining()));
    }
  } catch (error) {
    trace.result = 'failed'; trace.error = String(error); trace.failedAtMs = now() - started;
    try { persist(); } catch (diagnosticError) { console.error('WebView discovery diagnostics failed', diagnosticError); }
    throw error;
  }
}
