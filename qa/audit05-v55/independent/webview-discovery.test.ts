import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { discoverNasqoPage } from '../discover-nasqo-webview.ts';

const pkg = 'com.indexesstore.nasqo_pro_erp';
const header = 'USER PID PPID VSZ RSS WCHAN ADDR S NAME\n';
const mainRow = `u0_a216 2664 412 100000 12345 ep_poll 0 S ${pkg}\n`;
const foreignRow = 'u0_a217 4831 2664 110000 12345 ep_poll 0 S com.google.android.webview:sandboxed_process0\n';
const socket = '00000000: 00000002 00000000 00010000 0001 01 19837 @webview_devtools_remote_2664\n';
const root = path.resolve(import.meta.dirname, '../../..');
const sdkRoot = path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
const homeBaseline = '3fa2a120ef0510836bbc577e4315c608b8a7ed16:scripts/verify-android-home.ts';
const pr70Baseline = '2776bd4b1a8df5fd3ecb1e230f55e18e7600289b:qa/audit05-perf001/posix-recovery/run-installed.sh';
function requiredGitObject(spec: string): Buffer {
  try { return execFileSync('git', ['show', spec], { cwd: root }); }
  catch (error) { throw new Error(`Required immutable QA baseline is unavailable: ${spec}. Fetch complete CI history before this test.`, { cause: error }); }
}
const bundle = fs.readFileSync(path.join(sdkRoot, 'lib/coreBundle.js'), 'utf8');
const sha = (value: string | Buffer) => crypto.createHash('sha256').update(value).digest('hex');
function extract(signature: string) {
  const start = bundle.indexOf(`      ${signature} {`);
  assert(start >= 0 && bundle.indexOf(`      ${signature} {`, start + 1) === -1);
  const end = bundle.indexOf('\n      }', start) + '\n      }'.length;
  assert(end > start);
  return bundle.slice(start, end).trimStart();
}
const extractPkg = extract('async _extractPkg(pid)');
const refreshWebViews = extract('async _refreshWebViews()');
const selectWebView = extract('async webView(selector, options)');
const sdkEvidence: Record<string, unknown> = {
  sdkVersion: JSON.parse(fs.readFileSync(path.join(sdkRoot, 'package.json'), 'utf8')).version,
  bundleSha256: sha(bundle), nodeVersion: process.version,
  extractPkgSha256: sha(extractPkg), refreshWebViewsSha256: sha(refreshWebViews),
  clientSelectorSha256: sha(selectWebView), historicalCause: 'UNCONFIRMED; controlled fixtures only',
};

test('actual installed SDK function mislabels PID through substring, PPID and numeric-column matches', async () => {
  assert.equal(sdkEvidence.sdkVersion, '1.61.1');
  assert.equal(sdkEvidence.bundleSha256, '6be5c2ea035554e9b184b1dbc7aa5e7f1fb428dd1b5c202022858dcfae9bee27');
  const method = vm.runInNewContext(`({${extractPkg}})`);
  const cases = [
    ['exact', header + mainRow, pkg],
    ['pid-substring', header + mainRow + 'u0_a217 12664 412 100000 12345 ep_poll 0 S com.other.pid\n', 'com.other.pid'],
    ['ppid', header + mainRow + foreignRow, 'com.google.android.webview:sandboxed_process0'],
    ['numeric-column', header + mainRow + 'u0_a217 4831 412 100000 2664 ep_poll 0 S com.other.rss\n', 'com.other.rss'],
    ['target-last', header + foreignRow + mainRow, pkg],
  ];
  const results = [];
  for (const [name, ps, expected] of cases) {
    const commands: string[] = [];
    method._backend = { runCommand: async (command: string) => {
      commands.push(command); assert.equal(command, 'shell:ps -A | grep 2664');
      return execFileSync('grep', ['2664'], { input: ps });
    } };
    const actual = await method._extractPkg(2664);
    assert.equal(actual, expected);
    results.push({ name, ps, actual, commands });
  }
  sdkEvidence.collisionCases = results;
});

test('actual SDK refresh caches wrong package while the same socket remains', async () => {
  const server = vm.runInNewContext(`({${extractPkg},${refreshWebViews}})`, {
    _AndroidDevice: { Events: { WebViewAdded: 'added', WebViewRemoved: 'removed' } },
  });
  let ps = header + mainRow + foreignRow, sockets = socket;
  const commands: string[] = [];
  server._webViews = new Map(); server._isClosed = false; server.emit = () => {};
  server._backend = { runCommand: async (command: string) => {
    commands.push(command);
    if (command === 'shell:cat /proc/net/unix | grep webview_devtools_remote') return Buffer.from(sockets);
    assert.equal(command, 'shell:ps -A | grep 2664');
    return execFileSync('grep', ['2664'], { input: ps });
  } };
  await server._refreshWebViews();
  const first = { ...server._webViews.get('webview_devtools_remote_2664') };
  assert.equal(first.pkg, 'com.google.android.webview:sandboxed_process0');
  ps = header + mainRow;
  await server._refreshWebViews();
  assert.equal(server._webViews.get('webview_devtools_remote_2664').pkg, first.pkg);
  assert.equal(commands.filter(c => c.startsWith('shell:ps')).length, 1);
  sockets = ''; await server._refreshWebViews();
  sockets = socket; await server._refreshWebViews();
  assert.equal(server._webViews.get('webview_devtools_remote_2664').pkg, pkg);
  sdkEvidence.cacheReproduction = { first, correctedPsDidNotRelabel: true, socketRemovalAllowedRediscovery: true, commands };
});

test('actual SDK client and installed type select by socketName; pkg takes precedence and pid is unsupported', async () => {
  const client = vm.runInNewContext(`({${selectWebView}})`);
  const view = { pkg: () => 'com.other.wrong-label', pid: () => 2664, _socketName: () => 'webview_devtools_remote_2664' };
  client._webViews = new Map([['webview_devtools_remote_2664', view]]);
  const waits: unknown[] = [];
  client.waitForEvent = async (event: string, options: any) => {
    waits.push({ event, timeout: options.timeout, matchesExistingView: options.predicate(view) });
    throw new Error('Synthetic no-match; no real timeout elapsed');
  };
  await assert.rejects(client.webView({ pkg }, { timeout: 60000 }), /Synthetic no-match/);
  assert.equal(await client.webView({ socketName: 'webview_devtools_remote_2664' }, { timeout: 60000 }), view);
  await assert.rejects(client.webView({ pkg, socketName: 'webview_devtools_remote_2664' }, { timeout: 60000 }), /Synthetic no-match/);
  await assert.rejects(client.webView({ pid: 2664 }, { timeout: 60000 }), /Synthetic no-match/);
  const types = fs.readFileSync(path.join(sdkRoot, 'types/types.d.ts'), 'utf8');
  const selector = types.match(/webView\(selector: \{([\s\S]*?)\}, options\?:/);
  assert(selector); assert.match(selector[1], /socketName\?: string/); assert.doesNotMatch(selector[1], /pid\?:/);
  sdkEvidence.clientSelectorReproduction = { waits, exactSocketReturnsExistingView: true, publicSelectorHasSocketNameNotPid: true };
});

type Fixture = ReturnType<typeof harness>;
function harness(t: any) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nasqo-discovery-test-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const state = { time: 0, pidof: '2664\n', ps: header + mainRow + foreignRow, sockets: socket,
    serial: 'emulator-5554', sdkPid: 2664, sdkPkg: 'com.google.android.webview:sandboxed_process0', commandCost: 0 };
  const commands: { args: string[]; timeout: number }[] = [];
  const selections: any[] = [];
  let attachments = 0;
  const page = { testPage: true };
  const hooks: { select?: () => void; attach?: () => any; command?: () => void } = {};
  const view = { pid: () => state.sdkPid, pkg: () => state.sdkPkg, page: async () => {
    attachments++; return hooks.attach ? await hooks.attach() : page;
  } };
  const device = { serial: () => state.serial, webViews: () => [view], webView: async (selector: any, options: any) => {
    selections.push({ selector, timeout: options.timeout }); hooks.select?.(); return view;
  } };
  const dependencies = { now: () => state.time, sleep: async (ms: number) => { state.time += ms; },
    runAdb: (args: string[], timeout: number) => {
      assert(timeout > 0 && timeout <= 5000);
      assert.deepEqual(args.slice(0, 3), ['-s', 'emulator-5554', 'shell']);
      commands.push({ args, timeout }); state.time += state.commandCost; hooks.command?.();
      if (args[3] === 'pidof') return state.pidof;
      if (args[3] === 'ps') return state.ps;
      assert.deepEqual(args.slice(3), ['cat', '/proc/net/unix']); return state.sockets;
    } };
  const run = (packageName = pkg) => discoverNasqoPage(device as any, packageName, out, dependencies) as Promise<any>;
  const trace = () => JSON.parse(fs.readFileSync(path.join(out, fs.readdirSync(out).find(n => n.endsWith('.json'))!), 'utf8'));
  return { state, commands, selections, hooks, page, out, run, trace, attachments: () => attachments };
}

test('helper attaches only exact OS-verified NASQO socket despite incorrect SDK label', async t => {
  const h = harness(t); assert.equal(await h.run(), h.page);
  assert.deepEqual(h.selections, [{ selector: { socketName: 'webview_devtools_remote_2664' }, timeout: 60000 }]);
  assert.equal(h.attachments(), 1); assert.equal(h.commands.length, 9);
  assert.equal(h.trace().sdkPackageLabelMismatch, true);
  assert(fs.readdirSync(h.out).some(n => n.endsWith('-before-attach-ps.txt')));
  assert(fs.readdirSync(h.out).some(n => n.endsWith('-after-sockets.txt')));
});

// Exact rows captured after view.page() in Android run 49127605950, source
// 7361e248fa2eae9ff3e75acf4264695bae61690e. Only these socket rows are device
// evidence; the surrounding ADB/page lifecycle in these tests is controlled.
const capturedSockets = [
  { api: 30, pid: 3845,
    listener: '0000000000000000: 00000002 00000000 00010000 0001 01 81660 @webview_devtools_remote_3845',
    after: [
      '0000000000000000: 00000002 00000000 00010000 0001 01 81660 @webview_devtools_remote_3845',
      '0000000000000000: 00000003 00000000 00000000 0001 03 83410 @webview_devtools_remote_3845',
    ] },
  { api: 36, pid: 2910,
    listener: '0000000000000000: 00000002 00000000 00010000 0001 01 20626 @webview_devtools_remote_2910',
    after: [
      '0000000000000000: 00000003 00000000 00000000 0001 03 20755 @webview_devtools_remote_2910',
      '0000000000000000: 00000002 00000000 00010000 0001 01 20626 @webview_devtools_remote_2910',
    ] },
];
for (const fixture of capturedSockets) {
  test(`captured API ${fixture.api} listener plus accepted connection remains one eligible endpoint`, async t => {
    const h = harness(t);
    h.state.pidof = String(fixture.pid); h.state.sdkPid = fixture.pid; h.state.sdkPkg = pkg;
    h.state.ps = header + mainRow.replace('2664', String(fixture.pid));
    h.state.sockets = fixture.listener + '\n';
    h.hooks.attach = () => { h.state.sockets = fixture.after.join('\n') + '\n'; return h.page; };
    assert.equal(await h.run(), h.page);
    assert.equal(h.attachments(), 1);
    assert.deepEqual(h.selections[0].selector, { socketName: `webview_devtools_remote_${fixture.pid}` });
  });
}

test('connected-only exact rows never qualify as a listening endpoint', async t => {
  const h = harness(t); h.state.sockets = socket.replace('00010000 0001 01', '00000000 0001 03');
  await assert.rejects(h.run(), /60000ms deadline/);
  assert.equal(h.selections.length, 0); assert.equal(h.attachments(), 0);
});

test('a foreign listener cannot replace a connected-only NASQO endpoint', async t => {
  const h = harness(t);
  h.state.sockets = socket.replace('_2664', '_4831') + socket.replace('00010000 0001 01', '00000000 0001 03');
  await assert.rejects(h.run(), /60000ms deadline/);
  assert.equal(h.selections.length, 0); assert.equal(h.attachments(), 0);
});

for (const [name, row, error] of [
  ['malformed named row', socket.replace('00010000', '0001000Z'), /Malformed exact/],
  ['malformed listener state', socket.replace('0001 01', '0001 03'), /Malformed NASQO listening/],
  ['non-stream listener', socket.replace('0001 01', '0002 01'), /must be a stream/],
  ['two distinct listening inodes', socket + socket.replace('19837', '19838'), /Ambiguous exact/],
] as const) {
  test(`listener selection rejects ${name}`, async t => {
    const h = harness(t); h.state.sockets = row;
    await assert.rejects(h.run(), error);
    assert.equal(h.selections.length, 0); assert.equal(h.attachments(), 0);
  });
}

test('all discovery operations share one remaining 60000ms budget', async t => {
  const h = harness(t); h.state.commandCost = 100;
  assert.equal(await h.run(), h.page);
  assert.equal(h.selections[0].timeout, 59700); assert.equal(h.state.time, 900);
});

test('missing exact socket cannot select a PID substring or socket suffix', async t => {
  const h = harness(t); h.state.sockets = socket.replace('_2664', '_12664') + socket.replace('_2664', '_2664_extra');
  await assert.rejects(h.run(), /60000ms deadline/);
  assert.equal(h.state.time, 60000); assert.equal(h.selections.length, 0); assert.equal(h.attachments(), 0);
  assert.equal(h.trace().result, 'failed'); assert.equal(h.trace().sdkWebViewsAtEnd[0].pid, 2664);
});

test('no process remains pending only until original deadline, without timeout zero', async t => {
  const h = harness(t); h.state.pidof = '';
  await assert.rejects(h.run(), /60000ms deadline/);
  assert.equal(h.state.time, 60000); assert.equal(h.selections.length, 0);
  assert(h.commands.every(c => c.timeout > 0));
});

for (const [name, change, error] of [
  ['ambiguous main PIDs', (h: Fixture) => { h.state.pidof = '2664 7777\n'; }, /exactly one/],
  ['invalid PID token', (h: Fixture) => { h.state.pidof = '2664;false\n'; }, /Invalid pidof/],
  ['foreign exact PID', (h: Fixture) => { h.state.ps = header + mainRow.replace(pkg, 'com.other.foreign'); }, /must belong/],
  ['PID substring only', (h: Fixture) => { h.state.ps = header + mainRow.replace('2664', '12664'); }, /must occur once/],
  ['unknown ps columns', (h: Fixture) => { h.state.ps = 'unexpected format\n' + mainRow; }, /Unrecognized/],
  ['duplicate exact socket', (h: Fixture) => { h.state.sockets = socket + socket; }, /Ambiguous exact/],
] as const) {
  test(`helper fails closed for ${name}`, async t => {
    const h = harness(t); change(h); await assert.rejects(h.run(), error);
    assert.equal(h.selections.length, 0); assert.equal(h.attachments(), 0);
  });
}

test('wrong SDK view PID cannot attach', async t => {
  const h = harness(t); h.state.sdkPid = 4831;
  await assert.rejects(h.run(), /Selected WebView PID/); assert.equal(h.attachments(), 0);
});

test('process changes while waiting for WebView cannot attach', async t => {
  const h = harness(t); h.hooks.select = () => { h.state.pidof = '7777'; h.state.ps = header + mainRow.replace('2664', '7777'); };
  await assert.rejects(h.run(), /changed before WebView attachment/); assert.equal(h.attachments(), 0);
});

test('process change during actual page attachment cannot return a page', async t => {
  const h = harness(t); h.hooks.attach = () => { h.state.ps = header + mainRow.replace(pkg, 'com.other.foreign'); return h.page; };
  await assert.rejects(h.run(), /must belong/); assert.equal(h.attachments(), 1);
});

test('socket disappearance during page attachment fails closed', async t => {
  const h = harness(t); h.hooks.attach = () => { h.state.sockets = ''; return h.page; };
  await assert.rejects(h.run(), /socket disappeared during attachment/);
});

test('late WebView selection is rejected before page attachment', async t => {
  const h = harness(t); h.hooks.select = () => { h.state.time = 60001; };
  await assert.rejects(h.run(), /60000ms deadline/); assert.equal(h.attachments(), 0);
});

test('page attachment uses remaining deadline and rejects a hung attach', async t => {
  const h = harness(t); h.hooks.select = () => { h.state.time = 59999; };
  h.hooks.attach = () => new Promise(() => {});
  await assert.rejects(h.run(), /attachment exceeded its original 60000ms deadline/);
  assert.equal(h.attachments(), 1);
});

test('page resolving after shared deadline is rejected', async t => {
  const h = harness(t); h.hooks.attach = () => { h.state.time = 60001; return h.page; };
  await assert.rejects(h.run(), /60000ms deadline/);
});

test('ADB error remains the original failure and SDK labels are captured', async t => {
  const h = harness(t), original = new Error('synthetic ADB transport failure');
  h.hooks.command = () => { throw original; };
  await assert.rejects(h.run(), e => e === original);
  assert.match(h.trace().error, /synthetic ADB transport failure/);
  assert.equal(h.trace().sdkWebViewsAtEnd[0].pkg, h.state.sdkPkg);
});

test('helper rejects foreign package and non-emulator before shell commands', async t => {
  const h = harness(t); await assert.rejects(h.run('com.other.app'), /restricted to NASQO/);
  h.state.serial = 'physical-device'; await assert.rejects(h.run(), /isolated CI emulator/);
  assert.equal(h.commands.length, 0);
});

test('proposal preserves every original Home assertion and PR70 POSIX runner bytes', () => {
  const original = requiredGitObject(homeBaseline).toString();
  let proposed = fs.readFileSync(path.join(root, 'scripts/verify-android-home.ts'), 'utf8');
  assert.equal(proposed.slice(proposed.indexOf('async function command')), original.slice(original.indexOf('async function command')));
  proposed = proposed.replace("\nimport { discoverNasqoPage } from '../qa/audit05-v55/discover-nasqo-webview.ts';", '')
    .replace("\n    ['ps.txt', ['shell', 'ps', '-A']],\n    ['pidof-nasqo.txt', ['shell', 'pidof', pkg]],", '')
    .replace('    const page=await discoverNasqoPage(device,pkg,out);', '    const view=await device.webView({pkg},{timeout:60000});\n    const page=await view.page();');
  assert.equal(proposed, original);
  const gitBlob = (bytes: Buffer) => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  assert.equal(gitBlob(Buffer.from(original)), '3a082d21396435081868295e14299fbf61d5f2bf');
  const originalRunner = requiredGitObject(pr70Baseline);
  assert.deepEqual(fs.readFileSync(path.join(root, 'qa/audit05-v55/pr70/run-installed.sh')), originalRunner);
  assert.equal(gitBlob(originalRunner), '2edc719d532a7fcf46dfa187bc890a0c6bfd2c3c');
});

test.after(() => {
  fs.mkdirSync(path.join(root, 'qa-evidence/audit05-v55'), { recursive: true });
  fs.writeFileSync(path.join(root, 'qa-evidence/audit05-v55/webview-discovery-sdk-reproduction.json'), JSON.stringify(sdkEvidence, null, 2));
});
