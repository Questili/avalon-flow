import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whatever rewrites a message's words or its choice card's draft, an outside address the new text
 * no longer holds stops loading at once: the same rule the recorder applies (an `auto` decision
 * goes, a `tap` one stays as "not in the message now"), kept by the database so no writer can
 * skip it. Matching is by plain text: a false "gone" only fails closed until the next feed read.
 */
// Inside a trigger the table goes by its name: an alias doesn't resolve there.
const T = "kin_message_outside_media";

const gone = (body: string, draft: string) => {
  const holds = (text: string) => `(instr(coalesce(${text}, ''), ${T}.address) > 0
      OR (${T}.host IS NOT NULL AND instr(lower(coalesce(${text}, '')), ${T}.host) > 0))`;
  return `NOT ${holds(body)} AND NOT ${holds(draft)}`;
};

const forget = (scope: string, body: string, draft: string) => `
    DELETE FROM ${T}
      WHERE ${scope} AND ${T}.load = 'auto' AND ${gone(body, draft)};
    UPDATE ${T} SET position = -1
      WHERE ${scope} AND ${T}.load = 'tap' AND ${T}.position >= 0 AND ${gone(body, draft)};`;

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS kin_message_outside_media_words
    AFTER UPDATE OF body ON kin_messages WHEN OLD.body IS NOT NEW.body BEGIN${forget(
      `${T}.org_id = NEW.org_id AND ${T}.message_id = NEW.message_id`,
      "NEW.body",
      `(SELECT json_extract(w.state_json, '$.draft') FROM kin_widgets w
        WHERE w.org_id = NEW.org_id AND w.widget_id = NEW.widget_id AND w.type = 'choice')`,
    )}
  END`);
  yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS kin_message_outside_media_draft
    AFTER UPDATE OF state_json ON kin_widgets
    WHEN NEW.type = 'choice'
      AND json_extract(OLD.state_json, '$.draft') IS NOT json_extract(NEW.state_json, '$.draft')
    BEGIN${forget(
      `${T}.org_id = NEW.org_id AND ${T}.message_id IN (SELECT m.message_id FROM kin_messages m
        WHERE m.org_id = NEW.org_id AND m.widget_id = NEW.widget_id)`,
      `(SELECT m.body FROM kin_messages m
        WHERE m.org_id = ${T}.org_id AND m.message_id = ${T}.message_id)`,
      "json_extract(NEW.state_json, '$.draft')",
    )}
  END`);
});
