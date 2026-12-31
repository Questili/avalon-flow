import { inside, walk, type C, type CKind, type Node } from "../lang.ts";

/** What an answer of these types says is counted on: an amount, a number or a day. */
const COUNTED = new Set(["num", "money", "date"]);

interface Used {
  /** Read for an amount, a number or a day, or for how often a record comes back. */
  readonly counted: boolean;
  /** The answers a rule or a step names, `null` when it takes whatever the field says. */
  readonly named: ReadonlySet<string | null>;
}
const usesOf = new WeakMap<C, ReadonlyMap<string, Used>>();
const keyOf = (kind: string, field: string) => `${kind}.${field}`;

/**
 * Every field a formula reads on the records it is about, through the values it names, with the
 * answers it is tested for. Which other records a sum takes says nothing of those records' own.
 */
const readsOf = (
  c: C,
  node: Node,
  add: (key: string, answer: string | null) => void,
  seen = new Set<Node>(),
) => {
  if (seen.has(node)) return;
  seen.add(node);
  const each = (some: ReadonlyArray<Node>) => {
    for (const one of some) readsOf(c, one, add, seen);
  };
  const tested = (one: Node, answers: ReadonlyArray<string>) => {
    const field = one.op === "via" ? one.x : one;
    if (field.op !== "field") return false;
    for (const answer of answers) add(keyOf(field.kind, field.name), answer);
    return true;
  };
  switch (node.op) {
    case "field":
      return add(keyOf(node.kind, node.name), null);
    case "value": {
      const value = c.kinds[node.kind]?.values[node.name];
      return value && each([value.node]);
    }
    case "agg":
      return walk(node, (one) => {
        if (one.op === "this") each([one.x]);
      });
    case "blank":
      return node.a.op === "field" ? undefined : each([node.a]);
    case "in":
      return tested(node.a, node.of) ? undefined : each([node.a]);
    case "cmp": {
      const { a, b } = node;
      if (b.op === "lit" && tested(a, [String(b.v)])) return;
      if (a.op === "lit" && tested(b, [String(a.v)])) return;
      return each([a, b]);
    }
    default:
      return each(inside(node));
  }
};

const rulesOf = (kind: CKind): ReadonlyArray<Node | undefined> => [
  ...kind.rules.map((one) => one.node),
  ...Object.values(kind.only).flatMap((some) => some.map((one) => one.node)),
  ...kind.closings.map((one) => one.rule.node),
  ...kind.waits.flatMap((one) => [one.who, one.while]),
  kind.done,
  kind.repeat?.when,
];
const answersOf = (kind: CKind): ReadonlyArray<Node | undefined> => [
  ...Object.values(kind.values).map((one) => one.node),
  ...Object.values(kind.fields).flatMap((one) => [one.start, one.suggest]),
  ...Object.values(kind.sets).flatMap((some) => some.map((one) => one.node)),
  ...Object.values(kind.makes).flatMap((one) => one.with.map(({ node }) => node)),
  ...kind.waits.flatMap((one) => [one.until, one.asked]),
];

const uses = (c: C): ReadonlyMap<string, Used> => {
  const had = usesOf.get(c);
  if (had) return had;
  const counted = new Set<string>();
  const named = new Map<string, Set<string | null>>();
  for (const kind of Object.values(c.kinds)) {
    if (kind.repeat?.every !== undefined) counted.add(keyOf(kind.name, kind.repeat.every));
    for (const node of answersOf(kind))
      if (node && COUNTED.has(node.ty.t)) readsOf(c, node, (key) => counted.add(key));
    for (const node of rulesOf(kind))
      if (node)
        readsOf(c, node, (key, answer) =>
          named.set(key, (named.get(key) ?? new Set()).add(answer)),
        );
  }
  const made = new Map(
    [...counted, ...named.keys()].map((key) => [
      key,
      { counted: counted.has(key), named: named.get(key) ?? new Set<string | null>() },
    ]),
  );
  usesOf.set(c, made);
  return made;
};

/**
 * What a new record of this kind starts with in a field, when somebody can do without reading it: a
 * set word or choice. An amount, a number, a day, a person or a record always matters, and so does
 * an answer the Space works out one of those from or names in a rule. A "no" that only a rule names
 * is the absence of something.
 */
export const presetOf = (c: C, kind: CKind, name: string): string | undefined => {
  const field = kind.fields[name];
  if (field?.start?.op !== "lit" || (field.ty.t !== "choice" && field.ty.t !== "text")) return;
  const preset = String(field.start.v);
  if (preset === "") return;
  const used = uses(c).get(keyOf(kind.name, name));
  if (used?.counted || used?.named.has(null)) return;
  return preset === "no" || !used?.named.has(preset) ? preset : undefined;
};
