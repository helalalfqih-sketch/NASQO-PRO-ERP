import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { hybridBridge } from "../src/hybrid/bridge.ts";
import { readSnapshotViaBoundedTransport } from "../src/hybrid/snapshotTransfer.ts";

const workspaceId = "local-erp-workspace";
const lease = "ab".repeat(16);
const limit = 256 * 1024;

function hash(data: Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

function validSnapshot() {
  return {
    workspaceId,
    workspace: null,
    currencies: [{ code: "YER", name: "ريال" }],
    accountGroups: [],
    accounts: [],
    cashboxes: [],
    ledger: [
      { id: "invoice-1", amount: 123.45, currency: "ريال", details: "تاريخي ١" },
      { id: "invoice-2", amount: 67.89, currency: "ريال", details: "س".repeat(310000) },
    ],
    warehouses: [],
    inventory: [],
    snapshotVersion: 1,
  };
}

function mountFakeNative(mode: "ok" | "unsupported" | "tamper" | "wrong-offset" | "missing" = "ok") {
  const source = validSnapshot();
  const bytes = Buffer.from(JSON.stringify(source), "utf8");
  const calls: string[] = [];
  const offsets: number[] = [];
  let finished = false;
  hybridBridge.setTransportForTesting({
    postMessage(body) {
      const req = JSON.parse(body);
      calls.push(req.action);
      let data: unknown;
      let error: unknown;
      if (req.action === "beginSnapshotTransfer") {
        if (mode === "unsupported") error = { code: "UNAUTHORIZED_ACTION", message: "unsupported", retryable: false };
        else data = { workspaceId, transferId: lease,
          totalBytes: bytes.length, chunkBytes: limit,
          totalSha256: hash(bytes), encoding: "utf8-base64" };
      } else if (req.action === "readSnapshotChunk") {
        const offset = req.payload.offset as number;
        offsets.push(offset);
        const part = bytes.subarray(offset, Math.min(offset + limit, bytes.length));
        data = {
          workspaceId, transferId: lease,
          offset: mode === "wrong-offset" ? offset + 1 : offset,
          bytes: mode === "missing" ? part.length - 1 : part.length,
          base64: part.toString("base64"),
          chunkSha256: mode === "tamper" ? "0".repeat(64) : hash(part),
        };
      } else if (req.action === "finishSnapshotTransfer") {
        finished = true;
        data = { released: true };
      } else {
        error = { code: "UNAUTHORIZED_ACTION", message: "unexpected", retryable: false };
      }
      queueMicrotask(() => hybridBridge.handleInbound({
        protocolVersion: "1.0.0", kind: "response",
        requestId: req.requestId, action: req.action,
        ok: error === undefined, ...(error ? { error } : { data }),
      }));
    },
  });
  return { bytes, calls, offsets, get finished() { return finished; } };
}

test("new Android read transport reassembles full UTF8 and finances without lost bytes", async () => {
  const native = mountFakeNative();
  try {
    const snapshot = await readSnapshotViaBoundedTransport(workspaceId, 6000);
    assert.ok(snapshot);
    assert.equal(snapshot.ledger.length, 2);
    assert.equal(snapshot.ledger[0].amount, 123.45);
    assert.equal(snapshot.ledger[1].amount, 67.89);
    assert.match(snapshot.ledger[1].details || "", /^س{100}/);
    assert.ok(native.offsets.length >= 3);
    assert.deepEqual(native.offsets, native.offsets.map((_, index) => index * limit));
    assert.equal(native.calls[0], "beginSnapshotTransfer");
    assert.equal(native.calls.at(-1), "finishSnapshotTransfer");
    assert.equal(native.finished, true);
  } finally {
    hybridBridge.setTransportForTesting(null);
  }
});

for (const failure of ["tamper", "wrong-offset", "missing"] as const) {
  test("bad native chunk " + failure + " never produces an accepted snapshot", async () => {
    const native = mountFakeNative(failure);
    try {
      await assert.rejects(
        () => readSnapshotViaBoundedTransport(workspaceId, 6000),
        /اللقطة|الصفحة|صفحة/,
      );
      assert.equal(native.calls[0], "beginSnapshotTransfer");
      assert.equal(native.finished, true);
    } finally {
      hybridBridge.setTransportForTesting(null);
    }
  });
}

test("old native hosts reject optional command; caller retains original getSnapshot", async () => {
  const native = mountFakeNative("unsupported");
  try {
    assert.equal(await readSnapshotViaBoundedTransport(workspaceId, 6000), null);
    assert.deepEqual(native.calls, ["beginSnapshotTransfer"]);
  } finally {
    hybridBridge.setTransportForTesting(null);
  }
});
