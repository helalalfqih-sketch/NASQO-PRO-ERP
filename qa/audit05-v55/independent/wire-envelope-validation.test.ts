import test from 'node:test';
import assert from 'node:assert/strict';
import { NasqoHybridBridge, HybridBridgeError } from '../../../src/hybrid/bridge.ts';
import { HYBRID_PROTOCOL_VERSION } from '../../../src/hybrid/contracts.ts';

// Exercise the added final-envelope guard, not just the coalescing identity.
// Custom JSON serialization must not introduce forbidden or malformed native
// payloads after the raw object has passed its earlier validation.
test('the actual serialized read envelope is validated before coalescing or transport', async () => {
  const plain = {workspaceId: 'local-erp-workspace', forceRefresh: true};
  for (const wirePayload of [{...plain, sql: 'synthetic forbidden field'}, null, []]) {
    const bridge = new NasqoHybridBridge();
    const sent: any[] = [];
    bridge.setTransportForTesting({postMessage(raw) { sent.push(JSON.parse(raw)); }});
    let calls = 0;
    const input = {...plain, toJSON() { return ++calls === 1 ? plain : wirePayload; }};
    try {
      const pending = bridge.invoke('getSnapshot', input as any, {timeoutMs: 1500});
      const result = Promise.allSettled([pending]);
      for (const request of sent) bridge.handleInbound({protocolVersion: HYBRID_PROTOCOL_VERSION,
        kind: 'response', requestId: request.requestId, action: request.action, ok: true, data: {}});
      const [settled] = await result;
      assert.equal(settled.status, 'rejected');
      if (settled.status === 'rejected') {
        assert.ok(settled.reason instanceof HybridBridgeError);
        assert.equal(settled.reason.code, 'VALIDATION_ERROR');
      }
      assert.equal(sent.length, 0, 'invalid final wire envelope must not cross the bridge');
    } finally { bridge.resetForTesting(); }
  }
});
