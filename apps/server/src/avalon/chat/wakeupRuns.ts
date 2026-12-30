import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ACTIVE_RUN_STATUSES } from "../../orchestration-v2/ThreadManagementService.ts";

export const AVALON_NUDGE_MESSAGE_PREFIX = STORED_ID.nudgeMsg;

/**
 * The wake-up whose turn one of the `start` runs is, by exact provenance only: the wake-up's own
 * run, a late steer or follow-up Avalon sent after it, or T3's finished-task notice in the run it took
 * over, each followed back through server-authored continuation links. Never a thread's latest
 * wake-up. `start` selects `run_id, thread_id, ordinal, payload_json`; `where` filters `w`.
 */
export const wakeupOfRuns = (
  sql: SqlClient.SqlClient,
  start: Statement.Fragment,
  where: Statement.Fragment,
  selection: "first" | "all" = "first",
) =>
  sql<{ orgId: AvalonOrgId; agentId: AvalonAgentId; wakeupId: string }>`
    WITH RECURSIVE ancestors(run_id, thread_id, ordinal, payload_json) AS (
      ${start}
      UNION
      SELECT p.run_id, p.thread_id, p.ordinal, p.payload_json
      FROM ancestors child JOIN orchestration_v2_projection_runs p
        ON p.thread_id = child.thread_id
        AND (p.run_id = json_extract(child.payload_json, '$.restartContinuationOfRunId')
          OR p.run_id = json_extract(child.payload_json, '$.usageLimitContinuationOfRunId'))
      -- Continuation links plus agent/server provenance come only from the restart and usage-limit workers.
      JOIN orchestration_v2_projection_messages cm
        ON cm.message_id = json_extract(child.payload_json, '$.userMessageId')
        AND cm.thread_id = child.thread_id AND cm.run_id = child.run_id
        AND json_extract(cm.payload_json, '$.createdBy') = 'agent'
        AND json_extract(cm.payload_json, '$.creationSource') = 'server'
    )
    SELECT ${selection === "all" ? sql`DISTINCT` : sql``}
      w.org_id AS "orgId", w.agent_id AS "agentId", w.wakeup_id AS "wakeupId"
    FROM avalon_wakeups w JOIN ancestors root ON root.thread_id = w.thread_id
    JOIN orchestration_v2_projection_messages m
      ON m.message_id = json_extract(root.payload_json, '$.userMessageId')
      AND m.thread_id = root.thread_id AND m.run_id = root.run_id
    WHERE ${where}
      AND json_extract(m.payload_json, '$.creationSource') = 'server'
      AND ((json_extract(m.payload_json, '$.createdBy') = 'system'
      AND ((json_extract(root.payload_json, '$.userMessageId') = ${STORED_ID.wakeupMsg} || w.wakeup_id
        AND root.run_id = COALESCE(w.run_id, (
          SELECT first.run_id FROM orchestration_v2_projection_runs first
          WHERE first.thread_id = w.thread_id
            AND json_extract(first.payload_json, '$.userMessageId') = ${STORED_ID.wakeupMsg} || w.wakeup_id
          ORDER BY first.ordinal LIMIT 1
        )))
        -- A late steer or follow-up, in this wake-up's own run (a provider that takes none
        -- mid-prompt starts that run again on it) or a later one (AvalonIdentity).
        OR ((json_extract(root.payload_json, '$.userMessageId') IN (
              ${STORED_ID.rescueMsg} || w.wakeup_id, ${AVALON_NUDGE_MESSAGE_PREFIX} || w.wakeup_id)
            OR substr(json_extract(root.payload_json, '$.userMessageId'), 1, length(w.wakeup_id) + 15)
              = ${STORED_ID.steerMsg} || w.wakeup_id || ':')
          AND root.ordinal >= (SELECT own.ordinal FROM orchestration_v2_projection_runs own
            WHERE own.thread_id = w.thread_id AND own.run_id = w.run_id))))
        -- T3's notice that a delegated task finished, in the run this wake-up took over: only
        -- Avalon Flow sets run_id, and only to such a run (TaskWake).
        OR (json_extract(m.payload_json, '$.createdBy') = 'agent' AND root.run_id = w.run_id))
    ORDER BY w.wakeup_id ${selection === "first" ? sql`LIMIT 1` : sql``}`;

/**
 * The wake-up whose turn one run on a thread is, by the same provenance as `wakeupOfRuns`: what
 * a finished task's notice reached when T3 put it in that run. `where` filters `w`.
 */
export const wakeupOfRun = (
  sql: SqlClient.SqlClient,
  run: { readonly threadId: string; readonly runId: string },
  where: Statement.Fragment,
) =>
  wakeupOfRuns(
    sql,
    sql`SELECT run_id, thread_id, ordinal, payload_json FROM orchestration_v2_projection_runs
      WHERE thread_id = ${run.threadId} AND run_id = ${run.runId}`,
    where,
  );

/**
 * The running wake-up whose turn a thread's active run is: the turn of whatever is calling a tool
 * on that thread now. None while no run is going, or while one no wake-up owns is (T3 started it
 * by itself). `where` filters `w` further.
 */
export const wakeupOfActiveRun = (
  sql: SqlClient.SqlClient,
  threadId: string,
  where?: Statement.Fragment,
) =>
  wakeupOfRuns(
    sql,
    sql`SELECT run_id, thread_id, ordinal, payload_json
      FROM orchestration_v2_projection_runs INDEXED BY orchestration_v2_projection_runs_thread_status_idx
      WHERE thread_id = ${threadId} AND status IN ${sql.in(ACTIVE_RUN_STATUSES)}`,
    sql`w.thread_id = ${threadId} AND w.status = 'running'${where === undefined ? sql`` : sql` AND ${where}`}`,
  );
