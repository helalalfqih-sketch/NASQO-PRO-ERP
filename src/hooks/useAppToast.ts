import { useCallback, useEffect, useRef, useState } from "react";
import { arabicFeedback } from "../utils/arabicFeedback.ts";

export function useAppToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const showToast = useCallback((message: string, durationMs = 2600) => {
    cancel();
    setToast(arabicFeedback(message));
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setToast(null);
    }, durationMs);
  }, [cancel]);

  return { toast, showToast };
}
