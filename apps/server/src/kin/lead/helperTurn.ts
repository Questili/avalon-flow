import type { KinAgentId, KinOrgId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

type Turn = { readonly orgId: KinOrgId; readonly agentId: KinAgentId; readonly wakeupId: string };

/**
 * A research helper's call on Kin's endpoint: it runs as the lead turn that started it (the
 * endpoint swaps in that turn's thread), so every gate and mark is that turn's. Only these tools.
 */
export class KinResearchHelper extends Context.Service<
  KinResearchHelper,
  { readonly childThreadId: ThreadId }
>()("t3/kin/lead/helperTurn/KinResearchHelper") {}

/**
 * What a helper may call: reads of mail, records, docs and files. `kin_connection_call` runs
 * only a tool whose recorded mode is read (`ConnectionsService`); `mail_save_attachment` is
 * main's only way to read an attachment, and it lands in Files as the turn's own read would.
 */
export const HELPER_TOOLS: ReadonlySet<string> = new Set([
  "kin_connection_tools",
  "kin_connection_call",
  "records_query",
  "record_get",
  "statement_rows",
  "docs_search",
  "doc_read",
  "files_list",
  "files_read",
]);

export const HELPER_REFUSAL =
  "A research helper only reads, so nothing ran. Put what you would do, and why, in your findings; the agent that started you decides.";

export const HELPER_SESSION_REFUSAL =
  "A research helper reads through Avalon Flow's tools only, so this didn't run. Use kin_connection_call, records_query, doc_read or files_read.";

/** Whether this turn started research helpers: every task its run hands out is then one. */
export const isHelperTurn = Effect.fn("KinResearchHelpers.isHelperTurn")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_helper_batches
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
    LIMIT 1`;
  return rows.length > 0;
});

/** Whether a lead run handed its tasks out as research helpers: they get no card or notice. */
export const isHelperRun = Effect.fn("KinResearchHelpers.isHelperRun")(function* (
  threadId: ThreadId,
  runId: string | null,
) {
  if (runId === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_helper_batches b
    JOIN kin_wakeups w ON w.org_id = b.org_id AND w.wakeup_id = b.wakeup_id
    WHERE w.thread_id = ${threadId} AND w.run_id = ${runId} LIMIT 1`;
  return rows.length > 0;
});

/** Whether this turn's helpers are still reading: messages to it wait for its report. */
export const helpersReading = Effect.fn("KinResearchHelpers.helpersReading")(function* (
  orgId: KinOrgId,
  wakeupId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_helper_batches
    WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND ended_at IS NULL LIMIT 1`;
  return rows.length > 0;
});

/** The lead thread a helper reads for, while its batch is open and the turn that started it runs. */
export const helperLeadThread = Effect.fn("KinResearchHelpers.helperLeadThread")(function* (
  turn: Turn,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ threadId: ThreadId }>`SELECT w.thread_id AS "threadId"
    FROM kin_helper_batches b
    JOIN kin_wakeups w ON w.org_id = b.org_id AND w.wakeup_id = b.wakeup_id
      AND w.agent_id = b.agent_id AND w.status = 'running'
    WHERE b.org_id = ${turn.orgId} AND b.agent_id = ${turn.agentId}
      AND b.wakeup_id = ${turn.wakeupId} AND b.ended_at IS NULL
    LIMIT 1`;
  return row?.threadId;
});
