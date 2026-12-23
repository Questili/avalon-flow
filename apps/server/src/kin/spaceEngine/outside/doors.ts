// What people outside the company may be shown and do through a link: `outside` in a definition, read
// into one more role, tied to one record. It knows records, fields and moves, and no business.
import {
  asksWho,
  named,
  reads,
  takenBy,
  type C,
  type CGrant,
  type CKind,
  type Def,
  type Field,
  type Node,
  type T,
  type Words,
} from "../lang.ts";
import { near, Problem } from "../parse.ts";

export type DoorDef = {
  words?: Words;
  /** The kind a form adds one record of. */
  add?: string;
  asks?: string[];
  /** The kind the link is for one record of. */
  of?: string;
  where?: string;
  show?: string[];
  lists?: Record<string, { show: string[]; link?: string; where?: string; sort?: string }>;
  do?: string[];
  by?: string[];
  days?: number;
};
export type DoorList = {
  readonly kind: string;
  /** The field that ties each to the record the link is for. */
  readonly link: string;
  /** They are parts of it, so all of them are shown. */
  readonly part: boolean;
  readonly show: ReadonlyArray<string>;
  readonly sort?: { readonly name: string; readonly down: boolean };
};
export type Door = {
  readonly name: string;
  readonly space: string;
  /** Where its Space says it. */
  readonly at: string;
  /** What it adds one of, or is for one of. */
  readonly kind: string;
  readonly adds: boolean;
  /** What a form asks, or what the record shows. */
  readonly show: ReadonlyArray<string>;
  readonly lists: ReadonlyArray<DoorList>;
  readonly does: ReadonlyArray<string>;
  /** Roles of its Space that may make one. Owners always may. */
  readonly by: ReadonlyArray<string>;
  readonly days?: number;
  readonly words?: Words;
  readonly grants: Readonly<Record<string, ReadonlyArray<CGrant>>>;
};
export type DoorWorld = {
  readonly kinds: Record<string, CKind>;
  readonly names: (kind: string) => string[];
  readonly kindOf: (kind: string, place: string) => CKind;
  readonly declared: (space: string, kind: string, place: string) => void;
  readonly test: (src: string, place: string, kind: string) => Node;
  readonly checkWords: (words: unknown, place: string) => void;
};

const MOST_DOORS = 10;
const MOST_DAYS = 365;
const MOST_LISTS = 6;
const TOO_MUCH = 30;
const BOOL: T = { t: "bool" };

/** What a door is known by among the roles: two Spaces may both have an "approval". */
export const doorKey = (space: string, name: string) => `${space}.${name}`;

const ASKABLE = new Set(["text", "num", "money", "date", "choice", "file", "files"]);
/** Why someone outside can't be asked for this, if they can't. */
const unaskable = (f: Field): string | undefined => {
  if (f.d.auto || f.d.type === "serial" || f.d.print !== undefined)
    return `"${f.name}" is filled by the app, so nobody outside can be asked for it.`;
  if (f.ty.t === "money" && f.ty.cur.length > 1 && f.ty.cur.startsWith("@"))
    return `"${f.name}" takes its currency from another record, which a form outside doesn't show.`;
  if (!ASKABLE.has(f.ty.t))
    return f.ty.t === "person" || f.ty.t === "people"
      ? `"${f.name}" is a person, and the choices would name everyone in the company. Ask for a name as text.`
      : `"${f.name}" can't be asked outside: picking one would show them your records. Use a choice, or text.`;
  return undefined;
};

/** Each of a Space's doors, as whoever holds a link from it sees and acts. */
export function readDoors(
  d: Def,
  within: string,
  world: DoorWorld,
  guard: <X>(f: () => X) => X | undefined,
): Door[] {
  const all = Object.entries(d.outside ?? {});
  if (all.length > MOST_DOORS)
    guard(() => {
      throw new Problem(`${within}outside`, `Up to ${MOST_DOORS} kinds of link fit in one Space.`);
    });
  return all.flatMap(
    ([name, x]) => guard(() => readDoor(d, name, x, `${within}outside.${name}`, world)) ?? [],
  );
}

function readDoor(d: Def, name: string, x: DoorDef, at: string, world: DoorWorld): Door {
  if (Object.hasOwn(d.roles ?? {}, name))
    throw new Problem(at, `A role here is called "${name}" too. Give the link another name.`);
  if ((x.add === undefined) === (x.of === undefined))
    throw new Problem(
      at,
      "Say what a link is for: `add` a kind, for a form anyone fills in, or `of` a kind, for one record of it.",
      ["add: applications", "of: quotes"],
    );
  world.checkWords(x.words, `${at}.words`);
  const roles = Object.keys(d.roles ?? {});
  for (const role of x.by ?? [])
    if (!roles.includes(role))
      throw new Problem(`${at}.by`, `No role here is called "${role}".`, near(role, roles));
  if (x.days !== undefined && (!Number.isInteger(x.days) || x.days < 1 || x.days > MOST_DAYS))
    throw new Problem(`${at}.days`, `This is a whole number of days, from 1 to ${MOST_DAYS}.`);
  const door = {
    name,
    at,
    space: d.space,
    by: [...new Set(x.by ?? [])],
    ...(x.days === undefined ? {} : { days: x.days }),
    ...(x.words === undefined ? {} : { words: x.words }),
  };
  return x.add === undefined
    ? { ...door, ...shown(d, x, at, world) }
    : { ...door, ...form(d, x, at, world) };
}

/** Its own kinds only: another Space says for itself who may add and change what is its own. */
const own = (d: Def, kind: string, place: string, world: DoorWorld) => {
  const k = world.kindOf(kind, place);
  if (k.space !== d.space)
    throw new Problem(
      place,
      `Only ${k.space} says who may add or change ${kind}. Put this link there.`,
    );
  return k;
};

function form(d: Def, x: DoorDef, at: string, world: DoorWorld) {
  const k = own(d, x.add!, `${at}.add`, world);
  for (const word of ["show", "lists", "do", "where"] as const)
    if (x[word] !== undefined)
      throw new Problem(
        `${at}.${word}`,
        "A form shows and does nothing else. `asks` says what it asks for.",
      );
  if (k.part)
    throw new Problem(
      `${at}.add`,
      `${k.name} are part of ${k.part.to}, so they can't be sent alone.`,
    );
  const asks = [...new Set(x.asks ?? [])];
  if (asks.length === 0) throw new Problem(`${at}.asks`, "Say what the form `asks` for.");
  if (asks.length > TOO_MUCH)
    throw new Problem(`${at}.asks`, `A form asks up to ${TOO_MUCH} things.`);
  for (const one of asks) askable(k, one, `${at}.asks`);
  const [first = ""] = k.stages;
  for (const f of Object.values(k.fields)) {
    if (!(f.d.need || f.d.need_at?.includes(first)) || asks.includes(f.name)) continue;
    if (f.start === undefined || asksWho(world, f.start))
      throw new Problem(
        `${at}.asks`,
        f.start === undefined
          ? `Every one of the ${k.name} needs ${f.name}. Ask for it, or give it a \`start\`.`
          : `Every one of the ${k.name} needs ${f.name}, which starts with who is adding it, and here that is nobody. Ask for something else and make ${f.name} \`need_at\` a later step.`,
      );
  }
  return {
    kind: k.name,
    adds: true,
    show: asks,
    lists: [],
    does: [],
    grants: { [k.name]: [grant(at, theOne(k.name), asks, [], ["add"])] },
  };
}

const askable = (k: CKind, name: string, place: string) => {
  const f = k.fields[name];
  if (!f)
    throw new Problem(
      place,
      `${k.name} has no field "${name}".`,
      near(name, Object.keys(k.fields)),
    );
  const why = unaskable(f);
  if (why !== undefined) throw new Problem(place, why);
};

function shown(d: Def, x: DoorDef, at: string, world: DoorWorld) {
  const place = `${at}.of`;
  const k = world.kindOf(x.of!, place);
  world.declared(d.space, k.name, place);
  if (x.asks !== undefined)
    throw new Problem(`${at}.asks`, "`asks` goes with `add`. Here a move asks for what it needs.");
  if (k.part)
    throw new Problem(
      place,
      `${k.name} are part of ${k.part.to}. Make the link \`of: ${k.part.to}\` and list them.`,
    );
  const show = [...new Set(x.show ?? [])];
  if (show.length === 0) throw new Problem(`${at}.show`, "Say what the link shows.");
  for (const one of show) showable(k, one, `${at}.show`, world);
  const does = [...new Set(x.do ?? [])];
  if (does.length) own(d, k.name, `${at}.do`, world);
  for (const move of does) {
    const m = k.d.moves?.[move];
    const where = `${at}.do`;
    if (!m)
      throw new Problem(
        where,
        `${k.name} has no move "${move}".`,
        near(move, Object.keys(k.d.moves ?? {})),
      );
    if (k.makes[move])
      throw new Problem(
        where,
        `"${move}" makes a record of another kind, which nobody outside may add. Give them a move that makes nothing, and make that record after.`,
      );
    for (const one of takenBy(k, move)) askable(k, one, `kinds.${k.name}.moves.${move}.asks`);
    for (const { name, node } of k.sets[move] ?? []) {
      const f = k.fields[name]!.d;
      if (asksWho(world, node) && (f.need || f.need_at?.includes(m.to)))
        throw new Problem(
          where,
          `"${move}" fills in ${name} with who made the move, and nobody outside is one of you. Use a move that \`asks\` for a name.`,
        );
    }
  }
  const lists = Object.entries(x.lists ?? {});
  if (lists.length > MOST_LISTS) throw new Problem(`${at}.lists`, `Up to ${MOST_LISTS} lists fit.`);
  const grants: Record<string, CGrant[]> = named();
  const where = x.where === undefined ? undefined : steady(x.where, `${at}.where`, k, world);
  grants[k.name] = [grant(at, both(theOne(k.name), where), show, inFull(k, show), does)];
  const read = lists.map(([kind, one]): DoorList => {
    const p = `${at}.lists.${kind}`;
    const l = world.kindOf(kind, p);
    world.declared(d.space, kind, p);
    const names = [...new Set(one.show)];
    if (names.length === 0) throw new Problem(`${p}.show`, "Say what the list shows.");
    for (const name of names) showable(l, name, `${p}.show`, world);
    const sort = one.sort?.replace(/^-/, "");
    if (sort !== undefined && !names.includes(sort))
      throw new Problem(`${p}.sort`, `Sort by something the list shows.`, near(sort, names));
    const sorted =
      sort === undefined ? {} : { sort: { name: sort, down: one.sort!.startsWith("-") } };
    if (l.part?.to === k.name) {
      if (one.where !== undefined || one.link !== undefined)
        throw new Problem(
          p,
          `${kind} are part of each of the ${k.name}, so all of them are shown.`,
        );
      for (const name of names) {
        const value = l.values[name];
        // A part is given with its record, so nothing says its worked-out values are given in full.
        if (value && reads(world, value.node, kind).some((r) => r.kind !== kind && r.kind !== ""))
          throw new Problem(
            `${p}.show`,
            `${kind}.${name} is worked out from other records, so it could come out wrong for someone outside. Show it on ${k.name}.`,
          );
      }
      return { kind, link: l.part.field, part: true, show: names, ...sorted };
    }
    if (l.part) throw new Problem(p, `${kind} are part of ${l.part.to}, not of ${k.name}.`);
    const links = Object.values(l.fields).filter((f) => f.ty.t === "link" && f.ty.to === k.name);
    const by = one.link === undefined ? links : links.filter((f) => f.name === one.link);
    if (by.length !== 1)
      throw new Problem(
        p,
        by.length === 0
          ? `${kind} has no ${one.link === undefined ? "link" : `link "${one.link}"`} to ${k.name}.`
          : `${kind} links to ${k.name} in ${by.length} ways. Say which with \`link\`.`,
        links.map((f) => `link: ${f.name}`),
      );
    const link = by[0]!;
    const tied: Node = {
      op: "cmp",
      o: "=",
      day: false,
      a: { op: "field", kind, name: link.name, ty: link.ty },
      b: { op: "me", ty: link.ty },
      ty: BOOL,
    };
    const only = one.where === undefined ? undefined : steady(one.where, `${p}.where`, l, world);
    (grants[kind] ??= []).push(grant(p, both(tied, only), names, inFull(l, names), []));
    return { kind, link: link.name, part: false, show: names, ...sorted };
  });
  return { kind: k.name, adds: false, show, lists: read, does, grants };
}

const showable = (k: CKind, name: string, place: string, world: DoorWorld) => {
  const value = k.values[name];
  const ty =
    name === "stage" && k.stages.length
      ? ({ t: "choice" } as const)
      : (value?.node ?? k.fields[name])?.ty;
  const names = [
    ...(k.stages.length ? ["stage"] : []),
    ...Object.keys(k.fields),
    ...Object.keys(k.values),
  ];
  if (!ty) throw new Problem(place, `${k.name} has no "${name}" to show.`, near(name, names));
  if (ty.t === "link" || ty.t === "links")
    throw new Problem(
      place,
      `"${name}" leads to another record. Show what may be said of it, with a value such as "${name}.name".`,
    );
  if (value && asksWho(world, value.node))
    throw new Problem(place, `"${name}" goes by who is asking, and here that is nobody.`);
};
const steady = (src: string, place: string, k: CKind, world: DoorWorld) => {
  const node = world.test(src, place, k.name);
  if (asksWho(world, node))
    throw new Problem(place, "This goes by who is asking (`me`), and here that is nobody.");
  if (reads(world, node, k.name).some((r) => r.kind !== k.name && r.kind !== ""))
    throw new Problem(place, `This may only go by what is on each of the ${k.name} itself.`);
  return node;
};
const inFull = (k: CKind, names: ReadonlyArray<string>) => names.filter((name) => k.values[name]);
/** "This is the one the link is for." Never so for a form, which is for none. */
const theOne = (kind: string): Node => ({
  op: "cmp",
  o: "=",
  day: false,
  a: { op: "own", kind, ty: { t: "link", to: kind } },
  b: { op: "me", ty: { t: "link", to: kind } },
  ty: BOOL,
});
const both = (a: Node, b: Node | undefined): Node =>
  b === undefined ? a : { op: "and", a, b, ty: BOOL };
const grant = (
  at: string,
  see: Node,
  show: ReadonlyArray<string>,
  full: ReadonlyArray<string>,
  does: ReadonlyArray<string>,
): CGrant => ({
  at,
  see,
  show: new Set(show),
  full: new Set(full),
  fixed: new Set(),
  do: new Set(does),
});

const seenFrom = new WeakMap<C, C>();
/**
 * The company as people outside it have it: the doors are the only roles. `follows` is left out,
 * since a link names its record outright. Nobody in the company is ever answered from this.
 */
export const asOutside = (c: C): C => {
  const had = seenFrom.get(c);
  if (had) return had;
  const made: C = {
    ...c,
    kinds: named(
      Object.entries(c.kinds).map(([name, k]) => [name, { ...k, follows: [] }] as const),
    ),
    roles: named(Object.entries(c.doors).map(([key, door]) => [key, door.grants] as const)),
    also: named(),
  };
  seenFrom.set(c, made);
  return made;
};
/** The same with one door, for proving things about it alone. */
export const throughDoor = (c: C, key: string): C => {
  const whole = asOutside(c);
  return { ...whole, roles: named([[key, whole.roles[key]!]]) };
};
