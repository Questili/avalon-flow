// always.ts: laws that a definition shows by itself, for any company there can be. Only what it can't show is searched.
import type { C, CKind, Node, Wait } from "../lang.ts";
import { allReads } from "../sight.ts";
import { Company, isKept, isNum, TOO_MUCH, type Given } from "./company.ts";
import { times } from "./linear.ts";

type Agg = Extract<Node, { op: "agg" }>;
const FUEL = 4_000;

const given = (c: C): Given => ({ c, settled: new Set(), known: new Map(), fuel: { left: FUEL } });
/** Whether `holds` is so for any record of this kind, whatever else is there. Undefined when that is too much to work out. */
const always = (c: C, kind: string, holds: (p: Company) => boolean): boolean | undefined => {
  const any = new Company(given(c));
  any.records.set("r", kind);
  try {
    return any.every(holds).every(({ p, r }) => r || p.isRuledOut());
  } catch (e) {
    if (e !== TOO_MUCH) throw e;
    return undefined;
  }
};

/** Every record that brings something to it has the day it is counted on, so it is in one period and no other. */
export const hasItsDay = (c: C, n: Agg): boolean | undefined =>
  always(c, n.kind, (p) => {
    if (n.where && p.ev(n.where, "r", 0) !== true) return true;
    if (p.ev(n.on!, "r", 0) !== null) return true;
    const it = n.fn === "sum" ? p.ev(n.item!, "r", 0) : undefined;
    return it === null || (!!it && isNum(it) && p.isLeast(it.lin) && p.isLeast(times(it.lin, -1)!));
  });

const isNode = (part: unknown): part is Node =>
  typeof part === "object" && part !== null && "op" in part;
const mapped = (n: Node, by: (n: Node) => Node): Node =>
  Object.fromEntries(
    Object.entries(n).map(([at, part]) => [at, isNode(part) ? by(part) : part]),
  ) as Node;
/** Whose it is, not whether it counts: `project = this.project` moves an amount from one to another and loses none. */
const isShare = (n: Node) =>
  n.op === "cmp" && n.o === "=" && (n.a.op === "this") !== (n.b.op === "this");
const YES: Node = { ty: { t: "bool" }, op: "lit", v: "yes" };
/**
 * What can move this sum besides adding to and reversing the posted records it adds up, which never change.
 * What the one asking says of itself is part of the question: a longer period is another one.
 */
export const movedBy = (c: C, n: Agg, kind: string): ReadonlyArray<string> => {
  const own = (node: Node): Node => (isShare(node) || node.op === "this" ? YES : mapped(node, own));
  const { from: _, to: __, ...rest } = n;
  return allReads(c, own(rest), kind).flatMap(({ kind: of, name }) => {
    const k = c.kinds[of];
    const isKept = !!k?.d.posted && (name in k.fields || name === "#" || name === "added_at");
    return isKept ? [] : [of ? `${of}.${name}` : name];
  });
};

/** Fields that are filled in as a record begins and that nothing but a person ever empties again. */
const begun = (c: C): C => {
  const isFilled = (k: CKind, name: string): boolean => {
    const f = k.fields[name]!;
    if (!f.start || !always(c, k.name, (p) => p.ev(f.start!, "r", 0) !== null)) return false;
    const emptied = Object.values(k.d.moves ?? {}).some((move) => move.clears?.includes(name));
    const written = Object.values(c.kinds).flatMap((from) => [
      ...(from === k
        ? [...Object.values(k.sets).flat(), ...(k.unique?.takesOver ?? [])].map((w) => ({
            from,
            w,
          }))
        : []),
      ...Object.values(from.makes).flatMap((mk) => [
        ...(mk.kind === k.name ? mk.with.map((w) => ({ from, w })) : []),
        ...(mk.parts?.to === k.name
          ? mk.parts.with.map((w) => ({ from: c.kinds[mk.parts!.from]!, w }))
          : []),
      ]),
    ]);
    return (
      !emptied &&
      written.every(
        ({ from, w }) =>
          w.name !== name || always(c, from.name, (p) => p.ev(w.node, "r", 0) !== null),
      )
    );
  };
  const kinds = Object.entries(c.kinds).map(([name, k]) => {
    const fields = Object.entries(k.fields).map(([at, f]) => [
      at,
      !isKept(given(c), name, at) && isFilled(k, at) ? { ...f, d: { ...f.d, need: true } } : f,
    ]);
    return [name, { ...k, fields: Object.fromEntries(fields) }];
  });
  return { ...c, kinds: Object.fromEntries(kinds) };
};
/** Whether each wait always waits on someone: "always", or "unless cleared" when only a person emptying the field ends that. */
export function holdersOf(
  c: C,
): (kind: string, wait: Wait) => "always" | "unless cleared" | "unsure" | "no" {
  let filled: C | undefined;
  const isHeld = (of: C, kind: string, w: Wait) =>
    always(
      of,
      kind,
      (p) =>
        (!!of.kinds[kind]!.done && p.isDone("r", 0)) ||
        (!!w.while && p.ev(w.while, "r", 0) !== true) ||
        p.ev(w.who, "r", 0) !== null,
    );
  return (kind, w) => {
    if (isHeld(c, kind, w)) return "always";
    const is = isHeld((filled ??= begun(c)), kind, w);
    return is ? "unless cleared" : is === undefined ? "unsure" : "no";
  };
}
