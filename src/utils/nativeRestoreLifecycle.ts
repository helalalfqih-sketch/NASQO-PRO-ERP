import { arabicFeedback } from "./arabicFeedback.ts";

export interface NativeLocalRestoreOutcome {
  status: "restored" | "cancelled" | "ignored" | "failed";
  reloaded: boolean;
  errorMessage?: string;
}

export interface NativeLocalRestoreRunnerDeps {
  invokeRestore: () => Promise<Record<string, unknown> | null | undefined>;
  reload: () => void;
  /** Suspend background reads across the picker, replacement and native dialogs. */
  onPendingChange?: (pending: boolean) => void;
  onError: (arabicMessage: string) => void;
  fallbackErrorMessage?: string;
}

/**
 * Coordinates interactive native local backup restore so a correlated
 * `nativeRestored: true` acknowledgement triggers at most one UI reload,
 * while cancellation, uncertain replies and errors leave UI state intact.
 */
export function createNativeLocalRestoreRunner(
  deps: NativeLocalRestoreRunnerDeps,
): () => Promise<NativeLocalRestoreOutcome> {
  let reloaded = false;
  let pending = 0;
  const fallback = deps.fallbackErrorMessage ?? "تعذر استعادة النسخة المحلية.";

  return async (): Promise<NativeLocalRestoreOutcome> => {
    if (++pending === 1 && !reloaded) deps.onPendingChange?.(true);
    try {
      const result = await deps.invokeRestore();
      if (result && result.nativeRestored === true) {
        if (!reloaded) {
          reloaded = true;
          try {
            deps.reload();
          } catch {
            // SQLite has committed. Never suggest submitting the restore again.
            const errorMessage = "تمت الاستعادة. أغلق التطبيق وافتحه مجددًا لتحديث الرئيسية دون إعادة الاستعادة.";
            deps.onError(errorMessage);
            return { status: "restored", reloaded: false, errorMessage };
          }
          return { status: "restored", reloaded: true };
        }
        return { status: "restored", reloaded: false };
      }
      if (result && result.cancelled === true) {
        return { status: "cancelled", reloaded: false };
      }
      return { status: "ignored", reloaded: false };
    } catch (error: unknown) {
      const errorMessage = arabicFeedback(error, fallback);
      deps.onError(errorMessage);
      return { status: "failed", reloaded: false, errorMessage };
    } finally {
      // A rejected duplicate must not re-enable queries while the first picker
      // is still active. A confirmed replacement retires this WebView entirely.
      if (--pending === 0 && !reloaded) deps.onPendingChange?.(false);
    }
  };
}
