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

function setupHarness(onMessage?: (req: Record<string, unknown>, bridge: NasqoHybridBridge) => void) {
  const bridge = new NasqoHybridBridge();
  const sent: Array<Record<string, unknown>> = [];
  bridge.setTransportForTesting({
    postMessage: (serializedJson) => {
      const req = JSON.parse(serializedJson) as Record<string, unknown>;
      sent.push(req);
      onMessage?.(req, bridge);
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

function restoreSent(sent: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return sent.filter((m) => m.action === "restoreLocalBackup");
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
    assert.equal(restoreSent(h.sent).length, 2);
    await clock.advanceBy(90_000);
    assert.equal(
      h.bridge.handleInbound(
        ackPayload(String(restoreSent(h.sent)[1]!.requestId), "restoreLocalBackup", false, undefined, {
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
    assert.equal(restoreSent(h.sent).length, 3);
    assert.equal(
      h.bridge.handleInbound(ackPayload(String(restoreSent(h.sent)[2]!.requestId), "restoreLocalBackup", true, { nativeRestored: false })),
      true,
    );
    assert.deepEqual(await uncertainRun, { status: "ignored", reloaded: false });
    assert.equal(h.reloadCount, 0);

    // 4. Subsequent deliberate retry after failed commit works and reloads once.
    const retryRun = h.runRestore();
    assert.equal(restoreSent(h.sent).length, 4);
    await clock.advanceBy(400_000);
    assert.equal(
      h.bridge.handleInbound(ackPayload(String(restoreSent(h.sent)[3]!.requestId), "restoreLocalBackup", true, { nativeRestored: true })),
      true,
    );
    assert.deepEqual(await retryRun, { status: "restored", reloaded: true });
    assert.equal(h.reloadCount, 1);

    // 5. Missing ACK with unanswered probes stays pending safely (never reloads or errors spuriously).
    const bridge2 = new NasqoHybridBridge();
    bridge2.setTransportForTesting({ postMessage: () => {} });
    let pendingResolved = false;
    const missingAckPromise = bridge2.invoke("restoreLocalBackup", { workspaceId: "ws-missing" }).then(
      () => { pendingResolved = true; },
      () => { pendingResolved = true; },
    );
    await clock.advanceBy(900_000);
    assert.equal(pendingResolved, false, "Missing ACK without host confirmation must remain fail-closed");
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

test("V14.1 lost ACK after idle/cancelled native restore auto-unlocks via watchdog and allows 3 subsequent attempts", async () => {
  const clock = new VirtualClock();
  clock.install();
  let dropFirstAck = true;
  let hostBusy = false;
  let trackedId: string | null = null;
  let receipt: Record<string, unknown> | null = null;

  const h = setupHarness((req, bridge) => {
    const reqId = String(req.requestId);
    if (req.action === "restoreLocalBackup") {
      trackedId = reqId;
      if (dropFirstAck) {
        // Simulate lost inbound ACK: native finished/cancelled (idle) without delivering response.
        dropFirstAck = false;
        hostBusy = false;
        receipt = { requestId: reqId, ok: true, data: { cancelled: true } };
        return;
      }
      queueMicrotask(() => {
        bridge.handleInbound(
          ackPayload(
            reqId,
            "restoreLocalBackup",
            true,
            restoreSent(h.sent).length === 4 ? { nativeRestored: true } : { cancelled: true },
          ),
        );
      });
      return;
    }
    if (req.action === "localToolsAction" && (req.payload as { operation?: string })?.operation === "restoreStatus") {
      const target = (req.payload as { requestId?: string }).requestId;
      queueMicrotask(() => {
        if (receipt && receipt.requestId === target) {
          bridge.handleInbound(ackPayload(reqId, "localToolsAction", true, {
            state: "completed",
            busy: hostBusy,
            trackedRequestId: target,
            receipt,
          }));
        } else {
          bridge.handleInbound(ackPayload(reqId, "localToolsAction", true, {
            state: hostBusy ? "in_progress" : "idle",
            busy: hostBusy,
            trackedRequestId: trackedId,
          }));
        }
      });
    }
  });

  try {
    // 1st restore loses its ACK completely.
    const firstPromise = h.runRestore();
    assert.equal(h.bridge.isRestoreInFlight(), true);

    // Watchdog fires automatically at 15,000ms, probes native restoreStatus, and recovers lock automatically.
    await clock.advanceBy(15_000);
    const firstOutcome = await firstPromise;
    assert.deepEqual(firstOutcome, { status: "cancelled", reloaded: false });
    assert.equal(h.bridge.isRestoreInFlight(), false, "Watchdog must release restore lock automatically once native confirms completion/idle");
    assert.equal(h.reloadCount, 0);

    // All 3 subsequent attempts now succeed without DUPLICATE_REQUEST lock-out.
    assert.deepEqual(await h.runRestore(), { status: "cancelled", reloaded: false });
    assert.deepEqual(await h.runRestore(), { status: "cancelled", reloaded: false });
    assert.deepEqual(await h.runRestore(), { status: "restored", reloaded: true });
    assert.equal(restoreSent(h.sent).length, 4);
    assert.equal(h.reloadCount, 1);
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("V14.1 lost ACK when native is idle (no stored receipt) releases lock automatically and on demand", async () => {
  const clock = new VirtualClock();
  clock.install();
  let dropFirstAck = true;

  const h = setupHarness((req, bridge) => {
    const reqId = String(req.requestId);
    if (req.action === "restoreLocalBackup") {
      if (dropFirstAck) {
        dropFirstAck = false;
        return; // Completely lost both ACK and receipt (e.g. WebView process reset).
      }
      queueMicrotask(() => {
        bridge.handleInbound(ackPayload(reqId, "restoreLocalBackup", true, { cancelled: true }));
      });
      return;
    }
    if (req.action === "localToolsAction" && (req.payload as { operation?: string })?.operation === "restoreStatus") {
      queueMicrotask(() => {
        bridge.handleInbound(ackPayload(reqId, "localToolsAction", true, {
          state: "idle",
          busy: false,
          trackedRequestId: null,
        }));
      });
    }
  });

  try {
    const firstPromise = h.runRestore();
    await clock.advanceBy(2_000);
    // On-demand retry after 1s probe threshold detects native is idle, unlocks safely, and runs the new attempt.
    const secondOutcome = await h.runRestore();
    const firstOutcome = await firstPromise;
    assert.equal(firstOutcome.status, "failed");
    assert.equal(firstOutcome.reloaded, false);
    assert.equal(secondOutcome.status, "cancelled");
    assert.equal(h.bridge.isRestoreInFlight(), false);
    assert.equal(restoreSent(h.sent).length, 2);
    assert.equal(h.reloadCount, 0);
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("V14.1 lost ACK after committed native restore recovers once without duplicate restore invocation", async () => {
  const clock = new VirtualClock();
  clock.install();
  let committedReceipt: Record<string, unknown> | null = null;

  const h = setupHarness((req, bridge) => {
    const reqId = String(req.requestId);
    if (req.action === "restoreLocalBackup") {
      // Native committed restore, but ACK message was lost before reaching JS.
      committedReceipt = { requestId: reqId, ok: true, data: { nativeRestored: true } };
      return;
    }
    if (req.action === "localToolsAction" && (req.payload as { operation?: string })?.operation === "restoreStatus") {
      queueMicrotask(() => {
        bridge.handleInbound(ackPayload(reqId, "localToolsAction", true, {
          state: "completed",
          busy: false,
          trackedRequestId: committedReceipt?.requestId ?? null,
          receipt: committedReceipt,
        }));
      });
    }
  });

  try {
    const firstPromise = h.runRestore();
    await clock.advanceBy(2_000);

    // User clicks again before watchdog: must recover committed receipt instead of dispatching a 2nd restore.
    const secondOutcome = await h.runRestore();
    const firstOutcome = await firstPromise;
    assert.equal(restoreSent(h.sent).length, 1, "Lost committed ACK must never dispatch a second native restore");
    assert.equal(firstOutcome.status, "restored");
    assert.equal(secondOutcome.status, "restored");
    assert.equal(h.reloadCount, 1, "Single-reload guard must fire exactly once across recovered callers");
    assert.equal(h.bridge.isRestoreInFlight(), false);
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("V14.1 retry while native picker/restore is genuinely still in_progress remains blocked with DUPLICATE_REQUEST", async () => {
  const clock = new VirtualClock();
  clock.install();
  let hostBusy = true;

  const h = setupHarness((req, bridge) => {
    const reqId = String(req.requestId);
    if (req.action === "localToolsAction" && (req.payload as { operation?: string })?.operation === "restoreStatus") {
      const target = (req.payload as { requestId?: string }).requestId;
      queueMicrotask(() => {
        bridge.handleInbound(ackPayload(reqId, "localToolsAction", true, {
          state: hostBusy ? "in_progress" : "idle",
          busy: hostBusy,
          trackedRequestId: hostBusy ? target : null,
        }));
      });
    }
  });

  try {
    const inFlight = h.runRestore();
    const reqId = String(restoreSent(h.sent)[0]!.requestId);
    await clock.advanceBy(2_000);

    const retryOutcome = await h.runRestore();
    assert.equal(retryOutcome.status, "failed");
    assert.equal(retryOutcome.reloaded, false);
    assert.equal(restoreSent(h.sent).length, 1);
    assert.equal(h.bridge.isRestoreInFlight(), true);

    await clock.advanceBy(88_000);
    assert.equal(restoreSent(h.sent).length, 1);
    assert.equal(h.bridge.isRestoreInFlight(), true, "Genuinely busy native restore must stay locked across 90s");

    hostBusy = false;
    assert.equal(
      h.bridge.handleInbound(ackPayload(reqId, "restoreLocalBackup", true, { nativeRestored: true })),
      true,
    );
    assert.deepEqual(await inFlight, { status: "restored", reloaded: true });
    assert.equal(h.reloadCount, 1);
    assert.equal(h.bridge.isRestoreInFlight(), false);
  } finally {
    h.bridge.resetForTesting();
    clock.restore();
  }
});

test("Home stays paused from the picker through an acknowledged reload, including a concurrent retry", async () => {
  let finish!: (result: Record<string,unknown>) => void;
  const first = new Promise<Record<string,unknown>>(resolve => { finish = resolve; });
  const transitions: string[] = [];
  let calls = 0;
  const restore = createNativeLocalRestoreRunner({
    invokeRestore: () => ++calls === 1 ? first : Promise.resolve({cancelled:true}),
    onPendingChange: busy => transitions.push(busy ? "pause" : "resume"),
    reload: () => transitions.push("reload"),
    onError: message => assert.fail(message),
  });
  const pending = restore();
  await restore();
  assert.deepEqual(transitions, ["pause"]);
  finish({nativeRestored:true});
  assert.deepEqual(await pending, {status:"restored",reloaded:true});
  assert.deepEqual(transitions, ["pause","reload"]);
});

test("Dismissal, uncertain receipt or rejected restore resumes reads without clearing or reloading", async () => {
  for (const result of [{cancelled:true}, {}, null, new Error("رُفضت النسخة")]) {
    const transitions: boolean[] = [];
    const restore = createNativeLocalRestoreRunner({
      invokeRestore: async () => { if (result instanceof Error) throw result; return result; },
      onPendingChange: busy => transitions.push(busy),
      reload: () => assert.fail("Unconfirmed replacement"),
      onError: message => assert.equal(message, "رُفضت النسخة"),
    });
    assert.equal((await restore()).reloaded, false);
    assert.deepEqual(transitions, [true,false]);
  }
});

test("confirmed replacement is never reported as a failed restore when reloading throws", async () => {
  const messages:string[] = [];
  const updates:boolean[] = [];
  const restore = createNativeLocalRestoreRunner({
    invokeRestore: async () => ({nativeRestored:true}),
    onPendingChange: busy => updates.push(busy),
    reload: () => { throw new Error("view unavailable"); },
    onError: message => messages.push(message),
  });
  const result = await restore();
  assert.equal(result.status, "restored");
  assert.equal(result.reloaded, false);
  assert.deepEqual(updates, [true]);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /دون إعادة الاستعادة/);
});
