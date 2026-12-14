import assert from "node:assert/strict";
import { test } from "node:test";
import { requireNativeBackupSaved } from "../src/utils/nativeBackupAcknowledgment.ts";

test("explicit native save acknowledgment is preserved", () => {
  assert.equal(requireNativeBackupSaved({ saved: true }), true);
  assert.equal(requireNativeBackupSaved({ saved: false }), false);
});

test("malformed or missing acknowledgments remain unconfirmed", () => {
  const invalid: unknown[] = [null, undefined, {}, true, false, [],
    { saved: null }, { saved: undefined }, { saved: "true" }, { saved: "false" },
    { saved: 0 }, { saved: 1 }, { saved: [] }, { saved: {} },
    Object.create({ saved: true })];
  for (const value of invalid) {
    assert.throws(() => requireNativeBackupSaved(value), {
      message: "لم يُؤكَّد حفظ النسخة. تحقّق من الوجهة قبل إعادة المحاولة.",
    });
  }
});

test("an unknown outcome does not expose arbitrary reply details", () => {
  assert.throws(() => requireNativeBackupSaved({ detail: "PRIVATE_PATH_SENTINEL" }),
    (err: unknown) => err instanceof Error && !err.message.includes("PRIVATE_PATH_SENTINEL"));
});

// Controlled provider replies traverse the actual production adapters and bridge.
// These are transport integration regressions, not installed Android or file-provider acceptance.
import { hybridBridge } from "../src/hybrid/bridge";
import { HYBRID_PROTOCOL_VERSION } from "../src/hybrid/contracts";
import { createFlutterPresentationAdapter } from "../src/hybrid/presentationAdapter";
import { downloadUnifiedSqliteFile } from "../src/hybrid/serviceAdapter";
import { arabicFeedback } from "../src/utils/arabicFeedback";
import { backupSaveFeedback } from "../src/utils/backupDialogFeedback";

type BackupRequest = { requestId: string; action: string; payload: { workspaceId: string; backupName: string; target: string } };
const UNKNOWN_ACK = "لم يُؤكَّد حفظ النسخة. تحقّق من الوجهة قبل إعادة المحاولة.";
const workspace = "local-erp-workspace";
const routes = [
  { name: "ordinary presentation", target: "local", call: () => createFlutterPresentationAdapter().exportLocalBackup("synthetic-ordinary"), saved: true, cancelled: false },
  { name: "protected presentation", target: "local-prompt", call: () => createFlutterPresentationAdapter().exportLocalBackup("synthetic-protected", "advanced"), saved: true, cancelled: false },
  { name: "direct SQLite export", target: "local", call: () => downloadUnifiedSqliteFile(workspace), saved: "saved", cancelled: "cancelled" },
] as const;

function controlledProvider() {
  hybridBridge.resetForTesting();
  const sent: BackupRequest[] = [];
  hybridBridge.setTransportForTesting({ postMessage(raw) { sent.push(JSON.parse(raw) as BackupRequest); } });
  const reply = (request: BackupRequest, data: unknown) => hybridBridge.handleInbound(JSON.stringify({
    protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response", requestId: request.requestId,
    action: request.action, ok: true, data,
  }));
  const fail = (request: BackupRequest) => hybridBridge.handleInbound(JSON.stringify({
    protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response", requestId: request.requestId,
    action: request.action, ok: false, error: { code: "SERVICE_UNAVAILABLE", message: "TypeError: token=PRIVATE_SENTINEL" },
  }));
  return { sent, reply, fail };
}

for (const route of routes) {
  test(`${route.name}: actual bridge preserves pending state and explicit true/false`, async () => {
    const h = controlledProvider();
    try {
      let resolved = false;
      const pending = route.call().then(value => { resolved = true; return value; });
      assert.equal(h.sent.length, 1);
      assert.equal(h.sent[0].action, "backupWorkspace");
      assert.equal(h.sent[0].payload.workspaceId, workspace);
      assert.equal(h.sent[0].payload.target, route.target);
      assert.ok(h.sent[0].payload.backupName.length > 0);
      await Promise.resolve();
      assert.equal(resolved, false);
      assert.equal(h.reply(h.sent[0], { saved: true }), true);
      assert.equal(await pending, route.saved);
      const cancelled = route.call();
      assert.notEqual(h.sent[1].requestId, h.sent[0].requestId);
      assert.equal(h.reply(h.sent[1], { saved: false }), true);
      assert.equal(await cancelled, route.cancelled);
    } finally { hybridBridge.resetForTesting(); }
  });

  test(`${route.name}: actual bridge rejects missing and malformed save acknowledgments`, async () => {
    const h = controlledProvider();
    try {
      for (const reply of [undefined, null, {}, true, false, [], { saved: null }, { saved: "false" }, { saved: "true" }, { saved: 0 }, { saved: 1 }]) {
        const pending = route.call();
        const rejection = assert.rejects(pending, (err: unknown) => err instanceof Error &&
          err.message === UNKNOWN_ACK && arabicFeedback(err) === UNKNOWN_ACK);
        assert.equal(h.reply(h.sent.at(-1)!, reply), true);
        await rejection;
      }
      assert.equal(h.sent.length, 11, "No automatic retry or duplicate provider request");
    } finally { hybridBridge.resetForTesting(); }
  });

  test(`${route.name}: actual bridge rejects provider failure and ignores stale completion on deliberate retry`, async () => {
    const h = controlledProvider();
    try {
      const first = route.call();
      const failure = assert.rejects(first, (err: unknown) => err instanceof Error && /[ء-ي]/.test(err.message) && !err.message.includes("PRIVATE_SENTINEL"));
      assert.equal(h.fail(h.sent[0]), true);
      await failure;
      assert.equal(h.sent.length, 1);
      let settled = false;
      const retry = route.call().then(value => { settled = true; return value; });
      assert.equal(h.sent.length, 2);
      assert.notEqual(h.sent[0].requestId, h.sent[1].requestId);
      assert.equal(h.reply(h.sent[0], { saved: true }), false);
      await Promise.resolve();
      assert.equal(settled, false);
      assert.equal(h.reply(h.sent[1], { saved: true }), true);
      assert.equal(await retry, route.saved);
    } finally { hybridBridge.resetForTesting(); }
  });
}

test("feedback distinguishes browser request, cancellation, uncertainty and confirmed save", () => {
  const requested = backupSaveFeedback("requested", "local");
  assert.equal(requested.success, false);
  assert.match(requested.message, /طُلب التنزيل/);
  assert.equal(backupSaveFeedback("requested", "cloud").kind, "uncertain");
  for (const value of [null, undefined, false, true, {}, "cancelled"]) {
    const result = backupSaveFeedback(value, "local");
    assert.equal(result.success, false);
    assert.equal(result.close, false);
  }
  assert.equal(backupSaveFeedback("saved", "local").success, true);
});
