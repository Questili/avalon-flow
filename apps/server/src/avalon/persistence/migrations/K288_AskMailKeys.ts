import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { mailKey } from "../../connections/mailKey.ts";

/**
 * `mail_key`: an open card's subject as `mailKey` folds it (its saved edit, else the draft); a try
 * that ended before keeps main's lock alone. `heeded_at`: when a person acted on a card warning
 * of this try once what became of it was known. Safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = new Set(
    (yield* sql<{ name: string }>`PRAGMA table_info(avalon_connection_asks)`).map(
      ({ name }) => name,
    ),
  );
  if (!columns.has("mail_key"))
    yield* sql`ALTER TABLE avalon_connection_asks ADD COLUMN mail_key TEXT`;
  if (!columns.has("heeded_at"))
    yield* sql`ALTER TABLE avalon_connection_asks ADD COLUMN heeded_at INTEGER`;
  const mails = yield* sql<{ orgId: string; askId: string; subject: string | null }>`SELECT
      k.org_id AS "orgId", k.ask_id AS "askId",
      coalesce(
        CASE WHEN json_valid(w.state_json)
            AND json_extract(w.state_json, '$.send.edited') IS NOT NULL
          THEN json_extract(w.state_json, '$.send.subject') END,
        json_extract(k.payload_json, '$.subject')) AS subject
    FROM avalon_connection_asks k
    LEFT JOIN avalon_widgets w ON w.org_id = k.org_id AND w.widget_id = k.widget_id
    WHERE k.state = 'open' AND k.mail_key IS NULL AND json_valid(k.payload_json)
      AND json_extract(k.payload_json, '$._tag') = 'email'`;
  for (const mail of mails)
    if (typeof mail.subject === "string")
      yield* sql`UPDATE avalon_connection_asks SET mail_key = ${mailKey(mail.subject)}
        WHERE org_id = ${mail.orgId} AND ask_id = ${mail.askId}`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_connection_asks_mail_keys
    ON avalon_connection_asks (org_id, mail_key)`;
});
