import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useState } from "react";

/** Where the page beside the sidebar starts. */
export const AVALON_MAIN_ID = "avalon-main";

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

function avalonOpener(popup = "[role=menu]") {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  // A menu's item is gone once the menu closes; its trigger stays.
  const menu = active.closest<HTMLElement>(popup);
  if (menu === null || menu.id === "") return active;
  return document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`) ?? active;
}

/** What is open over the page, popovers too. T3 keeps a phone's closed sidebar in it as a hidden dialog. */
export const AVALON_OPEN_DIALOG = ':is([role="dialog"], [role="alertdialog"]):not([hidden])';

const shown = (element: Element) =>
  element.isConnected && element.checkVisibility() && !element.matches(":disabled");

const ROW = "[data-avalon-row]";
const LIST = "[data-avalon-block]";
const TICK = "[data-avalon-tick]";
/** Ends the wait of the save before this one. */
let stopHolding = () => {};

const rowsIn = (list: Element) => [...list.querySelectorAll<HTMLElement>(ROW)];

/**
 * Notes where the keyboard is before the record `id` is saved. What it returns is called once it
 * is: focus goes back to the control it was on, or, when the save took that away, to the open
 * record, the record's row, the row now in its place, or the list's own tabs.
 */
export function avalonHoldPlace(id: string) {
  stopHolding();
  const from = avalonOpener("[role=menu], [role=listbox], [role=dialog]");
  const panel = from?.closest<HTMLElement>("[data-engine-record]") ?? null;
  const own = `[data-avalon-row="${CSS.escape(id)}"]`;
  const list = from?.closest(LIST) ?? document.querySelector(own)?.closest(LIST) ?? null;
  const at = list === null ? -1 : rowsIn(list).findIndex((row) => row.matches(own));
  // From one tick to the next one, so the keyboard can go down a list.
  const ticks = from?.closest(TICK) != null;
  const next = () => {
    // Turned off only while it saves: it takes the keyboard once it is back on.
    if (from?.isConnected === true && from.checkVisibility() && !from.closest("[inert]"))
      return shown(from) ? from : null;
    if (panel !== null && shown(panel)) return panel;
    // An emptied list can leave the page whole; the record may stand in another by now.
    const here = list?.isConnected === true ? list : null;
    const rows = here === null ? [] : rowsIn(here);
    const row =
      rows.find((one) => one.matches(own)) ??
      rows[Math.min(Math.max(at, 0), rows.length - 1)] ??
      (here === null ? document.querySelector<HTMLElement>(own) : null);
    const tick = ticks
      ? row?.closest("li, tr")?.querySelector<HTMLElement>(`${TICK} button`)
      : null;
    if (tick) return tick;
    // A table's row is not a control; the name in it is.
    if (row !== null) return row.matches("button") ? row : row.querySelector("button");
    return (here ?? document.querySelector(LIST))?.querySelector<HTMLElement>("button") ?? null;
  };
  const place = () => {
    const active = document.activeElement;
    if (active !== null && active !== document.body && shown(active)) return;
    next()?.focus({ preventScroll: true });
  };
  return () => {
    stopHolding();
    requestAnimationFrame(place);
    // The page is read again a moment after the save, and only then does the row leave its list.
    const watch = new MutationObserver(place);
    watch.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["disabled"],
    });
    const cancel = scheduleAvalonBounded({ delayMs: 3000, maxRuns: 1 }, () => stopHolding());
    // Someone who presses elsewhere meanwhile has moved on: the keyboard isn't pulled back.
    const moved = () => stopHolding();
    document.addEventListener("pointerdown", moved, { capture: true, once: true });
    stopHolding = () => {
      cancel();
      document.removeEventListener("pointerdown", moved, { capture: true });
      watch.disconnect();
    };
  };
}

/** A part went away with the keyboard in it, in the commit now being made. */
let leftBehind = false;

/** A ref for what stands in a part's place once it is done, such as a settled card's one line. */
export function avalonTakeOver(node: HTMLElement | null) {
  if (node === null || !leftBehind) return;
  leftBehind = false;
  (node.querySelector("button") ?? node).focus({ preventScroll: true });
}

/**
 * A ref for a part whose focused control can go away under the person's hand, such as a card's
 * buttons once it settles. Focus then moves to `to(part)`, or the part, instead of the page. Focus
 * that left the part on purpose is left alone. When the part itself goes with the focus in it,
 * focus moves to `after(part)`.
 */
export function avalonKeepFocus(
  to?: (part: HTMLElement) => HTMLElement | null | undefined,
  after?: (part: HTMLElement) => HTMLElement | null | undefined,
) {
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
      if (part.contains(document.activeElement)) {
        const next = after?.(part);
        leftBehind = true;
        queueMicrotask(() => {
          leftBehind = false;
          if (document.activeElement === document.body) next?.focus({ preventScroll: true });
        });
      }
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
