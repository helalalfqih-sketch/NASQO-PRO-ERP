import { arabicFeedback } from "./arabicFeedback.ts";

export interface NativeLocalRestoreOutcome {
  status: "restored" | "cancelled" | "ignored" | "failed";
  reloaded: boolean;
  errorMessage?: string;
}

export interface NativeLocalRestoreRunnerDeps {
  invokeRestore: () => Promise<Record<string, unknown> | null | undefined>;
  reload: () => void;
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
  const fallback = deps.fallbackErrorMessage ?? "تعذر استعادة النسخة المحلية.";

  return async (): Promise<NativeLocalRestoreOutcome> => {
    try {
      const result = await deps.invokeRestore();
      if (result && result.nativeRestored === true) {
        if (!reloaded) {
          reloaded = true;
          deps.reload();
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
    }
  };
}
