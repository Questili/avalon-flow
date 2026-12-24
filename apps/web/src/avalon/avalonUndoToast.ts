import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";

import { toastManager } from "../components/ui/toast";
import { registerCommands } from "../shortcuts/dispatcher";

/** Says a change went through (`done`), or why not. */
export const toastAvalonDone = (done: string, why: string | null) =>
  toastManager.add(why === null ? { type: "success", title: done } : { type: "error", title: why });

let undoable: { readonly toast: string; readonly undo: (() => void) | null } | undefined;
// The toast stands last on the page and leaves in seconds: the undo key reaches it from anywhere.
registerCommands({
  "thread.undo": () => {
    if (undoable === undefined || undoable.undo === null) return false;
    undoable.undo();
    return true;
  },
});
/** A form opened over what was last saved: on a phone its buttons are where that is said. */
export const closeAvalonUndo = () => {
  if (undoable !== undefined) toastManager.close(undoable.toast);
  undoable = undefined;
};

/**
 * Says what was done, with Undo for `timeout` ms where there is a way back. Undo closes it, runs
 * `undo`, and says how that went: `undone`, or why not.
 */
export const toastAvalonUndo = (input: {
  readonly title: string;
  readonly timeout: number;
  readonly undo: (() => Promise<string | null>) | null;
  readonly undone: string;
}) => {
  const { undo } = input;
  const run =
    undo === null
      ? null
      : () => {
          toastManager.close(toast);
          void undo().then((why) => toastAvalonDone(input.undone, why));
        };
  const toast = toastManager.add({
    type: "success",
    timeout: input.timeout,
    title: input.title,
    data: { actionVariant: "outline" },
    onClose: () => {
      if (undoable?.toast === toast) undoable = undefined;
    },
    ...(run === null ? {} : { actionProps: { children: AVALON_WORK_COPY.undo, onClick: run } }),
  });
  undoable = { toast, undo: run };
};
