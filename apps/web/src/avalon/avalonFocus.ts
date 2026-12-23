import { useState } from "react";

/**
 * Where a controlled dialog hands focus back. Base UI records what had focus only after the
 * popup's `autoFocus` field has taken it, so a dialog mounted already open had nothing to return
 * to; this reads it as the dialog renders open, before that field commits.
 */
export function useAvalonDialogFinalFocus(open: boolean | undefined) {
  const [seen, setSeen] = useState(() => ({ open, from: open === true ? avalonOpener() : null }));
  if (seen.open !== open) setSeen({ open, from: open === true ? avalonOpener() : seen.from });
  if (open === undefined) return undefined;
  const from = seen.from;
  return () => {
    const active = document.activeElement;
    // Focus something else already took, such as the page a result opened, stays there.
    if (active !== null && active !== document.body && !active.closest("[role=dialog]")) {
      return false;
    }
    return from?.isConnected === true ? from : true;
  };
}

function avalonOpener() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  // A menu's item is gone once the menu closes; its trigger stays.
  const menu = active.closest<HTMLElement>("[role=menu]");
  if (menu === null || menu.id === "") return active;
  return document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`) ?? active;
}

const shown = (element: Element) =>
  element.isConnected && element.checkVisibility() && !element.matches(":disabled");

/**
 * A ref for a part whose focused control can go away under the person's hand, such as a card's
 * buttons once it settles. Focus then moves to `to(part)`, or the part, instead of the page. Focus
 * that left the part on purpose is left alone.
 */
export function avalonKeepFocus(to?: (part: HTMLElement) => HTMLElement | null | undefined) {
  return (part: HTMLElement | null) => {
    if (part === null) return;
    let held: Element | null = null;
    const enter = (event: FocusEvent) => {
      held = event.target instanceof Element ? event.target : null;
    };
    const leave = (event: FocusEvent) => {
      const from = event.target;
      queueMicrotask(() => {
        if (held === from && held !== null && shown(held)) held = null;
      });
    };
    const watch = new MutationObserver(() => {
      if (held === null || shown(held)) return;
      held = null;
      const active = document.activeElement;
      if (active !== null && active !== document.body && shown(active)) return;
      (to?.(part) ?? part).focus({ preventScroll: true });
    });
    part.addEventListener("focusin", enter);
    part.addEventListener("focusout", leave);
    watch.observe(part, { childList: true, subtree: true, attributeFilter: ["disabled"] });
    return () => {
      part.removeEventListener("focusin", enter);
      part.removeEventListener("focusout", leave);
      watch.disconnect();
    };
  };
}

/** A ref for what opens over the list it was opened from: it takes the focus the list lost. */
export function avalonTakeLostFocus(node: HTMLElement | null) {
  const active = document.activeElement;
  if (node !== null && (active === null || active === document.body || !shown(active)))
    node.focus({ preventScroll: true });
}
