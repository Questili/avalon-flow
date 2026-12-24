// oxlint-disable effecttsgo/node-builtin-import -- a page for page copy, made durable on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class MoveinBackupError extends Schema.TaggedError<MoveinBackupError>()(
  "MoveinBackupError",
  { message: Schema.String },
) {}

/** With no room left for its log or its lock file, SQLite only says that reading or writing failed. */
export const isFull = (said: string) => /disk is full|disk I\/O error|ENOSPC/i.test(said);
export const MAKE_ROOM =
  "Make room for about four times the size of the database, then run this again.";
const failed = (message: string) => (cause: unknown) =>
  new MoveinBackupError({
    message: isFull(String(cause))
      ? `The disk is full: there is no room for a copy of the database, so nothing was moved. ${MAKE_ROOM}`
      : `${message}: ${String(cause)}`,
  });

const SIDES = ["", "-wal", "-shm", "-journal"];
export const removeDatabase = (file: string) => {
  for (const side of SIDES) NodeFS.rmSync(`${file}${side}`, { force: true });
};
/**
 * Removes the backup of a move that was undone. Read afresh from disk: a move that was saved before
 * something else failed, or that can't be ruled out, keeps its only way back.
 */
export const removeUnusedBackup = (dbPath: string, backupPath: string) => {
  try {
    const live = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const made = live
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'avalon_engine_movein'",
        )
        .get();
      if (made && live.prepare("SELECT 1 FROM avalon_engine_movein LIMIT 1").get()) return;
    } finally {
      live.close();
    }
  } catch {
    return;
  }
  removeDatabase(backupPath);
};
const settle = (path: string) => {
  const at = NodeFS.openSync(path, "r");
  try {
    NodeFS.fsyncSync(at);
  } finally {
    NodeFS.closeSync(at);
  }
};

/**
 * Every page in one step. Between steps SQLite starts the copy again whenever something was
 * written, so beside a busy server a copy in small steps never ends.
 */
const ALL_AT_ONCE = 0x7fffffff;
/**
 * Copies the database page for page, what is still in its write-ahead log included, into one
 * private file that is whole on disk before it gets its name. `VACUUM INTO` would renumber rows
 * that message search points at.
 */
export const copyDatabase = Effect.fn("SpaceMovein.copyDatabase")(function* (
  from: string,
  target: string,
) {
  const to = NodePath.resolve(target);
  const partial = `${to}.partial`;
  yield* Effect.try({
    try: () => {
      NodeFS.mkdirSync(NodePath.dirname(to), { recursive: true });
      if (SIDES.some((side) => NodeFS.existsSync(`${to}${side}`)))
        throw new Error("a file with that name is already there");
      removeDatabase(partial);
      NodeFS.closeSync(NodeFS.openSync(partial, "wx", 0o600));
    },
    catch: failed(`Couldn't start a copy at ${to}`),
  });
  yield* Effect.tryPromise({
    try: async () => {
      const source = new NodeSqlite.DatabaseSync(from, { readOnly: true });
      try {
        await NodeSqlite.backup(source, partial, { rate: ALL_AT_ONCE });
      } finally {
        source.close();
      }
      const copy = new NodeSqlite.DatabaseSync(partial);
      try {
        // One file that opens on its own: no write-ahead log to lose beside it.
        copy.exec("PRAGMA journal_mode = DELETE");
        const said = copy.prepare("PRAGMA integrity_check").all();
        const only = said[0]?.integrity_check;
        if (said.length !== 1 || only !== "ok") throw new Error(`it is damaged: ${String(only)}`);
      } finally {
        copy.close();
      }
      settle(partial);
      NodeFS.renameSync(partial, to);
      settle(NodePath.dirname(to));
    },
    catch: failed(`Couldn't copy the database to ${to}`),
  }).pipe(Effect.onError(() => Effect.sync(() => removeDatabase(partial))));
  return to;
});

const BACKUP = "movein_backup";
/** Opens a backup beside the live database. Never inside a transaction: SQLite refuses there. */
export const withBackup = Effect.fn("SpaceMovein.withBackup")(function* <A, E, R>(
  file: string,
  work: Effect.Effect<A, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.acquireUseRelease(
    sql.unsafe(`ATTACH DATABASE ? AS ${BACKUP}`, [file]),
    () => work,
    // By now the move is saved or undone; a backup left open closes with the connection.
    () => sql.unsafe(`DETACH DATABASE ${BACKUP}`).pipe(Effect.ignore),
  );
});

/**
 * Every table whose rows in the backup aren't the live ones, value for value. Run after the move
 * holds the write lock, so nothing can have been written in between.
 */
export const backupDiffers = Effect.fn("SpaceMovein.backupDiffers")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tablesOf = (schema: string) =>
    sql.unsafe<{ name: string; ddl: string }>(
      `SELECT name, sql AS ddl FROM ${schema}.sqlite_schema WHERE type = 'table'
        AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`,
    );
  const live = new Map((yield* tablesOf("main")).map((one) => [one.name, one.ddl]));
  const kept = new Map((yield* tablesOf(BACKUP)).map((one) => [one.name, one.ddl]));
  const wrong: Array<string> = [];
  let checked = 0;
  for (const name of new Set([...live.keys(), ...kept.keys()])) {
    const ddl = live.get(name);
    if (ddl !== kept.get(name)) {
      wrong.push(`${name} isn't the same table in the backup`);
      continue;
    }
    // A virtual table's rows are in tables of their own, which are compared.
    if (ddl === undefined || /^\s*CREATE\s+VIRTUAL/i.test(ddl)) continue;
    const at = `"${name.replaceAll('"', '""')}"`;
    const [row] = yield* sql.unsafe<{ n: number; kept: number; differ: number }>(
      `SELECT (SELECT COUNT(*) FROM main.${at}) AS n, (SELECT COUNT(*) FROM ${BACKUP}.${at}) AS kept,
        (SELECT COUNT(*) FROM (SELECT * FROM main.${at} EXCEPT SELECT * FROM ${BACKUP}.${at})) AS differ`,
    );
    checked += 1;
    if (row!.n !== row!.kept || row!.differ > 0)
      wrong.push(`${name}: ${row!.n} rows, ${row!.kept} in the backup, ${row!.differ} different`);
  }
  return { checked, wrong };
});

const before = (dbPath: string) => {
  const ext = NodePath.extname(dbPath) || ".sqlite";
  return { name: `${NodePath.basename(dbPath, ext)}.before-spaces-`, ext };
};
export const defaultBackupPath = (dbPath: string, now: number) => {
  const stamp = DateTime.formatIso(DateTime.makeUnsafe(now)).replaceAll(":", "-").slice(0, 19);
  const { name, ext } = before(dbPath);
  return NodePath.join(NodePath.dirname(dbPath), `${name}${stamp}${ext}`);
};
/** The backups earlier runs made beside the database. A run that was killed can't take its own away. */
export const backupsBeside = (dbPath: string): ReadonlyArray<string> => {
  const { name } = before(dbPath);
  const folder = NodePath.dirname(NodePath.resolve(dbPath));
  return NodeFS.readdirSync(folder)
    .filter((one) => one.startsWith(name))
    .toSorted()
    .map((one) => NodePath.join(folder, one));
};
export const rehearsalPath = (dbPath: string) => `${NodePath.resolve(dbPath)}.spaces-rehearsal`;
