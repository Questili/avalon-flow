import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeCounts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number)),
);

export type MoveinRecord = {
  readonly orgId: string;
  readonly movedAt: number;
  readonly movedBy: string;
  readonly definition: number;
  readonly counts: Readonly<Record<string, number>>;
};

/** Written last, in the move's own transaction: a company has this row only when all of it moved. */
export const ensureMoveinTable = Effect.fn("SpaceMovein.ensureTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_movein (
    org_id TEXT NOT NULL PRIMARY KEY,
    moved_at INTEGER NOT NULL,
    moved_by TEXT NOT NULL,
    definition INTEGER NOT NULL,
    counts_json TEXT NOT NULL
  ) STRICT, WITHOUT ROWID`;
});

const CLOSED = "These lists are Spaces now. Add it or change it there.";
/**
 * Whatever still writes to the old lists is refused once a company has moved. It would be kept
 * where no Space reads it, and nobody would know. Clearing a chat still empties the one column that
 * names a message there (`MESSAGE_POINTERS`), or no chat an old record came from could be cleared.
 */
export const closeOldLists = Effect.fn("SpaceMovein.closeOldLists")(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const table of ["avalon_records", "avalon_record_payments"]) {
    const columns = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info(${table})
      WHERE name <> 'source_message_id'`;
    const update = `UPDATE OF ${columns.map((one) => `"${one.name}"`).join(", ")}`;
    for (const [name, write] of [
      ["insert", "INSERT"],
      ["update", update],
    ] as const)
      yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS ${table}_moved_${name}
        BEFORE ${write} ON ${table}
        WHEN NEW.org_id IN (SELECT org_id FROM avalon_engine_movein)
        BEGIN SELECT RAISE(ABORT, '${CLOSED}'); END`);
  }
});

/**
 * Whether the company still has its old lists to move. A Space made before that would stand in the
 * move's way, and the move is for a company with none.
 */
export const hasYetToMove = Effect.fn("SpaceMovein.hasYetToMove")(function* (orgId: string) {
  if ((yield* readMoveinRecord(orgId)) !== undefined) return false;
  const sql = yield* SqlClient.SqlClient;
  const old = yield* sql`SELECT 1 FROM avalon_records WHERE org_id = ${orgId} LIMIT 1`;
  return old.length > 0;
});

export const hasMoveinTable = Effect.fn("SpaceMovein.hasTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const made = yield* sql`SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'avalon_engine_movein'`;
  return made.length > 0;
});

/** Reads whether this company has already completed its one-time move to Spaces. */
export const readMoveinRecord = Effect.fn("SpaceMovein.readRecord")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* hasMoveinTable())) return undefined;
  const [row] = yield* sql<{
    orgId: string;
    movedAt: number;
    movedBy: string;
    definition: number;
    countsJson: string;
  }>`SELECT org_id AS "orgId", moved_at AS "movedAt", moved_by AS "movedBy",
      definition, counts_json AS "countsJson"
    FROM avalon_engine_movein WHERE org_id = ${orgId}`;
  if (row === undefined) return undefined;
  return {
    orgId: row.orgId,
    movedAt: row.movedAt,
    movedBy: row.movedBy,
    definition: row.definition,
    counts: Option.getOrElse(decodeCounts(row.countsJson), () => ({})),
  } satisfies MoveinRecord;
});
