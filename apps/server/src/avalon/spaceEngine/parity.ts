// parity.ts: the in-memory reader against the database's own answers, for an owner and every role, on states the
// explorer reached and on made-up records: amounts at the edge of exact, blank links, hidden and undone records.
import * as NodeSqlite from "node:sqlite";

import { addSqlFunctions } from "@t3tools/shared/avalonSqlFunctions";
import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as Result from "effect/Result";

import type { CompanyDetails } from "./companyDetails.ts";
import {
  byField,
  byMonth,
  closedFor,
  find,
  empty,
  eyes,
  homeOf,
  momentOf,
  largest,
  placesOf,
  run,
  view,
  whole,
  type Cell,
  type Rec,
  type State,
  type Who,
} from "./engine.ts";
import { ANY, type C, type Field } from "./lang.ts";
import {
  fromSql,
  Query,
  type Bound,
  type Names,
  type PreparedPass,
  type Statement,
} from "./sql.ts";
import { columnOf, holdsOf, tableOf } from "./store/catalog.ts";
import { pageAndSums, tallied, toRow } from "./store/answers.ts";
import { sharedPassPlans } from "./store/readSession.ts";
import { withAlso } from "./roles.ts";
import type { Raw } from "./types.ts";
import type { Weekday } from "./workdays.ts";

type Row = Record<string, unknown>;
type Answers = Record<string, unknown>;
export type Parity = {
  readonly screens: number;
  readonly answers: number;
  readonly ms: number;
  readonly differ?: string;
};
/** How many states are made up for a definition besides those it is given. */
const MADE_UP = 6;
/** A stretch of days with records on both its ends, to ask every dated figure about. */
const PERIOD = { from: "2026-11-15", before: "2026-12-22" };

/** The same choices again for the same seed. */
export const randomly = (seed: number) => {
  let at = seed >>> 0;
  const below = (n: number) => {
    at = (at + 0x6d2b79f5) >>> 0;
    let t = Math.imul(at ^ (at >>> 15), 1 | at);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * n);
  };
  return {
    below,
    chance: (odds: number) => below(1000) < odds * 1000,
    one: <X>(of: ReadonlyArray<X>): X => of[below(of.length)]!,
  };
};
export type Random = ReturnType<typeof randomly>;

const DAYS = ["2026-11-14", "2026-11-15", "2026-12-01", "2026-12-21", "2026-12-22", "2027-01-31"];
const FAR_DAYS = ["0000-01-01", "2024-02-29", "9999-12-31"];
/** Records of every kind with any value a field can hold, whether or not a request could make them so. */
function madeUp(c: C, seed: number, today: string): State {
  const { below, chance, one } = randomly(seed);
  // Half the states keep to everyday amounts: beside one that no longer fits, a total is only blank.
  const huge = seed % 2 === 1;
  const several = <X>(of: ReadonlyArray<X>) => of.filter(() => chance(0.4));
  const currencies = one([["USD"], ["USD", "KWD"], ["USD", "KWD", AVALON_DEFAULT_HOME_CURRENCY]]);
  const s: State = {
    ...empty(c, today),
    now: `${today}T10:30`,
    home: huge ? "USD" : AVALON_DEFAULT_HOME_CURRENCY,
    ...(huge
      ? {}
      : {
          company: {
            country: "IN",
            state: "n",
            tax_rate: 18,
            year_start_month: 4,
            days_off: one<ReadonlyArray<Weekday>>([["sat", "sun"], ["sun"], ["fri", "sat"], []]),
            holidays: several(DAYS),
            hours: one([
              undefined,
              ["09:30", "18:00"],
              ["00:00", "23:59"],
              ["10:30", "10:31"],
            ] as const),
          },
        }),
  };
  const day = () => one(chance(0.05) ? FAR_DAYS : DAYS);
  const moment = () => `${day()}T${one(["00:00", "10:30", "23:59"])}`;
  const people = ["owner", "ana", "bo"];
  for (const k of Object.values(c.kinds))
    for (let i = below(7); i > 0; i--)
      s.by[k.name]!.push({
        id: `${k.name}:${i}`,
        kind: k.name,
        rev: 1,
        stage: k.stages.length ? one(k.stages) : "",
        cur: k.cur === "home" ? homeOf(s) : one(currencies),
        f: {},
        by: one(people),
        at: moment(),
        changed: moment(),
        since: moment(),
        ...(k.d.posted && chance(0.2) ? { undone: moment() } : {}),
      });
  const number = (f: Field) => {
    const places = placesOf(f.ty);
    const most = Math.min(largest(places), 10 ** (15 + places));
    const n = huge && chance(0.3) ? most - below(3) : below(one([3, 200, 2_000_000]));
    return (f.d.signed && chance(0.4) ? -n : n) / 10 ** places || 0;
  };
  const value = (r: Rec, f: Field): Cell => {
    if (!f.d.need && chance(0.12)) return null;
    switch (f.ty.t) {
      case "num":
      case "money":
        return number(f);
      case "date":
        return f.ty.time && chance(0.7) ? moment() : day();
      case "choice":
        return one(f.ty.of);
      case "person":
        return one(people);
      case "people":
        return several(people);
      case "texts":
        return several(["red", "blue", "Red"]);
      case "link":
      case "links": {
        const to = f.ty.to === ANY ? one(Object.keys(s.by)) : f.ty.to;
        const ids = s.by[to]!.filter((other) => other !== r).map((other) => other.id);
        return f.ty.t === "links" ? several(ids) : ids.length ? one(ids) : null;
      }
      case "files":
        return [];
      default:
        return one(["n", "a", "USD", "cash", "red", "Karnataka", "29ABCDE1234F1Z5", "12-34"]);
    }
  };
  for (const r of Object.values(s.by).flat())
    for (const f of Object.values(c.kinds[r.kind]!.fields)) r.f[f.name] = value(r, f);
  return s;
}
const numbersFor = (c: C): Names => {
  const kinds = Object.keys(c.kinds);
  const kind = (name: string) => kinds.indexOf(name) + 1;
  const fields = new Map(kinds.map((k) => [k, Object.keys(c.kinds[k]!.fields)]));
  const field = (k: string, name: string) => fields.get(k)!.indexOf(name) + 1;
  return {
    kind,
    field,
    table: (k) => tableOf(kind(k)),
    column: (k, name) => columnOf(field(k, name)),
    places: (k, name) => placesOf(c.kinds[k]!.fields[name]!.ty),
  };
};

function throwaway(c: C, names: Names) {
  const db = new NodeSqlite.DatabaseSync(":memory:");
  db.exec("PRAGMA temp_store = MEMORY");
  addSqlFunctions(db);
  db.exec(`CREATE TABLE avalon_engine_ids (rid INTEGER PRIMARY KEY, kind INTEGER NOT NULL, id TEXT NOT NULL UNIQUE) STRICT;
    CREATE TABLE avalon_engine_links (from_rid INTEGER NOT NULL, field INTEGER NOT NULL, to_rid INTEGER NOT NULL) STRICT;
    CREATE TABLE avalon_engine_changes (seq INTEGER PRIMARY KEY, rid INTEGER, op TEXT, by_id TEXT, owner_only INTEGER) STRICT;`);
  const facts = ["stage", "cur", "added_by", "added_at", "changed_at", "stage_since", "gone_at"];
  for (const k of Object.values(c.kinds)) {
    const own = Object.values(k.fields).map((f) => {
      const holds = holdsOf(f);
      return `${names.column(k.name, f.name)} ${holds === "number" || holds === "link" ? "INTEGER" : "TEXT"}`;
    });
    db.exec(
      `CREATE TABLE ${names.table(k.name)} (${["rid INTEGER PRIMARY KEY", "rev INTEGER", ...facts.map((f) => `${f} TEXT`), ...own].join(", ")}) STRICT`,
    );
  }
  const prepared = new Map<string, NodeSqlite.StatementSync>();
  const prepare = (text: string) => {
    let statement = prepared.get(text);
    if (!statement) prepared.set(text, (statement = db.prepare(text)));
    return statement;
  };
  const load = (s: State) => {
    const all = Object.values(s.by).flat();
    const rids = new Map(all.map((r, i) => [r.id, i + 1]));
    for (const r of all) add(r, rids);
  };
  const add = (r: Rec, rids: ReadonlyMap<string, number>) => {
    const rid = rids.get(r.id)!;
    prepare("INSERT INTO avalon_engine_ids VALUES (?, ?, ?)").run(rid, names.kind(r.kind), r.id);
    const fields = Object.values(c.kinds[r.kind]!.fields);
    const cells = fields.map((f): Bound => {
      const v = r.f[f.name] ?? null;
      if (v === null) return null;
      const holds = holdsOf(f);
      if (holds === "number") return whole(v as number, placesOf(f.ty));
      if (holds === "link") return rids.get(v as string)!;
      if (holds === "links")
        for (const to of new Set(v as string[]))
          prepare("INSERT INTO avalon_engine_links VALUES (?, ?, ?)").run(
            rid,
            names.field(r.kind, f.name),
            rids.get(to)!,
          );
      return typeof v === "string" ? v : JSON.stringify(v);
    });
    const values = [
      rid,
      r.rev,
      r.stage || null,
      r.cur,
      r.by,
      r.at,
      r.changed,
      r.since,
      r.undone ?? null,
      ...cells,
    ];
    prepare(`INSERT INTO ${names.table(r.kind)} VALUES (${values.map(() => "?").join(", ")})`).run(
      ...values,
    );
  };
  const all = (q: Statement): Row[] => prepare(q.text).all(...q.values) as Row[];
  const clear = [
    "avalon_engine_ids",
    "avalon_engine_links",
    ...Object.keys(c.kinds).map(names.table),
  ]
    .map((table) => `DELETE FROM ${table}`)
    .join(";");
  return { db, load, all, clear: () => db.exec(clear) };
}

/** Every question one person's screens ask on one day, written once and asked of each state. */
function questions(
  c: C,
  names: Names,
  who: Who,
  moment: string,
  currencies: ReadonlyArray<string>,
  company: CompanyDetails,
  most: number,
  person: number,
) {
  const rids = Array.from({ length: most }, (_, i) => i + 1);
  const passes = new Map<string, PreparedPass>();
  const made = [...sharedPassPlans(c)].flatMap(([kind, plan], i) => {
    const table = `pass_${person}_${i}`;
    const built = new Query(c, names, who, moment, currencies, company).materialize(
      kind,
      plan.values,
      plan.fields,
      table,
    );
    if (!built) return [];
    passes.set(`${kind}:${who.owner ? "open" : "shown"}`, built.pass);
    return [{ table, make: built.statement, fill: built.fill }];
  });
  const asking = (shared?: ReadonlyMap<string, PreparedPass>) => {
    const query = () => new Query(c, names, who, moment, currencies, company, shared);
    const figures = Object.entries(c.figures).flatMap(([name, { node, dated, splits }]) =>
      [undefined, ...(dated ? [PERIOD] : [])].flatMap((period) => {
        const whole = query().figure(node, period ?? {});
        if (!whole) return [];
        const parts = [...(dated ? ["month"] : []), ...splits].flatMap((by) => {
          const q =
            by === "month"
              ? query().months(node, period ?? {})
              : query().byField(node, by, period ?? {});
          return q ? [{ by, q }] : [];
        });
        return [
          { at: `figures.${name}${period ? " in a period" : ""}`, ty: node.ty, whole, parts },
        ];
      }),
    );
    const lists = c.lists.flatMap((l) => {
      const plan = query().list({ kind: l.kind, list: l.id }, undefined, most);
      return plan ? [{ id: l.id, plan }] : [];
    });
    return { figures, lists };
  };
  const records = Object.keys(c.kinds)
    .filter((kind) => who.owner || who.roles.some((role) => grantsKind(c, role, kind)))
    .map((kind) => ({
      kind,
      asked: new Query(c, names, who, moment, currencies, company).records(kind, { rids }),
    }));
  return { plain: asking(), shared: passes.size > 0 ? asking(passes) : undefined, made, records };
}
const grantsKind = (c: C, role: string, kind: string): boolean => {
  const part = c.kinds[kind]!.part;
  return part ? grantsKind(c, role, part.to) : !!c.roles[role]?.[kind];
};

/** One shape for both sides: a currency with nothing in it is left out, the rest in order. */
const plain = (v: unknown): unknown => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([, x]) => x !== 0)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => [k, plain(x)]),
  );
};

function fromMemory(c: C, s: State, who: Who): Answers {
  const v = view(c, s, who);
  const out: Answers = {};
  const parts = (at: string, by: string, held: Record<string, Cell>) => {
    for (const [key, value] of Object.entries(held)) out[`${at} by ${by} ${key}`] = plain(value);
  };
  const eye = eyes(c, s, who);
  for (const [name, { node, dated, splits }] of Object.entries(c.figures)) {
    const mine = eye.mine(node, "");
    if (!mine) continue;
    for (const period of [undefined, ...(dated ? [PERIOD] : [])]) {
      const at = `figures.${name}${period ? " in a period" : ""}`;
      const cut = period && { from: period.from, to: period.before };
      out[at] = plain(period ? run({ ...mine, ...cut }, node) : v.figures[name]);
      if (dated) parts(at, "month", byMonth({ ...mine, ...cut }, node));
      for (const by of splits) {
        const splitMine = eye.mineSplit(node, by);
        if (splitMine) parts(at, by, byField({ ...splitMine, ...cut }, node, by));
      }
    }
  }
  for (const [id, l] of Object.entries(v.lists)) {
    out[`screens.${id} count`] = l.count;
    out[`screens.${id} total`] = plain(l.total);
    out[`screens.${id} rows`] = l.rows.map((r) => r.id);
  }
  for (const [kind, rows] of Object.entries(v.records))
    for (const row of rows) {
      const shut = closedFor(eye, find(s, row.id as string)!);
      if (shut.length) out[`${kind} ${row.id as string} closed`] = shut;
      for (const [name, value] of Object.entries(row))
        out[`${kind} ${row.id as string}.${name}`] = answer(value);
    }
  return out;
}
const isRecord = (name: string) => !name.startsWith("figures.") && !name.startsWith("screens.");
const answer = (v: unknown) => (v === "" ? null : plain(v));

function fromDatabase(
  asked: ReturnType<typeof questions>["plain"],
  all: (q: Statement) => Row[],
  idOf: (rid: number) => string,
): Answers {
  const out: Answers = {};
  for (const f of asked.figures) {
    out[f.at] = plain(fromSql(f.ty, all(f.whole)[0]?.v));
    for (const { by, q } of f.parts)
      for (const row of all(q))
        out[`${f.at} by ${by} ${(row.m as string | null) ?? ""}`] = plain(fromSql(f.ty, row.v));
  }
  for (const { id, plan } of asked.lists) {
    const [page, counted] = pageAndSums(all(plan.asked));
    const sums: { count: number; total?: Raw } = tallied(counted, plan.total?.ty);
    out[`screens.${id} count`] = sums.count;
    out[`screens.${id} total`] = plain(sums.total);
    out[`screens.${id} rows`] = page.map((r) => idOf(r.rid as number));
  }
  return out;
}
function recordsFromDatabase(
  c: C,
  who: Who,
  asked: ReturnType<typeof questions>["records"],
  all: (q: Statement) => Row[],
): Answers {
  const out: Answers = {};
  for (const { kind, asked: q } of asked)
    for (const row of all(q)) {
      out[`${kind} ${row.id as string}.id`] = row.id;
      const { closed } = toRow(c, who, kind, q, row).row;
      if (closed) out[`${kind} ${row.id as string} closed`] = closed;
      for (const { name, ty, at } of q.columns)
        if (!(`g${at}` in row) || row[`g${at}`] === 1)
          out[`${kind} ${row.id as string}.${name}`] = answer(fromSql(ty, row[`c${at}`]));
    }
  return out;
}

export function parity(
  c: C,
  states: ReadonlyArray<State>,
  {
    twist = (text) => text,
    seed = 1,
  }: {
    /** Rewrites the database's questions, to show that a wrong one is noticed. */
    readonly twist?: (text: string) => string;
    /** Which made-up records to add to the states given. */
    readonly seed?: number;
  } = {},
): Parity {
  const started = performance.now();
  const names = numbersFor(c);
  const store = throwaway(c, names);
  const roles = Object.keys(c.roles);
  const people: Who[] = [
    { id: "owner", owner: true, roles: [] },
    ...roles.map((role) => ({ id: "ana", owner: false, roles: withAlso(c, [role]) })),
    ...(roles.length > 1 ? [{ id: "ana", owner: false, roles }] : []),
  ];
  const today = states[0]?.today ?? "2026-12-22";
  const made = Array.from({ length: MADE_UP }, (_, i) => madeUp(c, seed + i, today));
  const currencies = [
    ...new Set([...states, ...made].flatMap((s) => Object.values(s.by).flat()).map((r) => r.cur)),
  ];
  // Every record of the fullest state is asked for: a company with many Spaces makes up hundreds.
  const most = Math.max(1, ...[...states, ...made].map((s) => Object.values(s.by).flat().length));
  const asked = new Map<string, ReturnType<typeof questions>>();
  // Dropping a temp table invalidates every prepared query. Each reader has a fixed set of columns.
  const created = new Set<string>();
  let screens = 0;
  let answers = 0;
  const end = (more: { differ?: string } = {}): Parity => {
    store.db.close();
    return { screens, answers, ms: performance.now() - started, ...more };
  };
  const all = (q: Statement) => store.all({ ...q, text: twist(q.text) });
  for (const [n, s] of [...states, ...made].entries()) {
    const ids = Object.values(s.by)
      .flat()
      .map((r) => r.id);
    const idOf = (rid: number) => ids[rid - 1]!;
    store.load(s);
    for (const [i, who] of people.entries()) {
      const company: CompanyDetails = {
        ...s.company,
        home_currency: s.company?.home_currency ?? homeOf(s),
      };
      const key = `${i} ${momentOf(s)} ${JSON.stringify(company)}`;
      let ask = asked.get(key);
      if (!ask)
        asked.set(key, (ask = questions(c, names, who, momentOf(s), currencies, company, most, i)));
      const { plain, shared, records, made } = ask;
      const memory = fromMemory(c, s, who);
      const differs = (database: Answers, how = "") => {
        const at = [...new Set([...Object.keys(memory), ...Object.keys(database)])].find(
          (name) =>
            (how === "" || !isRecord(name)) &&
            JSON.stringify(memory[name]) !== JSON.stringify(database[name]),
        );
        return at === undefined
          ? undefined
          : `${at}: the checker says ${JSON.stringify(memory[at])}, the database${how} ${JSON.stringify(database[at])}`;
      };
      const compared = () => {
        const first = differs({
          ...fromDatabase(plain, all, idOf),
          ...recordsFromDatabase(c, who, records, all),
        });
        if (first || !shared) return first;
        for (const one of made) {
          store.all(created.has(one.table) ? one.fill : one.make);
          created.add(one.table);
        }
        const second = differs(fromDatabase(shared, all, idOf), " (from a shared pass)");
        for (const one of made) store.db.exec(`DELETE FROM temp.${one.table}`);
        return second;
      };
      const tried = Result.try({
        try: compared,
        catch: (cause) => `the database can't answer: ${String(cause)}`,
      });
      const differ = Result.isFailure(tried) ? tried.failure : tried.success;
      screens++;
      answers += Object.keys(memory).length;
      if (differ)
        return end({
          differ: `${who.owner ? "owner" : who.roles.join(" and ")}, ${differ}, with ${n < states.length ? "" : "made-up records "}${ids.join(", ") || "no records"}.`,
        });
    }
    store.clear();
  }
  return end();
}
