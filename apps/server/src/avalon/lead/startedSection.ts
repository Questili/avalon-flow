import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

import { typedBy } from "../chat/keySent.ts";
import { ownerLevelSql } from "../people/AvalonAccess.ts";
import { heldWork } from "./AvalonBudget.ts";
import { markLabelledRecordsShown, standingTitle } from "./OutsideContent.ts";
import { DAY_MS } from "../durations.ts";
import { iso } from "../dayText.ts";

/**
 * What a lead started and where it stands now, read from Avalon's own rows at turn time, so the
 * lead states the system's record of it instead of its memory of what it meant to do.
 */

export const STARTED_RULE =
  "Where the tasks you started (task is the id task_cancel takes), the requests you passed on, the entries you gave others and anything waiting on the daily limit stand now, as Avalon Flow's records have them. Say only what this shows; when something you mention isn't here, check before you say where it stands. completed means a task finished, not what it found: read its result with task_status before you report it.";
// Each list shows its newest few; a "more" line counts the rest and says where to read them.
const TASKS_CAP = 8;
const HANDOFFS_CAP = 5;
const ASSIGNED_CAP = 8;
const RELAYS_SHOWN = 20;
const SUMMARY_CHARS = 240;

const cut = (text: string) => {
  const chars = Array.from(text.trim().replace(/\s+/g, " "));
  return chars.length <= SUMMARY_CHARS
    ? chars.join("")
    : `${chars.slice(0, SUMMARY_CHARS - 1).join("")}…`;
};
// A hand-off's event: queued is not picked up yet, claimed is being worked on.
const HANDOFF_STATE: Record<string, string> = {
  queued: "not picked up yet",
  claimed: "being worked on",
  done: "picked up; their turn on it finished",
  expired: "never picked up",
  failed: "their turn on it failed",
};

const day = (at: string) => at.slice(0, 10);
const FINISHED = new Set(["done", "failed", "cancelled"]);

/** The relays this agent sent, as SQL after FROM: all of them, or the ones `personId` asked for. */
const relayRows = (
  sql: SqlClient.SqlClient,
  input: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId; readonly now: number },
  personId: AvalonPersonId | undefined,
) => sql`avalon_waiting w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    LEFT JOIN avalon_people p ON p.org_id = w.org_id AND p.person_id = w.person_id
    WHERE w.org_id = ${input.orgId} AND w.reason = 'question' AND w.widget_id IS NULL
      AND json_extract(m.relay_json, '$.kind') = 'sent_by'
      AND json_extract(m.relay_json, '$.agentId') = ${input.agentId}
      ${personId === undefined ? sql`` : sql`AND json_extract(m.relay_json, '$.personId') = ${personId}`}
      AND (w.resolved_at IS NULL OR w.resolved_at >= ${iso(input.now - DAY_MS)})`;

const relayState = (row: {
  readonly resolvedAt: string | null;
  readonly resolution: string | null;
  readonly reply: string | null;
  readonly lastTyped: string | null;
  readonly toOwner: number;
}) => {
  if (row.resolvedAt !== null && row.resolution !== "answered") return row.resolution ?? "closed";
  if (row.reply !== null) return `answered: ${cut(row.reply)}`;
  if (row.resolvedAt === null)
    return row.lastTyped === null
      ? "open"
      : "open; they have written there since, which may or may not be about this";
  const last =
    row.lastTyped === null ? "" : `; the last they wrote before that: ${cut(row.lastTyped)}`;
  // An owner's relay closes when their answer is passed on; anyone else's can also close when they write there.
  return row.toOwner === 1
    ? `answered${last}`
    : `closed after they wrote there, which may not have been an answer${last}`;
};

/**
 * Tracked relays (`avalon_waiting`) this agent sent, newest first, with whether each is still open
 * or answered (`relayState`): the newest `RELAYS_SHOWN` in full, the rest counted per person in `more`.
 * Passing `personId` scopes the list to relays that person themselves asked for.
 */
export const relaysFor = Effect.fn("AvalonLeadPrompt.relays")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly now: number;
  readonly personId?: AvalonPersonId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { personId } = input;
  // The asker never gets the other person's words from here. A person's own turn quotes a reply to
  // the relay itself as its answer; anything else they typed there may be about something else.
  const typedAfter = (only: Fragment) =>
    personId === undefined
      ? sql`(SELECT r.body FROM avalon_messages r
          WHERE r.org_id = w.org_id AND ${typedBy(sql, "r", sql`w.person_id`, sql`w.chat_id`)}
            AND r.status = 'posted' AND r.kind = 'text' AND trim(r.body) <> '' AND r.seq > m.seq
            AND (w.resolved_at IS NULL OR r.created_at <= w.resolved_at) AND ${only}
          ORDER BY r.seq DESC LIMIT 1)`
      : sql`NULL`;
  const rows = yield* sql<{
    toName: string;
    body: string;
    createdAt: string;
    resolvedAt: string | null;
    resolution: string | null;
    reply: string | null;
    lastTyped: string | null;
    toOwner: number;
    afterOutside: number;
  }>`SELECT COALESCE(p.display_name, w.person_id) AS "toName", m.body,
      w.created_at AS "createdAt", w.resolved_at AS "resolvedAt", w.resolution,
      ${typedAfter(sql`r.reply_to = m.message_id`)} AS reply,
      ${typedAfter(sql`1`)} AS "lastTyped",
      ${sql.literal(ownerLevelSql("w.org_id", "w.person_id"))} AS "toOwner",
      (json_extract(m.relay_json, '$.afterReading') IS NOT NULL OR EXISTS (
        SELECT 1 FROM avalon_wakeup_outside_reads o WHERE o.org_id = m.org_id
          AND o.wakeup_id IN (m.source_wakeup_id, m.posting_wakeup_id))) AS "afterOutside"
    FROM ${relayRows(sql, input, personId)}
    ORDER BY w.created_at DESC, w.waiting_id LIMIT ${RELAYS_SHOWN}`;
  const rest =
    rows.length < RELAYS_SHOWN
      ? []
      : yield* sql<{ name: string; chatId: string; n: number; open: number; since: string }>`
          SELECT name, "chatId", COUNT(*) AS n, SUM(open) AS open, MIN("createdAt") AS since
          FROM (SELECT COALESCE(p.display_name, w.person_id) AS name, w.chat_id AS "chatId",
              w.resolved_at IS NULL AS open, w.created_at AS "createdAt"
            FROM ${relayRows(sql, input, personId)}
            ORDER BY w.created_at DESC, w.waiting_id LIMIT -1 OFFSET ${RELAYS_SHOWN})
          GROUP BY name, "chatId" ORDER BY n DESC, name`;
  const relays = rows.map((row) => ({
    to: row.toName,
    asked: standingTitle(cut(row.body), row.afterOutside === 1),
    at: row.createdAt,
    state: relayState(row),
  }));
  const more = rest.map((group) =>
    personId === undefined
      ? `${group.n} more passed on to ${group.name} since ${day(group.since)} (${group.open} open), not listed: avalon_chat_read with chatId "${group.chatId}" shows them.`
      : `${group.n} more they asked you to pass on to ${group.name} since ${day(group.since)} (${group.open} open), not listed; they are in ${group.name}'s chat with you, which this turn can't read.`,
  );
  return { relays, more };
});

export const buildStartedSection = Effect.fn("AvalonLeadPrompt.started")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId } = input;
  const since = input.now - DAY_MS;
  // Its delegated tasks, as their cards show them: still open, or changed in the last day.
  const taskRows = sql`avalon_widgets w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    WHERE w.org_id = ${orgId} AND w.type = 'task' AND m.author_agent_id = ${agentId}
      AND (w.closed_at IS NULL OR w.updated_at >= ${iso(since)})`;
  const tasks = yield* sql<{
    task: string;
    title: string | null;
    status: string;
    updated: string;
    error: string | null;
    pullRequest: string | null;
    pullRequestByAgent: number;
    afterOutside: number;
  }>`SELECT json_extract(w.state_json, '$.taskId') AS task,
      json_extract(w.state_json, '$.title') AS title,
      json_extract(w.state_json, '$.status') AS status, w.updated_at AS updated,
      json_extract(w.state_json, '$.lastError') AS error,
      json_extract(w.state_json, '$.pullRequests[0].url') AS "pullRequest",
      -- A link the thread recorded itself (made, detected from its branch, or a person's) is the
      -- server's; one an agent linked by address (source 'agent'), or one no longer found, isn't.
      NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_threads t
        WHERE t.thread_id = json_extract(w.state_json, '$.threadId')
          AND (json_extract(t.payload_json, '$.branchPullRequest.url')
              = json_extract(w.state_json, '$.pullRequests[0].url')
            OR EXISTS (SELECT 1 FROM json_each(t.payload_json, '$.pullRequests') link
              WHERE json_extract(link.value, '$.url') = json_extract(w.state_json, '$.pullRequests[0].url')
                AND json_extract(link.value, '$.source') <> 'agent'))) AS "pullRequestByAgent",
      EXISTS (SELECT 1 FROM avalon_wakeup_outside_reads o WHERE o.org_id = m.org_id
        AND o.wakeup_id IN (m.source_wakeup_id, m.posting_wakeup_id,
          'task:' || json_extract(w.state_json, '$.threadId'))) AS "afterOutside"
    FROM ${taskRows}
    ORDER BY w.updated_at DESC, w.widget_id LIMIT ${TASKS_CAP}`;
  const moreTasks =
    tasks.length < TASKS_CAP
      ? []
      : yield* sql<{ task: string; status: string }>`SELECT
          json_extract(w.state_json, '$.taskId') AS task,
          json_extract(w.state_json, '$.status') AS status
        FROM ${taskRows}
        ORDER BY w.updated_at DESC, w.widget_id LIMIT -1 OFFSET ${TASKS_CAP}`;
  const handoffRows = sql`avalon_handoffs h
    LEFT JOIN avalon_agents a ON a.org_id = h.org_id AND a.agent_id = h.to_agent_id
    LEFT JOIN avalon_events e ON e.org_id = h.org_id AND e.event_id = h.event_id
    WHERE h.org_id = ${orgId} AND h.from_agent_id = ${agentId} AND h.created_at >= ${since}
      -- A teammate's request still on the owner's card, or not passed on, went nowhere.
      AND (h.route_state IS NULL OR h.route_state = 'passed')`;
  const handoffs = yield* sql<{ to: string; state: string | null; at: number }>`
    SELECT COALESCE(a.display_name, h.to_agent_id) AS "to", e.state AS state, h.created_at AS at
    FROM ${handoffRows}
    ORDER BY h.created_at DESC, h.message_id LIMIT ${HANDOFFS_CAP}`;
  const moreHandoffs =
    handoffs.length < HANDOFFS_CAP
      ? []
      : yield* sql<{ to: string; state: string | null; n: number }>`
          SELECT "to", state, COUNT(*) AS n FROM (
            SELECT COALESCE(a.display_name, h.to_agent_id) AS "to", e.state AS state
            FROM ${handoffRows}
            ORDER BY h.created_at DESC, h.message_id LIMIT -1 OFFSET ${HANDOFFS_CAP})
          GROUP BY "to", state ORDER BY "to", state`;
  // Entries this lead made for someone else to do; its own are in the Work section.
  const assignedRows = sql`avalon_records r
    LEFT JOIN avalon_people p ON r.owner_kind = 'person' AND p.person_id = r.owner_id
    LEFT JOIN avalon_agents a ON r.owner_kind = 'agent' AND a.org_id = r.org_id
      AND a.agent_id = r.owner_id
    WHERE r.org_id = ${orgId} AND r.created_by_kind = 'agent' AND r.created_by_id = ${agentId}
      AND NOT (r.owner_kind = 'agent' AND r.owner_id = ${agentId})
      AND r.state NOT IN ('done', 'dropped') AND r.sensitive = 0`;
  const assigned = yield* sql<{ key: string; title: string; state: string; to: string }>`
    SELECT r.key, r.title, r.state, COALESCE(p.display_name, a.display_name, r.owner_id) AS "to"
    FROM ${assignedRows}
    ORDER BY r.rev DESC, r.record_id LIMIT ${ASSIGNED_CAP}`;
  const afterOutside = yield* markLabelledRecordsShown(
    { orgId, agentId },
    { keys: assigned.map((entry) => entry.key) },
  );
  const moreAssigned =
    assigned.length < ASSIGNED_CAP
      ? []
      : yield* sql<{ to: string; n: number }>`SELECT "to", COUNT(*) AS n FROM (
            SELECT COALESCE(p.display_name, a.display_name, r.owner_id) AS "to"
            FROM ${assignedRows}
            ORDER BY r.rev DESC, r.record_id LIMIT -1 OFFSET ${ASSIGNED_CAP})
          GROUP BY "to" ORDER BY n DESC, "to"`;
  const { relays, more: moreRelays } = yield* relaysFor(input);
  const held = yield* heldWork(orgId);
  if (
    tasks.length === 0 &&
    handoffs.length === 0 &&
    assigned.length === 0 &&
    relays.length === 0 &&
    held.agents.length === 0
  )
    return undefined;
  const handoffMore = Map.groupBy(moreHandoffs, (row) => row.to);
  const more = [
    ...(moreTasks.length === 0
      ? []
      : [
          `${moreTasks.length} more tasks not listed (${moreTasks.filter((row) => !FINISHED.has(row.status)).length} not finished): task_status reads each by its task: ${moreTasks.map((row) => `${row.task} (${row.status})`).join(", ")}.`,
        ]),
    ...[...handoffMore].map(
      ([to, rows]) =>
        `${rows.reduce((n, row) => n + row.n, 0)} more passed on to ${to} in the last day, not listed: ${rows.map((row) => `${row.n} ${HANDOFF_STATE[row.state ?? ""] ?? "unknown"}`).join(", ")}.`,
    ),
    ...moreAssigned.map(
      (row) =>
        `${row.n} more open entries you gave ${row.to}, not listed: records_query with owner "${row.to}" and open true lists them.`,
    ),
    ...moreRelays,
  ];
  return {
    asOf: iso(input.now),
    tasks: tasks.map(
      ({ error, pullRequest, pullRequestByAgent, afterOutside: taskAfterOutside, ...task }) => ({
        ...task,
        title: task.title === null ? null : standingTitle(task.title, taskAfterOutside === 1),
        ...(error === null ? {} : { error: standingTitle(cut(error), taskAfterOutside === 1) }),
        ...(pullRequest === null
          ? {}
          : {
              pullRequest: standingTitle(
                pullRequest,
                taskAfterOutside === 1 && pullRequestByAgent === 1,
              ),
            }),
      }),
    ),
    handoffs: handoffs.map((handoff) => ({
      to: handoff.to,
      at: iso(handoff.at),
      state: HANDOFF_STATE[handoff.state ?? ""] ?? "unknown",
    })),
    assignedToOthers: assigned.map((entry) => ({
      ...entry,
      title: standingTitle(entry.title, afterOutside.has(entry.key)),
    })),
    ...(relays.length === 0 ? {} : { relays }),
    ...(more.length === 0 ? {} : { more }),
    waitingOnDailyLimit: {
      until: held.until,
      agents: held.agents.map(({ agentId: _id, ...agent }) => agent),
    },
  };
});
