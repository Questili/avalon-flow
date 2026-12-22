// Who may see and do what. A person may hold several roles: each gives its own records, fields and actions.
import { reads, walk, type C, type CGrant, type CList, type Node, type Read } from "./lang.ts";
import { cx, find, run, type Cell, type Cx, type Rec, type State } from "./reader.ts";
import type { Who } from "./types.ts";

type Asker = Pick<Who, "owner" | "roles">;

/** Parts follow the record they belong to, so access is always asked of the kind at the top. */
export const topKind = (c: C, kind: string): string => {
  const part = c.kinds[kind]!.part;
  return part ? topKind(c, part.to) : kind;
};
/** What one role gives on a kind. */
export const grantOf = (c: C, role: string, kind: string): CGrant | undefined =>
  c.roles[role]?.[topKind(c, kind)];
/** What each of a person's roles gives on a kind. */
export const grantsOf = (c: C, who: Asker, kind: string): CGrant[] =>
  who.roles.flatMap((role) => grantOf(c, role, kind) ?? []);

const gives = (c: C, g: CGrant, kind: string, name: string) =>
  !g.show || !!c.kinds[kind]!.part || g.show.has(name);
const readsOf = new WeakMap<Node, Read[]>();
export const allReads = (c: C, n: Node, kind: string): Read[] => {
  let r = readsOf.get(n);
  if (!r) readsOf.set(n, (r = reads(c, n, kind)));
  return r;
};
const isLink = (r: Read) => {
  const last = r.steps.at(-1);
  return r.name === "#" || (!!last && "down" in last && last.link === r.name);
};

/**
 * For each kind a formula reads, the grants that show everything it reads of that kind. The formula
 * is worked out only over records seen through those, so no role lends its records to another role's
 * fields. Undefined when some kind has none: then this person may not have the answer.
 */
export type Lens = ReadonlyMap<string, ReadonlyArray<CGrant>>;
export function lensOf(c: C, who: Asker, rs: ReadonlyArray<Read>): Lens | undefined {
  const lens = new Map<string, CGrant[]>();
  for (const r of rs) {
    if (r.name === "today") continue;
    const top = topKind(c, r.kind);
    const had = lens.get(top) ?? grantsOf(c, who, top);
    const left = isLink(r) ? had : had.filter((g) => gives(c, g, r.kind, r.name));
    if (!left.length) return undefined;
    lens.set(top, left);
  }
  return lens;
}
/** May this person be shown a formula's answer at all? */
export const mayRead = (c: C, who: Asker, rs: ReadonlyArray<Read>): boolean =>
  who.owner || !!lensOf(c, who, rs);

export type Eyes = {
  c: C;
  who: Who;
  /** Works a formula out over everything. Only for what an owner named on a role's card. */
  open: Cx;
  /** Undefined for an owner, who sees all. */
  see: ((r: Rec) => boolean) | undefined;
  /** The grants through which this person sees this record. */
  through: (r: Rec) => ReadonlyArray<CGrant>;
  /** Works a formula out over what this person may see. Undefined when they may not have it. */
  mine: (rs: ReadonlyArray<Read>) => Cx | undefined;
};
export function eyes(c: C, s: State, who: Who): Eyes {
  const open = cx(c, s, who.id);
  if (who.owner)
    return { c, who, open, see: undefined, through: () => [], mine: () => open };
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
  const all = cx(c, s, who.id, see);
  const views = new Map<string, Cx>();
  const mine = (rs: ReadonlyArray<Read>) => {
    const lens = lensOf(c, who, rs);
    if (!lens) return undefined;
    let key = "";
    for (const [kind, grants] of lens) {
      const every = grantsOf(c, who, kind);
      if (grants.length < every.length)
        key += `${kind}:${grants.map((g) => every.indexOf(g)).join()};`;
    }
    if (!key) return all;
    let view = views.get(key);
    if (!view) {
      const narrow = (r: Rec) => {
        const only = lens.get(topKind(c, r.kind));
        return through(r).some((g) => !only || only.includes(g));
      };
      views.set(key, (view = cx(c, s, who.id, narrow)));
    }
    return view;
  };
  return { c, who, open, see, through, mine };
}
export const seer = (c: C, s: State, who: Who) => eyes(c, s, who).see;

const valueNodes = new WeakMap<Node, Node>();
const valueNode = (kind: string, name: string, n: Node): Node => {
  let v = valueNodes.get(n);
  if (!v) valueNodes.set(n, (v = { op: "value", kind, name, ty: n.ty }));
  return v;
};
/** One field or worked-out value of a record. Undefined when this person may not have it. */
export function fieldFor(e: Eyes, r: Rec, name: string): Cell | undefined {
  const k = e.c.kinds[r.kind]!;
  const v = k.values[name];
  const plain = () => {
    const f = k.facts[name];
    if (f) return run(e.open, f, r);
    return name === "stage" && k.stages.length ? r.stage : (r.f[name] ?? null);
  };
  if (e.who.owner) return v ? run(e.open, valueNode(k.name, name, v.node), r) : plain();
  const on = e.through(r).filter((g) => gives(e.c, g, r.kind, name));
  if (!on.length) return undefined;
  if (!v) return plain();
  const node = valueNode(k.name, name, v.node);
  // A value the owner listed for a role is given as it is; one that came with "all" must stand on what they may read.
  if (!k.part && on.some((g) => g.show)) return run(e.open, node, r);
  const view = e.mine(allReads(e.c, v.node, k.name));
  return view && run(view, node, r);
}
/** Could this person be given this field or value on some record? */
export const canHave = (c: C, who: Asker, kind: string, name: string): boolean => {
  if (who.owner) return true;
  const on = grantsOf(c, who, kind).filter((g) => gives(c, g, kind, name));
  const v = c.kinds[kind]!.values[name];
  if (!on.length || !v) return on.length > 0;
  return (
    (!c.kinds[kind]!.part && on.some((g) => g.show)) || mayRead(c, who, allReads(c, v.node, kind))
  );
};
/** The grants whose own card names everything a filter stands on, so it may be worked out in full. */
export const namedFor = (c: C, who: Asker, kind: string, where: Node): CGrant[] =>
  grantsOf(c, who, kind).filter((g) => {
    let ok = true;
    walk(where, (n) => {
      if (n.op === "agg" || n.op === "via") ok = false;
      if (n.op === "stage" && !gives(c, g, n.kind, "stage")) ok = false;
      if (n.op !== "field" && n.op !== "value" && n.op !== "fact") return;
      if (!gives(c, g, n.kind, n.name) || (n.op === "value" && !g.show)) ok = false;
    });
    return ok;
  });
export const listOpen = (c: C, who: Asker, l: CList): boolean =>
  who.owner ||
  (grantsOf(c, who, l.kind).length > 0 &&
    (!l.where ||
      mayRead(c, who, allReads(c, l.where, l.kind)) ||
      namedFor(c, who, l.kind, l.where).length > 0) &&
    (!l.sort || canHave(c, who, l.kind, l.sort)));
