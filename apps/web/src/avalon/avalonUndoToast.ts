import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";

import { toastManager } from "../components/ui/toast";

/** Says a change went through (`done`), or why not. */
export const toastAvalonDone = (done: string, why: string | null) =>
  toastManager.add(why === null ? { type: "success", title: done } : { type: "error", title: why });

let undoable: string | undefined;
/** A form opened over what was last saved: on a phone its buttons are where that is said. */
export const closeAvalonUndo = () => {
  if (undoable !== undefined) toastManager.close(undoable);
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
  const toast = toastManager.add({
    type: "success",
    timeout: input.timeout,
    title: input.title,
    data: { actionVariant: "outline" },
    ...(undo === null
      ? {}
      : {
          actionProps: {
            children: AVALON_WORK_COPY.undo,
            onClick: () => {
              toastManager.close(toast);
              void undo().then((why) => toastAvalonDone(input.undone, why));
            },
          },
        }),
  });
  undoable = toast;
};
