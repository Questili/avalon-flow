import type {
  AvalonEngineAdjustRename,
  AvalonEngineAdjustWords,
} from "@t3tools/contracts/avalonEngineAdjust";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { manyOf, oneOf } from "../build/words.ts";
import type { Def } from "../lang.ts";
import { kindWords, labelOf, optionLabel } from "../service/words.ts";
import type { ListAsk, SpaceStore, Who } from "../types.ts";

type Worded = { readonly words?: unknown } | undefined;
type What = AvalonEngineAdjustRename["what"];
type Named = ReadonlyMap<string, string>;
/** Things of one sort that people tell apart by name: the steps of one kind, the options of one choice. */
type Group = {
  readonly what: What;
  readonly kind: string;
  readonly at: string;
  readonly was: Named;
  readonly now: Named;
  /** The step each button only repeats the name of, as "Move to Paid" does. */
  readonly follows?: Named;
  /** Which records read the name of this one; undefined for every record of the kind. */
  readonly on: (id: string) => ListAsk["filters"] | "filled";
};
type Words = Pick<Def, "kinds">;

const named = (parts: object | undefined): Named =>
  new Map(
    Object.entries(parts ?? {}).map(([id, part]) => [
      id,
      labelOf(id, typeof part === "object" ? (part as Worded) : undefined),
    ]),
  );
const isSame = (one: string | undefined, other: string | undefined) =>
  one?.trim().toLowerCase() === other?.trim().toLowerCase();

const groupsOf = (before: Words, after: Words): ReadonlyArray<Group> =>
  Object.entries(before.kinds).flatMap(([kind, was]): ReadonlyArray<Group> => {
    const now = after.kinds[kind];
    if (now === undefined) return [];
    // What the button that adds one says is on no record.
    const called = (def: typeof was) => {
      const { one, many } = kindWords(kind, def);
      return new Map(Object.entries({ one, many }));
    };
    const details = (def: typeof was) => new Map([...named(def.values), ...named(def.fields)]);
    const stages = { was: named(was.stages), now: named(now.stages) };
    const follows = new Map(
      Object.entries(was.moves ?? {}).flatMap(([id, move]) =>
        labelOf(id, move as Worded) === `Move to ${stages.was.get(move.to)}` &&
        labelOf(id, now.moves?.[id] as Worded) === `Move to ${stages.now.get(move.to)}`
          ? [[id, move.to] as const]
          : [],
      ),
    );
    return [
      { what: "kind", kind, at: "words", was: called(was), now: called(now), on: () => undefined },
      { what: "stage", kind, at: "stages", ...stages, on: (id) => [{ name: "stage", is: [id] }] },
      {
        what: "button",
        kind,
        at: "moves",
        was: named(was.moves),
        now: named(now.moves),
        follows,
        on: (id) => [{ name: "stage", is: was.moves?.[id]?.from ?? [] }],
      },
      {
        what: "field",
        kind,
        at: "fields",
        was: details(was),
        now: details(now),
        on: () => "filled",
      },
      ...Object.entries(was.fields).flatMap(([field, had]): ReadonlyArray<Group> => {
        const has = now.fields[field];
        if (had.of === undefined || has?.of === undefined) return [];
        const options = (one: typeof had) =>
          new Map((one.of ?? []).map((option) => [option, optionLabel(option, one as Worded)]));
        return [
          {
            what: "choice",
            kind,
            at: `fields.${field}`,
            was: options(had),
            now: options(has),
            on: (id) => [{ name: field, is: [id] }],
          },
        ];
      }),
    ];
  });

/** The names that meant one thing and now mean another, each pair that changed places once. */
const movedIn = ({ what, was, now }: Group): AvalonEngineAdjustWords["moved"] => {
  // "Staff" for one and for many are the same records either way.
  if (what === "kind") return [];
  const moved = [...was].flatMap(([id, name]) =>
    isSame(now.get(id), name)
      ? []
      : [...now].flatMap(([to, said]) =>
          to !== id && isSame(said, name) && !isSame(was.get(to), name)
            ? [{ name, from: id, to }]
            : [],
        ),
  );
  return moved.flatMap(({ name, from, to }, at) => {
    const back = moved.findIndex((one) => one.from === to && one.to === from);
    if (back < 0) return [{ name }];
    return back > at ? [{ name, other: moved[back]!.name }] : [];
  });
};

const NONE: AvalonEngineAdjustWords = { renames: [], moved: [] };

/**
 * The words people read on records they already have that would be other words: steps, choices,
 * fields, buttons and what the records are called. Empty where no record reads any of them yet.
 * Both sides are the company as it is met (`asMet`): what a country calls things is no change.
 */
export const wordsInUse = Effect.fn("SpaceAdjust.wordsInUse")(function* (deps: {
  readonly store: SpaceStore;
  readonly orgId: string;
  readonly who: Who;
  readonly before: Words;
  readonly after: Words;
}): Effect.fn.Return<AvalonEngineAdjustWords, SqlError.SqlError> {
  const { store, orgId, who, before, after } = deps;
  const count = (kind: string, filters?: ListAsk["filters"]) =>
    Effect.map(
      store.list(orgId, who, { kind, size: 1, ...(filters === undefined ? {} : { filters }) }),
      (found) => found?.count,
    );
  const out: Array<AvalonEngineAdjustWords> = [];
  const askedOf = (kind: string, stage: string) =>
    out.some(({ renames }) =>
      renames.some((one) => one.id.startsWith(`${kind}.stages.${stage}: `)),
    );
  for (const whole of groupsOf(before, after)) {
    // A step asked about speaks for the buttons that repeat its name. One no record stands at can't.
    const spoken = ([id]: readonly [string, string]) => {
      const stage = whole.follows?.get(id);
      return stage === undefined || !askedOf(whole.kind, stage);
    };
    const group = {
      ...whole,
      was: new Map([...whole.was].filter(spoken)),
      now: new Map([...whole.now].filter(spoken)),
    };
    const { kind, what, at, was, now } = group;
    const changed = [...was].filter(([id, name]) => now.has(id) && now.get(id) !== name);
    const moved = movedIn(group);
    if (changed.length === 0 && moved.length === 0) continue;
    const all = (yield* count(kind)) ?? 0;
    if (all === 0) continue;
    const renames: Array<AvalonEngineAdjustRename> = [];
    for (const [id, from] of changed) {
      const on = group.on(id);
      const records =
        on === undefined
          ? all
          : on === "filled"
            ? all - ((yield* count(kind, [{ name: id, is: [null] }])) ?? 0)
            : ((yield* count(kind, on)) ?? all);
      renames.push({
        // With the new word in it, a yes to one name is never a yes to another.
        id: `${kind}.${at}.${id}: ${now.get(id)!}`,
        what,
        from,
        to: now.get(id)!,
        records,
        things: records === 1 ? oneOf(before as Def, kind) : manyOf(before as Def, kind),
      });
    }
    const isMoved = (word: string) =>
      moved.some(({ name, other }) => isSame(name, word) || isSame(other, word));
    const used = renames.filter((one) => one.records > 0);
    if (used.length > 0)
      out.push({
        // The other half of a swap is shown even where no record reads it yet.
        renames: renames.filter((one) => one.records > 0 || isMoved(one.from) || isMoved(one.to)),
        moved,
      });
  }
  return out.length === 0
    ? NONE
    : { renames: out.flatMap((one) => one.renames), moved: out.flatMap((one) => one.moved) };
});

const quote = (word: string) => `“${word}”`;
/** The same for a card or a history, names that moved first. */
export const wordsSay = ({ renames, moved }: AvalonEngineAdjustWords): ReadonlyArray<string> => [
  ...moved.map(({ name, other }) =>
    other === undefined
      ? `${quote(name)} now names something else than before.`
      : `${quote(name)} and ${quote(other)} change places: each now names what the other did.`,
  ),
  ...renames.map(({ from, to, records, things }) =>
    records === 0
      ? `${quote(from)} becomes ${quote(to)}.`
      : `${records} ${things} will say ${quote(to)} instead of ${quote(from)}.`,
  ),
];
