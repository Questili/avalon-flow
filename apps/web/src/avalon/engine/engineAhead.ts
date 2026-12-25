import { useAtom } from "@effect/atom-react";
import type {
  AvalonEngineCell,
  AvalonEngineColumn,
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
  /** Values changed where they stand, such as the lane a card was dropped on. */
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

/** The value a board's lane stands for: the lane's id, and its name where the value carries one. */
export function engineLaneCell(
  column: AvalonEngineColumn | undefined,
  value: string | null,
  label: string,
): AvalonEngineCell {
  if (value === null) return null;
  if (column?.type._tag === "person") return { _tag: "people", who: [{ id: value, name: label }] };
  if (column?.type._tag === "link") return { _tag: "links", to: [{ id: value, title: label }] };
  return value;
}

/** The lane a record stands in. */
export function engineLaneOf(row: AvalonEngineRow, by: string): string | null {
  const cell = row.cells[by];
  if (typeof cell === "string") return cell;
  if (cell === null || typeof cell !== "object") return null;
  if (cell._tag === "people") return cell.who[0]?.id ?? null;
  return cell._tag === "links" ? (cell.to[0]?.id ?? null) : null;
}

/** A list with what this person just did in it; `by` is what its lanes stand for. */
export function engineBlockAhead(
  block: AvalonEngineListBlock,
  by: string | undefined,
  of: Of,
): AvalonEngineListBlock {
  if (block.rows.every((row) => of(row) === null)) return block;
  const moved = new Map<string, number>();
  const rows = block.rows.map((row) => {
    const ahead = of(row);
    if (ahead === null) return row;
    const next = {
      ...row,
      cells: { ...row.cells, ...ahead.cells },
      ...(ahead.done === undefined ? {} : { done: ahead.done }),
    };
    if (by !== undefined) {
      const [from, to] = [engineLaneOf(row, by) ?? "", engineLaneOf(next, by) ?? ""];
      moved.set(from, (moved.get(from) ?? 0) - 1);
      moved.set(to, (moved.get(to) ?? 0) + 1);
    }
    return next;
  });
  if (block.groups === undefined) return { ...block, rows };
  const type = block.columns.find((one) => one.name === by)?.type;
  // A lane with nothing in it has no count yet.
  const empty = (type?._tag === "choice" ? type.of : [])
    .filter(({ id }) => moved.has(id) && !block.groups?.some((one) => one.value === id))
    .map(({ id, label }) => ({ value: id, label, count: 0 }));
  const groups = [...block.groups, ...empty].map((one) => ({
    ...one,
    count: one.count + (moved.get(one.value) ?? 0),
  }));
  return { ...block, rows, groups };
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
