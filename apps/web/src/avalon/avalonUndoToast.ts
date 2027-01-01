import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonUndoIsUnanswered,
  type AvalonUndoUnanswered,
} from "@t3tools/client-runtime/avalon/avalonUndo";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { getMessages } from "gt-react";
import { createElement, useLayoutEffect } from "react";

import { toastManager } from "../components/ui/toast";
import { registerCommands } from "../shortcuts/dispatcher";

/** What was last done has one place: the next one is said there, so nothing piles up or moves. */
const NOTICE = "avalon-notice";
type ToastId = ReturnType<typeof toastManager.add>;
interface Notice {
  readonly space?: string | undefined;
  undo: (() => void) | null;
}
let notice: Notice | undefined;
/** Undos nobody answered, each in a toast of its own until it goes through or its place is left. */
const unanswered = new Map<ToastId, string | undefined>();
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
  closeUnanswered(() => true);
};

const closeUnanswered = (left: (space: string | undefined) => boolean) => {
  for (const [id, space] of unanswered) if (left(space)) toastManager.close(id);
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
    closeUnanswered((one) => one === space);
  };
};

export function useAvalonUndoSpace(space: string) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the toast manager and keyboard dispatcher outlive the Space route
  useLayoutEffect(() => avalonUndoSpace(space), [space]);
}

/**
 * Says what was done, with Undo for `timeout` ms where there is a way back. Undo runs `undo`, and
 * says how that went in the same place: `undone` with what it did. Why not is said as an error,
 * which stays with Try again when nobody answered.
 */
export const toastAvalonUndo = (input: {
  readonly title: string;
  readonly detail?: string;
  readonly timeout: number;
  readonly undo:
    | (() => Promise<
        string | null | { readonly detail: string } | AvalonUndoUnanswered | undefined
      >)
    | null;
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
    void attempt();
  };
  const attempt = async (toast?: ToastId) => {
    const how = await undo();
    const newer = notice !== undefined && notice !== mine;
    const isGone = () => at !== switches || (space !== undefined && visit !== here);
    if (avalonUndoIsUnanswered(how)) {
      const label = (await getMessages())(AVALON_RETRY);
      if (toast === undefined && notice === mine) toastManager.close(NOTICE);
      // It can't be taken back from here any more, so it only says so.
      if (isGone()) return toastAvalonDone("", how.again);
      return offerAgain(how.again, label, toast);
    }
    if (toast !== undefined) toastManager.close(toast);
    const detail = typeof how === "object" ? how?.detail : undefined;
    if (how === undefined || typeof how === "string") {
      if (!newer) toastManager.close(NOTICE);
      if (how !== undefined) toastAvalonDone("", how);
    } else if (isGone()) return;
    else if (!newer) say({ undo: null, space }, { title: undone, detail });
    // The notice is about a later change by now, and keeps its Undo.
    else if (detail !== undefined)
      toastManager.add({ type: "success", title: undone, description: detail });
  };
  /** Stays until it is pressed or closed: it holds the only way back. */
  const offerAgain = (why: string, label: string, before?: ToastId) => {
    let busy = false;
    const show = (id?: ToastId): ToastId =>
      toastManager.add({
        ...(id === undefined ? {} : { id }),
        type: "error",
        title: why,
        timeout: 0,
        actionProps: { children: label, disabled: busy, onClick: again },
        data: { actionVariant: "outline" },
        onClose: () => unanswered.delete(toast),
      });
    const again = () => {
      if (busy) return;
      busy = true;
      show(toast);
      void attempt(toast);
    };
    const toast = show(before);
    unanswered.set(toast, space);
  };
  mine.undo = run;
  say(mine, { ...what, action: { onClick: run } });
};
