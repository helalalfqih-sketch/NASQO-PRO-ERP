import { hybridBridge } from "./bridge";
import { readSnapshotViaBoundedTransport } from "./snapshotTransfer";

/**
 * Prefer the checksum-validated bounded transport on current Flutter hosts.
 * A null return indicates ONLY an unsupported optional transport or an
 * unavailable WebView crypto primitive. Never downgrade a failed lease.
 * The existing getSnapshot path remains the compatibility fallback.
 */
export async function readBootstrapSnapshot(
  workspaceId: string,
  timeoutMs: number,
): Promise<unknown> {
  const bounded = await readSnapshotViaBoundedTransport(workspaceId, timeoutMs);
  if (bounded !== null) return bounded;

  return hybridBridge.invoke<"getSnapshot", unknown>(
    "getSnapshot",
    { workspaceId, forceRefresh: true },
    { timeoutMs },
  );
}
