import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import type { AvalonPickAdd } from "@t3tools/client-runtime/avalon/engine/picks";

/** Opens the kind's own form, with what was typed as its name, and hands back what was made there. */
export type EngineAdd = (
  add: AvalonPickAdd,
  typed: string,
  picked: (made: AvalonCellPart) => void,
) => void;

/** The fields waiting under an open form. A route's params can't hold a function, so they hold its key. */
const waiting = new Map<string, (made: AvalonCellPart) => void>();

export const awaitEngineAdd = (key: string, picked: (made: AvalonCellPart) => void) => {
  waiting.set(key, picked);
};
export const settleEngineAdd = (key: string, made: AvalonCellPart) => {
  waiting.get(key)?.(made);
  waiting.delete(key);
};
