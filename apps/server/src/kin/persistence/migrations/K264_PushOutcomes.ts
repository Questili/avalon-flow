import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const wakeups = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('kin_wakeups')`;
  if (!wakeups.some((column) => column.name === "why_chat_id")) {
    yield* sql`ALTER TABLE kin_wakeups ADD COLUMN why_chat_id TEXT`;
    yield* sql`ALTER TABLE kin_wakeups ADD COLUMN why_person_id TEXT`;
    yield* sql`ALTER TABLE kin_wakeups ADD COLUMN why_code TEXT`;
  }
  const events = yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('kin_events')`;
  if (!events.some((column) => column.name === "why_wakeup_id"))
    yield* sql`ALTER TABLE kin_events ADD COLUMN why_wakeup_id TEXT`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_wakeups_chat
    ON kin_wakeups(org_id, why_chat_id, started_at, wakeup_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_events_received
    ON kin_events(org_id, received_at, event_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_events_chat
    ON kin_events(org_id, json_extract(json, '$.chatId'), received_at, event_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_kin_why_events_message
    ON kin_events(org_id, json_extract(json, '$.chatId'), json_extract(json, '$.messageId'))`;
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
