// oxlint-disable effecttsgo/node-builtin-import -- atomic SQLite snapshot and temp file cleanup.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class MoveinBackupError extends Schema.TaggedError<MoveinBackupError>()(
  "MoveinBackupError",
  { message: Schema.String },
) {}

const CHECKED_TABLES = [
  "kin_orgs",
  "kin_people",
  "kin_records",
  "kin_record_payments",
  "kin_record_changes",
  "kin_client_touches",
  "kin_bank_statements",
  "kin_messages",
  "kin_widgets",
  "kin_files",
] as const;

const tableCounts = Effect.fn("SpaceMovein.tableCounts")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const existing = new Set(
    (yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table'`).map(
      (one) => one.name,
    ),
  );
  const counts: Record<string, number> = {};
  for (const table of CHECKED_TABLES) {
    if (!existing.has(table)) continue;
    const [row] = yield* sql.unsafe<{ n: number }>(`SELECT COUNT(*) AS n FROM "${table}"`);
    counts[table] = row?.n ?? 0;
  }
  return counts;
});

/**
 * Creates a consistent standalone copy of the currently open database via SQLite `VACUUM INTO`,
 * safe under WAL mode without copying sidecar files.
 */
export const snapshotDatabase = Effect.fn("SpaceMovein.snapshot")(function* (targetPath: string) {
  const sql = yield* SqlClient.SqlClient;
  const abs = NodePath.resolve(targetPath);
  NodeFS.mkdirSync(NodePath.dirname(abs), { recursive: true });
  if (NodeFS.existsSync(abs)) {
    return yield* new MoveinBackupError({
      message: `Backup file already exists at ${abs}. Choose a different path or remove it first.`,
    });
  }
  yield* sql`VACUUM INTO ${abs}`.pipe(
    Effect.mapError(
      (cause) =>
        new MoveinBackupError({
          message: `Could not write a consistent database copy to ${abs}: ${String(cause)}`,
        }),
    ),
  );
  return abs;
});

/**
 * Verifies a backup copy before touching the live database: SQLite integrity check passes and
 * every core table has the exact same row count as the live database.
 */
export const verifyBackup = Effect.fn("SpaceMovein.verifyBackup")(function* (backupPath: string) {
  const liveCounts = yield* tableCounts();
  const check = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [integrity] = yield* sql<{ integrity_check: string }>`PRAGMA integrity_check`;
    if (integrity?.integrity_check !== "ok")
      return yield* new MoveinBackupError({
        message: `Backup integrity check failed: ${integrity?.integrity_check ?? "unknown"}`,
      });
    const backupCounts = yield* tableCounts();
    for (const [table, expected] of Object.entries(liveCounts)) {
      if (backupCounts[table] !== expected)
        return yield* new MoveinBackupError({
          message: `Backup mismatch on ${table}: live has ${expected} rows, backup has ${backupCounts[table] ?? 0}.`,
        });
    }
    return { path: backupPath, counts: backupCounts };
  });
  return yield* check.pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: backupPath, readonly: true })),
    Effect.mapError((error) =>
      error._tag === "MoveinBackupError"
        ? error
        : new MoveinBackupError({
            message: `Could not verify backup at ${backupPath}: ${String(error)}`,
          }),
    ),
  );
});

export const defaultBackupPath = (dbPath: string, now: number) => {
  const stamp = DateTime.formatIso(DateTime.makeUnsafe(now))
    .replaceAll(":", "-")
    .replace(/\.\d+Z$/, "Z");
  const dir = NodePath.dirname(dbPath);
  const ext = NodePath.extname(dbPath) || ".sqlite";
  const base = NodePath.basename(dbPath, ext);
  return NodePath.join(dir, `${base}.before-movein-${stamp}${ext}`);
};
