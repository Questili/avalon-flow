import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { WEEK_MS } from "../../durations.ts";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const wakeups = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('kin_wakeups')`;
  if (!wakeups.some((column) => column.name === "why_chat_id")) {
    yield* sql`ALTER TABLE kin_wakeups ADD COLUMN why_chat_id TEXT`;
    yield* sql`ALTER TABLE kin_wakeups ADD COLUMN why_person_id TEXT`;
    yield* sql`ALTER TABLE kin_wakeups ADD COLUMN why_code TEXT`;
  }
  const events = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('kin_events')`;
  if (!events.some((column) => column.name === "why_wakeup_id")) {
    yield* sql`ALTER TABLE kin_events ADD COLUMN why_wakeup_id TEXT`;
    // Old wake-ups kept their event id list even when the queue let those events go.
    const since = (yield* Clock.currentTimeMillis) - WEEK_MS;
    yield* sql`UPDATE kin_wakeups AS w
      SET why_chat_id = COALESCE(
        (SELECT c.chat_id FROM json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j
          JOIN kin_events e ON e.org_id = w.org_id AND e.event_id = j.value
          JOIN kin_chats c ON c.org_id = e.org_id AND c.chat_id = json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.chatId')
          ORDER BY j.key LIMIT 1),
        (SELECT l.owner_chat_id FROM kin_leads l WHERE l.org_id = w.org_id AND l.agent_id = w.agent_id)),
      why_person_id = (SELECT CASE WHEN COUNT(DISTINCT m.author_person_id) = 1 THEN MIN(m.author_person_id) END
        FROM json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j JOIN kin_events e ON e.org_id = w.org_id AND e.event_id = j.value
        JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.messageId')
          AND m.chat_id = json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.chatId') AND m.author_kind = 'human'
        WHERE e.tag IN ('chat.message', 'widget.action'))
      WHERE w.started_at >= ${since} AND w.why_chat_id IS NULL`;
    yield* sql`WITH attempts AS (
      SELECT w.org_id, w.wakeup_id, j.value AS event_id,
        ROW_NUMBER() OVER (PARTITION BY w.org_id, j.value ORDER BY w.started_at DESC, w.wakeup_id DESC) AS n
      FROM kin_wakeups w, json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j WHERE w.started_at >= ${since}
    )
    UPDATE kin_events AS e SET why_wakeup_id = a.wakeup_id FROM attempts a
    WHERE a.n = 1 AND e.org_id = a.org_id AND e.event_id = a.event_id`;
  }
  const messages = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('kin_messages')`;
  if (!messages.some((column) => column.name === "why_no_turn"))
    yield* sql`ALTER TABLE kin_messages ADD COLUMN why_no_turn TEXT`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_wakeups_chat
    ON kin_wakeups(org_id, why_chat_id, started_at, wakeup_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_events_received
    ON kin_events(org_id, received_at, event_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_events_chat
    ON kin_events(org_id, json_extract(CASE WHEN json_valid(json) THEN json END, '$.chatId'), received_at, event_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_events_message
    ON kin_events(org_id, json_extract(CASE WHEN json_valid(json) THEN json END, '$.chatId'), json_extract(CASE WHEN json_valid(json) THEN json END, '$.messageId'))`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_messages_reply
    ON kin_messages(org_id, chat_id, reply_to) WHERE author_kind = 'agent' AND reply_to IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_messages_chat
    ON kin_messages(org_id, chat_id, created_at, message_id) WHERE author_kind = 'human'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_trigger_received
    ON kin_trigger_inbox(org_id, received_at, fire_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_offline_at
    ON kin_offline_skips(org_id, at, kind, ref)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_delivery_updated
    ON kin_lead_deliveries(org_id, updated_at, event_id) WHERE status = 'fallback'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_mail_admission
    ON kin_arrivals(org_id, rule_held_at, arrival_id) WHERE event_id IS NULL
      AND rule_state IN ('held_cap', 'held_unverified', 'held_paused')`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_mail_settled
    ON kin_mail_rule_runs(org_id, settled_at, event_id, arrival_id) WHERE outcome IN ('held', 'nothing')`;
  yield* sql`CREATE TABLE IF NOT EXISTS kin_push_outcomes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    org_id TEXT NOT NULL REFERENCES kin_orgs(org_id),
    person_id TEXT NOT NULL,
    chat_id TEXT,
    message_id TEXT,
    platform TEXT CHECK (platform IN ('ios', 'android')),
    outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'quiet', 'badge', 'suppressed', 'dropped', 'skipped', 'failed')),
    reason TEXT NOT NULL,
    http_status INTEGER CHECK (http_status BETWEEN 100 AND 599)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_push_outcomes_at ON kin_push_outcomes(at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_push_outcomes_org ON kin_push_outcomes(org_id, at, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_push_outcomes_person ON kin_push_outcomes(org_id, person_id, at, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_push_outcomes_chat ON kin_push_outcomes(org_id, chat_id, at, seq)`;
  const held = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('kin_held_posts')`;
  if (!held.some((column) => column.name === "why_code")) {
    yield* sql`ALTER TABLE kin_held_posts ADD COLUMN why_code TEXT`;
    yield* sql`ALTER TABLE kin_held_posts ADD COLUMN why_wakeup_id TEXT`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_held_at
    ON kin_held_posts(org_id, held_at, hold_id) WHERE delivered_at IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_handoff_at
    ON kin_handoffs(org_id, created_at, message_id) WHERE route_state IN ('pending', 'waited')`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_connection_ask_at
    ON kin_connection_asks(org_id, proposed_at, ask_id) WHERE state = 'open'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_ask_at
    ON kin_asks(org_id, asked_at, ask_id) WHERE ending IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_profile_at
    ON kin_profile_changes(org_id, proposed_at, change_id) WHERE applied_at IS NULL AND declined_at IS NULL`;
});
