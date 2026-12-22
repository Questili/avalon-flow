import {
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { canChatAudienceReadOpenCard } from "../chat/privateCards.ts";
import { historyFloor, readableFrom, visibleToPeople } from "../chat/sharing.ts";

/** UTF-8 bytes an added agent's catch-up digest shows; past it, it says it was cut and what to do. */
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
export const buildAddedAgentGroupDigest = Effect.fn("AvalonGroupDigest.build")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly agentId: AvalonAgentId;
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
    FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
    WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId} AND c.archived_at IS NULL
      AND m.principal_kind = 'agent' AND m.agent_id = ${input.agentId} AND m.left_at IS NULL
    LIMIT 1`;
  if (meta === undefined || meta.kind === "direct" || meta.joinedSeq <= 0) {
    return undefined;
  }
  const [posted] = yield* sql<{ ok: number }>`
    SELECT 1 AS ok FROM avalon_messages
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
    FROM avalon_chat_members m
    LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
    LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
    WHERE m.org_id = ${input.orgId} AND m.chat_id = ${input.chatId} AND m.left_at IS NULL
      AND COALESCE(p.display_name, a.display_name) IS NOT NULL
    ORDER BY m.principal_kind, m.joined_at, m.member_id`;

  const [stats] = yield* sql<{ count: number; earliest: string | null }>`
    SELECT COUNT(*) AS count, MIN(avalon_messages.created_at) AS earliest
    FROM avalon_messages
    WHERE avalon_messages.org_id = ${input.orgId} AND avalon_messages.chat_id = ${input.chatId}
      AND avalon_messages.seq < ${meta.joinedSeq}
      AND avalon_messages.status = 'posted' AND avalon_messages.kind = 'text'
      AND ${readableFrom(sql, input.orgId, sql`${minSeq}`)}`;
  if (stats === undefined || stats.count === 0) return undefined;

  const openCards = yield* sql<{
    widgetId: AvalonWidgetId;
    type: string;
    title: string;
    stateJson: string;
    recipient: "person" | "owner_level" | null;
    personId: AvalonPersonId | null;
    aboutJson: string | null;
  }>`
    SELECT w.widget_id AS "widgetId", w.type,
      COALESCE(
        NULLIF(json_extract(w.state_json, '$.title'), ''),
        NULLIF(json_extract(w.state_json, '$.question'), '')
      ) AS title,
      w.state_json AS "stateJson",
      a.recipient, a.person_id AS "personId", a.about_json AS "aboutJson"
    FROM avalon_widgets w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
    LEFT JOIN avalon_asks a ON a.org_id = w.org_id AND a.widget_id = w.widget_id
    WHERE w.org_id = ${input.orgId} AND w.chat_id = ${input.chatId}
      AND w.closed_at IS NULL AND m.seq >= ${minSeq} AND m.seq < ${meta.joinedSeq}
      AND m.status = 'posted' AND ${visibleToPeople(sql, "m")}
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
    const visibility = yield* canChatAudienceReadOpenCard({
      orgId: input.orgId,
      chatId: input.chatId,
      widgetId: card.widgetId,
      type: card.type,
      title: card.title,
      stateJson: card.stateJson,
      ask:
        card.recipient !== null && card.personId !== null && card.aboutJson !== null
          ? { recipient: card.recipient, personId: card.personId, aboutJson: card.aboutJson }
          : undefined,
    });
    if (visibility === "readable") {
      addOpenItem(clip(card.title, 80));
    } else if (visibility === "owner_only") {
      addOpenItem("an item is waiting on the owners");
    } else {
      addOpenItem("an item is waiting on someone else");
    }
  }

  const recentPeople = yield* sql<{ name: string; body: string }>`
    SELECT COALESCE(p.display_name, 'Person') AS name, avalon_messages.body
    FROM avalon_messages
    LEFT JOIN avalon_people p ON p.org_id = avalon_messages.org_id AND p.person_id = avalon_messages.author_person_id
    WHERE avalon_messages.org_id = ${input.orgId} AND avalon_messages.chat_id = ${input.chatId}
      AND avalon_messages.seq < ${meta.joinedSeq}
      AND avalon_messages.author_kind = 'human' AND avalon_messages.kind = 'text'
      AND avalon_messages.status = 'posted' AND TRIM(avalon_messages.body) <> ''
      AND ${readableFrom(sql, input.orgId, sql`${minSeq}`)}
    ORDER BY avalon_messages.seq DESC LIMIT ${RECENT_SAMPLE_MAX}`;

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
  const whole = lines.join("\n");
  if (Buffer.byteLength(whole, "utf8") <= GROUP_DIGEST_MAX_BYTES) return whole;
  // An added agent's chat reads start at its join, so nothing can read the cut part back.
  const more =
    "\n(Cut short: the rest of this catch-up didn't fit. avalon_chat_read shows only messages since you joined, so ask in the chat for anything earlier you need.)";
  return `${clipUtf8(whole, GROUP_DIGEST_MAX_BYTES - Buffer.byteLength(more, "utf8"))}${more}`;
});
