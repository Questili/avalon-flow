import { AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Schema from "effect/Schema";

import { print } from "../formula.ts";
import type { C, Node, T } from "../lang.ts";
import { either, fieldWord, manyOf, oneOf } from "./words.ts";

// A role's test, said of the person who holds it. Only what the rule itself says is ever used.

const spaced = (text: string) => text.replaceAll("_", " ");
/** A Space's own word inside a sentence, marked so "arrive" or "owners only" can't break it. */
const quoted = (word: string) => `“${word}”`;
/** One plain word needs no marks where it can only be a name: "marked private", "as lead". */
const named = (word: string) => (/^[a-z]+$/.test(word) ? word : quoted(word));
/** Phrases with commas of their own, kept apart. */
export const orElse = (all: ReadonlyArray<string>) =>
  all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")}, or ${all.at(-1)}`;
export const isYesNo = (ty: T | undefined) =>
  ty?.t === "choice" && ty.of.length === 2 && ty.of.includes("yes") && ty.of.includes("no");

/** How it is said of the records themselves, "marked “private”", and of one they link to, "is marked “private”". */
type Said = { readonly of: string; readonly has: string };
type Link = { readonly kind: string; readonly name: string };
/** One thing a rule asks. `path` is the links from the record to where it is asked. */
type Asked = { readonly path: ReadonlyArray<Link>; readonly key: string } & (
  | { readonly t: "mine"; readonly field: string; readonly many: boolean }
  | { readonly t: "said"; readonly yes: Said; readonly no: Said }
  /** Stands alone whatever the path: "where “type” is promise". */
  | { readonly t: "where"; readonly what: string; readonly yes: string; readonly no: string }
);
type Test =
  | { readonly t: "always" | "never" }
  | { readonly t: "one"; readonly is: boolean; readonly one: Asked }
  | { readonly t: "and" | "or"; readonly of: ReadonlyArray<Test> };

const ALWAYS: Test = { t: "always" };
const NEVER: Test = { t: "never" };
const keyOf = (test: Test): string =>
  test.t === "one"
    ? `${test.is ? "" : "not "}${test.one.path.map((link) => link.name).join(".")}|${test.one.key}`
    : test.t === "and" || test.t === "or"
      ? `${test.t}(${test.of.map(keyOf).toSorted().join(";")})`
      : test.t;
/** The same kind joined flat, each thing once. */
const joined = (t: "and" | "or", of: ReadonlyArray<Test>): Test => {
  const [none, all] = t === "and" ? [NEVER, ALWAYS] : [ALWAYS, NEVER];
  const flat = of.flatMap((one) => (one.t === t ? one.of : [one]));
  if (flat.some((one) => one.t === none.t)) return none;
  const kept = [
    ...new Map(flat.flatMap((one) => (one.t === all.t ? [] : [[keyOf(one), one]]))).values(),
  ];
  return kept.length === 0 ? all : kept.length === 1 ? kept[0]! : { t, of: kept };
};
const not = (test: Test): Test => {
  switch (test.t) {
    case "always":
      return NEVER;
    case "never":
      return ALWAYS;
    case "one":
      return { ...test, is: !test.is };
    default:
      return joined(test.t === "and" ? "or" : "and", test.of.map(not));
  }
};

const FILLED = "filled ";
export const NAMES_THEM = "that name them";
const wayKey = (path: ReadonlyArray<Link>, more?: string) =>
  `/${[...path.map((link) => link.name), ...(more === undefined ? [] : [more])].join(".")}`;

/** Can't be said: thrown inside this file only, and caught at its door. */
class Unsaid extends Schema.TaggedError<Unsaid>()("SpaceRoleWords.Unsaid", {}) {}
const isUnsaid = Schema.is(Unsaid);
const unsaid = (): never => {
  throw new Unsaid({});
};

const dayWords = (node: Node): string | undefined => {
  if (node.op === "today" || node.op === "now") return "today";
  if (node.op !== "bin" || node.a.op !== "today" || node.b.op !== "lit") return undefined;
  const days = `${node.b.v} ${node.b.v === 1 ? "day" : "days"}`;
  return node.o === "+" ? `${days} from today` : node.o === "-" ? `${days} ago` : undefined;
};
const DAYS_BY = {
  "<": ["before", "on or after"],
  "<=": ["on or before", "after"],
  ">": ["after", "on or before"],
  ">=": ["on or after", "before"],
} as const;
const MORE_BY = {
  "<": ["less than", "at least"],
  "<=": ["at most", "more than"],
  ">": ["more than", "at most"],
  ">=": ["at least", "less than"],
} as const;

type Place = { readonly kind: string; readonly path: ReadonlyArray<Link> };
const LONGEST_WAY = 4;

const reader = (c: C) => {
  const { def } = c;
  const label = (kind: string, name: string) => fieldWord(def, kind, name);

  /** Follows links to what a test looks at. */
  const at = (node: Node, { kind, path }: Place): { node: Node; place: Place } =>
    node.op === "via"
      ? path.length >= LONGEST_WAY
        ? unsaid()
        : at(node.x, { kind: node.to, path: [...path, { kind, name: node.link }] })
      : { node, place: { kind, path } };

  /** A formula that answers yes or no, as what it asks. */
  const answers = (node: Node, place: Place, want: string): Test => {
    if (node.op === "lit") return node.v === want ? ALWAYS : NEVER;
    if (node.op === "if") {
      const asks = read(node.c, place);
      const [first, then] = [answers(node.a, place, want), answers(node.b, place, want)];
      return joined("or", [
        tidy(joined("and", [asks, first])),
        // After "or", saying that the first wasn't so adds nothing.
        tidy(first.t === "always" ? then : joined("and", [not(asks), then])),
      ]);
    }
    return is(node, want, place);
  };
  /** Something is this word. A yes or no the Space works out is asked again from what it stands on. */
  const is = (node: Node, value: string, place: Place): Test => {
    const found = at(node, place);
    const { kind, path } = found.place;
    const seen = found.node;
    if (seen.op === "stage") {
      const word = quoted(spaced(value));
      return said(
        path,
        `stage=${value}`,
        [`at ${word}`, `is at ${word}`],
        [`not at ${word}`, `isn't at ${word}`],
      );
    }
    if (seen.op !== "field" && seen.op !== "value") return unsaid();
    const own = quoted(label(kind, seen.name));
    if (isYesNo(seen.ty)) {
      const held = seen.op === "value" ? c.kinds[kind]!.values[seen.name] : undefined;
      if (held !== undefined)
        try {
          // "No" is said as the opposite of "yes", which is how the Space wrote it.
          const yes = answers(held.node, found.place, "yes");
          return value === "yes" ? yes : not(yes);
        } catch (error) {
          if (!isUnsaid(error)) throw error;
        }
      const mark = named(label(kind, seen.name));
      const test = said(
        path,
        `marked ${seen.name}`,
        [`marked ${mark}`, `is marked ${mark}`],
        [`not marked ${mark}`, `isn't marked ${mark}`],
      );
      return value === "yes" ? test : not(test);
    }
    return where(
      path,
      `${seen.name}=${value}`,
      own,
      `is ${spaced(value)}`,
      `isn't ${spaced(value)}`,
    );
  };
  const said = (
    path: ReadonlyArray<Link>,
    key: string,
    yes: readonly [string, string],
    no: readonly [string, string],
  ): Test => ({
    t: "one",
    is: true,
    one: {
      t: "said",
      path,
      key,
      yes: { of: yes[0], has: yes[1] },
      no: { of: no[0], has: no[1] },
    },
  });
  const where = (
    path: ReadonlyArray<Link>,
    key: string,
    what: string,
    yes: string,
    no: string,
  ): Test => ({ t: "one", is: true, one: { t: "where", path, key, what, yes, no } });
  const mine = (node: Node, place: Place): Test => {
    const found = at(node, place);
    const { kind, path } = found.place;
    if (found.node.op === "fact" && found.node.name === "added_by")
      return said(
        path,
        "added",
        ["that they added", "is one they added"],
        ["that they didn't add", "isn't one they added"],
      );
    if (found.node.op === "value") {
      // A person the Space works out, such as whoever looks after what this belongs to.
      const under = c.kinds[kind]!.values[found.node.name]!.node;
      if (under.op === "via" || under.op === "field") return mine(under, found.place);
    }
    if (found.node.op !== "field" && found.node.op !== "value") return unsaid();
    const field = label(kind, found.node.name);
    const many = found.node.ty.t === "people";
    return { t: "one", is: true, one: { t: "mine", path, key: `me ${field}`, field, many } };
  };

  const compared = (node: Extract<Node, { op: "cmp" }>, place: Place): Test => {
    const { a, b, o } = node;
    if (a.op === "me") return b.op === "me" ? unsaid() : compared({ ...node, a: b, b: a }, place);
    const equal = o === "=" || o === "!=";
    const turned = (test: Test) => (o === "!=" ? not(test) : test);
    if (b.op === "me") return equal ? turned(mine(a, place)) : unsaid();
    if (a.op === "agg") return counted(a, node, place);
    if (b.op === "lit" && equal && typeof b.v === "string" && a.ty.t !== "date")
      return turned(is(a, b.v, place));
    const found = at(a, place);
    if (found.node.op !== "field" && found.node.op !== "value" && found.node.op !== "fact")
      return unsaid();
    const { path } = found.place;
    const own = quoted(
      found.node.op === "fact" ? spaced(found.node.name) : label(found.place.kind, found.node.name),
    );
    const key = print(node);
    const day = dayWords(b);
    if (day !== undefined)
      return equal
        ? turned(where(path, key, own, `is ${day}`, `isn't ${day}`))
        : where(path, key, own, `is ${DAYS_BY[o][0]} ${day}`, `is ${DAYS_BY[o][1]} ${day}`);
    if (b.op === "lit" && typeof b.v === "number") {
      const n = b.v.toLocaleString(AVALON_TEXT_LOCALE);
      return equal
        ? turned(where(path, key, own, `is ${n}`, `isn't ${n}`))
        : where(path, key, own, `is ${MORE_BY[o][0]} ${n}`, `is ${MORE_BY[o][1]} ${n}`);
    }
    const other = at(b, place);
    if (
      equal &&
      other.place.path.length === 0 &&
      (other.node.op === "field" || other.node.op === "value")
    ) {
      const same = quoted(label(other.place.kind, other.node.name));
      return turned(where(path, key, own, `is the same as ${same}`, `isn't the same as ${same}`));
    }
    return unsaid();
  };
  /** Whether there is any record below that passes a test: "with a task that has them in …". */
  const counted = (
    agg: Extract<Node, { op: "agg" }>,
    { o, b }: Extract<Node, { op: "cmp" }>,
    { path }: Place,
  ): Test => {
    if (agg.fn !== "count" || agg.on || agg.each || agg.by || !agg.link || b.op !== "lit")
      return unsaid();
    const some = (b.v === 0 && (o === ">" || o === "!=")) || (b.v === 1 && o === ">=");
    if (!some && !(b.v === 0 && o === "=")) return unsaid();
    const test = agg.where ? phrase(read(agg.where, { kind: agg.kind, path: [] })) : "";
    const one = oneOf(def, agg.kind);
    const any = `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}${test ? ` ${test}` : ""}`;
    const none = `no ${manyOf(def, agg.kind)}${test ? ` ${test}` : ""}`;
    const found = said(
      path,
      print(agg),
      [`that have ${any}`, `has ${any}`],
      [`that have ${none}`, `has ${none}`],
    );
    return some ? found : not(found);
  };

  function read(node: Node, place: Place): Test {
    switch (node.op) {
      case "and":
      case "or":
        return joined(node.op, [read(node.a, place), read(node.b, place)]);
      case "not":
        return not(read(node.a, place));
      case "cmp":
        return compared(node, place);
      case "in": {
        const found = joined(
          "or",
          node.of.map((one) => is(node.a, one, place)),
        );
        return node.not ? not(found) : found;
      }
      case "has":
        return node.b.op === "me" ? mine(node.a, place) : unsaid();
      case "blank": {
        const found = at(node.a, place);
        if (found.node.op !== "field" && found.node.op !== "value") return unsaid();
        const own = quoted(label(found.place.kind, found.node.name));
        return not(
          said(
            found.place.path,
            `${FILLED}${found.node.name}`,
            [`with ${own} filled in`, `has ${own} filled in`],
            [`with no ${own}`, `has no ${own}`],
          ),
        );
      }
      default:
        return unsaid();
    }
  }

  const wayOf = (path: ReadonlyArray<Link>) =>
    path.map((link, at) => {
      const word = fieldWord(def, link.kind, link.name);
      return at < path.length - 1 ? `${named(word)}'s` : named(word);
    });

  type Mine = Extract<Asked, { t: "mine" }>;
  /** Being named in a record: "asked or given by them", "where they are the lead or one of the people". */
  const theirs = (all: ReadonlyArray<Mine>): ReadonlyArray<{ yes: Said; no: Said }> => {
    const towards = (one: Mine) => /^(?:(.+) )?(by|to|with|for)$/.exec(one.field);
    const ends = Map.groupBy(
      all.filter((one) => towards(one) !== null),
      (one) => towards(one)![2]!,
    );
    const held = all.filter((one) => towards(one) === null);
    const who = held.some((one) => /^whom?$/.test(one.field));
    const as = either(held.map((one) => `${one.many ? "one of the" : "the"} ${named(one.field)}`));
    return [
      ...[...ends].map(([end, same]) => {
        const words = `${either(same.flatMap((one) => towards(one)![1] ?? []))} ${end} them`.trim();
        return {
          yes: { of: words, has: `is ${words}` },
          no: { of: `not ${words}`, has: `isn't ${words}` },
        };
      }),
      ...(held.length === 0
        ? []
        : [
            {
              yes: who
                ? { of: NAMES_THEM, has: "names them" }
                : { of: `where they are ${as}`, has: `has them as ${as}` },
              no: who
                ? { of: "that don't name them", has: "doesn't name them" }
                : { of: `where they aren't ${as}`, has: `doesn't have them as ${as}` },
            },
          ]),
    ];
  };

  type Piece =
    | { readonly path: ReadonlyArray<Link>; readonly said: Said }
    | { readonly alone: string };
  const pieceOf = (test: Test): Piece => {
    if (test.t !== "one") return { alone: phrase(test) };
    const { one } = test;
    if (one.t === "where") {
      const owned = one.path.length ? `its ${wayOf(one.path).join(" ")}'s ${one.what}` : one.what;
      return { alone: `where ${owned} ${test.is ? one.yes : one.no}` };
    }
    if (one.t === "said") return { path: one.path, said: test.is ? one.yes : one.no };
    const [words] = theirs([one]);
    return { path: one.path, said: test.is ? words!.yes : words!.no };
  };
  /** Being named in the same record is said once: "where they are the lead or one of the people". */
  const gathered = (tests: ReadonlyArray<Test>): ReadonlyArray<Test> => {
    const out: Array<Test> = [];
    const mines = Map.groupBy(tests, (test) =>
      test.t === "one" && test.is && test.one.t === "mine" ? wayKey(test.one.path) : "",
    );
    for (const [way, same] of mines) {
      const all = same.flatMap((test) =>
        test.t === "one" && test.one.t === "mine" ? [test.one] : [],
      );
      if (way === "" || same.length === 1) out.push(...same);
      else
        for (const { yes, no } of theirs(all))
          out.push({
            t: "one",
            is: true,
            one: { t: "said", path: all[0]!.path, key: `me ${yes.of}`, yes, no },
          });
    }
    // Their own first, then what a record says itself, then what it links to.
    return out.toSorted((a, b) => rank(a) - rank(b));
  };
  const rank = (test: Test) =>
    test.t !== "one" ? 9 : test.one.path.length * 2 + (test.one.key.startsWith("me ") ? 0 : 1);

  const alternatives = (tests: ReadonlyArray<Test>) => orElse(partsOf(tests));
  /** Several words one field may be are said once: "where “tracks” is tasks done or new clients". */
  const oneOfThem = (tests: ReadonlyArray<Test>): ReadonlyArray<Test> => {
    const some = Map.groupBy(tests, (test) =>
      test.t === "one" && test.is && test.one.t === "where" && test.one.yes.startsWith("is ")
        ? `${wayKey(test.one.path)} ${test.one.what}`
        : "",
    );
    return [...some].flatMap(([what, same]) => {
      const [first] = same;
      if (what === "" || first?.t !== "one" || first.one.t !== "where") return same;
      const words = same.flatMap((test) =>
        test.t === "one" && test.one.t === "where" ? [test.one.yes.slice("is ".length)] : [],
      );
      return [{ ...first, one: { ...first.one, yes: `is ${either(words)}` } }];
    });
  };
  const partsOf = (tests: ReadonlyArray<Test>): ReadonlyArray<string> => {
    const pieces = oneOfThem(gathered(tests)).map(pieceOf);
    const own = pieces.flatMap((one) => ("alone" in one || one.path.length ? [] : [one.said]));
    const alone = pieces.flatMap((one) => ("alone" in one ? [one.alone] : []));
    const linked = Map.groupBy(
      pieces.flatMap((one) => ("alone" in one || !one.path.length ? [] : [one])),
      (one) => wayKey(one.path),
    );
    // Links that say the same are named together: "whose client or project is marked …".
    const verbs = Map.groupBy(
      [...linked.values()].map((same) => ({
        way: wayOf(same[0]!.path),
        verb: orShort(same.map((one) => one.said.has)),
      })),
      (one) => one.verb,
    );
    return [
      ...own.map((one) => one.of),
      ...[...verbs].map(([verb, all]) => {
        const said = own.some((one) => `is ${one.of}` === verb);
        return `whose ${waysWords(all.map((one) => one.way))} ${said ? "is" : verb}`;
      }),
      ...alone,
    ];
  };
  /** "client or project"; and "invoice, or its client or project," once all start the same. */
  const waysWords = (all: ReadonlyArray<ReadonlyArray<string>>) => {
    const plain = (way: ReadonlyArray<string>) => way.join(" ");
    const [first, ...rest] = all.toSorted((a, b) => a.length - b.length);
    const starts = (way: ReadonlyArray<string>) =>
      first!.every((word, at) => (way[at] ?? "").replace(/'s$/, "") === word.replace(/'s$/, ""));
    if (rest.length === 0 || !rest.every(starts)) return either(all.map(plain));
    return `${plain(first!)}, or its ${either(rest.map((way) => plain(way.slice(first!.length))))},`;
  };
  const orShort = (verbs: ReadonlyArray<string>) =>
    verbs.join(verbs.some((one) => one.includes(" or ")) ? ", or " : " or ");

  /**
   * What a rule keeps back, short enough to say: "any marked private, and some linked to something
   * marked “owners only”". Undefined when it goes by anything but marks.
   */
  const glance = (away: Test): string | undefined => {
    const all = away.t === "or" ? away.of : [away];
    const own = all.filter((one) => one.t === "one" && one.one.path.length === 0);
    const beyond = all.filter((one) => !own.includes(one));
    const marks = (test: Test): ReadonlyArray<string> =>
      test.t === "one"
        ? test.is && test.one.t === "said" && test.one.key.startsWith("marked ")
          ? [test.one.yes.of]
          : []
        : test.t === "and" || test.t === "or"
          ? test.of.flatMap(marks)
          : [];
    if (beyond.length === 0 || beyond.some((one) => marks(one).length === 0)) return undefined;
    // One that asks something else besides the mark keeps back only some of what is linked so.
    const always = beyond.every((one) => one.t === "one" && one.is);
    const linked = [...new Set(beyond.flatMap(marks))];
    const mine = own.flatMap(marks);
    const same = linked.length === 1 && mine.includes(linked[0]!);
    const to = `linked to something ${same ? "that is" : either(linked)}`;
    if (own.length === 0) return `${always ? "any" : "some"} ${to}`;
    return `any ${alternatives(own)}${always ? " or" : ", and some"} ${to}`;
  };

  /** The same in a few words each: "that name them", "whose project they are part of". */
  const briefly = (all: ReadonlyArray<Test>): ReadonlyArray<string> => {
    const both = all.flatMap((test) => {
      if (test.t !== "and") return [];
      const parts = test.of.map((one) => briefly(one.t === "or" ? one.of : [one]));
      // "A, and A or B" is only A.
      const needed = parts.filter(
        (some) =>
          some.length < 2 || !parts.some((one) => one.length === 1 && some.includes(one[0]!)),
      );
      return [[...new Set(needed.map(orElse))].join(" and ")];
    });
    const tests = all.filter((test) => test.t !== "and");
    const theirs = tests.flatMap((test) =>
      test.t === "one" && test.is && test.one.t === "mine" ? [test.one.path] : [],
    );
    const ways = new Map(theirs.filter((path) => path.length).map((path) => [wayKey(path), path]));
    const rest = tests.filter(
      (test) =>
        // Having work in what they are part of is being part of it.
        test.t !== "one" ||
        !test.is ||
        (test.one.t !== "mine" && !(test.one.path.length && ways.has(wayKey(test.one.path)))),
    );
    return [
      ...new Set([
        ...(theirs.some((path) => path.length === 0) ? [NAMES_THEM] : []),
        ...(ways.size
          ? [
              `whose ${either([...ways.values()].map((way) => wayOf(way).join(" ")))} they are part of`,
            ]
          : []),
        ...(rest.length ? partsOf(rest) : []),
        ...both,
      ]),
    ];
  };
  /** What is kept back by its own marks, and whether anything else is too. */
  const keptBack = (away: Test) => {
    const all = away.t === "or" ? away.of : [away];
    const marks = all.flatMap((one) =>
      one.t === "one" && one.is && one.one.t === "said" && !one.one.path.length
        ? [one.one.yes.of]
        : [],
    );
    return { marks, more: marks.length < all.length };
  };

  /** A test as words after "those": "where they are the owner, marked “shared”, or whose client is …". */
  function phrase(test: Test): string {
    if (test.t === "one") return alternatives([test]);
    if (test.t !== "and" && test.t !== "or") return test.t === "always" ? "" : unsaid();
    if (test.t === "or") {
      const steps = test.of.map(atStage);
      if (steps.every((one) => one !== undefined))
        return either(steps).replaceAll(" or at ", " or ").replaceAll(", at ", ", ");
      return alternatives(test.of);
    }
    const [ors, ones] = [
      test.of.filter((one) => one.t === "or"),
      test.of.filter((one) => one.t !== "or"),
    ];
    return [
      ...gathered(ones).map((one) => phrase(one)),
      ...ors.map((one) =>
        one.t === "or" && partsOf(one.of).length > 1 ? `either ${phrase(one)}` : phrase(one),
      ),
    ].join(" and ");
  }
  const atStage = (test: Test) =>
    test.t === "one" && test.is && !test.one.path.length && test.one.key.startsWith("stage=")
      ? phrase(test)
      : undefined;
  return { read, phrase, glance, briefly, keptBack };
};

/** A link that leads to something it asks of is filled in, so saying that too adds nothing. */
const tidy = (test: Test): Test => {
  if (test.t !== "and" && test.t !== "or") return test;
  const of = test.of.map(tidy);
  if (test.t === "or") return joined("or", of);
  const ways = of.flatMap(waysIn);
  return joined(
    "and",
    of.filter((one) => {
      if (one.t !== "one" || !one.is || !one.one.key.startsWith(FILLED)) return true;
      const way = wayKey(one.one.path, one.one.key.slice(FILLED.length));
      return !ways.some((other) => other === way || other.startsWith(`${way}.`));
    }),
  );
};
/** Every link something is asked through and said to be so. */
const waysIn = (test: Test): ReadonlyArray<string> =>
  test.t === "one"
    ? test.is && test.one.path.length
      ? [wayKey(test.one.path)]
      : []
    : test.t === "and" || test.t === "or"
      ? test.of.flatMap(waysIn)
      : [];

/** One set of records a role opens, and what of it stays closed. */
export type Which = {
  /** Empty when it is all of them but the ones kept back. */
  readonly those: string;
  readonly also: ReadonlyArray<string>;
  readonly except?: string | undefined;
  /** What is kept back in a few words, when saying it whole takes too many. */
  readonly glance?: string | undefined;
  /** The two together, to tell whether another role's records are among these. */
  readonly ways: ReadonlyArray<ReadonlySet<string>>;
  readonly labels: ReadonlyArray<string>;
  /** The same in fewer words, for a glance: which records, and what is kept back. */
  readonly brief: ReadonlyArray<string>;
  readonly kept?: { readonly marks: ReadonlyArray<string>; readonly more: boolean } | undefined;
};
/**
 * Whether a part of a rule is easier said by what it takes away: "except any marked private". A
 * choice of several is, when at least half of it is.
 */
const takesAway = (test: Test): boolean =>
  test.t === "one"
    ? !test.is
    : test.t === "and"
      ? test.of.every(takesAway)
      : test.t === "or" && test.of.filter(takesAway).length * 2 >= test.of.length;

const MOST_WAYS = 64;
const waysOf = (test: Test): ReadonlyArray<ReadonlySet<string>> => {
  if (test.t === "always") return [new Set()];
  if (test.t === "or") return test.of.flatMap(waysOf);
  if (test.t !== "and") return [new Set([keyOf(test)])];
  return test.of.reduce<ReadonlyArray<ReadonlySet<string>>>(
    (some, one) => {
      const more = one.t === "or" && !takesAway(one) ? waysOf(one) : [new Set([keyOf(one)])];
      if (some.length * more.length > MOST_WAYS) return some;
      return some.flatMap((a) => more.map((b) => new Set([...a, ...b])));
    },
    [new Set()],
  );
};

/**
 * Which records a rule opens to the person it is read of, in the fewest groups. Undefined only when
 * the rule compares things no short sentence can.
 */
export const whichOf = (c: C, kind: string, see: Node): ReadonlyArray<Which> | undefined => {
  const { read, phrase, glance, briefly, keptBack } = reader(c);
  try {
    const test = tidyExcept(read(see, { kind, path: [] }));
    const groups = new Map<string, { away: Test | undefined; of: Array<Test> }>();
    for (const one of test.t === "or" ? test.of : [test]) {
      const parts = one.t === "and" ? one.of : [one];
      const away = parts.filter(takesAway);
      const rest = parts.filter((part) => !takesAway(part));
      const except = away.length > 0 ? not(joined("and", away)) : undefined;
      const key = except === undefined ? "" : keyOf(except);
      const had = groups.get(key) ?? { away: except, of: [] };
      had.of.push(joined("and", rest));
      groups.set(key, had);
    }
    return [...groups.values()].map(({ away, of }) => {
      const main = joined("or", of);
      const all = main.t === "or" ? main.of : [main];
      const twofold = all.length > 1 ? all.filter((one) => one.t === "and") : [];
      const simple = all.filter((one) => !twofold.includes(one));
      return {
        // One that asks two things at once is a sentence of its own.
        those: phrase(joined("or", simple)),
        also: twofold.map(phrase),
        ...(away === undefined
          ? {}
          : {
              except: phrase(tidy(away)),
              glance: glance(tidy(away)),
              kept: keptBack(tidy(away)),
            }),
        brief: briefly(all),
        ways: waysOf(away === undefined ? main : joined("and", [main, not(away)])),
        labels: all.map(phrase),
      };
    });
  } catch (error) {
    if (isUnsaid(error)) return undefined;
    throw error;
  }
};
const tidyExcept = (test: Test): Test => {
  if (test.t !== "and" && test.t !== "or") return test;
  // A part that only takes away is tidied as what it takes away.
  const of = test.of.map((one) => (takesAway(one) ? not(tidy(not(one))) : tidyExcept(one)));
  return test.t === "and" ? tidy({ t: "and", of }) : joined("or", of);
};
/** Whether everything the second opens the first opens too, by the rules' own parts. */
export const covers = (a: ReadonlyArray<Which>, b: ReadonlyArray<Which>): boolean =>
  b.every((one) =>
    one.ways.every((way) =>
      a.some((other) => other.ways.some((wide) => [...wide].every((key) => way.has(key)))),
    ),
  );
