import type { C, CGrant, Def, Node } from "../lang.ts";
import { capital, fieldWord, listed, manyOf, moveWord, wordCount } from "./words.ts";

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

/** What someone sees of a kind: all, some by a test, and what they must open first. */
const seesWords = (
  c: C,
  kind: string,
  grant: CGrant,
): { readonly which?: string; readonly behind: string } => {
  const many = manyOf(c.def, kind);
  const test = grant.see === undefined ? undefined : testWords(c.def, grant.see);
  const which =
    test !== undefined && wordCount(test) <= LONGEST_TEST
      ? `only ${many} where ${test}`
      : `some ${many}, picked by a rule in this Space`;
  const behind = c.kinds[kind]!.follows.map((link) => quoted(fieldWord(c.def, kind, link)));
  return {
    ...(grant.see === undefined ? {} : { which }),
    behind: behind.length ? `, only if they can open its ${listed(behind)}` : "",
  };
};

/** What a role of one Space sees and may do, a line for each kind. No agent writes any of it. */
export function roleSays(c: C, space: string, role: string): ReadonlyArray<string> {
  const { def } = c;
  const lines: Array<{ readonly many: string[]; readonly which?: string; readonly rest: string }> =
    [];
  for (const [kind, grant] of Object.entries(c.roles[role] ?? {})) {
    const held = c.kinds[kind];
    if (held?.space !== space) continue;
    const many = manyOf(def, kind);
    const { which, behind } = seesWords(c, kind, grant);
    const own = ["add", "edit", "reverse"].filter((act) => grant.do.has(act));
    const steps = [...grant.do]
      .filter((act) => !own.includes(act))
      .map((act) => quoted(moveWord(def, kind, act)));
    const can = [
      ...(own.length ? [`can ${listed(own)} them`] : []),
      ...(steps.length ? [`can use ${listed(steps)}`] : []),
    ];
    const { show } = grant;
    const hidden = show
      ? [...Object.keys(held.fields), ...Object.keys(held.values)].filter((name) => !show.has(name))
      : [];
    const said = (names: Iterable<string>) =>
      listed([...names].map((name) => fieldWord(def, kind, name)));
    const rest = [
      `${behind}${can.length ? `, and ${listed(can)}` : ", but can't change them"}.`,
      ...(hidden.length ? [`Can't see ${said(hidden)}.`] : []),
      ...(grant.full.size
        ? [`Sees ${said(grant.full)} in full, counting what they can't open.`]
        : []),
    ].join(" ");
    // Kinds seen whole are named together when the rest of what is said of them is the same.
    const same = lines.find((line) => line.which === which && line.rest === rest);
    if (same && which === undefined) same.many.push(many);
    else lines.push(which === undefined ? { many: [many], rest } : { many: [], which, rest });
  }
  return lines.length
    ? lines.map(({ many, which, rest }) => capital(`sees ${which ?? `all ${listed(many)}`}${rest}`))
    : ["Opens nothing yet."];
}
