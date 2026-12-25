import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [had] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_bill_sender_mail')
    WHERE name = 'verdict'`;
  if (had !== undefined) return;
  yield* sql`ALTER TABLE avalon_bill_sender_mail ADD COLUMN verdict TEXT
    CHECK (verdict IN ('bill', 'other', 'unsure'))`;
  yield* sql`ALTER TABLE avalon_bill_sender_mail ADD COLUMN card_subject TEXT`;
  yield* sql`ALTER TABLE avalon_bill_sender_mail ADD COLUMN check_after INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE INDEX avalon_bill_sender_mail_due
    ON avalon_bill_sender_mail (org_id, check_after, received_at DESC, mail_key) WHERE verdict IS NULL`;
  yield* sql`UPDATE avalon_bill_senders SET seen_count = 0, first_seen_at = NULL, last_seen_at = NULL
    WHERE state = 'candidate' AND widget_id IS NULL`;
});
