// Who may see and do what. A person may hold several roles: each gives its own records, fields and actions.
import * as Equal from "effect/Equal";

import { isListed } from "./asleep.ts";
import {
  fieldNode,
  inside,
  reads,
  type C,
  type CGrant,
  type CList,
  type Node,
  type Read,
  type Val,
} from "./lang.ts";
import { cx, find, run, type Cell, type Cx, type Rec, type State } from "./reader.ts";
import type { Who } from "./types.ts";

export type Asker = Pick<Who, "owner" | "roles">;

/** Parts follow the record they belong to, so access is always asked of the kind at the top. */
export const topKind = (c: C, kind: string): string => {
  const part = c.kinds[kind]!.part;
  return part ? topKind(c, part.to) : kind;
};
/** What one role gives on a kind: none when it doesn't open it. */
export const grantsBy = (c: C, role: string, kind: string): ReadonlyArray<CGrant> =>
  c.roles[role]?.[topKind(c, kind)] ?? [];
/** All a role gives, each grant with the kind it is on. */
export const givenBy = (c: C, role: string): ReadonlyArray<readonly [string, CGrant]> =>
  Object.entries(c.roles[role] ?? {}).flatMap(([kind, grants]) =>
    grants.map((grant) => [kind, grant] as const),
  );
/** What each of a person's roles gives on a kind. */
export const grantsOf = (c: C, who: Asker, kind: string): CGrant[] =>
  who.roles.flatMap((role) => grantsBy(c, role, kind));

/** Whether there is a kind like this, as far as they may know: one no role gives them is answered like one there never was. */
export const knows = (c: C, who: Asker, kind: string): boolean =>
  isListed(c, kind) && (who.owner || grantsOf(c, who, kind).length > 0);

const isPart = (c: C, kind: string) => !!c.kinds[kind]!.part;
/** Whether a role's card shows this field or value. */
export const shows = (c: C, g: CGrant, kind: string, name: string) =>
  isListed(c, kind, name) && (!g.show || isPart(c, kind) || g.show.has(name));
/** Whether a role that may change this kind may change this field of it. */
export const maySet = (c: C, g: CGrant, kind: string, name: string) =>
  shows(c, g, kind, name) && !g.fixed.has(name) && !c.kinds[kind]!.fields[name]?.d.auto;

const readsOf = new WeakMap<Node, Read[]>();
export const allReads = (c: C, n: Node, kind: string): Read[] => {
  let r = readsOf.get(n);
  if (!r) readsOf.set(n, (r = reads(c, n, kind)));
  return r;
};
const directOf = new WeakMap<Node, Read[]>();
/** What a formula names itself. A value it names is one read, whatever that value stands on. */
export const directReads = (c: C, n: Node, kind: string): Read[] => {
  let r = directOf.get(n);
  if (!r) directOf.set(n, (r = reads(c, n, kind, [], [], false)));
  return r;
};
export const isLink = (r: Read) => {
  const last = r.steps.at(-1);
  return r.name === "#" || (!!last && "down" in last && last.link === r.name);
};

/*
 * One rule for every answer: it covers only records the person may open, each value read as that
 * record would show it to them. `in_full` on a role's card is the one way past it.
 */

/** How a role gives a value: over everything, by name on its card, or as far as its own fields go. */
export type Way = "full" | "named" | "worked";
export function wayOf(c: C, who: Asker, g: CGrant, kind: string, name: string): Way | undefined {
  if (!isPart(c, kind)) {
    if (g.full.has(name)) return "full";
    if (g.show?.has(name)) return "named";
  }
  const lens = lensOf(c, who, c.kinds[kind]!.values[name]!.node, kind);
  if (!lens) return undefined;
  const own = lens.get(topKind(c, kind));
  return !own || own.includes(g) ? "worked" : undefined;
}
const givesRead = (c: C, who: Asker, g: CGrant, r: Read): boolean =>
  c.kinds[r.kind]!.values[r.name]
    ? !!wayOf(c, who, g, r.kind, r.name)
    : shows(c, g, r.kind, r.name);
/** For each kind a formula names, the grants that give everything it names of that kind. */
export type Lens = ReadonlyMap<string, ReadonlyArray<CGrant>>;
const lenses = new WeakMap<C, WeakMap<Node, Map<string, Lens | undefined>>>();
/**
 * The records a formula may stand on, so no role lends its records to another role's fields.
 * Undefined when nothing gives some of what it names: then this person may not have the answer.
 */
export function lensOf(c: C, who: Asker, node: Node, kind: string): Lens | undefined {
  const roles = who.roles.join(" ");
  let byNode = lenses.get(c);
  if (!byNode) lenses.set(c, (byNode = new WeakMap()));
  let known = byNode.get(node);
  if (!known) byNode.set(node, (known = new Map()));
  if (known.has(roles)) return known.get(roles);
  const lens = narrowed(c, who, directReads(c, node, kind), (g, r) => givesRead(c, who, g, r));
  known.set(roles, lens);
  return lens;
}
/**
 * What a list's own test may stand on. When a record reached its step goes with the step: its
 * history tells whoever is shown one the other. Only a list goes by it, and no field shows it.
 */
export const listLens = (c: C, who: Asker, { kind, where }: CList): Lens | undefined =>
  where &&
  narrowed(
    c,
    who,
    directReads(c, where, kind),
    (g, r) =>
      givesRead(c, who, g, r) ||
      (c.kinds[kind]!.facts[r.name] !== undefined &&
        r.name === "stage_since" &&
        r.kind === kind &&
        r.steps.length === 0 &&
        shows(c, g, kind, "stage")),
  );
function narrowed(
  c: C,
  who: Asker,
  rs: ReadonlyArray<Read>,
  gives: (g: CGrant, r: Read) => boolean,
): Lens | undefined {
  const lens = new Map<string, CGrant[]>();
  for (const r of rs) {
    // What sleeps has no records, so reading it tells nobody anything.
    if (r.name === "today" || !isListed(c, r.kind, r.name)) continue;
    const top = topKind(c, r.kind);
    const had = lens.get(top) ?? grantsOf(c, who, top);
    const left = isLink(r) ? had : had.filter((g) => gives(g, r));
    if (!left.length) return undefined;
    lens.set(top, left);
  }
  return lens;
}
/** May this person be shown a formula's answer at all? */
export const mayRead = (c: C, who: Asker, node: Node, kind: string): boolean =>
  who.owner || !!lensOf(c, who, node, kind);
/** Whether they open records that this formula leaves out, since no role shows them what it reads there. */
export const leavesOut = (c: C, who: Asker, node: Node, kind = ""): boolean =>
  !who.owner &&
  [...(lensOf(c, who, node, kind) ?? [])].some(([top, giving]) =>
    grantsOf(c, who, top).some(
      (grant) =>
        !giving.includes(grant) &&
        !giving.some((one) => !one.see || (grant.see && Equal.equals(one.see, grant.see))),
    ),
  );
/** Whether they open every record of a kind, whatever it says or belongs to. */
export const opensAll = (c: C, who: Asker, kind: string): boolean =>
  who.owner ||
  (!c.kinds[topKind(c, kind)]!.follows.length && grantsOf(c, who, kind).some((g) => !g.see));
/** Whether a formula, or a value it names, goes by who is asking. */
const asksWho = (c: C, n: Node): boolean =>
  n.op === "me" ||
  (n.op === "value" && asksWho(c, c.kinds[n.kind]!.values[n.name]!.node)) ||
  inside(n).some((one) => asksWho(c, one));
/**
 * Whether what this person gets for a formula covers every record and is about nobody in
 * particular, as an owner's is. What it reads on the record it stands on is there for whoever opens
 * that record.
 */
const countsAll = (c: C, who: Asker, node: Node, kind: string): boolean =>
  directReads(c, node, kind).every((r) => {
    if (!r.kind) return true;
    if (r.steps.length > 0 && !opensAll(c, who, r.kind)) return false;
    return c.kinds[r.kind]!.values[r.name] === undefined || isWholeValue(c, who, r.kind, r.name);
  });
/** Whether a worked-out value they are shown on a record is the one an owner sees there. */
export const isWholeValue = (c: C, who: Asker, kind: string, name: string): boolean => {
  const { node } = c.kinds[kind]!.values[name]!;
  return (
    !asksWho(c, node) &&
    (who.owner ||
      grantsOf(c, who, kind).some((g) => g.full.has(name)) ||
      (countsAll(c, who, node, kind) && !leavesOut(c, who, node, kind)))
  );
};
/** Whether a figure they are shown is the one an owner sees. */
export const isWholeFigure = (c: C, who: Asker, key: string): boolean =>
  who.owner ||
  (!asksWho(c, c.figures[key]!.node) &&
    countsAll(c, who, c.figures[key]!.node, "") &&
    !leavesOut(c, who, c.figures[key]!.node));
/** The figures these roles are shown: over every record, or only over what they can open. */
export function totalsOf(c: C, roles: ReadonlyArray<string>, space?: string) {
  const who: Asker = { owner: false, roles };
  const own = Object.keys(c.figures).filter(
    (key) =>
      (space === undefined || !key.includes("__") || key.startsWith(`${space}__`)) &&
      mayRead(c, who, c.figures[key]!.node, ""),
  );
  return {
    whole: own.filter((key) => isWholeFigure(c, who, key)),
    partly: own.filter((key) => !isWholeFigure(c, who, key)),
  };
}
/** Whether some role of theirs gives this formula a value worked out over everything. */
export function standsOnFull(c: C, who: Asker, node: Node, kind: string): boolean {
  if (who.owner) return true;
  return directReads(c, node, kind).some((r) => {
    const value = r.kind ? c.kinds[r.kind]!.values[r.name] : undefined;
    return (
      !!value &&
      (grantsOf(c, who, r.kind).some((g) => g.full.has(r.name)) ||
        standsOnFull(c, who, value.node, r.kind))
    );
  });
}

export type Eyes = {
  c: C;
  who: Who;
  /** Works a formula out over everything. */
  open: Cx;
  /** Undefined for an owner, who sees all. */
  see: ((r: Rec) => boolean) | undefined;
  /** The grants through which this person sees this record. */
  through: (r: Rec) => ReadonlyArray<CGrant>;
  /** Works a formula out as this person may have it. Undefined when they may not. */
  mine: (node: Node, kind: string) => Cx | undefined;
  /** Works a list's own test out as this person may have it. Undefined when they may not. */
  listed: (list: CList) => Cx | undefined;
  /** Works a figure split by `field` out as this person may have it. Undefined when they may not. */
  mineSplit: (node: Node, field: string) => Cx | undefined;
  /** The same over plain fields and links, for a comparison that is no formula. */
  over: (rs: ReadonlyArray<Read>) => Cx | undefined;
  /** For one value on a record its card shows. */
  shown: Cx;
};
export function eyes(c: C, s: State, who: Who): Eyes {
  const open = cx(c, s, who.id);
  if (who.owner)
    return {
      c,
      who,
      open,
      shown: open,
      see: undefined,
      through: () => [],
      mine: () => open,
      listed: () => open,
      mineSplit: () => open,
      over: () => open,
    };
  const seen = new Map<string, ReadonlyArray<CGrant>>();
  const through = (r: Rec): ReadonlyArray<CGrant> => {
    const had = seen.get(r.id);
    if (had) return had;
    seen.set(r.id, []);
    const k = c.kinds[r.kind]!;
    const hiddenBy = k.follows.some((f) => {
      const t = find(s, r.f[f]);
      return !!t && !through(t).length;
    });
    let on: ReadonlyArray<CGrant> = [];
    if (!hiddenBy && k.part) {
      const up = find(s, r.f[k.part.field]);
      if (up) on = through(up);
    } else if (!hiddenBy)
      on = grantsOf(c, who, r.kind).filter((g) => !g.see || run(open, g.see, r) === true);
    seen.set(r.id, on);
    return on;
  };
  const see = (r: Rec) => through(r).length > 0;
  const isFull = (r: Rec, name: string) =>
    !isPart(c, r.kind) && through(r).some((g) => g.full.has(name));
  // What a card names is given over the records they may open, whatever fields it stands on.
  const named: Cx = cx(c, s, who.id, see);
  named.at = (r, name) => (isFull(r, name) ? open : named);
  const views = new Map<string, Cx>();
  const viewOf = (lens: Lens): Cx => {
    let key = "";
    for (const [kind, grants] of lens) {
      const every = grantsOf(c, who, kind);
      if (grants.length < every.length)
        key += `${kind}:${grants.map((g) => every.indexOf(g)).join()};`;
    }
    let view = views.get(key);
    if (!view) {
      const narrow = (r: Rec) => {
        const only = lens.get(topKind(c, r.kind));
        return through(r).some((g) => !only || only.includes(g));
      };
      views.set(key, (view = cx(c, s, who.id, key ? narrow : see)));
      view.at = at;
    }
    return view;
  };
  const at = (r: Rec, name: string): Cx | undefined => {
    if (isFull(r, name)) return open;
    if (!isPart(c, r.kind) && through(r).some((g) => g.show?.has(name))) return named;
    return mine(c.kinds[r.kind]!.values[name]!.node, r.kind);
  };
  const mine = (node: Node, kind: string) => {
    const lens = lensOf(c, who, node, kind);
    return lens && viewOf(lens);
  };
  const listed = (list: CList) => {
    const lens = listLens(c, who, list);
    return lens && viewOf(lens);
  };
  const mineSplit = (node: Node, field: string) => {
    const lens = splitLens(c, who, node, field);
    return lens && viewOf(lens);
  };
  const over = (rs: ReadonlyArray<Read>) => {
    const lens = narrowed(c, who, rs, (g, r) => shows(c, g, r.kind, r.name));
    return lens && viewOf(lens);
  };
  return { c, who, open, see, through, mine, listed, mineSplit, over, shown: viewOf(new Map()) };
}
export const seer = (c: C, s: State, who: Who) => eyes(c, s, who).see;

/** Whether this one grant gives a field or value, on the records it opens. No other grant answers for it. */
const gives = (c: C, who: Asker, g: CGrant, kind: string, name: string) =>
  shows(c, g, kind, name) && (!c.kinds[kind]!.values[name] || !!wayOf(c, who, g, kind, name));
/** The grants of theirs that give a field or value. */
export const givers = (c: C, who: Asker, kind: string, name: string): ReadonlyArray<CGrant> =>
  grantsOf(c, who, kind).filter((g) => gives(c, who, g, kind, name));

/** By the value, since two of them may share one formula. */
const valueNodes = new WeakMap<Val, Node>();
const valueNode = (kind: string, value: Val): Node => {
  let v = valueNodes.get(value);
  if (!v) valueNodes.set(value, (v = { op: "value", kind, name: value.name, ty: value.node.ty }));
  return v;
};
/** One field or worked-out value of a record. Undefined when this person may not have it. */
export function fieldFor(e: Eyes, r: Rec, name: string): Cell | undefined {
  const { c, who } = e;
  const k = c.kinds[r.kind]!;
  const v = k.values[name];
  if (!isListed(c, r.kind, name)) return undefined;
  if (!who.owner && !e.through(r).some((g) => gives(c, who, g, r.kind, name))) return undefined;
  if (v) return run(e.shown, valueNode(k.name, v), r);
  const f = k.facts[name];
  if (f) return run(e.open, f, r);
  return name === "stage" && k.stages.length ? r.stage : (r.f[name] ?? null);
}
/** Whether they are shown the step a record is at, so that it is locked may be told them. */
export const showsStep = (e: Eyes, r: Rec): boolean => fieldFor(e, r, "stage") !== undefined;
/** Whether they can see that this record links to that one. */
export const showsLink = (e: Eyes, r: Rec, to: string): boolean =>
  Object.values(e.c.kinds[r.kind]!.fields).some(
    ({ name, ty }) =>
      (ty.t === "link" || ty.t === "links") &&
      [r.f[name]].flat().includes(to) &&
      fieldFor(e, r, name) !== undefined,
  );
/** Could this person be given this field or value on some record? */
export const canHave = (c: C, who: Asker, kind: string, name: string): boolean =>
  isListed(c, kind, name) && (who.owner || givers(c, who, kind, name).length > 0);
export const listOpen = (c: C, who: Asker, l: CList): boolean =>
  who.owner || (grantsOf(c, who, l.kind).length > 0 && (!l.where || !!listLens(c, who, l)));

const outerAggs = (n: Node, out: Array<Extract<Node, { op: "agg" }>> = []) => {
  if (n.op === "agg") out.push(n);
  else for (const m of inside(n)) outerAggs(m, out);
  return out;
};
/** Lens that permits reading both `node` and the split `field` on every outer aggregate kind. */
export function splitLens(c: C, who: Asker, node: Node, field: string): Lens | undefined {
  const base = lensOf(c, who, node, "");
  if (!base) return undefined;
  const aggs = outerAggs(node);
  if (!aggs.length) return undefined;
  const merged = new Map(base);
  for (const agg of aggs) {
    const fn = fieldNode(c, agg.kind, field);
    if (!fn) return undefined;
    const sub = lensOf(c, who, fn, agg.kind);
    if (!sub) return undefined;
    for (const [top, grants] of sub) {
      const prev = merged.get(top);
      const next = prev ? prev.filter((g) => grants.includes(g)) : grants;
      if (!next.length) return undefined;
      merged.set(top, next);
    }
  }
  return merged;
}

/**
 * The order a list was written with. By a link it would show who isn't an owner which records
 * share one they can't open; amounts in several currencies have no order.
 */
export const usualSort = (c: C, who: Asker, { kind, sort }: CList): string | undefined => {
  const ty = sort === undefined ? undefined : fieldNode(c, kind, sort)?.ty;
  if (ty?.t === "money" && ty.cur === "each") return undefined;
  if (who.owner || sort === undefined) return sort;
  // Sorted by what they aren't shown it would tell them, so it comes in the order it was added.
  if (ty?.t === "link" || ty?.t === "links" || !canHave(c, who, kind, sort)) return undefined;
  return sort;
};
