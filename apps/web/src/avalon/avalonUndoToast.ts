import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { createElement, useLayoutEffect } from "react";

import { toastManager } from "../components/ui/toast";
import { registerCommands } from "../shortcuts/dispatcher";

/** What was last done has one place: the next one is said there, so nothing piles up or moves. */
const NOTICE = "avalon-notice";
interface Notice {
  readonly space?: string | undefined;
  undo: (() => void) | null;
}
let notice: Notice | undefined;
let visit: { readonly space: string } | undefined;

/** A company, and who the person is in it: undefined until the host has answered. */
export interface AvalonUndoPlace {
  readonly environmentId: string;
  readonly orgId: string;
  readonly personId: string | undefined;
}
let shown: AvalonUndoPlace | undefined;
/** Goes up when another company, or another person in it, comes on screen. */
let switches = 0;
/** Whether another company, or another person in it, is on screen by now. */
export const avalonIsElsewhere = (place: AvalonUndoPlace) =>
  shown !== undefined &&
  (shown.environmentId !== place.environmentId ||
    shown.orgId !== place.orgId ||
    (shown.personId !== undefined &&
      place.personId !== undefined &&
      shown.personId !== place.personId));

const say = (
  mine: Notice,
  what: {
    readonly title: string;
    readonly detail?: string | undefined;
    readonly timeout?: number;
    readonly action?: { readonly onClick?: () => void; readonly disabled?: boolean };
  },
) => {
  notice = mine;
  toastManager.add({
    id: NOTICE,
    type: "success",
    // One line, so Undo stands where the last one stood.
    title: createElement("span", { className: "block truncate", title: what.title }, what.title),
    // Said even when there is none: what is left out here stays from the notice before.
    description: what.detail,
    timeout: what.timeout,
    actionProps:
      what.action === undefined ? undefined : { children: AVALON_WORK_COPY.undo, ...what.action },
    data: { actionVariant: "outline" },
    onClose: () => {
      if (notice === mine) notice = undefined;
    },
  });
};

/** Says a change went through (`done`), with what it did in `detail`, or why not. */
export const toastAvalonDone = (done: string, why: string | null, detail = "") => {
  if (why !== null) toastManager.add({ type: "error", title: why });
  else say({ undo: null }, { title: done, detail: detail === "" ? undefined : detail });
};

/** Says a press didn't happen, where nothing else on screen does. Pressed again, it is said once. */
export const toastAvalonProblem = (problem: string) => {
  toastManager.add({ id: "avalon-problem", type: "error", title: problem });
};

// The toast stands last on the page and leaves in seconds: the undo key reaches it from anywhere.
registerCommands({
  "thread.undo": () => {
    if (notice === undefined || notice.undo === null) return false;
    notice.undo();
    return true;
  },
});
/** A form opened over what was last saved: on a phone its buttons are where that is said. */
export const closeAvalonUndo = () => {
  if (notice !== undefined) toastManager.close(NOTICE);
};

/** Whose company is on screen, and as whom: what was done in another can't be undone from there. */
export const avalonUndoIn = (now: AvalonUndoPlace) => {
  const left = avalonIsElsewhere(now);
  shown = left ? now : { ...now, personId: now.personId ?? shown?.personId };
  if (!left) return;
  switches += 1;
  invalidateNotice();
};

const invalidateNotice = () => {
  if (notice === undefined) return;
  notice.undo = null;
  notice = undefined;
  toastManager.close(NOTICE);
};

/** A retained toast and an in-flight Undo both belong to the visit that offered them. */
const avalonUndoSpace = (space: string) => {
  if (notice?.space !== undefined && notice.space !== space) invalidateNotice();
  const here = { space };
  visit = here;
  return () => {
    if (visit !== here) return;
    visit = undefined;
    if (notice?.space === space) invalidateNotice();
  };
};

export function useAvalonUndoSpace(space: string) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the toast manager and keyboard dispatcher outlive the Space route
  useLayoutEffect(() => avalonUndoSpace(space), [space]);
}

/**
 * Says what was done, with Undo for `timeout` ms where there is a way back. Undo runs `undo`, and
 * says how that went in the same place: `undone` with what it did. Why not is said as an error.
 */
export const toastAvalonUndo = (input: {
  readonly title: string;
  readonly detail?: string;
  readonly timeout: number;
  readonly undo: (() => Promise<string | null | { readonly detail: string } | undefined>) | null;
  readonly undone: string;
  /** Where and as whom it was done, when a save may land after that has left the screen. */
  readonly place?: AvalonUndoPlace;
  readonly space?: string | undefined;
}) => {
  const { undo, undone, place, space, ...what } = input;
  const here = visit;
  if (space !== undefined && space !== here?.space) return;
  const mine: Notice = { undo: null, space };
  if (undo === null || (place !== undefined && avalonIsElsewhere(place))) return say(mine, what);
  const at = switches;
  const run = () => {
    if (mine.undo === null || notice !== mine) return;
    mine.undo = null;
    // Pressed with the keyboard on it, it closes, which hands the keyboard back to the page.
    if (document.activeElement?.matches("[data-slot=toast-action]:focus-visible") === true)
      toastManager.close(NOTICE);
    else say(mine, { ...what, action: { disabled: true } });
    void undo().then((how) => {
      const newer = notice !== undefined && notice !== mine;
      const detail = typeof how === "object" ? how?.detail : undefined;
      if (how === undefined || typeof how === "string") {
        if (!newer) toastManager.close(NOTICE);
        if (how !== undefined) toastAvalonDone("", how);
      } else if (at !== switches || (space !== undefined && visit !== here)) return;
      else if (!newer) say({ undo: null, space }, { title: undone, detail });
      // The notice is about a later change by now, and keeps its Undo.
      else if (detail !== undefined)
        toastManager.add({ type: "success", title: undone, description: detail });
    });
  };
  mine.undo = run;
  say(mine, { ...what, action: { onClick: run } });
};
