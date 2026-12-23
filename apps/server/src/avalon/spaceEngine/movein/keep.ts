import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { keptTables, LEDGER, SCOPE_NAME, type OldTable } from "./ledger.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
const path = (column: string) => text(`$."${column}"`);

/** The old rows word for word, and which record each old id is now. Neither is ever changed. */
export const ensureKeptTables = Effect.fn("SpaceMovein.ensureKept")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_before (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    place TEXT NOT NULL,
    n INTEGER NOT NULL,
    body TEXT NOT NULL CHECK (json_valid(body)),
    PRIMARY KEY (org_id, place, n)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_moved (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    old_id TEXT NOT NULL,
    rid INTEGER NOT NULL,
    PRIMARY KEY (org_id, old_id),
    FOREIGN KEY (org_id, rid) REFERENCES avalon_engine_ids(org_id, rid)
  ) STRICT, WITHOUT ROWID`;
  for (const table of ["avalon_engine_before", "avalon_engine_moved"])
    for (const what of ["UPDATE", "DELETE"])
      yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS ${table}_no_${what.toLowerCase()}
        BEFORE ${what} ON ${table} BEGIN SELECT RAISE(ABORT, 'what was moved is kept'); END`);
});

/** Copies every row of the old tables as it is, one JSON object a row. */
export const keepRows = Effect.fn("SpaceMovein.keepRows")(function* (
  orgId: AvalonOrgId,
  tables: ReadonlyArray<OldTable>,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const { name, columns } of keptTables(tables))
    yield* sql.unsafe(
      `INSERT INTO avalon_engine_before (org_id, place, n, body)
       SELECT org_id, ${text(name)}, ROW_NUMBER() OVER (),
         json_object(${columns.map((one) => `${text(one)}, ${quoted(one)}`).join(", ")})
       FROM ${quoted(name)} WHERE org_id = ?`,
      [orgId],
    );
});

/** The old tables whose rows are not exactly the ones kept, read back value by value. */
export const keptDiffers = Effect.fn("SpaceMovein.keptDiffers")(function* (
  orgId: AvalonOrgId,
  tables: ReadonlyArray<OldTable>,
) {
  const sql = yield* SqlClient.SqlClient;
  const wrong: Array<string> = [];
  let checked = 0;
  for (const { name, columns } of keptTables(tables)) {
    const now = `SELECT ${columns.map(quoted).join(", ")} FROM ${quoted(name)} WHERE org_id = ?1`;
    const kept = `SELECT ${columns.map((one) => `json_extract(body, ${path(one)})`).join(", ")}
      FROM avalon_engine_before WHERE org_id = ?1 AND place = ${text(name)}`;
    const [row] = yield* sql.unsafe<{ now: number; kept: number; gone: number; other: number }>(
      `SELECT (SELECT COUNT(*) FROM (${now})) AS now, (SELECT COUNT(*) FROM (${kept})) AS kept,
        (SELECT COUNT(*) FROM (${now} EXCEPT ${kept})) AS gone,
        (SELECT COUNT(*) FROM (${kept} EXCEPT ${now})) AS other`,
      [orgId],
    );
    checked += row!.now;
    if (row!.now !== row!.kept || row!.gone > 0 || row!.other > 0)
      wrong.push(
        `${name}: ${row!.now} rows, ${row!.kept} kept, ${Math.max(row!.gone, row!.other)} different`,
      );
  }
  return { checked, wrong };
});

/** Records which record each old id is now. A second record for one old id is an error, not a choice. */
export const rememberMoved = Effect.fn("SpaceMovein.rememberMoved")(function* (
  orgId: AvalonOrgId,
  moved: ReadonlyMap<string, number>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(
    `INSERT INTO avalon_engine_moved (org_id, old_id, rid)
     SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`,
    [orgId, encodeJson([...moved])],
  );
});

const hasMoved = Effect.fn("SpaceMovein.hasMoved")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'avalon_engine_moved'`;
  return rows.length > 0;
});

/** The record an old id is now. It gives no access: the caller still reads as the viewer. */
export const movedRecord = Effect.fn("SpaceMovein.movedRecord")(function* (
  orgId: string,
  oldId: string,
) {
  if (!(yield* hasMoved())) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT i.id FROM avalon_engine_moved m
    JOIN avalon_engine_ids i ON i.org_id = m.org_id AND i.rid = m.rid
    WHERE m.org_id = ${orgId} AND m.old_id = ${oldId}`;
  return row?.id;
});

const OLD = "(SELECT old_id FROM avalon_engine_moved WHERE org_id = ?1)";
const after = (column: string) => `substr(${column}, instr(${column}, ':') + 1)`;
const newId = (old: string) => `(SELECT i.id FROM avalon_engine_moved m
  JOIN avalon_engine_ids i ON i.org_id = m.org_id AND i.rid = m.rid
  WHERE m.org_id = ?1 AND m.old_id = ${old})`;

/** Every column of a table that stays, with what the ledger says it holds. */
const staying = (tables: ReadonlyArray<OldTable>) =>
  tables.flatMap(({ name, columns }) => {
    const verdict = LEDGER[name];
    if (verdict?.is !== "stays" || !columns.includes("org_id")) return [];
    return columns.map((column) => ({ name, column, holds: verdict.names?.[column] }));
  });

export type Repointed = {
  /** `table.column` and how many of its values now name the new record. */
  readonly columns: Readonly<Record<string, number>>;
  /** Text left as written that has an old id in it, found through `movedRecord`. */
  readonly inside: Readonly<Record<string, number>>;
  readonly wrong: ReadonlyArray<string>;
};

/** Points the app's own rows (a task's chat, a pinned record, a bank line's match) at the new records. */
export const repoint = Effect.fn("SpaceMovein.repoint")(function* (
  orgId: AvalonOrgId,
  tables: ReadonlyArray<OldTable>,
) {
  const sql = yield* SqlClient.SqlClient;
  const columns: Record<string, number> = {};
  const inside: Record<string, number> = {};
  const wrong: Array<string> = [];
  const count = Effect.fnUntraced(function* (name: string, where: string) {
    const [row] = yield* sql.unsafe<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${quoted(name)} WHERE org_id = ?1 AND ${where}`,
      [orgId],
    );
    return row!.n;
  });
  for (const { name, column, holds } of staying(tables)) {
    const at = quoted(column);
    const place = `${name}.${column}`;
    const alone = `${at} IN ${OLD}`;
    const worded = `instr(${at}, ':') > 0 AND ${after(at)} IN ${OLD}`;
    if (holds === "id" || holds === "word:id") {
      const where = holds === "id" ? alone : worded;
      const before = yield* count(name, where);
      if (before === 0) continue;
      const into =
        holds === "id" ? newId(at) : `substr(${at}, 1, instr(${at}, ':')) || ${newId(after(at))}`;
      const news = `(SELECT i.id FROM avalon_engine_moved m JOIN avalon_engine_ids i
        ON i.org_id = m.org_id AND i.rid = m.rid WHERE m.org_id = ?1)`;
      const named = holds === "id" ? `${at} IN ${news}` : `${after(at)} IN ${news}`;
      const already = yield* count(name, named);
      yield* sql.unsafe(
        `UPDATE ${quoted(name)} SET ${at} = ${into} WHERE org_id = ?1 AND ${where}`,
        [orgId],
      );
      const left = yield* count(name, where);
      const now = yield* count(name, named);
      columns[place] = before;
      if (left !== 0 || now !== before + already)
        wrong.push(`${place}: ${before} named an old record, ${now} name a new one, ${left} left`);
      continue;
    }
    if (holds === "own" || column === SCOPE_NAME) continue;
    if (holds === undefined) {
      const found = yield* count(name, `(${alone} OR (${worded}))`);
      if (found > 0)
        wrong.push(`${place} names ${found} old records and the ledger doesn't say so`);
    }
    const written = yield* count(
      name,
      `typeof(${at}) = 'text' AND instr(${at}, 'rec_') > 0
        AND EXISTS (SELECT 1 FROM avalon_engine_moved m WHERE m.org_id = ?1
          AND instr(${at}, m.old_id) > 0)`,
    );
    if (written > 0) inside[place] = written;
  }
  return { columns, inside, wrong } satisfies Repointed;
});
