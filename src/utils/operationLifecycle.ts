import { arabicFeedback } from "./arabicFeedback";

/**
 * Unified Operation Lifecycle State Machine (IAIL::V19.0).
 * IDLE -> VALIDATING -> RUNNING -> SUCCESS / FAILURE / CANCELLED.
 *
 * Enforces duplicate-submission locking, real-only progress values,
 * and irreversible-commit protection for financial operations.
 */
export type OperationStatus =
  | "IDLE"
  | "VALIDATING"
  | "RUNNING"
  | "SUCCESS"
  | "FAILURE"
  | "CANCELLED";

export interface OperationSnapshot {
  status: OperationStatus;
  operationKey: string | null;
  message: string;
  committed: boolean;
  /** Determinate progress in [0, 1] ONLY when measurable; null when indeterminate. */
  progress: number | null;
}

export class OperationLifecycle {
  private snapshot: OperationSnapshot = {
    status: "IDLE",
    operationKey: null,
    message: "",
    committed: false,
    progress: null,
  };
  private readonly inFlight = new Set<string>();

  getState(): Readonly<OperationSnapshot> {
    return this.snapshot;
  }

  isBusy(operationKey: string): boolean {
    return this.inFlight.has(operationKey);
  }

  beginValidation(operationKey: string, message = "جارٍ التحقق من البيانات..."): boolean {
    if (this.inFlight.has(operationKey)) return false;
    this.inFlight.add(operationKey);
    this.snapshot = {
      status: "VALIDATING",
      operationKey,
      message,
      committed: false,
      progress: null,
    };
    return true;
  }

  markRunning(operationKey: string, message = "جارٍ التنفيذ...", progress: number | null = null): void {
    if (!this.inFlight.has(operationKey)) return;
    const clamped =
      typeof progress === "number" && Number.isFinite(progress)
        ? Math.max(0, Math.min(1, progress))
        : null;
    this.snapshot = {
      ...this.snapshot,
      status: "RUNNING",
      operationKey,
      message,
      progress: clamped,
    };
  }

  markCommitted(operationKey: string): void {
    if (this.snapshot.operationKey !== operationKey) return;
    this.snapshot = { ...this.snapshot, committed: true };
  }

  completeSuccess(operationKey: string, message: string): void {
    this.inFlight.delete(operationKey);
    this.snapshot = {
      status: "SUCCESS",
      operationKey,
      message,
      committed: true,
      progress: 1,
    };
  }

  completeFailure(operationKey: string, error: unknown, fallback?: string): string {
    this.inFlight.delete(operationKey);
    const safeMessage = arabicFeedback(error, fallback);
    this.snapshot = {
      status: "FAILURE",
      operationKey,
      message: safeMessage,
      committed: this.snapshot.committed,
      progress: null,
    };
    return safeMessage;
  }

  cancel(operationKey: string, message = "تم إلغاء العملية."): boolean {
    if (!this.inFlight.has(operationKey)) return false;
    if (this.snapshot.operationKey === operationKey && this.snapshot.committed) {
      return false;
    }
    this.inFlight.delete(operationKey);
    this.snapshot = {
      status: "CANCELLED",
      operationKey,
      message,
      committed: false,
      progress: null,
    };
    return true;
  }

  reset(): void {
    if (this.inFlight.size > 0) return;
    this.snapshot = {
      status: "IDLE",
      operationKey: null,
      message: "",
      committed: false,
      progress: null,
    };
  }
}
