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

/** Reads whether this company has already completed its one-time move to Spaces. */
export const readMoveinRecord = Effect.fn("SpaceMovein.readRecord")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const made = yield* sql`SELECT 1 FROM sqlite_schema
    WHERE type = 'table' AND name = 'avalon_engine_movein'`;
  if (made.length === 0) return undefined;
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
