// roleProof.ts: shows from the formulas alone that what a role can't open or isn't shown changes nothing it sees or is told.
import {
  inside,
  ANY,
  type C,
  type CGrant,
  type CKind,
  type KindDef,
  type Node,
  type Read,
  type Rule,
  type Step,
  takenAgain,
  takenThrough,
  takenBy,
  walk,
} from "../lang.ts";
import { type Check, freshOnRepeat, isKept, linkSources } from "../engine.ts";
import { allReads, directReads, grantsBy, isLink, maySet, shows } from "../sight.ts";

// Answers go through `eyes`, so taking a hidden record away changes only who opens what, what is filled in or refused,
// and a value given in full. A link to a missing record is blank; only `blank`, `has`, sums and counts turn that around.
// `start` and `sets` are worked out over everything and kept, so what a role makes the app fill in is followed to
// wherever that person, with any other role they hold, could read it back. The search is there to prove this wrong.

type MoveDef = NonNullable<KindDef["moves"]>[string];
/**
 * What each word of a kind can do with something hidden. A new word doesn't compile until it has a line here, and
 * has to be followed below if it fills in, refuses or adds. One that isn't here makes a role unproven.
 */
const KIND_WORDS = {
  title: "names a field",
  words: "a label",
  only_if: "refuses",
  follows: "opens",
  posted: "refuses by kind alone",
  currency: "refuses",
  fields: "fills in, refuses",
  stages: "refuses",
  moves: "fills in, refuses",
  asks: "orders a form",
  tick: "names a move or a field",
  values: "shows",
  rules: "refuses",
  unique: "refuses, fills in",
  same: "asks",
  apart: "refuses",
  done: "read as a value",
  waits: "read as a value",
  repeats: "adds, fills in, refuses",
  prints: "names a page",
  takes: "maps what the app files here to fields",
} as const satisfies Record<keyof KindDef, string>;
const MOVE_WORDS = {
  from: "refuses",
  to: "names a stage",
  clears: "empties",
  asks: "refuses",
  offers: "fills in",
  sets: "fills in",
  makes: "adds, refuses",
  tap: "asks a person",
  on: "names a date",
  words: "a label",
  only_if: "refuses",
} as const satisfies Record<keyof MoveDef, string>;
/** Formula words this proof follows. Any other counts as standing on something hidden. */
const FOLLOWED: Record<Node["op"], true> = {
  lit: true,
  today: true,
  now: true,
  me: true,
  company: true,
  stage: true,
  currency: true,
  fact: true,
  field: true,
  value: true,
  via: true,
  this: true,
  group: true,
  bin: true,
  cmp: true,
  in: true,
  has: true,
  and: true,
  or: true,
  not: true,
  if: true,
  round: true,
  blank: true,
  days: true,
  workdays: true,
  add_workdays: true,
  workhours: true,
  add_workhours: true,
  state_of: true,
  days_in: true,
  agg: true,
};

const stepKind = (step: Step) => ("up" in step ? step.to : "down" in step ? step.down : step.all);

export type Hole = {
  /** Where it would show, as `roles.<role>.<kind>.<field>`. Two roles one person may hold are joined with +. */
  readonly at: string;
  readonly law: "hidden" | "told";
  readonly why: string;
};
export type RoleProof = {
  /** What could let something hidden through. None means nothing has to be tried. */
  readonly holes: ReadonlyArray<Hole>;
  /** Rules this role runs into that stand on something it can't open, as `kind.rule`. */
  readonly rests: ReadonlySet<string>;
  /** Fields of records it opens and isn't shown that a refusal can stand on, as `kind.field`. */
  readonly unshown: ReadonlySet<string>;
  /** What the card says about fields another Space added, which no `show` can name: copied to where this role sees them. */
  readonly copies: ReadonlyArray<string>;
  /** Kinds whose own access stands on records this role can't open. */
  readonly access: ReadonlyMap<string, ReadonlyArray<string>>;
};
type Watched = ReadonlyMap<string, ReadonlyArray<{ readonly check: Check }>>;

/** What somebody holding all of these roles can count on, whatever records there are. */
function holderOf(c: C, roles: ReadonlyArray<string>) {
  const opens = new Map<string, boolean>();
  const grants = (kind: string) => roles.flatMap((role) => grantsBy(c, role, kind));
  /** Whether they open every record of a kind there can be. */
  const isOpen = (kind: string): boolean => {
    const had = opens.get(kind);
    if (had !== undefined) return had;
    opens.set(kind, false);
    const k = c.kinds[kind];
    if (!k) return false;
    // A part that may be without its parent is then nobody's but the owner's.
    if (k.part && !k.fields[k.part.field]!.d.need) return false;
    const above = [...k.follows.map((f) => linkTo(k, f)), ...(k.part ? [k.part.to] : [])];
    const all =
      grants(kind).some((g) => !g.see) && above.every((to) => to !== undefined && isOpen(to));
    opens.set(kind, all);
    return all;
  };
  const passes = (steps: ReadonlyArray<Step>) => steps.map(stepKind).filter((to) => !isOpen(to));

  /** Whether a record they can't open may have a part in the answer. `sent` are links they filled in themselves. */
  const isShaky = (n: Node, sent?: ReadonlySet<string>): boolean => {
    if (!(n.op in FOLLOWED)) return true;
    if (n.op === "value") return isShaky(c.kinds[n.kind]!.values[n.name]!.node, sent);
    if (n.op === "agg") return !isOpen(n.kind) || inside(n).some((m) => isShaky(m));
    if (n.op === "via") return (!isOpen(n.to) && !sent?.has(n.link)) || isShaky(n.x);
    if (n.op === "currency") {
      let atKind = n.kind;
      let first = true;
      for (const link of n.cur.startsWith("@") ? n.cur.slice(1).split(".").filter(Boolean) : []) {
        const to = linkTo(c.kinds[atKind]!, link);
        if (!to) break;
        if (!isOpen(to) && !(first && sent?.has(link))) return true;
        atKind = to;
        first = false;
      }
      return false;
    }
    return inside(n).some((m) => isShaky(m, sent));
  };
  /** Without the hidden records the answer is the same or blank, never another. */
  const onlyBlanks = (n: Node): boolean => {
    if (!isShaky(n)) return true;
    if (n.op === "value") return onlyBlanks(c.kinds[n.kind]!.values[n.name]!.node);
    if (n.op === "blank" || n.op === "has" || n.op === "agg") return false;
    return inside(n).every(onlyBlanks);
  };
  /** Without the hidden records it never comes to this answer where it had another. */
  const neverTurns = (n: Node, to: string | number | boolean): boolean => {
    if (onlyBlanks(n)) return true;
    switch (n.op) {
      case "value":
        return neverTurns(c.kinds[n.kind]!.values[n.name]!.node, to);
      case "via":
        return neverTurns(n.x, to);
      case "and":
      case "or":
        return neverTurns(n.a, to) && neverTurns(n.b, to);
      case "not":
        return neverTurns(n.a, !to);
      case "blank":
        return to === false && onlyBlanks(n.a);
      case "has":
        return to === true && onlyBlanks(n.a) && onlyBlanks(n.b);
      case "if": {
        const could = (branch: Node) => branch.op !== "lit" || branch.v === to;
        return (
          (!could(n.a) || (neverTurns(n.c, true) && neverTurns(n.a, to))) &&
          (!could(n.b) || (neverTurns(n.c, false) && neverTurns(n.b, to)))
        );
      }
      case "in":
        return neverTurnsAny(n.a, n.of, n.not ? !to : !!to);
      case "cmp":
        if (n.b.op === "lit" && (n.o === "=" || n.o === "!="))
          return neverTurnsAny(n.a, [n.b.v], n.o === "=" ? !!to : !to);
        return to === true && (n.o === ">" || n.o === ">=") && !isShaky(n.b) && onlyFewer(n.a);
      default:
        return false;
    }
  };
  /** The same for coming to one of these, or to one of the others. */
  const neverTurnsAny = (n: Node, of: ReadonlyArray<string | number>, isOne: boolean): boolean => {
    if (isOne) return of.every((v) => neverTurns(n, v));
    return n.ty.t === "choice" && n.ty.of.every((v) => of.includes(v) || neverTurns(n, v));
  };
  const onlyFewer = (n: Node): boolean =>
    n.op === "value"
      ? onlyFewer(c.kinds[n.kind]!.values[n.name]!.node)
      : n.op === "agg" &&
        n.fn === "count" &&
        !n.from &&
        !n.to &&
        (!n.where || neverTurns(n.where, true));

  /**
   * Whether every record of this kind they open shows them this. `also` counts the other roles there are: one of
   * them could open a record for this person without showing it. `acting` is the grant that opened the record in
   * question, so what the others of its own role say of that kind is no matter.
   */
  const isGiven = (
    kind: string,
    name: string,
    also?: ReadonlyArray<CGrant>,
    acting?: CGrant,
  ): boolean => {
    const mates =
      acting && roles.map((one) => grantsBy(c, one, kind)).find((of) => of.includes(acting));
    const counts = (g: CGrant) => g === acting || !mates?.includes(g);
    const held = grants(kind).filter(counts);
    const gives = (g: CGrant) =>
      !c.kinds[kind]!.part && c.kinds[kind]!.values[name]
        ? g.full.has(name) || !!g.show?.has(name)
        : shows(c, g, kind, name);
    const giving = held.filter(gives);
    // One that hides it is no matter when another opens the same records and shows it.
    return [...held, ...(also ?? []).filter(counts)].every(
      (g) =>
        gives(g) ||
        giving.some((o) => !o.see || (!!g.see && JSON.stringify(o.see) === JSON.stringify(g.see))),
    );
  };
  /** The fields a formula reads off records they open and aren't shown. `own` settles the record it is on. */
  const unshown = (
    n: Node,
    kind: string,
    own: (name: string) => boolean,
    also?: (kind: string) => ReadonlyArray<CGrant>,
  ): string[] =>
    directReads(c, n, kind).flatMap((r) => {
      if (r.name === "today" || isLink(r)) return [];
      const isOwn = !r.steps.length && r.kind === kind;
      const value = c.kinds[r.kind]!.values[r.name];
      if (value) {
        const named = c.kinds[r.kind]!.part ? [] : grants(r.kind);
        if (named.length && isGiven(r.kind, r.name, also?.(r.kind))) return [];
        return unshown(value.node, r.kind, isOwn ? own : given(r.kind, also), also);
      }
      return (isOwn ? own(r.name) : isGiven(r.kind, r.name, also?.(r.kind)))
        ? []
        : [`${r.kind}.${r.name}`];
    });
  const given = (kind: string, also?: (kind: string) => ReadonlyArray<CGrant>) => (name: string) =>
    isGiven(kind, name, also?.(kind));
  return { roles, grants, isOpen, passes, isShaky, neverTurns, isGiven, unshown, given };
}
type Holder = ReturnType<typeof holderOf>;

const listed = (of: Iterable<string>) => [...new Set(of)].toSorted().join(", ");
const linkTo = (k: CKind, field: string): string | undefined => {
  const ty = k.fields[field]?.ty;
  return ty?.t === "link" ? ty.to : undefined;
};

/**
 * Whether a role may take a step that ends with the next one of a repeating record being made. A rolling date is
 * never moved by a step: the daily round moves it, as the owner.
 */
const mayRepeat = (k: CKind, may: (act: string) => boolean) =>
  !!k.repeat?.every && !k.repeat.roll && [...Object.keys(k.d.moves ?? {}), "edit"].some(may);
/** Other kinds whose next one may come of a change to this one, because their `when` goes by it. */
const bringsNext = (c: C, k: CKind) =>
  Object.values(c.kinds).filter(
    ({ repeat }) =>
      !!repeat?.every &&
      !repeat.roll &&
      repeat.reads.some((r) => r.kind === k.name && r.steps.length > 0),
  );

/** Whether the next one of a repeating record may be opened by a `see` this one wasn't. */
function opensNext(c: C, k: CKind, see: Node): boolean {
  // A date near its day moves on with it.
  const fresh = Object.values(k.fields).filter((f) => !isKept(k, f) || f.ty.t === "date");
  const reset = fresh.filter((f) => (f.d.auto && !f.start) || freshOnRepeat(k, f));
  const emptied = new Set(reset.map((f) => f.name));
  const isOf = (n: Node, changed: (name: string) => boolean) =>
    allReads(c, n, k.name).some(({ steps, name }) => {
      const [step] = steps;
      return step ? !("up" in step) || changed(step.up) : changed(name);
    });
  const changes = new Set(["stage", ...Object.keys(k.facts), ...fresh.map((f) => f.name)]);
  if (isOf(see, (name) => changes.has(name) && !emptied.has(name))) return true;
  // Something emptied opens nothing, unless it is asked whether it is empty.
  const asks = (n: Node): boolean => {
    if (!isOf(n, (name) => emptied.has(name))) return false;
    if (n.op === "value") return asks(c.kinds[n.kind]!.values[n.name]!.node);
    return n.op === "blank" || n.op === "has" || n.op === "agg" || inside(n).some(asks);
  };
  return asks(see);
}

/** What a role may do to a kind, as the engine allows it: parts are changed by whoever may edit what they belong to. */
const actsOn = (c: C, g: CGrant, kind: string) => {
  const isPart = !!c.kinds[kind]!.part;
  return (act: string) => (isPart ? g.do.has("edit") || g.do.has("add") : g.do.has(act));
};

type Fill = {
  readonly kind: string;
  readonly field: string;
  /** "add", or the move that does it. */
  readonly by: string;
  /** What they do to fill it in, as in "add tasks". */
  readonly does: string;
  readonly from: string;
  /** Set when all of it comes from fields other Spaces added. No role can be shown those, so nobody chose to hide them. */
  readonly added?: string;
  /** The formula, when it is asked of the very record it fills in. */
  readonly node?: Node;
};
/** Fields the app fills in when this role acts, from something the holder can't open or isn't shown. */
function fillsOf(c: C, role: string, by: Holder, also?: (kind: string) => ReadonlyArray<CGrant>) {
  const fills: Fill[] = [];
  const acting = Object.values(c.kinds).flatMap((k) =>
    grantsBy(c, role, k.name).map((grant) => [k, grant] as const),
  );
  for (const [k, grant] of acting) {
    if (!grant.do.size) continue;
    const may = actsOn(c, grant, k.name);
    /** `on` is the kind the formula is asked of, and `into` the one it fills in, where they aren't this kind. */
    const note = (
      act: string,
      field: string,
      node: Node,
      own: (name: string) => boolean,
      sent?: ReadonlySet<string>,
      { on = k.name, into = k.name }: { readonly on?: string; readonly into?: string } = {},
    ) => {
      const hidden = by.isShaky(node, sent)
        ? allReads(c, node, on).flatMap((r) => by.passes(r.steps))
        : [];
      const fields = by.unshown(node, on, own, also);
      const earlier = fills.filter((f) => f.kind === on && f.by === act);
      const through = allReads(c, node, on).flatMap((r) =>
        r.steps.length ? [] : earlier.filter((f) => f.field === r.name),
      );
      if (!by.isShaky(node, sent) && !fields.length && !through.length) return;
      const isAdded =
        !by.isShaky(node, sent) &&
        through.every((f) => f.added) &&
        fields.every((f) => {
          const [at = "", name = ""] = f.split(".");
          return !!c.kinds[at]?.fields[name]?.from;
        });
      const from = [
        ...(hidden.length ? [`${listed(hidden)} they can't open`] : []),
        ...(fields.length ? [`${listed(fields)}, which they aren't shown`] : []),
        ...through.map((f) => f.from),
      ];
      fills.push({
        kind: into,
        field,
        by: act,
        does:
          act === "repeat"
            ? `change ${k.name} until the next one is made`
            : act === "add" || act === "change"
              ? `${act} ${k.name}`
              : `"${act}" ${k.name}`,
        from: listed(from) || "something hidden",
        ...(on === into ? { node } : {}),
        ...(isAdded
          ? { added: listed([...fields, ...through.flatMap((f) => f.added ?? [])]) }
          : {}),
      });
    };
    // Whoever opens a record opens what it follows or is part of.
    const tied = new Set([...k.follows, ...(k.part ? [k.part.field] : [])]);
    if (may("add")) {
      const sent = new Set(
        Object.values(k.fields)
          .filter((f) => !f.start && maySet(c, grant, k.name, f.name))
          .map((f) => f.name),
      );
      for (const f of Object.values(k.fields)) {
        if (!f.start) continue;
        // Draft checks each source even when another start supplied it.
        const checked = new Set([...sent, ...linkSources(k, f)]);
        note("add", f.name, f.start, () => true, checked);
      }
    }
    const own0 = (f: string) => by.isGiven(k.name, f, also?.(k.name), grant);
    const relinks = Object.values(k.fields).filter(
      (f) =>
        f.ty.t === "link" &&
        ((may("edit") && maySet(c, grant, k.name, f.name)) ||
          Object.keys(k.d.moves ?? {}).some(
            (move) => may(move) && takenBy(k, move).includes(f.name),
          )),
    );
    const links = new Set(relinks.map(({ name }) => name));
    for (const { name, node } of takenAgain(k, links)) note("change", name, node, own0, links);
    const isShown = (kind: string) => (f: string) =>
      by.isGiven(kind, f, also?.(kind), kind === k.name ? grant : undefined);
    for (const move of Object.keys(k.d.moves ?? {})) {
      if (!may(move)) continue;
      // The stage is already the one the move goes to.
      const own = (f: string) => f === "stage" || f === "changed_at" || isShown(k.name)(f);
      for (const { name, node } of k.sets[move] ?? []) note(move, name, node, own, tied);
      const mk = k.makes[move];
      if (!mk) continue;
      // They add it themselves, so a link it is given has to be to a record they open.
      const made = (into: string, filled: ReadonlyArray<string>) => {
        const given = new Set(filled);
        for (const f of Object.values(c.kinds[into]!.fields))
          if (f.start && !given.has(f.name))
            note(move, f.name, f.start, () => true, given, { on: into, into });
      };
      if (mk.each) {
        const { kind: row, field } = mk.each;
        const above = new Set(c.kinds[row]!.follows);
        for (const { name, node } of mk.with) {
          note(move, name, node, isShown(row), above, { on: row, into: mk.kind });
          walk(node, (one) => {
            if (one.op === "this") note(move, name, one.x, own, tied, { into: mk.kind });
          });
        }
        made(mk.kind, [...mk.with.map(({ name }) => name), field, ...(mk.link ? [mk.link] : [])]);
        continue;
      }
      for (const { name, node } of mk.with) note(move, name, node, own, tied, { into: mk.kind });
      made(mk.kind, [...mk.with.map(({ name }) => name), ...(mk.link ? [mk.link] : [])]);
      if (!mk.parts) continue;
      const { from, to, fromField, toField, where } = mk.parts;
      // Which of them were copied shows on what was made, just as a field of it would.
      if (where)
        note(move, toField, where, isShown(from), new Set([fromField]), { on: from, into: to });
      for (const { name, node } of mk.parts.with)
        note(move, name, node, isShown(from), new Set([fromField]), { on: from, into: to });
      made(to, [...mk.parts.with.map(({ name }) => name), toField]);
    }
    for (const next of [...(mayRepeat(k, may) ? [k] : []), ...bringsNext(c, k)]) {
      // The next one takes over what this one holds, and what the app fills in starts afresh. It is new, and theirs.
      const own = (f: string) => f === "stage" || !!next.facts[f] || isShown(next.name)(f);
      const above = new Set([...next.follows, ...(next.part ? [next.part.field] : [])]);
      const every = next.fields[next.repeat!.every!]!;
      const step: Node = { op: "field", kind: next.name, name: every.name, ty: every.ty };
      const at = { on: next.name, into: next.name };
      note("repeat", next.repeat!.on, step, own, above, at);
      for (const f of Object.values(next.fields))
        if (f.start && !isKept(next, f)) note("repeat", f.name, f.start, own, above, at);
    }
    // The record that loses its place is one they open and may edit, or the whole request is refused.
    if (k.unique?.takesOver && may("edit"))
      for (const { name, node } of k.unique.takesOver)
        note("change", name, node, isShown(k.name), tied);
  }
  return fills;
}

/** A test on the record a link leads to, as the record with the link asks it. */
const liftedTo = (n: Node, link: string, to: string): string | undefined => {
  const lift = (m: Node): Node | undefined => {
    if (["lit", "me", "today", "now", "company"].includes(m.op)) return m;
    if (["field", "stage", "fact", "value"].includes(m.op))
      return { op: "via", link, to, x: m, ty: m.ty };
    if (m.op !== "cmp" && m.op !== "has") return undefined;
    const [a, b] = [lift(m.a), lift(m.b)];
    return a && b && { ...m, a, b };
  };
  const out = lift(n);
  return out && JSON.stringify(out);
};
const testsIn = (n: Node): Node[] => (n.op === "and" ? [...testsIn(n.a), ...testsIn(n.b)] : [n]);
/** The formula a field was always taken by, when that is how this fill did. */
const alwaysBy = (k: CKind, fill: Fill) => {
  const taken = takenThrough(k).find((one) => one.name === fill.field);
  const isSame = !!fill.node && JSON.stringify(taken?.node) === JSON.stringify(fill.node);
  return isSame ? taken : undefined;
};
/**
 * Whether what the app took through a link is no news to whoever sees it by this grant: the grant opens
 * a record only when they open the one its link leads to as well, and are shown there what was taken.
 * It is always that one's: when the link changes it is taken again.
 */
function isTheirs(c: C, held: Holder, grant: CGrant, k: CKind, fill: Fill): boolean {
  const taken = fill.kind === k.name ? alwaysBy(k, fill) : undefined;
  if (!taken) return false;
  const opening = new Set(grant.see ? testsIn(grant.see).map((one) => JSON.stringify(one)) : []);
  return allReads(c, taken.node, k.name).every((r) => {
    if (r.name === "today") return true;
    const [step, more] = r.steps;
    if (!step) return shows(c, grant, k.name, r.name);
    if (more || !("up" in step)) return false;
    const to = c.kinds[step.to]!;
    if (to.follows.length || to.part) return false;
    return held.grants(to.name).some((g) => {
      const see = g.see && liftedTo(g.see, step.up, to.name);
      return shows(c, g, to.name, r.name) && (!g.see || (!!see && opening.has(see)));
    });
  });
}
/** The same for a value of the record the link leads to, when it reads only those linking to it. */
function isOnTheirs(c: C, grant: CGrant, on: CKind, node: Node, fill: Fill): boolean {
  const taken = alwaysBy(c.kinds[fill.kind]!, fill);
  if (!taken || taken.links.size !== 1) return false;
  const isIts = allReads(c, taken.node, fill.kind).every(({ steps: [step, more], kind, name }) =>
    step
      ? !more && "up" in step && kind === on.name && shows(c, grant, on.name, name)
      : name === "today" || taken.links.has(name),
  );
  const reading = allReads(c, node, on.name).filter(
    (r) => r.kind === fill.kind && r.name === fill.field,
  );
  return (
    isIts &&
    reading.every(
      ({ steps: [step, more] }) => !more && !!step && "down" in step && taken.links.has(step.link),
    )
  );
}

/** What can shut one of these, or what it is part of. */
const closingsOver = (c: C, k: CKind): ReadonlyArray<Rule> => [
  ...k.closings.map((one) => one.rule),
  ...(k.part ? closingsOver(c, c.kinds[k.part.to]!) : []),
];
/** Kinds whose records can stand in the way of removing one of these: they link to it, or to a part of it. */
const linkedFrom = (c: C, k: CKind): ReadonlyArray<string> =>
  Object.values(c.kinds).flatMap((other) => [
    ...(other.part?.to === k.name ? linkedFrom(c, other) : []),
    ...(Object.values(other.fields).some(
      ({ name, ty }) =>
        (ty.t === "link" || ty.t === "links") &&
        (ty.to === k.name || ty.to === ANY) &&
        other.part?.field !== name,
    )
      ? [other.name]
      : []),
  ]);

export function proveRole(c: C, role: string, when: Watched): RoleProof {
  const holes = new Map<string, Hole>();
  const copies = new Map<string, string>();
  const alone = holderOf(c, [role]);
  const mine = Object.values(c.kinds).filter((k) => grantsBy(c, role, k.name).length > 0);
  for (const k of Object.values(c.kinds)) {
    const isNew =
      Object.keys(k.d).find((word) => !(word in KIND_WORDS)) ??
      Object.values(k.d.moves ?? {})
        .flatMap((move) => Object.keys(move))
        .find((word) => !(word in MOVE_WORDS));
    if (isNew)
      holes.set(`${k.name} words`, {
        at: `roles.${role}.${k.name}`,
        law: "told",
        why: `The check can't follow what "${isNew}" on ${k.name} would tell ${role}.`,
      });
  }

  const access = new Map<string, ReadonlyArray<string>>();
  for (const k of mine) {
    for (const { see, at } of k.part ? [] : grantsBy(c, role, k.name)) {
      if (!see) continue;
      const through = [...new Set(allReads(c, see, k.name).flatMap((r) => alone.passes(r.steps)))];
      if (through.length)
        access.set(k.name, [...new Set([...(access.get(k.name) ?? []), ...through])]);
      if (!alone.neverTurns(see, true))
        holes.set(`${at} see`, {
          at: `${at}.see`,
          law: "hidden",
          why: `${role} could open ${k.name} only because of ${listed(through)} they can't open. Write \`see\` so that one more of those never gives access, or let ${role} open all of them.`,
        });
    }
  }

  /** Says where a person with these roles could read back what this role made the app fill in. */
  const follow = (held: Holder, fills: ReadonlyArray<Fill>, isAny = false) => {
    const who = held.roles[1]
      ? `someone who is both ${held.roles.join(" and ")}${isAny ? " and holds a third role" : ""}`
      : role;
    const all = held.roles.join("+");
    const add = (kind: string, name: string, fill: Fill, how: string, fix: string) => {
      const key = `${kind}.${name}`;
      if (holes.has(key)) return;
      if (fill.added) {
        if (!copies.has(key))
          copies.set(key, `${who} will see ${fill.added} where ${key} is filled in from it`);
        return;
      }
      holes.set(key, {
        at: `roles.${all}.${key}`,
        law: "told",
        why: `${role} can ${fill.does}, which fills in ${fill.kind}.${fill.field} from ${fill.from}. Then ${who} ${how}. ${fix}, fill ${fill.field} from something ${role} is shown, or show ${role} what it is filled from.`,
      });
    };
    const from = (g: CGrant, kind: string) =>
      `${held.roles.find((one) => grantsBy(c, one, kind).includes(g))}'s`;
    for (const fill of fills) {
      const isPart = !!c.kinds[fill.kind]!.part;
      const own = c.kinds[fill.kind]!;
      const shown = held
        .grants(fill.kind)
        .find((g) => shows(c, g, fill.kind, fill.field) && !isTheirs(c, held, g, own, fill));
      if (shown)
        add(
          fill.kind,
          fill.field,
          fill,
          `is shown ${fill.field}`,
          isPart
            ? `A part shows all its fields, so use \`follows\` instead of \`part\` on ${fill.kind} and leave ${fill.field} out of \`show\``
            : `Leave ${fill.field} out of ${from(shown, fill.kind)} \`show\``,
        );
      // What is worked out from a field they are shown tells them nothing more.
      if (shown) continue;
      const reads = (node: Node, kind: string) =>
        allReads(c, node, kind).some((r) => r.kind === fill.kind && r.name === fill.field);
      for (const k of Object.values(c.kinds)) {
        if (k.part) continue;
        for (const g of held.grants(k.name)) {
          for (const v of [...(g.show ?? []), ...g.full])
            if (
              k.values[v] &&
              reads(k.values[v].node, k.name) &&
              !isTheirs(c, held, g, k, fill) &&
              !isOnTheirs(c, g, k, k.values[v].node, fill)
            )
              add(
                k.name,
                v,
                fill,
                `is shown ${k.name}.${v}, worked out from it`,
                `Leave ${v} out of ${from(g, k.name)} \`show\``,
              );
          const isFollowed = k.name === fill.kind && k.follows.includes(fill.field);
          if (isFollowed || (g.see && reads(g.see, k.name)))
            add(
              k.name,
              "see",
              fill,
              `opens ${k.name} by it`,
              isFollowed
                ? `Take ${fill.field} out of \`follows\` on ${k.name}`
                : `Take ${fill.field} out of ${from(g, k.name)} \`see\` on ${k.name}`,
            );
        }
      }
    }
  };
  const fills = fillsOf(c, role, alone);
  follow(alone, fills);
  // One person may hold several roles, and what one lets them do another may show. Two are enough: a third only opens
  // more, except that it may open a record without showing a field of it, which `also` counts.
  const also = (kind: string) => Object.keys(c.roles).flatMap((other) => grantsBy(c, other, kind));
  const held = Object.keys(c.roles).flatMap((other) =>
    other === role ? [] : [holderOf(c, [role, other])],
  );
  for (const both of held) follow(both, fillsOf(c, role, both));
  for (const both of held) {
    const wider = fillsOf(c, role, both, also);
    fills.push(...wider);
    follow(both, wider, true);
  }

  const rests = new Set<string>();
  const unshown = new Set<string>();
  const acting = mine.flatMap((k) => grantsBy(c, role, k.name).map((grant) => [k, grant] as const));
  for (const [k, grant] of acting) {
    if (!grant.do.size) continue;
    const may = actsOn(c, grant, k.name);
    const filled = new Set(fills.filter((f) => f.kind === k.name).map((f) => f.field));
    const own = (name: string) => alone.isGiven(k.name, name, undefined, grant);
    const missed = (r: Read, isOwn = true) =>
      !!r.kind &&
      !isLink(r) &&
      r.name !== "today" &&
      !(isOwn && !r.steps.length ? own(r.name) : alone.isGiven(r.kind, r.name))
        ? [`${r.kind}.${r.name}`]
        : [];
    /** Whether a rule is only ever about the record they change, so what it reads there is what this grant shows. */
    const isOnIt = (check: Check | Rule) =>
      check.kind === k.name &&
      !("compares" in check && check.compares) &&
      !check.reads.some((r) => r.steps.some((step) => stepKind(step) === k.name));
    const asked = [
      ...Object.entries(k.only).flatMap(([step, rules]) => (may(step) ? rules : [])),
      ...(mayRepeat(k, may) && !may("add") ? (k.only.add ?? []) : []),
      ...(may("add") || mayRepeat(k, may) ? k.rules : []),
      ...closingsOver(c, k),
      ...bringsNext(c, k).flatMap((next) => [...(next.only.add ?? []), ...next.rules]),
      ...[...when].flatMap(([key, watching]) =>
        key.startsWith(`${k.name}.`) ? watching.map((w) => w.check) : [],
      ),
    ];
    // What they change is open to them before and after, and so is any other that shares all its `see` goes by.
    const seesBy = grant.see ? allReads(c, grant.see, k.name).filter((r) => r.kind) : [];
    const staysOpen = (check: Check | Rule) => {
      if (check.kind !== k.name || check.reads.some((r) => r.steps.length)) return false;
      const by = check.name === "unique" ? [k.unique?.fields ?? []] : (k.apart?.by ?? []);
      if (!("compares" in check && check.compares)) return true;
      return by.every((shared) => seesBy.every((r) => !r.steps.length && shared.includes(r.name)));
    };
    for (const check of asked)
      if (
        (!alone.isOpen(check.kind) && !staysOpen(check)) ||
        check.reads.some(
          (r) => alone.passes(r.steps).length || (r.kind === k.name && filled.has(r.name)),
        )
      )
        rests.add(`${check.kind}.${check.name}`);
      else
        for (const field of check.reads.flatMap((r) => missed(r, isOnIt(check))))
          unshown.add(field);

    // Adding one is refused when they couldn't open it afterwards.
    if (may("add") && grant.see)
      for (const field of allReads(c, grant.see, k.name).flatMap((r) =>
        r.steps.length ? missed(r) : [],
      ))
        unshown.add(field);
    const tell = (name: string) => {
      if (!own(name)) unshown.add(`${k.name}.${name}`);
    };
    const moves = Object.entries(k.d.moves ?? {}).filter(([move]) => may(move));
    for (const [move] of moves) {
      const mk = k.makes[move];
      if (!mk) continue;
      if (mk.once && !alone.isOpen(mk.kind)) rests.add(`${mk.kind}.once`);
      // It is refused when what is filled in doesn't fit, so each such field can tell one yes or no.
      for (const kind of [mk.kind, ...(mk.parts ? [mk.parts.to] : [])])
        if (fills.some((f) => f.kind === kind && f.by === move)) rests.add(`${kind}.needs`);
    }
    if (k.unique?.takesOver && !alone.isOpen(k.name)) rests.add(`${k.name}.unique`);
    // Taking their own record away again is refused while something links to it, seen or not.
    if (
      !k.d.posted &&
      may(k.part ? "edit" : "add") &&
      linkedFrom(c, k).some((of) => !alone.isOpen(of))
    )
      rests.add(`${k.name}.linked`);
    for (const next of [...(mayRepeat(k, may) ? [k] : []), ...bringsNext(c, k)]) {
      const { on, every, when } = next.repeat!;
      // A move says which step it leads to. An edit only makes the next one when `when` reads more than the step.
      const isByEdit =
        next !== k ||
        (may("edit") &&
          allReads(c, when!, k.name).some((r) => r.steps.length || r.name !== "stage"));
      // Someone who opens none of these is told nothing by one more of them.
      for (const by of [alone, ...held].filter((one) => one.grants(next.name).length > 0)) {
        const mine = (name: string) =>
          next === k && by === alone ? own(name) : by.isGiven(next.name, name);
        // Without a day or a number of days above zero there is no next one.
        const stops = [on, every!].filter((name) => {
          const f = next.fields[name]!;
          return !mine(name) && (!f.d.need || f.ty.t === "num");
        });
        const hidden = by.isShaky(when!)
          ? allReads(c, when!, next.name).flatMap((r) => by.passes(r.steps))
          : [];
        const fields = [
          ...by.unshown(when!, next.name, (f) => (f === "stage" && !isByEdit) || mine(f)),
          ...stops.map((name) => `${next.name}.${name}`),
        ];
        const who = by.roles.join(" and ");
        // Seeing the next one appear, or not, tells what that stands on.
        if ((hidden.length || fields.length) && !holes.has(`${next.name} repeats`))
          holes.set(`${next.name} repeats`, {
            at: `roles.${by.roles.join("+")}.${next.name}`,
            law: "told",
            why: `${role} can change ${k.name}, and whether the next one${next === k ? "" : ` of the ${next.name}`} is made turns on ${[...(hidden.length ? [`${listed(hidden)} they can't open`] : []), ...(fields.length ? [`${listed(fields)}, which they aren't shown`] : [])].join(" and ")}. Write \`repeats\` from what ${who} is shown on the record, or show ${who} what it stands on.`,
          });
        // Whoever acts opens their own kind already: with a second role they are only shown more.
        if (by === alone) break;
      }
      for (const both of next.part ? [] : held) {
        const given = both.given(next.name, also);
        const names = (g: CGrant) => [...(g.show ?? Object.keys(next.fields)), ...g.full];
        const by = both
          .grants(next.name)
          .find((g) => g.see && opensNext(c, next, g.see) && !names(g).every(given));
        if (!by) continue;
        const other = both.roles[1]!;
        holes.set(`${next.name} repeats ${other}`, {
          at: `roles.${both.roles.join("+")}.${next.name}`,
          law: "told",
          why: `When ${role} changes ${k.name} until the next one is made, someone who is both ${role} and ${other} may open the next one where they couldn't be shown all of this one: ${listed(names(by).filter((name) => !given(name)))}. Write that \`see\` from what stays the same on the next one, or have both roles show the same.`,
        });
      }
    }
    for (const { d, name } of Object.values(k.fields)) {
      if ((d.need || d.need_at?.length) && filled.has(name)) rests.add(`${k.name}.needs`);
      if (d.need_at && (may("edit") || moves.some(([, m]) => d.need_at!.includes(m.to))))
        tell(name);
    }
    if (k.same && may("add")) {
      const { fields, where, reads } = k.same;
      if (fields.some((f) => filled.has(f)) || (where && alone.isShaky(where)))
        rests.add(`${k.name}.same`);
      else for (const field of reads.flatMap((r) => missed(r))) unshown.add(field);
      fields.forEach(tell);
    }
    // A step decides which moves there are, whether an edit is let in, and what an edit may leave empty.
    const matters =
      Object.values(k.d.stages ?? {}).some((stage) => stage?.locks) ||
      Object.values(k.fields).some((f) => f.d.need_at);
    if (moves.length || (may("edit") && matters)) tell("stage");
    const sent = new Set(Object.keys(k.fields).filter((f) => maySet(c, grant, k.name, f)));
    for (const f of Object.values(k.fields)) {
      if (f.ty.t !== "money" || !f.ty.cur.startsWith("@") || !sent.has(f.name)) continue;
      const node: Node = { op: "currency", kind: k.name, cur: f.ty.cur, ty: { t: "text" } };
      const tied = [...k.follows, ...(k.part ? [k.part.field] : [])];
      const isChanged = !k.d.posted && (may("edit") || moves.length > 0);
      if (alone.isShaky(node, new Set(isChanged ? tied : [...tied, ...sent])))
        rests.add(`${k.name}.currency`);
    }
  }
  return { holes: [...holes.values()], copies: [...copies.values()], rests, unshown, access };
}
