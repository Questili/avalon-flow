import type { KinAgentId, KinChatId, KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { isSealed } from "../replay/sealed.ts";
import * as KinSpaces from "../spaces/KinSpaces.ts";
import { cutText } from "../text.ts";
import { parseChanges } from "../work/recordRows.ts";
import { chatAsker } from "./Audience.ts";
import { leadNamer, toolNameOfText } from "../work/toolNames.ts";

/** "Undo it", "put it back", "revert that": the owner taking back something an agent did. */
const UNDO =
  /\b(undo|revert|roll ?back|reverse (it|that|this)|put (it|that|them|those) back|take (it|that|them) back)\b/i;

/** Read on the turn's quoted events, which carry the messages' own words. */
export const asksUndo = (quotedEvents: ReadonlyArray<string>) =>
  quotedEvents.some((text) => UNDO.test(text));

const WINDOW_MS = 48 * 60 * 60 * 1000;
const TURNS = 3;
const CHANGES = 24;
const VALUE = 60;

const WHO_FIELDS = new Set(["owner", "waitingOn", "assignedBy"]);

const quoted = (value: string) => JSON.stringify(value);
const shown = (value: string | null) => (value === null ? "empty" : quoted(cutText(value, VALUE)));

/** Changes made in Team-room turns: the wake-ups a discussion woke, by its event keys. */
const inDiscussion = (sql: SqlClient.SqlClient, orgId: KinOrgId, discussionId: string) =>
  sql`c.wakeup_id IN (SELECT e.wakeup_id FROM kin_events e WHERE e.org_id = ${orgId}
    AND e.wakeup_id IS NOT NULL AND e.dedupe_key LIKE 'team:' || ${discussionId} || ':%')`;

type ChatTurn = {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly chatId: KinChatId;
  readonly wakeupId: string;
  readonly directWith: string | undefined;
  readonly now: number;
};

type Change = { wakeupId: string; at: number; line: string };

const setupChanges = Effect.fn("KinLeadPrompt.setupChanges")(function* (turn: ChatTurn) {
  const { orgId, agentId, chatId } = turn;
  const sql = yield* SqlClient.SqlClient;
  const since = turn.now - WINDOW_MS;
  const personId = yield* chatAsker(turn);
  if (personId === null) return [];
  const here = sql`w.org_id = ${orgId} AND w.agent_id = ${agentId} AND w.reply_chat_id = ${chatId}`;
  const changes: Change[] = [];
  const lists = yield* sql<{ wakeupId: string; at: number; name: string }>`
    SELECT p.wakeup_id AS "wakeupId", p.defined_at AS at, r.name
    FROM kin_list_proposals p JOIN kin_registers r USING(org_id, register_id)
    WHERE p.org_id = ${orgId} AND p.agent_id = ${agentId} AND p.chat_id = ${chatId}
      AND p.extends_existing = 0 AND p.defined_at >= ${since} AND r.created_at = p.defined_at
      AND r.archived_at IS NULL ORDER BY p.defined_at DESC LIMIT ${CHANGES}`;
  for (const { wakeupId, at, name } of lists)
    changes.push({
      wakeupId,
      at,
      line: `List ${shown(name)} created; Lists → List settings → Put this list away`,
    });

  const native = (yield* isSealed) ? "kin_replay_native_schedules" : "scheduled_tasks";
  const schedules = yield* sql<{
    wakeupId: string;
    at: number;
    title: string;
    id: string;
    created: number;
  }>`SELECT w.wakeup_id AS "wakeupId", s.updated_at AS at, n.title, s.schedule_id AS id,
      EXISTS (SELECT 1 FROM kin_lead_tool_calls setup WHERE setup.org_id = w.org_id
        AND setup.wakeup_id = w.wakeup_id AND setup.call_key = 'setup:' || s.schedule_id
        AND setup.request_hash = 'schedule') AS created
    FROM kin_schedules s JOIN ${sql.literal(native)} n USING(task_id)
    JOIN kin_events e ON e.org_id = s.org_id AND e.event_id = s.source_event AND e.agent_id = s.agent_id
    JOIN kin_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
    JOIN kin_lead_tool_calls c ON c.org_id = w.org_id AND c.wakeup_id = w.wakeup_id
      AND c.call_key = 'schedule:' || s.schedule_id
    WHERE ${here} AND s.agent_id = ${agentId} AND s.chat_id = ${chatId} AND s.said_by = ${personId}
      AND s.deleted_at IS NULL AND s.updated_at >= ${since}
      AND s.updated_at BETWEEN w.started_at AND w.ended_at
    ORDER BY s.updated_at DESC LIMIT ${CHANGES}`;
  for (const { wakeupId, at, title, id, created } of schedules)
    changes.push({
      wakeupId,
      at,
      line: `Schedule ${shown(title)} ${
        created
          ? `created; kin_cancel itemId:${quoted(id)}`
          : `edited; confirm previous settings, kin_schedule replaces:${quoted(id)}`
      }`,
    });

  // A private layout or a workflow belongs only in its maker's own direct chat.
  if (personId !== turn.directWith) return changes;
  const shapes = yield* sql<{
    wakeupId: string;
    at: number;
    space: string;
    team: number;
    rev: number;
    why: string | null;
    name: string | null;
  }>`SELECT w.wakeup_id AS "wakeupId", s.set_at AS at, s.space_id AS space,
      s.person_id = '' AS team, s.rev, s.why,
      CASE WHEN json_valid(s.body_json) THEN json_extract(s.body_json, '$.name') END AS name
    FROM kin_space_shapes s JOIN kin_wakeups w ON w.org_id = s.org_id AND w.wakeup_id = substr(s.via, 6)
    WHERE ${here} AND s.via = 'turn:' || w.wakeup_id AND s.set_by = ${"agent:" + agentId}
      AND s.person_id IN ('', ${personId}) AND s.set_at >= ${since}
    ORDER BY s.set_at DESC, s.rev DESC LIMIT ${CHANGES}`;
  // All three writes use the draft operation. Its transaction bounds distinguish the
  // agent's write from a later screen action, even though both keep the maker's agent_id.
  const flows = yield* sql<{
    wakeupId: string;
    at: number;
    space: string;
    id: string;
    name: string;
    status: string;
    rev: number;
    version: number;
  }>`SELECT DISTINCT w.wakeup_id AS "wakeupId", p.changed_at AS at, p.space_id AS space,
      p.process_id AS id, json_extract(v.body, '$.name') AS name, p.status, p.rev, p.version
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id, process_id, version)
    JOIN kin_operations o ON o.org_id = p.org_id AND o.target = p.space_id
      AND o.actor_kind = 'agent' AND o.actor_id = p.agent_id AND o.operation = 'space.workflow.draft'
      AND o.status = 'ok' AND o.at >= ${since} AND p.changed_at BETWEEN o.at - o.ms AND o.at
    JOIN kin_wakeups w ON w.org_id = o.org_id AND w.wakeup_id = substr(o.via, 6)
    WHERE ${here} AND o.via = 'turn:' || w.wakeup_id AND p.agent_id = ${agentId}
      AND p.person_id = ${personId} AND p.status IN ('draft', 'paused') AND p.changed_at >= ${since}
    ORDER BY p.changed_at DESC LIMIT ${CHANGES}`;
  if (!shapes.length && !flows.length) return changes;
  const open = new Set<string>();
  for (const space of new Set([...shapes, ...flows].map((row) => row.space))) {
    if (yield* Effect.isSuccess(KinSpaces.checkProcessSpace({ orgId, personId, space })))
      open.add(space);
  }
  const checked = new Set<string>();
  for (const { wakeupId, at, space, rev, team, why, name } of shapes) {
    if (!open.has(space)) {
      if (checked.has(space)) continue;
      checked.add(space);
      const [closed] = yield* sql<{ name: string }>`SELECT json_extract(body_json, '$.name') AS name
        FROM kin_space_shapes s WHERE s.org_id = ${orgId} AND s.space_id = ${space}
          AND s.person_id IN ('', ${personId}) AND json_valid(body_json) AND json_extract(body_json, '$.archived')
          AND rev = (SELECT max(rev) FROM kin_space_shapes WHERE org_id = s.org_id
            AND space_id = s.space_id AND person_id = s.person_id) LIMIT 1`;
      if (closed) {
        changes.push({
          wakeupId,
          at,
          line: `Space ${shown(closed.name)} now archived; Spaces (phone: Settings → Spaces) → Archived → Restore space`,
        });
      }
      continue;
    }
    const created = rev === 1 && (team ? space.startsWith("team-") : space.startsWith("mine-"));
    const back = created
      ? `${team ? "Team layout → " : ""}Archive space`
      : `space_shape ${team ? "team:true " : ""}rev:${rev} undo:true`;
    changes.push({
      wakeupId,
      at,
      line: `${team ? "Team" : "Personal"} Space ${name ? shown(name) + " " : ""}${space} ${shown(why ?? "layout changed")}; ${back}`,
    });
  }
  for (const { wakeupId, at, space, name, id, status, rev, version } of flows) {
    if (!open.has(space)) continue;
    const back =
      status === "paused"
        ? "Workflows → Resume"
        : version === 1
          ? `space_shape workflow:{id:${quoted(id)},rev:${rev},discard:true}`
          : `space_shape workflow:{id:${quoted(id)},rev:${rev},restore:${version - 1}}`;
    changes.push({
      wakeupId,
      at,
      line: `${space} workflow ${shown(name)} ${status} v${version}; ${back}`,
    });
  }
  return changes;
});

/**
 * What changed for this chat lately, newest first: this
 * agent's last few turns here, and what each Team-room discussion told in this chat changed.
 * One list serves every "undo it", whoever made the change.
 */
export const recentChanges = Effect.fn("KinLeadPrompt.recentChanges")(function* (input: ChatTurn) {
  const sql = yield* SqlClient.SqlClient;
  const since = input.now - WINDOW_MS;
  const rows = yield* sql<{
    wakeupId: string | null;
    at: number;
    key: string;
    title: string;
    kind: string;
    fieldsJson: string;
  }>`SELECT c.wakeup_id AS "wakeupId", c.at, r.key, r.title, c.kind, c.fields_json AS "fieldsJson"
    FROM kin_record_changes c
    JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${input.orgId} AND c.actor_kind = 'agent' AND c.actor_id = ${input.agentId}
      AND c.at >= ${since}
      AND (c.chat_id = ${input.chatId} OR c.chat_id IS NULL)
    ORDER BY c.seq DESC LIMIT ${CHANGES}`;
  const discussions = yield* sql<{ discussionId: string; topic: string }>`SELECT DISTINCT
      d.discussion_id AS "discussionId", d.topic FROM kin_discussions d
    JOIN kin_messages m ON m.org_id = d.org_id AND m.discussion_id = d.discussion_id
    WHERE d.org_id = ${input.orgId} AND m.chat_id = ${input.chatId} AND d.ended_at >= ${since}
    ORDER BY d.discussion_id`;
  const turns: Array<string | null> = [];
  const combined = [...rows, ...(yield* setupChanges(input))].toSorted((a, b) => b.at - a.at);
  for (const row of combined)
    if (!turns.includes(row.wakeupId) && turns.length < TURNS) turns.push(row.wakeupId);
  const own = combined.filter((row) => turns.includes(row.wakeupId));
  const team: Array<{ readonly from: string; readonly row: (typeof rows)[number] }> = [];
  for (const discussion of discussions)
    for (const row of yield* changesIn(input.orgId, discussion.discussionId))
      team.push({ from: `Team room, "${discussion.topic.replaceAll('"', "'")}"`, row });
  const name = yield* leadNamer(input.orgId, input.agentId);
  const named = (field: string, value: string | null) =>
    value !== null && WHO_FIELDS.has(field) ? toolNameOfText(value, name) : value;
  const line = (row: (typeof rows)[number]) => {
    const fields = parseChanges(row.fieldsJson)
      .map(
        (change) =>
          `${change.field} ${shown(named(change.field, change.from))} → ${shown(named(change.field, change.to))}`,
      )
      .join("; ");
    return `${row.key} ${quoted(row.title)} ${row.kind}${fields === "" ? "" : `: ${fields}`}`;
  };
  const seen = new Set(
    own.flatMap((row) => ("line" in row ? [] : [`${row.key}:${row.at}:${row.kind}`])),
  );
  return [
    ...own.map((row) => ({
      from: `turn ${turns.indexOf(row.wakeupId) + 1}`,
      at: row.at,
      line: "line" in row ? row.line : line(row),
    })),
    ...team
      .filter((one) => !seen.has(`${one.row.key}:${one.row.at}:${one.row.kind}`))
      .map((one) => ({ from: one.from, at: one.row.at, line: line(one.row) })),
  ]
    .toSorted((a, b) => b.at - a.at)
    .slice(0, CHANGES);
});

/** What the agents' turns in one discussion changed, newest first. */
export const changesIn = Effect.fn("KinTeam.changesIn")(function* (
  orgId: KinOrgId,
  discussionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    wakeupId: string | null;
    at: number;
    key: string;
    title: string;
    kind: string;
    fieldsJson: string;
  }>`SELECT c.wakeup_id AS "wakeupId", c.at, r.key, r.title, c.kind, c.fields_json AS "fieldsJson"
    FROM kin_record_changes c
    JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.actor_kind = 'agent' AND ${inDiscussion(sql, orgId, discussionId)}
    ORDER BY c.seq DESC LIMIT ${CHANGES}`;
});

export const UNDO_RULE =
  "What changed here lately, newest first, with previous values or ways back: your turns (turn 1 is your latest) and what a Team-room discussion told here changed. Undo with the tool shown or put values back (record_update, record_assign, doc_restore to the version before). Say what you undid and what needs a person or can't be undone, such as a sent message.";
