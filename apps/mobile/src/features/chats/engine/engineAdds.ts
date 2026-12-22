import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinPickAdd } from "@t3tools/client-runtime/kin/engine/picks";

/** Opens the kind's own form, with what was typed as its name, and hands back what was made there. */
export type EngineAdd = (
  add: KinPickAdd,
  typed: string,
  picked: (made: KinCellPart) => void,
) => void;

/** The fields waiting under an open form. A route's params can't hold a function, so they hold its key. */
const waiting = new Map<string, (made: KinCellPart) => void>();

export const awaitEngineAdd = (key: string, picked: (made: KinCellPart) => void) => {
  waiting.set(key, picked);
};
export const settleEngineAdd = (key: string, made: KinCellPart) => {
  waiting.get(key)?.(made);
  waiting.delete(key);
};
