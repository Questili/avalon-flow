import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What a company's details said before each change of them, up to which change of a record. So a page
 * can be printed with the details of when its record was numbered, and a record from before this table
 * reads the first ones kept: those there were when it came.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_company_profile_past (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    until_seq INTEGER NOT NULL,
    profile_json TEXT NOT NULL,
    PRIMARY KEY (org_id, until_seq)
  ) STRICT, WITHOUT ROWID`;
  // Of details that changed twice with no record changed between, only the first were ever on a record.
  const keep = (said: string) => `INSERT INTO avalon_company_profile_past
      SELECT NEW.org_id, l.seq, ${said}
      FROM (SELECT MAX(seq) AS seq FROM avalon_engine_changes WHERE org_id = NEW.org_id) l
      WHERE l.seq IS NOT NULL AND NOT EXISTS (SELECT 1 FROM avalon_company_profile_past p
        WHERE p.org_id = NEW.org_id AND p.until_seq = l.seq)`;
  // Exchange rates, and what is noted while a country isn't chosen, are on no page.
  const told = (row: string) =>
    `json_remove(${row}.profile_json, '$.rates', '$.autoRates', '$.countryPending', '$.countryWaiting', '$.countryAsk')`;
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS avalon_company_profile_changed
    AFTER UPDATE OF profile_json ON avalon_company_profile
    WHEN ${told("OLD")} IS NOT ${told("NEW")}
    BEGIN ${keep("OLD.profile_json")}; END`);
  // A company from before it had to choose a country may have no details saved until now.
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS avalon_company_profile_first
    AFTER INSERT ON avalon_company_profile
    BEGIN ${keep("'{}'")}; END`);
});
