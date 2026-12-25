// When a condition holds, as plain tests a database can answer from a column or an index.
import { placesOf, type Node, type T } from "./lang.ts";

type Cmp = Extract<Node, { op: "cmp" }>;
type Value = Extract<Node, { op: "value" }>;
/**
 * What has to hold for a formula to be true: a test, all of some, or any of some. A blank is not
 * true, so this only stands where false and blank mean the same: a filter, or whether a record shows.
 */
export type Truth =
  | { readonly t: "test"; readonly node: Node; readonly key: string }
  | { readonly t: "all" | "any"; readonly of: ReadonlyArray<Truth>; readonly key: string };

/** The formula behind a value read here, or nothing when it has to be read as a value. */
export type Inline = (value: Value) => Node | undefined;

const YES: Truth = { t: "all", of: [], key: "yes" };
const NO: Truth = { t: "any", of: [], key: "no" };

const OPPOSITE = { "=": "!=", "!=": "=", "<": ">=", ">=": "<", ">": "<=", "<=": ">" } as const;
const SWAPPED = { "=": "=", "!=": "!=", "<": ">", ">": "<", "<=": ">=", ">=": "<=" } as const;
const BOOL: T = { t: "bool" };
/** A formula that opens into more tests than this is asked as it is written. */
const MOST = 150;

const keys = new WeakMap<Node, string>();
const keyOf = (node: Node) => {
  let key = keys.get(node);
  if (key === undefined) keys.set(node, (key = JSON.stringify(node)));
  return key;
};
const test = (node: Node): Truth => ({ t: "test", node, key: keyOf(node) });

/** Whether `a` holding means that `b` does. When it can't tell, it says no. */
export const implies = (a: Truth, b: Truth): boolean => {
  if (a.key === b.key) return true;
  if (a.t === "any") return a.of.every((one) => implies(one, b));
  if (b.t === "all") return b.of.every((one) => implies(a, one));
  if (b.t === "any" && b.of.some((one) => implies(a, one))) return true;
  return a.t === "all" && a.of.some((one) => implies(one, b));
};
const joined = (t: "all" | "any", some: ReadonlyArray<Truth>): Truth => {
  const [whole, nothing] = t === "all" ? [NO, YES] : [YES, NO];
  const flat = some.flatMap((one) => (one.t === t ? one.of : [one]));
  if (flat.some((one) => one.key === whole.key)) return whole;
  const kept: Array<Truth> = [];
  for (const one of flat) {
    const needless = (a: Truth, b: Truth) => (t === "all" ? implies(b, a) : implies(a, b));
    if (kept.some((had) => needless(one, had))) continue;
    for (let at = kept.length - 1; at >= 0; at--) if (needless(kept[at]!, one)) kept.splice(at, 1);
    kept.push(one);
  }
  if (kept.length === 0) return nothing;
  if (kept.length === 1) return kept[0]!;
  return { t, of: kept, key: `${t}(${kept.map((one) => one.key).join()})` };
};
export const all = (some: ReadonlyArray<Truth>) => joined("all", some);
export const any = (some: ReadonlyArray<Truth>) => joined("any", some);
/** The same condition where some of its tests are already known to hold. */
export const knowing = (truth: Truth, known: (node: Node) => boolean): Truth => {
  if (truth.t === "test") return known(truth.node) ? YES : truth;
  return joined(
    truth.t,
    truth.of.map((one) => knowing(one, known)),
  );
};
export const ALWAYS = YES;

const settledOf = new WeakMap<Node, Node>();
/** A formula with every value it reads written out, when those read only the record itself. */
export const spelled = (node: Node, behind: (value: Value) => Node): Node => {
  const had = settledOf.get(node);
  if (had !== undefined) return had;
  const go = (n: Node) => spelled(n, behind);
  const written = ((): Node => {
    switch (node.op) {
      case "value":
        return go(behind(node));
      case "and":
      case "or":
      case "bin":
      case "cmp":
      case "days":
      case "workdays":
      case "add_workdays":
      case "workhours":
      case "add_workhours":
        return { ...node, a: go(node.a), b: go(node.b) };
      case "not":
      case "round":
      case "blank":
      case "state_of":
      case "days_in":
      case "in":
        return { ...node, a: go(node.a) };
      case "if":
        return { ...node, c: go(node.c), a: go(node.a), b: go(node.b) };
      default:
        return node;
    }
  })();
  settledOf.set(node, written);
  return written;
};

/** What costs nothing to ask twice. */
const FIXED: ReadonlySet<Node["op"]> = new Set(["lit", "me", "today", "now", "field", "stage"]);
const isBag = (ty: T) => ty.t === "money" && ty.cur === "each";
const isNumber = (ty: T) => ty.t === "money" || ty.t === "num";
const settled = (o: Cmp["o"], p: string | number, q: string | number): boolean | undefined => {
  if (o === "=") return p === q;
  if (o === "!=") return p !== q;
  if (typeof p !== "number" || typeof q !== "number") return undefined;
  return o === "<" ? p < q : o === "<=" ? p <= q : o === ">" ? p > q : p >= q;
};

export const truthOf = (node: Node, inline: Inline): Truth => {
  let left = MOST;
  const opened = (n: Node): Node => {
    if (n.op !== "value" || left <= 0) return n;
    const behind = inline(n);
    return behind === undefined ? n : opened(behind);
  };
  /** The sides of an `if`, unless picking one also changes how many decimals its number has. */
  const sides = (n: Node) =>
    n.op === "if" &&
    !isBag(n.ty) &&
    (!isNumber(n.ty) ||
      [n.a, n.b].every((side) => side.op === "lit" || placesOf(side.ty) === placesOf(n.ty)))
      ? n
      : undefined;
  const either = (c: Node, a: () => Truth, b: () => Truth) =>
    any([all([holds(c, true), a()]), all([holds(c, false), b()])]);
  const compared = (n: Cmp): Truth => {
    const [a, b] = [opened(n.a), opened(n.b)];
    if (a.op === "lit" && b.op !== "lit")
      return compared({ ...n, o: SWAPPED[n.o], a: n.b, b: n.a });
    const pick = sides(a);
    if (pick && FIXED.has(b.op))
      return either(
        pick.c,
        () => compared({ ...n, a: pick.a, b }),
        () => compared({ ...n, a: pick.b, b }),
      );
    if (a.op === "lit" && b.op === "lit" && !n.day && a.ty.t !== "date" && b.ty.t !== "date") {
      const known = settled(n.o, a.v, b.v);
      if (known !== undefined) return known ? YES : NO;
    }
    // Only what a link leads to, or a plain column, is worth naming by what is behind it.
    const shown = (was: Node, now: Node) =>
      ["via", "field", "stage", "fact", "lit"].includes(now.op) ? now : was;
    const [x, y] = [shown(n.a, a), shown(n.b, b)];
    return test(x === n.a && y === n.b ? n : { ...n, a: x, b: y });
  };
  const oneOf = (n: Extract<Node, { op: "in" }>): Truth => {
    const a = opened(n.a);
    if (a.op === "lit") return n.of.includes(String(a.v)) !== n.not ? YES : NO;
    const pick = sides(a);
    if (pick)
      return either(
        pick.c,
        () => oneOf({ ...n, a: pick.a }),
        () => oneOf({ ...n, a: pick.b }),
      );
    return test(["via", "field", "stage"].includes(a.op) ? { ...n, a } : n);
  };
  /** What makes a formula true, or what makes it false: a blank one is neither. */
  const holds = (written: Node, yes: boolean): Truth => {
    left -= 1;
    const n = opened(written);
    switch (n.op) {
      case "and":
      case "or":
        return (n.op === "and") === yes
          ? all([holds(n.a, yes), holds(n.b, yes)])
          : any([holds(n.a, yes), holds(n.b, yes)]);
      case "not":
        return holds(n.a, !yes);
      case "if":
        return either(
          n.c,
          () => holds(n.a, yes),
          () => holds(n.b, yes),
        );
      case "cmp":
        return compared(yes ? n : { ...n, o: OPPOSITE[n.o] });
      case "in":
        return oneOf(yes ? n : { ...n, not: !n.not });
      default:
        return test(yes ? n : { op: "not", a: n, ty: BOOL });
    }
  };
  return holds(node, true);
};
