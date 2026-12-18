import { calendarTimeMillis, KinTriggerSettings, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays } from "../../dayText.ts";
import { isInQuietHours } from "../../runtime/NotificationPolicy.ts";
import { shortHash } from "../../shortHash.ts";
import { timeOnDayOf } from "../../triggers/kinSchedules.ts";
import { dayIn } from "../../work/money.ts";
import { ownerZone, startOfDay } from "../../work/recordRows.ts";
import { isFieldDate } from "../../work/registers.ts";
import { checkProcessSpace } from "../KinSpaces.ts";
import type { Start, Value } from "./model.ts";
import { eventInputs, validateInputs } from "./source.ts";
import { authorize, decode, type Saved } from "./store.ts";
import { evaluateBoolean } from "./values.ts";

const matches = Option.liftThrowable(evaluateBoolean);
const quietHours = Schema.decodeUnknownOption(
  Schema.fromJsonString(KinTriggerSettings.fields.quietHours),
);

export function runDay(
  start: Extract<Start, { when: "date" }>,
  value: Value | undefined,
  zone: string,
) {
  if (typeof value !== "string") return;
  // Custom dates are local days or local YYYY-MM-DDTHH:mm; due/date are ISO instants.
  if (isFieldDate(value)) return addDays(value.slice(0, 10), start.days);
  if (!/(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const ms = calendarTimeMillis(value);
  return Number.isFinite(ms) ? addDays(dayIn(ms, zone), start.days) : undefined;
}

const collect = Effect.fn("SpaceProcesses.collectDates")(function* (
  orgId: KinOrgId,
  row: Saved,
  now: number,
  today: string,
  zone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const actor = { orgId, personId: row.person_id, agentId: row.agent_id, space: row.space_id };
  yield* authorize(actor);
  yield* checkProcessSpace(actor);
  const def = yield* decode(row.body);
  const { start, condition } = def;
  if (start.when !== "date") return;
  const { owners } = yield* validateInputs(orgId, def);
  const id = row.process_id;
  const earliest = addDays(today, -3);
  const where = sql`org_id=${orgId} AND process_id=${id}`;
  if (row.next_at === null || row.next_at <= now) {
    // A fresh activation sees the full window. Otherwise visit only missed days.
    const next = row.next_at === null ? earliest : dayIn(row.next_at, zone);
    const from = addDays(next < earliest ? earliest : next, -start.days);
    const until = addDays(today, 1 - start.days);
    const builtIn = start.field === "due" || start.field === "date";
    const column = builtIn
      ? sql(start.field + "_at")
      : sql`json_extract(fields_json,${"$." + start.field})`;
    // SQLite narrows instants by range and custom fields by register. No list rows cross into JS.
    yield* sql`INSERT INTO kin_process_date_candidates(org_id,process_id,record_id)
      SELECT org_id,${id},record_id FROM kin_records
      WHERE org_id=${orgId} AND register_id=${start.list.replace(/^list:/, "")}
        AND ${column}>=${builtIn ? startOfDay(from, zone) : from}
        AND ${column}<${builtIn ? startOfDay(until, zone) : until}
        AND confirmed=1 AND (sensitive=0 OR (${owners ? 1 : 0}=1 AND marked_by_person_id IS NULL))
        ON CONFLICT DO NOTHING`;
    yield* sql`UPDATE kin_space_processes SET next_at=${startOfDay(addDays(today, 1), zone)} WHERE ${where}`;
  }

  const batch = yield* sql<{
    record_id: string;
  }>`DELETE FROM kin_process_date_candidates WHERE ${where}
    AND record_id IN (SELECT record_id FROM kin_process_date_candidates WHERE ${where} ORDER BY record_id LIMIT 32)
    RETURNING record_id`;
  if (!batch.length) return;
  const records = yield* sql<{ record_id: string; seq: number | null }>`
    SELECT r.record_id,
      (SELECT c.seq FROM kin_record_changes c WHERE c.org_id=r.org_id AND c.record_id=r.record_id
        AND c.rev=r.rev ORDER BY c.seq DESC LIMIT 1) AS seq
    FROM kin_records r WHERE r.org_id=${orgId} AND r.record_id IN ${sql.in(batch.map((r) => r.record_id))}`;
  for (const record of records) {
    if (!record.seq) continue;
    const fields = yield* eventInputs(orgId, actor.personId, def, record.seq, false).pipe(
      Effect.catchIf(
        (error) => error.reason === "not_allowed" || error.reason === "not_found",
        () => Effect.succeed(null),
      ),
    );
    if (!fields) continue;
    const day = runDay(start, fields[start.field], zone);
    if (!day || day < earliest || day > today) continue;
    const recordDay = addDays(day, -start.days);
    const run = "date:" + shortHash([record.record_id, recordDay].join("\0"), 32);
    // Walk versions first so each decision lookup uses the whole primary key, not all past runs.
    const decided =
      yield* sql`INSERT INTO kin_process_date_decisions(org_id,process_id,version,run_id)
      SELECT ${orgId},${id},${row.version},${run} WHERE NOT EXISTS (
        SELECT 1 FROM kin_process_versions v
        CROSS JOIN kin_process_date_decisions d USING(org_id,process_id,version)
        WHERE v.org_id=${orgId} AND v.process_id=${id} AND d.run_id=${run}
      ) RETURNING run_id`;
    if (!decided.length) continue;
    if (condition !== undefined) {
      if (!Option.getOrUndefined(matches(condition, fields, {}, "Process condition"))) continue;
    }
    yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,event_seq,status,due_at,created_at,updated_at)
      VALUES(${orgId},${id},${row.version},${run},${record.seq},'queued',${now},${now},${now})`;
  }
});

export const enqueueDates = Effect.fn("SpaceProcesses.dates")(function* (
  orgId: KinOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<Saved>`SELECT p.*,v.body FROM kin_space_processes p
    JOIN kin_process_versions v USING(org_id,process_id,version)
    WHERE p.org_id=${orgId} AND p.status='active' AND p.event='date'
      AND (p.next_at IS NULL OR p.next_at<=${now} OR EXISTS (
        SELECT 1 FROM kin_process_date_candidates d WHERE d.org_id=p.org_id AND d.process_id=p.process_id))
    ORDER BY p.next_at,p.process_id LIMIT 4`;
  if (!due.length) return;
  const zone = yield* ownerZone(orgId);
  const [settings] = yield* sql<{
    hours: string;
  }>`SELECT quiet_hours_json AS hours FROM kin_trigger_settings WHERE org_id=${orgId}`;
  const quiet = Option.getOrUndefined(quietHours(settings?.hours));
  // Dates run once the company's overnight quiet hours end; with none set, from the day's start.
  const morning =
    quiet !== undefined && (quiet.from > quiet.to || quiet.from === "00:00") && quiet.to !== "00:00"
      ? quiet.to
      : "00:00";
  if (
    now < timeOnDayOf(now, zone, morning) ||
    (quiet !== undefined && isInQuietHours(now, zone, quiet))
  )
    return;
  const today = dayIn(now, zone);
  for (const row of due) {
    yield* collect(orgId, row, now, today, zone).pipe(
      Effect.catchTags({
        KinChatError: (error) => {
          if (error.reason === "unavailable") return Effect.fail(error);
          // An inaccessible workflow must not occupy a slot ahead of other lists on every tick.
          return Effect.gen(function* () {
            const where = sql`org_id=${orgId} AND process_id=${row.process_id}`;
            yield* sql`DELETE FROM kin_process_date_candidates WHERE ${where}`;
            yield* sql`UPDATE kin_space_processes SET next_at=${startOfDay(addDays(today, 1), zone)} WHERE ${where}`;
          });
        },
      }),
    );
  }
});
