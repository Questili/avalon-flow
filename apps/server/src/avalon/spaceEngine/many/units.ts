import type { AvalonEngineManyChange, AvalonEngineManyStay } from "@t3tools/contracts";

import { PLAIN } from "../engine.ts";
import type { C } from "../lang.ts";
import { editablePersonFields, holderFields } from "../service/chatRefs.ts";
import { kindCountLabel, partLabel } from "../service/words.ts";
import { listed } from "../build/words.ts";
import type { Cmd, Raw, Refusal } from "../types.ts";
import type { Unit } from "./sift.ts";

/** One of the records a change was asked for. */
export type Picked = {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly rev: number;
  /** The step it is at, when it was read with it. */
  readonly stage?: string | undefined;
  /** For what a person looks after: the fields that say so, as they are now. */
  readonly held?: Readonly<Record<string, Raw>>;
};

/** Of each group that stays, the first ones by name. The count says how many there are. */
export const NAMED = 50;

const handed = (held: Picked["held"], from: string, to: string) =>
  Object.fromEntries(
    Object.entries(held ?? {}).map(([name, value]) => [
      name,
      Array.isArray(value) ? [...new Set(value.map((one) => (one === from ? to : one)))] : to,
    ]),
  );

/** What one record is asked to do. */
export const unitFor = (
  one: Picked,
  change: AvalonEngineManyChange,
  from: string | undefined,
): Unit => {
  const { id, rev } = one;
  switch (change._tag) {
    case "set":
      return [{ do: "edit", id, rev, with: change.with }];
    case "column": {
      const its = change.values.find((typed) => typed.id === id);
      return its === undefined
        ? []
        : [{ do: "edit", id, rev, with: { [change.field]: its.value } }];
    }
    case "move":
      return [
        {
          do: "move",
          id,
          rev,
          by: change.by,
          ...(change.with === undefined ? {} : { with: change.with }),
        },
      ];
    case "remove":
      return [{ do: "reverse", id }];
    case "give":
      return [{ do: "edit", id, rev, with: handed(one.held, from ?? "", change.to) }];
  }
};

/** Where this record names the person who looks after it: there, and among those who help on it. */
export const heldIn = (
  c: C,
  kind: string,
  cells: Readonly<Record<string, Raw>>,
  person: string,
): Readonly<Record<string, Raw>> =>
  Object.fromEntries(
    [
      ...new Set([
        ...holderFields(c.kinds[kind]!),
        ...editablePersonFields(c.kinds[kind]!).filter((field) => field.ty.t === "people"),
      ]),
    ].flatMap(({ name }) => {
      const value = cells[name];
      return value === person || (Array.isArray(value) && value.includes(person))
        ? [[name, value]]
        : [];
    }),
  );

/** "4 deals, 2 clients and 5 tasks". */
export const countedKinds = (c: C, records: ReadonlyArray<{ readonly kind: string }>) =>
  listed(
    [...Map.groupBy(records, (one) => one.kind)]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([kind, some]) => kindCountLabel(c, kind, some.length)),
  );

/** Why one record stays out, in words that make sense for several. */
const sayOf = (c: C, kind: string, no: Refusal): string => {
  const label = no.field === undefined ? undefined : partLabel(c.kinds[kind]!, no.field);
  switch (no.rule) {
    case "needs":
      return label === undefined ? no.no : `${label} has to be filled in first.`;
    case "locked":
      return "Locked at the step it is at.";
    case "from":
      return "Not at a step where that can happen.";
    case "role":
      return "You don't have permission to change this.";
    case "linked":
      return "Something else links to it.";
    case "hidden":
      return no.no === PLAIN ? `${PLAIN} An owner can see why.` : no.no;
    case "not found":
      return label === undefined ? "You can't open this any more." : `${label}: ${no.no}`;
    default:
      return no.no;
  }
};

export const staysFor = (
  c: C,
  some: ReadonlyArray<{ readonly one: Picked; readonly no: Refusal }>,
  named = NAMED,
): ReadonlyArray<AvalonEngineManyStay> =>
  [
    ...Map.groupBy(some, ({ one, no }) =>
      c.kinds[one.kind] === undefined ? no.no : sayOf(c, one.kind, no),
    ),
  ]
    .toSorted(([, a], [, b]) => b.length - a.length)
    .map(([say, group]) => ({
      say,
      count: group.length,
      records: group.slice(0, named).map(({ one: { id, kind, title } }) => ({ id, kind, title })),
    }));

/** The move that takes a record from where this one leaves it back to where it was. */
const wayBack = (c: C, kind: string, by: string, may: (move: string) => boolean) => {
  const { moves = {} } = c.kinds[kind]!.d;
  const to = moves[by]?.to;
  return (stage: string) =>
    Object.entries(moves).some(
      ([move, one]) => one.to === stage && to !== undefined && one.from.includes(to) && may(move),
    );
};

/** Why one Undo couldn't take this change back, or undefined when it can. */
export const noUndo = (
  c: C,
  kind: string,
  change: AvalonEngineManyChange,
  stages: ReadonlySet<string>,
  may: (kind: string, act: string) => boolean,
): string | undefined => {
  const k = c.kinds[kind]!;
  if (change._tag === "remove")
    return k.d.posted ? "A removed entry can't be put back. Add a new one instead." : undefined;
  if (change._tag !== "move") return undefined;
  if (
    Object.values(k.fields).some((field) => field.d.type === "serial" && field.d.at === change.by)
  )
    return "Each gets its number with this, so it can't be undone.";
  const makes = k.makes[change.by];
  if (makes !== undefined && !may(makes.kind, "reverse"))
    return "You can't remove what this adds, so it can't be undone.";
  // A step that only adds leaves its record where it was.
  const to = k.d.moves?.[change.by]?.to;
  const back = wayBack(c, kind, change.by, (move) => may(kind, move));
  return [...stages].every((stage) => stage === to || back(stage))
    ? undefined
    : "There is no way back from there, so it can't be undone.";
};

export const commandsOf = (units: ReadonlyArray<Unit>, goes: ReadonlyArray<number>) =>
  goes.flatMap((at): ReadonlyArray<Cmd> => units[at]!);
