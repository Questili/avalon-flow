import { useAtom } from "@effect/atom-react";
import type {
  AvalonEngineCell,
  AvalonEngineListBlock,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { AvalonWorkTarget } from "../useAvalonWork";

/** What a person just did to a record, shown from their tap until the page itself holds it. */
export interface EngineAhead {
  /** Where the step takes it. A list keeps the row in its place; the record's own page says it. */
  readonly stage?: string | undefined;
  readonly done?: boolean | undefined;
  /** Values changed where they stand, such as a yes or no ticked in its row. */
  readonly cells?: Readonly<Record<string, AvalonEngineCell>>;
}
interface Held extends EngineAhead {
  /** What the save left the record at. None while it is on its way. */
  readonly rev?: number;
}

const heldAtom = Atom.make<ReadonlyMap<string, Held>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:engine-ahead"),
);

/** Shared by a list, a board and an open record, so they all answer the same tap. */
export function useEngineAhead({ environmentId, orgId }: AvalonWorkTarget) {
  const [held, setHeld] = useAtom(heldAtom);
  const keyOf = (id: string) => JSON.stringify([environmentId, orgId, id]);
  return {
    /** Null once the page has caught up, or when nothing is on its way. */
    of: (row: Pick<AvalonEngineRow, "id" | "rev">): EngineAhead | null => {
      const one = held.get(keyOf(row.id));
      return one === undefined || (one.rev !== undefined && row.rev >= one.rev) ? null : one;
    },
    /** Shows it at once. What it returns is called with the saved revision, or none to take it back. */
    begin: (id: string, ahead: EngineAhead) => {
      const key = keyOf(id);
      const mine: Held = { ...ahead };
      setHeld((all) => new Map(all).set(key, mine));
      return (rev: number | undefined) =>
        setHeld((all) => {
          // A later tap on the same record speaks for it now.
          if (all.get(key) !== mine) return all;
          const next = new Map(all);
          if (rev === undefined) next.delete(key);
          else next.set(key, { ...mine, rev });
          return next;
        });
    },
  };
}
type Of = ReturnType<typeof useEngineAhead>["of"];

/** A list with what this person just did in it, each row still in its place. */
export function engineBlockAhead(block: AvalonEngineListBlock, of: Of): AvalonEngineListBlock {
  if (block.rows.every((row) => of(row) === null)) return block;
  const rows = block.rows.map((row) => {
    const ahead = of(row);
    if (ahead === null) return row;
    const { cells, done = row.done } = ahead;
    return { ...row, cells: { ...row.cells, ...cells }, ...(done === undefined ? {} : { done }) };
  });
  return { ...block, rows };
}

/** A record's own page with the step this person just took, for what its head says. */
export function enginePageAhead(page: AvalonEnginePageView, of: Of): AvalonEnginePageView | null {
  const { about } = page;
  const ahead = about === undefined ? null : of(about.row);
  if (about === undefined || ahead === null) return null;
  const { stage = about.stage, done = about.row.done } = ahead;
  const row = {
    ...about.row,
    ...(done === undefined ? {} : { done }),
    ...(stage === undefined ? {} : { stage }),
  };
  return { ...page, about: { ...about, row, ...(stage === undefined ? {} : { stage }) } };
}
