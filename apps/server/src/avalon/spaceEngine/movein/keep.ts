import * as NodeZlib from "node:zlib";
import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { insertMany } from "./bulk.ts";
import { keptTables, LEDGER, SCOPE_NAME, type OldTable } from "./ledger.ts";

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** The old rows word for word, and which record each old id is now. Neither is ever changed. */
export const ensureKeptTables = Effect.fn("SpaceMovein.ensureKept")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_before (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    place TEXT NOT NULL,
    n INTEGER NOT NULL,
    body BLOB NOT NULL,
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

/** Every row of an old table as one line of JSON, its values in the order of the columns. */
const linesOf = Effect.fn("SpaceMovein.linesOf")(function* (
  orgId: AvalonOrgId,
  { name, columns }: OldTable,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql.unsafe<{ line: string }>(
    `SELECT json_array(${columns.map(quoted).join(", ")}) AS line FROM ${quoted(name)}
      WHERE org_id = ?`,
    [orgId],
  );
  return rows.map((row) => row.line);
});
const AT_ONCE = 1000;

/** Copies every row of the old tables as it is, packed a thousand to a piece. */
export const keepRows = Effect.fn("SpaceMovein.keepRows")(function* (
  orgId: AvalonOrgId,
  tables: ReadonlyArray<OldTable>,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const table of keptTables(tables)) {
    const lines = yield* linesOf(orgId, table);
    const pieces = [table.columns.join(" ")];
    for (let at = 0; at < lines.length; at += AT_ONCE)
      pieces.push(lines.slice(at, at + AT_ONCE).join("\n"));
    for (const [n, piece] of pieces.entries())
      yield* sql`INSERT INTO avalon_engine_before (org_id, place, n, body)
        VALUES (${orgId}, ${table.name}, ${n}, ${NodeZlib.gzipSync(piece)})`;
  }
});

/** The old tables whose rows are not exactly the ones kept, read back value by value. */
export const keptDiffers = Effect.fn("SpaceMovein.keptDiffers")(function* (
  orgId: AvalonOrgId,
  tables: ReadonlyArray<OldTable>,
) {
  const sql = yield* SqlClient.SqlClient;
  const wrong: Array<string> = [];
  let checked = 0;
  for (const table of keptTables(tables)) {
    const now = yield* linesOf(orgId, table);
    const pieces = yield* sql<{ body: Uint8Array }>`SELECT body FROM avalon_engine_before
      WHERE org_id = ${orgId} AND place = ${table.name} ORDER BY n`;
    const [columns, ...rest] = pieces.map((one) => NodeZlib.gunzipSync(one.body).toString("utf8"));
    const kept = rest.flatMap((piece) => piece.split("\n"));
    checked += now.length;
    const count = Map.groupBy(kept, (line) => line);
    const other = now.filter((line) => count.get(line)?.pop() === undefined).length;
    if (columns !== table.columns.join(" ") || other > 0 || now.length !== kept.length)
      wrong.push(`${table.name}: ${now.length} rows, ${kept.length} kept, ${other} different`);
  }
  return { checked, wrong };
});

/** Records which record each old id is now. A second record for one old id is an error, not a choice. */
export const rememberMoved = Effect.fn("SpaceMovein.rememberMoved")(function* (
  orgId: AvalonOrgId,
  moved: ReadonlyMap<string, number>,
) {
  yield* insertMany(
    "avalon_engine_moved",
    ["org_id", "old_id", "rid"],
    [...moved].map(([old, rid]) => [orgId, old, rid]),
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
/** The id in `word:id`, or in `word:id~file`, the name a folder keeps when it gives a role up. */
const after = (column: string) =>
  `substr(${column}, instr(${column}, ':') + 1, CASE WHEN instr(${column}, '~') > 0
    THEN instr(${column}, '~') - instr(${column}, ':') - 1 ELSE length(${column}) END)`;
const tail = (column: string) =>
  `CASE WHEN instr(${column}, '~') > 0 THEN substr(${column}, instr(${column}, '~')) ELSE '' END`;
/** An old record's id wherever it stands in a text. */
const NAMED = /rec_[A-Za-z0-9]+/g;
/** A name made of an id, such as `recipe:invoice:rec_…`: one word, and no address or JSON. */
const KEY = /^(?![[{"])(?!.*:\/\/)\S+$/;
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
  const moved = new Set(
    (yield* sql<{ id: string }>`SELECT old_id AS id FROM avalon_engine_moved
      WHERE org_id = ${orgId}`).map((one) => one.id),
  );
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
        holds === "id"
          ? newId(at)
          : `substr(${at}, 1, instr(${at}, ':')) || ${newId(after(at))} || ${tail(at)}`;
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
    const texts = yield* sql.unsafe<{ text: string }>(
      `SELECT ${at} AS text FROM ${quoted(name)}
        WHERE org_id = ? AND typeof(${at}) = 'text' AND instr(${at}, 'rec_') > 0`,
      [orgId],
    );
    const written = texts.filter((one) => one.text.match(NAMED)?.some((id) => moved.has(id)));
    if (written.length === 0) continue;
    // Something the app goes by, unlike a sentence or a card, would stop opening what it names.
    const keys = holds === undefined ? written.filter((one) => KEY.test(one.text)) : [];
    if (keys.length > 0)
      wrong.push(
        `${place} goes by an old entry's id in ${keys.length} rows, and the move doesn't know how`,
      );
    inside[place] = written.length;
  }
  return { columns, inside, wrong } satisfies Repointed;
});
