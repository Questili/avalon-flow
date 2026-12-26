import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { createElement } from "react";

import { toastManager } from "../components/ui/toast";
import { registerCommands } from "../shortcuts/dispatcher";

/** What was last done has one place: the next one is said there, so nothing piles up or moves. */
const NOTICE = "avalon-notice";
interface Notice {
  undo: (() => void) | null;
}
let notice: Notice | undefined;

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
  if (notice === undefined) return;
  notice.undo = null;
  notice = undefined;
  toastManager.close(NOTICE);
};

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
}) => {
  const { undo, undone, place, ...what } = input;
  const mine: Notice = { undo: null };
  if (undo === null || (place !== undefined && avalonIsElsewhere(place))) return say(mine, what);
  const at = switches;
  const run = () => {
    if (mine.undo === null) return;
    mine.undo = null;
    // Pressed with the keyboard on it, it closes, which hands the keyboard back to the page.
    if (document.activeElement?.matches("[data-slot=toast-action]:focus-visible") === true)
      toastManager.close(NOTICE);
    else if (notice === mine) say(mine, { ...what, action: { disabled: true } });
    void undo().then((how) => {
      const newer = notice !== undefined && notice !== mine;
      const detail = typeof how === "object" ? how?.detail : undefined;
      if (how === undefined || typeof how === "string") {
        if (!newer) toastManager.close(NOTICE);
        if (how !== undefined) toastAvalonDone("", how);
      } else if (at !== switches) return;
      else if (!newer) say({ undo: null }, { title: undone, detail });
      // The notice is about a later change by now, and keeps its Undo.
      else if (detail !== undefined)
        toastManager.add({ type: "success", title: undone, description: detail });
    });
  };
  mine.undo = run;
  say(mine, { ...what, action: { onClick: run } });
  return () => {
    if (notice === mine) closeAvalonUndo();
  };
};
