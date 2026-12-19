import { arabicFeedback } from "../utils/arabicFeedback.ts";
import { FinancialJsonPrecisionError, stringifyFinancialJson } from "../utils/financialJson.ts";
import {
  createIdempotencyKey,
  HYBRID_BRIDGE_CHANNEL_NAME,
  HYBRID_PROTOCOL_VERSION,
  isAllowedHybridCommand,
  isFinancialMutationCommand,
  validateHybridInboundMessage,
  validateHybridRequestEnvelope,
  type HybridCommandAction,
  type HybridCommandPayloadMap,
  type HybridErrorPayload,
  type HybridHostEventEnvelope,
  type HybridHostEventType,
  type HybridRequestEnvelope,
  type HybridResponseEnvelope,
  type HybridRestoreStatusResult,
} from "./contracts";
import { hybridRequestLengthLimit } from "./messageLimits";

export class HybridBridgeError extends Error {
  readonly code: HybridErrorPayload["code"];
  readonly retryable: boolean;

  constructor(code: HybridErrorPayload["code"], message: string, retryable = false) {
    // A validation acknowledgement is different from an uncertain write.
    // Preserve short field-validation reasons for programmatic consumers
    // outside the localized, enumerable UI contract. Never retain provider
    // traces, credentials, request values or transport diagnostics.
    const reason = code === "VALIDATION_ERROR" &&
      /^(?:Invalid|Missing|Unsupported) [a-z]+(?: [a-z]+){0,4}$/.test(message)
      ? message : undefined;
    super(arabicFeedback(message), reason ? {cause: reason} : undefined);
    this.name = "HybridBridgeError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type HybridBridgeTransport = {
  postMessage: (serializedJson: string) => void;
};

declare global {
  interface Window {
    /** Existing Android WebViewCompat JavaScript bridge from Commit 0d734ca (HybridHomeView.kt). */
    NasqoHome?: {
      postMessage: (message: string) => void;
      addEventListener?: (type: "message", listener: (event: { data?: unknown }) => void) => void;
      onmessage?: ((event: { data?: unknown }) => void) | null;
    };
    NasqoFlutterBridge?: {
      postMessage: (message: string) => void;
    };
    flutter_inappwebview?: {
      callHandler: (handlerName: string, ...args: unknown[]) => unknown;
    };
    __nasqoHybridReceive?: (rawMessage: unknown) => boolean;
    __nasqoHybridReady?: boolean;
  }
}

type PendingRequest = {
  action: HybridCommandAction;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  watchdogTimer?: ReturnType<typeof setTimeout> | null;
  startedAtMs: number;
  workspaceId?: string;
  lockKey?: string;
};

type HostEventListener = (payload: unknown, envelope: HybridHostEventEnvelope) => void;

export interface InvokeOptions {
  timeoutMs?: number;
  idempotencyKey?: string;
  /** Logical operation fingerprint used to block duplicate concurrent financial writes. */
  dedupeKey?: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const HEAVY_OPERATION_TIMEOUT_MS = 35_000;
// Large atomic card imports include SQLite validation and a refreshed snapshot.
const TABULAR_IMPORT_TIMEOUT_MS = 120_000;
const RESTORE_LOCK_KEY = "interactive:restoreLocalBackup";
const RESTORE_MIN_PROBE_AGE_MS = 1_000;
const RESTORE_PROBE_TIMEOUT_MS = 3_000;
const RESTORE_WATCHDOG_INTERVAL_MS = 15_000;

export class NasqoHybridBridge {
  private seq = 0;
  private pending = new Map<string, PendingRequest>();
  // A cold Home and the first subscribed screen can request the exact same
  // read-only SQLite snapshot concurrently. Avoid repeating the expensive
  // native snapshot, while never sharing reads across a state-change boundary.
  private snapshotReads = new Map<string, Promise<unknown>>();
  private snapshotRevision = 0;
  private activeFinancialLocks = new Set<string>();
  private eventListeners = new Map<HybridHostEventType, Set<HostEventListener>>();
  private customTransport: HybridBridgeTransport | null = null;
  private boundToWindow = false;
  private boundLifecycleListeners = false;
  private boundNasqoHomeRef: Window["NasqoHome"] | null = null;
  private restoreReconcileInFlight: Promise<"none" | "in_progress" | "recovered_restored" | "unlocked"> | null = null;
  private readOnlyFinancialMode = false;
  private localAccountCreation = false;
  private localDocumentPosting = false;
  private localStockPosting = false;
  private localCatalogEditing = false;

  constructor() {
    this.bindGlobalReceiver();
  }

  bindGlobalReceiver(): void {
    if (typeof window === "undefined") return;
    if (!this.boundToWindow) {
      this.boundToWindow = true;
      window.__nasqoHybridReceive = (rawMessage: unknown) => this.handleInbound(rawMessage);
    }
    if (
      window.NasqoHome &&
      typeof window.NasqoHome.addEventListener === "function" &&
      this.boundNasqoHomeRef !== window.NasqoHome
    ) {
      this.boundNasqoHomeRef = window.NasqoHome;
      window.NasqoHome.addEventListener("message", (event) => {
        if (event && event.data !== undefined) {
          if (typeof window.__nasqoHybridReceive === "function") {
            window.__nasqoHybridReceive(event.data);
          } else {
            this.handleInbound(event.data);
          }
        }
      });
    }
    if (!this.boundLifecycleListeners) {
      this.boundLifecycleListeners = true;
      const triggerFocusRecovery = () => {
        const active = this.findPendingRestore();
        if (!active) return;
        if (Date.now() - active[1].startedAtMs >= RESTORE_MIN_PROBE_AGE_MS) {
          void this.reconcilePendingRestore();
        }
      };
      if (typeof window.addEventListener === "function") {
        window.addEventListener("focus", triggerFocusRecovery);
      }
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            triggerFocusRecovery();
          }
        });
      }
    }
  }

  /**
   * Client-side UX/defense-in-depth guard only.
   * Dart MUST independently enforce command authorization, and SQLite MUST enforce
   * atomic transactions with UNIQUE(idempotency_key) to prevent duplicate posting.
   */
  setReadOnlyFinancialMode(enabled: boolean): void {
    this.readOnlyFinancialMode = enabled;
  }

  setLocalAccountCreation(enabled: boolean): void {
    this.localAccountCreation = enabled;
  }

  setLocalDocumentPosting(enabled: boolean): void {
    this.localDocumentPosting = enabled;
  }

  setLocalStockPosting(enabled: boolean): void {
    this.localStockPosting = enabled;
  }

  setLocalCatalogEditing(enabled: boolean): void {
    this.localCatalogEditing = enabled;
  }

  isReadOnlyFinancialMode(): boolean {
    return this.readOnlyFinancialMode;
  }

  setTransportForTesting(transport: HybridBridgeTransport | null): void {
    this.customTransport = transport;
  }

  getActiveTransportName(): "custom" | "NasqoHome" | "NasqoFlutterBridge" | "flutter_inappwebview" | "none" {
    if (this.customTransport) return "custom";
    if (typeof window === "undefined") return "none";
    if (window.NasqoHome && typeof window.NasqoHome.postMessage === "function") return "NasqoHome";
    if (window.NasqoFlutterBridge && typeof window.NasqoFlutterBridge.postMessage === "function") {
      return "NasqoFlutterBridge";
    }
    if (window.flutter_inappwebview && typeof window.flutter_inappwebview.callHandler === "function") {
      return "flutter_inappwebview";
    }
    return "none";
  }

  hasNativeTransport(): boolean {
    return this.getActiveTransportName() !== "none";
  }

  private resolveTransport(): HybridBridgeTransport | null {
    if (this.customTransport) return this.customTransport;
    if (typeof window === "undefined") return null;
    if (window.NasqoHome && typeof window.NasqoHome.postMessage === "function") {
      this.bindGlobalReceiver();
      return {
        postMessage: (json) => window.NasqoHome!.postMessage(json),
      };
    }
    if (window.NasqoFlutterBridge && typeof window.NasqoFlutterBridge.postMessage === "function") {
      return {
        postMessage: (json) => window.NasqoFlutterBridge!.postMessage(json),
      };
    }
    if (window.flutter_inappwebview && typeof window.flutter_inappwebview.callHandler === "function") {
      return {
        postMessage: (json) => {
          void window.flutter_inappwebview!.callHandler(HYBRID_BRIDGE_CHANNEL_NAME, json);
        },
      };
    }
    return null;
  }

  private nextRequestId(action: HybridCommandAction): string {
    this.seq += 1;
    const rand = Math.random().toString(36).slice(2, 7);
    return `req_${action}_${Date.now()}_${this.seq}_${rand}`;
  }

  isFinancialOperationInFlight(dedupeKey: string): boolean {
    return this.activeFinancialLocks.has(dedupeKey);
  }

  isRestoreInFlight(): boolean {
    return this.activeFinancialLocks.has(RESTORE_LOCK_KEY);
  }

  private clearRequestTimers(entry: PendingRequest): void {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (entry.watchdogTimer) {
      clearTimeout(entry.watchdogTimer);
      entry.watchdogTimer = null;
    }
  }

  private findPendingRestore(): [string, PendingRequest] | undefined {
    for (const pair of this.pending.entries()) {
      if (pair[1].action === "restoreLocalBackup") return pair;
    }
    return undefined;
  }

  private armRestoreWatchdog(requestId: string): void {
    const entry = this.pending.get(requestId);
    if (!entry || entry.action !== "restoreLocalBackup") return;
    if (entry.watchdogTimer) {
      clearTimeout(entry.watchdogTimer);
      entry.watchdogTimer = null;
    }
    const timer = setTimeout(() => {
      const current = this.pending.get(requestId);
      if (!current) return;
      current.watchdogTimer = null;
      void this.reconcilePendingRestore().then((outcome) => {
        if (outcome === "in_progress" && this.pending.has(requestId)) {
          this.armRestoreWatchdog(requestId);
        }
      });
    }, RESTORE_WATCHDOG_INTERVAL_MS);
    (timer as unknown as { unref?: () => void })?.unref?.();
    entry.watchdogTimer = timer;
  }

  private settleAbandonedRestore(requestId: string): void {
    const entry = this.pending.get(requestId);
    if (!entry) {
      this.activeFinancialLocks.delete(RESTORE_LOCK_KEY);
      return;
    }
    this.clearRequestTimers(entry);
    this.pending.delete(requestId);
    if (entry.lockKey) {
      this.activeFinancialLocks.delete(entry.lockKey);
    }
    entry.reject(
      new HybridBridgeError(
        "TIMEOUT",
        "فُقد تأكيد الاستعادة السابقة وتأكد عدم انشغال الخدمة؛ أُعيد تحرير القفل بأمان.",
        true,
      ),
    );
  }

  async reconcilePendingRestore(): Promise<"none" | "in_progress" | "recovered_restored" | "unlocked"> {
    if (this.restoreReconcileInFlight) {
      return this.restoreReconcileInFlight;
    }
    const task = (async (): Promise<"none" | "in_progress" | "recovered_restored" | "unlocked"> => {
      const found = this.findPendingRestore();
      if (!found) {
        this.activeFinancialLocks.delete(RESTORE_LOCK_KEY);
        return "none";
      }
      const [reqId, entry] = found;
      const workspaceId = entry.workspaceId || "local-erp-workspace";
      try {
        const status = await this.invokeDirect<"localToolsAction", HybridRestoreStatusResult>(
          "localToolsAction",
          { workspaceId, operation: "restoreStatus", requestId: reqId },
          { timeoutMs: RESTORE_PROBE_TIMEOUT_MS },
        );
        if (!this.pending.has(reqId)) {
          return "none";
        }
        if (status?.state === "completed" && status.receipt && status.receipt.requestId === reqId) {
          const envelope: HybridResponseEnvelope = {
            protocolVersion: HYBRID_PROTOCOL_VERSION,
            kind: "response",
            requestId: reqId,
            action: "restoreLocalBackup",
            ok: Boolean(status.receipt.ok),
            ...(status.receipt.ok
              ? { data: status.receipt.data }
              : { error: status.receipt.error }),
            timestampMs: Date.now(),
          };
          this.handleInbound(envelope);
          const restored = Boolean(
            status.receipt.ok &&
              status.receipt.data &&
              (status.receipt.data as Record<string, unknown>).nativeRestored === true,
          );
          return restored ? "recovered_restored" : "unlocked";
        }
        if (status?.state === "in_progress" || (status?.busy === true && status?.state !== "completed")) {
          return "in_progress";
        }
        if (status?.state === "idle" && status.busy === false) {
          this.settleAbandonedRestore(reqId);
          return "unlocked";
        }
        return "in_progress";
      } catch (err) {
        if (!this.pending.has(reqId)) {
          return "none";
        }
        if (err instanceof HybridBridgeError && err.code === "VALIDATION_ERROR") {
          try {
            await this.invokeDirect("localToolsAction", { workspaceId, operation: "status" }, { timeoutMs: RESTORE_PROBE_TIMEOUT_MS });
            if (!this.pending.has(reqId)) return "none";
            this.settleAbandonedRestore(reqId);
            return "unlocked";
          } catch {
            if (!this.pending.has(reqId)) return "none";
            return "in_progress";
          }
        }
        return "in_progress";
      }
    })();
    this.restoreReconcileInFlight = task;
    try {
      return await task;
    } finally {
      if (this.restoreReconcileInFlight === task) {
        this.restoreReconcileInFlight = null;
      }
    }
  }

  async invoke<A extends HybridCommandAction, R = unknown>(
    action: A,
    payload: HybridCommandPayloadMap[A],
    options: InvokeOptions = {},
  ): Promise<R> {
    // Invalidate at mutation start; acknowledgement is a second boundary.
    if (this.changesSnapshot(action)) this.snapshotRevision++;
    return this.invokeDirect<A, R>(action, payload, options);
  }

  private changesSnapshot(action: HybridCommandAction): boolean {
    return isFinancialMutationCommand(action) ||
      action === "saveUiPreferences" || action === "saveErpData" ||
      action === "saveErpRecords" || action === "restoreLocalBackup";
  }

  private async invokeDirect<A extends HybridCommandAction, R = unknown>(
    action: A,
    payload: HybridCommandPayloadMap[A],
    options: InvokeOptions = {},
  ): Promise<R> {
    if (!isAllowedHybridCommand(action)) {
      throw new HybridBridgeError("UNAUTHORIZED_ACTION", `الأمر غير مصرح به: ${String(action)}`);
    }

    const isFinancial = isFinancialMutationCommand(action);
    const catalogAction = this.localCatalogEditing && ["completeBusinessSetup","deleteCashbox","deleteAccountGroup","deleteWarehouse","saveCashbox","saveAccountGroup","saveCurrency","deleteCurrency","deleteAccount",
      "updateInventoryItem","deleteInventoryItem","importAccountCards","importInventoryItems","batchUpdateInventoryItems","saveWarehouse","saveCatalogDictionary"].includes(action);
    if (isFinancial && this.readOnlyFinancialMode && !catalogAction && !(action === "saveAccount" && this.localAccountCreation) && !((action === "createLedgerEntry" || action === "updateLedgerEntry" || action === "setLedgerDeleted" || action === "permanentlyDeleteLedger") && this.localDocumentPosting) && !((action === "saveWarehouse" || action === "createInventoryItem" || action === "createStockTransfer" || action === "postInventoryStockOperation" || action === "importOpeningStock") && this.localStockPosting)) {
      throw new HybridBridgeError(
        "UNAUTHORIZED_ACTION",
        "في هذه الدفعة تبقى العمليات المالية للقراءة والعرض فقط؛ الترحيل يتم حصريًا عبر Flutter وSQLite.",
        false,
      );
    }
    let serializedPayload: string;
    try { serializedPayload = stringifyFinancialJson(payload); }
    catch (error) {
      if (error instanceof FinancialJsonPrecisionError) throw new HybridBridgeError("VALIDATION_ERROR", error.message, false);
      throw error;
    }
    const lockKey = isFinancial
      ? options.dedupeKey || `${action}:${serializedPayload}`
      : action === "restoreLocalBackup"
        ? RESTORE_LOCK_KEY
        : undefined;
    if (lockKey && this.activeFinancialLocks.has(lockKey)) {
      if (action === "restoreLocalBackup") {
        const existing = this.findPendingRestore();
        if (
          this.restoreReconcileInFlight !== null ||
          !existing ||
          Date.now() - existing[1].startedAtMs < RESTORE_MIN_PROBE_AGE_MS
        ) {
          throw new HybridBridgeError(
            "DUPLICATE_REQUEST",
            "عملية استعادة النسخة قيد التنفيذ بالفعل.",
            false,
          );
        }
        const recovery = await this.reconcilePendingRestore();
        if (recovery === "recovered_restored") {
          return { nativeRestored: true, recoveredFromLostAck: true } as unknown as R;
        }
        if (recovery === "in_progress" || this.activeFinancialLocks.has(lockKey)) {
          throw new HybridBridgeError(
            "DUPLICATE_REQUEST",
            "عملية استعادة النسخة قيد التنفيذ بالفعل.",
            false,
          );
        }
      } else {
        throw new HybridBridgeError(
          "DUPLICATE_REQUEST",
          "العملية قيد التنفيذ بالفعل — تم منع تكرار الترحيل المالي.",
          false,
        );
      }
    }

    const idempotencyKey = isFinancial
      ? options.idempotencyKey || createIdempotencyKey(action)
      : options.idempotencyKey;

    const requestId = this.nextRequestId(action);
    const envelope: HybridRequestEnvelope<A> = {
      protocolVersion: HYBRID_PROTOCOL_VERSION,
      kind: "request",
      requestId,
      action,
      payload,
      timestampMs: Date.now(),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };

    const validation = validateHybridRequestEnvelope(envelope);
    if (!validation.valid) {
      throw new HybridBridgeError("VALIDATION_ERROR", validation.reason, false);
    }
    let serialized: string;
    try { serialized = stringifyFinancialJson(envelope); }
    catch (error) {
      if (error instanceof FinancialJsonPrecisionError) throw new HybridBridgeError("VALIDATION_ERROR", error.message, false);
      throw error;
    }
    if (serialized.length > hybridRequestLengthLimit(action)) {
      throw new HybridBridgeError("VALIDATION_ERROR", "حجم بيانات العملية يتجاوز الحد المسموح. قلّل عدد السجلات أو طول النصوص ثم أعد المحاولة.");
    }

    const transport = this.resolveTransport();
    if (!transport) {
      throw new HybridBridgeError(
        "SERVICE_UNAVAILABLE",
        "جسر تطبيق Flutter غير متصل حاليًا؛ تعذر تنفيذ العملية.",
        true,
      );
    }

    // Interactive local restore spans user-paced OS file picker, decryption key,
    // safety-copy export and replacement confirmation dialogs, and native
    // Android guarantees a correlated response on cancel, failure or commit.
    // Do not drop pending acks on an arbitrary timer unless explicitly passed.
    const timeoutMs =
      options.timeoutMs ??
      (action === "restoreLocalBackup"
        ? null
        : action === "importInventoryItems" || action === "importAccountCards"
          ? TABULAR_IMPORT_TIMEOUT_MS
          : action === "restoreWorkspace" || action === "openInvoiceRoles" || action === "openStockReconciliation" || action === "backupWorkspace" || action === "pickFile"
            ? HEAVY_OPERATION_TIMEOUT_MS
            : DEFAULT_TIMEOUT_MS);

    if (lockKey) {
      this.activeFinancialLocks.add(lockKey);
    }

    // Validate the actual wire envelope as well as the original input: custom
    // serialization can change a payload between the two serialization passes.
    // Identity must describe exactly what native receives, without calling user
    // serializers again or letting omitted forbidden input keys bypass checks.
    const snapshotEnvelope = action === "getSnapshot"
      ? JSON.parse(serialized) as HybridRequestEnvelope<"getSnapshot">
      : undefined;
    if (snapshotEnvelope) {
      const wireValidation = validateHybridRequestEnvelope(snapshotEnvelope);
      if (!wireValidation.valid) {
        throw new HybridBridgeError("VALIDATION_ERROR", wireValidation.reason, false);
      }
    }
    const snapshotKey = snapshotEnvelope
      ? JSON.stringify([
          this.snapshotRevision, snapshotEnvelope.payload, timeoutMs,
          options.idempotencyKey ?? null, options.dedupeKey ?? null,
        ])
      : undefined;
    if (snapshotKey !== undefined) {
      const previous = this.snapshotReads.get(snapshotKey);
      if (previous) return previous as Promise<R>;
    }

    const pending = new Promise<R>((resolve, reject) => {
      const timer = timeoutMs === null
        ? null
        : setTimeout(() => {
            const entry = this.pending.get(requestId);
            if (!entry) return;
            this.pending.delete(requestId);
            if (entry.lockKey) this.activeFinancialLocks.delete(entry.lockKey);
            reject(
              new HybridBridgeError(
                "TIMEOUT",
                "انتهت مهلة انتظار تأكيد الخدمة من تطبيق Flutter. يرجى التحقق من السجل قبل إعادة المحاولة.",
                true,
              ),
            );
          }, timeoutMs);

      const startedAtMs = Date.now();
      const rawWorkspaceId = (payload as { workspaceId?: unknown })?.workspaceId;
      const workspaceId = typeof rawWorkspaceId === "string" && rawWorkspaceId.trim() ? rawWorkspaceId : undefined;
      this.pending.set(requestId, {
        action,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        watchdogTimer: null,
        startedAtMs,
        workspaceId,
        lockKey,
      });

      if (action === "restoreLocalBackup" && timeoutMs === null) {
        this.armRestoreWatchdog(requestId);
      }

      try {
        transport.postMessage(serialized);
      } catch (err) {
        const entry = this.pending.get(requestId);
        if (entry) this.clearRequestTimers(entry);
        else if (timer !== null) clearTimeout(timer);
        this.pending.delete(requestId);
        if (lockKey) this.activeFinancialLocks.delete(lockKey);
        reject(
          new HybridBridgeError(
            "SERVICE_UNAVAILABLE",
            err instanceof Error ? err.message : "فشل إرسال الرسالة عبر جسر Flutter.",
            true,
          ),
        );
      }
    });
    if (snapshotKey !== undefined) {
      this.snapshotReads.set(snapshotKey, pending);
      const release = () => {
        if (this.snapshotReads.get(snapshotKey) === pending) {
          this.snapshotReads.delete(snapshotKey);
        }
      };
      void pending.then(release, release);
    }
    return pending;
  }

  /** Fire-and-forget notification for non-critical UI telemetry like route transitions. */
  notify<A extends HybridCommandAction>(action: A, payload: HybridCommandPayloadMap[A]): void {
    if (!this.hasNativeTransport()) return;
    void this.invoke(action, payload, { timeoutMs: 4000 }).catch(() => {
      // Non-blocking UI notification; ignore host unavailability
    });
  }

  handleInbound(rawMessage: unknown): boolean {
    const validated = validateHybridInboundMessage(rawMessage);
    if (!validated.valid) {
      return false;
    }

    const msg = validated.value;
    if (msg.kind === "event" && msg.event === "snapshotUpdated") {
      this.snapshotRevision++;
    }
    if (msg.kind === "response") {
      return this.resolveResponse(msg);
    }

    const listeners = this.eventListeners.get(msg.event);
    if (listeners) {
      for (const listener of listeners) {
        try {
          listener(msg.payload, msg);
        } catch {
          // Isolate listener errors
        }
      }
    }
    return true;
  }

  private resolveResponse(msg: HybridResponseEnvelope): boolean {
    const entry = this.pending.get(msg.requestId);
    if (!entry) return false;

    // Legacy hosts may omit action; when present, it MUST match the request.
    // A mismatched action must not clear the timer, unlock a financial write,
    // or falsely acknowledge a different request with the same requestId.
    if (msg.action !== undefined && msg.action !== entry.action) return false;

    this.clearRequestTimers(entry);
    this.pending.delete(msg.requestId);
    if (entry.lockKey) {
      this.activeFinancialLocks.delete(entry.lockKey);
    }

    if (msg.ok) {
      // Legacy hosts may not emit snapshotUpdated. Invalidate before resolving
      // the successful mutation so a post-ACK read cannot join a pre-ACK read.
      if (this.changesSnapshot(entry.action)) this.snapshotRevision++;
      entry.resolve(msg.data);
    } else {
      const errCode = msg.error?.code ?? "INTERNAL_ERROR";
      const errMsg = msg.error?.message || "رفضت خدمة Flutter تنفيذ العملية.";
      entry.reject(new HybridBridgeError(errCode, errMsg, Boolean(msg.error?.retryable)));
    }
    return true;
  }

  onHostEvent<T = unknown>(
    event: HybridHostEventType,
    listener: (payload: T, envelope: HybridHostEventEnvelope) => void,
  ): () => void {
    let set = this.eventListeners.get(event);
    if (!set) {
      set = new Set();
      this.eventListeners.set(event, set);
    }
    const wrapped: HostEventListener = (payload, env) => listener(payload as T, env);
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  resetForTesting(): void {
    for (const entry of this.pending.values()) {
      this.clearRequestTimers(entry);
    }
    this.pending.clear();
    this.restoreReconcileInFlight = null;
    this.snapshotReads.clear();
    this.snapshotRevision = 0;
    this.activeFinancialLocks.clear();
    this.eventListeners.clear();
    this.customTransport = null;
    this.readOnlyFinancialMode = false;
    this.localAccountCreation = false;
    this.localDocumentPosting = false;
    this.localStockPosting = false;
    this.localCatalogEditing = false;
  }
}

export const hybridBridge = new NasqoHybridBridge();
