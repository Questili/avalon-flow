import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useLocation, useRouter, type ParsedLocation } from "@tanstack/react-router";
import { useEffect } from "react";

import { AvalonWorkItemSheet } from "./avalonPlacePanels";

// The task's code: the one thing a first screen loads ahead, for the task row a person may tap next.
const loadAvalonTaskCode = () => AvalonWorkItemSheet.load();

// A navigation has its own location object, even when Back revisits the same address.
// Keep the title off the URL and history state, and only for the transition the click started.
const openingTitles = new WeakMap<
  ParsedLocation,
  { readonly key: string; readonly title: string }
>();

export function pressAvalonTask() {
  void loadAvalonTaskCode();
}

export function useAvalonOpenTaskRow() {
  const router = useRouter();
  return (key: string, title: string, open: () => void) => {
    pressAvalonTask();
    const from = router.state.location;
    open();
    const to = router.state.location;
    if (to !== from) openingTitles.set(to, { key, title });
  };
}

export function useAvalonOpeningTitle(key: string) {
  const location = useLocation({ structuralSharing: false });
  const row = openingTitles.get(location);
  return row?.key === key ? row.title : null;
}

const saveData = () =>
  (navigator as Navigator & { readonly connection?: { readonly saveData?: boolean } }).connection
    ?.saveData === true;

// Safari has no idle callback: a second after the list draws stands in for it.
const whenIdle = (run: () => void) =>
  typeof requestIdleCallback === "function"
    ? void requestIdleCallback(run, { timeout: 3_000 })
    : void scheduleAvalonBounded({ delayMs: 1_000, maxRuns: 1 }, run);

// What the page itself still fetches comes first: it runs after half a second with none of its own
// files arriving. Its API calls and pictures don't count: some never stop. After a minute of its
// files still arriving it gives up and loads nothing: on a link that slow the page's own files need
// the bandwidth, and a tap or hover still loads the code when it is wanted.
const whenNetworkQuiet = (run: () => void) => {
  let last = performance.now();
  let checks = 0;
  const observer = new PerformanceObserver((list) => {
    if (list.getEntries().some((entry) => new URL(entry.name).pathname.startsWith("/assets/")))
      last = performance.now();
  });
  observer.observe({ type: "resource" });
  scheduleAvalonBounded({ delayMs: 250, maxRuns: 240 }, () => {
    checks += 1;
    const quiet = performance.now() - last >= 500;
    if (!quiet && checks < 240) return true;
    observer.disconnect();
    if (quiet) run();
  });
};

/** Code a pointer or focus is heading for, unless the browser asks to save data. */
export function avalonLoadOnIntent(load: () => Promise<unknown>) {
  if (!saveData()) void load();
}

const started = new Set<() => Promise<unknown>>();

/**
 * Once `drawn` (a screen's own list is up from live data) and the page is idle, loads the code the
 * screen's likely next tap opens: once per page, never when the browser asks to save data, and not
 * at all once a tap or key came first, so it never competes with what the person asked for.
 */
export function useAvalonLoadAhead(
  drawn: boolean,
  load: () => Promise<unknown>,
  /** Also wait for the network to go quiet, for a screen whose own parts keep arriving after it shows. */
  afterNetwork?: "quiet",
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- network work after the list's first paint, once per page
  useEffect(() => {
    if (!drawn || started.has(load) || saveData()) return;
    started.add(load);
    let asked = false;
    const ask = () => {
      asked = true;
    };
    addEventListener("pointerdown", ask, { capture: true, once: true });
    addEventListener("keydown", ask, { capture: true, once: true });
    const start = () => {
      removeEventListener("pointerdown", ask, { capture: true });
      removeEventListener("keydown", ask, { capture: true });
      if (!asked) void load();
    };
    whenIdle(() => (afterNetwork === "quiet" ? whenNetworkQuiet(start) : start()));
  }, [drawn, load, afterNetwork]);
}

/** The task's code, where task rows show (Tasks, Today). */
export const useAvalonNextTaskCode = (drawn: boolean) =>
  useAvalonLoadAhead(drawn, loadAvalonTaskCode);
