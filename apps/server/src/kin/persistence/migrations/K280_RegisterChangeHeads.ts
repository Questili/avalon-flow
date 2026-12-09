import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Each register's latest record change, kept beside `kin_record_changes` by a trigger, so asking
 * "what changed last in clients, deals or projects" costs one lookup however many tasks, docs or
 * invoices changed since.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_register_change_heads (
    org_id TEXT NOT NULL,
    register_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    PRIMARY KEY (org_id, register_id)
  )`;
  yield* sql`INSERT INTO kin_register_change_heads (org_id, register_id, seq)
    SELECT c.org_id, r.register_id, MAX(c.seq) FROM kin_record_changes c
    JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    GROUP BY c.org_id, r.register_id
    ON CONFLICT (org_id, register_id) DO UPDATE SET seq = MAX(seq, excluded.seq)`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS kin_record_change_head AFTER INSERT ON kin_record_changes
  BEGIN
    INSERT INTO kin_register_change_heads (org_id, register_id, seq)
      SELECT NEW.org_id, r.register_id, NEW.seq FROM kin_records r
      WHERE r.org_id = NEW.org_id AND r.record_id = NEW.record_id
      ON CONFLICT (org_id, register_id) DO UPDATE SET seq = MAX(seq, excluded.seq);
  END`;
});
