import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Compatibility with backup_2026.11.08_03.49.26.back requires an explicit,
// isolated run. Never discover customer files or substitute generated data.
export const privateSourceSha = "14789d4c093ab51e1cffbffeb6bdaee03bb8513f67753f09bc12753fee3f0ca2";
const privatePath = process.env.NASQO_PRIVATE_E2E_SOURCE;
export const privateLegacySkip = privatePath === undefined
  ? "Exact private SQLite compatibility requires NASQO_PRIVATE_E2E_SOURCE"
  : false;

export function readPrivateLegacy(): Buffer {
  if (!privatePath) throw new Error("NASQO_PRIVATE_E2E_SOURCE must be a nonempty file path");
  const bytes = readFileSync(privatePath);
  if (createHash("sha256").update(bytes).digest("hex") !== privateSourceSha) {
    throw new Error("Private SQLite fixture SHA-256 mismatch");
  }
  return bytes;
}
