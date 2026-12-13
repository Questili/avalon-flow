import {
  KIN_TEAM_ROOM_TEAM_ID,
  kinInvoiceChatRecordId,
  KinMemberId,
  KinPersonId,
  type KinChatId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { actorCanSeeChat } from "./memberAccess.ts";
import { linkableText } from "./messageLinks.ts";

export interface MentionCandidate {
  readonly memberId: KinMemberId;
  readonly name: string;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * Parses `@Name` mentions from `body` against `candidates`, matching longest names first at any
 * overlapping span (so `@Growth lead` never also matches `Growth`), case-insensitively, outside
 * code blocks, markdown links, and URLs. When multiple members share the exact matched name, every
 * matching member is named deterministically. Returns unique member IDs ordered by first appearance.
 */
export function parseMentions(
  body: string,
  candidates: ReadonlyArray<MentionCandidate>,
): ReadonlyArray<KinMemberId> {
  if (!body.includes("@") || candidates.length === 0) return [];
  const text = linkableText(body);
  const lower = text.toLowerCase();
  const byName = new Map<string, Array<KinMemberId>>();
  for (const candidate of candidates) {
    const key = candidate.name.trim().toLowerCase();
    if (key.length === 0) continue;
    const group = byName.get(key);
    if (group === undefined) {
      byName.set(key, [candidate.memberId]);
    } else if (!group.includes(candidate.memberId)) {
      group.push(candidate.memberId);
    }
  }
  const groups = [...byName.entries()].toSorted(
    ([a], [b]) => b.length - a.length || a.localeCompare(b),
  );
  const taken: Array<readonly [number, number]> = [];
  const matches: Array<{ readonly at: number; readonly memberIds: ReadonlyArray<KinMemberId> }> =
    [];
  for (const [name, memberIds] of groups) {
    const needle = `@${name}`;
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      const beforeOk = at === 0 || !WORD_CHAR.test(text[at - 1]!);
      const afterOk = end === text.length || !WORD_CHAR.test(text[end]!);
      if (!beforeOk || !afterOk) continue;
      if (!taken.every(([from, to]) => end <= from || at >= to)) continue;
      taken.push([at, end]);
      matches.push({ at, memberIds });
    }
  }
  matches.sort((a, b) => a.at - b.at);
  const ordered: Array<KinMemberId> = [];
  for (const match of matches) {
    for (const memberId of match.memberIds) {
      if (!ordered.includes(memberId)) ordered.push(memberId);
    }
  }
  return ordered;
}

/**
 * Reads active members (agents and people) of `chatId` and returns the member IDs named with `@`
 * in `body`, in order of appearance.
 */
export const mentionsInChat = Effect.fn("KinMentions.inChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  chatId: KinChatId,
  body: string,
) {
  if (!body.includes("@")) return [] as ReadonlyArray<KinMemberId>;
  const [linked] = yield* sql<{ teamId: string | null; taskRecordId: string | null }>`SELECT
      team_id AS "teamId", task_record_id AS "taskRecordId"
    FROM kin_chats WHERE org_id = ${orgId} AND chat_id = ${chatId} LIMIT 1`;
  // Only those who may see the chat itself can be named: in a task's chat its viewers (an agent
  // by whom it works for), in the Team room its owner-level people and any agent placed there.
  const recordChat =
    linked !== undefined &&
    (linked.taskRecordId !== null || kinInvoiceChatRecordId(linked.teamId) !== null);
  const teamRoom = linked?.teamId === KIN_TEAM_ROOM_TEAM_ID;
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
    FROM kin_chat_members m
    LEFT JOIN kin_agents a ON m.principal_kind = 'agent'
      AND a.org_id = m.org_id AND a.agent_id = m.agent_id
    LEFT JOIN kin_people p ON m.principal_kind = 'person'
      AND p.org_id = m.org_id AND p.person_id = m.person_id
    WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.left_at IS NULL
      AND ((m.principal_kind = 'agent' AND a.agent_id IS NOT NULL AND a.retired_at IS NULL)
        OR (m.principal_kind = 'person' AND p.person_id IS NOT NULL AND p.removed_at IS NULL))
    ORDER BY m.joined_at, CASE m.principal_kind WHEN 'agent' THEN 0 ELSE 1 END, m.member_id`;
  const candidates: Array<MentionCandidate> = [];
  for (const row of rows) {
    if (recordChat || (teamRoom && row.kind === "person")) {
      if (row.personId === null) continue;
      const canSee = yield* actorCanSeeChat(
        { _tag: "person", orgId, personId: KinPersonId.make(row.personId) },
        chatId,
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (!canSee) continue;
    }
    const memberId = KinMemberId.make(row.memberId);
    candidates.push({ memberId, name: row.name });
    if (
      row.handle !== null &&
      row.handle.trim().length > 0 &&
      row.handle.trim().toLowerCase() !== row.name.trim().toLowerCase()
    ) {
      candidates.push({ memberId, name: row.handle });
    }
  }
  return parseMentions(body, candidates);
});
