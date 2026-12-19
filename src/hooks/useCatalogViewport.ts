import { useLayoutEffect, useRef, useState } from "react";
import { useKeyboardInsets } from "../mobile";

/**
 * Keeps the catalog editor layout and focused field clear of the mobile
 * keyboard and sticky save bar without double-counting safe-area insets.
 */
export function useCatalogViewport(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardInsets();
  const [height, setHeight] = useState<number>();

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let frame = 0;
    let focusFrame = 0;

    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const current = ref.current;
        if (!current) return;
        const parent = current.parentElement;
        const bounds = parent ? parent.getBoundingClientRect() : current.getBoundingClientRect();
        const vv = window.visualViewport;
        const viewportBottom = vv ? vv.height + vv.offsetTop : window.innerHeight;
        const available = Math.max(
          0,
          Math.min(bounds.height - keyboard.bottomInset, viewportBottom - bounds.top),
        );
        const isShrunk = keyboard.bottomInset > 0 || viewportBottom < bounds.bottom - 2;
        setHeight(isShrunk ? Math.round(available) : undefined);

        if (!active) return;
        cancelAnimationFrame(focusFrame);
        focusFrame = requestAnimationFrame(() => {
          const focus = document.activeElement;
          if (!(focus instanceof HTMLElement) || !current.contains(focus)) return;
          const scrollBody = current.querySelector<HTMLElement>(".mobile-scroll");
          if (!scrollBody || !scrollBody.contains(focus)) return;
          const actionsBar = current.querySelector<HTMLElement>(".items-catalog-actions-row");
          const actionsHeight = actionsBar ? actionsBar.getBoundingClientRect().height : 0;
          const b = scrollBody.getBoundingClientRect();
          const f = focus.getBoundingClientRect();
          const bottomLimit = b.bottom - actionsHeight - 14;
          if (f.bottom > bottomLimit) {
            scrollBody.scrollTop += f.bottom - bottomLimit;
          } else if (f.top < b.top + 12) {
            scrollBody.scrollTop -= b.top + 12 - f.top;
          }
        });
      });
    };

    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.parentElement) observer.observe(node.parentElement);
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("scroll", measure);
    node.addEventListener("focusin", measure);

    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(focusFrame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("scroll", measure);
      node.removeEventListener("focusin", measure);
    };
  }, [active, keyboard.bottomInset]);

  return { ref, height };
}
