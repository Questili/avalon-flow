import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Per-message outside media decisions (`auto` vs `tap`, plus the canonical fetch URL chosen by
 * `webAddressForFetch`) recorded when a message is written so the rule survives restarts and
 * never needs to re-read an evicted in-memory turn link cache. Messages from before it have no
 * stored rows: they are decided on read from the message row, and one whose turn is unknown waits.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_message_outside_media (
    org_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    address TEXT NOT NULL,
    fetch_url TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('media', 'favicon')),
    host TEXT,
    load TEXT NOT NULL CHECK (load IN ('auto', 'tap')),
    position INTEGER NOT NULL,
    PRIMARY KEY (org_id, message_id, kind, address)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_message_outside_media_msg
    ON avalon_message_outside_media(org_id, message_id, position)`;
});
