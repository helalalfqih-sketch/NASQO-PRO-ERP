import test from 'node:test';
import assert from 'node:assert/strict';
import { NasqoHybridBridge, HybridBridgeError } from '../../../src/hybrid/bridge.ts';
import { HYBRID_PROTOCOL_VERSION } from '../../../src/hybrid/contracts.ts';

// Non-implementing reviewer: focused boundary extensions for the two original
// PR67 assertions. These synthetic transports do not certify Android or SQLite.
type Request = { requestId: string; action: string; payload: any };
const payload = {workspaceId: 'local-erp-workspace', forceRefresh: true};
const options = {timeoutMs: 1500};
function fixture() {
  const bridge = new NasqoHybridBridge();
  const sent: Request[] = [];
  bridge.setTransportForTesting({postMessage(raw) { sent.push(JSON.parse(raw)); }});
  const respond = (request: Request, data: unknown, action: string | undefined = request.action, ok = true) =>
    bridge.handleInbound({protocolVersion: HYBRID_PROTOCOL_VERSION, kind: 'response',
      requestId: request.requestId, ...(action === undefined ? {} : {action}), ok,
      ...(ok ? {data} : {error: {code: 'VALIDATION_ERROR', message: 'Invalid account'}})});
  const drain = () => {
    for (const request of sent) respond(request, {workspaceId: payload.workspaceId});
  };
  return {bridge, sent, respond, drain};
}

for (const [label, invalidSample, validSample] of [
  ['positive infinity', Infinity, null],
  ['negative infinity', -Infinity, null],
  ['nested nonfinite array', {values: [1, NaN]}, {values: [1, null]}],
] as const) {
  test(`every caller rejects ${label} before a coalescing lookup`, async () => {
    const h = fixture();
    try {
      const valid = h.bridge.invoke('getSnapshot', {...payload, sample: validSample} as any, options);
      const invalid = h.bridge.invoke('getSnapshot', {...payload, sample: invalidSample} as any, options);
      const results = Promise.allSettled([valid, invalid]);
      h.drain();
      const settled = await results;
      assert.equal(settled[0].status, 'fulfilled');
      assert.equal(settled[1].status, 'rejected');
      if (settled[1].status === 'rejected') {
        assert.ok(settled[1].reason instanceof HybridBridgeError);
        assert.equal(settled[1].reason.code, 'VALIDATION_ERROR');
      }
      assert.equal(h.sent.length, 1, 'invalid request must not reach native');
    } finally { h.bridge.resetForTesting(); }
  });
}

test('omitted forbidden property cannot bypass envelope validation through the same JSON identity', async () => {
  const h = fixture();
  try {
    const valid = h.bridge.invoke('getSnapshot', payload, options);
    const invalid = h.bridge.invoke('getSnapshot', {...payload, sql: undefined} as any, options);
    const results = Promise.allSettled([valid, invalid]);
    h.drain();
    const [first, second] = await results;
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected');
    assert.equal(h.sent.length, 1);
  } finally { h.bridge.resetForTesting(); }
});

test('circular payload rejects without native dispatch or poisoning a valid concurrent read', async () => {
  const h = fixture();
  try {
    const circular: any = {...payload}; circular.self = circular;
    const valid = h.bridge.invoke('getSnapshot', payload, options);
    const invalid = h.bridge.invoke('getSnapshot', circular, options);
    const results = Promise.allSettled([valid, invalid]);
    h.drain();
    const [first, second] = await results;
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected');
    assert.equal(h.sent.length, 1);
  } finally { h.bridge.resetForTesting(); }
});

test('successful actionless legacy ACK separates pre-ACK and post-ACK reads while deduplicating each fresh cohort', async () => {
  const h = fixture();
  try {
    const write = h.bridge.invoke('saveAccount', {workspaceId: payload.workspaceId,
      payload: {name: 'Synthetic reviewer account', category: 'clients', currency: 'ريال'}}, options);
    const before = h.bridge.invoke('getSnapshot', payload, options);
    const beforeDuplicate = h.bridge.invoke('getSnapshot', {...payload}, options);
    assert.equal(h.sent.length, 2);
    assert.equal(h.bridge.handleInbound({protocolVersion: HYBRID_PROTOCOL_VERSION, kind: 'response',
      requestId: h.sent[0].requestId, ok: true, data: {id: 'synthetic-reviewer-account'}}), true);
    await write;
    const after = h.bridge.invoke('getSnapshot', payload, options);
    const afterDuplicate = h.bridge.invoke('getSnapshot', {...payload}, options);
    const results = Promise.all([before, beforeDuplicate, after, afterDuplicate]);
    const actions = h.sent.map(q => q.action);
    h.respond(h.sent[1], {revision: 1});
    if (h.sent[2]) h.respond(h.sent[2], {revision: 2});
    const values = await results;
    assert.deepEqual(actions, ['saveAccount', 'getSnapshot', 'getSnapshot']);
    assert.deepEqual(values, [{revision: 1}, {revision: 1}, {revision: 2}, {revision: 2}]);
  } finally { h.bridge.resetForTesting(); }
});

test('wrong action ACK cannot unlock financial state or create a false completed-mutation boundary', async () => {
  const h = fixture();
  try {
    const write = h.bridge.invoke('saveAccount', {workspaceId: payload.workspaceId,
      payload: {name: 'Synthetic reviewer account', category: 'clients', currency: 'ريال'}},
      {...options, dedupeKey: 'reviewer-lock'});
    const before = h.bridge.invoke('getSnapshot', payload, options);
    assert.equal(h.respond(h.sent[0], {id: 'wrong'}, 'getSnapshot'), false);
    assert.equal(h.bridge.isFinancialOperationInFlight('reviewer-lock'), true);
    const afterWrongAck = h.bridge.invoke('getSnapshot', payload, options);
    assert.equal(h.sent.length, 2);
    h.respond(h.sent[0], {id: 'confirmed'});
    await write;
    const afterRealAck = h.bridge.invoke('getSnapshot', payload, options);
    const results = Promise.all([before, afterWrongAck, afterRealAck]);
    const count = h.sent.length;
    h.drain();
    await results;
    assert.equal(count, 3, 'only successful correlated mutation ACK advances freshness');
    assert.equal(h.bridge.isFinancialOperationInFlight('reviewer-lock'), false);
  } finally { h.bridge.resetForTesting(); }
});

test('coalescing identity follows the validated wire payload when custom serialization changes between serializations', async () => {
  const h = fixture();
  try {
    function body(version: number) {
      let calls = 0;
      return {...payload, sample: {toJSON() { return ++calls === 1 ? 'same-first-serialization' : version; }}};
    }
    const a = h.bridge.invoke('getSnapshot', body(1) as any, options);
    const b = h.bridge.invoke('getSnapshot', body(2) as any, options);
    const results = Promise.all([a, b]);
    const messages = h.sent.map(q => q.payload);
    h.drain();
    await results;
    assert.equal(messages.length, 2, 'different validated native payloads must retain different request identities');
    assert.deepEqual(messages.map(q => q.sample), [1, 2]);
  } finally { h.bridge.resetForTesting(); }
});
