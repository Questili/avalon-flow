import type { C, CGrant, Def, Node, T } from "../lang.ts";
import { fieldWord, listed, manyOf, moveWord, typeOf, wordCount } from "./words.ts";

const LONGEST_TEST = 24;
const plain = (text: string) => text.replaceAll("_", " ");
/** A Space's own word inside a sentence, marked so "arrive" or "owners only" can't break it. */
const quoted = (word: string) => `“${word}”`;
const either = (words: ReadonlyArray<string>) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

/** What a test looks at, as people call it; undefined when it takes working out. */
const looksAt = (def: Def, node: Node): string | undefined => {
  switch (node.op) {
    case "stage":
      return "stage";
    case "field":
    case "value":
      return quoted(fieldWord(def, node.kind, node.name));
    case "via": {
      const inner = looksAt(def, node.x);
      return inner === undefined ? undefined : `${plain(node.link)}'s ${inner}`;
    }
    default:
      return undefined;
  }
};
const standsFor = (node: Node): string | undefined =>
  node.op === "me"
    ? "them"
    : node.op === "lit" && node.v !== null
      ? plain(String(node.v))
      : undefined;

/** A simple test in words, read of the person who holds the role; undefined when it isn't simple. */
const testWords = (def: Def, node: Node): string | undefined => {
  switch (node.op) {
    case "cmp": {
      const what = looksAt(def, node.a);
      const value = standsFor(node.b);
      if (what === undefined || value === undefined || (node.o !== "=" && node.o !== "!="))
        return undefined;
      return `${what} ${node.o === "=" ? "is" : "isn't"} ${value}`;
    }
    case "in": {
      const what = looksAt(def, node.a);
      return what && `${what} ${node.not ? "isn't" : "is"} ${either(node.of.map(plain))}`;
    }
    case "has": {
      const what = looksAt(def, node.a);
      const value = standsFor(node.b);
      return what && value && `${what} includes ${value}`;
    }
    case "and": {
      // "a and b or c" could be read two ways, so a mix isn't put in words.
      if (node.a.op === "or" || node.b.op === "or") return undefined;
      const [a, b] = [testWords(def, node.a), testWords(def, node.b)];
      return a && b && `${a} and ${b}`;
    }
    case "or": {
      if (node.a.op === "and" || node.b.op === "and") return undefined;
      const [a, b] = [testWords(def, node.a), testWords(def, node.b)];
      return a && b && `${a} or ${b}`;
    }
    default:
      return undefined;
  }
};

const isYesNo = (ty: T | undefined) =>
  ty?.t === "choice" && ty.of.length === 2 && ty.of.includes("yes") && ty.of.includes("no");

/** Which records a test picks, a clause for each thing it asks; undefined when it isn't simple. */
const clauses = (def: Def, node: Node): ReadonlyArray<string> | undefined => {
  if (node.op === "and") {
    const [a, b] = [clauses(def, node.a), clauses(def, node.b)];
    return a && b && [...a, ...b];
  }
  if (node.op === "cmp" && node.b.op === "lit" && isYesNo(node.a.ty)) {
    const is = (node.b.v === "yes") === (node.o === "=");
    const [what, of] =
      node.a.op === "via" ? [looksAt(def, node.a.x), node.a.link] : [looksAt(def, node.a), null];
    if (what === undefined) return undefined;
    return [
      of === null
        ? `that ${is ? "are" : "aren't"} ${what}`
        : `whose ${plain(of)} ${is ? "is" : "isn't"} ${what}`,
    ];
  }
  const test = testWords(def, node);
  return test === undefined ? undefined : [`where ${test}`];
};

/** What someone sees of a kind: which ones, and what they must open first. */
const seesWords = (c: C, kind: string, { see }: CGrant) => {
  const test = see && clauses(c.def, see)?.join(" and ").replaceAll(" and that ", " and ");
  const short = test !== undefined && wordCount(test) <= LONGEST_TEST;
  const behind = c.kinds[kind]!.follows.map((link) => quoted(fieldWord(c.def, kind, link)));
  return {
    before: see === undefined ? "all" : short ? "only" : "some",
    after: [
      see === undefined ? "" : short ? ` ${test}` : ", picked by a rule in this Space",
      behind.length ? `, only if they can open its ${listed(behind)}` : "",
    ].join(""),
  };
};

/** What a role of one Space sees and may do, a line for each kind. No agent writes any of it. */
export function roleSays(c: C, space: string, role: string): ReadonlyArray<string> {
  const { def } = c;
  const lines: Array<{ readonly many: string[]; readonly before: string; readonly rest: string }> =
    [];
  for (const [kind, grant] of Object.entries(c.roles[role] ?? {})) {
    const held = c.kinds[kind];
    if (held?.space !== space) continue;
    const many = manyOf(def, kind);
    const { before, after } = seesWords(c, kind, grant);
    const own = ["add", "edit", "reverse"].filter((act) => grant.do.has(act));
    const steps = [...grant.do]
      .filter((act) => !own.includes(act))
      .map((act) => quoted(moveWord(def, kind, act)));
    const can = [
      ...(own.length ? [`${listed(own)} them`] : []),
      ...(steps.length ? [`use ${listed(steps)}`] : []),
    ];
    const { show } = grant;
    const details = [
      ...Object.keys(held.fields),
      // A yes or no the Space works out for its own rules is no record's detail.
      ...Object.keys(held.values).filter((name) => !isYesNo(typeOf(c, kind, name))),
    ];
    const hidden = show ? details.filter((name) => !show.has(name)) : [];
    const shown = details.filter((name) => !hidden.includes(name));
    const said = (names: Iterable<string>) =>
      listed([...names].map((name) => fieldWord(def, kind, name)));
    const rest = [
      `${after}${can.length ? `, and can ${listed(can)}` : ", but can't change them"}.`,
      ...(hidden.length === 0
        ? []
        : hidden.length > shown.length
          ? [`Of each, sees only ${said(shown) || "that it is there"}.`]
          : [`Can't see ${said(hidden)}.`]),
      ...(grant.full.size
        ? [`Sees ${said(grant.full)} in full, counting what they can't open.`]
        : []),
    ].join(" ");
    // Kinds with the same rights are named together.
    const same = lines.find((line) => line.before === before && line.rest === rest);
    if (same) same.many.push(many);
    else lines.push({ many: [many], before, rest });
  }
  const asked = Object.values(c.kinds).flatMap((kind) =>
    kind.space === space && kind.waits.some((wait) => wait.who === undefined && wait.on === role)
      ? [manyOf(def, kind.name)]
      : [],
  );
  return lines.length
    ? [
        ...lines.map(({ many, before, rest }) => `Sees ${before} ${listed(many)}${rest}`),
        ...(asked.length ? [`Is asked about ${listed(asked)} until someone answers.`] : []),
      ]
    : ["Opens nothing yet."];
}
