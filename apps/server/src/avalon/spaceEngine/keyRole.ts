/*
 * What an owner's coding agent key opens: all but what is somebody's private matter. It reads what a
 * person with every role, but no part in the record, could. Beyond that it reads what those with a
 * part in it do, only where every mark that hides one is unset, and what opens by sharing is shared.
 */
import { everyName } from "./asleep.ts";
import { asksWho, grantsIn, named, type C, type CGrant, type Node, type T } from "./lang.ts";
import { cx, empty, run, type Rec, type State } from "./reader.ts";
import { allReads, seer, topKind } from "./sight.ts";
import { all, ALWAYS, any, truthOf, type Truth } from "./truth.ts";
import type { Who } from "./types.ts";

/** Held by an owner's key alone. No Space writes it and nobody is offered it. */
const KEY_ROLE = "key:owner";
/** An owner as their key reads for them. */
export const throughKey = (id: string): Who => ({ id, owner: false, roles: [KEY_ROLE] });

const NOBODY = "nobody";
const BOOL: T = { t: "bool" };
const YES_NO = ["yes", "no"];
const isYesNo = (ty: T): boolean =>
  ty.t === "bool" || (ty.t === "choice" && ty.of.every((one) => YES_NO.includes(one)));

const NEVER = any([]);
const known = (holds: boolean) => (holds ? ALWAYS : NEVER);
const is = (a: Truth, b: Truth) => a.key === b.key;
const truth = (n: Node): Truth => truthOf(n, () => undefined);
const not = (a: Node): Node => ({ op: "not", a, ty: BOOL });
/** One and one, which are the same or never are. */
const ones = (o: "=" | "!="): Node => {
  const one: Node = { op: "lit", v: 1, ty: { t: "num" } };
  return { op: "cmp", o, day: false, a: one, b: one, ty: BOOL };
};
const nodeOf = (some: Truth): Node => {
  if (some.t === "test") return some.node;
  const op = some.t === "all" ? "and" : "or";
  const parts = some.of.map(nodeOf);
  if (parts.length === 0) return ones(op === "and" ? "=" : "!=");
  return parts.reduce((a, b) => ({ op, a, b, ty: BOOL }));
};

type Joins = "and" | "or";
type Via = { readonly link: string; readonly to: string };
/** One way of reading a rule, by its parts: those that go by who is asking, and the rest. */
type Reading<X> = {
  readonly known: (holds: boolean) => X;
  readonly both: (op: Joins, a: X, b: X) => X;
  readonly asked: (test: Node, yes: boolean, kind: string) => X;
  readonly open: (test: Node, yes: boolean, kind: string) => X;
  readonly through: (via: Via, x: X, kind: string) => X;
};
const both = (op: Joins, a: Truth, b: Truth): Truth => (op === "and" ? all([a, b]) : any([a, b]));
const through = ({ link, to }: Via, x: Truth): Truth =>
  is(x, NEVER) ? x : truth({ op: "via", link, to, x: nodeOf(x), ty: BOOL });

/** The same for every record, so it may be asked beyond a link. */
const STEADY: ReadonlySet<Node["op"]> = new Set(["lit", "me", "today", "now", "company"]);
/** A test of one thing a link leads to, asked there instead. */
const beyond = (n: Node): { readonly via: Via; readonly test: Node } | undefined =>
  (n.op === "in" || (n.op === "cmp" && STEADY.has(n.b.op))) && n.a.op === "via"
    ? { via: n.a, test: { ...n, a: n.a.x } }
    : undefined;
const settled = (n: Node): boolean | undefined => {
  if (n.op === "in" && n.a.op === "lit") return n.of.includes(String(n.a.v)) !== n.not;
  if (n.op !== "cmp" || n.a.op !== "lit" || n.b.op !== "lit") return undefined;
  const [a, b] = [n.a.v, n.b.v];
  if (n.o === "=" || n.o === "!=") return (a === b) === (n.o === "=");
  return n.o === "<" || n.o === ">=" ? a < b === (n.o === "<") : a > b === (n.o === ">");
};

/** What makes a rule hold, or fail, with whatever goes by who is asking opened up. */
const reading = <X>(c: C, how: Reading<X>, n: Node, kind: string, yes = true): X => {
  const answer = settled(n);
  if (answer !== undefined) return how.known(answer === yes);
  if (!asksWho(c, n)) return how.open(n, yes, kind);
  return opened(c, how, n, kind, yes) ?? how.asked(n, yes, kind);
};
/** The same by what a test is made of. Undefined where it is made of no others. */
const opened = <X>(c: C, how: Reading<X>, n: Node, kind: string, yes: boolean): X | undefined => {
  const go = (m: Node, holds = yes) => reading(c, how, m, kind, holds);
  const either = (test: Node, a: Node, b: Node) =>
    how.both("or", how.both("and", go(test, true), go(a)), how.both("and", go(test, false), go(b)));
  switch (n.op) {
    case "and":
    case "or":
      return how.both((n.op === "and") === yes ? "and" : "or", go(n.a), go(n.b));
    case "not":
      return go(n.a, !yes);
    case "if":
      return either(n.c, n.a, n.b);
    case "value":
      return go(c.kinds[n.kind]!.values[n.name]!.node);
    case "via":
      return how.through(n, reading(c, how, n.x, n.to, yes), kind);
    case "cmp":
    case "in": {
      const { a } = n;
      if (a.op === "value") return go({ ...n, a: c.kinds[a.kind]!.values[a.name]!.node });
      if (a.op === "if" && a.ty.t !== "num" && a.ty.t !== "money")
        return either(a.c, { ...n, a: a.a }, { ...n, a: a.b });
      const past = beyond(n);
      if (past) return how.through(past.via, reading(c, how, past.test, past.via.to, yes), kind);
    }
  }
  return undefined;
};
const written = (test: Node, yes: boolean): Node => (yes ? test : not(test));

/** What holds for somebody with no part in the record. */
const forNobody = (c: C): Reading<Truth> => {
  const asNobody = (n: Node): Node => {
    if (!asksWho(c, n)) return n;
    if (n.op === "me") return { op: "lit", v: NOBODY, ty: n.ty };
    if (n.op === "value") return asNobody(c.kinds[n.kind]!.values[n.name]!.node);
    if (n.op === "agg" && n.fn === "count" && n.where && !n.by)
      if (is(reading(c, how, n.where, n.kind), NEVER)) return { op: "lit", v: 0, ty: n.ty };
    const parts = Object.entries(n).map(([name, part]) => [
      name,
      typeof part === "object" && "op" in part ? asNobody(part) : part,
    ]);
    return Object.fromEntries(parts) as Node;
  };
  const how: Reading<Truth> = {
    known,
    both,
    through,
    open: (test, yes) => truth(written(test, yes)),
    asked: (n, yes) => {
      // Whether it holds for a person the record names and for no one else.
      const isTheirs =
        (n.op === "has" && n.b.op === "me" && yes) ||
        (n.op === "cmp" && n.o === (yes ? "=" : "!=") && (n.a.op === "me" || n.b.op === "me"));
      if (isTheirs) return NEVER;
      const test = asNobody(n);
      const answer = settled(test);
      return answer === undefined ? truth(written(test, yes)) : known(answer === yes);
    },
  };
  return how;
};

/** Each yes or no in a test. How far a record has come, and whatever else it says, counts as met. */
const yesNosIn = (c: C, node: Node, yes = true): Truth => {
  switch (node.op) {
    case "and":
    case "or": {
      const op = (node.op === "and") === yes ? "and" : "or";
      return both(op, yesNosIn(c, node.a, yes), yesNosIn(c, node.b, yes));
    }
    case "not":
      return yesNosIn(c, node.a, !yes);
    case "value":
      return yesNosIn(c, c.kinds[node.kind]!.values[node.name]!.node, yes);
    case "cmp":
    case "in":
      return isYesNo(node.a.ty) ? truth(written(node, yes)) : ALWAYS;
    case "field":
    case "via":
    case "if":
      return truth(written(node, yes));
    default:
      return ALWAYS;
  }
};
/** Where a link leads nowhere, nothing at its end is marked. */
const isNone = ({ link, to }: Via, kind: string): Truth => {
  const a: Node = { op: "field", kind, name: link, ty: { t: "link", to } };
  return truth({ op: "blank", a, ty: BOOL });
};
/** What holds for those with a part in the record. */
const forTheirs = (c: C): Reading<Truth> => ({
  known,
  both,
  open: (test, yes) => yesNosIn(c, test, yes),
  asked: () => ALWAYS,
  through: (via, x, kind) => (is(x, ALWAYS) ? x : any([isNone(via, kind), through(via, x)])),
});

/** What one way into a record goes by, added together. */
const HIDES = 1;
const SHARES = 2;
const OTHER = 4;
const ASKS = 8;
const UNSURE = 16;
type Way = {
  readonly by: number;
  /** What a new record fails until somebody shares it. */
  readonly shares: Truth;
};
type Marks = {
  readonly ways: ReadonlyArray<Way>;
  /** Tests a new record passes until somebody marks it. */
  readonly hides: ReadonlyArray<Truth>;
};
const NO_WAY: Marks = { ways: [], hides: [] };
const way = (by: number, shares: Truth = ALWAYS): Marks => ({ ways: [{ by, shares }], hides: [] });
/** A rule with more ways in than this is not worked through. */
const MOST_WAYS = 64;
const joined = (op: Joins, a: Marks, b: Marks): Marks => {
  if (op === "and" && (a.ways.length === 0 || b.ways.length === 0)) return NO_WAY;
  const hides = [...a.hides, ...b.hides];
  if (op === "and" && a.ways.length * b.ways.length > MOST_WAYS)
    return { ways: [{ by: UNSURE, shares: ALWAYS }], hides };
  const ways =
    op === "or"
      ? [...a.ways, ...b.ways]
      : a.ways.flatMap((x) =>
          b.ways.map((y) => ({ by: x.by | y.by, shares: all([x.shares, y.shares]) })),
        );
  const alike = new Map<string, Way>();
  for (const one of ways) alike.set(`${one.by} ${one.shares.key}`, one);
  return { ways: [...alike.values()], hides };
};

/**
 * One new record of each kind with nothing filled in, its links empty or leading to such another, and
 * each yes or no as it starts or the other way round.
 */
const justAdded = (c: C, linked: boolean, isMarked = false): State => {
  const s = empty(c, "2000-01-01");
  const at = "2000-01-01T00:00";
  const idOf = (kind: string) => `${kind}:1`;
  const some = everyName(c.kinds).map((kind): Rec => {
    const { stages, fields } = c.kinds[kind]!;
    const links = linked ? everyName(fields) : [];
    const f = Object.fromEntries(
      links.flatMap((name) => {
        const { ty } = fields[name]!;
        return ty.t === "link" ? [[name, idOf(ty.to)]] : [];
      }),
    );
    const when = { at, changed: at, since: at };
    return {
      id: idOf(kind),
      kind,
      rev: 1,
      stage: stages[0] ?? "",
      cur: "",
      f,
      by: NOBODY,
      ...when,
    };
  });
  for (const rec of some) s.by[rec.kind] = [rec];
  for (const { kind, f } of some)
    for (const name of everyName(c.kinds[kind]!.fields)) {
      const { start } = c.kinds[kind]!.fields[name]!;
      if (start) f[name] = run(cx(c, s, NOBODY), start, s.by[kind]![0]);
      const said = YES_NO.indexOf(String(f[name]));
      if (isMarked && said !== -1) f[name] = YES_NO[1 - said]!;
    }
  return s;
};

const leadsNowhere = (n: Node, kind: string): ReadonlyArray<Truth> => {
  const past = beyond(n);
  if (!past) return [];
  const further = leadsNowhere(past.test, past.via.to).map((one) => through(past.via, one));
  return [isNone(past.via, kind), ...further];
};
type Added = {
  readonly fresh: ReadonlyArray<State>;
  readonly marked: State;
};
const marksOf = (c: C, isSomeones: boolean, added: Added): Reading<Marks> => {
  const filledIn = (n: Node, kind: string) =>
    allReads(c, n, kind).flatMap((read) => c.kinds[read.kind]?.fields[read.name]?.ty ?? []);
  // Somebody's own record may be kept or shared by any choice, others only by a yes or no.
  const isPick = (ty: T) => isYesNo(ty) || (isSomeones && ty.t === "choice");
  const how: Reading<Marks> = {
    known: (holds) => (holds ? way(0) : NO_WAY),
    both: joined,
    asked: (test, _, kind) => way(filledIn(test, kind).some(isPick) ? ASKS | UNSURE : ASKS),
    open: (n, yes, kind) => {
      const isEach = n.op === (yes ? "and" : "or") || n.op === "not" || n.op === "value";
      const parts = isEach ? opened(c, how, n, kind, yes) : undefined;
      if (parts) return parts;
      const reads = filledIn(n, kind);
      if (!reads.some(isPick)) return way(reads.length > 0 ? OTHER : 0);
      const test = written(n, yes);
      const holdsIn = (s: State) => run(cx(c, s, NOBODY), test, s.by[kind]![0]) === true;
      if (added.fresh.some(holdsIn)) {
        const hides = [any([...leadsNowhere(n, kind), truth(test)])];
        const isMark = reads.some(isYesNo) && !holdsIn(added.marked);
        return { ...way(isMark ? HIDES : OTHER), hides };
      }
      // It may ask that a record is shared and that nothing hides it, both at once.
      return opened(c, how, n, kind, yes) ?? way(SHARES, truth(test));
    },
    through: (via, x, kind) => ({
      ways: x.ways.map(({ by, shares }) => ({
        by,
        shares: is(shares, ALWAYS) ? shares : through(via, shares),
      })),
      hides: x.hides.map((one) => any([isNone(via, kind), through(via, one)])),
    }),
  };
  return how;
};

/** What a record has to be for a key to read it, from what each role asks. */
const keySees = (c: C, kind: string, sees: ReadonlyArray<Node>, added: Added): Truth => {
  const read = <X>(how: Reading<X>) => sees.map((see) => reading(c, how, see, kind));
  const plain = any(read(forNobody(c)));
  const isSomeones = sees.some((see) => asksWho(c, see));
  const { ways, hides } = read(marksOf(c, isSomeones, added)).reduce(
    (a, b) => joined("or", a, b),
    NO_WAY,
  );
  // A way in for others that no mark can shut is what somebody opens their own record by.
  const isOthers = ({ by }: Way) => !(by & (ASKS | HIDES)) && (by & (SHARES | OTHER)) !== 0;
  if (ways.some(({ by }) => by & UNSURE) || (isSomeones && ways.some(isOthers))) return plain;
  const shared = ways.filter(({ by }) => by & SHARES);
  const isOpen = shared.length === 0 || ways.some(({ by }) => by & HIDES && !(by & SHARES));
  const theirs = all([
    any(read(forTheirs(c))),
    ...hides,
    isOpen ? ALWAYS : any(shared.map((one) => one.shares)),
  ]);
  return any([plain, theirs]);
};

/**
 * The company with the role an owner's key reads by. A kind no role opens at all has nothing private
 * to anybody, and is an owner's as it stands.
 */
export const withKeyRole = (c: C): C => {
  const grants: Record<string, ReadonlyArray<CGrant>> = named();
  const added = {
    fresh: [justAdded(c, true), justAdded(c, false)],
    marked: justAdded(c, true, true),
  };
  for (const kind of Object.values(c.kinds)) {
    if (topKind(c, kind.name) !== kind.name) continue;
    const given = Object.values(c.roles).flatMap((role) => role[kind.name] ?? []);
    const sees = [...new Set(given.flatMap((grant) => grant.see ?? []))];
    const isAll = given.some((grant) => grant.see === undefined);
    // A Space in use may ask more of a record than this version can read.
    const isWhole = Object.keys(c.def.roles ?? {}).every((role) =>
      grantsIn(c.def, role).every(
        ([name, some]) =>
          name !== kind.name || [some].flat().length === c.roles[role]?.[name]?.length,
      ),
    );
    const opens =
      isAll || (isWhole && given.length === 0)
        ? ALWAYS
        : isWhole
          ? keySees(c, kind.name, sees, added)
          : any(sees.map((see) => reading(c, forNobody(c), see, kind.name)));
    if (is(opens, NEVER)) continue;
    grants[kind.name] = [
      {
        at: `roles.${KEY_ROLE}.${kind.name}`,
        see: is(opens, ALWAYS) ? undefined : nodeOf(opens),
        full: new Set(),
        fixed: new Set(),
        do: new Set(["add", "edit", "reverse", ...Object.keys(kind.d.moves ?? {})]),
      },
    ];
  }
  // Left out of every list of roles, so no screen, check or count takes it for one of theirs.
  const roles: C["roles"] = Object.defineProperty(named(Object.entries(c.roles)), KEY_ROLE, {
    value: grants,
  });
  return { ...c, roles };
};

/**
 * Of what one save wrote, the records that were or became somebody's private matter with it. Its
 * history keeps those changes from others, even once they can open the record.
 */
export const writtenHidden = (
  c: C,
  before: { readonly state: State; readonly rec: (id: string) => Rec | undefined },
  after: { readonly state: State; readonly wrote: ReadonlyArray<Rec> },
  who: Who,
): ReadonlySet<string> => {
  const key = throughKey(who.id);
  const [opened, opens] = [seer(c, before.state, key), seer(c, after.state, key)];
  return new Set(
    after.wrote.flatMap((rec) => {
      const was = before.rec(rec.id);
      return (was && opened && !opened(was)) || (opens && !opens(rec)) ? [rec.id] : [];
    }),
  );
};
