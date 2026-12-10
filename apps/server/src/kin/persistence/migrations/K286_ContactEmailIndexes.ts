import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A mail-feed pass looks up only its senders' contacts (`ArrivalStore.rowsFor`): by main address,
 * and among the contacts that keep more than one, so it never walks every contact.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_records_contact_email
    ON kin_records (org_id, lower(json_extract(fields_json, '$.email')))
    WHERE register_id = 'contacts'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_records_contact_emails
    ON kin_records (org_id)
    WHERE register_id = 'contacts' AND json_type(fields_json, '$.emails') IS NOT NULL`;
});
