import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerOnlyWakeup } from "./Audience.testkit.ts";

export const orgId = AvalonOrgId.make("org");
export const agentId = AvalonAgentId.make("tech");
export const thread = `${STORED_ID.prefix}tech`;

/** A run as T3's projection keeps it: its first message, and the run it continues, if any. */
export const run = Effect.fn("test.run")(function* (
  runId: string,
  ordinal: number,
  userMessageId: string,
  continues?: string,
  status: "queued" | "running" | "completed" | "cancelled" = "running",
  fresh = false,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
      status, requested_at, payload_json)
    VALUES (${runId}, ${thread}, ${ordinal}, 'codex', ${status}, '',
      json_object('userMessageId', ${userMessageId},
        'restartContinuationOfRunId', ${continues ?? null},
        'startedAt', ${status === "queued" || status === "cancelled" ? null : ""},
        'freshContext', json(${fresh ? "true" : "false"})))`;
});

const payloadOf = (createdBy: string, taskIds: ReadonlyArray<string> | undefined) =>
  JSON.stringify({
    createdBy,
    creationSource: "server",
    ...(taskIds === undefined ? {} : { delegatedCompletion: { generation: 1, taskIds } }),
  });

/** A message as T3's projection keeps it; a finished-task notice names its tasks. */
export const message = Effect.fn("test.message")(function* (
  messageId: string,
  runId: string,
  createdBy: "system" | "agent",
  taskIds?: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const payload = payloadOf(createdBy, taskIds);
  yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id,
      role, streaming, created_at, updated_at, payload_json)
    VALUES (${messageId}, ${thread}, ${runId}, 'user', 0, '', '', ${payload})`;
});

/** The org, its lead's thread, and two delegated tasks: one whose run read the web, one clean. */
export const seedTasks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "w-seed" });
  yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
    VALUES (${thread}, ${orgId}, ${agentId}, '2026-11-08T00:00:00.000Z')`;
  for (const task of ["read-task", "clean-task"])
    yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
        parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
      VALUES (${task}, ${thread}, 'delegating', 'node', 'codex', ${`child-of-${task}`},
        'app_owned', 'completed', '', '{}')`;
  yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
    VALUES (${orgId}, 'task:child-of-read-task', 0, 'web:news.example.com')`;
});

/** A wake-up on the lead's thread; `runId` null is its launch window, before Avalon stores the run. */
export const wakeup = Effect.fn("test.wakeup")(function* (
  wakeupId: string,
  runId: string | null,
  status: "running" | "completed" = "running",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
      event_ids, thread_id, run_id)
    VALUES (${wakeupId}, ${orgId}, ${agentId}, 'model', 0, ${status}, '[]', ${thread}, ${runId})`;
});
