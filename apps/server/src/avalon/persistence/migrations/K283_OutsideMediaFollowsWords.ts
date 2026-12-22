import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whatever rewrites a message's words or its choice card's draft, every outside media decision of
 * that message stops loading until a read checks it against the new text with the real extractor
 * (`keepUnstored`): one still there gets its place back with its decision kept, one gone stays
 * "not in the message now" (`position = -1`). No text is matched here.
 */
const stale = `UPDATE avalon_message_outside_media SET position = -1
    WHERE org_id = NEW.org_id AND message_id = NEW.message_id AND position >= 0;`;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS avalon_message_outside_media_words
    AFTER UPDATE OF body ON avalon_messages WHEN OLD.body IS NOT NEW.body
    BEGIN ${stale} END`);
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS avalon_message_outside_media_draft
    AFTER UPDATE OF state_json ON avalon_widgets
    WHEN NEW.type = 'choice'
      AND json_extract(OLD.state_json, '$.draft') IS NOT json_extract(NEW.state_json, '$.draft')
    BEGIN ${stale} END`);
});
