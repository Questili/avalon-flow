import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect } from "react";

import { KinWorkItemSheet } from "./kinPlacePanels";

// The task's code: the one thing a first screen loads ahead, for the task row a person may tap next.
const loadKinTaskCode = () => KinWorkItemSheet.load();

const openingTitles = new Map<string, string>();

/**
 * A task row pressed or clicked: its code starts loading at once, and its title is kept for the
 * frame that shows while that code arrives.
 */
export function pressKinTask(key: string, title: string) {
  openingTitles.set(key, title);
  void loadKinTaskCode();
}

/** The title of the row that opened this task, if one did. */
export const kinOpeningTitle = (key: string): string | null => openingTitles.get(key) ?? null;

const saveData = () =>
  (navigator as Navigator & { readonly connection?: { readonly saveData?: boolean } }).connection
    ?.saveData === true;

// Safari has no idle callback: a second after the list draws stands in for it.
const whenIdle = (run: () => void) =>
  typeof requestIdleCallback === "function"
    ? void requestIdleCallback(run, { timeout: 3_000 })
    : void scheduleKinBounded({ delayMs: 1_000, maxRuns: 1 }, run);

let started = false;

/**
 * Once a screen with task rows has drawn them from live data and the page is idle, loads the
 * task's code, so tapping a row opens it at once: never when the browser asks to save data, and
 * not at all once a tap or key came first, so it never competes with what the person asked for.
 * Screens without task rows (Chats on a phone) load nothing ahead.
 */
export function useKinNextTaskCode(drawn: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- network work after the list's first paint, once per page
  useEffect(() => {
    if (!drawn || started || saveData()) return;
    started = true;
    let asked = false;
    const ask = () => {
      asked = true;
    };
    addEventListener("pointerdown", ask, { capture: true, once: true });
    addEventListener("keydown", ask, { capture: true, once: true });
    whenIdle(() => {
      removeEventListener("pointerdown", ask, { capture: true });
      removeEventListener("keydown", ask, { capture: true });
      if (!asked) void loadKinTaskCode();
    });
  }, [drawn]);
}
