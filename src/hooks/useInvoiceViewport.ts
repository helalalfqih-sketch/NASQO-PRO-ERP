import { useLayoutEffect, useRef, useState } from 'react';
import { useKeyboardInsets } from '../mobile';

/** Measures the app-owned layer, so a desktop phone frame and a native WebView
 * both clear the keyboard without counting the IME inset twice. */
export function useInvoiceViewport(open: boolean, scrollBody = '.invoice-modal-body') {
  const ref = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardInsets();
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0, focusFrame = 0, flushFrame = 0;
    let lastMeasuredHeight: number | undefined;
    let pendingStyleRestore: (() => void) | null = null;
    const flushDialogAccessibility = (layer: HTMLElement) => {
      cancelAnimationFrame(flushFrame);
      pendingStyleRestore?.();
      pendingStyleRestore = null;
      flushFrame = requestAnimationFrame(() => {
        const dialog = layer.querySelector<HTMLElement>('[role="dialog"]');
        if (!dialog || dialog.hasAttribute('inert') || dialog.getAttribute('aria-hidden') === 'true') return;
        // Re-commit layout, clamped scroll offset and dialog focus so Chromium WebView
        // refreshes cached AXRelativeBounds after IME dismissal without visual shift.
        void dialog.getBoundingClientRect();
        const body = dialog.querySelector<HTMLElement>(scrollBody);
        if (body) {
          const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight);
          const clamped = Math.min(body.scrollTop, maxScroll);
          if (maxScroll > 0) {
            body.scrollTop = clamped > 0 ? clamped - 1 : clamped + 1;
            void body.offsetTop;
            body.scrollTop = clamped;
          }
        }
        const activeEl = document.activeElement;
        if (document.visibilityState === 'visible' && dialog.hasAttribute('tabindex') &&
            (!activeEl || activeEl === document.body || activeEl === document.documentElement)) {
          dialog.focus({ preventScroll: true });
        }
        const prevWillChange = dialog.style.willChange;
        dialog.style.willChange = 'transform';
        void dialog.offsetHeight;
        pendingStyleRestore = () => {
          dialog.style.willChange = prevWillChange;
          void dialog.getBoundingClientRect();
        };
        flushFrame = requestAnimationFrame(() => {
          pendingStyleRestore?.();
          pendingStyleRestore = null;
        });
      });
    };
    const runMeasure = (forceFlush = false) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const node = ref.current;
        if (!node) return;
        const bounds = node.getBoundingClientRect(), vv = window.visualViewport;
        const viewportBottom = vv ? vv.height + vv.offsetTop : window.innerHeight;
        const available = Math.max(0, Math.min(bounds.height - keyboard.bottomInset, viewportBottom - bounds.top));
        const rounded = Math.round(available);
        const expanded = lastMeasuredHeight !== undefined && rounded > lastMeasuredHeight + 16;
        lastMeasuredHeight = rounded;
        setHeight(rounded);
        if (forceFlush || expanded) flushDialogAccessibility(node);
        cancelAnimationFrame(focusFrame);
        focusFrame = requestAnimationFrame(() => {
        const focus = document.activeElement;
        if (focus instanceof HTMLElement && node.contains(focus)) {
          const body = node.querySelector<HTMLElement>(scrollBody);
          if (body && body.contains(focus)) {
            const b = body.getBoundingClientRect(), f = focus.getBoundingClientRect();
            if (f.bottom > b.bottom - 12) body.scrollTop += f.bottom - b.bottom + 20;
            else if (f.top < b.top + 12) body.scrollTop -= b.top - f.top + 20;
          }
        }
        });
      });
    };
    const measure = () => runMeasure(false);
    const onViewportSync = () => runMeasure(true);
    const observer = new ResizeObserver(measure);
    if (ref.current) observer.observe(ref.current);
    measure(); window.addEventListener('resize', measure);
    window.addEventListener('nasqo:viewport-sync', onViewportSync);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    ref.current?.addEventListener('focusin', measure);
    ref.current?.addEventListener('focusout', measure);
    const node = ref.current;
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(focusFrame); cancelAnimationFrame(flushFrame);
      pendingStyleRestore?.(); pendingStyleRestore = null;
      observer.disconnect(); window.removeEventListener('resize', measure);
      window.removeEventListener('nasqo:viewport-sync', onViewportSync);
      window.visualViewport?.removeEventListener('resize', measure); window.visualViewport?.removeEventListener('scroll', measure); node?.removeEventListener('focusin', measure); node?.removeEventListener('focusout', measure); };
  }, [open, keyboard.bottomInset, scrollBody]);
  return { ref, height };
}
