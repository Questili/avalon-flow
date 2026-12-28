// Turns a broken rule into something a person can act on: which field, or which records, would have to change.
import type { C, Node, Read, Step } from "./lang.ts";
import { counted, find, run, type Cx, type Rec, type State } from "./reader.ts";
import { eyes } from "./sight.ts";
import type { Who } from "./types.ts";

export const PLAIN = "A rule in this Space doesn't allow this.";
const MOST = 5;

export type Check = {
  kind: string;
  name: string;
  /** Where its kind says it, as `rules.<name>`. */
  place: string;
  reads: Read[];
  say: string;
  /** Its words are for everyone it stops. */
  tell?: boolean;
  compares: boolean;
  /** true when it holds; null when a blank means nobody can say. Only true passes. */
  holds: (x: Cx, r: Rec) => boolean | null;
  bad: (x: Cx, r: Rec) => boolean;
  /** The rule's formula, or the clashing records when it compares records of one kind. */
  node?: Node;
  clash?: (x: Cx, r: Rec) => Rec[];
  fields?: string[];
};

type Blame = Map<string, { rec: Rec; fields: Set<string> }>;
/** Which records and fields made this formula come out as it did, read off its shape. */
function blame(x: Cx, n: Node, r: Rec, out: Blame, outer?: Rec): void {
  const note = (name?: string) => {
    let b = out.get(r.id);
    if (!b) out.set(r.id, (b = { rec: r, fields: new Set() }));
    if (name) b.fields.add(name);
  };
  switch (n.op) {
    case "field":
      return note(n.name);
    case "stage":
      return note("stage");
    case "currency":
      if (n.cur.startsWith("@") && n.cur.length > 1) note(n.cur.slice(1).split(".")[0]);
      return;
    case "value":
      return blame(x, x.c.kinds[n.kind]!.values[n.name]!.node, r, out, outer);
    case "via": {
      note(n.link);
      const t = find(x.s, r.f[n.link]);
      if (t && (!x.see || x.see(t))) blame(x, n.x, t, out, outer);
      return;
    }
    case "this":
      if (outer) blame(x, n.x, outer, out);
      return;
    case "and":
      for (const side of [n.a, n.b]) if (run(x, side, r) !== true) blame(x, side, r, out, outer);
      return;
    case "if": {
      const taken = run(x, n.c, r) === true ? n.a : n.b;
      return blame(x, taken.op === "lit" ? n.c : taken, r, out, outer);
    }
    case "agg":
      if (n.from) blame(x, n.from, r, out, outer);
      if (n.to) blame(x, n.to, r, out, outer);
      for (const c of counted(x, n, r)) {
        if (n.item && run(x, n.item, c) === 0) continue;
        const had = out.get(c.id);
        out.set(c.id, { rec: c, fields: had?.fields ?? new Set() });
        if (n.link) out.get(c.id)!.fields.add(n.link);
        if (n.where) blame({ ...x, outer: r }, n.where, c, out, r);
        if (n.item) blame({ ...x, outer: r }, n.item, c, out, r);
        if (n.by) blame({ ...x, outer: r }, n.by, c, out, r);
        if (n.alsoBy) blame({ ...x, outer: r }, n.alsoBy, c, out, r);
      }
      return;
    case "or":
    case "bin":
    case "cmp":
    case "has":
    case "days":
    case "workdays":
    case "add_workdays":
    case "workhours":
    case "add_workhours":
      blame(x, n.a, r, out, outer);
      return blame(x, n.b, r, out, outer);
    case "not":
    case "round":
    case "blank":
    case "state_of":
    case "days_in":
    case "in":
      return blame(x, n.a, r, out, outer);
    default:
      return;
  }
}
const isEmpty = (r: Rec, name: string) => {
  const held = r.f[name];
  return held == null || (Array.isArray(held) && held.length === 0);
};
/**
 * The first empty field of a record that this formula asked for and would have come out otherwise
 * with: one it says may not be blank or, with `isSight`, a link whose record it asks something of.
 */
export function missing(x: Cx, n: Node, r: Rec, isSight = false): string | undefined {
  switch (n.op) {
    case "value":
      return missing(x, x.c.kinds[n.kind]!.values[n.name]!.node, r, isSight);
    case "and":
    case "or": {
      const failed = [n.a, n.b].filter((side) => n.op === "or" || run(x, side, r) !== true);
      return failed.map((side) => missing(x, side, r, isSight)).find((one) => one !== undefined);
    }
    case "if":
      return missing(x, run(x, n.c, r) === true ? n.a : n.b, r, isSight);
    case "not":
      return n.a.op === "blank" && n.a.a.op === "field" && isEmpty(r, n.a.a.name)
        ? n.a.a.name
        : undefined;
    case "cmp":
    case "in":
    case "has":
    case "via": {
      const via = n.op === "via" ? n : n.a.op === "via" ? n.a : undefined;
      return isSight && via && isEmpty(r, via.link) ? via.link : undefined;
    }
    default:
      return undefined;
  }
}
/** Every record met while following a read's steps from this one. */
export function follow(s: State, r: Rec, steps: ReadonlyArray<Step>, out: Set<string>): void {
  let now = [r];
  for (const st of steps) {
    if ("up" in st) now = now.flatMap((t) => find(s, t.f[st.up]) ?? []);
    else if ("down" in st)
      now = now.flatMap((t) => s.by[st.down]!.filter((p) => p.f[st.link] === t.id));
    else now = s.by[st.all]!;
    for (const p of now) out.add(p.id);
  }
}

export type Sent = { step: number; fields: ReadonlySet<string>; rec: Rec };
export type Why = {
  no: string;
  rule: string;
  field?: string;
  fix?: string[];
  at?: string;
  step?: number;
};
/**
 * What to tell this person about a broken rule. The rule is worked out again over only what they can
 * see; if that alone breaks it, they get its words and its fix. Otherwise it rests on something hidden,
 * and they get one plain sentence that says no more, or only its words when its author chose to `tell`.
 */
export function explain(
  c: C,
  s: State,
  who: Who,
  check: Check,
  rec: Rec,
  sent: ReadonlyMap<string, Sent>,
): Why {
  const hidden: Why = { no: check.tell ? check.say : PLAIN, rule: "hidden" };
  const e = eyes(c, s, who);
  const view = e.over(check.reads);
  // Over the records whose own grants show them all it reads, this one too.
  if (!view || (view.see && !view.see(rec))) return hidden;
  const holds = check.holds(view, rec);
  if (holds === true) return hidden;
  if (holds === null && view.see) {
    const met = new Set<string>();
    for (const read of check.reads) follow(s, rec, read.steps, met);
    if ([...met].some((id) => !view.see!(find(s, id)!))) return hidden;
  }
  const out: Blame = new Map();
  if (check.node) blame(view, check.node, rec, out);
  const clashing = new Set<string>();
  for (const o of check.clash?.(view, rec) ?? [])
    if (!e.see || e.see(o)) {
      out.set(o.id, { rec: o, fields: new Set() });
      clashing.add(o.id);
    }
  if (check.fields) out.set(rec.id, { rec, fields: new Set(check.fields) });
  const editable = (r: Rec, f: string) => {
    const d = c.kinds[r.kind]!.fields[f]?.d;
    return !!d && d.type !== "serial";
  };
  // Of what they sent, an amount or a day is likelier to be the slip than a choice, and a link last.
  const LIKELY = ["money", "num", "date"];
  const likely = (rec: Rec, f: string) => {
    const at = LIKELY.indexOf(c.kinds[rec.kind]!.fields[f]!.ty.t);
    return at < 0 ? LIKELY.length : at;
  };
  // What the rule says must be there, and isn't, is the slip whatever else they sent.
  const absent = check.node && sent.has(rec.id) ? missing(view, check.node, rec) : undefined;
  let field = absent !== undefined && editable(rec, absent) ? absent : undefined;
  let step = field === undefined ? undefined : sent.get(rec.id)!.step;
  let plain = field !== undefined;
  for (const [id, { fields }] of out) {
    const mine = sent.get(id);
    if (!mine || plain) continue;
    const named = [...fields].filter((f) => editable(mine.rec, f) && mine.fields.has(f));
    const [best] = named
      .filter((f) => c.kinds[mine.rec.kind]!.fields[f]!.ty.t !== "link")
      // A clash names its own fields, the likeliest first: when it starts, before how long it lasts.
      .toSorted((a, b) => (check.fields ? 0 : likely(mine.rec, a) - likely(mine.rec, b)));
    plain = !!best;
    const pick = best ?? (field ? undefined : named[0]);
    if (pick) [field, step] = [pick, mine.step];
  }
  const own = out.get(rec.id);
  if (!field && own && sent.has(rec.id))
    field = [...own.fields].find((f) => editable(rec, f) && rec.f[f] == null);
  // When what they typed is the slip, the others it was added up with are fine as they are.
  const fix = [...out.keys()].filter(
    (id) => !sent.has(id) && (!plain || clashing.has(id)) && (!e.see || e.see(find(s, id)!)),
  );
  // The record the rule sits on is the last thing to point at: its parts or its neighbours are closer.
  fix.sort((a, b) => Number(a === rec.id) - Number(b === rec.id));
  if (!fix.length && !field && !sent.has(rec.id)) fix.push(rec.id);
  return {
    no: check.say,
    rule: check.name,
    at: check.kind,
    ...(field ? { field } : {}),
    ...(step === undefined ? {} : { step }),
    ...(fix.length ? { fix: fix.slice(0, MOST) } : {}),
  };
}
