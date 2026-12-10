import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { mailKey } from "../../connections/mailKey.ts";

/**
 * `mail_key`: the subject a mail ask would go with, as `mailKey` folds it (an open card's saved
 * edit, else what was confirmed, else the draft), so every try at the same mail is found by it.
 * `heeded_at`: when a person confirmed or cancelled a card warning of this try, once what became
 * of it was known; its warning is over then. Safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = new Set(
    (yield* sql<{ name: string }>`PRAGMA table_info(kin_connection_asks)`).map(({ name }) => name),
  );
  if (!columns.has("mail_key"))
    yield* sql`ALTER TABLE kin_connection_asks ADD COLUMN mail_key TEXT`;
  if (!columns.has("heeded_at"))
    yield* sql`ALTER TABLE kin_connection_asks ADD COLUMN heeded_at INTEGER`;
  const mails = yield* sql<{ orgId: string; askId: string; subject: string | null }>`SELECT
      k.org_id AS "orgId", k.ask_id AS "askId",
      coalesce(
        CASE WHEN k.state = 'open' AND json_valid(w.state_json)
            AND json_extract(w.state_json, '$.send.edited') IS NOT NULL
          THEN json_extract(w.state_json, '$.send.subject') END,
        json_extract(k.payload_json, '$.confirmed.subject'),
        json_extract(k.payload_json, '$.subject')) AS subject
    FROM kin_connection_asks k
    LEFT JOIN kin_widgets w ON w.org_id = k.org_id AND w.widget_id = k.widget_id
    WHERE k.mail_key IS NULL AND json_valid(k.payload_json)
      AND json_extract(k.payload_json, '$._tag') = 'email'`;
  for (const mail of mails)
    if (typeof mail.subject === "string")
      yield* sql`UPDATE kin_connection_asks SET mail_key = ${mailKey(mail.subject)}
        WHERE org_id = ${mail.orgId} AND ask_id = ${mail.askId}`;
  yield* sql`CREATE INDEX IF NOT EXISTS kin_connection_asks_mail_keys
    ON kin_connection_asks (org_id, mail_key)`;
});
