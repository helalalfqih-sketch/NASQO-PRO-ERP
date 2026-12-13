import test from 'node:test';
import assert from 'node:assert/strict';
import { NasqoHybridBridge, HybridBridgeError } from '../src/hybrid/bridge.ts';
import { HYBRID_PROTOCOL_VERSION } from '../src/hybrid/contracts.ts';

// Independent protocol boundary assertions for optional conditional reads.
// Synthetic transport only: these do not certify SQLite, Android, or latency.
const workspaceId = 'local-erp-workspace';
const revisionA = 'a'.repeat(64), revisionB = 'b'.repeat(64);
const payload = {workspaceId, forceRefresh: true, knownRevision: revisionA};
const options = {timeoutMs: 1500};
type Request = {requestId: string; action: string; payload: any};

function fixture() {
  const bridge = new NasqoHybridBridge();
  const sent: Request[] = [];
  bridge.setTransportForTesting({postMessage(raw) { sent.push(JSON.parse(raw)); }});
  const respond = (q: Request, data: unknown, actionless = false) =>
    bridge.handleInbound({protocolVersion: HYBRID_PROTOCOL_VERSION, kind: 'response',
      requestId: q.requestId, ...(actionless ? {} : {action: q.action}), ok: true, data});
  return {bridge, sent, respond};
}

test('identical valid conditional reads coalesce concurrently, then a completed refresh obtains a new request', async () => {
  const h = fixture();
  try {
    const a = h.bridge.invoke('getSnapshotDelta', payload, options);
    const b = h.bridge.invoke('getSnapshotDelta', {...payload}, options);
    const count = h.sent.length;
    for (const q of h.sent) h.respond(q, {workspaceId, revision: revisionA, unchanged: true});
    const results = await Promise.all([a, b]);
    assert.equal(count, 1, 'concurrent identical delta reads must dispatch once');
    assert.deepEqual(results, [0, 1].map(() => ({workspaceId, revision: revisionA, unchanged: true})));
    const later = h.bridge.invoke('getSnapshotDelta', {...payload}, options);
    assert.equal(h.sent.length, 2, 'completed delta reads are not a bridge response cache');
    assert.notEqual(h.sent[0].requestId, h.sent[1].requestId);
    h.respond(h.sent[1], {workspaceId, revision: revisionA, unchanged: true});
    await later;
  } finally { h.bridge.resetForTesting(); }
});

test('full and conditional reads with identical payload/options never share command identity', async () => {
  const h = fixture();
  try {
    const common = {workspaceId, forceRefresh: true};
    const full = h.bridge.invoke('getSnapshot', common, options);
    const delta = h.bridge.invoke('getSnapshotDelta', {...common}, options);
    const actions = h.sent.map(q => q.action);
    for (const q of h.sent) h.respond(q, {responseFor: q.action});
    const values = await Promise.all([full, delta]);
    assert.deepEqual(actions, ['getSnapshot', 'getSnapshotDelta']);
    assert.deepEqual(values, [{responseFor: 'getSnapshot'}, {responseFor: 'getSnapshotDelta'}]);
  } finally { h.bridge.resetForTesting(); }
});

test('nonfinite conditional input cannot join the valid null-revision JSON identity', async () => {
  const h = fixture();
  try {
    // Native treats null knownRevision as absent. NaN is never a valid input.
    const valid = h.bridge.invoke('getSnapshotDelta', {...payload, knownRevision: null} as any, options);
    const invalid = h.bridge.invoke('getSnapshotDelta', {...payload, knownRevision: NaN} as any, options);
    const results = Promise.allSettled([valid, invalid]);
    for (const q of h.sent) h.respond(q, {workspaceId, revision: revisionA, unchanged: false, snapshot: {}});
    const [first, second] = await results;
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected');
    if (second.status === 'rejected') {
      assert.ok(second.reason instanceof HybridBridgeError);
      assert.equal(second.reason.code, 'VALIDATION_ERROR');
    }
    assert.equal(h.sent.length, 1, 'invalid input must not reach native');
  } finally { h.bridge.resetForTesting(); }
});

test('different known revisions and timeout semantics retain separate conditional request identities', async () => {
  const h = fixture();
  try {
    const a = h.bridge.invoke('getSnapshotDelta', payload, options);
    const b = h.bridge.invoke('getSnapshotDelta', {...payload, knownRevision: revisionB}, options);
    const c = h.bridge.invoke('getSnapshotDelta', {...payload}, {timeoutMs: 1600});
    const count = h.sent.length;
    for (const [index, q] of h.sent.entries()) h.respond(q, {resultIndex: index});
    const results = await Promise.all([a, b, c]);
    assert.equal(count, 3);
    assert.deepEqual(results, [{resultIndex: 0}, {resultIndex: 1}, {resultIndex: 2}]);
    assert.equal(new Set(h.sent.map(q => q.requestId)).size, 3);
  } finally { h.bridge.resetForTesting(); }
});

test('post-ACK conditional reads cannot share a pre-ACK result on modern or actionless event-optional hosts', async () => {
  for (const actionless of [false, true]) {
    const h = fixture();
    try {
      const write = h.bridge.invoke('saveAccount', {workspaceId,
        payload: {name: 'Independent synthetic account', category: 'clients', currency: 'ريال'}}, options);
      const before = h.bridge.invoke('getSnapshotDelta', payload, options);
      h.respond(h.sent[0], {id: 'independent-synthetic-account'}, actionless);
      await write;
      const after = h.bridge.invoke('getSnapshotDelta', {...payload}, options);
      const results = Promise.all([before, after]);
      const actions = h.sent.map(q => q.action);
      for (const [index, q] of h.sent.entries()) {
        if (q.action === 'getSnapshotDelta') h.respond(q, {workspaceId,
          revision: index === 1 ? revisionA : revisionB, unchanged: index === 1}, actionless);
      }
      const values = await results;
      assert.deepEqual(actions, ['saveAccount', 'getSnapshotDelta', 'getSnapshotDelta']);
      assert.deepEqual(values, [{workspaceId, revision: revisionA, unchanged: true},
        {workspaceId, revision: revisionB, unchanged: false}]);
    } finally { h.bridge.resetForTesting(); }
  }
});
