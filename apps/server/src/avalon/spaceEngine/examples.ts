// Runs a definition's own stories through decide() and the formula reader.
import type { CompanyDetails } from "./companyDetails.ts";
import type { C, Def, Node, T } from "./lang.ts";
import { rounds } from "./rounds.ts";
import { areHours, WEEK } from "./workdays.ts";
import {
  curAt,
  cx,
  decide,
  DECIMALS,
  empty,
  find,
  homeOf,
  isDone,
  addDate,
  byField,
  byMonth,
  nextMonth,
  kindOfId,
  momentOf,
  run,
  type Answer,
  type Bag,
  type Cell,
  type Cmd,
  type Rec,
  type State,
  type Who,
} from "./engine.ts";

const unit = (currency: string) => 10 ** (DECIMALS[currency] ?? 2);
/** An amount as a story writes it: in rupees, not paise. */
export function major(ty: T, v: Cell, currency: string): Cell {
  if (v === null || ty.t !== "money") return v;
  if (ty.cur !== "each") return (v as number) / unit(currency);
  const amounts = Object.entries(v as Bag).filter(([, n]) => n !== 0);
  const [only] = amounts;
  if (!only) return 0;
  return amounts.length === 1 ? only[1] / unit(only[0]) : v;
}

/** Several currencies as a story writes them: "47200 + 200 USD", home first. */
const written = (v: Cell, home: string): string =>
  Object.entries((v ?? {}) as Bag)
    .filter(([, n]) => n !== 0)
    .sort(([a], [b]) => Number(b === home) - Number(a === home) || a.localeCompare(b))
    .map(([code, n]) => `${n / unit(code)}${code === home ? "" : ` ${code}`}`)
    .join(" + ");
/** Undefined for anything that isn't a day, a month or a year. */
const period = (text: string) => {
  if (/^\d{4}$/.test(text)) return { from: `${text}-01-01`, to: `${Number(text) + 1}-01-01` };
  if (/^\d{4}-\d\d$/.test(text)) return { from: `${text}-01`, to: `${nextMonth(text)}-01` };
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return { from: text, to: addDate(text, 1, "days")! };
  return undefined;
};

type Given = Record<string, unknown>;
type Step = {
  add?: string;
  edit?: string;
  move?: string;
  reverse?: string;
  as?: string;
  by?: string;
  with?: Given;
  notSameAs?: string[];
  /** Whoever takes this step, when it isn't the one who tells the story. */
  who?: string;
  /** The story goes on from this later day, or moment. */
  day?: string;
  /** Several steps saved as one request. */
  together?: Step[];
  expect?: Record<string, unknown>;
  refuse?: Step;
  ask?: Step;
  because?: string;
};
type Example = NonNullable<Def["examples"]>[number];

/** Told of each rule a story shows refusing, by the kind it sits on and its name, and of all it shows happening. */
type Seen = {
  refused?: (rule: string) => void;
  done?: (cmds: ReadonlyArray<Cmd>, wrote: ReadonlyArray<Rec>, s: State) => void;
};
/** What is wrong with the days off and holidays a story gives its company. */
const restProblem = (given: Given): string | undefined => {
  const { days_off: off, holidays, hours } = given;
  if (off !== undefined) {
    if (!Array.isArray(off)) return "days_off needs a list, such as [sat, sun].";
    const odd = off.find((day) => !WEEK.includes(day));
    if (odd !== undefined)
      return `there is no day "${String(odd)}". days_off takes ${WEEK.join(", ")}.`;
    if (new Set(off).size === WEEK.length) return "days_off leaves no day to work.";
  }
  if (hours !== undefined && !areHours(hours))
    return 'hours needs when it opens and shuts, such as ["09:00", "18:00"].';
  if (holidays !== undefined) {
    if (!Array.isArray(holidays)) return "holidays needs a list of days, such as [2026-12-25].";
    const isDay = (day: unknown) => /^\d{4}-\d\d-\d\d$/.test(String(day));
    const odd = holidays.find((day) => !isDay(day) || addDate(String(day), 0, "days") !== day);
    if (odd !== undefined) return `"${String(odd)}" isn't a day. Write holidays as 2026-12-25.`;
  }
  return undefined;
};
function playOne(c: C, ex: Example, story: string, seen?: Seen): string[] {
  const wrong: string[] = [];
  // `today` is a day, or a moment when the hour matters.
  let s: State = {
    ...empty(c, ex.today.slice(0, 10)),
    ...(ex.today.length > 10 ? { now: ex.today } : {}),
    ...(ex.company ? { company: ex.company as CompanyDetails } : {}),
  };
  const odd = restProblem(ex.company ?? {});
  if (odd !== undefined) return [`story ${story}: ${odd}`];
  const home = homeOf(s);
  const ids: Record<string, string> = {};
  const teller: Who = { id: ex.me ?? "owner", owner: true, roles: [] };
  // What anyone may do here is asked of their role in `checker/stories.ts`, on the pages they are drawn.
  let who = teller;

  const request = (steps: Step[]): Cmd[] => {
    const now = new Map<string, { kind: string; given: Given }>(); // Named earlier in this request.
    const ref = (name: string) => (now.has(name) ? `$${name}` : (ids[name] ?? name));
    const minor = (ty: T, amount: number, given: Given, r: Rec | undefined): number => {
      if (ty.t !== "money" || ty.cur === "home") return Math.round(amount * unit(home));
      if (r) return Math.round(amount * unit(curAt(s, r, ty.cur) ?? home));
      const [link, ...rest] = ty.cur.slice(1).split(".").filter(Boolean);
      const name = String(given[link ?? ""] ?? "");
      const beside = now.get(name);
      const at = curAt(s, find(s, ids[name]), `@${rest.join(".")}`);
      const currency = link ? (beside?.given.currency ?? at) : given.currency;
      return Math.round(amount * unit(typeof currency === "string" ? currency : home));
    };
    const values = (kind: string, given: Given = {}, r?: Rec): Given =>
      Object.fromEntries(
        Object.entries(given).map(([name, v]) => {
          const ty = c.kinds[kind]?.fields[name]?.ty;
          if (!ty || v === null) return [name, v];
          if (ty.t === "link") return [name, ref(String(v))];
          if (ty.t === "links" && Array.isArray(v)) return [name, v.map((x) => ref(String(x)))];
          if (ty.t === "money" && typeof v === "number") return [name, minor(ty, v, given, r)];
          return [name, ty.t === "text" || ty.t === "file" ? String(v) : v];
        }),
      );
    const known = (name: string) => {
      const kind = now.get(name)?.kind ?? (ids[name] ? kindOfId(ids[name]) : undefined);
      if (!kind) throw new Error(`nothing is called "${name}" yet`);
      return { id: ref(name), kind, rec: find(s, ids[name]) };
    };
    return steps.map((st): Cmd => {
      if (st.add) {
        const made = values(st.add, st.with);
        if (st.as) now.set(st.as, { kind: st.add, given: st.with ?? {} });
        return {
          do: "add",
          kind: st.add,
          with: made,
          ...(st.as ? { as: st.as } : {}),
          ...(st.notSameAs ? { notSameAs: st.notSameAs.map(ref) } : {}),
        };
      }
      const { id, kind, rec } = known(st.edit ?? st.move ?? st.reverse ?? "");
      if (st.edit) return { do: "edit", id, with: values(kind, st.with, rec) };
      if (st.move) {
        const mk = c.kinds[kind]?.makes[st.by ?? ""];
        if (st.as && mk) now.set(st.as, { kind: mk.kind, given: {} });
        else if (st.as && c.kinds[kind]?.repeat?.every) now.set(st.as, { kind, given: {} });
        return {
          do: "move",
          id,
          by: st.by ?? "",
          ...(st.as ? { as: st.as } : {}),
          with: values(kind, st.with, rec),
        };
      }
      return { do: "reverse", id };
    });
  };
  const began = momentOf(s);
  /** What the day itself then brings. */
  const live = () => {
    const next = rounds(c, s, who, began);
    if (next === s) return;
    const had = new Set(Object.values(s.by).flat());
    s = next;
    seen?.done?.(
      [],
      Object.values(s.by)
        .flat()
        .filter((rec) => !had.has(rec)),
      s,
    );
  };
  const answer = (st: Step): Answer => decide(c, s, who, request(st.together ?? [st]));
  const read = (name: string, want: unknown): Cell | undefined => {
    const told = (ty: T, v: Cell, currency: string) =>
      typeof want === "string" && ty.t === "money" && v !== null
        ? written(ty.cur === "each" ? v : { [currency]: v as number }, home)
        : major(ty, v, currency);
    const [label = "", when] = name.split(" in ");
    const [base = "", splitBy] = label.split(" by ");
    const [first = "", field] = base.split(".");
    const x = cx(c, s, who.id);
    if (!field) {
      const figure = c.figures[first];
      if (!figure) return undefined;
      const span = when === undefined ? {} : period(when);
      if (!span || (when !== undefined && !figure.dated)) return undefined;
      if (splitBy !== undefined) {
        const raw =
          splitBy === "month"
            ? byMonth({ ...x, ...span }, figure.node)
            : byField({ ...x, ...span }, figure.node, splitBy);
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(raw)) {
          if (k === "" || v === null || v === 0) continue;
          mapped[k] = told(figure.node.ty, v, home);
        }
        return mapped as unknown as Cell;
      }
      return told(figure.node.ty, run({ ...x, ...span }, figure.node), home);
    }
    const r = find(s, ids[first]);
    if (!r) return undefined;
    const k = c.kinds[r.kind]!;
    if (field === "done") return isDone(x, k, r);
    if (field === "stage") return r.stage;
    const node: Node | undefined = k.values[field]?.node ?? k.facts[field];
    const ty = (node ?? k.fields[field])?.ty;
    if (!ty) return undefined;
    if (ty.t === "link") {
      const to = node ? run(x, node, r) : (r.f[field] ?? null);
      // A story knows a record by the name it gave it.
      return to === want ? to : (Object.keys(ids).find((name) => ids[name] === to) ?? to);
    }
    const currency = ty.t === "money" && ty.cur !== "each" ? curAt(s, r, ty.cur) : null;
    const cents = ty.t === "money" && ty.cur === "home" ? home : (currency ?? home);
    return told(ty, node ? run(x, node, r) : (r.f[field] ?? null), cents);
  };

  for (const [i, raw] of ex.steps.entries()) {
    const st = raw as Step;
    const at = `story ${story}, step ${i + 1}`;
    who = st.who === undefined ? teller : { ...teller, id: st.who };
    try {
      if (st.day !== undefined) {
        const later = String(st.day);
        const day = later.slice(0, 10);
        if (addDate(day, 0, "days") !== day || later < (s.now ?? s.today))
          return [...wrong, `${at}: "${later}" isn't a later day than ${s.now ?? s.today}.`];
        const { now: _was, ...rest } = s;
        s = { ...rest, today: day, ...(later.length > 10 ? { now: later } : {}) };
        live();
        continue;
      }
      if (st.expect) {
        for (const [name, want] of Object.entries(st.expect)) {
          const got = read(name, want);
          const said = name.replace(/^\w+?__/, "");
          if (got === undefined)
            wrong.push(
              / in (this|last|next)_/.test(name)
                ? `${at}: a story names the period itself, such as "${said.split(" in ")[0]} in ${s.today.slice(0, 7)}", not "${said}".`
                : `${at}: a story can't read "${said}". It reads a figure, or a field, value, stage or done of a record it named with as.`,
            );
          else if (JSON.stringify(got) !== JSON.stringify(want))
            wrong.push(
              `${at}: ${name} is ${JSON.stringify(got)}, the story says ${JSON.stringify(want)}`,
            );
        }
        continue;
      }
      if (st.ask) {
        const a = answer(st.ask);
        if (!("ask" in a))
          wrong.push(
            `${at}: expected to ask if it is the same one, but got ${"ok" in a ? "allowed" : `refused (${a.rule})`}`,
          );
        continue;
      }
      const asked = st.refuse ?? st;
      const cmds = request(asked.together ?? [asked]);
      const a = decide(c, s, who, cmds);
      if (st.refuse) {
        if (!("no" in a))
          wrong.push(`${at}: allowed, but the story says it is refused (${st.because})`);
        else if (a.rule !== st.because)
          wrong.push(`${at}: refused by ${a.rule}, the story says ${st.because}`);
        else if (a.at) seen?.refused?.(`${a.at}.${a.rule}`);
      } else if ("ok" in a) {
        s = a.state;
        seen?.done?.(cmds, a.wrote, s);
        Object.assign(ids, a.names);
        live();
      } else {
        const why = "no" in a ? `refused (${a.rule}: ${a.no})` : "asked if it is the same one";
        return [...wrong, `${at}: ${why}`];
      }
    } catch (e) {
      return [...wrong, `${at}: ${(e as Error).message}`];
    }
  }
  return wrong;
}
/** Everything in the definition's stories that didn't come out as written. */
export const playExamples = (c: C, def: Def = c.def, seen?: Seen): string[] =>
  storiesOf(def).flatMap(({ ex, called }) => playOne(c, ex, called, seen));
/** What the story one of those lines is about says of itself, by the Spaces they were read from. */
export const storyTold = (line: string, defs: ReadonlyMap<string, Def>): string | undefined => {
  const [, n, space] = /^story (\d+)(?: of ([a-z][a-z0-9_]*))?[,:]/.exec(line) ?? [];
  const only = defs.size === 1 ? [...defs.values()][0] : undefined;
  return (space === undefined ? only : defs.get(space))?.examples?.[Number(n) - 1]?.say;
};
/** The stories that come out as written. One that doesn't shows nothing about a definition. */
export const trueStories = (c: C): ReadonlyArray<Example> =>
  storiesOf(c.def).flatMap(({ ex, called }) => (playOne(c, ex, called).length > 0 ? [] : [ex]));
/** Which of a Space's own stories, by their place in it, don't come out as written. */
export const brokenStories = (c: C, space: string): ReadonlyArray<number> =>
  storiesOf(c.def)
    .filter((one) => one.space === undefined || one.space === space)
    .flatMap(({ ex, called }, at) => (playOne(c, ex, called).length > 0 ? [at] : []));
/** Each story by its number. Read together, every Space's own begin again at 1, and say whose they are. */
const storiesOf = (def: Def) => {
  const all = def.examples ?? [];
  const spaceOf = (ex: Example) => /^([a-z][a-z0-9_]*): /.exec(ex.say)?.[1];
  const joined = all.every((ex) => spaceOf(ex) !== undefined);
  const count = new Map<string | undefined, number>();
  return all.map((ex) => {
    const space = joined ? spaceOf(ex) : undefined;
    const n = (count.get(space) ?? 0) + 1;
    count.set(space, n);
    return { ex, space, called: space === undefined ? `${n}` : `${n} of ${space}` };
  });
};
