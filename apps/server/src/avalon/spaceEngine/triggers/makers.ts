import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Who these automations of a Space act as, by name. */
export const makersOf = Effect.fn("SpaceTriggers.makersOf")(function* (
  orgId: string,
  space: string,
  parts: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ name: string }>`SELECT DISTINCT p.display_name AS name
    FROM avalon_engine_triggers t
    JOIN avalon_people p ON p.org_id = t.org_id AND p.person_id = t.made_by
    WHERE t.org_id = ${orgId} AND t.space = ${space} AND t.state <> 'removed'
      AND ${sql.in("t.part", parts)}
    ORDER BY name`;
  return rows.map((row) => row.name);
});
