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

const seesWords = (c: C, kind: string, grant: CGrant) => {
  const many = manyOf(c.def, kind);
  const test = grant.see === undefined ? undefined : testWords(c.def, grant.see);
  const which =
    grant.see === undefined
      ? `all ${many}`
      : test !== undefined && wordCount(test) <= LONGEST_TEST
        ? `only ${many} where ${test}`
        : `some ${many}, picked by a rule in this Space`;
  const behind = c.kinds[kind]!.follows.map((link) => quoted(fieldWord(c.def, kind, link)));
  return `Sees ${which}${behind.length ? `, and only if they can open its ${listed(behind)}` : ""}.`;
};

/** What a role of one Space sees and may do, a sentence each. Nothing here is written by an agent. */
export function roleSays(c: C, space: string, role: string): ReadonlyArray<string> {
  const { def } = c;
  const out: string[] = [];
  const grants = Object.entries(c.roles[role] ?? {}).filter(
    ([kind]) => c.kinds[kind]?.space === space,
  );
  for (const [kind, grant] of grants) {
    const held = c.kinds[kind]!;
    const many = manyOf(def, kind);
    out.push(seesWords(c, kind, grant));
    const { show } = grant;
    const hidden = show
      ? [...Object.keys(held.fields), ...Object.keys(held.values)].filter((name) => !show.has(name))
      : [];
    if (hidden.length)
      out.push(
        `Doesn't see ${listed(hidden.map((name) => fieldWord(def, kind, name)))} on ${many}.`,
      );
    if (grant.full.size)
      out.push(
        `Sees ${listed([...grant.full].map((name) => fieldWord(def, kind, name)))} on ${many} in full, counting what they can't open.`,
      );
    const own = ["add", "edit", "reverse"].filter((act) => grant.do.has(act));
    const steps = [...grant.do]
      .filter((act) => !own.includes(act))
      .map((act) => quoted(moveWord(def, kind, act)));
    if (own.length) out.push(`Can ${listed(own)} ${many}.`);
    if (steps.length) out.push(`Can use ${listed(steps)} on ${many}.`);
    if (!own.length && !steps.length) out.push(`Can't change ${many}.`);
  }
  return out.length ? out.map(capital) : ["Opens nothing yet."];
}
