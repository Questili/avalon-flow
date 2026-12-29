import * as Effect from "effect/Effect";

import type { C } from "../lang.ts";
import { isWholeFigure, isWholeValue } from "../sight.ts";
import type { Change, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { rightsOf, type Rights } from "./rights.ts";

/*
 * What several people may see together, for an answer all of them read: only what each of them
 * would be shown alone, and only where it reads the same for every one of them. What is worked out
 * is shown by what their roles open, never by whether it came out alike this time: a gap would say
 * that one of them can't open something, and where.
 */

const same = (values: ReadonlyArray<unknown>) => {
  const [first, ...rest] = values.map((value) => JSON.stringify(value));
  return rest.every((value) => value === first);
};
/** The entries every one of these holds alike. */
const common = <A>(all: ReadonlyArray<Readonly<Record<string, A>>>): Record<string, A> =>
  Object.fromEntries(
    Object.entries(all[0] ?? {}).filter(([name]) =>
      all.every((one) => Object.hasOwn(one, name) && same([all[0]![name], one[name]])),
    ),
  );

/** One record as each of them reads it, down to what they all read alike. */
export const rowTogether = (rows: readonly [RawRow, ...ReadonlyArray<RawRow>]): RawRow => {
  const [mine] = rows;
  const { closed: _closed, currencies: _currencies, ...row } = mine;
  const cells = common<Raw>(rows.map((one) => one.cells));
  const currencies = common<string>(rows.map((one) => one.currencies ?? {}));
  const closed = mine.closed?.filter((at) => rows.every((one) => one.closed?.includes(at)));
  return {
    ...row,
    stage: "stage" in cells ? mine.stage : null,
    cells,
    ...(Object.keys(currencies).length > 0 ? { currencies } : {}),
    ...(closed?.length ? { closed } : {}),
  };
};

export const rightsTogether = (
  c: C,
  who: Who,
  others: ReadonlyArray<Who>,
): Pick<Rights, "opens" | "reads" | "may" | "list" | "figure" | "leavesOut"> => {
  const people = [who, ...others];
  const all = people.map((one) => rightsOf(c, one));
  const alone = others.length === 0;
  return {
    opens: (kind) => all.every((one) => one.opens(kind)),
    reads: (kind, name) =>
      all.every((one) => one.reads(kind, name)) &&
      (alone ||
        c.kinds[kind]!.values[name] === undefined ||
        people.every((one) => isWholeValue(c, one, kind, name))),
    may: (kind, act) => all.every((one) => one.may(kind, act)),
    list: (list) => all.every((one) => one.list(list)),
    figure: (name) =>
      all.every((one) => one.figure(name)) &&
      (alone || people.every((one) => isWholeFigure(c, one, name))),
    leavesOut: (name) => all.some((one) => one.leavesOut(name)),
  };
};

type Reads = Pick<SpaceStore, "record" | "list" | "newest" | "figure" | "titles" | "history">;

/** The store as `others` and whoever asks may read it together. Writing is left as it was. */
export const storeTogether = (store: SpaceStore, others: ReadonlyArray<Who>): SpaceStore => {
  if (others.length === 0) return store;
  /** Each one's own answer, or undefined as soon as one of them has none. */
  const each = Effect.fnUntraced(function* <A, E, R>(
    who: Who,
    read: (one: Who) => Effect.Effect<A | undefined, E, R>,
  ) {
    const mine = yield* read(who);
    if (mine === undefined) return undefined;
    const all: [A, ...Array<A>] = [mine];
    for (const one of others) {
      const theirs = yield* read(one);
      if (theirs === undefined) return undefined;
      all.push(theirs);
    }
    return all;
  });
  const rightsIn = (org: string, who: Who) =>
    Effect.map(store.company(org), ({ c }) => rightsTogether(c, who, others));
  const shown = (row: RawRow, rights: Pick<Rights, "reads">): RawRow => {
    const { currencies: prevCurrencies, ...rest } = row;
    const currencies = prevCurrencies
      ? Object.fromEntries(
          Object.entries(prevCurrencies).filter(([name]) => rights.reads(row.kind, name)),
        )
      : undefined;
    return {
      ...rest,
      cells: Object.fromEntries(
        Object.entries(row.cells).filter(([name]) => rights.reads(row.kind, name)),
      ),
      ...(currencies && Object.keys(currencies).length > 0 ? { currencies } : {}),
    };
  };
  const reads: Reads = {
    record: Effect.fnUntraced(function* (org, who, id) {
      const rows = yield* each(who, (one) => store.record(org, one, id));
      return rows && shown(rowTogether(rows), yield* rightsIn(org, who));
    }),
    // Its count, order and pages stand on what everyone opens, so the store itself has to know.
    list: Effect.fnUntraced(function* (org, who, ask, more = []) {
      const found = yield* store.list(org, who, ask, [...others, ...more]);
      if (found === undefined) return undefined;
      const rights = yield* rightsIn(org, who);
      return { ...found, rows: found.rows.map((row) => shown(row, rights)) };
    }),
    // Only a form starts from these, and nobody fills one in together.
    newest: () => Effect.succeed([]),
    figure: Effect.fnUntraced(function* (org, who, ask) {
      return (yield* rightsIn(org, who)).figure(ask.name)
        ? yield* store.figure(org, who, ask)
        : undefined;
    }),
    titles: (org, who, ids) =>
      Effect.map(
        each(who, (one) => store.titles(org, one, ids)),
        (titles) => new Map(Object.entries(common((titles ?? []).map(Object.fromEntries<string>)))),
      ),
    history: (org, who, id) =>
      Effect.map(
        each(who, (one) => store.history(org, one, id)),
        (told) =>
          told?.[0].flatMap((change): ReadonlyArray<Change> => {
            const all = told.map((some) => some.find((one) => one.seq === change.seq));
            const held = all.filter((one) => one !== undefined);
            return held.length < all.length
              ? []
              : [
                  {
                    ...change,
                    was: common(held.map((one) => one.was)),
                    became: common(held.map((one) => one.became)),
                  },
                ];
          }),
      ),
  };
  return { ...store, ...reads };
};
