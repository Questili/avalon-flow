import {
  avalonInvoiceChatRecordId,
  AvalonMemberId,
  AvalonPersonId,
  type AvalonChatId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { avalonMentionsIn, type AvalonMentionName } from "@t3tools/shared/avalonMentions";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { actorCanSeeChat } from "./memberAccess.ts";

export type MentionCandidate = AvalonMentionName<AvalonMemberId>;

/** The members `body` names with `@`, each once, in the order they are named. */
export const parseMentions = (
  body: string,
  candidates: ReadonlyArray<MentionCandidate>,
  writer?: AvalonMemberId,
): ReadonlyArray<AvalonMemberId> => [
  ...new Set(avalonMentionsIn(body, candidates, writer).spans.flatMap((span) => span.memberIds)),
];

/**
 * Reads active members (agents and people) of `chatId` and returns the member IDs named with `@`
 * in `body`, in order of appearance.
 */
export const mentionsInChat = Effect.fn("AvalonMentions.inChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  body: string,
  writer: AvalonMemberId,
) {
  if (!body.includes("@")) return [] as ReadonlyArray<AvalonMemberId>;
  const [linked] = yield* sql<{ teamId: string | null; taskRecordId: string | null }>`SELECT
      team_id AS "teamId", task_record_id AS "taskRecordId"
    FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId} LIMIT 1`;
  // Only those who may see the chat itself can be named: in a task's chat its viewers (an agent
  // by whom it works for).
  const recordChat =
    linked !== undefined &&
    (linked.taskRecordId !== null || avalonInvoiceChatRecordId(linked.teamId) !== null);
  const rows = yield* sql<{
    memberId: string;
    kind: "person" | "agent";
    name: string;
    handle: string | null;
    personId: string | null;
  }>`SELECT m.member_id AS "memberId", m.principal_kind AS kind,
      CASE m.principal_kind
        WHEN 'agent' THEN a.display_name
        ELSE p.display_name
      END AS name,
      CASE m.principal_kind
        WHEN 'person' THEN p.handle
        ELSE NULL
      END AS handle,
      COALESCE(m.person_id, a.owner_person_id) AS "personId"
    FROM avalon_chat_members m
    LEFT JOIN avalon_agents a ON m.principal_kind = 'agent'
      AND a.org_id = m.org_id AND a.agent_id = m.agent_id
    LEFT JOIN avalon_people p ON m.principal_kind = 'person'
      AND p.org_id = m.org_id AND p.person_id = m.person_id
    WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.left_at IS NULL
      AND ((m.principal_kind = 'agent' AND a.agent_id IS NOT NULL AND a.retired_at IS NULL)
        OR (m.principal_kind = 'person' AND p.person_id IS NOT NULL AND p.removed_at IS NULL))
    ORDER BY m.joined_at, CASE m.principal_kind WHEN 'agent' THEN 0 ELSE 1 END, m.member_id`;
  const candidates: Array<MentionCandidate> = [];
  for (const row of rows) {
    if (recordChat) {
      if (row.personId === null) continue;
      const canSee = yield* actorCanSeeChat(
        { _tag: "person", orgId, personId: AvalonPersonId.make(row.personId) },
        chatId,
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (!canSee) continue;
    }
    const memberId = AvalonMemberId.make(row.memberId);
    candidates.push({ memberId, name: row.name });
    if (
      row.handle !== null &&
      row.handle.trim().length > 0 &&
      row.handle.trim().toLowerCase() !== row.name.trim().toLowerCase()
    ) {
      candidates.push({ memberId, name: row.handle });
    }
  }
  return parseMentions(body, candidates, writer);
});
