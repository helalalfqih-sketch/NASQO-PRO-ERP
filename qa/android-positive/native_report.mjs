// Query the installed debug app's own AccountingEngine with the persisted controller
// objects it loaded on cold start. This diagnostic does not write to the workspace.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const [suffix, accountId] = process.argv.slice(2);
assert(['back', 'sqlite'].includes(suffix));
const out = 'home-android-evidence';
const adb = (...args) => execFileSync('adb', args, {encoding:'utf8', timeout:25000}).trim();
assert.match(adb('get-serialno'), /^emulator-\d+$/);
const pkg = 'com.indexesstore.nasqo_pro_erp';
const pid = adb('shell', 'pidof', pkg);
assert.match(pid, /^\d+$/);
const logs = adb('logcat', '-d', '--pid=' + pid, '-s', 'flutter:I', 'DartVM:I');
const endpoint = logs.match(/Dart VM service is listening on (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)/i);
assert(endpoint, 'Cold debug process must advertise its Dart service');
const address = new URL(endpoint[1]);
const localPort = adb('forward', 'tcp:0', 'tcp:' + address.port);
assert.match(localPort, /^\d+$/);
const wsAddress = new URL('ws', address);
wsAddress.protocol = 'ws:';
wsAddress.port = localPort;
const ws = new WebSocket(wsAddress);
const pending = new Map();
let seq = 0;
ws.onmessage = ({data}) => {
  const msg = JSON.parse(data);
  const waiter = pending.get(msg.id);
  if (!waiter) return;
  pending.delete(msg.id);
  clearTimeout(waiter.timer);
  if (msg.error) waiter.reject(new Error(waiter.method + ': ' + JSON.stringify(msg.error)));
  else waiter.resolve(msg.result);
};
function rpc(method, params={}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {pending.delete(id); reject(new Error('Timeout in ' + method));}, 18000);
    pending.set(id, {method, resolve, reject, timer});
    ws.send(JSON.stringify({jsonrpc:'2.0', id, method, params}));
  });
}
try {
  await new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error('Dart service handshake timeout')), 15000);
    ws.onopen = () => {clearTimeout(timer); resolve();};
    ws.onerror = () => {clearTimeout(timer); reject(new Error('Dart service connection failed'));};
  });
  const vm = await rpc('getVM');
  const main = vm.isolates.find(x => x.name === 'main') ?? vm.isolates.find(x => !x.isSystemIsolate);
  assert(main);
  const call = (method, args) => rpc(method, {isolateId: main.id, ...args});
  const get = (ref) => call('getObject', {objectId:ref.id});
  const iso = await call('getIsolate', {});
  async function appClass(path, name) {
    const lib = iso.libraries.find(l => l.uri === 'package:nasqo_pro_erp/' + path);
    assert(lib, 'Dart library missing: ' + path);
    const cls = (await get(lib)).classes.find(c => c.name === name);
    assert(cls, 'Dart class missing: ' + name);
    return cls;
  }
  const field = (obj, name) => {
    const value = obj.fields.find(f => f.decl.name === name)?.value;
    assert(value, 'Missing VM field ' + name);
    return value;
  };
  const controllerClass = await appClass('state/erp_controller.dart','ErpController');
  const engineClass = await appClass('services/accounting_engine.dart','AccountingEngine');
  const live = await call('getInstances', {objectId:controllerClass.id, limit:3});
  assert.equal(live.totalCount, 1, 'Expected the single live application controller');
  let ctl;
  for (let i=0; i<20; ++i) {
    ctl = await get(live.instances[0]);
    if (field(ctl,'dbReady').valueAsString === 'true') break;
    await delay(250);
  }
  assert.equal(field(ctl,'dbReady').valueAsString,'true');
  const ledger = field(ctl,'ledger');
  const ledgerValues = await Promise.all((await get(ledger)).elements.map(get));
  assert.equal(ledgerValues.length,2);
  const entry = ledgerValues.find(e => field(e,'id').valueAsString === 'home-qa-debit');
  assert(entry);
  assert.equal(field(entry,'accountId').valueAsString,accountId);
  assert.equal(Number(field(entry,'amount').valueAsString),320);
  assert.equal(Number(field(entry,'exchangeRate').valueAsString),0.00001);
  const accounts = await Promise.all((await get(field(ctl,'accounts'))).elements.map(get));
  const account = accounts.find(a => field(a,'id').valueAsString === accountId);
  assert(account);
  const marker = 'QA destination only ' + suffix;
  assert(!accounts.some(a => field(a,'name').valueAsString === marker));

  const invoke = (obj, selector, args=[]) => call('invoke', {
    targetId:obj.id, selector, argumentIds:args.map(ref=>ref.id), disableBreakpoints:true
  });
  const summary = await get(await invoke(engineClass,'computeAccountSummary',[account,ledger]));
  async function exact(name) {
    const result = await invoke(field(summary,name),'toExactString');
    assert.equal(result.kind,'String');
    return result.valueAsString;
  }
  const debit = await exact('debitTotalExact');
  const credit = await exact('creditTotalExact');
  const net = await exact('netBalanceExact');
  assert.deepEqual([debit,credit,net],['0.0032','0','-0.0032']);
  fs.writeFileSync(out + '/native-report-' + suffix + '.json', JSON.stringify({
    engine:'AccountingEngine.computeAccountSummary', platform:'installed-debug-Dart-VM', pid,
    accountId, entryId:'home-qa-debit', amount:field(entry,'amount').valueAsString,
    exchangeRate:field(entry,'exchangeRate').valueAsString, debit, credit, net, ledgerRows:ledgerValues.length
  },null,2));
} finally {
  ws.close();
  adb('forward','--remove','tcp:' + localPort);
}
