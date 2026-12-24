import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * What each prefix names: a line the app wrote to one person, which their bell holds now. Saved ids
 * keep the name the app had then; only the two held kinds were ever saved under both names.
 */
const MOVED = [
  "kin-holder-",
  "kin-given:",
  "avalon-given:",
  "kin-part:",
  "avalon-part:",
  "space-trig:",
  "space-trig-stop:",
  "space-feed:",
  "mail-rule:",
  "kin-leaver-mail-rules:",
  "kin-leaver-routines:",
  "recovery-used:",
  "device-linked:",
  "device-linked-owner:",
  "device-removed:",
  "kin-host:low-space:",
  "kin-host:backup-failed:",
  "kin-offline:",
  "kin-memory:",
  "kin-refused-model:",
  "kin-relisted-model:",
  "kin-watchdog:objective_at_risk:",
  "kin-private-destination:",
  "kin-reminder-changed:",
  "kin-tool-lapsed:",
];

/** The bell. The lines it takes over are dismissed where they stand in chats; nothing is deleted. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_bell (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    -- What was told, so telling it again writes nothing.
    news_id TEXT NOT NULL,
    -- The record and kind of news: a newer row with it takes this one's place.
    about TEXT NOT NULL,
    at INTEGER NOT NULL,
    title TEXT NOT NULL,
    line TEXT NOT NULL,
    records_json TEXT,
    -- It says that this wait of its record is due, and goes when that is no longer so.
    wait TEXT,
    -- Its record was unfinished when it was told, so finishing it takes the row away.
    unfinished INTEGER NOT NULL DEFAULT 0 CHECK (unfinished IN (0, 1)),
    -- The number it speaks of, checked again for its reader.
    ask_json TEXT,
    to_json TEXT,
    -- Rings in quiet hours too.
    urgent INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0, 1)),
    -- The push that told of it, 0 when none will.
    ring INTEGER,
    read_at INTEGER,
    replaced INTEGER NOT NULL DEFAULT 0 CHECK (replaced IN (0, 1)),
    UNIQUE (org_id, person_id, news_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_bell_shown
    ON avalon_bell (org_id, person_id, seq) WHERE replaced = 0`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_bell_about
    ON avalon_bell (org_id, person_id, about) WHERE replaced = 0`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_bell_waiting
    ON avalon_bell (org_id, person_id) WHERE ring IS NULL AND replaced = 0 AND read_at IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_bell_at ON avalon_bell (at)`;

  const moved = (column: string) =>
    sql.or(MOVED.map((prefix) => sql`substr(${sql(column)}, 1, ${prefix.length}) = ${prefix}`));
  // Screens and lists leave out a dismissed line only when it is one the app wrote as its own.
  const dismiss = (which: Statement.Fragment) =>
    sql<{ orgId: string; chatId: string }>`UPDATE avalon_messages
      SET status = 'dismissed', kind = 'system'
      WHERE author_kind = 'system' AND widget_id IS NULL AND status = 'posted'
        AND COALESCE(form, '') <> 'brief' AND ${which}
      RETURNING org_id AS "orgId", chat_id AS "chatId"`;
  const from = [
    ...(yield* dismiss(moved("message_id"))),
    ...(yield* dismiss(sql`message_id IN (
      SELECT 'kin-held:' || hold_id FROM avalon_held_posts WHERE ${moved("kind")})`)),
  ];
  yield* sql`DELETE FROM avalon_held_posts WHERE ${moved("kind")}`;
  yield* sql`DROP TABLE IF EXISTS avalon_push_about`;

  // A follow-up is told in the bell too. What someone writes in its chat after it was the only one
  // they were told of still answers it.
  const pings = yield* sql<{ name: string }>`PRAGMA table_info(avalon_ping_items)`;
  if (!pings.some(({ name }) => name === "alone_seq"))
    yield* sql`ALTER TABLE avalon_ping_items ADD COLUMN alone_seq INTEGER`;
  const [told] = yield* sql`SELECT 1 FROM sqlite_master WHERE name = 'avalon_ping_deliveries'`;
  if (told !== undefined) {
    from.push(
      ...(yield* dismiss(sql`message_id IN (SELECT message_id FROM avalon_ping_deliveries)`)),
    );
    yield* sql`UPDATE avalon_ping_items SET alone_seq = (SELECT MIN(d.seq) FROM avalon_ping_deliveries d
      WHERE d.org_id = avalon_ping_items.org_id AND d.person = avalon_ping_items.person
        AND d.item_id = avalon_ping_items.item_id AND d.item_count = 1)`;
    yield* sql`DROP TABLE avalon_ping_deliveries`;
  }
  const messages = yield* sql<{ name: string }>`PRAGMA table_info(avalon_messages)`;
  if (messages.some(({ name }) => name === "tool_lapsed_json"))
    yield* sql`ALTER TABLE avalon_messages DROP COLUMN tool_lapsed_json`;

  // A chat stands in lists where its last line still shown puts it.
  for (const { orgId, chatId } of new Map(
    from.map((one) => [`${one.orgId}\0${one.chatId}`, one]),
  ).values())
    yield* sql`UPDATE avalon_chats SET last_message_at = (SELECT created_at FROM avalon_messages
        WHERE org_id = ${orgId} AND chat_id = ${chatId} AND status = 'posted'
        ORDER BY seq DESC LIMIT 1)
      WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
});
