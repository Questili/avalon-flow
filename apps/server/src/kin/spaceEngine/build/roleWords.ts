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

type Phrase = { readonly flag: boolean; readonly text: string };

/** What a yes-or-no test asks: the thing marked, whose it is, and whether it has to be. */
const flagOf = (def: Def, node: Node): Phrase | undefined => {
  if (node.op !== "cmp" || node.b.op !== "lit" || (node.o !== "=" && node.o !== "!="))
    return undefined;
  const yes = node.b.v === "yes" ? true : node.b.v === "no" ? false : undefined;
  if (yes === undefined) return undefined;
  const marked = yes === (node.o === "=");
  const links: string[] = [];
  let at = node.a;
  while (at.op === "via") {
    links.push(plain(at.link));
    at = at.x;
  }
  if (at.op !== "field" && at.op !== "value") return undefined;
  const word = quoted(fieldWord(def, at.kind, at.name));
  return links.length === 0
    ? { flag: true, text: `${marked ? "" : "not "}marked ${word}` }
    : { flag: true, text: `whose ${links.join("'s ")} ${marked ? "is" : "isn't"} marked ${word}` };
};

/** The tests one word joins, each in words of its own; undefined when one of them isn't simple. */
const phrasesOf = (
  def: Def,
  node: Node,
  joined: "and" | "or",
): ReadonlyArray<Phrase> | undefined => {
  if (node.op === joined) {
    const [a, b] = [phrasesOf(def, node.a, joined), phrasesOf(def, node.b, joined)];
    return a && b && [...a, ...b];
  }
  const flag = flagOf(def, node);
  if (flag) return [flag];
  const text = testWords(def, node);
  return text === undefined ? undefined : [{ flag: false, text }];
};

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
    default:
      return undefined;
  }
};

/**
 * A simple test after the word for the records, read of the person who holds the role. "a and b or
 * c" could be read two ways, so a mix isn't put in words.
 */
const whichWords = (def: Def, node: Node): string | undefined => {
  const joined = node.op === "or" ? "or" : "and";
  const all = phrasesOf(def, node, joined);
  if (all === undefined) return undefined;
  const flags = [...new Set(all.filter((one) => one.flag).map((one) => one.text))];
  const rest = all.filter((one) => !one.flag).map((one) => one.text);
  return [...flags, ...(rest.length ? [`where ${rest.join(` ${joined} `)}`] : [])].join(
    ` ${joined} `,
  );
};

/** Past this many a list of details stops being read, so it names a few and counts the rest. */
const NAMED = 5;
const shownWords = (words: ReadonlyArray<string>, shown: ReadonlyArray<string>, many: string) => {
  if (words.length <= NAMED) return `Doesn't see ${listed(words)} on ${many}.`;
  if (shown.length > 0 && shown.length <= NAMED) return `On ${many}, sees only ${listed(shown)}.`;
  const named = words.slice(0, NAMED - 1);
  return `Doesn't see ${listed([...named, `${words.length - named.length} more details`])} on ${many}.`;
};

const seesWords = (c: C, kind: string, grant: CGrant) => {
  const many = manyOf(c.def, kind);
  const test = grant.see === undefined ? undefined : whichWords(c.def, grant.see);
  const which =
    grant.see === undefined
      ? `all ${many}`
      : test !== undefined && wordCount(test) <= LONGEST_TEST
        ? `only ${many} ${test}`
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
    const { yes: seen = [], no: hidden = [] } = Object.groupBy(
      [...Object.keys(held.fields), ...Object.keys(held.values)],
      (name) => (!show || show.has(name) ? "yes" : "no"),
    );
    const words = (names: ReadonlyArray<string>) => names.map((name) => fieldWord(def, kind, name));
    if (hidden.length) out.push(shownWords(words(hidden), words(seen), many));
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
