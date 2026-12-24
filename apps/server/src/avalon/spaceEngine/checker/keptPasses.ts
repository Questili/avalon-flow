import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Pass, SEARCH_ID } from "./passes.ts";
import type { KeptPasses } from "./process.ts";

/** The live version's is among them for as long as nobody has this many others checked after it. */
const MOST = 40;
const PassJson = Schema.fromJsonString(Pass);
const written = Schema.encodeEffect(PassJson);
const read = Schema.decodeUnknownEffect(Schema.Array(PassJson));

/** Each company's own passes. One that can't be read or kept only means a longer check. */
export const sqlPasses = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_passes (
    org_id TEXT NOT NULL,
    key TEXT NOT NULL,
    search TEXT NOT NULL,
    json TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, key)
  ) STRICT, WITHOUT ROWID`;
  return (orgId: string): KeptPasses => ({
    read: sql<{ json: string }>`SELECT json FROM avalon_engine_passes
      WHERE org_id = ${orgId} AND search = ${SEARCH_ID} ORDER BY at DESC`.pipe(
      Effect.flatMap((rows) => read(rows.map((row) => row.json))),
      Effect.catchCause((cause) =>
        Effect.as(Effect.logWarning("The passes of a company's Spaces can't be read", cause), []),
      ),
    ),
    keep: Effect.fn("SpacePasses.keep")(
      function* (pass: Pass) {
        const at = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO avalon_engine_passes (org_id, key, search, json, at)
          VALUES (${orgId}, ${pass.key}, ${pass.search}, ${yield* written(pass)}, ${at})
          ON CONFLICT (org_id, key) DO UPDATE SET
            search = excluded.search, json = excluded.json, at = excluded.at`;
        yield* sql`DELETE FROM avalon_engine_passes WHERE org_id = ${orgId} AND (search <> ${SEARCH_ID}
          OR key NOT IN (SELECT key FROM avalon_engine_passes WHERE org_id = ${orgId}
            ORDER BY at DESC LIMIT ${MOST}))`;
      },
      Effect.ignore({ log: true }),
    ),
  });
});
