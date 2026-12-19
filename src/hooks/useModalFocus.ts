import { useCallback, useLayoutEffect, useRef, useState, type RefCallback } from "react";

type Scope = { root: HTMLElement };
const scopes: Scope[] = [];
const selector = 'button,input:not([type="hidden"]),select,textarea,a[href],[tabindex],[contenteditable="true"]';
function available(el: HTMLElement): boolean {
  return el.isConnected && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
}
function topScope(): Scope | undefined {
  return [...scopes].reverse().find(scope => available(scope.root));
}
function controls(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(el =>
    el.tabIndex >= 0 && !el.matches(':disabled,[aria-disabled="true"]') && available(el));
}

/** Phone-scoped focus containment only. Existing Back/IME owners keep dismissal. */
export function useModalFocus<T extends HTMLElement>(active = true, restoreTo?: () => HTMLElement | null): RefCallback<T> {
  const [root, setRoot] = useState<T | null>(null);
  const restore = useRef(restoreTo);
  restore.current = restoreTo;
  const ref = useCallback((node: T | null) => { setRoot(node); }, []);
  useLayoutEffect(() => {
    if (!active || !root) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousTabIndex = root.getAttribute("tabindex");
    if (previousTabIndex === null) root.setAttribute("tabindex", "-1");
    const scope = { root };
    scopes.push(scope);
    let lastInside: HTMLElement = root;
    const focus = (el: HTMLElement) => el.focus({ preventScroll: true });
    const current = () => topScope() === scope;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || !current()) return;
      const items = controls(root);
      const focused = document.activeElement;
      if (!items.length) { event.preventDefault(); focus(root); return; }
      const first = items[0], last = items[items.length - 1];
      if (!root.contains(focused) || focused === root ||
          (!event.shiftKey && focused === last) || (event.shiftKey && focused === first)) {
        event.preventDefault(); focus(event.shiftKey ? last : first);
      }
    };
    let reclaimFrame = 0;
    const reclaimIfEscaped = () => {
      if (document.visibilityState !== "visible" || !current() || !available(root)) return;
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body && activeEl !== document.documentElement) return;
      focus(root);
    };
    const scheduleReclaim = () => {
      cancelAnimationFrame(reclaimFrame);
      reclaimFrame = requestAnimationFrame(reclaimIfEscaped);
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!current() || event.relatedTarget !== null) return;
      scheduleReclaim();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!current()) return;
      const target = event.target;
      if (target instanceof HTMLElement && root.contains(target)) { lastInside = target; return; }
      focus(available(lastInside) && !lastInside.matches(":disabled") ? lastInside : root);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("nasqo:viewport-sync", scheduleReclaim);
    if (current() && !root.contains(document.activeElement)) focus(root);
    return () => {
      cancelAnimationFrame(reclaimFrame);
      const ownedFocus = root.contains(document.activeElement) || document.activeElement === document.body;
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("nasqo:viewport-sync", scheduleReclaim);
      const index = scopes.indexOf(scope);
      if (index >= 0) scopes.splice(index, 1);
      if (previousTabIndex === null) root.removeAttribute("tabindex");
      queueMicrotask(() => {
        if (!ownedFocus) return;
        const target = restore.current?.() ?? opener;
        const parent = topScope();
        if (target && target !== document.body && available(target) && !target.matches(":disabled") &&
            (!parent || parent.root.contains(target))) focus(target);
        else if (parent && !parent.root.contains(document.activeElement)) focus(parent.root);
      });
    };
  }, [active, root]);
  return ref;
}
