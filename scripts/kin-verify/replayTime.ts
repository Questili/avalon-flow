import type * as NodeSqlite from "node:sqlite";
import { VerifyError } from "./rpc.ts";

const recordedActivity = {
  kin_org_state: ["last_alive_at"],
  kin_orgs: ["created_at"],
  kin_people: ["created_at", "profile_updated_at"],
  kin_messages: ["created_at", "edited_at"],
  kin_events: ["received_at", "queued_at", "replied_at"],
  kin_wakeups: ["started_at", "ended_at"],
  kin_record_changes: ["at"],
  kin_records: ["created_at", "updated_at"],
  kin_audit: ["at"],
} as const;

export function snapshotTime(db: NodeSqlite.DatabaseSync) {
  let latest = 0;
  for (const [table, fields] of Object.entries(recordedActivity)) {
    const present = new Set(
      db
        .prepare("SELECT name FROM pragma_table_info(?)")
        .all(table)
        .map(({ name }) => name),
    );
    for (const field of fields) {
      if (!present.has(field)) continue;
      const value = `CASE WHEN typeof("${field}") = 'integer' THEN "${field}"
        ELSE round(unixepoch("${field}", 'subsec')*1000) END`;
      const at = db.prepare(`SELECT max(${value}) AS at FROM "${table}"`).get()?.at;
      if (typeof at === "number" && Number.isSafeInteger(at) && at <= 8.64e15)
        latest = Math.max(latest, at);
    }
  }
  if (latest === 0) throw new VerifyError("Snapshot has no recorded activity time.");
  return latest;
}
