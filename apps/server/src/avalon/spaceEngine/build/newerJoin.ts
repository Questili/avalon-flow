import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import {
  type Document,
  isMap,
  isPair,
  isSeq,
  type Pair,
  parseDocument,
  type YAMLMap,
  YAMLSeq,
} from "yaml";

import { yaml } from "../yaml.ts";
import { isTree, patchBody, treeOf } from "./body.ts";

/*
 * A Space's text joined with a newer one of the text it began from. Whatever only one side changed is
 * taken from that side. Where both changed the same part, theirs stays.
 */

type Path = ReadonlyArray<string>;
type Texts = { readonly base: string; readonly mine: string; readonly ready: string };
/** The smallest thing that is taken or left whole: one field, step, rule, list, role's rights on a kind. */
export type Part = { readonly path: Path; readonly now: unknown };
type Story = {
  readonly say: string;
  /** Best first: the next one stands in when the one before it doesn't come out as told. */
  readonly tells: ReadonlyArray<{ readonly from: keyof Texts; readonly at: number }>;
  /** Theirs, or no different in the newer text, so whatever makes it untrue isn't taken. */
  readonly holds: boolean;
  /** Whether the newer text tells it as they do. */
  readonly isReady: boolean;
};
export type Joined = {
  /** What the newer text brings, each of which can be left out. */
  readonly parts: ReadonlyArray<Part>;
  /** Parts both changed, or that can't go because records may be in them. They stay as they are. */
  readonly stays: ReadonlyArray<Path>;
  readonly stories: ReadonlyArray<Story>;
  /** Whether a part of theirs says what the old text did. */
  readonly isLeft: (path: Path) => boolean;
  /** The text with these parts taken, and the story each of `told` picks. */
  readonly write: (taken: ReadonlyArray<Part>, told: ReadonlyArray<Told>) => string;
  /** The newer text with these parts as they were in the old one, to be offered again another time. */
  readonly without: (left: ReadonlyArray<Part>) => string;
};
export type Told = { readonly story: Story; readonly pick: number };

/** What each section holds under a name; those with groups are taken by what is in each group. */
const SECTIONS = new Set(["kinds", "uses", "figures", "roles", "screens", "automations"]);
const HOLDERS = new Set(["kinds", "uses", "roles", "screens"]);
const GROUPS = new Set(["fields", "values", "stages", "moves", "rules"]);
/** Lists that are read as a set of names, so one more or one less is a change of its own. */
const SETS = new Set(
  "show of asks offers clears from do in_full fixed record lead figures buttons holds also".split(
    " ",
  ),
);

export const same = (a: unknown, b: unknown) => Equal.equals(a, b);
/** An empty part may be written as nothing at all. Stories are left alone: there nothing is an answer. */
const filled = (value: unknown): unknown =>
  value === null
    ? {}
    : Array.isArray(value)
      ? value.map(filled)
      : isTree(value)
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, filled(one)]))
        : value;
export const at = (tree: unknown, path: Path): unknown =>
  path.reduce<unknown>(
    (here, key) => (isTree(here) && Object.hasOwn(here, key) ? here[key] : undefined),
    tree,
  );
const keysOf = (...trees: ReadonlyArray<unknown>) => [
  ...new Set(trees.flatMap((tree) => Object.keys(treeOf(tree)))),
];

/** Keeps an owner's own first surviving item at the front when it differs from the base. */
const keepFirst = (
  order: ReadonlyArray<string>,
  base: ReadonlyArray<string>,
  mine: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const first = mine[0];
  if (first === undefined || first === base[0] || !order.includes(first)) return order;
  return [first, ...order.filter((one) => one !== first)];
};

/**
 * The names of `all` in one order: theirs where they moved any, else the newer one's, and each name
 * only the other side has right after the one it follows there.
 */
const inOrder = (
  all: ReadonlyArray<string>,
  { base, mine, ready }: Readonly<Record<keyof Texts, ReadonlyArray<string>>>,
): ReadonlyArray<string> => {
  const both = (some: ReadonlyArray<string>, other: ReadonlyArray<string>) =>
    some.filter((one) => other.includes(one));
  const moved = !same(both(base, mine), both(mine, base));
  const [first, second] = moved ? [mine, ready] : [ready, mine];
  const out = first.filter((one) => all.includes(one));
  for (const [index, name] of second.entries()) {
    if (out.includes(name) || !all.includes(name)) continue;
    const before = second.slice(0, index).findLast((one) => out.includes(one));
    const after = second.slice(index + 1).find((one) => out.includes(one));
    if (before !== undefined) out.splice(out.indexOf(before) + 1, 0, name);
    else out.splice(after === undefined ? out.length : out.indexOf(after), 0, name);
  }
  return out;
};

type Merged = { readonly now: unknown; readonly stays: boolean };
const isText = (value: unknown): value is string | number | boolean =>
  value !== undefined && typeof value !== "object";
const namesIn = (value: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(value) && value.every((one) => typeof one !== "object")
    ? value.map(String)
    : undefined;

function merged(key: string, base: unknown, mine: unknown, ready: unknown): Merged {
  if (same(ready, base) || same(mine, ready)) return { now: mine, stays: false };
  if (same(mine, base)) return { now: ready, stays: false };
  // What they took out stays out, and says nothing: they know.
  if (mine === undefined) return { now: undefined, stays: false };
  const sides = [base, mine, ready];
  // A formula may stand alone or beside its name.
  if (sides.some((one) => isTree(one) && "is" in one) && sides.some(isText)) {
    const lift = (one: unknown) => (isText(one) ? { is: one } : one);
    return merged(key, lift(base), lift(mine), lift(ready));
  }
  // Two things of one name that neither had before are two things: mixed, they would be neither.
  if (isTree(mine) && isTree(ready) && isTree(base)) {
    const was = treeOf(base);
    // A rule's words say what its test asks, so with a test of their own both stay.
    if ("say" in mine && "is" in mine && !same(mine.is, was.is)) return { now: mine, stays: true };
    const all = keysOf(mine, ready).map(
      (one) => [one, merged(one, was[one], mine[one], ready[one])] as const,
    );
    return {
      now: Object.fromEntries(
        all.flatMap(([one, { now }]) => (now === undefined ? [] : [[one, now]])),
      ),
      stays: all.some(([, one]) => one.stays),
    };
  }
  // No list may mean all of them, so one that wasn't there before can't be added to.
  const [had, theirs, news] = [namesIn(base), namesIn(mine), namesIn(ready)];
  if (!SETS.has(key) || had === undefined || theirs === undefined || news === undefined)
    return { now: mine, stays: true };
  const all = [
    ...theirs.filter((one) => news.includes(one) || !had.includes(one)),
    ...news.filter((one) => !had.includes(one) && !theirs.includes(one)),
  ];
  const values = new Map([mine, ready].flat().map((one) => [String(one), one]));
  const ordered = inOrder(all, { base: had, mine: theirs, ready: news });
  const now = key === "of" ? keepFirst(ordered, had, theirs) : ordered;
  return { now: now.map((one) => values.get(one)), stays: false };
}

/** Every named part any of the three has. Where one lacks the whole of something, that whole is the part. */
function pathsOf(sides: ReadonlyArray<unknown>): ReadonlyArray<Path> {
  const under = (path: Path) => keysOf(...sides.map((side) => at(side, path)));
  return keysOf(...sides).flatMap((section): ReadonlyArray<Path> => {
    if (section === "examples" || section === "space") return [];
    if (!SECTIONS.has(section)) return [[section]];
    return under([section]).flatMap((name): ReadonlyArray<Path> => {
      const path = [section, name];
      if (!HOLDERS.has(section) || !sides.every((side) => isTree(at(side, path)))) return [path];
      return under(path).flatMap((key): ReadonlyArray<Path> => {
        const inner = [...path, key];
        if (path[0] !== "kinds" && path[0] !== "uses") return [inner];
        return GROUPS.has(key) ? under(inner).map((one) => [...inner, one]) : [inner];
      });
    });
  });
}

/** A text as its parts are compared. */
export const read = (body: string) => filled(yaml(body));
/**
 * How many parts of a text are different in another, or undefined when that lacks a kind, a step, a
 * move or a field of it and so can't have begun as it.
 */
export const apartFrom = (text: string, tree: unknown): number | undefined => {
  const sides = [read(text), tree];
  const changed = partsApart(sides[0], sides[1]);
  const holds = (path: Path) =>
    path[0] === "kinds"
      ? path.length === 2 || ["fields", "stages", "moves"].includes(path[2]!)
      : path[0] === "uses" && path[2] === "fields";
  return changed.some((path) => holds(path) && at(sides[1], path) === undefined)
    ? undefined
    : changed.length;
};

/** The parts these two say differently. */
export const partsApart = (one: unknown, other: unknown): ReadonlyArray<Path> =>
  pathsOf([one, other]).filter((path) => !same(at(one, path), at(other, path)));

const mentions = (value: unknown, name: string) =>
  new RegExp(`(?<![a-z0-9_])${RegExp.escape(name)}(?![a-z0-9_])`).test(
    JSON.stringify(value ?? null),
  );

/**
 * What the newer text takes away and records may be in: kinds, steps and choices. The check never lets
 * one go, so it stays, and with it every part that would only stop knowing about it.
 */
const heldFast = (base: unknown, mine: unknown, ready: unknown) => {
  const lost: Array<{
    readonly path: Path;
    readonly within: Path;
    readonly name: string;
    readonly isChoice?: true;
  }> = [];
  for (const kind of keysOf(at(base, ["kinds"]))) {
    const path = ["kinds", kind];
    if (at(mine, path) === undefined) continue;
    if (at(ready, path) === undefined) {
      lost.push({ path, within: [], name: kind });
      continue;
    }
    for (const stage of keysOf(at(base, [...path, "stages"])))
      if (
        at(mine, [...path, "stages", stage]) !== undefined &&
        at(ready, [...path, "stages", stage]) === undefined
      )
        lost.push({ path: [...path, "stages", stage], within: path, name: stage });
    for (const field of keysOf(at(base, [...path, "fields"]))) {
      const [had, has, now] = [base, mine, ready].map((side) =>
        namesIn(at(side, [...path, "fields", field, "of"])),
      );
      for (const one of had ?? [])
        if (has?.includes(one) && now?.includes(one) === false)
          lost.push({ path: [...path, "fields", field], within: path, name: one, isChoice: true });
    }
  }
  return lost;
};

const storiesIn = (tree: unknown): ReadonlyMap<string, readonly [number, unknown]> => {
  const all = treeOf(tree).examples;
  const seen = new Map<string, readonly [number, unknown]>();
  for (const [index, one] of (Array.isArray(all) ? all : []).entries()) {
    let say = String(treeOf(one).say);
    while (seen.has(say)) say += " ";
    seen.set(say, [index, one]);
  }
  return seen;
};
const storiesOf = (
  trees: Readonly<Record<keyof Texts, unknown>>,
  /** The old text's own, before its numbers were written their way. */
  numbered: ReturnType<typeof storiesIn>,
): ReadonlyArray<Story> => {
  const [base, mine, ready] = [trees.base, trees.mine, trees.ready].map(storiesIn) as [
    ReturnType<typeof storiesIn>,
    ReturnType<typeof storiesIn>,
    ReturnType<typeof storiesIn>,
  ];
  const all = [...new Set([...mine.keys(), ...ready.keys()])];
  const order = inOrder(all, {
    base: [...base.keys()],
    mine: [...mine.keys()],
    ready: [...ready.keys()],
  });
  return order.flatMap((say): ReadonlyArray<Story> => {
    const [b, m, r] = [base.get(say), mine.get(say), ready.get(say)];
    const theirs = m && { from: "mine" as const, at: m[0] };
    const news = r && { from: "ready" as const, at: r[0] };
    if (theirs === undefined)
      return b === undefined && news ? [{ say, tells: [news], holds: false, isReady: true }] : [];
    const own = m![1];
    // One that only expects the numbers of the old text is no change of theirs.
    const isTheirs = b === undefined || (!same(own, b[1]) && !same(own, numbered.get(say)?.[1]));
    if (news === undefined)
      return isTheirs ? [{ say, tells: [theirs], holds: true, isReady: false }] : [];
    const isReady = same(own, r![1]);
    if (isTheirs || isReady)
      return [{ say, tells: isReady ? [theirs] : [theirs, news], holds: true, isReady }];
    return [{ say, tells: [news, theirs], holds: false, isReady }];
  });
};

const keyOf = (pair: Pair) => String((pair.key as { value?: unknown } | null)?.value ?? pair.key);
const mapAt = (doc: Document, path: Path): YAMLMap | undefined => {
  const found = path.length === 0 ? doc.contents : doc.getIn(path, true);
  return isMap(found) ? found : undefined;
};
const pairAt = (doc: Document, path: Path): Pair | undefined =>
  mapAt(doc, path.slice(0, -1))?.items.find((pair) => keyOf(pair) === path.at(-1));

/** Puts a part where it goes, with the comments it was written with when it comes from a text. */
function put(doc: Document, path: Path, now: unknown, from: Document | undefined) {
  if (now === undefined) {
    if (doc.hasIn(path)) doc.deleteIn(path);
    return;
  }
  const [parent, key] = [path.slice(0, -1), path.at(-1)!];
  if (parent.length > 0 && mapAt(doc, parent) === undefined) doc.setIn(parent, doc.createNode({}));
  const map = mapAt(doc, parent)!;
  const pair = (from && pairAt(from, path)?.clone(doc.schema)) ?? doc.createPair(key, now);
  const index = map.items.findIndex((one) => keyOf(one) === key);
  if (index < 0) map.items.push(pair as (typeof map.items)[number]);
  else map.items[index] = pair as (typeof map.items)[number];
}

/** Each serial field whose number they write their own way: the stories of both texts then follow it. */
const ownNumbers = (base: unknown, mine: unknown, ready: unknown) =>
  keysOf(at(mine, ["kinds"])).flatMap((kind) =>
    keysOf(at(mine, ["kinds", kind, "fields"])).flatMap((field) => {
      const path = ["kinds", kind, "fields", field, "pattern"];
      const [was, own, news] = [base, mine, ready].map((side) => at(side, path));
      return [was, own, news].every((one) => typeof one === "string") && was !== own
        ? [{ path, own, isNews: news !== was && news !== own }]
        : [];
    }),
  );

/** Each text after other work on this host had a turn: a long one takes a moment. */
const eachOf = Effect.fnUntraced(function* <A>(texts: Texts, make: (body: string) => A) {
  const one = (body: string) => Effect.map(Effect.yieldNow, () => make(body));
  return {
    base: yield* one(texts.base),
    mine: yield* one(texts.mine),
    ready: yield* one(texts.ready),
  };
});

export const joinReady = Effect.fn("SpaceNewer.join")(function* (texts: Texts) {
  const written = yield* eachOf(texts, yaml);
  const numbers = ownNumbers(written.base, written.mine, written.ready);
  const set = Object.fromEntries(numbers.map(({ path, own }) => [path.join("."), own]));
  const inTheirs = (body: string) => (numbers.length > 0 ? patchBody(body, { set }).body : body);
  const bodies: Texts = {
    base: inTheirs(texts.base),
    mine: texts.mine,
    ready: inTheirs(texts.ready),
  };
  const trees =
    numbers.length > 0 ? { ...(yield* eachOf(bodies, yaml)), mine: written.mine } : written;
  yield* Effect.yieldNow;
  const [base, mine, ready] = [filled(trees.base), filled(trees.mine), filled(trees.ready)];
  const stories = storiesOf(trees, storiesIn(written.base));

  const lost = heldFast(base, mine, ready);
  const stays: Array<Path> = [
    ...numbers.flatMap(({ path, isNews }) => (isNews ? [path.slice(0, -1)] : [])),
    ...lost.map((one) => one.path),
  ];
  const parts: Array<Part> = [];
  for (const path of pathsOf([base, mine, ready])) {
    const [was, has, wanted] = [base, mine, ready].map((side) => at(side, path));
    const choices = lost.flatMap((one) => (one.isChoice && same(one.path, path) ? [one.name] : []));
    const news =
      choices.length > 0 && isTree(wanted)
        ? { ...wanted, of: [...(namesIn(wanted.of) ?? []), ...choices] }
        : wanted;
    // Which records a role opens and what it shows of them only make sense together.
    const isWhole = path[0] === "roles" && !same(has, was) && !same(news, was) && !same(has, news);
    const found = isWhole
      ? { now: has, stays: has !== undefined }
      : merged(path.at(-1)!, was, has, news);
    if (found.stays) stays.push(path);
    if (same(found.now, has)) continue;
    const keeps = lost.some(
      ({ within, name }) =>
        within.every((one, depth) => path[depth] === one) &&
        mentions({ [path.at(-1)!]: has }, name) &&
        !mentions(found.now === undefined ? undefined : { [path.at(-1)!]: found.now }, name),
    );
    if (!keeps) parts.push({ path, now: found.now });
  }

  const docs = parts.length > 0 ? yield* eachOf(bodies, (body) => parseDocument(body)) : undefined;
  const rewritten = (doc: Document, some: ReadonlyArray<Part>, from: Document, tree: unknown) => {
    for (const { path, now } of some)
      put(doc, path, now, same(now, at(tree, path)) ? from : undefined);
    return doc;
  };
  /** A step's place among the others decides where a record starts, and a field's where it is read. */
  const sorted = (doc: Document) => {
    for (const path of new Set(pathsOf([mine, ready]).map((one) => one.slice(0, -1).join("\0")))) {
      const map = path === "" ? undefined : mapAt(doc, path.split("\0"));
      if (map === undefined) continue;
      const segments = path.split("\0");
      const names = (side: unknown) => keysOf(at(side, segments));
      const baseNames = names(base);
      const own = names(mine);
      const ordered = inOrder(map.items.map(keyOf), {
        base: baseNames,
        mine: own,
        ready: names(ready),
      });
      const order =
        segments.length === 3 && segments[0] === "kinds" && segments[2] === "stages"
          ? keepFirst(ordered, baseNames, own)
          : ordered;
      map.items.sort((a, b) => order.indexOf(keyOf(a)) - order.indexOf(keyOf(b)));
    }
    return doc;
  };
  const isNew = ({ story, pick }: Told) => story.isReady || story.tells[pick]!.from === "ready";
  return {
    parts,
    stays,
    stories,
    isLeft: (path) => same(at(mine, path), at(base, path)),
    write: (taken, told) => {
      const all = docs!;
      const sameFirstStages = Object.keys(treeOf(at(mine, ["kinds"]))).every(
        (kind) =>
          keysOf(at(mine, ["kinds", kind, "stages"]))[0] ===
          keysOf(at(base, ["kinds", kind, "stages"]))[0],
      );
      const isPlain =
        lost.length === 0 &&
        taken.length === parts.length &&
        parts.every(({ path, now }) => same(now, at(ready, path))) &&
        sameFirstStages &&
        same(
          filled({ ...treeOf(mine), examples: null }),
          filled({ ...treeOf(base), examples: null }),
        ) &&
        told.every(isNew) &&
        told.length ===
          ((treeOf(ready).examples as ReadonlyArray<unknown> | undefined) ?? []).length;
      // Nothing in it is theirs, so it is the newer text word for word.
      if (isPlain) return texts.ready;
      const doc = sorted(rewritten(all.mine.clone(), taken, all.ready, ready));
      const nodes = told.flatMap(({ story, pick }) => {
        const { from, at: index } = story.tells[pick]!;
        const some = all[from].get("examples", true);
        const node = isSeq(some) ? some.items[index] : undefined;
        return node !== undefined && !isPair(node) ? [(node as { clone(): unknown }).clone()] : [];
      });
      const seq = new YAMLSeq(doc.schema);
      seq.items.push(...nodes);
      if (nodes.length > 0) doc.set("examples", seq);
      else if (doc.has("examples")) doc.delete("examples");
      return doc.toString({ lineWidth: 0 });
    },
    without: (left) =>
      left.length === 0
        ? texts.ready
        : rewritten(
            parseDocument(texts.ready),
            left.map(({ path }) => ({ path, now: at(base, path) })),
            docs!.base,
            base,
          ).toString({ lineWidth: 0 }),
  } satisfies Joined;
});
