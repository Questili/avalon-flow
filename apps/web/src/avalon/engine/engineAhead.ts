import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type {
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonEngineListBlock,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import * as Atom from "effect/reactivity/Atom";
import { useContext } from "react";

import type { EngineHost } from "./engineHost";

/** What a person just did to a record, shown from their tap until the page itself holds it. */
export interface EngineAhead {
  /** Where the step takes it. A list keeps the row in its place; the record's own page says it. */
  readonly stage?: string | undefined;
  readonly done?: boolean | undefined;
  /** Values changed where they stand, such as the lane a card was dropped on. */
  readonly cells?: Readonly<Record<string, AvalonEngineCell>>;
}
interface Held extends EngineAhead {
  /** The tap that shows it. */
  readonly tap: object;
  /** What the save left the record at. None while it is on its way. */
  readonly rev?: number;
  /** What it was done over, which stands again if this one isn't saved. */
  readonly under?: Held | undefined;
}
type AllHeld = ReadonlyMap<string, Held>;

/** Someone who leaves a page and comes straight back still sees what they did there. */
const LINGERS = "10 seconds";
/** Saved ones kept: more than anyone does before a page is read again. */
const KEPT = 100;

const heldAtom = Atom.family((_records: string) =>
  Atom.make<AllHeld>(new Map()).pipe(
    Atom.setIdleTTL(LINGERS),
    Atom.withLabel("avalon:engine-ahead"),
  ),
);
/** What is being saved to each record, and what this person's own saves left it at. */
const savesAtom = Atom.family((_records: string) =>
  Atom.make(() => ({
    saving: new Map<string, Promise<unknown>>(),
    own: new Map<string, number>(),
  })).pipe(Atom.setIdleTTL(0), Atom.withLabel("avalon:engine-saves")),
);

type Seen = Pick<AvalonEngineRow, "id" | "rev">;
const aheadOf = (all: AllHeld, row: Seen): EngineAhead | null => {
  const one = all.get(row.id);
  return one === undefined || (one.rev !== undefined && row.rev >= one.rev) ? null : one;
};

const settled = (one: Held | undefined, tap: object, rev: number | undefined): Held | undefined => {
  if (one === undefined) return undefined;
  if (one.tap !== tap) return { ...one, under: settled(one.under, tap, rev) };
  return rev === undefined ? one.under : { ...one, rev, under: undefined };
};

const withHeld = (all: AllHeld, id: string, one: Held | undefined): AllHeld => {
  const next = new Map(all);
  // Taken out first, so the oldest stand first.
  next.delete(id);
  if (one !== undefined) next.set(id, one);
  for (const [other, { rev }] of next) {
    if (next.size <= KEPT) break;
    if (rev !== undefined) next.delete(other);
  }
  return next;
};

/** Shared by a list, a board and an open record of the same records, so they all answer the same tap. */
export function useEngineAhead({ target, scope }: Pick<EngineHost, "target" | "scope">) {
  const registry = useContext(RegistryContext);
  const records = JSON.stringify([target.environmentId, target.orgId, scope]);
  const atom = heldAtom(records);
  const held = useAtomValue(atom);
  return {
    saves: useAtomValue(savesAtom(records)),
    /** Null once the page has caught up, or when nothing is on its way. */
    of: (row: Seen) => aheadOf(held, row),
    /** Whether something done to it is not on the page yet, as of now and not of the last render. */
    waits: (row: Seen) => aheadOf(registry.get(atom), row) !== null,
    /**
     * Shows it at once. What it returns is called with the saved revision, or with none when the
     * record was left as it was, which shows what stood before.
     */
    begin: (id: string, ahead: EngineAhead) => {
      const tap = {};
      registry.update(atom, (all) => withHeld(all, id, { ...ahead, tap, under: all.get(id) }));
      return (rev: number | undefined) =>
        registry.update(atom, (all) => withHeld(all, id, settled(all.get(id), tap, rev)));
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
