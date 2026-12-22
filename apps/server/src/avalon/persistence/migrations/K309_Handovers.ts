import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What an owner handed a teammate (`people/AvalonHandovers.ts`), until taken back. Money and Clients
 * stay `avalon_people.sees_money` and `sees_clients`, so they have no row here. `scope` is '' for a
 * handover of the whole thing. Who gave or took each one, and when, is in `avalon_operations`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_handovers (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL REFERENCES avalon_people(person_id),
    thing TEXT NOT NULL CHECK (thing IN
      ('books', 'people', 'agents', 'connections', 'mailbox', 'files', 'company')),
    scope TEXT NOT NULL DEFAULT '',
    given_by TEXT NOT NULL,
    given_at INTEGER NOT NULL,
    CHECK ((thing = 'mailbox') = (scope <> '')),
    PRIMARY KEY (org_id, person_id, thing, scope)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_handovers_thing
    ON avalon_handovers (org_id, thing, scope)`;
});
