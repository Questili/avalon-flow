import {
  KIN_TEAM_ROOM_TEAM_ID,
  type KinAgentId,
  type KinChatId,
  type KinOrgId,
  type KinPersonId,
  type KinWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { canChatAudienceReadWidget } from "../chat/privateCards.ts";
import { historyFloor, readableFrom } from "../chat/sharing.ts";

/** Hard UTF-8 byte ceiling for an added agent's group catch-up digest (under 2 KB). */
export const GROUP_DIGEST_MAX_BYTES = 1_900;
const LINE_CHAR_MAX = 240;
const RECENT_SAMPLE_MAX = 5;

const clip = (text: string, maxChars: number) => {
  const clean = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  const chars = Array.from(clean);
  return chars.length > maxChars
    ? `${chars
        .slice(0, maxChars - 1)
        .join("")
        .trimEnd()}…`
    : clean;
};

const clipUtf8 = (text: string, maxBytes: number) => {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let out = text;
  while (out.length > 0 && Buffer.byteLength(`${out}…`, "utf8") > maxBytes) {
    out = out.slice(0, Math.max(0, out.length - 32));
  }
  return `${out.trimEnd()}…`;
};

/**
 * Builds a bounded catch-up digest for an agent added mid-conversation (`joined_seq > 0`),
 * respecting `historyFloor` so pre-share owner-only messages never leak. Returns `undefined`
 * when the agent joined at start or has already posted in the chat since joining.
 */
export const buildAddedAgentGroupDigest = Effect.fn("KinGroupDigest.build")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly agentId: KinAgentId;
  readonly ownerOnly: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [meta] = yield* sql<{
    kind: string;
    teamId: string | null;
    title: string | null;
    joinedSeq: number;
    floor: number | null;
  }>`SELECT c.kind, c.team_id AS "teamId", c.title, m.joined_seq AS "joinedSeq",
      ${historyFloor(sql, input.orgId, input.chatId)} AS floor
    FROM kin_chats c
    JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId} AND c.archived_at IS NULL
      AND m.principal_kind = 'agent' AND m.agent_id = ${input.agentId} AND m.left_at IS NULL
    LIMIT 1`;
  if (
    meta === undefined ||
    meta.kind === "direct" ||
    meta.teamId === KIN_TEAM_ROOM_TEAM_ID ||
    meta.joinedSeq <= 0
  ) {
    return undefined;
  }
  const [posted] = yield* sql<{ ok: number }>`
    SELECT 1 AS ok FROM kin_messages
    WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
      AND author_kind = 'agent' AND author_agent_id = ${input.agentId}
      AND status = 'posted' AND seq >= ${meta.joinedSeq}
    LIMIT 1`;
  if (posted !== undefined) return undefined;
  const minSeq = input.ownerOnly ? 1 : (meta.floor ?? meta.joinedSeq);
  if (minSeq >= meta.joinedSeq) return undefined;

  const members = yield* sql<{ kind: string; name: string }>`
    SELECT m.principal_kind AS kind,
      COALESCE(p.display_name, a.display_name) AS name
    FROM kin_chat_members m
    LEFT JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
    LEFT JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
    WHERE m.org_id = ${input.orgId} AND m.chat_id = ${input.chatId} AND m.left_at IS NULL
      AND COALESCE(p.display_name, a.display_name) IS NOT NULL
    ORDER BY m.principal_kind, m.joined_at, m.member_id`;

  const [stats] = yield* sql<{ count: number; earliest: string | null }>`
    SELECT COUNT(*) AS count, MIN(kin_messages.created_at) AS earliest
    FROM kin_messages
    WHERE kin_messages.org_id = ${input.orgId} AND kin_messages.chat_id = ${input.chatId}
      AND kin_messages.seq < ${meta.joinedSeq}
      AND kin_messages.status = 'posted' AND kin_messages.kind = 'text'
      AND ${readableFrom(sql, input.orgId, sql`${minSeq}`)}`;
  if (stats === undefined || stats.count === 0) return undefined;

  const openCards = yield* sql<{
    widgetId: KinWidgetId;
    type: string;
    title: string;
    recipient: "person" | "owner_level" | null;
    personId: KinPersonId | null;
    aboutJson: string | null;
  }>`
    SELECT w.widget_id AS "widgetId", w.type,
      COALESCE(
        NULLIF(json_extract(w.state_json, '$.title'), ''),
        NULLIF(json_extract(w.state_json, '$.question'), '')
      ) AS title,
      a.recipient, a.person_id AS "personId", a.about_json AS "aboutJson"
    FROM kin_widgets w
    JOIN kin_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    LEFT JOIN kin_asks a ON a.org_id = w.org_id AND a.widget_id = w.widget_id
    WHERE w.org_id = ${input.orgId} AND w.chat_id = ${input.chatId}
      AND w.closed_at IS NULL AND m.seq >= ${minSeq} AND m.seq < ${meta.joinedSeq}
      AND COALESCE(
        NULLIF(json_extract(w.state_json, '$.title'), ''),
        NULLIF(json_extract(w.state_json, '$.question'), '')
      ) IS NOT NULL
    ORDER BY m.seq DESC LIMIT 5`;

  const openItems: Array<string> = [];
  const seenOpenItems = new Set<string>();
  const addOpenItem = (label: string) => {
    if (seenOpenItems.has(label)) return;
    seenOpenItems.add(label);
    openItems.push(label);
  };
  for (const card of openCards) {
    if (input.ownerOnly) {
      addOpenItem(clip(card.title, 80));
      continue;
    }
    if (card.type === "choice") {
      const readable = yield* canChatAudienceReadWidget({
        orgId: input.orgId,
        chatId: input.chatId,
        widgetId: card.widgetId,
        ask:
          card.recipient !== null && card.personId !== null && card.aboutJson !== null
            ? { recipient: card.recipient, personId: card.personId, aboutJson: card.aboutJson }
            : undefined,
      });
      if (readable) {
        addOpenItem(clip(card.title, 80));
      } else {
        addOpenItem(
          card.recipient === "owner_level"
            ? "an item is waiting on the owners"
            : "an item is waiting on someone else",
        );
      }
      continue;
    }
    if (card.type === "approval") {
      addOpenItem("an item is waiting on the owners");
      continue;
    }
    addOpenItem("an item is waiting on someone else");
  }

  const recentPeople = yield* sql<{ name: string; body: string }>`
    SELECT COALESCE(p.display_name, 'Person') AS name, kin_messages.body
    FROM kin_messages
    LEFT JOIN kin_people p ON p.org_id = kin_messages.org_id AND p.person_id = kin_messages.author_person_id
    WHERE kin_messages.org_id = ${input.orgId} AND kin_messages.chat_id = ${input.chatId}
      AND kin_messages.seq < ${meta.joinedSeq}
      AND kin_messages.author_kind = 'human' AND kin_messages.kind = 'text'
      AND kin_messages.status = 'posted' AND TRIM(kin_messages.body) <> ''
      AND ${readableFrom(sql, input.orgId, sql`${minSeq}`)}
    ORDER BY kin_messages.seq DESC LIMIT ${RECENT_SAMPLE_MAX}`;

  const peopleNames = members.filter((m) => m.kind === "person").map((m) => clip(m.name, 40));
  const agentNames = members.filter((m) => m.kind === "agent").map((m) => clip(m.name, 40));
  const lines: Array<string> = [
    `Group: ${clip(meta.title ?? "Group", 80)}`,
    ...(peopleNames.length > 0 ? [`People: ${peopleNames.join(", ")}`] : []),
    ...(agentNames.length > 0 ? [`Agents: ${agentNames.join(", ")}`] : []),
    `Before you joined: ${stats.count} ${stats.count === 1 ? "message" : "messages"}${stats.earliest ? ` since ${stats.earliest}` : ""}.`,
  ];
  if (openItems.length > 0) {
    lines.push(`Open items: ${openItems.join("; ")}`);
  }
  if (recentPeople.length > 0) {
    lines.push("Last messages before you joined:");
    for (const row of [...recentPeople].reverse()) {
      lines.push(`- ${clip(row.name, 40)}: ${clip(row.body, LINE_CHAR_MAX)}`);
    }
  }
  return clipUtf8(lines.join("\n"), GROUP_DIGEST_MAX_BYTES);
});
