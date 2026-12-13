import { parseFinancialJsonPortable } from "../utils/financialJson.ts";
import { validateHybridSnapshot, type HybridWorkspaceSnapshot } from "./contracts.ts";

type SnapshotInvoker = (action: "getSnapshot" | "getSnapshotDelta",
  payload: { workspaceId: string; forceRefresh?: boolean; knownRevision?: string },
  options: { timeoutMs: number }) => Promise<unknown>;

const LOCAL_WORKSPACE = "local-erp-workspace";
const REVISION = /^[a-f0-9]{64}$/;

function checkedSnapshot(raw: unknown, workspaceId: string): HybridWorkspaceSnapshot {
  const checked = validateHybridSnapshot(raw);
  if (!checked.valid || checked.value.workspaceId !== workspaceId ||
      (checked.value.workspace && (checked.value.workspace.id !== workspaceId ||
        checked.value.workspace.ownerId !== workspaceId))) {
    throw new Error("تعذر التحقق من بيانات مساحة العمل المحلية.");
  }
  return checked.value;
}

function cancelled(): Error {
  const error = new Error("أُلغي طلب تحديث البيانات.");
  error.name = "AbortError";
  return error;
}

function withCancellation<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(cancelled());
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** Conditional live SQLite reads. Only an exact native revision permits reuse.
 * The serialized client cache prevents consumer mutations from changing saved
 * financial values. Its JS memory and parse cost are an explicit tradeoff.
 * Cold and changed-database reads still use the complete existing snapshot.
 */
export class HybridSnapshotReader {
  private epoch = 0;
  private requestSequence = 0;
  private acceptedSequence = 0;
  private legacyHost = false;
  private deltaAvailable = false;
  private cached: { workspaceId: string; revision: string; json: string } | null = null;
  private delivered = new WeakSet<object>();

  constructor(private readonly invoke: SnapshotInvoker) {}

  invalidate(): void {
    this.epoch += 1;
    this.cached = null;
    this.delivered = new WeakSet<object>();
  }

  /** Host events and mutation-returned snapshots invalidate pending/cache state.
   * Applying our own just-validated result must keep its matching revision.
   */
  observeAppliedSnapshot(snapshot: HybridWorkspaceSnapshot): void {
    if (!this.delivered.has(snapshot)) this.invalidate();
  }

  read({ workspaceId, forceRefresh = true, timeoutMs = 120_000, signal }:
    { workspaceId: string; forceRefresh?: boolean; timeoutMs?: number; signal?: AbortSignal }): Promise<HybridWorkspaceSnapshot> {
    if (workspaceId !== LOCAL_WORKSPACE || typeof forceRefresh !== "boolean" ||
        !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new Error("معطيات قراءة البيانات غير صالحة."));
    }
    if (signal?.aborted) return Promise.reject(cancelled());
    const epoch = this.epoch;
    const sequence = ++this.requestSequence;
    const cached = this.cached?.workspaceId === workspaceId ? this.cached : null;
    const ensureCurrent = () => {
      if (signal?.aborted) throw cancelled();
      if (this.epoch !== epoch || sequence < this.acceptedSequence) {
        throw new Error("تغيّرت البيانات أثناء التحديث. أعد تحديث الشاشة.");
      }
    };
    const work = async (): Promise<HybridWorkspaceSnapshot> => {
      let raw: unknown;
      // The first/legacy read keeps its original command. Hosts that silently
      // ignore unknown actions must never receive an optional-command probe.
      let legacy = this.legacyHost || !this.deltaAvailable;
      if (!legacy) {
        try {
          raw = await this.invoke("getSnapshotDelta", {
            workspaceId, forceRefresh,
            ...(cached ? { knownRevision: cached.revision } : {}),
          }, { timeoutMs });
        } catch (error) {
          ensureCurrent();
          // Only an explicitly unsupported optional command permits downgrade.
          if (!error || typeof error !== "object" ||
              !("code" in error) || error.code !== "UNAUTHORIZED_ACTION") throw error;
          this.legacyHost = legacy = true;
        }
      }
      if (legacy) {
        raw = await this.invoke("getSnapshot", { workspaceId, forceRefresh }, { timeoutMs });
        ensureCurrent();
        const snapshot = checkedSnapshot(raw, workspaceId);
        this.deltaAvailable = snapshot.capabilities?.incrementalSnapshotRead === true;
        this.acceptedSequence = sequence;
        this.delivered.add(snapshot);
        return snapshot;
      }
      ensureCurrent();
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        throw new Error("استجابة تحديث البيانات غير مكتملة.");
      }
      const response = raw as Record<string, unknown>;
      if (response.workspaceId !== workspaceId || typeof response.revision !== "string" ||
          !REVISION.test(response.revision) || typeof response.unchanged !== "boolean" ||
          Object.keys(response).some(key => !["workspaceId", "revision", "unchanged", "snapshot"].includes(key))) {
        throw new Error("تعذر مطابقة نسخة البيانات المحلية.");
      }
      let snapshot: HybridWorkspaceSnapshot;
      if (response.unchanged) {
        if (!cached || response.revision !== cached.revision || "snapshot" in response) {
          throw new Error("تعذر مطابقة نسخة البيانات السابقة.");
        }
        snapshot = checkedSnapshot(parseFinancialJsonPortable(cached.json), workspaceId);
      } else {
        snapshot = checkedSnapshot(response.snapshot, workspaceId);
        this.cached = { workspaceId, revision: response.revision, json: JSON.stringify(snapshot) };
      }
      this.acceptedSequence = sequence;
      this.delivered.add(snapshot);
      return snapshot;
    };
    return withCancellation(work(), signal);
  }
}
