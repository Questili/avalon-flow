// decide(): what a request would write, or why not. Pure and in memory. It reads any compiled
// definition and knows no business.
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as Equal from "effect/Equal";
import { companyYearOf } from "./companyDetails.ts";
import { daysBetween, dayOfMonth, nextRepeatDate, TOO_FAR } from "./repeatDate.ts";
import {
  ANY,
  type C,
  type CGrant,
  type CKind,
  type Closing,
  type Field,
  type Makes,
  type Node,
  type Read,
  type Rule,
  type Step,
  linksOf,
  BIGGEST,
  takenAgain,
  takenBy,
  whoSet,
} from "./lang.ts";
import {
  compared,
  cx,
  curAt,
  find,
  addDate,
  largest,
  DECIMALS,
  homeOf,
  kindOfId,
  momentOf,
  run,
  type Cell,
  type Cx,
  type Rec,
  type State,
} from "./reader.ts";
import { holding, withRec } from "./recList.ts";
import { explain, missing, PLAIN, type Check, type Sent } from "./refuse.ts";
import { countedPast, countOf, isYearly, patternOf, readNumber, written } from "./serials.ts";
import {
  allReads,
  canHave,
  eyes,
  fieldFor,
  givers,
  grantsOf,
  knows,
  maySet,
  shows,
  showsLink,
  showsStep,
  topKind,
  type Eyes,
} from "./sight.ts";
import { kindWords, partLabel, stageLabel } from "./service/words.ts";
import { readText } from "./textShapes.ts";
import { atOnce, type Turns } from "./turns.ts";
import type { Cmd, Numbers, Refusal, Who } from "./types.ts";

export * from "./reader.ts";
export * from "./sight.ts";
export * from "./view.ts";
export { follow, PLAIN, type Check } from "./refuse.ts";
export type { Cmd, Who } from "./types.ts";

const NONE = "Not found.";
const UNRULED =
  "Nothing can be saved in Spaces now, because this version of Avalon Flow can't read all of their rules. An owner can put that right by publishing a corrected version.";
export const NUMBER_USED = "This number is already used.";
const NUMBER_UNSEEN =
  "A number here is already on a record you can't open, so nothing was saved. Ask an owner to do this.";
const APP_GIVES = "The app gives this number.";
/** `names` holds the ids of records a command named with `as`. */
export type Taken = { ok: true; state: State; wrote: Rec[]; names: Record<string, string> };
/**
 * `besides` comes with a number refused for a record they can't open: what would be saved but for
 * that. A try goes by it and says nothing, or one file of guesses would tell every number there is.
 */
export type Answer =
  | Taken
  | { ask: string[]; step: number; earlierStep?: number }
  | (Refusal & { at?: string; besides?: Taken });

type Watch = { check: Check; steps: Step[]; from: string };
const checks = new WeakMap<C, { all: Check[]; when: Map<string, Watch[]> }>();
const ruleCheck = (r: Rule): Check => {
  const holds = (x: Cx, e: Rec) => run(x, r.node, e) as boolean | null;
  return {
    kind: r.kind,
    name: r.name,
    place: r.at,
    reads: r.reads,
    say: r.say,
    ...(r.tell ? { tell: true } : {}),
    compares: false,
    holds,
    bad: (x, e) => holds(x, e) !== true,
    node: r.node,
  };
};
function clashCheck(
  k: CKind,
  name: string,
  given: {
    by: ReadonlyArray<string[]>;
    where?: Node | undefined;
    say: string;
    tell?: boolean;
    reads: Read[];
  },
  touching?: (x: Cx, r: Rec) => ((o: Rec) => boolean) | undefined,
): Check {
  const { by, where } = given;
  const counts = (x: Cx, r: Rec) => !where || run(x, where, r) === true;
  const clash = (x: Cx, r: Rec) => {
    const filled = by.filter((fields) => fields.every((f) => r.f[f] != null));
    if (!filled.length || !counts(x, r)) return [];
    const meets = touching ? touching(x, r) : () => true;
    if (!meets) return [];
    return x.s.by[k.name]!.filter(
      (o) =>
        o.id !== r.id &&
        !o.undone &&
        (!x.see || x.see(o)) &&
        filled.some((fields) => fields.every((f) => compared(k, o.f, f) === compared(k, r.f, f))) &&
        counts(x, o) &&
        meets(o),
    );
  };
  return {
    kind: k.name,
    name,
    place: name,
    reads: given.reads,
    say: given.say,
    ...(given.tell ? { tell: true } : {}),
    compares: true,
    holds: (x, r) => clash(x, r).length === 0,
    bad: (x, r) => clash(x, r).length > 0,
    clash,
  };
}
const midnight = (at: string) => (at.length === 10 ? `${at}T00:00` : at);
/**
 * When something is over. A day with no hour is over at the next midnight, and minutes added to it
 * change nothing; but a day reached by adding days is already the one after the last.
 */
function endOf(x: Cx, n: Node, r: Rec): string | null {
  const at = run(x, n, r) as string | null;
  if (at === null || at.length > 10) return at;
  if (n.op === "value") return endOf(x, x.c.kinds[n.kind]!.values[n.name]!.node, r);
  if (n.op === "if") return endOf(x, run(x, n.c, r) === true ? n.a : n.b, r);
  if (n.op === "bin") return at === run(x, n.a, r) ? endOf(x, n.a, r) : at;
  return addDate(at, 1, "days");
}
/** Why they couldn't open what they add: a field it needs for that and doesn't have, else the first they filled in. */
const sharedBy = (c: C, s: State, who: Who, rec: Rec, sent: ReadonlySet<string>) => {
  const { kind } = rec;
  const adding = grantsOf(c, who, kind).filter((g) => g.do.has("add"));
  const sees = adding.flatMap((g) => (g.see ? [g.see] : []));
  const absent = sees
    .map((see) => missing(cx(c, s, who.id), see, rec, true))
    .find((name) => name !== undefined && adding.some((g) => maySet(c, g, kind, name)));
  const no = "You can only add ones you could open afterwards.";
  if (absent !== undefined)
    return { no: `${no} ${fillIn(c.kinds[kind]!, absent)}`, at: kind, field: absent };
  const field = sees
    .flatMap((see) => allReads(c, see, kind))
    .find((r) => !r.steps.length && sent.has(r.name) && canHave(c, who, kind, r.name))?.name;
  return { no, ...(field === undefined ? {} : { at: kind, field }) };
};
/** Every rule in the company, and which changes make each worth asking again. */
export function checksOf(c: C) {
  const had = checks.get(c);
  if (had) return had;
  const all: Check[] = [];
  for (const k of Object.values(c.kinds)) {
    all.push(...k.rules.map(ruleCheck));
    if (k.unique) {
      const { fields } = k.unique;
      all.push({ ...clashCheck(k, "unique", { ...k.unique, by: [fields] }), fields });
    }
    const a = k.apart;
    if (a) {
      const timed = [a.from, a.to].some((n) => n.ty.t === "date" && n.ty.time);
      const span = (x: Cx, r: Rec) => {
        const from = run(x, a.from, r) as string | null;
        const to = timed ? endOf(x, a.to, r) : (run(x, a.to, r) as string | null);
        return from === null || to === null
          ? undefined
          : { from: timed ? midnight(from) : from, to: timed ? midnight(to) : to };
      };
      const check = clashCheck(k, "apart", a, (x, r) => {
        const own = span(x, r);
        if (!own) return undefined;
        return (o) => {
          const its = span(x, o);
          return its !== undefined && own.from < its.to && its.from < own.to;
        };
      });
      const shared = a.by.flat();
      const own = a.reads.filter((r) => !r.steps.length && k.fields[r.name]).map((r) => r.name);
      all.push({
        ...check,
        fields: [...new Set([...own.filter((f) => !shared.includes(f)), ...own])],
      });
    }
  }
  const when = new Map<string, Watch[]>();
  for (const check of all)
    for (const r of check.reads) {
      const key = `${r.kind}.${r.name}`;
      const watching = when.get(key) ?? [];
      when.set(key, watching);
      const steps = JSON.stringify(r.steps);
      if (!watching.some((w) => w.check === check && JSON.stringify(w.steps) === steps))
        watching.push({ check, steps: r.steps, from: check.kind });
    }
  const made = { all, when };
  checks.set(c, made);
  return made;
}
/** Walks a dependency path backwards: which records read this one through these steps? */
export function readers(s: State, r: Rec, steps: ReadonlyArray<Step>, from: string): Rec[] {
  let now = [r];
  for (let i = steps.length - 1; i >= 0 && now.length; i--) {
    const st = steps[i]!;
    const prior = steps[i - 1];
    let before = from;
    if (prior) before = "up" in prior ? prior.to : "down" in prior ? prior.down : prior.all;
    if ("up" in st) now = now.flatMap((t) => holding(s.by[before]!, st.up, t.id));
    else if ("down" in st) now = now.flatMap((t) => find(s, t.f[st.link]) ?? []);
    else now = s.by[before]!;
  }
  return now;
}
const differs = (a: Cell | undefined, b: Cell | undefined) =>
  JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
/** The rules worth asking again after one record changed, each with the record it sits on. */
export function affected(
  c: C,
  s0: State,
  s1: State,
  was: Rec | undefined,
  now: Rec,
): { check: Check; rec: Rec }[] {
  const { all, when } = checksOf(c);
  const hit = new Map<string, { check: Check; rec: Rec }>();
  const add = (check: Check, id: string) => {
    const rec = find(s1, id);
    if (rec && !rec.undone) hit.set(`${all.indexOf(check)}/${id}`, { check, rec });
  };
  const wholly = !was || was.undone !== now.undone;
  const k = c.kinds[now.kind]!;
  if (!was) for (const check of all) if (check.kind === now.kind) add(check, now.id);
  // How many there are changes with one more or one less, whatever it holds.
  const changed: string[] = wholly ? ["#"] : [];
  if (k.stages.length && (wholly || was!.stage !== now.stage)) changed.push("stage");
  for (const f of Object.keys(k.fields))
    if (wholly || differs(was!.f[f], now.f[f])) changed.push(f);
  for (const [name, node] of Object.entries(k.facts)) {
    const x = cx(c, s1);
    if (wholly || run(x, node, was!) !== run(x, node, now)) changed.push(name);
  }
  for (const name of changed)
    for (const { check, steps, from } of when.get(`${now.kind}.${name}`) ?? []) {
      for (const r of readers(s1, now, steps, from)) add(check, r.id);
      if (was) for (const r of readers(s0, was, steps, from)) add(check, r.id);
    }
  return [...hit.values()];
}
export const put = (s: State, r: Rec, fresh: boolean): State => ({
  ...s,
  by: {
    ...s.by,
    [r.kind]: withRec(s.by[r.kind]!, r, fresh),
  },
  n: fresh ? { ...s.n, [r.kind]: (s.n[r.kind] ?? 0) + 1 } : s.n,
});
/** The number the app would give next in a field, and the count it comes from. */
export const nextNumber = (k: CKind, { name, d }: CKind["fields"][string], s: State) => {
  const pattern = patternOf(d);
  const companyYear = isYearly(pattern) ? companyYearOf(s.today, s.company) : undefined;
  const count = countOf(k.name, name, companyYear);
  const n = (s.n[count] ?? 0) + 1;
  return { count, n, text: written(pattern, n, { today: s.today, companyYear }) };
};
/**
 * Gives the numbers the app counts out itself, on adding or at the move that asks for one. A number the
 * record `had` already is given then too, so nothing else can tell the two apart.
 */
const serials = (
  k: CKind,
  s: State,
  r: Rec,
  at: string | undefined,
  had: Readonly<Record<string, string>>,
): [State, Rec] => {
  const due = Object.values(k.fields).filter(
    (f) => f.d.type === "serial" && f.d.at === at && r.f[f.name] == null,
  );
  if (!due.length) return [s, r];
  const n = { ...s.n };
  const f = { ...r.f };
  for (const field of due) {
    const brought = had[field.name];
    if (brought !== undefined) {
      f[field.name] = brought;
      continue;
    }
    const next = nextNumber(k, field, { ...s, n });
    n[next.count] = next.n;
    f[field.name] = next.text;
  }
  return [
    { ...s, n },
    { ...r, f },
  ];
};

/** What one field holds: about twenty pages of text, or this many of anything. */
const LONGEST = 50_000;
const MOST = 500;
const DAY = /^\d{4}-\d\d-\d\d$/;
/** A person gives minutes. What the app writes may say more, to keep the order things came in. */
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::[0-5]\d(?:\.\d{1,3})?)?$/;
const real = (d: string) => addDate(d, 0, "days") === d.slice(0, 16);
type Openable = (r: Rec) => boolean;
const listOf = (v: Cell, one: (x: string) => string | undefined, none: string) => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return none;
  if (v.length > MOST) return `This is too many. Up to ${MOST} fit here.`;
  for (const x of v as string[]) {
    const bad = one(x);
    if (bad) return bad;
  }
  return undefined;
};
const fits = (k: CKind, s: State, name: string, v: Cell, may: Openable): string | undefined => {
  const f = k.fields[name];
  if (!f || !Object.hasOwn(k.fields, name)) return `There is no "${name}" here.`;
  if (v === null || v === undefined) return undefined;
  const { ty, d } = f;
  const text = (x: Cell) => {
    if (typeof x !== "string") return "This needs words.";
    if (x.length > LONGEST)
      return `This is too long. Up to ${LONGEST / 1000},000 characters fit here.`;
    const read = readText(d.as, x, s.company?.country);
    return "say" in read ? read.say : undefined;
  };
  const link = (x: Cell) => {
    const t = find(s, x);
    const to = ty.t === "link" || ty.t === "links" ? ty.to : "";
    return t && (t.kind === to || to === ANY) && !t.undone && may(t) ? undefined : NONE;
  };
  switch (ty.t) {
    case "num":
    case "money": {
      if (typeof v !== "number" || !Number.isFinite(v)) return "This needs a number.";
      if (ty.t === "money" && !Number.isInteger(v))
        return "This needs an amount in the smallest unit.";
      if (v < 0 && !d.signed) return "This can't be below zero.";
      const places = ty.places ?? 0;
      if (Math.abs(v) > BIGGEST || Math.abs(v) * 10 ** places > largest(places))
        return "This is too large.";
      if (Number(v.toFixed(places)) === v) return undefined;
      return places ? `This takes up to ${places} decimal places.` : "This needs a whole number.";
    }
    case "choice":
      return ty.of.includes(v as string) ? undefined : `Choose one of ${ty.of.join(", ")}.`;
    case "date": {
      const ok = typeof v === "string" && (DAY.test(v) || (ty.time && MOMENT.test(v))) && real(v);
      if (ok) return undefined;
      return ty.time
        ? "This needs a date and time, as in 2026-12-24T09:30."
        : "This needs a date, as in 2026-12-24.";
    }
    case "link":
      return link(v);
    case "links":
      return listOf(v, link, "This needs a list of records.");
    case "texts":
      return listOf(v, text, "This needs a list of words.");
    case "files":
      return listOf(v, () => undefined, "This needs a list of files.");
    case "people":
      return listOf(v, () => undefined, "This needs a list of people.");
    default:
      return text(v);
  }
};

/** What was sent as it is kept: nothing but spaces is left empty, and words with one way of being written get it. */
const tidied = (k: CKind, s: State, vals: Record<string, Cell>): Record<string, Cell> => {
  const one = (as: string | undefined, v: string) => {
    const read = v.length > LONGEST ? undefined : readText(as, v, s.company?.country);
    return read && "value" in read ? read.value : v;
  };
  return Object.fromEntries(
    Object.entries(vals).map(([name, v]) => {
      const field = k.fields[name];
      if (field?.ty.t === "text" && typeof v === "string" && !v.trim()) return [name, null];
      const as = field?.d.as;
      if (as === undefined) return [name, v];
      if (typeof v === "string") return [name, one(as, v)];
      return [name, Array.isArray(v) ? v.map((x) => (typeof x === "string" ? one(as, x) : x)) : v];
    }),
  );
};

/** The record that makes this one read-only: itself, or one it is part of. */
export const lockedBy = (c: C, s: State, r: Rec | undefined): Rec | undefined => {
  if (!r) return undefined;
  const k = c.kinds[r.kind]!;
  if (k.d.stages?.[r.stage]?.locks) return r;
  return k.part ? lockedBy(c, s, find(s, r.f[k.part.field])) : undefined;
};
/** That it is locked, and by which step: its own, or that of what it is part of. */
const lockedSay = (c: C, by: Rec, isOwn: boolean, isOpen: boolean) => {
  const k = c.kinds[by.kind]!;
  if (!isOwn && !isOpen) return "This is locked.";
  const what = isOwn ? "This" : `The ${kindWords(k.name, k.d as never).one.toLowerCase()} it is in`;
  return `${what} is at “${stageLabel(k, by.stage)}”, where nothing can be changed.`;
};
/** The closing that shuts this record, or one it is part of, and which of those. */
export const closedBy = (
  c: C,
  s: State,
  r: Rec | undefined,
): { readonly closing: Closing; readonly rec: Rec } | undefined => {
  if (!r) return undefined;
  const k = c.kinds[r.kind]!;
  const x = cx(c, s);
  const closing = k.closings.find((one) => run(x, one.rule.node, r) === false);
  if (closing) return { closing, rec: r };
  return k.part ? closedBy(c, s, find(s, r.f[k.part.field])) : undefined;
};
/** Which of its kind's closings shut this record, as far as this person may know. */
export const closedFor = (e: Eyes, r: Rec): number[] =>
  e.c.kinds[r.kind]!.closings.flatMap(({ rule }, at) => {
    const mine = e.mine(rule.node, r.kind);
    const isMine = mine !== undefined && (mine.see === undefined || mine.see(r));
    return isMine && run(mine, rule.node, r) === false ? [at] : [];
  });
const top = (c: C, s: State, r: Rec | undefined): Rec | undefined => {
  const part = r && c.kinds[r.kind]!.part;
  return part ? top(c, s, find(s, r.f[part.field])) : r;
};
type Said = { readonly minor: number; readonly currency: string };
const isSaid = (v: unknown): v is Said =>
  typeof v === "object" && v !== null && !Array.isArray(v) && "minor" in v && "currency" in v;
/** Amounts as numbers, and beside them the currency each was given in. */
const spoken = (cmd: Cmd): readonly [Cmd, ReadonlyArray<readonly [string, string]>] => {
  if (cmd.do === "reverse" || !cmd.with) return [cmd, []];
  const said = Object.entries(cmd.with).flatMap(([f, v]) =>
    isSaid(v) ? [[f, v.currency] as const] : [],
  );
  if (!said.length) return [cmd, said];
  const plain = Object.entries(cmd.with).map(([f, v]) => [f, isSaid(v) ? v.minor : v]);
  return [{ ...cmd, with: Object.fromEntries(plain) }, said];
};
type No = { no: string; rule: string; field?: string; fix?: string[] };
type Drafted = { s1: State; was?: Rec; now: Rec; e: Eyes; act: string };
const none = new Set<string>();
const NO_NUMBERS: Readonly<Record<string, string>> = {};

/** Whether this is theirs and just as they added it. Anyone who isn't an owner may remove only that. */
export const isAsAdded = (
  r: { readonly by: string; readonly rev: number },
  who: { readonly id: string },
) => r.by === who.id && r.rev === 1;

/** What stands in the way of removing this: every record that links to it and isn't a part of it. */
const linkedBy = (c: C, s: State, r: Rec): Rec[] =>
  Object.values(c.kinds).flatMap((k) =>
    Object.values(k.fields).flatMap((f) => {
      if (f.ty.t !== "link" && f.ty.t !== "links") return [];
      if ((f.ty.to !== r.kind && f.ty.to !== ANY) || k.part?.field === f.name) return [];
      return s.by[k.name]!.filter((o) => {
        const to = o.f[f.name];
        return !o.undone && o.id !== r.id && (Array.isArray(to) ? to.includes(r.id) : to === r.id);
      });
    }),
  );
/** The kinds of part that come along with the next one of a repeating record: a posted one is what happened then. */
export const partsAgain = (c: C, kind: string): CKind[] =>
  Object.values(c.kinds).filter((k) => k.part?.to === kind && !k.d.posted);
const partsOf = (c: C, s: State, r: Rec): Rec[] =>
  Object.values(c.kinds).flatMap((k) =>
    k.part?.to === r.kind
      ? s.by[k.name]!.filter((o) => !o.undone && o.f[k.part!.field] === r.id)
      : [],
  );

const fillIn = (k: CKind, field: string) => `Fill in ${partLabel(k, field).toLowerCase()} first.`;

/** Whether a role that adds these shows them this field. */
const isShownNew = (c: C, who: Who, kind: string, name: string): boolean =>
  who.owner || givers(c, who, kind, name).some((g) => !!c.kinds[kind]!.part || g.do.has("add"));
/** Whether they are shown this field of the record they change, or of a new one when there is none yet. */
const isShown = (
  e: Eyes,
  made: ReadonlySet<string>,
  kind: string,
  was: Rec | undefined,
  name: string,
): boolean =>
  was && !made.has(was.id)
    ? fieldFor(e, was, name) !== undefined
    : isShownNew(e.c, e.who, kind, name);
/** The refusal for the first field none of these grants may set. */
const unset = (
  c: C,
  grants: ReadonlyArray<CGrant>,
  kind: string,
  names: ReadonlyArray<string>,
): No | undefined => {
  const field = names.find((name) => !grants.some((g) => maySet(c, g, kind, name)));
  return field === undefined
    ? undefined
    : { no: "You can't change that here.", rule: "role", field };
};
/**
 * Do their roles let this person do this to this record, some role for each field they sent? What the
 * app fills in on a record a move makes was never theirs to send.
 */
function allowed(
  c: C,
  s: State,
  e: Eyes,
  cmd: Cmd,
  kind: string,
  was: Rec | undefined,
  made: ReadonlySet<string>,
  byMove: boolean,
): No | undefined {
  if (e.who.owner) return undefined;
  const k = c.kinds[kind]!;
  const act = cmd.do === "move" ? cmd.by : cmd.do;
  const sent = cmd.do === "reverse" ? {} : (cmd.with ?? {});
  const at = k.part ? top(c, s, was ?? find(s, sent[k.part.field] as Cell)) : was;
  const grants = at
    ? k.part && made.has(at.id)
      ? e.who.roles.flatMap((r) => c.roles[r]?.[at.kind] ?? [])
      : e.through(at)
    : e.who.roles.flatMap((r) => c.roles[r]?.[topKind(c, kind)] ?? []);
  const removes = cmd.do === "reverse" && !k.d.posted;
  // Parts are changed by whoever may edit what they belong to, or who is adding it in this same request.
  const fit = grants.filter((g) =>
    k.part
      ? g.do.has("edit") || (!!at && made.has(at.id) && g.do.has("add"))
      : g.do.has(removes ? "add" : act),
  );
  if (removes && !k.part && !isAsAdded(was!, e.who))
    return { no: "You can only remove what you added, while nobody has changed it.", rule: "role" };
  if (!fit.length) return { no: "You can't do this here.", rule: "role" };
  if (k.part) return undefined;
  const asks = cmd.do === "move" ? takenBy(k, cmd.by) : [];
  const names = Object.keys(sent).filter(
    (f) => f !== "currency" && !asks.includes(f) && !(byMove && k.fields[f]?.d.auto),
  );
  return unset(c, fit, kind, names);
}
/**
 * The first field changed to what no role of theirs lets them set it to: a role changes only the records it
 * opens, and what it leaves behind has to be one of those too. Otherwise "edit the tasks of my projects"
 * would also take a task out of every project. A step says for itself where it leads.
 */
function beyond(c: C, s: State, e: Eyes, was: Rec, now: Rec): string | undefined {
  if (e.who.owner) return undefined;
  const kind = was.kind;
  const changed = Object.keys(now.f).filter((f) => !Equal.equals(now.f[f], was.f[f]));
  const before = e.through(was).filter((g) => g.do.has("edit"));
  const turnsOn = (g: CGrant) =>
    !!g.see && allReads(c, g.see, kind).some((r) => r.kind === kind && changed.includes(r.name));
  if (!before.some(turnsOn)) return undefined;
  const after = eyes(c, put(s, now, false), e.who).through(now);
  return changed.find((f) => {
    const giving = before.filter((g) => maySet(c, g, kind, f));
    return giving.length > 0 && !giving.some((g) => after.includes(g));
  });
}
export const freshOnRepeat = (k: CKind, f: Field) => {
  if (!k.repeat || k.repeat.roll || f.name === k.repeat.on) return false;
  const optional = ({ d, start, name }: Field) =>
    !d.need && !start && !d.need_at?.includes(k.stages[0] ?? "") && name !== k.repeat?.every;
  const { day, payer, payback } = k.d.takes?.bills ?? {};
  if (f.ty.t === "date") return optional(f) && (!!f.d.need_at?.length || f.name === day);
  if (f.name !== payer && f.name !== payback) return false;
  return [payer, payback].every((name) => !name || optional(k.fields[name]!));
};
/**
 * What the next one of a repeating record takes over, empty or not. The rest starts afresh: its day, what the app
 * fills in, and a file or a tick, which were about that time. Whoever this one began with, the next one began with too.
 */
export const isKept = (k: CKind, f: Field): boolean =>
  f.name !== k.repeat?.on &&
  !freshOnRepeat(k, f) &&
  f.name !== k.d.tick &&
  (f.d.need === true || f.d.type !== "file") &&
  f.d.type !== "serial" &&
  (!f.d.auto ||
    f.start?.op === "me" ||
    (f.d.who_set !== undefined && isKept(k, k.fields[f.d.who_set]!)));

/** A start can read another start through a link, such as an invoice taking its terms from a project's client. */
export const linkSources = (k: CKind, f: Field) =>
  f.start ? linksOf(k, f.start).filter((link) => f.ty.t === "link" || k.fields[link]?.start) : [];

/**
 * The write a command asks for, before any rule has looked at it. `made` holds what this request added so far, and
 * `kept` what a new one takes over from a saved record: it fitted there, so it isn't asked again. `byMove`: a move makes it.
 * `had` holds the numbers it brings.
 */
export function draft(
  c: C,
  s: State,
  who: Who,
  cmd: Cmd,
  made: ReadonlySet<string> = none,
  kept: Rec["f"] = {},
  byMove = false,
  had = NO_NUMBERS,
): Drafted | No {
  const no = (text: string, rule: string, field?: string): No => ({
    no: text,
    rule,
    ...(field ? { field } : {}),
  });
  const e = eyes(c, s, who);
  const may: Openable = (r) => !e.see || made.has(r.id) || e.see(r);
  const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
  const k = c.kinds[kind];
  const was = cmd.do === "add" ? undefined : find(s, cmd.id);
  if (!k || (!byMove && !knows(c, who, kind)) || (cmd.do !== "add" && (!was || !may(was))))
    return no(NONE, "not found");
  // Before who may add here is asked, or a hidden parent would be answered differently from a missing one.
  const parent = cmd.do === "add" && k.part?.field;
  if (
    parent &&
    !who.owner &&
    fits(k, s, parent, (cmd.with?.[parent] ?? null) as Cell, may) === NONE
  )
    return no(NONE, "not found", parent);
  const denied = allowed(c, s, e, cmd, kind, was, made, byMove);
  if (denied) return denied;
  const { currency, ...sent } = (cmd.do === "reverse" ? {} : (cmd.with ?? {})) as Record<
    string,
    Cell
  >;
  const vals = tidied(k, s, sent);
  for (const [f, v] of Object.entries(vals)) {
    const bad = fits(k, s, f, v, may);
    if (bad) return no(bad, bad === NONE ? "not found" : "type", f);
    if (k.fields[f]!.d.type === "serial") return no(APP_GIVES, "serial", f);
  }
  const locked = (r: Rec | undefined): No | undefined => {
    const by = lockedBy(c, s, r);
    if (!by) return undefined;
    if (!made.has(by.id) && !showsStep(e, by)) return no(PLAIN, "hidden");
    const answer = no(lockedSay(c, by, by.id === r!.id, may(by)), "locked");
    return by.id !== r!.id && may(by) ? { ...answer, fix: [by.id] } : answer;
  };
  const stamp = momentOf(s);
  let s1 = s;
  let now: Rec;
  if (cmd.do === "add") {
    if (currency !== undefined && k.cur !== "@")
      return no("This takes its currency from elsewhere.", "type", "currency");
    if (currency !== undefined && !Object.hasOwn(DECIMALS, String(currency)))
      return no("This needs a currency's three letters, such as USD.", "type", "currency");
    now = {
      id: `${kind}:${(s.n[kind] ?? 0) + 1}`,
      kind,
      rev: 1,
      stage: k.stages[0] ?? "",
      cur: typeof currency === "string" ? currency : homeOf(s),
      f: { ...kept, ...vals },
      by: who.id,
      at: stamp,
      changed: stamp,
      since: stamp,
    };
    // Whether they may change the parent was asked of the one they named.
    if (parent && !who.owner && vals[parent] == null) return no(fillIn(k, parent), "needs", parent);
    const x = cx(c, s, who.id);
    // As in Loader.#started, resolve a link before copying from it, whichever field came first.
    const later: Array<{ name: string; start: Node; links: string[] }> = [];
    for (const field of Object.values(k.fields)) {
      const { name, start } = field;
      if (!start) continue;
      const links = linkSources(k, field).filter(
        (link) => k.fields[link]?.start && !(link in vals),
      );
      if (links.length) later.push({ name, start, links });
      else if (!(name in now.f)) now.f[name] = run(x, start, now);
    }
    for (const { name, start, links } of later) {
      // Supplied links were checked above. Leave an inaccessible default blank before
      // computing anything from it, such as the client's terms or tax rate.
      for (const link of links) if (fits(k, s, link, now.f[link] ?? null, may)) now.f[link] = null;
      if (!(name in now.f)) now.f[name] = run(x, start, now);
    }
    if (k.repeat?.every && typeof now.f[k.repeat.on] === "string")
      now.anchorDay = dayOfMonth(now.f[k.repeat.on] as string);
    const held = k.part && locked(find(s, now.f[k.part.field]));
    if (held) return held;
    [s1, now] = serials(k, s1, now, undefined, had);
  } else if (cmd.do === "reverse") {
    if (was!.undone) return no("This is already removed.", "reversed");
    if (!k.d.posted) {
      const held = locked(was);
      if (held) return held;
      const from = linkedBy(c, s, was!);
      const seen = from.filter((r) => made.has(r.id) || showsLink(e, r, was!.id));
      if (from.length)
        return seen.length
          ? {
              ...no("Something else links to this. Change that first.", "linked"),
              fix: seen.slice(0, 5).map((r) => r.id),
            }
          : no(PLAIN, "hidden");
    }
    now = { ...was!, rev: was!.rev + 1, changed: stamp, undone: stamp };
  } else {
    if (currency !== undefined) return no("The currency can't change.", "type", "currency");
    if (k.d.posted) return no("A posted record is never changed. Reverse it.", "posted");
    const next = { ...was!, rev: was!.rev + 1, changed: stamp, f: { ...was!.f, ...vals } };
    if (cmd.do === "edit") {
      const held = locked(was);
      if (held) return held;
      const up = k.part?.field;
      if (up && up in vals && vals[up] !== was!.f[up])
        return no("A part stays with its parent.", "locked", up);
      now = next;
    } else {
      const m = k.d.moves?.[cmd.by];
      if (!m) return no("There is no such move.", "type");
      if (!m.from.includes(was!.stage))
        return no("It isn't at a stage where that can happen.", "from");
      for (const f of Object.keys(vals))
        if (!takenBy(k, cmd.by).includes(f)) return no("That move doesn't take this.", "type", f);
      const targetStage =
        m.to === "previous"
          ? was!.prevStage && k.stages.includes(was!.prevStage)
            ? was!.prevStage
            : k.stages[0]!
          : m.to;
      const prevStage = targetStage !== was!.stage ? was!.stage : was!.prevStage;
      now = {
        ...next,
        stage: targetStage,
        since: targetStage === was!.stage ? was!.since : stamp,
        ...(prevStage ? { prevStage } : {}),
      };
      // It fills in from the record as it was, and only then empties it: who had it can be kept as it is cleared.
      const x = cx(c, s, who.id);
      for (const { name, node } of k.sets[cmd.by] ?? []) now.f[name] = run(x, node, now);
      for (const f of m.clears ?? []) now.f[f] = null;
      // One already filled in is enough only for whoever is shown it, or the answer would tell them.
      const isUnknown = (f: string) =>
        !(f in vals) &&
        !k.sets[cmd.by]?.some(({ name }) => name === f) &&
        !e.through(was!).some((g) => shows(c, g, kind, f));
      for (const f of m.asks ?? [])
        if (now.f[f] == null || (!who.owner && isUnknown(f))) return no(fillIn(k, f), "needs", f);
      [s1, now] = serials(k, s1, now, cmd.by, had);
    }
    if (cmd.anchorDay !== undefined) {
      now = { ...now, anchorDay: cmd.anchorDay ?? undefined };
    } else if (
      k.repeat?.every &&
      (k.repeat.on in vals ||
        (cmd.do === "move" &&
          ((k.d.moves?.[cmd.by]?.clears ?? []).includes(k.repeat.on) ||
            (k.sets[cmd.by] ?? []).some((s0) => s0.name === k.repeat!.on))))
    ) {
      const rv = now.f[k.repeat.on];
      now = { ...now, anchorDay: typeof rv === "string" ? dayOfMonth(rv) : undefined };
    }
  }
  if (was && cmd.do !== "reverse") {
    const own = cmd.do === "move" ? (k.sets[cmd.by] ?? []).map((one) => one.name) : [];
    const changed = Object.keys(now.f).filter((f) => differs(was.f[f], now.f[f]));
    const x = cx(c, s, who.id);
    for (const { name, node, isStart } of takenAgain(k, changed))
      if (!own.includes(name) && (isStart || was.f[name] != null)) now.f[name] = run(x, node, now);
    // Days that only said what the terms did follow them. Any others are somebody's own, and stay.
    for (const { name, start } of Object.values(k.fields)) {
      if (start?.op !== "days_in" || start.a.op !== "field" || name in vals) continue;
      if (own.includes(name) || !changed.includes(start.a.name)) continue;
      if (was.f[name] == null || was.f[name] === run(x, start, was))
        now.f[name] = run(x, start, now);
    }
  }
  if (cmd.do !== "reverse")
    for (const name of whoSet(k, Object.keys(now.f))) {
      const set = k.fields[name]!.d.who_set!;
      const start = k.fields[set]!.start;
      const had = was ? was.f[set] : start && run(cx(c, s, who.id), start, now);
      if (differs(had, now.f[set])) now.f[name] = who.id;
    }
  const far = cmd.do === "edit" && !k.part ? beyond(c, s, e, was!, now) : undefined;
  if (far) {
    const does = vals[far] == null ? "empty" : "make this change to";
    return no(
      `Your role doesn't let you ${does} "${partLabel(k, far)}". An owner can.`,
      "role",
      far,
    );
  }
  const isBlank = (v: Cell | undefined) => v == null || (Array.isArray(v) && !v.length);
  // What became needed after this was saved takes its fixed start, as a new one would. A locked
  // record can't be given one, so it goes on without.
  const isShut = was !== undefined && !!(lockedBy(c, s, was) ?? closedBy(c, s, was));
  if (was && !isShut && cmd.do !== "reverse")
    for (const f of Object.values(k.fields))
      if (f.d.need && f.start?.op === "lit" && isBlank(was.f[f.name]) && !(f.name in vals))
        now.f[f.name] = run(cx(c, s, who.id), f.start, now);
  const isEmpty = ({ d, name }: Field) =>
    isBlank(now.f[name]) &&
    ((d.need && !(isShut && isBlank(was!.f[name]))) || d.need_at?.includes(now.stage));
  // One they can fill in comes first. One they aren't shown is never named.
  const empties = cmd.do === "reverse" ? [] : Object.values(k.fields).filter(isEmpty);
  if (cmd.do !== "reverse") {
    for (const { name, ty } of Object.values(k.fields)) {
      if (
        (ty.t !== "num" && ty.t !== "money") ||
        name in vals ||
        !differs(was?.f[name], now.f[name])
      )
        continue;
      const bad = fits(k, s, name, now.f[name] ?? null, may);
      if (bad)
        return isShown(e, made, kind, was, name) ? no(bad, "type", name) : no(PLAIN, "hidden");
    }
  }
  const known = empties.find((f) => isShown(e, made, kind, was, f.name));
  if (known) return no(fillIn(k, known.name), "needs", known.name);
  if (empties.length) return no(PLAIN, "hidden");
  return { s1, was, now, e, act: cmd.do === "move" ? cmd.by : cmd.do } as Drafted;
}

/** Swaps "$name" for the record an earlier command of this request added under that name. */
function named(c: C, who: Who, cmd: Cmd, names: Record<string, string>): Cmd | No {
  const lost = (v: string, field?: string): No => ({
    no: `Nothing before this in the request is called "${v}".`,
    rule: "type",
    ...(field ? { field } : {}),
  });
  const swap = (v: string) => (v.startsWith("$") ? names[v.slice(1)] : v);
  let out = cmd;
  if (out.do !== "add") {
    const id = swap(out.id);
    if (!id) return lost(out.id);
    out = { ...out, id };
  }
  if (out.do === "reverse" || !out.with) return out;
  const kind = out.do === "add" ? out.kind : kindOfId(out.id);
  if (!knows(c, who, kind)) return out;
  const { fields } = c.kinds[kind]!;
  const taken = out.do === "move" ? takenBy(c.kinds[kind]!, out.by) : [];
  const given: Record<string, unknown> = { ...out.with };
  for (const [f, v] of Object.entries(given)) {
    const t = canHave(c, who, kind, f) || taken.includes(f) ? fields[f]?.ty.t : undefined;
    if (t === "link" && typeof v === "string") {
      if (!(given[f] = swap(v))) return lost(v, f);
    } else if (t === "links" && Array.isArray(v)) {
      const ids = v.map((x) => (typeof x === "string" ? swap(x) : x));
      const gone = ids.indexOf(undefined);
      if (gone >= 0) return lost(String(v[gone]), f);
      given[f] = ids;
    }
  }
  return { ...out, with: given } as Cmd;
}
const refusal = (step: number, no: No & { at?: string; step?: number }) => ({ step, ...no });

type Brought = {
  readonly step: number;
  readonly kind: CKind;
  readonly numbers: Readonly<Record<string, string>>;
};
/**
 * The numbers a request brings, by the name of the record each is for, and the state with every count
 * past them before the first one is given, so none the app gives beside them is the same.
 */
function bringing(
  c: C,
  state: State,
  who: Who,
  cmds: ReadonlyArray<Cmd>,
  numbers: Numbers | undefined,
): { readonly s: State; readonly brought: ReadonlyMap<string, Brought> } | Answer {
  const brought = new Map<string, Brought>();
  if (numbers === undefined) return { s: state, brought };
  const counted: Array<{ kind: string; field: string; pattern: string; text: string }> = [];
  for (const [step, cmd] of cmds.entries()) {
    const sent = cmd.do === "add" && cmd.as !== undefined ? numbers[cmd.as] : undefined;
    if (cmd.do !== "add" || sent === undefined) continue;
    const kind = c.kinds[cmd.kind];
    if (!kind || !knows(c, who, cmd.kind)) return refusal(step, { no: NONE, rule: "not found" });
    const kept: Record<string, string> = {};
    for (const [field, text] of Object.entries(sent)) {
      const d = kind.fields[field]?.d;
      if (d?.type !== "serial" || !isShownNew(c, who, kind.name, field))
        return refusal(step, { no: "You can't change that here.", rule: "role", field });
      const pattern = patternOf(d);
      const read = readNumber(pattern, text);
      if ("say" in read) return refusal(step, { no: read.say, rule: "type", field });
      kept[field] = read.value;
      counted.push({ kind: kind.name, field, pattern, text: read.value });
    }
    brought.set(cmd.as!, { step, kind, numbers: kept });
  }
  return { s: { ...state, n: countedPast(state.n, counted, state.today) }, brought };
}
/** Each record of these that has a number somebody else has too, with who. */
export const sharesNumber = (
  s: State,
  recs: ReadonlyArray<{
    readonly rec: Rec;
    readonly kind: CKind;
    readonly fields: Iterable<string>;
  }>,
) => {
  const held = new Map<string, Map<Cell | undefined, Rec[]>>();
  const out: Array<{ readonly rec: Rec; readonly field: string; readonly other: Rec }> = [];
  for (const { rec, kind, fields } of recs)
    for (const field of fields) {
      const key = `${kind.name}.${field}`;
      let by = held.get(key);
      if (by === undefined) {
        held.set(key, (by = new Map()));
        for (const other of s.by[kind.name]!) {
          if (other.undone || other.f[field] == null) continue;
          const alike = compared(kind, other.f, field);
          const had = by.get(alike);
          if (had) had.push(other);
          else by.set(alike, [other]);
        }
      }
      const other = by.get(compared(kind, rec.f, field))?.find((one) => one.id !== rec.id);
      if (other !== undefined) out.push({ rec, field, other });
    }
  return out;
};

/** The most one step makes at once. */
const MOST_MADE = 2_000;
/**
 * Which records a step makes one for: of those this person opens, the ones `where` holds for as they
 * may know it. With `once`, one that has its own from this very record is passed over.
 */
function eachFor(c: C, s: State, who: Who, mk: Makes, now: Rec): { of: ReadonlyArray<Rec> } | No {
  const { field, kind, where } = mk.each!;
  const e = eyes(c, s, who);
  const mine = where && e.mine(where, kind);
  if (where && !mine) return { no: "You can't do this here.", rule: "role" };
  const had = new Set(
    mk.once && mk.link
      ? holding(s.by[mk.kind]!, mk.link, now.id).flatMap((r) => (r.undone ? [] : [r.f[field]]))
      : [],
  );
  return {
    of: s.by[kind]!.filter(
      (r) =>
        !r.undone &&
        !had.has(r.id) &&
        (!e.see || e.see(r)) &&
        (!where || run({ ...mine!, outer: now }, where, r) === true),
    ),
  };
}
/** The steps of a kind that make one for each of a list. */
export const eachSteps = (k: CKind | undefined) =>
  Object.entries(k?.makes ?? {}).flatMap(([move, mk]) => (mk.each ? [{ move, mk }] : []));
/** How many each of those steps would add to this record now, were this person to take it. */
export const addsNow = (c: C, s: State, who: Who, id: string): ReadonlyMap<string, number> => {
  const now = find(s, id);
  return new Map(
    eachSteps(now && c.kinds[now.kind]).flatMap(({ move, mk }) => {
      const rows = eachFor(c, s, who, mk, now!);
      return "no" in rows ? [] : [[move, rows.of.length] as const];
    }),
  );
};

/** Rounds a date moves on one by one. A day typed centuries off then goes straight to now. */
const MOST_ROLLS = 500;
/** Asks for the next of one repeating record because of the day it is, and since when its Space has done that. */
export type Round = { readonly id: string; readonly since: string };
/** Repeating records whose next one may be due now that these were written: themselves, and those that go by them. */
function repeating(c: C, s0: State, s1: State, written: ReadonlyArray<Rec>): Set<string> {
  const out = new Set<string>();
  for (const { name, repeat } of Object.values(c.kinds)) {
    if (!repeat?.every || !repeat.when || repeat.roll) continue;
    for (const now of written) {
      const was = find(s0, now.id);
      if (now.kind === name) out.add(now.id);
      for (const { kind, steps } of repeat.reads)
        if (kind === now.kind && steps.length) {
          for (const r of readers(s1, now, steps, name)) out.add(r.id);
          if (was) for (const r of readers(s0, was, steps, name)) out.add(r.id);
        }
    }
  }
  return out;
}
/** The day the next of a repeating record falls on. */
export const nextDay = (k: CKind, rec: Pick<Rec, "f" | "anchorDay">) => {
  const { on, every } = k.repeat!;
  const [day, often] = [rec.f[on], rec.f[every!]];
  return typeof day === "string" && (typeof often === "string" || typeof often === "number")
    ? nextRepeatDate(day, often, rec.anchorDay ?? dayOfMonth(day))
    : undefined;
};
/** Asks of a record whether it is the next of this one: on its day, with the same details and amounts. */
export function nextTo(
  k: CKind,
  rec: Pick<Rec, "f" | "anchorDay">,
): (other: Pick<Rec, "f">) => boolean {
  const next = nextDay(k, rec);
  const same = nextLike(k);
  return (other) =>
    next !== undefined &&
    other.f[k.repeat!.on] === next &&
    same.every((f) => !differs(other.f[f], rec.f[f]));
}
/** Match the parts that repeat, including quantities and prices. Their order and parent ids can differ. */
const repeatParts = (c: C, s: State, rec: Rec): string[] =>
  partsAgain(c, rec.kind).flatMap((part) => {
    const link = part.part!.field;
    const fields = nextLike(part).filter((name) => name !== link);
    return holding(s.by[part.name]!, link, rec.id)
      .filter((row) => !row.undone)
      .map((row) =>
        JSON.stringify([
          part.name,
          row.cur,
          fields.map((name) => row.f[name]),
          repeatParts(c, s, row),
        ]),
      )
      .sort();
  });

/** One hand-entered occurrence can stand in for just one source, even across separate saves. */
const enteredNext = (c: C, s: State, rec: Rec, day: string) => {
  const k = c.kinds[rec.kind]!;
  const isNext = nextTo(k, rec);
  const records = s.by[rec.kind]!;
  const on = k.repeat!.on;
  const due = holding(records, on, day);
  const matches = due.filter(
    (row) => !row.undone && !row.repeatOf && row.cur === rec.cur && isNext(row),
  );
  if (!matches.length) return undefined;
  const parts = repeatParts(c, s, rec);
  const sameParts = (row: Rec) => !differs(parts, repeatParts(c, s, row));
  const candidates = matches.filter(sameParts);
  if (!candidates.length) return undefined;
  // Older hosts marked the source but didn't name it on the next one. Reserve one match for each such source.
  const claimed = new Set(due.map((row) => row.repeatOf));
  const earlier = holding(records, on, rec.f[on] as string);
  const reserved = earlier.filter(
    (row) =>
      row.repeated &&
      !row.undone &&
      !claimed.has(row.id) &&
      row.cur === rec.cur &&
      nextTo(k, row)(candidates[0]!) &&
      sameParts(row),
  ).length;
  return candidates[reserved];
};
/** What the next one says just as this one does, whoever adds it. */
export const nextLike = (k: CKind): string[] =>
  Object.values(k.fields).flatMap((f) => (f.ty.t !== "date" && isKept(k, f) ? [f.name] : []));

/** Records decided in one stretch. */
const TURN = 50;
/**
 * All of a request or none of it. Each command sees the ones before it. Every rule is asked once, at
 * the end, about every record the request touched, so two halves that are only right together can be saved.
 */
export const decide = (...asked: Parameters<typeof decideInTurns>): Answer =>
  atOnce(decideInTurns(...asked));
/** `decide`, stopping between commands now and then, for a request of thousands. */
export function* decideInTurns(
  c: C,
  state: State,
  who: Who,
  cmds: ReadonlyArray<Cmd>,
  numbers?: Numbers,
  round?: Round,
): Turns<Answer> {
  if (c.unruled) return refusal(0, { no: UNRULED, rule: "unruled" });
  const bring = bringing(c, state, who, cmds, numbers);
  if (!("s" in bring)) return bring;
  let { s } = bring;
  const { brought } = bring;
  const broughtBy = new Map<string, Brought>();
  const names: Record<string, string> = {};
  const made = new Set<string>();
  const autoMade = new Set<string>();
  /** What they filled in on each record they add. */
  const filledIn = new Map<string, ReadonlyArray<string>>();
  const sent = new Map<string, Sent>();
  /** Written since it was last asked whether the next one of something comes of it. */
  let written: Rec[] = [];
  const note = (one: Sent) => {
    sent.set(one.rec.id, one);
    written.push(one.rec);
  };
  /**
   * Refuses a write to what was closed before this step, or that would put something there. `move` is
   * the one its author may have let through.
   */
  const shut = (step: number, was: Rec | undefined, now: Rec, before: State, move?: string) => {
    if (move !== undefined) {
      const { closings } = c.kinds[now.kind]!;
      if (closings.length && closings.every((one) => one.still.has(move))) return undefined;
    }
    for (const [at, rec] of [
      [before, was],
      [s, now],
    ] as const) {
      const hit = rec && !rec.undone ? closedBy(c, at, rec) : undefined;
      if (!hit || (move !== undefined && hit.closing.still.has(move))) continue;
      const { closing, rec: on } = hit;
      const why = explain(c, at, who, ruleCheck(closing.rule), on, rec === now ? sent : new Map());
      // The day they gave is what puts it there, though the month is what is closed.
      const isTheirs = why.rule !== "hidden" && !!sent.get(on.id)?.fields.has(closing.field);
      return refusal(step, { ...why, ...(isTheirs ? { field: closing.field } : {}), step });
    }
    return undefined;
  };
  /**
   * Adds the next of a repeating record, which is then never done for this one again. With `isLast`, only
   * when that next one doesn't already call for one of its own.
   */
  const comeAgain = (
    step: number,
    now: Rec,
    as?: string,
    isLast?: string,
  ): Rec | ReturnType<typeof refusal> | undefined => {
    const k = c.kinds[now.kind]!;
    const { on, every, when } = k.repeat!;
    const day = now.f[on];
    const often = now.f[every!];
    if (typeof day !== "string" || (typeof often !== "string" && typeof often !== "number"))
      return undefined;
    const anchor = now.anchorDay ?? dayOfMonth(day);
    const nextDate = nextRepeatDate(day, often, anchor);
    if (nextDate === TOO_FAR)
      return refusal(
        step,
        isShown(eyes(c, s, who), made, k.name, now, every!)
          ? {
              no: "The next one would come after the year 9999. Make it come sooner.",
              rule: "type",
              field: every!,
            }
          : { no: PLAIN, rule: "hidden" },
      );
    if (!nextDate)
      return refusal(step, { no: "Use a positive repeat interval.", rule: "type", field: every! });
    const marked: Rec = { ...now, repeated: true };
    const remember = (rec: Rec) => {
      const had = sent.get(rec.id);
      sent.set(rec.id, had ? { ...had, rec } : { step, fields: none, rec });
    };
    const entered = enteredNext(c, s, now, nextDate);
    if (entered) {
      const claimed = { ...entered, repeatOf: now.id };
      s = put(put(s, marked, false), claimed, false);
      remember(marked);
      remember(claimed);
      return undefined;
    }
    const nextWith: Record<string, unknown> = { [on]: nextDate };
    if (k.cur === "@") nextWith.currency = marked.cur;
    /** What one of them takes over. A date within one round of the day is about this round, so it moves on with it. */
    const keptOf = (rec: Rec) => {
      const kept: Record<string, Cell> = {};
      for (const f of Object.values(c.kinds[rec.kind]!.fields)) {
        if (!isKept(c.kinds[rec.kind]!, f)) continue;
        const had = rec.f[f.name] ?? null;
        const isOfNow =
          f.ty.t === "date" &&
          typeof had === "string" &&
          daysBetween(day, had) < daysBetween(day, nextDate);
        const moved = isOfNow ? nextRepeatDate(had as string, often) : had;
        kept[f.name] = moved === TOO_FAR ? had : moved;
      }
      return kept;
    };
    let after = put(s, marked, false);
    const added: { readonly rec: Rec; readonly fields: ReadonlySet<string> }[] = [];
    const add = (
      kind: string,
      given: Record<string, unknown>,
      kept: Record<string, Cell>,
      more: Pick<Rec, "anchorDay" | "repeatOf"> = {},
    ) => {
      const cmd: Cmd = { do: "add", kind, with: given };
      const rd = draft(c, after, { ...who, owner: true }, cmd, made, kept);
      if ("no" in rd) return rd;
      const rec: Rec = { ...rd.now, ...more };
      after = put(rd.s1, rec, true);
      added.push({ rec, fields: new Set([...Object.keys(kept), ...Object.keys(given)]) });
      return rec;
    };
    const refusedBy = (no: No) =>
      refusal(
        step,
        no.field && !isShown(eyes(c, s, who), made, k.name, now, no.field)
          ? { no: PLAIN, rule: "hidden" }
          : no,
      );
    const spawned = add(k.name, nextWith, keptOf(marked), { anchorDay: anchor, repeatOf: now.id });
    if ("no" in spawned) return refusedBy(spawned);
    // Its parts come along as they were when they were still to do, and theirs.
    const along = [{ from: marked, to: spawned }];
    for (const { from, to } of along)
      for (const kind of partsAgain(c, from.kind)) {
        const { field } = kind.part!;
        for (const part of s.by[kind.name]!) {
          if (part.undone || part.f[field] !== from.id) continue;
          const { [field]: _, ...kept } = keptOf(part);
          const given = {
            [field]: to.id,
            ...(kind.cur === "@" ? { currency: part.cur } : {}),
          };
          const next = add(kind.name, given, kept);
          if ("no" in next) return refusedBy(next);
          along.push({ from: part, to: next });
        }
      }
    if (
      isLast &&
      run(cx(c, { ...after, today: isLast.slice(0, 10), now: isLast }, who.id), when!, spawned) ===
        true
    )
      return undefined;
    s = after;
    if (as) names[as] = spawned.id;
    remember(marked);
    for (const { rec, fields } of added) {
      made.add(rec.id);
      autoMade.add(rec.id);
      sent.set(rec.id, { step, fields, rec });
    }
    for (const { rec } of added) {
      const no = shut(step, undefined, rec, s);
      if (no) return no;
      const x = cx(c, s, who.id);
      for (const r of c.kinds[rec.kind]!.only.add ?? []) {
        const check = ruleCheck(r);
        if (check.bad(x, rec)) return refusal(step, explain(c, s, who, check, rec, sent));
      }
    }
    return spawned;
  };
  for (const [step, asked] of cmds.entries()) {
    if (step % TURN === TURN - 1) yield;
    const swapped = named(c, who, asked, names);
    if ("no" in swapped) return refusal(step, swapped);
    const [cmd, said] = spoken(swapped);
    if ((cmd.do === "edit" || cmd.do === "move") && cmd.rev !== undefined && !made.has(cmd.id)) {
      const r = find(state, cmd.id);
      const e = eyes(c, s, who);
      if (r && r.rev !== cmd.rev && (!e.see || e.see(r)))
        return refusal(step, { no: "This changed since you opened it.", rule: "rev" });
    }
    const its = cmd.do === "add" ? brought.get(cmd.as ?? "") : broughtBy.get(cmd.id);
    const d = draft(c, s, who, cmd, made, {}, false, its?.numbers);
    if ("no" in d) return refusal(step, d);
    const { was, now, e: eye } = d;
    const { see } = eye;
    if (its) broughtBy.set(now.id, its);
    const k = c.kinds[now.kind]!;
    for (const [field, value] of Object.entries("with" in cmd ? (cmd.with ?? {}) : {})) {
      const ty = k.fields[field]?.ty;
      if (value === null || ty?.t !== "money") continue;
      if ((ty.cur === "home" ? homeOf(d.s1) : curAt(d.s1, now, ty.cur)) === AVALON_NO_CURRENCY)
        return refusal(step, {
          no: "Choose your company's country first, in Company details. Then amounts have a currency.",
          rule: "currency",
          field,
        });
    }
    for (const [field, currency] of said) {
      const ty = k.fields[field]!.ty;
      if (ty.t !== "money")
        return refusal(step, { no: "This isn't an amount.", rule: "type", field });
      const kept = ty.cur === "home" ? homeOf(d.s1) : curAt(d.s1, now, ty.cur);
      if (kept !== null && kept !== currency) {
        const may = (r: Rec) => !see || made.has(r.id) || see(r);
        // A currency taken from a record they can't open is that record's to tell.
        return ty.cur !== "home" && curAt(d.s1, now, ty.cur, may) === null
          ? refusal(step, { no: PLAIN, rule: "hidden" })
          : refusal(step, { no: `This is kept in ${kept}.`, rule: "currency", field });
      }
    }
    if (cmd.do === "add" && k.same) {
      const sx = cx(c, s, who.id);
      const applies = !k.same.where || run(sx, k.same.where, now) === true;
      const told = k.same.fields.find((f) => typeof now.f[f] === "string");
      const list = s.by[now.kind]!;
      const like = applies
        ? (told === undefined ? list : holding(list, told, now.f[told] as string)).filter(
            (r) =>
              !r.undone &&
              (made.has(r.id) || !see || see(r)) &&
              (!k.same!.where || run(sx, k.same!.where, r) === true) &&
              k.same!.fields.every(
                (f) =>
                  !differs(r.f[f], now.f[f]) &&
                  (made.has(r.id) || fieldFor(eye, r, f) !== undefined),
              ) &&
              !cmd.notSameAs?.includes(r.id),
          )
        : [];
      if (like.length) {
        const earlier = like.find((r) => made.has(r.id));
        const earlierStep = earlier && sent.get(earlier.id)?.step;
        return {
          ask: like.map((r) => r.id),
          step,
          ...(earlierStep === undefined ? {} : { earlierStep }),
        };
      }
    }
    const sBeforeStep = s;
    s = put(d.s1, now, !was);
    if (cmd.do === "add") {
      made.add(now.id);
      if (cmd.as) names[cmd.as] = now.id;
      filledIn.set(
        now.id,
        Object.keys(cmd.with ?? {}).filter((name) => name !== "currency"),
      );
    }
    const fields = new Set([
      ...(sent.get(now.id)?.fields ?? []),
      ...Object.keys(cmd.do === "reverse" ? {} : (cmd.with ?? {})),
    ]);
    note({ step, fields, rec: now });
    const no = shut(step, was, now, sBeforeStep, cmd.do === "move" ? cmd.by : undefined);
    if (no) return no;
    // Its parts go with it, and theirs.
    if (cmd.do === "reverse") {
      const left = partsOf(c, s, now);
      for (const part of left) {
        const held = linkedBy(c, s, part);
        if (held.length) {
          const seen = held.filter((r) => showsLink(eye, r, part.id));
          return refusal(
            step,
            seen.length
              ? {
                  no: "Something else links to a part of this. Change that first.",
                  rule: "linked",
                  fix: seen.slice(0, 5).map((r) => r.id),
                }
              : { no: PLAIN, rule: "hidden" },
          );
        }
        const gone = { ...part, rev: part.rev + 1, changed: now.changed, undone: now.changed };
        s = put(s, gone, false);
        note({ step, fields: new Set(), rec: gone });
        left.push(...partsOf(c, s, gone));
      }
    }
    // What the move fills in or empties by itself is still as it was when `only_if` is asked.
    const filled = was
      ? [...(k.sets[d.act] ?? []).map(({ name }) => name), ...(k.d.moves?.[d.act]?.clears ?? [])]
      : [];
    const asIs = filled.length
      ? {
          ...now,
          f: {
            ...now.f,
            ...Object.fromEntries(filled.map((name) => [name, was!.f[name] ?? null])),
          },
        }
      : now;
    const before = filled.length ? put(s, asIs, false) : s;
    const x = cx(c, before, who.id);
    for (const r of k.only[d.act] ?? []) {
      const check = ruleCheck(r);
      if (check.bad(x, asIs)) return refusal(step, explain(c, before, who, check, asIs, sent));
    }
    if (cmd.do === "move" && k.makes[cmd.by]) {
      const mk = k.makes[cmd.by]!;
      const targetKind = c.kinds[mk.kind]!;
      if (mk.once && mk.link && !mk.each) {
        const clashes = s.by[mk.kind]!.filter((r) => !r.undone && r.f[mk.link!] === now.id);
        if (clashes.length) {
          const ev = eyes(c, s, who);
          const visible = clashes.filter((r) => showsLink(ev, r, now.id));
          if (!visible.length) return refusal(step, { no: PLAIN, rule: "hidden" });
          return refusal(step, {
            no: "This was already made.",
            rule: "once",
            at: mk.kind,
            fix: visible.map((r) => r.id),
          });
        }
      }
      const make = (from: Rec, cur: string, more: Record<string, unknown>) => {
        const mx: Cx = { ...cx(c, s, who.id), outer: now };
        const targetWith: Record<string, unknown> = { ...more };
        for (const { name, node } of mk.with) {
          const v = run(mx, node, from);
          if (v !== null) targetWith[name] = v;
        }
        if (mk.link) targetWith[mk.link] = now.id;
        if (targetKind.cur === "@") targetWith.currency = cur;
        const td = draft(c, s, who, { do: "add", kind: mk.kind, with: targetWith }, made, {}, true);
        if ("no" in td) return refusal(step, td);
        s = put(td.s1, td.now, true);
        made.add(td.now.id);
        note({ step, fields: new Set(Object.keys(targetWith)), rec: td.now });
        const no = shut(step, undefined, td.now, s);
        if (no) return no;
        const tx = cx(c, s, who.id);
        for (const r of targetKind.only.add ?? []) {
          const check = ruleCheck(r);
          if (check.bad(tx, td.now)) return refusal(step, explain(c, s, who, check, td.now, sent));
        }
        return td.now;
      };
      const stepCur = k.cur === "@" ? now.cur : homeOf(s);
      if (mk.each) {
        const rows = eachFor(c, s, who, mk, now);
        if ("no" in rows) return refusal(step, rows);
        if (rows.of.length > MOST_MADE)
          return refusal(step, {
            no: `This would add ${rows.of.length}. Up to ${MOST_MADE} can be added at once.`,
            rule: "type",
          });
        for (const row of rows.of) {
          const cur = c.kinds[row.kind]!.cur === "@" ? row.cur : stepCur;
          const one = make(row, cur, { [mk.each.field]: row.id });
          if ("no" in one) return one;
        }
      }
      const td = mk.each ? undefined : make(now, stepCur, {});
      if (td && "no" in td) return td;
      if (td && cmd.as) names[cmd.as] = td.id;
      if (mk.parts && td) {
        const partKind = c.kinds[mk.parts.to]!;
        const srcParts = s.by[mk.parts.from]!.filter(
          (p) =>
            !p.undone &&
            p.f[mk.parts!.fromField] === now.id &&
            (!mk.parts!.where || run(cx(c, s, who.id), mk.parts!.where, p) === true),
        );
        for (const p of srcParts) {
          const px = cx(c, s, who.id);
          const partWith: Record<string, unknown> = { [mk.parts.toField]: td.id };
          for (const { name, node } of mk.parts.with) {
            const v = run(px, node, p);
            if (v !== null) partWith[name] = v;
          }
          const pd = draft(
            c,
            s,
            who,
            { do: "add", kind: mk.parts.to, with: partWith },
            made,
            {},
            true,
          );
          if ("no" in pd) return refusal(step, pd);
          s = put(pd.s1, pd.now, true);
          made.add(pd.now.id);
          note({ step, fields: new Set(Object.keys(partWith)), rec: pd.now });
          const no = shut(step, undefined, pd.now, s);
          if (no) return no;
          const ptx = cx(c, s, who.id);
          for (const r of partKind.only.add ?? []) {
            const check = ruleCheck(r);
            if (check.bad(ptx, pd.now))
              return refusal(step, explain(c, s, who, check, pd.now, sent));
          }
        }
      }
    }
    const ready = repeating(c, sBeforeStep, s, written);
    written = [];
    for (const id of ready) {
      // An import replays historical moves on newly added records; it already brings any future rows.
      if (numbers !== undefined && made.has(id)) continue;
      const before = find(sBeforeStep, id);
      const after = find(s, id)!;
      if (!before || before.undone || after.undone || after.repeated) continue;
      const { when } = c.kinds[after.kind]!.repeat!;
      if (run(cx(c, sBeforeStep, who.id), when!, before) === true) continue;
      if (run(cx(c, s, who.id), when!, after) !== true) continue;
      const as = cmd.do === "move" && id === now.id && !k.makes[cmd.by] ? cmd.as : undefined;
      const next = comeAgain(step, after, as);
      if (next && "no" in next) return next;
    }
  }
  // Changed along with its next one going away, a record brings another when it is done again.
  for (const one of sent.values()) {
    const { rec } = one;
    if (!rec.repeated || rec.undone || made.has(rec.id)) continue;
    const hasOwnNext = s.by[rec.kind]!.some((o) => !o.undone && o.repeatOf === rec.id);
    const isNext = nextTo(c.kinds[rec.kind]!, rec);
    if (
      hasOwnNext ||
      ![...sent.values()].some(
        ({ rec: o }) =>
          o.undone && o.kind === rec.kind && (o.repeatOf ? o.repeatOf === rec.id : isNext(o)),
      )
    )
      continue;
    const again: Rec = { ...rec, repeated: undefined };
    s = put(s, again, false);
    sent.set(rec.id, { ...one, rec: again });
  }
  let rolls = 0;
  let last = round && find(s, round.id);
  const from = last && round && last.at > round.since ? last.at : (round?.since ?? "");
  while (last && !last.undone && !last.repeated) {
    const repeat = c.kinds[last.kind]!.repeat;
    if (!repeat?.when || run(cx(c, s, who.id), repeat.when, last) !== true) break;
    const { when, on, every } = repeat;
    if (repeat.roll) {
      const day = last.f[on];
      const often = last.f[every!];
      if (
        typeof day !== "string" ||
        day >= s.today ||
        (typeof often !== "string" && typeof often !== "number")
      )
        break;
      const anchorDay = last.anchorDay ?? dayOfMonth(day);
      // One round at a time, for `when` may stop it at one that something else has to move on.
      rolls += 1;
      const due = nextRepeatDate(day, often, anchorDay, rolls > MOST_ROLLS ? s.today : undefined);
      if (!due || due === TOO_FAR)
        return refusal(0, { no: "No next date fits this interval.", rule: "type", field: every! });
      const edit = draft(c, s, who, { do: "edit", id: last.id, with: { [on]: due } });
      if ("no" in edit) return refusal(0, edit);
      const rec = { ...edit.now, anchorDay };
      const before = s;
      s = put(edit.s1, rec, false);
      sent.set(last.id, { step: 0, rec, fields: new Set([on]) });
      const no = shut(0, last, rec, before);
      if (no) return no;
      last = rec;
      continue;
    }
    // So already when it was last looked at, it may be one of many old ones: only the last of them goes on.
    const then = { ...s, today: from.slice(0, 10), now: from };
    const isOld = run(cx(c, then, who.id), when, last) === true;
    const next = comeAgain(0, last, undefined, isOld ? from : undefined);
    if (next && "no" in next) return next;
    last = next;
  }
  const e = eyes(c, s, who);
  for (const [id, { step, numbers: had }] of broughtBy) {
    const field = Object.keys(had).find((name) => find(s, id)!.f[name] !== had[name]);
    if (field !== undefined) return refusal(step, { no: APP_GIVES, rule: "serial", field });
  }
  const shares = sharesNumber(
    s,
    // Of two that came with the same one, the later is told.
    [...broughtBy].toReversed().map(([id, { kind, numbers: had }]) => ({
      rec: find(s, id)!,
      kind,
      fields: Object.keys(had),
    })),
  );
  const told = shares.find(
    ({ field, other }) => made.has(other.id) || fieldFor(e, other, field) !== undefined,
  );
  if (told) {
    const { rec, field, other } = told;
    return refusal(broughtBy.get(rec.id)!.step, {
      no: NUMBER_USED,
      rule: "serial",
      field,
      ...(made.has(other.id) ? {} : { fix: [other.id] }),
    });
  }
  if (!who.owner)
    for (const id of made) {
      if (autoMade.has(id)) continue;
      const r = find(s, id)!;
      if (c.kinds[r.kind]!.part) continue;
      const opening = e.through(r);
      const adding = opening.filter((g) => g.do.has("add"));
      if (!adding.length)
        return refusal(sent.get(id)!.step, {
          rule: "role",
          ...sharedBy(c, s, who, r, sent.get(id)!.fields),
          ...(opening.length ? { no: "You can open ones like this, but not add them." } : {}),
        });
      // Each field needs a role that adds this very record, not one that adds others like it.
      const denied = unset(c, adding, r.kind, filledIn.get(id) ?? []);
      if (denied) return refusal(sent.get(id)!.step, denied);
    }
  // A new holder takes over a unique place before rules check the end state.
  // The latest goes first, so of two new holders in one save the last asked for keeps the place.
  const latest = [...sent.keys()].toSorted((a, b) => sent.get(b)!.step - sent.get(a)!.step);
  for (const id of latest) {
    const { step, rec: now } = sent.get(id)!;
    const k = c.kinds[now.kind]!;
    const u = k.unique;
    if (!u?.takesOver?.length || now.undone) continue;
    const tx = cx(c, s, who.id);
    if (u.fields.some((f) => now.f[f] == null) || (u.where && run(tx, u.where, now) !== true))
      continue;
    const clashes = s.by[k.name]!.filter(
      (o) =>
        o.id !== now.id &&
        !o.undone &&
        u.fields.every((f) => compared(k, o.f, f) === compared(k, now.f, f)) &&
        (!u.where || run(tx, u.where, o) === true),
    );
    const stamp = momentOf(s);
    for (const o of clashes) {
      if (!who.owner && e.see && !e.see(o))
        return refusal(step, { no: PLAIN, rule: "hidden", at: k.name });
      const by = lockedBy(c, s, o);
      if (by && !showsStep(e, by)) return refusal(step, { no: PLAIN, rule: "hidden", at: k.name });
      if (by)
        return refusal(step, {
          no: lockedSay(c, by, by.id === o.id, !e.see || e.see(by)),
          rule: "locked",
          ...(by.id !== o.id && (!e.see || e.see(by)) ? { fix: [by.id] } : {}),
        });
      const editing = e.through(o).filter((g) => g.do.has("edit"));
      if (
        !who.owner &&
        u.takesOver!.some(({ name }) => !editing.some((g) => maySet(c, g, k.name, name)))
      )
        return refusal(step, { no: "You can't change that here.", rule: "role" });
      const nf = { ...o.f };
      for (const { name, node } of u.takesOver) nf[name] = run(tx, node, o);
      for (const { name } of u.takesOver) {
        const fd = k.fields[name]!.d;
        const v = nf[name];
        if (
          (fd.need || fd.need_at?.includes(o.stage)) &&
          (v == null || (Array.isArray(v) && !v.length))
        )
          return refusal(step, { no: fillIn(k, name), rule: "needs", field: name });
      }
      const taken: Rec = { ...o, rev: o.rev + 1, changed: stamp, f: nf };
      const had = s;
      s = put(s, taken, false);
      const no = shut(step, o, taken, had);
      if (no) return no;
      const prevSent = sent.get(taken.id);
      sent.set(taken.id, {
        step: prevSent?.step ?? step,
        fields: new Set([...(prevSent?.fields ?? []), ...u.takesOver.map((t) => t.name)]),
        rec: taken,
      });
    }
  }
  const x = cx(c, s, who.id);
  let hidden: (Refusal & { at?: string }) | undefined;
  let postedFailure: typeof hidden;
  let looked = 0;
  for (const { step, rec: now } of sent.values()) {
    if (++looked % TURN === 0) yield;
    for (const { check, rec } of affected(c, state, s, find(state, now.id), now)) {
      // Posted facts don't follow later edits, but reversing another posted fact can break a match.
      if (
        c.kinds[check.kind]!.d.posted &&
        check.kind !== now.kind &&
        !(now.undone && c.kinds[now.kind]!.d.posted)
      )
        continue;
      if (!check.bad(x, rec)) continue;
      const why = refusal(step, explain(c, s, who, check, rec, sent));
      if (c.kinds[check.kind]!.d.posted && check.kind !== now.kind && why.rule !== "hidden") {
        postedFailure ??= why;
        continue;
      }
      if (why.rule !== "hidden") return why;
      if (hidden === undefined || (hidden.no === PLAIN && check.tell)) hidden = why;
    }
  }
  if (postedFailure) return postedFailure;
  if (hidden) return hidden;
  const answer: Taken = { ok: true, state: s, wrote: [...sent.values()].map((t) => t.rec), names };
  return shares.length > 0
    ? { ...refusal(0, { no: NUMBER_UNSEEN, rule: "hidden" }), besides: answer }
    : answer;
}
