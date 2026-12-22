import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { WEEK_MS } from "../../durations.ts";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const wakeups = yield* sql<{
    name: string;
  }>`SELECT name FROM pragma_table_info('avalon_wakeups')`;
  if (!wakeups.some((column) => column.name === "why_chat_id")) {
    yield* sql`ALTER TABLE avalon_wakeups ADD COLUMN why_chat_id TEXT`;
    yield* sql`ALTER TABLE avalon_wakeups ADD COLUMN why_code TEXT`;
  }
  const events = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('avalon_events')`;
  if (!events.some((column) => column.name === "why_wakeup_id")) {
    yield* sql`ALTER TABLE avalon_events ADD COLUMN why_wakeup_id TEXT`;
    // Old wake-ups kept their event id list even when the queue let those events go.
    const since = (yield* Clock.currentTimeMillis) - WEEK_MS;
    yield* sql`UPDATE avalon_wakeups AS w
      SET why_chat_id = COALESCE(
        (SELECT c.chat_id FROM json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j
          JOIN avalon_events e ON e.org_id = w.org_id AND e.event_id = j.value
          JOIN avalon_chats c ON c.org_id = e.org_id AND c.chat_id = json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.chatId')
          ORDER BY j.key LIMIT 1),
        (SELECT l.owner_chat_id FROM avalon_leads l WHERE l.org_id = w.org_id AND l.agent_id = w.agent_id))
      WHERE w.started_at >= ${since} AND w.why_chat_id IS NULL`;
    yield* sql`WITH attempts AS (
      SELECT w.org_id, w.wakeup_id, j.value AS event_id,
        ROW_NUMBER() OVER (PARTITION BY w.org_id, j.value ORDER BY w.started_at DESC, w.wakeup_id DESC) AS n
      FROM avalon_wakeups w, json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j WHERE w.started_at >= ${since}
    )
    UPDATE avalon_events AS e SET why_wakeup_id = a.wakeup_id FROM attempts a
    WHERE a.n = 1 AND e.org_id = a.org_id AND e.event_id = a.event_id`;
  }
  const messages = yield* sql<{
    name: string;
  }>`SELECT name FROM pragma_table_info('avalon_messages')`;
  if (!messages.some((column) => column.name === "why_no_turn"))
    yield* sql`ALTER TABLE avalon_messages ADD COLUMN why_no_turn TEXT`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_wakeups_chat
    ON avalon_wakeups(org_id, why_chat_id, started_at, wakeup_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_events_received
    ON avalon_events(org_id, received_at, event_id) WHERE replied_at IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_events_chat
    ON avalon_events(org_id, json_extract(CASE WHEN json_valid(json) THEN json END, '$.chatId'), received_at, event_id) WHERE replied_at IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_events_message
    ON avalon_events(org_id, json_extract(CASE WHEN json_valid(json) THEN json END, '$.chatId'), json_extract(CASE WHEN json_valid(json) THEN json END, '$.messageId')) WHERE json_valid(json)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_messages_reply
    ON avalon_messages(org_id, chat_id, reply_to) WHERE author_kind = 'agent' AND reply_to IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_messages_chat
    ON avalon_messages(org_id, chat_id, created_at, message_id) WHERE author_kind = 'human'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_trigger_received
    ON avalon_trigger_inbox(org_id, received_at, fire_id) WHERE attempts > 0 OR outcome_json IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_offline_at
    ON avalon_offline_skips(org_id, at, kind, ref)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_delivery_updated
    ON avalon_lead_deliveries(org_id, updated_at, event_id) WHERE status = 'fallback'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_mail_admission
    ON avalon_arrivals(org_id, rule_held_at, arrival_id) WHERE event_id IS NULL
      AND rule_state IN ('held_cap', 'held_unverified', 'held_paused')`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_mail_settled
    ON avalon_mail_rule_runs(org_id, settled_at, event_id, arrival_id) WHERE outcome IN ('held', 'nothing')`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_push_outcomes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    person_id TEXT NOT NULL,
    chat_id TEXT,
    message_id TEXT,
    platform TEXT CHECK (platform IN ('ios', 'android')),
    outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'quiet', 'badge', 'suppressed', 'dropped', 'skipped', 'failed')),
    reason TEXT NOT NULL,
    http_status INTEGER CHECK (http_status BETWEEN 100 AND 599)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_push_outcomes_at ON avalon_push_outcomes(at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_push_outcomes_org ON avalon_push_outcomes(org_id, at, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_push_outcomes_person ON avalon_push_outcomes(org_id, person_id, at, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_push_outcomes_chat ON avalon_push_outcomes(org_id, chat_id, at, seq)`;
  const held = yield* sql<{
    name: string;
  }>`SELECT name FROM pragma_table_info('avalon_held_posts')`;
  if (!held.some((column) => column.name === "why_code")) {
    yield* sql`ALTER TABLE avalon_held_posts ADD COLUMN why_code TEXT`;
    yield* sql`ALTER TABLE avalon_held_posts ADD COLUMN why_wakeup_id TEXT`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_held_at
    ON avalon_held_posts(org_id, held_at, hold_id) WHERE delivered_at IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_handoff_at
    ON avalon_handoffs(org_id, created_at, message_id) WHERE route_state IN ('pending', 'waited')`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_connection_ask_at
    ON avalon_connection_asks(org_id, proposed_at, ask_id) WHERE state = 'open'`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_ask_at
    ON avalon_asks(org_id, asked_at, ask_id) WHERE ending IS NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_why_profile_at
    ON avalon_profile_changes(org_id, proposed_at, change_id) WHERE applied_at IS NULL AND declined_at IS NULL`;
});
