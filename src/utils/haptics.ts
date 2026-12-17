const HAPTICS_STORAGE_KEY = "nasqo-haptics-enabled";
const HAPTIC_COOLDOWN_MS = 60;

export type HapticPattern =
  | "light"
  | "success"
  | "warning"
  | "pin"
  | "drop"
  | "selection"
  | "confirmation"
  | "failure";

const PATTERNS: Record<HapticPattern, number | number[]> = {
  light: 12,
  selection: 10,
  success: [16, 40, 22],
  confirmation: [16, 40, 22],
  warning: [28, 36, 28],
  failure: [36, 44, 36],
  pin: [14, 24, 18],
  drop: [18, 22],
};

const NATIVE_CATEGORY: Record<HapticPattern, "selection" | "confirmation" | "warning" | "failure"> = {
  light: "selection",
  selection: "selection",
  pin: "selection",
  success: "confirmation",
  confirmation: "confirmation",
  warning: "warning",
  drop: "warning",
  failure: "failure",
};

const lastTriggeredAt: Partial<Record<string, number>> = {};

export function readHapticsEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(HAPTICS_STORAGE_KEY);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeHapticsEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HAPTICS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage access errors
  }
}

export function triggerHaptic(pattern: HapticPattern = "light"): boolean {
  if (!readHapticsEnabled()) return false;
  const category = NATIVE_CATEGORY[pattern] ?? "selection";
  const now = Date.now();
  const prev = lastTriggeredAt[category] ?? 0;
  if (now - prev < HAPTIC_COOLDOWN_MS) return false;
  lastTriggeredAt[category] = now;

  // Prefer native Android Flutter HapticFeedback when running in Hybrid WebView.
  if (typeof window !== "undefined") {
    const bridge = (window as unknown as { NasqoHome?: { postMessage?: (msg: string) => void } }).NasqoHome;
    if (bridge && typeof bridge.postMessage === "function") {
      try {
        bridge.postMessage(
          JSON.stringify({
            protocolVersion: "1.0.0",
            kind: "request",
            requestId: `haptic-${now}-${Math.random().toString(36).slice(2, 6)}`,
            action: "triggerHaptic",
            payload: { category },
          }),
        );
        return true;
      } catch {
        // Fall through to navigator.vibrate
      }
    }
  }

  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return false;
  }
  try {
    return navigator.vibrate(PATTERNS[pattern]);
  } catch {
    return false;
  }
}
