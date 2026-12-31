import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { nativeLane, nativeSetupMissing } from "../scheduled/personal.ts";

export interface NativeTask {
  readonly title: string;
  readonly prompt: string;
  readonly enabled: number;
  readonly projectId: string;
  readonly threadId: string | null;
  readonly threadMode: string | null;
  readonly scheduleType: string | null;
  readonly timeOfDay: string | null;
  readonly weekdays: string | null;
  readonly nextRunAt: string | null;
  readonly lastRunAt?: string | null;
}

/**
 * A schedule's own title or prompt for native task `n`. A private one's are kept off the task, which
 * T3's own screens list, so nothing may read `n.title` or `n.prompt` itself.
 */
export const scheduleWords = (sql: SqlClient.SqlClient, field: "title" | "prompt") =>
  sql`COALESCE((SELECT json_extract(p.private_words_json, ${`$.${field}`}) FROM avalon_schedules p
    WHERE p.task_id = n.task_id), n.${sql.literal(field)})`;

const nativeTasks = (sql: SqlClient.SqlClient) => sql`
  SELECT task_id, ${scheduleWords(sql, "title")} AS title, ${scheduleWords(sql, "prompt")} AS prompt, enabled, project_id, thread_id, thread_mode, schedule_json,
    json_extract(schedule_json, '$.type') AS schedule_type,
    json_extract(schedule_json, '$.timeOfDay') AS time_of_day,
    json_extract(schedule_json, '$.weekdays') AS weekdays, next_run_at, last_run_at
  FROM scheduled_tasks n`;

/** Raw native metadata for edits and in-flight dispatch, not a liveness check. */
export const readNativeTask = Effect.fn("AvalonScheduleLive.readNativeTask")(function* (
  sql: SqlClient.SqlClient,
  taskId: string,
) {
  const [task] = yield* sql<NativeTask>`SELECT title, prompt, enabled, project_id AS "projectId",
    thread_id AS "threadId", thread_mode AS "threadMode", schedule_type AS "scheduleType",
    time_of_day AS "timeOfDay", weekdays, next_run_at AS "nextRunAt", last_run_at AS "lastRunAt"
    FROM (${nativeTasks(sql)}) WHERE task_id = ${taskId}`;
  return task;
});

const switchOn = (
  sql: SqlClient.SqlClient,
  pending: Statement.Fragment,
  native: Statement.Fragment,
) => sql`COALESCE(${pending}, ${native}) = 1`;

/**
 * Composable relation for bulk and single reads. `configured_on` is the switch retirement and
 * removal need to preserve; `live` also accounts for the lead, company and shared setter.
 */
export const scheduleState = (sql: SqlClient.SqlClient) => sql`
  SELECT live_state.*, CASE WHEN live AND native_enabled = 1 THEN native_next_run_at END AS next_run_at
  FROM (
    SELECT configured.*, configured_on AND lead_active AND NOT company_paused
      AND NOT setup_missing AS live
    FROM (
      SELECT s.*, ${nativeSetupMissing(sql)} AS setup_missing, t.title, t.prompt, t.project_id, t.thread_id, t.thread_mode,
        t.schedule_json, t.schedule_type, t.time_of_day, t.weekdays,
        t.last_run_at, t.enabled AS native_enabled, t.next_run_at AS native_next_run_at,
        t.task_id IS NOT NULL AS has_native_task,
        t.task_id IS NOT NULL AND s.deleted_at IS NULL
          AND ${switchOn(sql, sql`s.pending_enabled`, sql`t.enabled`)} AS configured_on,
        a.owner_person_id, a.agent_id IS NOT NULL AND l.agent_id IS NOT NULL AS lead_active,
        COALESCE(o.paused, 0) = 1 AS company_paused
      FROM avalon_schedules s
      LEFT JOIN (${nativeTasks(sql)}) t ON t.task_id = s.task_id
      LEFT JOIN avalon_agents a ON a.org_id = s.org_id AND a.agent_id = s.agent_id
        AND a.role = 'lead' AND a.retired_at IS NULL
      LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
      LEFT JOIN avalon_org_state o ON o.org_id = s.org_id
    ) configured
  ) live_state`;

/** In-flight runs keep their native snapshot; the lead, company and deletion gates are separate. */
export const runnable = Effect.fn("AvalonScheduleLive.runnable")(function* (
  sql: SqlClient.SqlClient,
  schedule: {
    readonly orgId: string;
    readonly saidBy: string;
    readonly scheduleId: string;
    readonly sourceEvent: string;
    readonly chatId: string;
    readonly agentId: string;
    readonly audience: string;
    readonly pendingEnabled: number | null;
  },
  task: Pick<NativeTask, "enabled">,
) {
  const lane = yield* nativeLane(sql, schedule);
  return (
    (lane === "owner" || lane === "personal") && (schedule.pendingEnabled ?? task.enabled) === 1
  );
});
