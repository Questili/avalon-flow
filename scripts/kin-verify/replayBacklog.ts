import type * as NodeSqlite from "node:sqlite";

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
const reason = "'sealed_at_import'";

type Park = {
  readonly table: string;
  readonly where: string;
  readonly change?: Readonly<Record<string, string>>;
};

const backlog: ReadonlyArray<Park> = [
  { table: "kin_events", where: "state IN ('queued','claimed')", change: { state: "'expired'" } },
  {
    table: "kin_triggers",
    where: "enabled <> 0 OR next_run_at IS NOT NULL",
    change: { enabled: "0", next_run_at: "NULL" },
  },
  {
    table: "kin_trigger_inbox",
    where: "consumed_at IS NULL",
    change: {
      consumed_at: "$at",
      retry_at: "NULL",
      outcome_json: `json_object('outcome','skipped','reason',${reason})`,
    },
  },
  {
    table: "kin_deferral_runs",
    where: "state IN ('armed','pending','snoozed','started','asked')",
    change: { state: "'undone'" },
  },
  { table: "kin_held_posts", where: "delivered_at IS NULL" },
  { table: "kin_lead_deliveries", where: "status = 'pending'" },
  {
    table: "kin_pending_actions",
    where: "state IN ('awaiting_approval','approved','executing')",
    change: { state: "'interrupted'", state_reason: reason },
  },
  {
    table: "kin_executions",
    where: "finished_at IS NULL",
    change: { finished_at: "$at", outcome: "'interrupted'", error: reason },
  },
  {
    table: "kin_social_posts",
    where: "state IN ('scheduling','scheduled','undoing')",
    change: { state: "'failed'", reason },
  },
  {
    table: "kin_scheduled_tasks",
    where: "paused = 0 OR run_now_at IS NOT NULL",
    change: { paused: "1", run_now_at: "NULL" },
  },
  {
    table: "kin_schedules",
    where: "run_now_at IS NOT NULL OR pending_enabled IS NOT NULL",
    change: { run_now_at: "NULL", pending_enabled: "NULL" },
  },
  {
    table: "kin_scheduled_control",
    where: "waiting_fire IS NOT NULL OR waiting_until IS NOT NULL",
    change: { waiting_fire: "NULL", waiting_until: "NULL" },
  },
  {
    table: "kin_org_state",
    where: "offline_notices_json <> '[]' OR last_alive_at IS NOT NULL",
    change: { offline_notices_json: "'[]'", last_alive_at: "NULL" },
  },
  { table: "kin_mail_rule_runs", where: "1" },
  { table: "kin_mail_rules", where: "1" },
  { table: "kin_arrivals", where: "1" },
  {
    table: "kin_discussions",
    where: "state IN ('open','closing')",
    change: { state: "'parked'", pending_json: "'[]'", turn_json: "NULL", ended_at: "$at" },
  },
  {
    table: "kin_workers",
    where: "ended_at IS NULL",
    change: { status: "'failed'", ended_at: "$at" },
  },
  {
    table: "kin_watches",
    where: "state = 'open'",
    change: { state: "'stopped'", closed_at: "$at", closed_how: reason },
  },
  { table: "kin_ping_items", where: "stopped_at IS NULL", change: { stopped_at: "$at" } },
  {
    table: "kin_questions",
    where: "state = 'open'",
    change: { state: "'expired'", closed_at: "$at" },
  },
  { table: "kin_floor_runs", where: "state = 'open'", change: { state: "'closed'" } },
  { table: "kin_outside_reads", where: "state = 'pending'", change: { state: "'skipped'" } },
  {
    table: "kin_dream_runs",
    where: "status = 'running'",
    change: { status: "'cancelled'", ended_at: "$at", failure: reason },
  },
  { table: "kin_retirement_holds", where: "1" },
  {
    table: "kin_agents",
    where: "retired_at IS NULL AND paused_at IS NULL",
    change: { paused_at: "strftime('%Y-%m-%dT%H:%M:%fZ',$at/1000.0,'unixepoch')" },
  },
  {
    table: "kin_agent_threads",
    where: "ended_at IS NULL",
    change: { ended_at: "strftime('%Y-%m-%dT%H:%M:%fZ',$at/1000.0,'unixepoch')" },
  },
];

export function parkReplayBacklog(db: NodeSqlite.DatabaseSync, at: number) {
  db.exec(`CREATE TABLE kin_replay_parked (
    source TEXT NOT NULL, row_key TEXT NOT NULL, before_json TEXT NOT NULL,
    PRIMARY KEY (source, row_key)
  ) STRICT`);
  const counts: Record<string, number> = {};
  for (const { table, where, change } of backlog) {
    const columns = db.prepare("SELECT name, pk FROM pragma_table_info(?) ORDER BY cid").all(table);
    if (columns.length === 0) continue;
    const keys = columns.filter(({ pk }) => Number(pk) > 0).map(({ name }) => String(name));
    const fields =
      change === undefined
        ? columns.map(({ name }) => String(name))
        : [...new Set([...keys, ...Object.keys(change)])];
    const key =
      keys.length === 0 ? "json_array(rowid)" : `json_array(${keys.map(quote).join(",")})`;
    const original = fields.map((field) => `${literal(field)}, ${quote(field)}`).join(",");
    const row = `${quote(table)} WHERE ${where}`;
    db.prepare(`INSERT INTO kin_replay_parked
      SELECT ?, ${key}, json_object(${original}) FROM ${row}`).run(table);
    const statement =
      change === undefined
        ? `DELETE FROM ${row}`
        : `UPDATE ${quote(table)} SET ${Object.entries(change)
            .map(([field, value]) => `${quote(field)}=${value}`)
            .join(",")} WHERE ${where}`;
    const command = db.prepare(statement);
    const result = statement.includes("$at") ? command.run({ $at: at }) : command.run();
    counts[`parked:${table}`] = Number(result.changes);
  }
  return counts;
}
