import type { AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { everyChange } from "../docs/history.ts";
import * as AvalonSpaces from "../spaces/AvalonSpaces.ts";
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

type ChatTurn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
  readonly wakeupId: string;
  readonly directWith: string | undefined;
  readonly now: number;
};

type Change = { wakeupId: string; at: number; line: string };

const setupChanges = Effect.fn("AvalonLeadPrompt.setupChanges")(function* (turn: ChatTurn) {
  const { orgId, agentId, chatId } = turn;
  const sql = yield* SqlClient.SqlClient;
  const since = turn.now - WINDOW_MS;
  const personId = yield* chatAsker(turn);
  if (personId === null) return [];
  const here = sql`w.org_id = ${orgId} AND w.agent_id = ${agentId} AND w.reply_chat_id = ${chatId}`;
  const changes: Change[] = [];
  const lists = yield* sql<{ wakeupId: string; at: number; name: string }>`
    SELECT p.wakeup_id AS "wakeupId", p.defined_at AS at, r.name
    FROM avalon_list_proposals p JOIN avalon_registers r USING(org_id, register_id)
    WHERE p.org_id = ${orgId} AND p.agent_id = ${agentId} AND p.chat_id = ${chatId}
      AND p.extends_existing = 0 AND p.defined_at >= ${since} AND r.created_at = p.defined_at
      AND r.archived_at IS NULL ORDER BY p.defined_at DESC LIMIT ${CHANGES}`;
  for (const { wakeupId, at, name } of lists)
    changes.push({
      wakeupId,
      at,
      line: `List ${shown(name)} created; Lists → List settings → Put this list away`,
    });

  const schedules = yield* sql<{
    wakeupId: string;
    at: number;
    title: string;
    id: string;
    created: number;
  }>`SELECT w.wakeup_id AS "wakeupId", s.updated_at AS at, n.title, s.schedule_id AS id,
      EXISTS (SELECT 1 FROM avalon_lead_tool_calls setup WHERE setup.org_id = w.org_id
        AND setup.wakeup_id = w.wakeup_id AND setup.call_key = 'setup:' || s.schedule_id
        AND setup.request_hash = 'schedule') AS created
    FROM avalon_schedules s JOIN scheduled_tasks n USING(task_id)
    JOIN avalon_events e ON e.org_id = s.org_id AND e.event_id = s.source_event AND e.agent_id = s.agent_id
    JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
    JOIN avalon_lead_tool_calls c ON c.org_id = w.org_id AND c.wakeup_id = w.wakeup_id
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
          ? `created; avalon_cancel itemId:${quoted(id)}`
          : `edited; confirm previous settings, avalon_schedule replaces:${quoted(id)}`
      }`,
    });

  // A private layout belongs only in its maker's own direct chat.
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
    FROM avalon_space_shapes s JOIN avalon_wakeups w ON w.org_id = s.org_id AND w.wakeup_id = substr(s.via, 6)
    WHERE ${here} AND s.via = 'turn:' || w.wakeup_id AND s.set_by = ${"agent:" + agentId}
      AND s.person_id IN ('', ${personId}) AND s.set_at >= ${since}
    ORDER BY s.set_at DESC, s.rev DESC LIMIT ${CHANGES}`;
  if (!shapes.length) return changes;
  const open = new Set<string>();
  for (const space of new Set(shapes.map((row) => row.space))) {
    if (yield* Effect.isSuccess(AvalonSpaces.checkSpaceOpen({ orgId, personId, space })))
      open.add(space);
  }
  const checked = new Set<string>();
  for (const { wakeupId, at, space, rev, team, why, name } of shapes) {
    if (!open.has(space)) {
      if (checked.has(space)) continue;
      checked.add(space);
      const [closed] = yield* sql<{ name: string }>`SELECT json_extract(body_json, '$.name') AS name
        FROM avalon_space_shapes s WHERE s.org_id = ${orgId} AND s.space_id = ${space}
          AND s.person_id IN ('', ${personId}) AND json_valid(body_json) AND json_extract(body_json, '$.archived')
          AND rev = (SELECT max(rev) FROM avalon_space_shapes WHERE org_id = s.org_id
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
  return changes;
});

/**
 * What changed for this chat lately, newest first: this agent's last few turns here.
 * One list serves every "undo it", whoever made the change.
 */
export const recentChanges = Effect.fn("AvalonLeadPrompt.recentChanges")(function* (
  input: ChatTurn,
) {
  const sql = yield* SqlClient.SqlClient;
  const since = input.now - WINDOW_MS;
  const rows = yield* sql<{
    wakeupId: string | null;
    at: number;
    key: string;
    title: string;
    kind: string;
    fieldsJson: string;
  }>`SELECT c.wakeup_id AS "wakeupId", c.at, COALESCE(r.key, d.key) AS key,
      COALESCE(r.title, d.title) AS title, c.kind, c.fields_json AS "fieldsJson"
    FROM ${everyChange(
      sql,
      sql`org_id = ${input.orgId} AND actor_kind = 'agent' AND actor_id = ${input.agentId}
        AND at >= ${since} AND (chat_id = ${input.chatId} OR chat_id IS NULL)`,
    )} c
    LEFT JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    LEFT JOIN avalon_docs d ON d.org_id = c.org_id AND d.record_id = c.record_id
    WHERE COALESCE(r.key, d.key) IS NOT NULL
    ORDER BY c.seq DESC LIMIT ${CHANGES}`;
  const turns: Array<string | null> = [];
  const combined = [...rows, ...(yield* setupChanges(input))].toSorted((a, b) => b.at - a.at);
  for (const row of combined)
    if (!turns.includes(row.wakeupId) && turns.length < TURNS) turns.push(row.wakeupId);
  const own = combined.filter((row) => turns.includes(row.wakeupId));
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
  return own
    .map((row) => ({
      from: `turn ${turns.indexOf(row.wakeupId) + 1}`,
      at: row.at,
      line: "line" in row ? row.line : line(row),
    }))
    .toSorted((a, b) => b.at - a.at)
    .slice(0, CHANGES);
});

export const UNDO_RULE =
  "What changed here lately, newest first, with previous values or ways back: your turns (turn 1 is your latest). Undo with the tool shown or put values back (record_update, record_assign, doc_restore to the version before). Say what you undid and what needs a person or can't be undone, such as a sent message.";
