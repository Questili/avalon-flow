import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Each PDF printed from a record, by its bytes: whose page it is and what that page said. And which
 * asks are a mail that came back after its PDF was refused.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_printed_pages (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    sha256 TEXT NOT NULL,
    record_id TEXT NOT NULL,
    page TEXT NOT NULL,
    says TEXT NOT NULL,
    plain INTEGER NOT NULL DEFAULT 0 CHECK (plain IN (0, 1)),
    person_id TEXT,
    facts_json TEXT,
    made_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, sha256, record_id, page)
  ) STRICT, WITHOUT ROWID`;
  const columns = yield* sql<{ name: string }>`SELECT name
    FROM pragma_table_info('avalon_connection_asks') WHERE name = 'came_back'`;
  if (columns.length === 0)
    yield* sql`ALTER TABLE avalon_connection_asks ADD COLUMN came_back INTEGER NOT NULL DEFAULT 0`;
  // What the mails so far carried already says it.
  yield* sql`INSERT OR IGNORE INTO avalon_printed_pages
      (org_id, sha256, record_id, page, says, plain, made_at)
    SELECT k.org_id, json_extract(f.value, '$.sha256'), json_extract(f.value, '$.entryRecordId'),
      json_extract(f.value, '$.printed.page'), json_extract(f.value, '$.printed.says'),
      COALESCE(json_extract(f.value, '$.plain'), 0), k.proposed_at
    FROM avalon_connection_asks k, json_each(k.payload_json, '$.attachments') f
    WHERE json_valid(k.payload_json) AND json_extract(f.value, '$.sha256') IS NOT NULL
      AND json_extract(f.value, '$.entryRecordId') IS NOT NULL
      AND json_extract(f.value, '$.printed.page') IS NOT NULL
      AND json_extract(f.value, '$.printed.says') IS NOT NULL
    ORDER BY k.proposed_at DESC`;
});
