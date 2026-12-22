import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Stores why a mailbox's sender-check verdict read "not checked", and indexes 7-day mailbox scans. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = new Set(
    (yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('avalon_arrivals')`).map(
      ({ name }) => name,
    ),
  );
  if (!columns.has("sender_check_reason"))
    yield* sql`ALTER TABLE avalon_arrivals ADD COLUMN sender_check_reason TEXT CHECK (
      sender_check_reason IS NULL OR sender_check_reason IN (
        'no_stamp', 'multiple_stamps', 'unknown_stamp', 'no_compauth', 'no_dmarc_for_domain', 'draft'
      )
    )`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_arrivals_mailbox_noticed
    ON avalon_arrivals (org_id, connection_id, noticed_at)`;
});
