import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import test from "node:test";
import { hybridBridge } from "../src/hybrid/bridge.ts";
import { readBootstrapSnapshot } from "../src/hybrid/bootstrapSnapshot.ts";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
}

const workspaceId = "local-erp-workspace";
const transferId = "ab".repeat(16);
const chunkBytes = 256 * 1024;
const snapshot = {
  workspaceId, workspace: null,
  currencies: [{ code: "YER", name: "ريال" }],
  accountGroups: [], accounts: [], cashboxes: [],
  ledger: [{ id: "posted-1", amount: 123.45, details: "فاتورة ١" }],
  warehouses: [], inventory: [], snapshotVersion: 1,
};
const bytes = Buffer.from(JSON.stringify(snapshot), "utf8");
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

type NativeMode = "bounded" | "legacy" | "tampered" | "disconnected";
function host(mode: NativeMode) {
  const calls: string[] = [];
  hybridBridge.setTransportForTesting({
    postMessage(raw) {
      const request = JSON.parse(raw);
      calls.push(request.action);
      let data: unknown;
      let error: unknown;
      if (request.action === "beginSnapshotTransfer") {
        if (mode === "legacy") {
          error = { code: "UNAUTHORIZED_ACTION", message: "unsupported", retryable: false };
        } else if (mode === "disconnected") {
          error = { code: "SERVICE_UNAVAILABLE", message: "offline", retryable: true };
        } else {
          data = { workspaceId, transferId, totalBytes: bytes.length,
            chunkBytes, totalSha256: hash(bytes), encoding: "utf8-base64" };
        }
      } else if (request.action === "readSnapshotChunk") {
        const offset = request.payload.offset as number;
        const part = bytes.subarray(offset, offset + chunkBytes);
        data = { workspaceId, transferId, offset,
          bytes: part.length, base64: part.toString("base64"),
          chunkSha256: mode === "tampered" ? "0".repeat(64) : hash(part) };
      } else if (request.action === "finishSnapshotTransfer") {
        data = { released: true };
      } else if (request.action === "getSnapshot" && mode === "legacy") {
        data = snapshot;
      } else {
        error = { code: "UNAUTHORIZED_ACTION", message: "unexpected", retryable: false };
      }
      queueMicrotask(() => hybridBridge.handleInbound({
        protocolVersion: "1.0.0", kind: "response",
        requestId: request.requestId, action: request.action,
        ok: error === undefined, ...(error ? { error } : { data }),
      }));
    },
  });
  return calls;
}

test("bootstrap prefers verified bounded bytes and keeps historical monetary fields", async () => {
  const calls = host("bounded");
  try {
    const result = await readBootstrapSnapshot(workspaceId, 6000) as typeof snapshot;
    assert.deepEqual(result, snapshot);
    assert.deepEqual(calls, ["beginSnapshotTransfer", "readSnapshotChunk", "finishSnapshotTransfer"]);
    assert.equal(result.ledger[0].amount, 123.45);
  } finally {
    hybridBridge.setTransportForTesting(null);
  }
});

test("old host falls back once to the existing getSnapshot API", async () => {
  const calls = host("legacy");
  try {
    assert.deepEqual(await readBootstrapSnapshot(workspaceId, 6000), snapshot);
    assert.deepEqual(calls, ["beginSnapshotTransfer", "getSnapshot"]);
  } finally {
    hybridBridge.setTransportForTesting(null);
  }
});

for (const mode of ["tampered", "disconnected"] as const) {
  test(`bootstrap rejects ${mode} without unsafe getSnapshot downgrade`, async () => {
    const calls = host(mode);
    try {
      await assert.rejects(() => readBootstrapSnapshot(workspaceId, 6000));
      assert.equal(calls.includes("getSnapshot"), false);
      if (mode === "tampered") {
        assert.equal(calls.at(-1), "finishSnapshotTransfer");
      }
    } finally {
      hybridBridge.setTransportForTesting(null);
    }
  });
}
