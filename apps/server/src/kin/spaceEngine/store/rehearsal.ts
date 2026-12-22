import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

import { curAt, find, view, type State } from "../engine.ts";
import type { C } from "../lang.ts";
import { fromSql, Query, type Statement } from "../sql.ts";
import type { Raw, Who } from "../types.ts";
import { tallied, toRow, type Row } from "./answers.ts";
import {
  addColumn,
  columnOf,
  createTable,
  namesOf,
  tableOf,
  toColumn,
  wantedColumns,
  type Catalog,
  type Column,
  type KindTable,
} from "./catalog.ts";

type Answers = Readonly<Record<string, Raw | undefined>>;
type Plan = ReturnType<typeof planFor>;

const numbered = (c: C): Catalog => {
  const kinds = Object.values(c.kinds);
  const numbers = new Map(kinds.map((k, at) => [k.name, at + 1]));
  return new Map(
    kinds.map((k): [string, KindTable] => {
      const columns = wantedColumns(k, numbers).map((one, at): Column => ({ ...one, field: at + 1 }));
      return [
        k.name,
        {
          kind: numbers.get(k.name)!,
          name: k.name,
          live: new Map(columns.map((one) => [one.name, one])),
          ever: new Map(columns.map((one) => [one.field, one])),
        },
      ];
    }),
  );
};

/** Every statement one person's screens need, written once for a definition and a day. */
const planFor = (c: C, query: () => Query) => ({
  records: Object.keys(c.kinds).map((kind) => ({
    kind,
    asked: query().records(kind, { every: true }),
  })),
  lists: c.lists.map((list) => ({
    list,
    asked: query().list({ kind: list.kind, list: list.id }, undefined, 1_000_000),
  })),
  figures: Object.entries(c.figures).map(([name, { node, dated }]) => ({
    name,
    ty: node.ty,
    whole: query().figure(node, {}),
    months: dated ? query().months(node, {}) : undefined,
  })),
});

/** Leaves out currencies that come to nothing: one reader writes them and the other doesn't. */
const settled = (value: Raw | undefined): Raw | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, n]) => n !== 0)
      .toSorted(([a], [b]) => (a < b ? -1 : 1)),
  );
};

/**
 * The tables a definition gets, in memory, to hold states against: the same statements the product
 * runs, answered by a real database. Everything here is synchronous, for the checker's own process.
 */
export const openRehearsal = (c: C, options?: { readonly twist?: (text: string) => string }) => {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  const catalog = numbered(c);
  const names = namesOf(catalog);
  const twist = options?.twist ?? ((text: string) => text);
  db.exec(`CREATE TABLE kin_engine_ids (rid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      kind INTEGER NOT NULL, UNIQUE (rid, kind)) STRICT;
    CREATE TABLE kin_engine_links (from_rid INTEGER NOT NULL, field INTEGER NOT NULL,
      to_rid INTEGER NOT NULL, PRIMARY KEY (from_rid, field, to_rid)) STRICT, WITHOUT ROWID;
    CREATE INDEX kin_engine_links_here ON kin_engine_links (to_rid, field, from_rid);`);
  for (const table of catalog.values()) db.exec(createTable(table.kind));
  for (const table of catalog.values())
    for (const column of table.live.values()) {
      db.exec(addColumn(table.kind, column));
      const at = columnOf(column.field);
      if (column.holds === "link")
        db.exec(`CREATE INDEX i_${table.kind}_${at} ON ${tableOf(table.kind)} (${at})`);
    }

  const prepared = new Map<string, StatementSync>();
  const prepare = (text: string) => {
    let statement = prepared.get(text);
    if (!statement) prepared.set(text, (statement = db.prepare(text)));
    return statement;
  };
  const run = (statement: Statement): ReadonlyArray<Row> =>
    prepare(twist(statement.text)).all(...(statement.values as Array<SQLInputValue>)) as Array<Row>;

  const fill = (state: State) => {
    const rids = new Map<string, number>();
    const all = Object.values(state.by).flat();
    const id = prepare("INSERT INTO kin_engine_ids (rid, id, kind) VALUES (?, ?, ?)");
    for (const rec of all) {
      rids.set(rec.id, rids.size + 1);
      id.run(rids.size, rec.id, catalog.get(rec.kind)!.kind);
    }
    const link = prepare(
      "INSERT OR IGNORE INTO kin_engine_links (from_rid, field, to_rid) VALUES (?, ?, ?)",
    );
    for (const rec of all) {
      const table = catalog.get(rec.kind)!;
      const columns = [...table.live.values()];
      const rid = rids.get(rec.id)!;
      prepare(
        `INSERT INTO ${tableOf(table.kind)} (rid, rev, stage, cur, added_by, added_at, changed_at, stage_since, gone_at${columns.map((one) => `, ${columnOf(one.field)}`).join("")}) VALUES (${Array.from({ length: columns.length + 9 }, () => "?").join(", ")})`,
      ).run(
        rid,
        rec.rev,
        rec.stage || null,
        rec.cur,
        rec.by,
        rec.at,
        rec.changed,
        rec.since,
        rec.undone ?? null,
        ...columns.map((one) => toColumn(one, rec.f[one.name], rids)),
      );
      for (const one of columns)
        if (one.holds === "links")
          for (const to of (rec.f[one.name] ?? []) as ReadonlyArray<string>)
            link.run(rid, one.field, rids.get(to)!);
    }
  };

  const plans = new Map<string, Plan>();
  const planOf = (who: Who, today: string) => {
    const key = JSON.stringify([who, today]);
    let plan = plans.get(key);
    if (!plan) plans.set(key, (plan = planFor(c, () => new Query(c, names, who, today))));
    return plan;
  };

  const idsOf = (rows: ReadonlyArray<Row>) =>
    rows.map(
      (row) =>
        prepare("SELECT id FROM kin_engine_ids WHERE rid = ?").get(row.rid as number)!.id as string,
    );
  const fromTables = (state: State, who: Who): Answers => {
    const out: Record<string, Raw | undefined> = {};
    const plan = planOf(who, state.today);
    for (const { kind, asked } of plan.records) {
      const rows = run(asked).map((row) => toRow(c, who, kind, asked, row).row);
      for (const row of rows)
        for (const [name, value] of Object.entries(row.cells))
          out[`${row.id} ${name}`] = settled(value);
    }
    for (const { list, asked } of plan.lists) {
      if (!asked) continue;
      const ids = idsOf(run(asked.page));
      const { count, ...sum } = tallied(run(asked.sums), asked.total?.ty);
      out[`list ${list.id}`] = ids;
      out[`list ${list.id} count`] = count;
      if ("total" in sum) out[`list ${list.id} total`] = settled(sum.total);
    }
    for (const { name, ty, whole, months } of plan.figures) {
      if (whole) out[`figure ${name}`] = settled(fromSql(ty, run(whole)[0]?.v));
      for (const row of months ? run(months) : [])
        if (row.m !== null) out[`figure ${name} ${String(row.m)}`] = settled(fromSql(ty, row.v));
    }
    return out;
  };
  const fromMemory = (state: State, who: Who): Answers => {
    const out: Record<string, Raw | undefined> = {};
    const seen = view(c, state, who);
    for (const [kind, rows] of Object.entries(seen.records))
      for (const { id, ...cells } of rows)
        for (const [name, value] of Object.entries(cells)) {
          const k = c.kinds[kind]!;
          const ty = (k.values[name]?.node ?? k.fields[name])?.ty;
          const foreign = ty?.t === "money" && ty.cur.length > 1 && ty.cur.startsWith("@");
          const currency = foreign ? curAt(state, find(state, id), ty.cur) : null;
          out[`${id as string} ${name}`] = settled(
            currency !== null && typeof value === "number" ? { [currency]: value } : value,
          );
        }
    for (const [list, { rows, count, total }] of Object.entries(seen.lists)) {
      out[`list ${list}`] = rows.map((row) => row.id as string);
      out[`list ${list} count`] = count;
      if (total !== undefined) out[`list ${list} total`] = settled(total);
    }
    for (const [name, value] of Object.entries(seen.figures)) out[`figure ${name}`] = settled(value);
    for (const [name, months] of Object.entries(seen.months))
      for (const [month, value] of Object.entries(months))
        if (month !== "") out[`figure ${name} ${month}`] = settled(value);
    return out;
  };

  return {
    /** The first answer where the tables and the in-memory reader disagree for someone, if any. */
    differs: (
      state: State,
      people: ReadonlyArray<Who>,
    ): { readonly answers: number; readonly differ?: string } => {
      let answers = 0;
      db.exec("BEGIN");
      try {
        fill(state);
        for (const who of people) {
          const reader = fromMemory(state, who);
          const tables = fromTables(state, who);
          const all = new Set([...Object.keys(reader), ...Object.keys(tables)]);
          answers += all.size;
          for (const name of all) {
            const [a, b] = [JSON.stringify(reader[name]), JSON.stringify(tables[name])];
            if (a === b) continue;
            const as = who.owner ? "the owner" : who.roles.join("+");
            return { answers, differ: `${name} for ${as}: reader ${a}, tables ${b}` };
          }
        }
        return { answers };
      } finally {
        db.exec("ROLLBACK");
      }
    },
    /** The longest statement so far, to notice a definition that writes too much SQL. */
    longest: () => Math.max(0, ...[...prepared.keys()].map((text) => text.length)),
    close: () => db.close(),
  };
};
