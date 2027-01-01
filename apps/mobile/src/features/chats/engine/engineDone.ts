import {
  avalonUndoIsUnanswered,
  type AvalonUndoUnanswered,
} from "@t3tools/client-runtime/avalon/avalonUndo";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonLanded } from "@t3tools/client-runtime/avalon/engine/tabHooks";
import { avalonSchedule } from "@t3tools/client-runtime/avalon/react/avalonPeopleHooks";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry as registry } from "../../../state/atom-registry";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

type Place = AvalonWorkTarget & { readonly space?: string | undefined };

interface Done extends Place {
  readonly text: string;
  readonly brief: boolean;
  readonly back: (() => Promise<void>) | null;
  /** Its Undo got no answer. It says why, and stays until tried again or swiped away. */
  readonly again: boolean;
  readonly at: number;
  /** The record it added, so its page turns to the list that holds it. */
  readonly added?: Omit<AvalonLanded, "at"> | undefined;
}

export const avalonEngineDoneAtom = Atom.make<Done | null>(null).pipe(Atom.keepAlive);
let lastAt = 0;
/** Undos nobody answered while a later notice was up. Each comes back once that one goes. */
const owed: Done[] = [];

/** What the notice up now has left of its time, and since when that has been running out. */
let left = 0;
let running: { readonly since: number; readonly stop: () => void } | null = null;
/** The pages that would show the notice up now, and whether each one is in front. */
const pages = new Map<object, boolean>();

const hold = () => {
  if (running === null) return;
  running.stop();
  left = Math.max(0, left - (Date.now() - running.since));
  running = null;
};
/** Time runs unless every page that holds the notice is behind a sheet or the app switcher. */
const settle = () => {
  const done = registry.get(avalonEngineDoneAtom);
  const covered = pages.size > 0 && ![...pages.values()].includes(true);
  if (done === null || done.again || covered) return hold();
  running ??= {
    since: Date.now(),
    stop: avalonSchedule(() => dismissAvalonEngineDone(done.at), left),
  };
};
const show = (done: Done | null, lifetime = 0) => {
  hold();
  left = lifetime;
  registry.set(avalonEngineDoneAtom, done);
  settle();
};

/** A page that holds the notice, until it lets go. A tab left behind lets go, so time runs on. */
export const watchAvalonEngineDone = (inFront: boolean) => {
  const page = {};
  pages.set(page, inFront);
  settle();
  return () => {
    pages.delete(page);
    settle();
  };
};

/** A record returns to its opener. Waiting has no Space, and direct links have no opener. */
export const engineNoticeSpace = (space: string, from?: string | null) =>
  from === null ? undefined : (from ?? space);

export const engineDoneHere = <D extends Place>(
  done: D | null,
  target: AvalonWorkTarget,
  space?: string,
) =>
  done?.environmentId === target.environmentId &&
  done.orgId === target.orgId &&
  (done.space === undefined || done.space === space)
    ? done
    : null;

export const dismissAvalonEngineDone = (at: number) => {
  if (registry.get(avalonEngineDoneAtom)?.at !== at) return;
  show(owed.pop() ?? null);
};

/** A form says what changed where it was opened, even if it wrote to a different Space. */
export const sayAvalonEngineDone = (
  place: Place,
  said: string | { readonly did: string; readonly to: string },
  undo: (() => Promise<string | AvalonUndoUnanswered | null>) | null,
  added?: Omit<AvalonLanded, "at">,
) => {
  const text = typeof said === "string" ? said : `${said.did}: ${said.to}`;
  const brief = undo !== null || typeof said !== "string";
  const done = { ...make(place, text, undo), brief, added };
  const before = registry.get(avalonEngineDoneAtom);
  if (before?.again) owed.push(before);
  // Activity restarts a tab's effects on return. Keep one deadline across those switches.
  show(done, place.space === undefined ? 2 * AVALON_UNDO_MS : AVALON_UNDO_MS);
  return done.at;
};

const make = (
  place: Place,
  text: string,
  undo: Parameters<typeof sayAvalonEngineDone>[2],
  again = false,
): Done => {
  const at = Math.max(Date.now(), lastAt + 1);
  lastAt = at;
  const back =
    undo &&
    (async () => {
      if (registry.get(avalonEngineDoneAtom)?.at !== at) return;
      dismissAvalonEngineDone(at);
      const result = await undo();
      if (avalonUndoIsUnanswered(result)) {
        const now = registry.get(avalonEngineDoneAtom);
        const failed = make(place, result.again, undo, true);
        if (now === null || now.again) {
          if (now !== null) owed.push(now);
          show(failed);
        } else owed.push(failed);
      } else if (result !== null && lastAt === at) sayAvalonEngineDone(place, result, null);
    });
  return { ...place, text, brief: false, back, again, at };
};

/** History can take back a change after its toast expires. Only a later notice here takes priority. */
export const startEngineHistoryUndo = (place: Place) => {
  const started = lastAt;
  return (removed: string | null) => {
    const current = engineDoneHere(registry.get(avalonEngineDoneAtom), place, place.space);
    if (current !== null && current.at > started) return;
    if (removed !== null) sayAvalonEngineDone(place, removed, null);
    else if (current !== null && !current.again) dismissAvalonEngineDone(current.at);
  };
};
