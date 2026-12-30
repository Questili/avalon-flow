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
  readonly at: number;
  /** The record it added, so its page turns to the list that holds it. */
  readonly added?: Omit<AvalonLanded, "at"> | undefined;
}

export const avalonEngineDoneAtom = Atom.make<Done | null>(null).pipe(Atom.keepAlive);
let forget = () => {};
let lastAt = 0;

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
  forget();
  registry.set(avalonEngineDoneAtom, null);
};

/** A form says what changed where it was opened, even if it wrote to a different Space. */
export const sayAvalonEngineDone = (
  place: Place,
  said: string | { readonly did: string; readonly to: string },
  undo: (() => Promise<string | null>) | null,
  added?: Omit<AvalonLanded, "at">,
) => {
  const at = Math.max(Date.now(), lastAt + 1);
  lastAt = at;
  const text = typeof said === "string" ? said : `${said.did}: ${said.to}`;
  const brief = undo !== null || typeof said !== "string";
  const back =
    undo &&
    (async () => {
      if (registry.get(avalonEngineDoneAtom)?.at !== at) return;
      dismissAvalonEngineDone(at);
      const result = await undo();
      if (result !== null && lastAt === at) sayAvalonEngineDone(place, result, null);
    });
  forget();
  // Activity restarts a tab's effects on return. Keep one deadline across those switches.
  const lifetime = place.space === undefined ? 2 * AVALON_UNDO_MS : AVALON_UNDO_MS;
  forget = avalonSchedule(() => dismissAvalonEngineDone(at), lifetime);
  registry.set(avalonEngineDoneAtom, { ...place, text, brief, back, at, added });
  return at;
};

/** History can take back a change after its toast expires. Only a later notice here takes priority. */
export const startEngineHistoryUndo = (place: Place) => {
  const started = lastAt;
  return (removed: string | null) => {
    const current = engineDoneHere(registry.get(avalonEngineDoneAtom), place, place.space);
    if (current !== null && current.at > started) return;
    if (removed !== null) sayAvalonEngineDone(place, removed, null);
    else if (current !== null) dismissAvalonEngineDone(current.at);
  };
};
