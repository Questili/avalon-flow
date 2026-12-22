import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Who a workflow's tasks are for is kept as approved when it is turned on ('owners': Only me),
// not read again from its list. A workflow already on keeps what it makes today: Only me only
// for a date start on a list that is private now, as `resolveCustomRegister` decides it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_space_processes)`;
  if (!columns.some((column) => column.name === "audience"))
    yield* sql`ALTER TABLE avalon_space_processes ADD COLUMN audience TEXT`;
  yield* sql`UPDATE avalon_space_processes AS p SET audience = CASE
      WHEN p.event = 'date' AND EXISTS (SELECT 1 FROM avalon_registers g
        WHERE g.org_id = p.org_id AND g.register_id = p.source AND g.built_in = 0
          AND g.archived_at IS NULL
          AND NOT (json_extract(g.definition_json, '$.team') IS 1
            AND json_extract(g.definition_json, '$.sensitive') IS 0
            AND json_type(g.definition_json, '$.teamSince') IS 'integer'
            AND json_extract(g.definition_json, '$.teamSince') >= 0))
      THEN 'owners' ELSE 'team' END
    WHERE p.status = 'active' AND p.audience IS NULL`;
});
