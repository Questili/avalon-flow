/*
 * A Space can be live but asleep: published with the ones asked for, and met by nobody until an owner
 * wants it. Its rules still hold, so every map here lists only what is awake while a lookup by name
 * still finds the rest. A name someone sends is asked of `isListed`.
 */
import { inside, named, type C, type CKind, type Def, type KindDef, type Node } from "./lang.ts";
import { cx, empty, run, type Rec } from "./reader.ts";
import type { CompanyDetails } from "./companyDetails.ts";
import { inOurWords } from "./ours.ts";
import type { Company, SpaceNote } from "./types.ts";

type Some<X> = Readonly<Record<string, X>>;
const veiled = <X>(all: Some<X>, isAwake: (name: string, one: X) => boolean): Record<string, X> => {
  const parts = Object.groupBy(Object.entries(all), ([name, one]) =>
    isAwake(name, one) ? "awake" : "asleep",
  );
  if (parts.asleep === undefined) return all as Record<string, X>;
  return Object.assign(
    Object.create(named(parts.asleep)) as Record<string, X>,
    named(parts.awake ?? []),
  );
};
/** Every name of a map, asleep or not: for the tables and the records themselves, never for a person. */
export const everyName = (all: Some<unknown>): ReadonlyArray<string> => {
  const names: string[] = [];
  for (const name in all) names.push(name);
  return names;
};
/** Whether there is a kind like this for anyone, or a field, value or step of it. */
export const isListed = (c: Pick<C, "kinds">, kind: string, name?: string): boolean => {
  if (!Object.hasOwn(c.kinds, kind)) return false;
  if (name === undefined) return true;
  const { fields, values } = c.kinds[kind]!;
  if (Object.hasOwn(fields, name) || Object.hasOwn(values, name)) return true;
  return fields[name] === undefined && values[name] === undefined;
};

/** `idle` has the same answer for as long as those Spaces sleep; `fixed` never reads a record. */
type Reads = "idle" | "fixed" | "live";

/** A record with nothing in it, which any of them is as far as a sleeping Space goes. */
const BLANK: Rec = {
  id: "",
  kind: "",
  rev: 0,
  stage: "",
  cur: "",
  f: {},
  by: "",
  at: "",
  changed: "",
  since: "",
};

/** The company as anyone meets it: in its own words, while these Spaces sleep. */
export function asMet(
  definition: C,
  asleep: ReadonlySet<string>,
  details: CompanyDetails | undefined,
): C {
  const { c, unused } = inOurWords(definition, details);
  const isUnused = Object.values(c.kinds).some((kind) =>
    Object.keys(kind.fields).some((field) => unused(kind.name, field)),
  );
  return asleep.size === 0 && !isUnused ? c : withAsleep(c, asleep, unused);
}

/** The company while these Spaces sleep, without the fields it has no use for. */
function withAsleep(
  c: C,
  asleep: ReadonlySet<string>,
  unused?: (kind: string, field: string) => boolean,
): C {
  if (asleep.size === 0 && unused === undefined) return c;
  const away = (kind: string) => asleep.has(c.kinds[kind]?.space ?? "");
  const hides = (kind: string, name: string): boolean => {
    const field = c.kinds[kind]?.fields[name];
    if (field === undefined) return false;
    if (field.from !== undefined && asleep.has(field.from)) return true;
    if ((field.ty.t === "link" || field.ty.t === "links") && away(field.ty.to)) return true;
    return field.d.who_set !== undefined && hides(kind, field.d.who_set);
  };
  const world = cx(c, empty(c, "2000-01-01"), "nobody");
  const known = new Map<Node, Reads>();
  const readsOf = (n: Node): Reads => {
    let had = known.get(n);
    if (had === undefined) known.set(n, (had = look(n)));
    return had;
  };
  const look = (n: Node): Reads => {
    switch (n.op) {
      case "stage":
      case "currency":
      case "fact":
        return "live";
      case "field":
        return hides(n.kind, n.name) ? "idle" : "live";
      case "value":
        return readsOf(c.kinds[n.kind]!.values[n.name]!.node) === "idle" ? "idle" : "live";
      case "via":
        return away(n.to) || readsOf(n.x) === "idle" ? "idle" : "live";
      case "agg":
        return away(n.kind) || (n.item && readsOf(n.item) === "idle") ? "idle" : "live";
      case "if":
        if (isIdle(n.a) && isIdle(n.b) && run(world, n.a, BLANK) === run(world, n.b, BLANK))
          return "idle";
      // falls through
      default: {
        const parts = inside(n).map(readsOf);
        if (parts.includes("live")) return "live";
        return parts.includes("idle") ? "idle" : "fixed";
      }
    }
  };
  const isIdle = (n: Node | undefined) => n !== undefined && readsOf(n) === "idle";

  const counts = (n: Node): boolean =>
    n.op === "agg" ||
    (n.op === "value" ? counts(c.kinds[n.kind]!.values[n.name]!.node) : inside(n).some(counts));
  /** Turns on how many there are of what nobody can add yet, as "it has no tasks". */
  const asksForSleeper = (rule: Node | undefined): boolean =>
    rule?.op === "and"
      ? asksForSleeper(rule.a) || asksForSleeper(rule.b)
      : rule !== undefined && isIdle(rule) && counts(rule);

  /** Opens no record for as long as those Spaces sleep, as "its project is mine". */
  const isShut = (see: Node): boolean =>
    see.op === "and"
      ? isShut(see.a) || isShut(see.b)
      : isIdle(see) && run(world, see, BLANK) !== true;

  const kindOf = (k: CKind): CKind => {
    if (asleep.has(k.space)) return k;
    const hidden = (name: string) =>
      unused?.(k.name, name) === true ||
      hides(k.name, name) ||
      (k.values[name] !== undefined &&
        ((k.values[name].from !== undefined && asleep.has(k.values[name].from)) ||
          isIdle(k.values[name].node)));
    const shown = (names: ReadonlyArray<string>) => names.filter((name) => !hidden(name));
    /** A step that changes nothing but what is hidden, as filing it under one of those. */
    const isAwakeMove = (_: string, move: NonNullable<KindDef["moves"]>[string]) => {
      const touches = [
        ...(move.asks ?? []),
        ...(move.offers ?? []),
        ...(move.clears ?? []),
        ...Object.keys(move.sets ?? {}),
      ];
      return !(
        touches.length > 0 &&
        move.makes === undefined &&
        shown(touches).length === 0 &&
        move.from.every((stage) => stage === move.to)
      );
    };
    const moves = k.d.moves && veiled(k.d.moves, isAwakeMove);
    const d: KindDef = {
      ...k.d,
      fields: veiled(k.d.fields, (name) => !hidden(name)),
      ...(k.d.values ? { values: veiled(k.d.values, (name) => !hidden(name)) } : {}),
      ...(k.d.asks ? { asks: shown(k.d.asks) } : {}),
      ...(moves
        ? {
            moves: veiled(
              Object.fromEntries(
                everyName(moves).map((name) => {
                  const move = moves[name]!;
                  return [
                    name,
                    {
                      ...move,
                      ...(move.asks ? { asks: shown(move.asks) } : {}),
                      ...(move.offers ? { offers: shown(move.offers) } : {}),
                    },
                  ] as const;
                }),
              ),
              (name) => Object.hasOwn(moves, name),
            ),
          }
        : {}),
    };
    if (
      d.tick !== undefined &&
      (hidden(d.tick) || (moves && k.d.moves![d.tick] && !Object.hasOwn(moves, d.tick)))
    )
      delete d.tick;
    return {
      ...k,
      d,
      fields: veiled(k.fields, (name) => !hidden(name)),
      values: veiled(k.values, (name) => !hidden(name)),
      waits: k.waits.filter((wait) => !asksForSleeper(wait.while)),
    };
  };

  const kinds = veiled(
    named(Object.entries(c.kinds).map(([name, k]) => [name, kindOf(k)])),
    (_, k) => !asleep.has(k.space),
  );
  const isShown = (kind: string, name: string) => isListed({ kinds }, kind, name);
  const inSleeper = (id: string) => asleep.has(id.slice(0, id.indexOf("__")));
  const figures = veiled(c.figures, (name, figure) => !inSleeper(name) && !isIdle(figure.node));
  return {
    ...c,
    kinds,
    def: {
      ...c.def,
      kinds: veiled(named(everyName(kinds).map((name) => [name, kinds[name]!.d])), (name) =>
        Object.hasOwn(kinds, name),
      ),
      screens: veiled(c.def.screens ?? {}, (name) => !inSleeper(name)),
    } satisfies Def,
    figures: veiled(
      named(
        everyName(figures).map((name) => {
          const figure = figures[name]!;
          const splits = figure.splits.filter((by) =>
            Object.keys(kinds).every((kind) => isShown(kind, by)),
          );
          return [name, { ...figure, splits }];
        }),
      ),
      (name) => Object.hasOwn(figures, name),
    ),
    roles: named(
      Object.entries(c.roles).map(([role, grants]) => [
        role,
        veiled(
          grants,
          (kind, some) => !away(kind) && some.some(({ see }) => see === undefined || !isShut(see)),
        ),
      ]),
    ),
    lists: c.lists.flatMap((list) => {
      if (away(list.kind) || inSleeper(list.id) || isIdle(list.where)) return [];
      const { sort, down, total, ...rest } = list;
      return [
        {
          ...rest,
          show: list.show.filter((name) => isShown(list.kind, name)),
          ...(sort !== undefined && isShown(list.kind, sort) ? { sort, down } : {}),
          ...(total !== undefined && isShown(list.kind, total) ? { total } : {}),
        },
      ];
    }),
    automations: c.automations.filter(
      ({ space, when }) =>
        !asleep.has(space) &&
        (when.on === "figure" ? Object.hasOwn(figures, when.figure) : !away(when.kind)),
    ),
  };
}

/** The Spaces a person can meet. */
export const awakeSources = ({ sources, asleep }: Pick<Company, "sources" | "asleep">) =>
  sources.filter((one) => !asleep.has(one.space));

/** Which Spaces sleep, by what was last said of each: the history is the only place it is kept. */
export const asleepBy = (notes: Iterable<Pick<SpaceNote, "did" | "space">>): Set<string> => {
  const asleep = new Set<string>();
  for (const { did, space } of notes) {
    if (did === "asleep") asleep.add(space);
    if (did === "woken") asleep.delete(space);
  }
  return asleep;
};

/** What a Space's records must link to or are made as. A draft half written may have nothing there. */
const leansOn = (def: Def): ReadonlyArray<string> =>
  Object.values(def.kinds ?? {}).flatMap((kind) => [
    ...Object.values(kind?.fields ?? {}).flatMap((field) =>
      field?.to !== undefined && (field.need || field.part || field.need_at?.length)
        ? [field.to]
        : [],
    ),
    ...Object.values(kind?.moves ?? {}).flatMap((move) => move?.makes?.kind ?? []),
  ]);
/** These Spaces with everything they can't do without. The rest may sleep. */
export function awakeWith(
  defs: ReadonlyMap<string, Def>,
  asked: Iterable<string>,
): ReadonlySet<string> {
  const homes = new Map(
    [...defs].flatMap(([space, def]) =>
      Object.keys(def.kinds ?? {}).map((kind) => [kind, space] as const),
    ),
  );
  const awake = new Set(asked);
  for (const space of awake) {
    const def = defs.get(space);
    if (def === undefined) continue;
    for (const kind of leansOn(def)) if (homes.has(kind)) awake.add(homes.get(kind)!);
    for (const part of def.holds ?? []) if (defs.has(part)) awake.add(part);
  }
  return awake;
}
