import {
  validateHybridSnapshot,
  type HybridWorkspaceSnapshot,
} from "./contracts";
import { hybridBridge, HybridBridgeError } from "./bridge";

// The existing getSnapshot path stays authoritative for older Flutter hosts.
// This optional read-only transport avoids a single unbounded 60 MB response.
const MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const CHECKSUM_RE = /^[0-9a-f]{64}$/;

type Begin = {
  workspaceId: string;
  transferId: string;
  totalBytes: number;
  chunkBytes: number;
  totalSha256: string;
  encoding: "utf8-base64";
};
type Chunk = {
  workspaceId: string;
  transferId: string;
  offset: number;
  bytes: number;
  base64: string;
  chunkSha256: string;
};

function validated(condition: unknown, problem: string): asserts condition {
  if (!condition) {
    throw new HybridBridgeError("VALIDATION_ERROR", problem, false);
  }
}

async function digest(buffer: Uint8Array<ArrayBuffer>): Promise<string> {
  // Crypto.subtle is available on supported secure WebView origins. On older
  // origins the caller deliberately uses the unchanged full-snapshot fallback.
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2, "0")).join("");
}

function decodeChunk(base64: string): Uint8Array<ArrayBuffer> {
  validated(typeof base64 === "string" && base64.length > 0 &&
    base64.length <= Math.ceil(CHUNK_BYTES / 3) * 4 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(base64), "ترميز صفحة البيانات غير صالح.");
  let decoded: string;
  try {
    decoded = atob(base64);
  } catch {
    throw new HybridBridgeError("VALIDATION_ERROR", "تعذر فك ترميز صفحة البيانات.", false);
  }
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}

/**
 * Returns null ONLY when the optional command is unsupported, preserving
 * old native host compatibility. Never falls back after accepting a lease:
 * partial or mismatched financial data must fail closed.
 */
export async function readSnapshotViaBoundedTransport(
  workspaceId: string,
  timeoutMs: number,
): Promise<HybridWorkspaceSnapshot | null> {
  if (typeof crypto === "undefined" || !crypto.subtle ||
      typeof atob !== "function" || typeof TextDecoder === "undefined") {
    return null;
  }

  let begin: Begin;
  try {
    begin = await hybridBridge.invoke<"beginSnapshotTransfer", Begin>(
      "beginSnapshotTransfer", { workspaceId, forceRefresh: true }, { timeoutMs });
  } catch (error) {
    if (error instanceof HybridBridgeError && error.code === "UNAUTHORIZED_ACTION") {
      return null;
    }
    throw error;
  }

  validated(begin && typeof begin === "object" &&
    begin.workspaceId === workspaceId &&
    typeof begin.transferId === "string" &&
    /^[0-9a-f]{32}$/.test(begin.transferId) &&
    Number.isSafeInteger(begin.totalBytes) && begin.totalBytes > 0 &&
    begin.totalBytes <= MAX_SNAPSHOT_BYTES &&
    begin.chunkBytes === CHUNK_BYTES &&
    begin.encoding === "utf8-base64" &&
    typeof begin.totalSha256 === "string" &&
    CHECKSUM_RE.test(begin.totalSha256),
  "بيان النقل المحدود لا يطابق عقد اللقطة.");

  const { transferId, totalBytes, totalSha256 } = begin;
  // Allocate once. No financial records are applied to the React UI until all
  // byte ranges and the full digest are validated.
  const bytes = new Uint8Array(totalBytes);
  let complete = false;

  try {
    for (let offset = 0; offset < totalBytes; offset += CHUNK_BYTES) {
      const response = await hybridBridge.invoke<"readSnapshotChunk", Chunk>(
        "readSnapshotChunk", { workspaceId, transferId, offset }, { timeoutMs });
      validated(response && response.workspaceId === workspaceId &&
        response.transferId === transferId && response.offset === offset &&
        typeof response.base64 === "string" &&
        typeof response.chunkSha256 === "string" &&
        CHECKSUM_RE.test(response.chunkSha256),
      "ترتيب صفحات اللقطة أو مصدرها غير صالح.");

      const payload = decodeChunk(response.base64);
      const expectedBytes = Math.min(CHUNK_BYTES, totalBytes - offset);
      validated(response.bytes === expectedBytes && payload.byteLength === expectedBytes,
        "نقص أو زيادة في بيانات صفحة اللقطة.");
      validated(await digest(payload) === response.chunkSha256,
        "بصمة صفحة اللقطة لا تطابق محتواها.");
      bytes.set(payload, offset);
    }

    validated(await digest(bytes) === totalSha256,
      "بصمة اللقطة الكاملة لا تتطابق بعد التجميع.");

    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      throw new HybridBridgeError("VALIDATION_ERROR",
        "تعذر قراءة لقطة البيانات المجمعة بأمان.", false);
    }
    const checked = validateHybridSnapshot(raw);
    validated(checked.valid, "لقطة البيانات المجمعة غير مكتملة.");

    const finished = await hybridBridge.invoke<
      "finishSnapshotTransfer", { released: boolean }
    >("finishSnapshotTransfer", { workspaceId, transferId }, { timeoutMs });
    validated(finished?.released === true,
      "تعذر تأكيد اكتمال النقل المحلي.");
    complete = true;
    return checked.value;
  } finally {
    if (!complete) {
      // Read-only cleanup is best-effort; native TTL independently removes the
      // lease. No incomplete snapshot can be committed or shown to the user.
      void hybridBridge.invoke<"finishSnapshotTransfer", { released: boolean }>(
        "finishSnapshotTransfer", { workspaceId, transferId }, { timeoutMs: 3000 })
        .catch(() => undefined);
    }
  }
}
