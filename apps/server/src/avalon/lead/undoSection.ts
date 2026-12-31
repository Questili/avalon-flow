import type { AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { markShown } from "../spaceEngine/build/outside.ts";
import { recentChanges } from "../spaceEngine/history/recent.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { SOME_STAY } from "../spaceEngine/service/told.ts";
import { EVERYTHING } from "../spaceEngine/waits/query.ts";
import { cutText } from "../text.ts";
import { scheduleWords } from "../triggers/scheduleLive.ts";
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
  const schedules = yield* sql<{
    wakeupId: string;
    at: number;
    title: string;
    id: string;
    created: number;
  }>`SELECT w.wakeup_id AS "wakeupId", s.updated_at AS at,
      ${scheduleWords(sql, "title")} AS title, s.schedule_id AS id,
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

  return changes;
});

/** What this agent's turns here did to records this chat's asker may read, with what was there. */
const spaceChanges = Effect.fn("AvalonLeadPrompt.spaceChanges")(function* (turn: ChatTurn) {
  const { orgId, agentId, chatId } = turn;
  const sql = yield* SqlClient.SqlClient;
  const personId = yield* chatAsker(turn);
  if (personId === null) return [];
  const since = turn.now - WINDOW_MS;
  const wakeups = yield* sql<{
    wakeupId: string;
  }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND reply_chat_id = ${chatId}
      AND (ended_at IS NULL OR ended_at >= ${since})
    ORDER BY started_at DESC LIMIT ${CHANGES}`;
  const who = yield* whoFor(orgId, personId);
  const store = yield* spaceStore();
  const ask = {
    orgId,
    from: since,
    wakeups: wakeups.map((one) => one.wakeupId),
    limit: CHANGES,
  };
  const { items } = yield* recentChanges({ ...ask, who });
  const outside = items.flatMap((one) => (one.outside ? [one.entry.record.id] : []));
  yield* markShown(turn, store, who, outside, true);
  const all = who.owner ? [] : (yield* recentChanges({ ...ask, who: EVERYTHING })).items;
  const open = yield* store.titles(
    orgId,
    who,
    all.map((one) => one.entry.record.id),
  );
  // One line a turn, on what its undo leaves: never how much it is.
  const left = new Map(
    all.flatMap(({ entry, wakeupId }) =>
      wakeupId === null || entry.op === "reverse" || open.has(entry.record.id)
        ? []
        : [[wakeupId, { wakeupId, at: entry.at, line: SOME_STAY }] as const],
    ),
  );
  const seen = items.map(({ entry, wakeupId }): Change => {
    const fields = entry.changes
      .map((one) => `${one.label} ${shown(one.from)} → ${shown(one.to)}`)
      .join("; ");
    const did = entry.op === "add" ? "created" : entry.op === "reverse" ? "reversed" : "updated";
    return {
      wakeupId: wakeupId ?? "",
      at: entry.at,
      line: `${entry.record.id} ${quoted(entry.record.title)} ${did}${fields === "" ? "" : `: ${fields}`}`,
    };
  });
  return [...seen, ...left.values()];
});

/**
 * What changed for this chat lately, newest first: this agent's last few turns here.
 * One list serves every "undo it", whoever made the change.
 */
export const changedLately = Effect.fn("AvalonLeadPrompt.changedLately")(function* (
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
  }>`SELECT c.wakeup_id AS "wakeupId", c.at, d.key, d.title, c.kind, c.fields_json AS "fieldsJson"
    FROM avalon_doc_changes c JOIN avalon_docs d ON d.org_id = c.org_id AND d.record_id = c.record_id
    WHERE c.org_id = ${input.orgId} AND c.actor_kind = 'agent' AND c.actor_id = ${input.agentId}
      AND c.at >= ${since} AND (c.chat_id = ${input.chatId} OR c.chat_id IS NULL)
    ORDER BY c.seq DESC LIMIT ${CHANGES}`;
  const turns: Array<string | null> = [];
  const combined = [
    ...rows,
    ...(yield* spaceChanges(input)),
    ...(yield* setupChanges(input)),
  ].toSorted((a, b) => b.at - a.at);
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
  "What changed here lately, newest first, with previous values or ways back: your turns (turn 1 is your latest). Undo with the tool shown or put values back (space_do for a record, doc_restore to the version before for a doc). Say what you undid and what needs a person or can't be undone, such as a sent message.";
