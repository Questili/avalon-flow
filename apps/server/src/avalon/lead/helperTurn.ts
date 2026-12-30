import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AVALON_READ_TOOLS } from "../mcp/readTools.ts";

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/**
 * A research helper's call on Avalon's endpoint: it runs as the lead turn that started it (the
 * endpoint swaps in that turn's thread), so every gate and mark is that turn's. Only these tools.
 */
export class AvalonResearchHelper extends Context.Service<
  AvalonResearchHelper,
  { readonly childThreadId: ThreadId }
>()("t3/avalon/lead/helperTurn/AvalonResearchHelper") {}

/**
 * What a helper may call: Avalon's read tools (`AVALON_READ_TOOLS`, which can't write) and the other
 * reads a turn has, each through the starting turn's own gates. `avalon_connection_call` runs only a
 * tool whose recorded mode is read, and never a send, calendar change or attachment save
 * (`ConnectionsService`).
 */
export const HELPER_TOOLS: ReadonlySet<string> = new Set([
  ...AVALON_READ_TOOLS,
  "avalon_connection_tools",
  "avalon_connection_call",
  "avalon_chat_read",
  "avalon_chat_search",
  "memory_search",
  "memory_read",
  "avalon_github_read",
  "bills_list",
  "files_list",
  "files_read",
  "web_page",
  "avalon_place",
]);

export const HELPER_REFUSAL =
  "A research helper only reads, so nothing ran. Put what you would do, and why, in your findings; the agent that started you decides.";

export const HELPER_SESSION_REFUSAL =
  "A research helper reads through Avalon Flow's read tools only, so this didn't run. Use them (avalon_connection_call for mail, space_find, doc_read, files_read and the rest you were given).";

/** Whether this turn started research helpers: every task its run hands out is then one. */
export const isHelperTurn = Effect.fn("AvalonResearchHelpers.isHelperTurn")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_helper_batches
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
    LIMIT 1`;
  return rows.length > 0;
});

/** Whether a lead run handed its tasks out as research helpers: they get no card or notice. */
export const isHelperRun = Effect.fn("AvalonResearchHelpers.isHelperRun")(function* (
  threadId: ThreadId,
  runId: string | null,
) {
  if (runId === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_helper_batches b
    JOIN avalon_wakeups w ON w.org_id = b.org_id AND w.wakeup_id = b.wakeup_id
    WHERE w.thread_id = ${threadId} AND w.run_id = ${runId} LIMIT 1`;
  return rows.length > 0;
});

/** Whether this turn's helpers are still reading: messages to it wait for its report. */
export const helpersReading = Effect.fn("AvalonResearchHelpers.helpersReading")(function* (
  orgId: AvalonOrgId,
  wakeupId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_helper_batches
    WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND ended_at IS NULL LIMIT 1`;
  return rows.length > 0;
});

/** The lead thread a helper reads for, while its batch is open and the turn that started it runs. */
export const helperLeadThread = Effect.fn("AvalonResearchHelpers.helperLeadThread")(function* (
  turn: Turn,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ threadId: ThreadId }>`SELECT w.thread_id AS "threadId"
    FROM avalon_helper_batches b
    JOIN avalon_wakeups w ON w.org_id = b.org_id AND w.wakeup_id = b.wakeup_id
      AND w.agent_id = b.agent_id AND w.status = 'running'
    WHERE b.org_id = ${turn.orgId} AND b.agent_id = ${turn.agentId}
      AND b.wakeup_id = ${turn.wakeupId} AND b.ended_at IS NULL
    LIMIT 1`;
  return row?.threadId;
});

/**
 * The one person a helper of this turn works for with their own access, when the turn started it
 * for them (`forAsker`) and they are still here; otherwise undefined, and it reads as its turn.
 */
export const helperAsker = Effect.fn("AvalonResearchHelpers.helperAsker")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ personId: AvalonPersonId }>`SELECT b.for_person_id AS "personId"
    FROM avalon_helper_batches b
    JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = b.for_person_id
      AND p.removed_at IS NULL
    WHERE b.org_id = ${turn.orgId} AND b.agent_id = ${turn.agentId}
      AND b.wakeup_id = ${turn.wakeupId} AND b.ended_at IS NULL`;
  return row?.personId;
});
