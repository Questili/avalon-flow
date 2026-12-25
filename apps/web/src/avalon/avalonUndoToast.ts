import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";

import { toastManager } from "../components/ui/toast";
import { registerCommands } from "../shortcuts/dispatcher";

/** Says a change went through (`done`), with what it did in `detail`, or why not. */
export const toastAvalonDone = (done: string, why: string | null, detail = "") =>
  toastManager.add(
    why === null
      ? { type: "success", title: done, ...(detail === "" ? {} : { description: detail }) }
      : { type: "error", title: why },
  );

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
 * `undo`, and says how that went: `undone` with what it did, or why not. Nothing when it wasn't done.
 */
export const toastAvalonUndo = (input: {
  readonly title: string;
  readonly detail?: string;
  readonly timeout: number;
  readonly undo: (() => Promise<string | null | { readonly detail: string } | undefined>) | null;
  readonly undone: string;
}) => {
  const { undo } = input;
  const run =
    undo === null
      ? null
      : () => {
          toastManager.close(toast);
          void undo().then((how) => {
            if (how === undefined) return;
            if (typeof how === "object" && how !== null)
              toastAvalonDone(input.undone, null, how.detail);
            else toastAvalonDone(input.undone, how);
          });
        };
  const toast = toastManager.add({
    type: "success",
    timeout: input.timeout,
    title: input.title,
    ...(input.detail === undefined ? {} : { description: input.detail }),
    data: { actionVariant: "outline" },
    onClose: () => {
      if (undoable?.toast === toast) undoable = undefined;
    },
    ...(run === null ? {} : { actionProps: { children: AVALON_WORK_COPY.undo, onClick: run } }),
  });
  undoable = { toast, undo: run };
};
