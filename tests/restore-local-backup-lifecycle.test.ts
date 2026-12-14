import assert from "node:assert/strict";
import test from "node:test";
import { HybridBridgeError, NasqoHybridBridge } from "../src/hybrid/bridge.ts";
import { createNativeLocalRestoreRunner } from "../src/utils/nativeRestoreLifecycle.ts";

interface ScheduledTask {
  id: number;
  runAt: number;
  fn: () => void;
  cleared: boolean;
}

class VirtualClock {
  nowMs = 1_700_000_000_000;
  private nextId = 1;
  private tasks: ScheduledTask[] = [];
  private origSetTimeout = globalThis.setTimeout;
  private origClearTimeout = globalThis.clearTimeout;
  private origDateNow = Date.now;

  install(): void {
    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) => {
      const id = this.nextId++;
      this.tasks.push({
        id,
        runAt: this.nowMs + Math.max(0, Number(delay) || 0),
        fn: () => fn(...args),
        cleared: false,
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: unknown) => {
      const numId = Number(id);
      for (const task of this.tasks) {
        if (task.id === numId) task.cleared = true;
      }
    }) as typeof clearTimeout;
    Date.now = () => this.nowMs;
  }

  restore(): void {
    globalThis.setTimeout = this.origSetTimeout;
    globalThis.clearTimeout = this.origClearTimeout;
    Date.now = this.origDateNow;
    this.tasks = [];
  }

  async advanceBy(ms: number): Promise<void> {
    const target = this.nowMs + ms;
    while (true) {
      const due = this.tasks
        .filter((t) => !t.cleared && t.runAt <= target)
        .sort((a, b) => a.runAt - b.runAt || a.id - b.id);
      if (due.length === 0) break;
      const next = due[0]!;
      next.cleared = true;
      this.nowMs = next.runAt;
      next.fn();
      await Promise.resolve();
    }
    this.nowMs = target;
  }
}

function setupHarness() {
  const bridge = new NasqoHybridBridge();
  const sent: Array<Record<string, unknown>> = [];
  bridge.setTransportForTesting({
    postMessage: (serializedJson) => {
      sent.push(JSON.parse(serializedJson) as Record<string, unknown>);
    },
  });
  let reloadCount = 0;
  const errors: string[] = [];
  const runRestore = createNativeLocalRestoreRunner({
    invokeRestore: () =>
      bridge.invoke<"restoreLocalBackup", { nativeRestored?: boolean; cancelled?: boolean }>(
        "restoreLocalBackup",
        { workspaceId: "ws-restore-lifecycle" },
      ),
    reload: () => {
      reloadCount += 1;
    },
    onError: (msg) => {
      errors.push(msg);
    },
  });
  return {
    bridge,
    sent,
    errors,
    runRestore,
    get reloadCount() {
      return reloadCount;
    },
  };
}

function ackPayload(
  requestId: string,
  action: string,
  ok: boolean,
  data?: Record<string, unknown>,
  error?: { code: string; message: string; retryable?: boolean },
) {
  return {
    protocolVersion: "1.0.0",
    kind: "response",
    requestId,
    action,
    ok,
    timestampMs: Date.now(),
    ...(ok ? { data } : { error }),
  };
}

for (const delayMs of [34_999, 35_001, 60_000, 72_000, 300_001, 600_000]) {
  test(`delayed native restore acknowledgement at ${delayMs}ms resolves and reloads once`, async () => {
    const clock = new VirtualClock();
    clock.install();
    const h = setupHarness();
    try {
      const promise = h.runRestore();
      assert.equal(h.sent.length, 1);
      const reqId = String(h.sent[0]!.requestId);

      await clock.advanceBy(delayMs);
      assert.equal(h.reloadCount, 0);

      const accepted = h.bridge.handleInbound(
        ackPayload(reqId, "restoreLocalBackup", true, { nativeRestored: true }),
      );
      assert.equal(accepted, true);

      const outcome = await promise;
      assert.deepEqual(outcome, { status: "restored", reloaded: true });
      assert.equal(h.reloadCount, 1);
      assert.deepEqual(h.errors, []);

      // Duplicate ACK for the same requestId must be ignored and must not double-reload.
      const duplicateAccepted = h.bridge.handleInbound(
        ackPayload(reqId, "restoreLocalBackup", true, { nativeRestored: true }),
      );
      assert.equal(duplicateAccepted, false);
      assert.equal(h.reloadCount, 1);
    } finally {
      h.bridge.resetForTesting();
      clock.restore();
    }
  });
}

test("concurrent duplicate activation is rejected cleanly without dropping in-flight restore", async () => {
  const clock = new VirtualClock();
  clock.install();
  const h = setupHarness();
  try {
    const first = h.runRestore();
    assert.equal(h.sent.length, 1);
    const reqId = String(h.sent[0]!.requestId);

    const second = await h.runRestore();
    assert.equal(h.sent.length, 1, "Second click must not dispatch another native restore");
    assert.equal(second.status, "failed");
    assert.equal(second.reloaded, false);
    assert.equal(h.errors.length, 1);
    assert.match(h.errors[0]!, /استعادة النسخة/);
    assert.equal(h.reloadCount, 0);

    await clock.advanceBy(120_000);
    assert.equal(
      h.bridge.handleInbound(ackPayload(reqId, "restoreLocalBackup", true, { nativeRestored: true })),
      true,
    );
    const firstOutcome = await first;
    assert.deepEqual(firstOutcome, { status: "restored", reloaded: true });
    assert.equal(h.reloadCount, 1);
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("stale requestId and mismatched action responses cannot settle or reload active restore", async () => {
  const clock = new VirtualClock();
  clock.install();
  const h = setupHarness();
  try {
    const inFlight = h.runRestore();
    const reqId = String(h.sent[0]!.requestId);

    await clock.advanceBy(40_000);
    assert.equal(
      h.bridge.handleInbound(ackPayload("req_stale_other_999", "restoreLocalBackup", true, { nativeRestored: true })),
      false,
    );
    assert.equal(
      h.bridge.handleInbound(ackPayload(reqId, "backupWorkspace", true, { nativeRestored: true })),
      false,
    );
    assert.equal(h.reloadCount, 0);

    assert.equal(
      h.bridge.handleInbound(ackPayload(reqId, "restoreLocalBackup", true, { nativeRestored: true })),
      true,
    );
    const outcome = await inFlight;
    assert.deepEqual(outcome, { status: "restored", reloaded: true });
    assert.equal(h.reloadCount, 1);
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("cancellation, wrong-key/tamper rejection, failed commit, uncertain reply and missing ACK never reload and release lock", async () => {
  const clock = new VirtualClock();
  clock.install();
  const h = setupHarness();
  try {
    // 1. Cancellation after 45s releases lock without reloading.
    const cancelRun = h.runRestore();
    await clock.advanceBy(45_000);
    assert.equal(
      h.bridge.handleInbound(ackPayload(String(h.sent[0]!.requestId), "restoreLocalBackup", true, { cancelled: true })),
      true,
    );
    assert.deepEqual(await cancelRun, { status: "cancelled", reloaded: false });
    assert.equal(h.reloadCount, 0);

    // 2. Wrong recovery key / tamper rejection releases lock without reloading.
    const rejectedRun = h.runRestore();
    assert.equal(h.sent.length, 2);
    await clock.advanceBy(90_000);
    assert.equal(
      h.bridge.handleInbound(
        ackPayload(String(h.sent[1]!.requestId), "restoreLocalBackup", false, undefined, {
          code: "VALIDATION_ERROR",
          message: "رُفضت النسخة دون تعديل البيانات. مفتاح الاسترداد غير صحيح أو الملف تالف.",
          retryable: false,
        }),
      ),
      true,
    );
    const rejectedOutcome = await rejectedRun;
    assert.equal(rejectedOutcome.status, "failed");
    assert.equal(rejectedOutcome.reloaded, false);
    assert.match(rejectedOutcome.errorMessage ?? "", /مفتاح الاسترداد/);
    assert.equal(h.reloadCount, 0);

    // 3. Uncertain reply ({ nativeRestored: false } or {}) must not reload.
    const uncertainRun = h.runRestore();
    assert.equal(h.sent.length, 3);
    assert.equal(
      h.bridge.handleInbound(ackPayload(String(h.sent[2]!.requestId), "restoreLocalBackup", true, { nativeRestored: false })),
      true,
    );
    assert.deepEqual(await uncertainRun, { status: "ignored", reloaded: false });
    assert.equal(h.reloadCount, 0);

    // 4. Subsequent deliberate retry after failed commit works and reloads once.
    const retryRun = h.runRestore();
    assert.equal(h.sent.length, 4);
    await clock.advanceBy(400_000);
    assert.equal(
      h.bridge.handleInbound(ackPayload(String(h.sent[3]!.requestId), "restoreLocalBackup", true, { nativeRestored: true })),
      true,
    );
    assert.deepEqual(await retryRun, { status: "restored", reloaded: true });
    assert.equal(h.reloadCount, 1);

    // 5. Missing ACK stays pending safely (never reloads or errors spuriously).
    const bridge2 = new NasqoHybridBridge();
    bridge2.setTransportForTesting({ postMessage: () => {} });
    let pendingResolved = false;
    const missingAckPromise = bridge2.invoke("restoreLocalBackup", { workspaceId: "ws-missing" }).then(
      () => { pendingResolved = true; },
      () => { pendingResolved = true; },
    );
    await clock.advanceBy(900_000);
    assert.equal(pendingResolved, false, "Missing ACK must remain correlated without premature timeout drop");
    bridge2.resetForTesting();
    void missingAckPromise.catch(() => {});
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("explicit timeoutMs override on restoreLocalBackup is still honored when provided", async () => {
  const clock = new VirtualClock();
  clock.install();
  const bridge = new NasqoHybridBridge();
  const sent: Array<Record<string, unknown>> = [];
  bridge.setTransportForTesting({
    postMessage: (json) => sent.push(JSON.parse(json) as Record<string, unknown>),
  });
  try {
    const pending = bridge.invoke("restoreLocalBackup", { workspaceId: "ws-explicit-timeout" }, { timeoutMs: 5_000 });
    await clock.advanceBy(5_001);
    await assert.rejects(
      pending,
      (err: unknown) => err instanceof HybridBridgeError && err.code === "TIMEOUT",
    );
    assert.equal(
      bridge.handleInbound(ackPayload(String(sent[0]!.requestId), "restoreLocalBackup", true, { nativeRestored: true })),
      false,
    );
  } finally {
    bridge.resetForTesting();
    clock.restore();
  }
});
