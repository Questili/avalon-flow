import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What each prefix names: a line the app wrote to one person, which their bell holds now. */
const MOVED = [
  "kin-holder-",
  "kin-given:",
  "kin-part:",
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
];

/** The bell. The lines it takes over are dismissed where they stand in chats; nothing is deleted. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_bell (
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
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_bell_shown
    ON kin_bell (org_id, person_id, seq) WHERE replaced = 0`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_bell_about
    ON kin_bell (org_id, person_id, about) WHERE replaced = 0`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_bell_waiting
    ON kin_bell (org_id, person_id) WHERE ring IS NULL AND replaced = 0 AND read_at IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_bell_at ON kin_bell (at)`;

  const moved = (column: string) =>
    sql.or(MOVED.map((prefix) => sql`substr(${sql(column)}, 1, ${prefix.length}) = ${prefix}`));
  // Screens and lists leave out a dismissed line only when it is one the app wrote as its own.
  yield* sql`UPDATE kin_messages SET status = 'dismissed', kind = 'system'
    WHERE author_kind = 'system' AND widget_id IS NULL AND status = 'posted'
      AND COALESCE(form, '') <> 'brief'
      AND (${moved("message_id")} OR message_id IN (
        SELECT 'kin-held:' || hold_id FROM kin_held_posts WHERE ${moved("kind")}))`;
  yield* sql`DELETE FROM kin_held_posts WHERE ${moved("kind")}`;
  yield* sql`DROP TABLE IF EXISTS kin_push_about`;
});
