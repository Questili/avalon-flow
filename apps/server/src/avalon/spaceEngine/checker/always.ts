// always.ts: laws that a definition shows by itself, for any company there can be. Only what it can't show is searched.
import { canLeaveAllOut, type C, type CKind, type Node, type Wait } from "../lang.ts";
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
  always(withFilled(c, false), n.kind, (p) => {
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
  return allReads(c, own(rest), kind).flatMap(({ kind: of, name, steps }) => {
    const k = c.kinds[of];
    // A linked parent's currency is immutable. A posted payment keeps its link and prevents removal of that parent.
    const last = steps.at(-1);
    const source = steps.at(-2);
    const parent =
      source && ("down" in source ? source.down : "all" in source ? source.all : source.to);
    const linked = parent ? c.kinds[parent] : undefined;
    if (
      name === "#" &&
      last &&
      "up" in last &&
      k?.cur === "@" &&
      linked?.d.posted &&
      linked.cur === `@${last.up}`
    )
      return [];
    const isKept = !!k?.d.posted && (name in k.fields || name === "#" || name === "added_at");
    return isKept ? [] : [of ? `${of}.${name}` : name];
  });
};

/**
 * The same company, with each field marked as needed at the steps where it is always filled in: a move that asks for it
 * needs an answer, and a locked step keeps it. `trusting` takes it that nobody empties a field that began filled in.
 */
const filledIn = (c: C, trusting: boolean): C => {
  const isSet = (kind: string, node: Node) => !!always(c, kind, (p) => p.ev(node, "r", 0) !== null);
  const filledAt = (k: CKind, name: string): string[] => {
    const f = k.fields[name]!;
    const elsewhere = Object.values(c.kinds).flatMap((from) => [
      ...(from === k ? (k.unique?.takesOver ?? []).map((w) => ({ from, w })) : []),
      ...Object.values(from.makes).flatMap((mk) => [
        ...(mk.kind === k.name
          ? mk.with.map((w) => ({ from: mk.each ? c.kinds[mk.each.kind]! : from, w }))
          : []),
        ...(mk.parts?.to === k.name
          ? mk.parts.with.map((w) => ({ from: c.kinds[mk.parts!.from]!, w }))
          : []),
      ]),
    ]);
    if (elsewhere.some(({ from, w }) => w.name === name && !isSet(from.name, w.node))) return [];
    const begins = trusting && !!f.start && isSet(k.name, f.start);
    const at = new Set(
      k.stages.filter(
        (stage, i) => (i > 0 || begins) && (trusting || k.d.stages?.[stage]?.locks === true),
      ),
    );
    const fills = Object.entries(k.d.moves ?? {}).map(([by, move]) => {
      const set = k.sets[by]?.find((one) => one.name === name);
      const isGiven = !!move.asks?.includes(name) || (!!set && isSet(k.name, set.node));
      return {
        move,
        isGiven,
        isKept: !set && !move.clears?.includes(name) && !move.offers?.includes(name),
      };
    });
    for (let had = -1; had !== at.size;) {
      had = at.size;
      for (const { move, isGiven, isKept } of fills)
        if (!isGiven && !(isKept && move.from.every((stage) => at.has(stage))))
          for (const stage of move.to === "previous" ? k.stages : [move.to]) at.delete(stage);
    }
    return [...at];
  };
  const kinds = Object.entries(c.kinds).map(([name, k]) => {
    const fields = Object.entries(k.fields).map(([of, f]) => {
      const at = isKept(given(c), name, of) ? [] : filledAt(k, of);
      const isWhole = !k.stages.length && trusting && !!f.start && isSet(k.name, f.start);
      return [
        of,
        at.length || isWhole
          ? {
              ...f,
              d: isWhole
                ? { ...f.d, need: true }
                : { ...f.d, need_at: [...(f.d.need_at ?? []), ...at] },
            }
          : f,
      ];
    });
    return [name, { ...k, fields: Object.fromEntries(fields) }];
  });
  return { ...c, kinds: Object.fromEntries(kinds) };
};
const filled = new WeakMap<C, Map<boolean, C>>();
export const withFilled = (c: C, trusting: boolean): C => {
  const had = filled.get(c) ?? new Map<boolean, C>();
  filled.set(c, had);
  const is = had.get(trusting) ?? filledIn(c, trusting);
  had.set(trusting, is);
  return is;
};
/**
 * Whether each wait always waits on someone: "always", or "unless cleared" when only a person emptying the field ends
 * that. A role falls to the owners when nobody who holds it is asked, "unless left out" by who they are.
 */
export function holdersOf(
  c: C,
): (kind: string, wait: Wait) => "always" | "unless cleared" | "unless left out" | "unsure" | "no" {
  const isHeld = (of: C, kind: string, w: Wait) =>
    always(
      of,
      kind,
      // Who first: it is short, and one that is always there spares working out the rest.
      (p) =>
        p.ev(w.who!, "r", 0) !== null ||
        (!!of.kinds[kind]!.done && p.isDone("r", 0)) ||
        (!!w.while && p.ev(w.while, "r", 0) !== true),
    );
  return (kind, w) => {
    if (!w.who) return canLeaveAllOut(c, w) ? "unless left out" : "always";
    if (isHeld(withFilled(c, false), kind, w)) return "always";
    const is = isHeld(withFilled(c, true), kind, w);
    return is ? "unless cleared" : is === undefined ? "unsure" : "no";
  };
}
