import test from 'node:test';
import assert from 'node:assert/strict';
import { NasqoHybridBridge } from '../../src/hybrid/bridge.ts';
import { HYBRID_PROTOCOL_VERSION } from '../../src/hybrid/contracts.ts';

// Boundary-only synthetic transport. These tests do not claim installed Android
// execution, a financial database mutation, or a measured Home improvement.
function fixture() {
  const bridge = new NasqoHybridBridge();
  const sent: Array<{requestId: string; action: string}> = [];
  bridge.setTransportForTesting({postMessage(raw) { sent.push(JSON.parse(raw)); }});
  const respond = (q: {requestId: string; action: string}, data: unknown) =>
    bridge.handleInbound({protocolVersion: HYBRID_PROTOCOL_VERSION, kind: 'response',
      requestId: q.requestId, action: q.action, ok: true, data});
  return {bridge, sent, respond};
}
const workspaceId = 'local-erp-workspace';
const options = {timeoutMs: 1500};

test('invalid nonfinite read payload must be rejected even when its JSON key collides with an in-flight valid read', async () => {
  const h = fixture();
  try {
    const valid = h.bridge.invoke('getSnapshot', {workspaceId, forceRefresh: true, sample: null} as any, options);
    const invalid = h.bridge.invoke('getSnapshot', {workspaceId, forceRefresh: true, sample: NaN} as any, options);
    // Observe every rejection immediately; drain requests before asserting.
    const results = Promise.allSettled([valid, invalid]);
    for (const request of h.sent) h.respond(request, {workspaceId, syntheticVersion: 1});
    const [first, second] = await results;
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected', 'An in-flight read must not bypass the original finite-number validation');
    assert.equal(h.sent.length, 1, 'Invalid read must not reach the native transport');
  } finally { h.bridge.resetForTesting(); }
});

test('read requested after a write acknowledgement cannot join a read started before that acknowledgement on an event-optional host', async () => {
  const h = fixture();
  try {
    const write = h.bridge.invoke('saveAccount', {
      workspaceId, payload: {name: 'Synthetic QA Account', category: 'clients', currency: 'ريال'},
    }, options);
    const beforeAck = h.bridge.invoke('getSnapshot', {workspaceId, forceRefresh: true}, options);
    h.respond(h.sent[0], {id: 'synthetic-account'});
    await write;
    const afterAck = h.bridge.invoke('getSnapshot', {workspaceId, forceRefresh: true}, options);
    const results = Promise.allSettled([beforeAck, afterAck]);
    const actions = h.sent.map(request => request.action);
    for (const [index, request] of h.sent.entries()) {
      if (request.action === 'getSnapshot') h.respond(request, {workspaceId, syntheticVersion: index});
    }
    await results;
    assert.deepEqual(actions, ['saveAccount', 'getSnapshot', 'getSnapshot'],
      'A completed mutation is a new freshness boundary even if no snapshotUpdated event was emitted');
  } finally { h.bridge.resetForTesting(); }
});
