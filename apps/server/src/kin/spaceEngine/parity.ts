// parity.ts: the in-memory reader against the database's own answers, for an owner and every role, on states the explorer reached.
import * as NodeSqlite from "node:sqlite";

import type { CompanyDetails } from "./companyDetails.ts";
import { homeOf, placesOf, view, type Rec, type State, type Who } from "./engine.ts";
import type { C } from "./lang.ts";
import { fromSql, Query, type Bound, type Names, type Statement } from "./sql.ts";
import { columnOf, holdsOf, tableOf } from "./store/catalog.ts";
import { pageAndSums, tallied } from "./store/answers.ts";
import type { Raw } from "./types.ts";

type Row = Record<string, unknown>;
type Answers = Record<string, unknown>;
export type Parity = {
  readonly screens: number;
  readonly answers: number;
  readonly ms: number;
  readonly differ?: string;
};
const MOST_RECORDS = 200;
const RIDS = Array.from({ length: MOST_RECORDS }, (_, i) => i + 1);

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
  db.exec(`CREATE TABLE kin_engine_ids (rid INTEGER PRIMARY KEY, kind INTEGER NOT NULL, id TEXT NOT NULL UNIQUE) STRICT;
    CREATE TABLE kin_engine_links (from_rid INTEGER NOT NULL, field INTEGER NOT NULL, to_rid INTEGER NOT NULL) STRICT;`);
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
    prepare("INSERT INTO kin_engine_ids VALUES (?, ?, ?)").run(rid, names.kind(r.kind), r.id);
    const fields = Object.values(c.kinds[r.kind]!.fields);
    const cells = fields.map((f): Bound => {
      const v = r.f[f.name] ?? null;
      if (v === null) return null;
      const holds = holdsOf(f);
      if (holds === "number") return Math.round((v as number) * 10 ** placesOf(f.ty));
      if (holds === "link") return rids.get(v as string)!;
      if (holds === "links")
        for (const to of new Set(v as string[]))
          prepare("INSERT INTO kin_engine_links VALUES (?, ?, ?)").run(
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
  return { db, load, all };
}

/** Every question one person's screens ask on one day, written once and asked of each state. */
function questions(c: C, names: Names, who: Who, today: string, company?: CompanyDetails) {
  const query = () => new Query(c, names, who, today, undefined, company);
  const figures = Object.entries(c.figures).flatMap(([name, { node, dated, splits }]) => {
    const whole = query().figure(node, {});
    return whole
      ? [
          {
            name,
            ty: node.ty,
            whole,
            months: dated ? query().months(node, {}) : undefined,
            splits: splits.flatMap((by) => {
              const q = query().byField(node, by, {});
              return q ? [{ by, q }] : [];
            }),
          },
        ]
      : [];
  });
  const lists = c.lists.flatMap((l) => {
    const plan = query().list({ kind: l.kind, list: l.id }, undefined, MOST_RECORDS);
    return plan ? [{ id: l.id, show: l.show, plan }] : [];
  });
  const kinds = Object.keys(c.kinds)
    .filter((kind) => who.owner || who.roles.some((role) => grantsKind(c, role, kind)))
    .map((kind) => ({ kind, asked: query().records(kind, { rids: RIDS }) }));
  return { figures, lists, kinds };
}
const grantsKind = (c: C, role: string, kind: string): boolean => {
  const part = c.kinds[kind]!.part;
  return part ? grantsKind(c, role, part.to) : !!c.roles[role]?.[kind];
};

const nothing = (v: unknown) =>
  v === 0 ||
  (v !== null &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    !Object.values(v).some((x) => x !== 0));
/** One shape for both sides: no empty currencies, numbers to six places, nothing where nothing is due. */
const plain = (v: unknown): unknown => {
  if (typeof v === "number") return Math.round(v * 1e6) / 1e6;
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(plain);
  return nothing(v)
    ? 0
    : Object.fromEntries(
        Object.entries(v)
          .filter(([, x]) => x !== 0)
          .toSorted(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => [k, plain(x)]),
      );
};
const withoutEmpty = (months: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(months).filter(([, v]) => v !== null && !nothing(v)));

function fromMemory(c: C, s: State, who: Who): Answers {
  const v = view(c, s, who);
  const out: Answers = {};
  for (const [name, value] of Object.entries(v.figures)) out[`figures.${name}`] = plain(value);
  for (const [name, months] of Object.entries(v.months))
    out[`figures.${name} by month`] = plain(withoutEmpty(months));
  for (const [name, parts] of Object.entries(v.splits))
    out[`figures.${name}`] = plain(withoutEmpty(parts));
  for (const [id, l] of Object.entries(v.lists)) {
    out[`screens.${id} count`] = l.count;
    out[`screens.${id} total`] = plain(l.total);
    out[`screens.${id} rows`] = l.rows.map((r) => r.id);
  }
  for (const [kind, rows] of Object.entries(v.records))
    for (const row of rows)
      for (const [name, value] of Object.entries(row))
        out[`${kind} ${row.id as string}.${name}`] = answer(value);
  return out;
}
const answer = (v: unknown) => (v === "" ? null : plain(v));

function fromDatabase(
  asked: ReturnType<typeof questions>,
  all: (q: Statement) => Row[],
  idOf: (rid: number) => string,
): Answers {
  const out: Answers = {};
  for (const f of asked.figures) {
    out[`figures.${f.name}`] = plain(fromSql(f.ty, all(f.whole)[0]?.v));
    if (f.months)
      out[`figures.${f.name} by month`] = plain(
        withoutEmpty(
          Object.fromEntries(
            all(f.months).map((r) => [(r.m as string | null) ?? "", fromSql(f.ty, r.v)]),
          ),
        ),
      );
    for (const s of f.splits)
      out[`figures.${f.name} by ${s.by}`] = plain(
        withoutEmpty(
          Object.fromEntries(
            all(s.q).map((r) => [(r.m as string | null) ?? "", fromSql(f.ty, r.v)]),
          ),
        ),
      );
  }
  for (const { id, plan } of asked.lists) {
    const [page, counted] = pageAndSums(all(plan.asked));
    const sums: { count: number; total?: Raw } = tallied(counted, plan.total?.ty);
    out[`screens.${id} count`] = sums.count;
    out[`screens.${id} total`] = plain(sums.total);
    out[`screens.${id} rows`] = page.map((r) => idOf(r.rid as number));
  }
  for (const { kind, asked: q } of asked.kinds)
    for (const row of all(q)) {
      out[`${kind} ${row.id as string}.id`] = row.id;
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
  }: {
    /** Rewrites the database's questions, to show that a wrong one is noticed. */
    readonly twist?: (text: string) => string;
  } = {},
): Parity {
  const started = performance.now();
  const names = numbersFor(c);
  const store = throwaway(c, names);
  const roles = Object.keys(c.roles);
  const people: Who[] = [
    { id: "owner", owner: true, roles: [] },
    ...roles.map((role) => ({ id: "ana", owner: false, roles: [role] })),
    ...(roles.length > 1 ? [{ id: "ana", owner: false, roles }] : []),
  ];
  const asked = new Map<string, ReturnType<typeof questions>>();
  let screens = 0;
  let answers = 0;
  const end = (more: { differ?: string } = {}): Parity => {
    store.db.close();
    return { screens, answers, ms: performance.now() - started, ...more };
  };
  const all = (q: Statement) => store.all({ ...q, text: twist(q.text) });
  for (const s of states) {
    const ids = Object.values(s.by)
      .flat()
      .map((r) => r.id);
    store.db.exec("BEGIN");
    store.load(s);
    for (const [i, who] of people.entries()) {
      const company: CompanyDetails = {
        ...s.company,
        home_currency: s.company?.home_currency ?? homeOf(s),
      };
      const key = `${i} ${s.today} ${JSON.stringify(company)}`;
      let ask = asked.get(key);
      if (!ask) asked.set(key, (ask = questions(c, names, who, s.today, company)));
      const memory = fromMemory(c, s, who);
      const database = fromDatabase(ask, all, (rid) => ids[rid - 1]!);
      screens++;
      answers += Object.keys(memory).length;
      const at = [...new Set([...Object.keys(memory), ...Object.keys(database)])].find(
        (name) => JSON.stringify(memory[name]) !== JSON.stringify(database[name]),
      );
      if (at)
        return end({
          differ: `${who.owner ? "owner" : who.roles.join(" and ")}, ${at}: the checker says ${JSON.stringify(memory[at])}, the database ${JSON.stringify(database[at])}, with ${ids.join(", ") || "no records"}.`,
        });
    }
    store.db.exec("ROLLBACK");
  }
  return end();
}
