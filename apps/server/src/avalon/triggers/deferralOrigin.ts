import {
  AvalonAgentId,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEvent, type MemoryItemHead } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { chatShared, historyFloor } from "../chat/sharing.ts";
import { ownerOnlyChat } from "../lead/Audience.ts";
import * as AvalonLevels from "../lead/AvalonLevels.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { ownsAgent } from "../people/AvalonAccess.ts";

export type DeferralSource = Pick<MemoryItemHead, "chat" | "source_event">;

const decodeStoredEvent = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonEvent));

/**
 * Where a deferral was asked, from its stored source event and never tool input: that event's
 * origin, else its chat, else the lead's owner chat (undefined, so it runs as always). It names a
 * teammate whose message was in the wake-up that made it, whichever event the lead cited.
 */
export const deferralOrigin = Effect.fn("Deferrals.origin")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item: DeferralSource | undefined,
  // Without one, an origin in some lead's owner chat comes back as that chat, not undefined.
  lead?: { readonly agentId: AvalonAgentId; readonly ownerChatId: AvalonChatId },
) {
  const [row] =
    item?.source_event === undefined
      ? []
      : yield* sql<{
          agentId: string;
          json: string;
          ownerChatId: string;
          ownerPersonId: string;
          wakeupId: string | null;
        }>`
          SELECT e.agent_id AS "agentId", e.json, l.owner_chat_id AS "ownerChatId",
            a.owner_person_id AS "ownerPersonId", e.wakeup_id AS "wakeupId" FROM avalon_events e
          JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
          JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
          WHERE e.org_id = ${orgId} AND e.event_id = ${item.source_event} ORDER BY e.event_id`;
  const event =
    row === undefined
      ? undefined
      : Option.getOrUndefined(yield* decodeStoredEvent(row.json).pipe(Effect.option));
  const origin: AvalonLevels.AvalonOrigin | undefined =
    row === undefined || event === undefined
      ? item?.chat === undefined || lead === undefined
        ? undefined
        : { agentId: lead.agentId, chatId: item.chat }
      : (event._tag === "deferral.due" || event._tag === "chat.message") &&
          event.origin !== undefined
        ? // Made while answering a due deferral or a passed-on request: where that was first asked.
          event.origin
        : event._tag === "chat.message" ||
            event._tag === "widget.action" ||
            event._tag === "chat.reaction"
          ? { agentId: AvalonAgentId.make(row.agentId), chatId: event.chatId }
          : event._tag === "task.finished"
            ? { agentId: AvalonAgentId.make(row.agentId), chatId: event.chatId }
            : {
                agentId: AvalonAgentId.make(row.agentId),
                chatId: AvalonChatId.make(row.ownerChatId),
              };
  const asker =
    origin === undefined ||
    origin.personId !== undefined ||
    row === undefined ||
    event === undefined
      ? undefined
      : ((row.wakeupId === null
          ? undefined
          : (yield* AvalonLevels.askers({
              orgId,
              agentId: AvalonAgentId.make(row.agentId),
              wakeupId: row.wakeupId,
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql)))[0]) ??
        (event.provenance._tag === "human" && !ownsAgent(row, event.provenance.personId)
          ? event.provenance.personId
          : undefined));
  if (origin !== undefined && asker !== undefined) return { ...origin, personId: asker };
  return origin === undefined ||
    (lead !== undefined &&
      origin.personId === undefined &&
      origin.agentId === lead.agentId &&
      origin.chatId === lead.ownerChatId)
    ? undefined
    : origin;
});

/**
 * One rule for the owner's index and dreams: an item asked by a teammate, or from a chat that is
 * currently shared or has someone else in it, is not the owner's. Naming a chat or source event
 * whose provenance stored rows can't resolve counts as shared; naming neither is the owner's own
 * note.
 */
export const askedWhereOthersRead = Effect.fn("Deferrals.askedWhereOthersRead")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item: DeferralSource | undefined,
) {
  if (item === undefined || (item.chat === undefined && item.source_event === undefined))
    return false;
  if (item.source_event === undefined) return true;
  const [row] = yield* sql<{ agentId: string; ownerChatId: string; json: string }>`
    SELECT e.agent_id AS "agentId", l.owner_chat_id AS "ownerChatId", e.json FROM avalon_events e
    JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
    WHERE e.org_id = ${orgId} AND e.event_id = ${item.source_event} ORDER BY e.event_id`;
  if (row === undefined || Option.isNone(yield* decodeStoredEvent(row.json).pipe(Effect.option)))
    return true;
  const lead = {
    agentId: AvalonAgentId.make(row.agentId),
    ownerChatId: AvalonChatId.make(row.ownerChatId),
  };
  const origin = yield* deferralOrigin(sql, orgId, item, lead);
  if (origin?.personId !== undefined) return true;
  return !(yield* ownerOnlyChat(
    { orgId, agentId: origin?.agentId ?? lead.agentId },
    origin?.chatId ?? lead.ownerChatId,
  ).pipe(Effect.provideService(SqlClient.SqlClient, sql)));
});

/**
 * The origin a due reminder, deferral or scheduled run carries when it fires. Private work (set
 * up by an owner-only turn, `avalon_wakeups.audience`, with no teammate asking) whose chat was
 * shared since no longer speaks there: it fires in its lead's owner chat, as an owner-only turn.
 * Everything else keeps `deferralOrigin`'s.
 */
export const firingOrigin = Effect.fn("Deferrals.firingOrigin")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item: DeferralSource | undefined,
  lead: { readonly agentId: AvalonAgentId; readonly ownerChatId: AvalonChatId },
) {
  const origin = yield* deferralOrigin(sql, orgId, item, lead);
  if (origin === undefined || origin.personId !== undefined || item?.source_event === undefined)
    return origin;
  const [row] = yield* sql<{ private: number }>`
    SELECT EXISTS (SELECT 1 FROM avalon_events e JOIN avalon_wakeups w ON w.org_id = e.org_id
        AND w.wakeup_id = e.wakeup_id
        WHERE e.org_id = ${orgId} AND e.event_id = ${item.source_event}
          AND w.audience = 'owner_only') AS private`;
  if (row?.private !== 1) return origin;
  return (yield* chatShared(sql, { orgId, chatId: origin.chatId })) ? undefined : origin;
});

/** Where a reminder's or routine's card goes: its chat, or `fallback` when that chat is shared. */
export const cardChatFor = Effect.fn("Deferrals.cardChatFor")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  chatId: string,
  fallback: AvalonChatId | null,
) {
  const [row] = yield* sql<{ exists: number }>`SELECT 1 AS "exists"
    FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId} ORDER BY chat_id`;
  if (row === undefined) return null;
  return (yield* chatShared(sql, { orgId, chatId })) ? fallback : AvalonChatId.make(chatId);
});

/**
 * Someone's own direct chat with an agent, not a lead's owner chat: their reminders go back there.
 * `theirs` says they set it themselves, so their turn may move it (`LeadMemory.cancelOwn`).
 */
export const askersChat = Effect.fn("Deferrals.askersChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item: { readonly chat?: string | undefined; readonly said_by: string } | undefined,
) {
  if (item?.chat === undefined) return undefined;
  const [row] = yield* sql<{ handle: string | null }>`SELECT p.handle FROM avalon_chats c
    LEFT JOIN avalon_people p ON p.org_id = c.org_id
      AND p.person_id = substr(c.direct_key, 1, instr(c.direct_key, ':') - 1)
    WHERE c.org_id = ${orgId}
    AND c.chat_id = ${item.chat} AND c.kind = 'direct' AND c.archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM avalon_leads l WHERE l.org_id = c.org_id
      AND l.owner_chat_id = c.chat_id) ORDER BY c.chat_id`;
  return row === undefined
    ? undefined
    : { chatId: AvalonChatId.make(item.chat), theirs: row.handle === item.said_by };
});

/**
 * A shared chat's own reminder or routine: set for the chat it was asked in (`for_chat`, a
 * schedule's `audience` 'shared'), never someone's own. It fires back into that chat as the agent
 * that set it. `open` is false once the chat is archived or gone, or that agent left it.
 */
export const sharedChatOf = Effect.fn("Deferrals.sharedChatOf")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item: (DeferralSource & { readonly for_chat?: true | undefined }) | undefined,
) {
  if (item?.for_chat !== true || item.chat === undefined || item.source_event === undefined)
    return undefined;
  const [row] = yield* sql<{
    agentId: string;
    kind: string | null;
    title: string | null;
    open: number;
    leadName: string | null;
    ownerChatId: string | null;
  }>`SELECT e.agent_id AS "agentId", c.kind, c.title,
      (c.archived_at IS NULL AND EXISTS (SELECT 1 FROM avalon_chat_members m
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'agent'
          AND m.agent_id = e.agent_id AND m.left_at IS NULL)) AS open,
      l.name AS "leadName", l.owner_chat_id AS "ownerChatId"
    FROM avalon_events e
    LEFT JOIN avalon_chats c ON c.org_id = e.org_id AND c.chat_id = ${item.chat}
    LEFT JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
      AND a.role = 'lead' AND a.retired_at IS NULL
    LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE e.org_id = ${orgId} AND e.event_id = ${item.source_event}
    ORDER BY e.event_id`;
  if (row === undefined || row.kind === "direct") return undefined;
  return {
    chatId: AvalonChatId.make(item.chat),
    agentId: AvalonAgentId.make(row.agentId),
    name: row.title ?? "a group chat",
    open: row.kind !== null && row.open === 1 && row.leadName !== null,
    lead:
      row.leadName === null || row.ownerChatId === null
        ? undefined
        : { name: row.leadName, ownerChatId: AvalonChatId.make(row.ownerChatId) },
  };
});

/** Who asked, for a shared chat's card: by person id or handle, and whether they left. */
export const askerOf = Effect.fn("Deferrals.askerOf")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  saidBy: string,
) {
  const [row] = yield* sql<{ personId: string; name: string; removed: number }>`
    SELECT person_id AS "personId", display_name AS name, removed_at IS NOT NULL AS removed
    FROM avalon_people WHERE org_id = ${orgId} AND (person_id = ${saidBy} OR handle = ${saidBy})
    ORDER BY person_id LIMIT 1`;
  return row === undefined
    ? undefined
    : {
        personId: AvalonPersonId.make(row.personId),
        name: row.name,
        ...(row.removed === 1 ? { left: true as const } : {}),
      };
});

/**
 * Someone's own direct chat with `agentId` (the lead's owner chat for its owner), where what they
 * asked to come to them alone goes; undefined when they have none open.
 */
export const directChatWith = Effect.fn("Deferrals.directChatWith")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  personId: string,
  agentId: string,
) {
  const [row] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
      AND c.direct_key = ${directKey(AvalonPersonId.make(personId), AvalonAgentId.make(agentId))}
    ORDER BY c.chat_id LIMIT 1`;
  if (row !== undefined) return AvalonChatId.make(row.chatId);
  // The lead's owner chat is its owner's own chat with it.
  const [owners] = yield* sql<{ chatId: string }>`SELECT l.owner_chat_id AS "chatId"
    FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
      AND c.archived_at IS NULL
    WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId} AND a.owner_person_id = ${personId}
    ORDER BY l.agent_id`;
  return owners === undefined ? undefined : AvalonChatId.make(owners.chatId);
});

/**
 * `chatId` when it is someone's own open direct chat with `agentId`, not that lead's owner chat,
 * and they are still in it: what they set up there for themselves alone runs there.
 */
export const theirDirectChat = Effect.fn("Deferrals.theirDirectChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  chatId: string,
  agentId: string,
) {
  const suffix = `:${agentId}`;
  const [row] = yield* sql`SELECT 1 FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.left_at IS NULL
      AND m.person_id = substr(c.direct_key, 1, instr(c.direct_key, ':') - 1)
    JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id AND p.removed_at IS NULL
    WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
      AND c.archived_at IS NULL AND substr(c.direct_key, ${-suffix.length}) = ${suffix}
      AND NOT EXISTS (SELECT 1 FROM avalon_leads l WHERE l.org_id = c.org_id
        AND l.agent_id = ${agentId} AND l.owner_chat_id = c.chat_id)
    LIMIT 1`;
  return row === undefined ? undefined : AvalonChatId.make(chatId);
});

/**
 * Whether everyone reading the chat now could read the message that set an item there: it is at
 * or after the chat's history floor (`historyFloor`), or the chat was never shared. False when
 * that message can't be found. Its stored words fire there only then.
 */
export const wordsReadable = Effect.fn("Deferrals.wordsReadable")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  sourceEvent: string,
) {
  const [row] = yield* sql<{ seq: number; chatId: string }>`SELECT m.seq, m.chat_id AS "chatId"
    FROM avalon_events e JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    WHERE e.org_id = ${orgId} AND e.event_id = ${sourceEvent} ORDER BY e.event_id`;
  if (row === undefined) return false;
  const [chat] = yield* sql<{ floor: number | null }>`SELECT
      ${historyFloor(sql, orgId, row.chatId)} AS floor`;
  if (chat === undefined) return false;
  if (chat.floor !== null) return row.seq >= chat.floor;
  return !(yield* chatShared(sql, { orgId, chatId: row.chatId }));
});
