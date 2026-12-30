import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Quiet hours belong to each person now. Whoever went by their company's keeps them as their own;
 * a company whose window is empty (equal ends) had none to keep.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_people SET quiet_hours_json = company.hours
    FROM (SELECT org_id, json_object('from', json_extract(quiet_hours_json, '$.from'),
        'to', json_extract(quiet_hours_json, '$.to')) AS hours
      FROM avalon_trigger_settings
      WHERE CASE WHEN json_valid(quiet_hours_json) THEN json_extract(quiet_hours_json, '$.from')
        <> json_extract(quiet_hours_json, '$.to') ELSE 0 END) AS company
    WHERE company.org_id = avalon_people.org_id AND avalon_people.quiet_hours_json IS NULL
      AND avalon_people.removed_at IS NULL`;
});
