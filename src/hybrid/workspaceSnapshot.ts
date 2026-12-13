import { hybridBridge } from "./bridge.ts";
import { HybridSnapshotReader } from "./snapshotDelta.ts";

export const workspaceSnapshotReader = new HybridSnapshotReader((action, payload, options) =>
  hybridBridge.invoke(action, payload, options));
