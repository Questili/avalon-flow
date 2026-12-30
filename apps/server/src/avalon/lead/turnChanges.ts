import {
  AVALON_TURN_CHANGES_SHOWN,
  AvalonAgentId as AgentId,
  type AvalonOrgId,
  type AvalonTurnChange,
  type AvalonTurnChanges,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonAgentChange } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isContinuation, replyGroupKeySql } from "../chat/AvalonChatRepository.ts";
import { STORED_UPDATE_PREFIX } from "../reply/turnVoice.ts";
import { recentChangesFor, type RecentChange } from "../spaceEngine/history/recent.ts";
import type { AvalonViewer } from "../work/teamView.ts";
import { changeOf, docChangeRows, type Row } from "./changeRows.ts";

/** One turn never changes more than this without the receipt saying "and more". */
const READ = 2_000;
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const DOC_FIELD_WORDS: Record<string, string> = {
  version: "text changed",
  title: "renamed",
  party: "filed under another client",
  project: "filed under another project",
  category: "kind changed",
};

/** A short phrase for what one change to a doc did: "given to Finance", "text changed". */
const whatOf = (change: AvalonAgentChange, row: Row) => {
  if (change.kind === "created") return "created";
  if (change.kind === "linked")
    return change.linkedTo == null ? "linked" : `linked to ${change.linkedTo.key}`;
  const phrases = change.fields.map(({ field, to }) => {
    switch (field) {
      case "state":
        return to === "open" ? "opened" : to === "dropped" ? "dropped" : "changed";
      case "owner":
        return `given to ${row.newOwner ?? "someone else"}`;
      case "sensitive":
        return to === "true" ? "marked sensitive" : "no longer sensitive";
      case "team":
        return to === "true" ? "shared with the team" : "no longer shared with the team";
      default:
        return DOC_FIELD_WORDS[field] ?? "changed";
    }
  });
  return [...new Set(phrases)].join(", ") || "changed";
};

const docItem = (row: Row, undoable: boolean): AvalonTurnChange => {
  const made = changeOf(row);
  return {
    key: made.key,
    kind: "doc",
    title: made.title,
    what: whatOf(made, row),
    change: { agentId: AgentId.make(row.agentId), seq: made.seq },
    undoable: undoable && made.undo,
    undone: made.undone === true,
  };
};

/** Nobody undoes a record's change here: its own history does, by the rules of its Space. */
const spaceItem = ({ entry, space }: RecentChange, agentId: string): AvalonTurnChange => ({
  key: entry.record.id,
  kind: "record",
  space,
  title: entry.record.title,
  what:
    entry.op === "add"
      ? "created"
      : entry.op === "reverse"
        ? "reversed"
        : entry.changes
            .map((one) =>
              one.long || one.to === null ? `${one.label} changed` : `${one.label}: ${one.to}`,
            )
            .join(", ") || "changed",
  change: { agentId: AgentId.make(agentId), seq: entry.seq },
  undoable: false,
  undone: false,
});

const turnRows = Effect.fn("AvalonAgentChanges.turnRows")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  wakeups: ReadonlyArray<string>,
  limit: number,
) {
  const docs = yield* docChangeRows(
    viewer,
    (sql) =>
      // A record's own PDF is on its card already, and changed nothing.
      sql`c.org_id = ${orgId} AND c.wakeup_id IN (SELECT value FROM json_each(${encodeIds(wakeups)}))
        AND d.origin_key NOT GLOB 'print*:*'`,
    limit,
  );
  const spaces = yield* recentChangesFor(viewer, { orgId, wakeups, limit });
  return { docs, spaces: spaces.items };
});

export const hasTurnChanges = Effect.fn("AvalonAgentChanges.hasTurnChanges")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
) {
  const { docs, spaces } = yield* turnRows(viewer, orgId, [wakeupId], 1);
  return docs.length + spaces.length > 0;
});

/**
 * What each agent reply's wake-up changed, as this viewer sees it, oldest first: one read for the
 * whole page. A split reply carries its receipt only on its last bubble, even across pages.
 */
export const turnChanges = Effect.fn("AvalonAgentChanges.turn")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  messageIds: ReadonlyArray<string>,
) {
  const receipts = new Map<string, AvalonTurnChanges>();
  if (messageIds.length === 0) return receipts;
  const sql = yield* SqlClient.SqlClient;
  const replies = yield* sql<{ messageId: string; wakeupId: string; agentId: string }>`
    SELECT reply.message_id AS "messageId", reply.source_wakeup_id AS "wakeupId",
      reply.author_agent_id AS "agentId"
    FROM avalon_messages reply WHERE reply.org_id = ${orgId} AND reply.message_id IN ${sql.in(messageIds)}
      AND reply.author_kind = 'agent' AND reply.source_wakeup_id IS NOT NULL AND reply.body <> ''
      AND substr(COALESCE(reply.client_message_id, ''), 1, ${STORED_UPDATE_PREFIX.length}) <> ${STORED_UPDATE_PREFIX}
      AND NOT EXISTS (
        SELECT 1 FROM avalon_messages m
        WHERE m.org_id = reply.org_id AND m.chat_id = reply.chat_id
          AND m.source_wakeup_id = reply.source_wakeup_id AND m.author_kind = 'agent'
          AND m.author_agent_id = reply.author_agent_id AND m.author_thread_id IS reply.author_thread_id
          AND m.seq > reply.seq AND m.kind = 'text' AND m.status = 'posted' AND m.body <> ''
          AND m.silent = 1 AND ${isContinuation(sql, "m")}
          AND ${replyGroupKeySql(sql, "m")} = ${replyGroupKeySql(sql, "reply")}
      )`;
  if (replies.length === 0) return receipts;
  // What a card beside the reply is about, which the card says already.
  const carded = yield* sql<{ messageId: string; key: string }>`
    WITH cards AS (
      SELECT reply.message_id, w.state_json FROM avalon_messages reply
      JOIN avalon_messages card ON card.org_id = reply.org_id AND card.chat_id = reply.chat_id
        AND card.source_wakeup_id = reply.source_wakeup_id AND card.status = 'posted'
      JOIN avalon_widgets w ON w.org_id = card.org_id AND w.widget_id = card.widget_id
      WHERE reply.org_id = ${orgId}
        AND reply.message_id IN ${sql.in(replies.map((one) => one.messageId))})
    SELECT message_id AS "messageId", json_extract(state_json, '$.draftDoc.key') AS key FROM cards
      WHERE json_extract(state_json, '$.draftDoc.key') IS NOT NULL
    UNION SELECT message_id, json_extract(state_json, '$.workKey') FROM cards
      WHERE json_extract(state_json, '$.workKey') IS NOT NULL
    UNION SELECT cards.message_id, json_extract(doc.value, '$.key') FROM cards,
      json_each(cards.state_json, '$.documents') doc`;
  const onCard = new Set(carded.map((one) => `${one.messageId}\0${one.key}`));
  const { docs, spaces } = yield* turnRows(
    viewer,
    orgId,
    [...new Set(replies.map((one) => one.wakeupId))],
    READ,
  );
  const undoable = viewer._tag === "ownerLevel";
  for (const { messageId, wakeupId, agentId } of replies) {
    const items = [
      ...docs
        .filter((row) => row.wakeupId === wakeupId && row.agentId === agentId)
        .map((row) => ({ at: row.at, item: docItem(row, undoable) })),
      ...spaces
        .filter((one) => one.wakeupId === wakeupId)
        .map((one) => ({ at: one.entry.at, item: spaceItem(one, agentId) })),
    ]
      .filter(({ item }) => !onCard.has(`${messageId}\0${item.key}`))
      .toSorted((a, b) => a.at - b.at || a.item.change.seq - b.item.change.seq);
    receipts.set(messageId, {
      count: items.length,
      items: items.slice(0, AVALON_TURN_CHANGES_SHOWN).map((one) => one.item),
      more: Math.max(0, items.length - AVALON_TURN_CHANGES_SHOWN),
    });
  }
  return receipts;
});
