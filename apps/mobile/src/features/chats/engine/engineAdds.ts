import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonPickAdded,
  avalonPickAddForm,
  avalonPickAddNow,
  type AvalonPickAdd,
} from "@t3tools/client-runtime/avalon/engine/picks";
import type { AvalonEngineCommand, AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import type { useMessages } from "gt-react-native";

/** Adds one from what was typed, asking in the kind's own form when a name isn't enough, and hands it back. */
export type EngineAdd = (
  add: AvalonPickAdd,
  typed: string,
  picked: (made: AvalonCellPart) => void,
) => Promise<void> | void;

interface PendingEngineAdd {
  readonly owner: string;
  readonly picked: (made: AvalonCellPart) => void;
}

/** The fields waiting under an open form. A route's params can't hold a function, so they hold its token. */
const waiting = new Map<string, PendingEngineAdd>();
let tokenSeq = 0;

export const nextEngineAddToken = (owner: string) => `${owner}:${(tokenSeq += 1)}`;

export const awaitEngineAdd = (
  token: string,
  owner: string,
  picked: (made: AvalonCellPart) => void,
) => {
  waiting.set(token, { owner, picked });
};

export const hasPendingEngineAdd = (token: string | null): boolean =>
  token !== null && waiting.has(token);

export const pendingEngineAddCount = (): number => waiting.size;

export const settleEngineAdd = (token: string, made: AvalonCellPart): boolean => {
  const entry = waiting.get(token);
  if (entry === undefined) return false;
  waiting.delete(token);
  entry.picked(made);
  return true;
};

export const cancelEngineAdd = (token: string): boolean => waiting.delete(token);

export const cancelEngineAddsForOwner = (owner: string): number => {
  let removed = 0;
  for (const [token, entry] of waiting) {
    if (entry.owner !== owner) continue;
    waiting.delete(token);
    removed += 1;
  }
  return removed;
};

export interface EngineLinkedAddHost {
  readonly owner: string;
  readonly isBusy: () => boolean;
  readonly isMounted: () => boolean;
  readonly isFocused: () => boolean;
  readonly onPendingChange: (pending: boolean) => void;
  readonly send: (commands: ReadonlyArray<AvalonEngineCommand>) => Promise<AvalonEngineAnswer>;
  readonly pushForm: (input: {
    readonly add: AvalonPickAdd;
    readonly doable: AvalonEngineDoable;
    readonly token: string;
  }) => void;
  readonly m?: ReturnType<typeof useMessages> | undefined;
  readonly getM?: (() => ReturnType<typeof useMessages>) | undefined;
}

/**
 * Coordinates nested linked-record adds for one parent form: locks against concurrent adds/saves
 * while a one-step network add is in flight, drops late completions after unmount or cancel,
 * checks focus before pushing a fallback form, and cleans up retained callbacks.
 */
export function createEngineLinkedAddController(host: EngineLinkedAddHost) {
  let activeToken: string | null = null;
  let pushedToken: string | null = null;
  let disposed = false;

  const isLocked = () => activeToken !== null || hasPendingEngineAdd(pushedToken);

  const run: EngineAdd = async (add, words, picked) => {
    if (disposed || host.isBusy() || isLocked()) return;
    const token = nextEngineAddToken(host.owner);
    activeToken = token;
    host.onPendingChange(true);
    try {
      const now = avalonPickAddNow(add, words);
      if (now !== null) {
        const said = await host.send([now]);
        if (disposed || !host.isMounted() || activeToken !== token) return;
        const part =
          said._tag === "done" ? avalonPickAdded(add, said, [now], host.getM?.() ?? host.m) : null;
        if (part !== null) {
          picked(part);
          return;
        }
      }
      if (disposed || !host.isMounted() || !host.isFocused() || activeToken !== token) return;
      pushedToken = token;
      awaitEngineAdd(token, host.owner, (made) => {
        if (pushedToken === token) pushedToken = null;
        if (!disposed && host.isMounted()) picked(made);
      });
      host.pushForm({ add, doable: avalonPickAddForm(add, words), token });
    } finally {
      if (activeToken === token) {
        activeToken = null;
        host.onPendingChange(false);
      }
    }
  };

  const dispose = () => {
    disposed = true;
    if (activeToken !== null) {
      activeToken = null;
      host.onPendingChange(false);
    }
    pushedToken = null;
    cancelEngineAddsForOwner(host.owner);
  };

  return { run, dispose, isLocked };
}
