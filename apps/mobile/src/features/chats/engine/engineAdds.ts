import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinPickAdd } from "@t3tools/client-runtime/kin/engine/picks";

/** Adds one from what was typed, asking in the kind's own form when a name isn't enough, and hands it back. */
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
