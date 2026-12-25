import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ANY, type C, type CKind, type Field, type Node } from "../lang.ts";
import { alikeText, largest, placesOf, whole } from "../reader.ts";
import type { Names } from "../sql.ts";
import type { NotedColumns, Raw } from "../types.ts";

/** How a field is kept: whole numbers, a link's row number, text, or a list as JSON. */
type Holds = "number" | "link" | "text" | "list" | "links";
export type Column = {
  readonly field: number;
  readonly name: string;
  readonly holds: Holds;
  /** What its values mean: a column that left never comes back as something else. */
  readonly type: string;
  readonly toKind: number | null;
  /** Decimal places a number is kept with: 1.25 is 125 at two. */
  readonly places: number;
  /** When it left, unless it is one of now. */
  readonly retired?: number | null;
  /** The same as it was before a version could go back to an older one than the last. */
  readonly left?: number | null;
};
export type KindTable = {
  readonly kind: number;
  readonly name: string;
  readonly live: ReadonlyMap<string, Column>;
  /** Every field it ever had, so history can still be read. */
  readonly ever: ReadonlyMap<number, Column>;
};
export type Catalog = ReadonlyMap<string, KindTable>;

/** The columns of table `t` whose words a text has to hold to name one of these. None when its main one isn't words. */
export const titleColumns = (kind: CKind, table: KindTable): ReadonlyArray<string> => {
  const held = kind.title.map((name) => table.live.get(name));
  return held[0]?.holds === "text"
    ? held.flatMap((one) => (one?.holds === "text" ? [`t.${columnOf(one.field)}`] : []))
    : [];
};

/** The first word of a title's column, up to a space: what its index is on. */
export const firstWord = (column: string) =>
  `lower(substr(trim(${column}), 1, instr(trim(${column}) || ' ', ' ') - 1))`;

/** A number too large to be kept exactly at its decimal places. */
export const tooLarge = (value: unknown, places: number): boolean =>
  typeof value === "number"
    ? !(Math.abs(value) * 10 ** places <= largest(places))
    : typeof value === "object" && value !== null && "minor" in value
      ? tooLarge(value.minor, places)
      : false;

const numbered = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error("A table is named by a whole number.");
  return String(n);
};
export const tableOf = (kind: number) => `avalon_k_${numbered(kind)}`;
export const columnOf = (field: number) => `f_${numbered(field)}`;

export const holdsOf = (field: Field): Holds => {
  switch (field.ty.t) {
    case "links":
      return "links";
    case "money":
    case "num":
      return "number";
    case "link":
      return "link";
    case "people":
    case "texts":
    case "files":
      return "list";
    default:
      return "text";
  }
};
/** Kept in the database, so these words never change. A choice's options may, and are looked at apart. */
const typeOf = ({ ty }: Field) => {
  switch (ty.t) {
    case "num":
      return ty.unit === undefined ? "num" : `num:${ty.unit}`;
    case "money":
      return `money:${ty.cur}`;
    case "date":
      return ty.time ? "moment" : "date";
    default:
      return ty.t;
  }
};
const TYPE = { number: "INTEGER", link: "INTEGER", text: "TEXT", list: "TEXT", links: "TEXT" };

/** A field's value as its column keeps it; `rids` holds the row number of every record it may link to. */
export const toColumn = (
  column: Column,
  value: Raw | undefined,
  rids: ReadonlyMap<string, number>,
) => {
  if (value === null || value === undefined) return null;
  if (column.holds === "number") return BigInt(whole(value as number, column.places));
  if (column.holds === "list" || column.holds === "links") return JSON.stringify(value);
  if (column.holds !== "link") return value as string;
  const rid = rids.get(value as string);
  if (rid === undefined) throw new Error("A link points at a record that was never read.");
  return rid;
};

/** What each field of a kind needs of its column. */
const wantedColumns = (k: CKind, numbers: ReadonlyMap<string, number>) =>
  Object.values(k.fields).map((field) => ({
    name: field.name,
    holds: holdsOf(field),
    type: typeOf(field),
    toKind:
      (field.ty.t === "link" || field.ty.t === "links") && field.ty.to !== ANY
        ? numbers.get(field.ty.to)!
        : null,
    places: placesOf(field.ty),
    of: field.ty.t === "choice" ? field.ty.of : undefined,
  }));
type Wanted = ReturnType<typeof wantedColumns>[number];

/** What a detail holds that a new definition can't read: in the column it would have, or written since in another. */
export type LeftUnread = {
  readonly kind: string;
  readonly field: string;
  /** What kind of detail it was when that was written. */
  readonly type: string;
  /** Whether people see it now. */
  readonly live: boolean;
  readonly rows: ReadonlyArray<{ readonly id: string; readonly value: unknown }>;
};
/** In place of a column's number: what was kept under that name before is left where it is. */
export const NEW_COLUMN = 0;
/** The column each detail had in an earlier version, or `NEW_COLUMN`, by kind and name. */
export type ColumnsThen = ReadonlyMap<string, ReadonlyMap<string, number>>;

const fits = (one: Wanted, column: Column) =>
  column.name === one.name &&
  column.holds === one.holds &&
  column.type === one.type &&
  column.toKind === one.toKind;
/** What of a column a detail has no place for. Of a removed record only what couldn't be kept at all. */
const unreadable = (one: Wanted, column: Column): readonly [string, unknown] | undefined => {
  const at = columnOf(column.field);
  if (one.of !== undefined)
    return [`gone_at IS NULL AND ${at} NOT IN (SELECT value FROM json_each(?))`, asJson(one.of)];
  if (column.holds !== "number") return undefined;
  const by = 10 ** Math.abs(one.places - column.places);
  return column.places > one.places
    ? [`gone_at IS NULL AND ${at} % ? <> 0`, by]
    : [`abs(${at}) > ?`, Math.floor(largest(one.places) / by)];
};
/**
 * The column each field of a kind already has: the one it `was` in, going back, or its own, or the
 * last that left and can still be read.
 */
const keptColumns = Effect.fn("SpaceStore.keptColumns")(function* (
  had: KindTable | undefined,
  wanted: ReadonlyArray<Wanted>,
  {
    unread,
    was,
  }: {
    readonly unread?: Array<LeftUnread>;
    readonly was?: ReadonlyMap<string, number> | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const kept = new Map<string, Column>();
  if (had === undefined) return kept;
  const live = new Set([...had.live.values()].map((column) => column.field));
  for (const one of wanted) {
    const own = had.live.get(one.name);
    const chosen = had.ever.get(was?.get(one.name) ?? -1);
    if (own !== undefined && fits(one, own) && (chosen ?? own).field === own.field) {
      kept.set(one.name, own);
      continue;
    }
    if (was?.get(one.name) === NEW_COLUMN) continue;
    const [last] = [...had.ever.values()]
      .filter((column) => !live.has(column.field) && fits(one, column))
      .toSorted((a, b) => (b.retired ?? 0) - (a.retired ?? 0) || b.field - a.field);
    const back = chosen ?? last;
    if (back === undefined) continue;
    const bad = unreadable(one, back);
    if (bad !== undefined && (chosen === undefined || unread !== undefined)) {
      const rows = yield* sql.unsafe<{ id: string; value: string | number }>(
        `SELECT (SELECT id FROM avalon_engine_ids WHERE rid = t.rid) AS id,
            ${columnOf(back.field)} AS value
          FROM ${tableOf(had.kind)} t WHERE ${bad[0]} ${unread === undefined ? "LIMIT 1" : ""}`,
        [bad[1]],
      );
      if (rows.length > 0) {
        unread?.push({ kind: had.name, field: one.name, type: back.type, live: false, rows });
        // Going back it is this one all the same: what stands in the way is told, or written over since.
        if (chosen === undefined) continue;
      }
    }
    kept.set(one.name, back);
  }
  return kept;
});

/** The stage a record is at, among its details. No detail may be called that. */
export const STAGE = "stage";
/** The Space that says there is this detail: its kind's own, or one that adds to it. */
export const spaceOf = (c: C, kind: string, name: string): string | undefined =>
  c.kinds[kind]?.fields[name]?.from ?? c.kinds[kind]?.space;

/** What a version says of its columns: from before they were written down, or null where nobody can tell. */
export type Noted = NotedColumns | "before" | null;
/**
 * Which column each detail had in an earlier version, and those nobody can tell it of any more. Before
 * that was written down, one that came back took the newest column that could hold it, or a new one: so
 * the version had the oldest that could and was still there when its time ended.
 */
export const columnsThen = (
  c: C,
  catalog: Catalog,
  went: ReadonlyMap<string, { readonly at: number; readonly columns: Noted }>,
) => {
  const numbers = new Map([...catalog].map(([name, table]) => [name, table.kind]));
  const had = new Map<string, ReadonlyMap<string, number>>();
  const unknown: Array<{ readonly kind: string; readonly field: string }> = [];
  for (const k of Object.values(c.kinds)) {
    const table = catalog.get(k.name);
    if (table === undefined) continue;
    const then = new Map<string, number>();
    for (const one of wantedColumns(k, numbers)) {
      const version = went.get(spaceOf(c, k.name, one.name)!);
      if (version === undefined) continue;
      const { at, columns } = version;
      const could = [...table.ever.values()].filter((column) => fits(one, column));
      const was =
        columns === "before"
          ? could.find(({ left }) => (left ?? at) >= at)
          : columns === null
            ? could.length === 1
              ? could[0]
              : undefined
            : could.find(({ field }) => field === columns[k.name]?.[one.name]);
      if (was !== undefined) then.set(one.name, was.field);
      else unknown.push({ kind: k.name, field: one.name });
    }
    if (then.size > 0) had.set(k.name, then);
  }
  return { had, unknown };
};
/** The columns this version of a Space keeps its details in, those it adds to others' kinds too. */
export const notedColumns = (c: C, catalog: Catalog, space: string): NotedColumns => {
  const out: Record<string, Record<string, number>> = {};
  for (const kind of Object.keys(c.kinds))
    for (const { name, field } of catalog.get(kind)?.live.values() ?? [])
      if (spaceOf(c, kind, name) === space) (out[kind] ??= {})[name] = field;
  return out;
};

/** A value kept as one kind of detail, as another would have it, or undefined where that can't read it. */
export const readAs = (field: Field, from: Column, into: Column, value: Raw): Raw | undefined => {
  if (value === null) return null;
  const isSame =
    from.holds === into.holds && from.type === into.type && from.toKind === into.toKind;
  const isWord = ({ type }: Column) => type === "text" || type === "choice";
  if (!isSame && !(isWord(from) && isWord(into))) return undefined;
  if (field.ty.t === "choice") return field.ty.of.includes(String(value)) ? value : undefined;
  if (typeof value !== "number") return value;
  const places = placesOf(field.ty);
  return Number(value.toFixed(places)) === value && !tooLarge(value, Math.max(places, into.places))
    ? value
    : undefined;
};

/** The tables as they are, read through a definition they don't fit yet: what isn't there is blank. */
export const readThrough = Effect.fn("SpaceStore.readThrough")(function* (
  c: C,
  catalog: Catalog,
  old: ColumnsThen,
) {
  const numbers = new Map([...catalog].map(([name, table]) => [name, table.kind]));
  const out = new Map<string, KindTable>();
  const unread: Array<LeftUnread> = [];
  for (const k of Object.values(c.kinds)) {
    const table = catalog.get(k.name);
    if (table !== undefined)
      out.set(k.name, {
        ...table,
        live: yield* keptColumns(table, wantedColumns(k, numbers), {
          unread,
          was: old.get(k.name),
        }),
      });
  }
  return { through: out, unread };
});

export const namesOf = (catalog: Catalog): Names => {
  const kindOf = (kind: string) => {
    const found = catalog.get(kind);
    if (!found) throw new Error("A kind has no table.");
    return found;
  };
  const fieldOf = (kind: string, field: string) => {
    const found = kindOf(kind).live.get(field);
    if (!found) throw new Error("A field has no column.");
    return found;
  };
  return {
    kind: (kind) => kindOf(kind).kind,
    field: (kind, field) => fieldOf(kind, field).field,
    places: (kind, field) => fieldOf(kind, field).places,
    table: (kind) => tableOf(kindOf(kind).kind),
    column: (kind, field) => columnOf(fieldOf(kind, field).field),
  };
};

export const readCatalog = Effect.fn("SpaceStore.readCatalog")(function* (org: string) {
  const sql = yield* SqlClient.SqlClient;
  const kinds = yield* sql<{
    kind: number;
    name: string;
  }>`SELECT kind, name FROM avalon_engine_kinds
    WHERE org_id = ${org} ORDER BY kind`;
  const fields = yield* sql<Column & { kind: number; retired: number | null }>`SELECT f.kind,
      f.field, f.name, f.holds, f.type, f.to_kind AS "toKind", f.places, f.retired_at AS retired,
      f.had_left_at AS "left"
    FROM avalon_engine_fields f JOIN avalon_engine_kinds k ON k.kind = f.kind
    WHERE k.org_id = ${org} ORDER BY f.kind, f.field`;
  const byKind = Map.groupBy(fields, (one) => one.kind);
  return new Map(
    kinds.map(({ kind, name }): [string, KindTable] => {
      const all = byKind.get(kind) ?? [];
      return [
        name,
        {
          kind,
          name,
          live: new Map(all.filter((one) => one.retired === null).map((one) => [one.name, one])),
          ever: new Map(all.map((one) => [one.field, one])),
        },
      ];
    }),
  ) satisfies Catalog;
});

const columnSql = (column: Column) => {
  const limits = {
    number: ` CHECK (abs(${columnOf(column.field)}) <= ${Number.MAX_SAFE_INTEGER})`,
    link: ` REFERENCES ${column.toKind === null ? "avalon_engine_ids" : tableOf(column.toKind)}(rid)`,
    text: "",
    links: "",
    list: ` CHECK (${columnOf(column.field)} IS NULL OR json_valid(${columnOf(column.field)}))`,
  }[column.holds];
  return `${columnOf(column.field)} ${TYPE[column.holds]}${limits}`;
};
const createTable = (kind: number, columns: ReadonlyArray<Column>) => {
  const n = numbered(kind);
  return `CREATE TABLE ${tableOf(kind)} (
    rid INTEGER PRIMARY KEY,
    kind INTEGER GENERATED ALWAYS AS (${n}) VIRTUAL,
    rev INTEGER NOT NULL DEFAULT 0,
    stage TEXT,
    cur TEXT NOT NULL,
    added_by TEXT NOT NULL,
    added_at TEXT NOT NULL,
    changed_at TEXT NOT NULL,
    stage_since TEXT NOT NULL,
    prev_stage TEXT,
    anchor_day INTEGER,
    repeated INTEGER,
    gone_at TEXT,
    ${columns.map((column) => `${columnSql(column)},`).join("\n    ")}
    FOREIGN KEY (rid, kind) REFERENCES avalon_engine_ids(rid, kind)
  ) STRICT`;
};
/** A kind's own table belongs to one company; a link to any record has to be held to it. */
const sameCompanyTriggers = (kind: number, field: number) => {
  const at = columnOf(field);
  return ["INSERT", `UPDATE OF ${at}`].map(
    (when, n) => `CREATE TRIGGER ${tableOf(kind)}_${at}_ours_${n} BEFORE ${when} ON ${tableOf(kind)}
      WHEN NEW.${at} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM avalon_engine_ids i
        JOIN avalon_engine_kinds k ON k.org_id = i.org_id WHERE i.rid = NEW.${at} AND k.kind = ${numbered(kind)})
      BEGIN SELECT RAISE(ABORT, 'a link stays inside its company'); END`,
  );
};
/** A posted record can be reversed once and never otherwise changed, whatever code asks. */
const postedTriggers = (kind: number, columns: ReadonlyArray<Column>) => {
  const table = tableOf(kind);
  const kept = [
    "stage",
    "cur",
    "added_by",
    "added_at",
    ...columns.map((one) => columnOf(one.field)),
  ]
    .map((column) => `NEW.${column} IS OLD.${column}`)
    .join(" AND ");
  return [
    `CREATE TRIGGER ${table}_posted BEFORE UPDATE ON ${table}
      WHEN NOT (OLD.gone_at IS NULL AND NEW.gone_at IS NOT NULL AND ${kept})
      BEGIN SELECT RAISE(ABORT, 'posted: reverse it instead'); END`,
    `CREATE TRIGGER ${table}_stays BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT, 'posted: reverse it instead'); END`,
  ];
};

/** Lets a new version put right what a posted record keeps, inside the caller's transaction. */
export const unposted = Effect.fnUntraced(function* <A, E, R>(
  tables: ReadonlyArray<KindTable>,
  write: Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const { kind } of tables) {
    yield* sql.unsafe(`DROP TRIGGER ${tableOf(kind)}_posted`);
    yield* sql.unsafe(`DROP TRIGGER ${tableOf(kind)}_stays`);
  }
  const done = yield* write;
  for (const { kind, ever } of tables)
    for (const trigger of postedTriggers(kind, [...ever.values()])) yield* sql.unsafe(trigger);
  return done;
});

const HOLDS_FILES = { file: true, files: true } as Readonly<Record<string, boolean | undefined>>;
/** Keeps `avalon_engine_files` true whoever writes the column. */
const fileTriggers = (kind: number, column: Column) => {
  const table = tableOf(kind);
  const at = columnOf(column.field);
  const put = (from: string, given: string) => `INSERT INTO avalon_engine_files
      (org_id, rid, field, file_id, held)
    SELECT i.org_id, i.rid, ${numbered(column.field)}, v.value, 1 FROM ${from},
      json_each(${column.holds === "list" ? given : `json_array(${given})`}) v
    WHERE v.value IS NOT NULL`;
  const again = "ON CONFLICT (rid, field, file_id) DO UPDATE SET held = 1";
  const here = "avalon_engine_ids i";
  const names = [`${table}_${at}_files_0`, `${table}_${at}_files_1`] as const;
  return {
    names,
    make: [
      `CREATE TRIGGER ${names[0]} AFTER INSERT ON ${table} WHEN NEW.${at} IS NOT NULL
        BEGIN ${put(here, `NEW.${at}`)} AND i.rid = NEW.rid ${again}; END`,
      `CREATE TRIGGER ${names[1]} AFTER UPDATE OF ${at} ON ${table} WHEN NEW.${at} IS NOT OLD.${at}
        BEGIN
          UPDATE avalon_engine_files SET held = 0
            WHERE rid = NEW.rid AND field = ${numbered(column.field)};
          ${put(here, `NEW.${at}`)} AND i.rid = NEW.rid ${again};
        END`,
      `${put(`${table} t JOIN ${here} ON i.rid = t.rid`, `t.${at}`)} ${again}`,
    ],
  };
};

/** Fields no two records may share, which are looked up on every write. */
const heldApart = (k: CKind) => [...(k.unique ? [k.unique.fields] : []), ...(k.apart?.by ?? [])];
/** A column beside a text's own, holding it as the engine compares it: SQLite can't work that out. */
export const alikeColumn = (field: number) => `e_${numbered(field)}`;
/** The texts of a kind that are kept in that second way too. */
export const alikeFields = (k: CKind): ReadonlySet<string> =>
  new Set(
    heldApart(k)
      .flat()
      .filter((name) => k.fields[name]!.ty.t === "text"),
  );

const walkAggs = (node: Node, visit: (n: Extract<Node, { op: "agg" }>) => void): void => {
  switch (node.op) {
    case "agg":
      visit(node);
      if (node.item) walkAggs(node.item, visit);
      if (node.where) walkAggs(node.where, visit);
      if (node.on) walkAggs(node.on, visit);
      break;
    case "and":
    case "or":
    case "bin":
    case "cmp":
    case "has":
    case "days":
    case "workdays":
    case "add_workdays":
    case "workhours":
    case "add_workhours":
      walkAggs(node.a, visit);
      walkAggs(node.b, visit);
      break;
    case "not":
    case "round":
    case "blank":
    case "state_of":
    case "days_in":
    case "in":
      walkAggs(node.a, visit);
      break;
    case "if":
      walkAggs(node.c, visit);
      walkAggs(node.a, visit);
      walkAggs(node.b, visit);
      break;
    case "via":
      walkAggs(node.x, visit);
      break;
  }
};

/** Plain fields sorted on or ranged by date in generated SQL, so live queries can seek them. */
const readIndexedFields = (c: C): ReadonlyMap<string, ReadonlySet<string>> => {
  const byKind = new Map<string, Set<string>>();
  const add = (kind: string, field: string) => {
    const f = c.kinds[kind]?.fields[field];
    if (!f || f.d.many || f.ty.t === "link" || f.ty.t === "links") return;
    let set = byKind.get(kind);
    if (!set) byKind.set(kind, (set = new Set()));
    set.add(field);
  };
  for (const list of c.lists) {
    if (list.sort) add(list.kind, list.sort);
  }
  for (const figure of Object.values(c.figures)) {
    walkAggs(figure.node, (agg) => {
      if (agg.on?.op === "field") add(agg.kind, agg.on.name);
    });
  }
  // A sum over days on a record's own page or row reads every record of a kind but for this.
  for (const kind of Object.values(c.kinds))
    for (const { node } of Object.values(kind.values))
      walkAggs(node, (agg) => {
        if (agg.link === undefined && agg.on?.op === "field") add(agg.kind, agg.on.name);
      });
  return byKind;
};

/**
 * Links a sum follows to its records and the field it asks to be the reader, as "tasks of this
 * project that are mine". Who sees a record often hangs on such a count, so it is asked for each.
 */
const mineByLink = (c: C): ReadonlyMap<string, ReadonlyArray<readonly [string, string]>> => {
  const byKind = new Map<string, Map<string, readonly [string, string]>>();
  const conditions = (n: Node): ReadonlyArray<Node> =>
    n.op === "and" ? [...conditions(n.a), ...conditions(n.b)] : [n];
  for (const kind of Object.values(c.kinds))
    for (const { node } of Object.values(kind.values))
      walkAggs(node, ({ kind: of, link, where }) => {
        if (link === undefined || where === undefined || c.kinds[of]!.fields[link]?.d.many) return;
        for (const one of conditions(where)) {
          if (one.op !== "cmp" || one.o !== "=" || one.a.op !== "field" || one.b.op !== "me")
            continue;
          const had = byKind.get(of) ?? new Map<string, readonly [string, string]>();
          byKind.set(of, had.set(`${link}.${one.a.name}`, [link, one.a.name]));
        }
      });
  return new Map([...byKind].map(([kind, some]) => [kind, [...some.values()]]));
};

/** Creates the indexes generated SQL reads, without touching rows. */
const ensureIndexes = Effect.fn("SpaceStore.ensureIndexes")(function* (c: C, catalog: Catalog) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(
    `CREATE INDEX IF NOT EXISTS avalon_engine_ids_kind_id ON avalon_engine_ids (kind, id)`,
  );
  const readFields = readIndexedFields(c);
  const mine = mineByLink(c);
  for (const k of Object.values(c.kinds)) {
    const table = catalog.get(k.name);
    if (!table) continue;
    const tName = tableOf(table.kind);
    const alike = alikeFields(k);
    const looked = [
      ...heldApart(k).map((fields) => ({ fields, alike })),
      ...(k.same ? [{ fields: k.same.fields, alike: new Set<string>() }] : []),
    ];
    for (const { fields, alike } of looked) {
      const columns = fields.map((name) =>
        (alike.has(name) ? alikeColumn : columnOf)(table.live.get(name)!.field),
      );
      if (columns.length === 0) continue;
      yield* sql.unsafe(
        `CREATE INDEX IF NOT EXISTS ${tName}_eq_${columns.join("_")} ON ${tName} (${columns.join(", ")})`,
      );
    }
    if (k.stages.length > 0) {
      yield* sql.unsafe(
        `CREATE INDEX IF NOT EXISTS ${tName}_stage_since_live ON ${tName} (stage, stage_since) WHERE gone_at IS NULL`,
      );
      // The one above answers all this one did.
      yield* sql.unsafe(`DROP INDEX IF EXISTS ${tName}_stage_live`);
    }
    // Every message looks for the titles it writes.
    if (titleColumns(k, table).length > 0) {
      const col = columnOf(table.live.get(k.title[0]!)!.field);
      yield* sql.unsafe(
        `CREATE INDEX IF NOT EXISTS ${tName}_${col}_first_live ON ${tName} (${firstWord(col)}) WHERE gone_at IS NULL`,
      );
    }
    for (const fields of mine.get(k.name) ?? []) {
      const columns = fields.map((name) => columnOf(table.live.get(name)!.field));
      yield* sql.unsafe(
        `CREATE INDEX IF NOT EXISTS ${tName}_${columns.join("_")}_live ON ${tName} (${columns.join(", ")}) WHERE gone_at IS NULL`,
      );
    }
    for (const field of readFields.get(k.name) ?? []) {
      const column = table.live.get(field);
      if (!column) continue;
      const col = columnOf(column.field);
      yield* sql.unsafe(
        `CREATE INDEX IF NOT EXISTS ${tName}_${col}_live ON ${tName} (${col}) WHERE gone_at IS NULL`,
      );
    }
  }
});

const asJson = (value: ReadonlyArray<unknown>) => JSON.stringify(value);
const asStage = (stage: string | null | undefined) => JSON.stringify({ stage });

/** Who changes the definition, when, and which one it is from then on. */
export type Fitting = {
  readonly by: string;
  /** The moment on the company's own clock. */
  readonly moment: string;
  readonly definition: number;
  /** Going back, the columns that version had. */
  readonly had?: ColumnsThen | undefined;
};

/**
 * Writes down how each text no two records may share is compared, for every record there is. A field
 * may have been compared in an older version and changed since, so all of them are looked at.
 */
const keepAlike = Effect.fn("SpaceStore.keepAlike")(function* (
  kind: number,
  k: CKind,
  columns: Iterable<Column>,
) {
  const sql = yield* SqlClient.SqlClient;
  const alike = alikeFields(k);
  if (alike.size === 0) return;
  const table = tableOf(kind);
  const there = new Set(
    (yield* sql.unsafe<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map(
      (one) => one.name,
    ),
  );
  for (const { name, field } of columns) {
    if (!alike.has(name)) continue;
    const at = alikeColumn(field);
    if (!there.has(at)) yield* sql.unsafe(`ALTER TABLE ${table} ADD COLUMN ${at} TEXT`);
    const rows = yield* sql.unsafe<{ rid: number; text: string | null; had: string | null }>(
      `SELECT rid, ${columnOf(field)} AS text, ${at} AS had FROM ${table}
        WHERE ${columnOf(field)} IS NOT NULL OR ${at} IS NOT NULL`,
    );
    const wrong = rows.flatMap(({ rid, text, had }) => {
      const now = text === null ? null : alikeText(text);
      return now === had ? [] : [[rid, now]];
    });
    if (wrong.length > 0)
      yield* sql.unsafe(
        `UPDATE ${table} SET ${at} = j.value ->> 1 FROM json_each(?) j WHERE ${table}.rid = j.value ->> 0`,
        [asJson(wrong)],
      );
  }
});

/**
 * Makes the tables fit a definition, inside the caller's transaction. Nothing is ever dropped: a
 * kind or field that leaves is retired with its data, and comes back with it.
 */
export const fitTables = Effect.fn("SpaceStore.fitTables")(function* (
  org: string,
  c: C,
  { by, moment, definition, had: old }: Fitting,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const before = yield* readCatalog(org);
  const kinds = Object.values(c.kinds);
  const numbers = new Map([...before].map(([name, table]) => [name, table.kind]));

  for (const k of kinds) {
    const [row] = yield* sql<{ kind: number }>`INSERT INTO avalon_engine_kinds (org_id, name)
      VALUES (${org}, ${k.name})
      ON CONFLICT (org_id, name) DO UPDATE SET retired_at = NULL RETURNING kind`;
    numbers.set(k.name, row!.kind);
  }
  for (const name of before.keys())
    if (!c.kinds[name])
      yield* sql`UPDATE avalon_engine_kinds SET retired_at = COALESCE(retired_at, ${now})
        WHERE org_id = ${org} AND name = ${name}`;

  for (const k of kinds) {
    const kind = numbers.get(k.name)!;
    const had = before.get(k.name);
    const ever = [...(had?.ever.values() ?? [])];
    const wanted = wantedColumns(k, numbers);
    const kept = yield* keptColumns(had, wanted, { was: old?.get(k.name) });
    for (const column of had?.live.values() ?? [])
      if (kept.get(column.name)?.field !== column.field)
        yield* sql`UPDATE avalon_engine_fields SET retired_at = ${now}
          WHERE kind = ${kind} AND field = ${column.field}`;
    let next = Math.max(0, ...ever.map((one) => one.field));
    const added: Array<Column> = [];
    yield* sql.unsafe(`DROP TRIGGER IF EXISTS ${tableOf(kind)}_posted`);
    yield* sql.unsafe(`DROP TRIGGER IF EXISTS ${tableOf(kind)}_stays`);
    for (const { of: _, ...one } of wanted) {
      const old = kept.get(one.name);
      if (old) {
        // Kept numbers gain places when a field does, and never lose any.
        const places = Math.max(old.places, one.places);
        const at = columnOf(old.field);
        if (places > old.places)
          yield* sql.unsafe(
            `UPDATE ${tableOf(kind)} SET ${at} = ${at} * ${10 ** (places - old.places)} WHERE ${at} IS NOT NULL`,
          );
        yield* sql`UPDATE avalon_engine_fields SET retired_at = NULL, places = ${places}
          WHERE kind = ${kind} AND field = ${old.field}`;
        continue;
      }
      next += 1;
      const column: Column = { ...one, field: next };
      ever.push(column);
      added.push(column);
      yield* sql`INSERT INTO avalon_engine_fields (org_id, kind, field, name, holds, type, to_kind, places)
        VALUES (${org}, ${kind}, ${next}, ${one.name}, ${one.holds}, ${one.type}, ${one.toKind},
          ${one.places})`;
    }
    // SQLite reads its whole schema again for each added column, so a new table is made with its own.
    if (had === undefined) yield* sql.unsafe(createTable(kind, added));
    else
      for (const column of added)
        yield* sql.unsafe(`ALTER TABLE ${tableOf(kind)} ADD COLUMN ${columnSql(column)}`);
    for (const { field, holds, toKind } of added) {
      if (holds !== "link") continue;
      if (toKind === null)
        for (const trigger of sameCompanyTriggers(kind, field)) yield* sql.unsafe(trigger);
      yield* sql.unsafe(
        `CREATE INDEX ${tableOf(kind)}_${columnOf(field)} ON ${tableOf(kind)} (${columnOf(field)})`,
      );
    }
    yield* keepAlike(kind, k, [...kept.values(), ...added]);
    // A step nobody chose is still a change to the record: it counts, and its history says so.
    if (k.stages.length > 0) {
      const [first] = k.stages;
      // One left at another by a version without stages is at none, too. A removed one isn't put back.
      const isAtNone = `(stage IS NULL OR (gone_at IS NULL AND stage NOT IN (SELECT value FROM json_each(?))))`;
      const stages = asJson(k.stages);
      yield* sql.unsafe(
        `INSERT INTO avalon_engine_changes
          (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
        SELECT ?, ${numbered(kind)}, rid, rev + 1, ?, ?, 'adjust', 'edit', ?, json_object('stage', stage), ?
        FROM ${tableOf(kind)} WHERE ${isAtNone} ORDER BY rid`,
        [org, now, by, definition, asStage(first), stages],
      );
      yield* sql.unsafe(
        `UPDATE ${tableOf(kind)} SET stage = ?, prev_stage = NULL, rev = rev + 1, stage_since = ?
          WHERE ${isAtNone}`,
        [first, moment, stages],
      );
    }
    // Without stages it is at none, or one it can't leave would be back with the next that come.
    else if (had !== undefined) {
      yield* sql.unsafe(
        `INSERT INTO avalon_engine_changes
          (org_id, kind, rid, rev, at, by_id, via, op, definition, was, became)
        SELECT ?, ${numbered(kind)}, rid, rev + 1, ?, ?, 'adjust', 'edit', ?, json_object('stage', stage), ?
        FROM ${tableOf(kind)} WHERE stage IS NOT NULL ORDER BY rid`,
        [org, now, by, definition, asStage(null)],
      );
      yield* sql.unsafe(
        `UPDATE ${tableOf(kind)} SET stage = NULL, prev_stage = NULL, rev = rev + 1, stage_since = ?
          WHERE stage IS NOT NULL`,
        [moment],
      );
    }
    if (k.d.posted) for (const trigger of postedTriggers(kind, ever)) yield* sql.unsafe(trigger);
  }

  const catalog = yield* readCatalog(org);
  for (const k of kinds) {
    const table = catalog.get(k.name)!;
    for (const column of table.live.values()) {
      if (column.holds !== "text" && column.holds !== "list") continue;
      const { names, make } = fileTriggers(table.kind, column);
      const [had] = yield* sql`SELECT 1 FROM sqlite_schema
        WHERE type = 'trigger' AND name = ${names[0]}`;
      const wanted = HOLDS_FILES[k.fields[column.name]!.ty.t] === true;
      if (wanted === (had !== undefined)) continue;
      if (wanted) for (const statement of make) yield* sql.unsafe(statement);
      else {
        for (const name of names) yield* sql.unsafe(`DROP TRIGGER ${name}`);
        yield* sql`DELETE FROM avalon_engine_files WHERE field = ${column.field}
          AND rid IN (SELECT rid FROM avalon_engine_ids WHERE kind = ${table.kind})`;
      }
    }
  }
  yield* ensureIndexes(c, catalog);
  return catalog;
});
