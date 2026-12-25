import { useState } from "react";

import type { AvalonEngineAnswer } from "./act.ts";
import type { AvalonHeldList } from "./lists.ts";

/** What a person did to a row, from the tap until the page shows it: never shown for a refused one. */
export interface AvalonAccepted {
  /** What its circle shows meanwhile; null when the act doesn't tick it. */
  readonly on: boolean | null;
  /** The save, once the host has accepted it; null while it is on its way. */
  readonly saved: { readonly seq: number; readonly rev: number | undefined } | null;
}
type Shown = Pick<AvalonHeldList, "block" | "gone">;

/** Whether the page and every list on it already show what was accepted. */
export function avalonAcceptedShows(
  id: string,
  { saved }: AvalonAccepted,
  seq: number,
  lists: Iterable<Shown>,
): boolean {
  if (saved === null || seq < saved.seq) return false;
  for (const { block, gone } of lists) {
    const row = gone.has(id) ? undefined : block.rows.find((one) => one.id === id);
    if (row !== undefined && saved.rev !== undefined && row.rev < saved.rev) return false;
  }
  return true;
}

/**
 * The rows of a page a person has just acted on: accepted, and not yet on the page. An app shows
 * `on` in the row's circle at once, and leaves the row where it is until `landed`. `keeps`: it still
 * draws the rows as they were, so what it shows for them stays too.
 */
export function useAvalonAccepted(seq: number, lists: ReadonlyArray<Shown>, keeps = false) {
  const [held, setHeld] = useState<ReadonlyMap<string, AvalonAccepted>>(NONE);
  const left = [...held].filter(([id, one]) => !avalonAcceptedShows(id, one, seq, lists));
  if (!keeps && left.length < held.size) setHeld(new Map(left));
  const drop = (id: string) =>
    setHeld((all) => new Map([...all].filter(([other]) => other !== id)));
  return {
    of: (id: string) => held.get(id),
    /** Everything asked for has been answered, and what was accepted is on the page. */
    landed: left.length === 0,
    rows: held,
    start: (id: string, on: boolean | null) =>
      setHeld((all) => new Map(all).set(id, { on, saved: null })),
    /** Holds the row until its save is on the page, or puts it back when there was none. */
    answered: (id: string, answer: AvalonEngineAnswer) => {
      if (answer._tag !== "done") return drop(id);
      const rev = answer.wrote.find((one) => one.id === id)?.rev;
      setHeld((all) => {
        const one = all.get(id);
        return one === undefined
          ? all
          : new Map(all).set(id, { ...one, saved: { seq: answer.seq, rev } });
      });
    },
    clear: () => setHeld((all) => (all.size === 0 ? all : NONE)),
  };
}
const NONE: ReadonlyMap<string, AvalonAccepted> = new Map();
