import { sha256Hex } from "../shortHash.ts";
import {
  AvalonPersonId,
  type AvalonAgentId,
  type AvalonOrgId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { takenPrivateSql } from "../chat/keySent.ts";
import { linkAccessStamp } from "../chat/messageLinks.ts";
import { historyFloor, visibleToPeople } from "../chat/sharing.ts";
import { accessSql } from "../people/AvalonAccess.ts";
import { shellsFor } from "../shell/listSections.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";

const sessionDigest = (data: unknown) => sha256Hex(JSON.stringify(data));

export const sessionAudience = Effect.fn("AvalonSessionAudience.read")(
  function* (orgId: AvalonOrgId, chatId: string) {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [chat] = yield* sql`SELECT kind, team_id, direct_key, task_record_id, shared_from_seq,
    cleared_seq, cleared_change_seq, ${historyFloor(sql, orgId, chatId)} AS floor
    FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId} AND archived_at IS NULL`;
        if (chat === undefined) return null;
        // Count people only: adding or removing an agent never changes who reads the chat.
        const members = yield* sql<{ person: string | null; access: string | null }>`
    SELECT m.member_id, m.person_id AS person, m.role, m.joined_at,
      m.joined_seq, CASE WHEN p.person_id IS NULL THEN NULL ELSE ${sql.literal(accessSql("p"))} END AS access,
      p.removed_at, p.sees_clients, p.sees_money
    FROM avalon_chat_members m LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
    WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.left_at IS NULL
      AND m.principal_kind = 'person'
    ORDER BY m.member_id`;
        const people = members.flatMap(({ person, access }) =>
          person === null ? [] : [{ person, access }],
        );
        if (people.length === 0 || people.some(({ access }) => access === null)) return null;
        // Every member's list sections in one read, not one round of reads per member.
        const shells = yield* shellsFor(
          orgId,
          people.map(({ person, access }) =>
            access === "owner" || access === "co_owner"
              ? AVALON_OWNER_LEVEL
              : viewerOfPeople([AvalonPersonId.make(person)]),
          ),
        );
        const policy = yield* Effect.forEach(people, ({ person }, index) =>
          linkAccessStamp(orgId, AvalonPersonId.make(person)).pipe(
            Effect.map((stamp) => [stamp, shells[index]!.sections.map(({ id, on }) => [id, on])]),
          ),
        );
        return sessionDigest([chat, members, policy]);
      }),
    );
  },
  Effect.orElseSucceed(() => null),
);

export const singleChatWake = Effect.fn("AvalonSessionAudience.singleChatWake")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId; readonly wakeupId: string },
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [scope] = yield* sql<{ total: number; allowed: number }>`
    SELECT COUNT(*) AS total, SUM(CASE WHEN e.tag IN ('chat.message','widget.action','chat.reaction')
      AND json_extract(e.json, '$.chatId') = ${chatId}
      AND json_extract(e.json, '$.origin.chatId') IS NULL
      AND json_extract(e.json, '$.provenance._tag') = 'human'
      AND EXISTS (SELECT 1 FROM avalon_chat_members member
        WHERE member.org_id = e.org_id AND member.chat_id = ${chatId}
          AND member.principal_kind = 'person' AND member.left_at IS NULL
          AND member.person_id = json_extract(e.json, '$.provenance.personId')
          AND member.member_id = json_extract(e.json, '$.provenance.memberId'))
      AND m.chat_id = ${chatId} AND m.origin_json IS NULL AND m.relay_json IS NULL
      AND m.discussion_id IS NULL AND m.status = 'posted'
      AND NOT ${sql.literal(takenPrivateSql("m"))} AND ${visibleToPeople(sql, "m")}
      AND (e.tag = 'chat.reaction' OR (m.author_kind = 'human'
        AND m.author_person_id = json_extract(e.json, '$.provenance.personId')))
      THEN 1 ELSE 0 END) AS allowed
    FROM avalon_events e LEFT JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}`;
  return scope !== undefined && scope.total > 0 && scope.total === scope.allowed;
});

export const confinedTranscriptProven = Effect.fn("AvalonSessionAudience.transcriptProven")(
  function* (turn: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: string;
    readonly threadId: string;
    readonly chatId: string;
    readonly chatChangeSeq: number;
  }) {
    const sql = yield* SqlClient.SqlClient;
    // The fresh composer proves chat/briefing reach; arbitrary tool data can have separate revocable ACLs.
    const [work] = yield* sql`SELECT 1 FROM avalon_wakeups w
    JOIN orchestration_v2_projection_turn_items i ON i.thread_id = w.thread_id AND i.run_id = w.run_id
    WHERE w.org_id = ${turn.orgId} AND w.agent_id = ${turn.agentId} AND w.wakeup_id = ${turn.wakeupId}
      AND w.thread_id = ${turn.threadId} AND i.provider_turn_id IS NOT NULL
      AND (i.type IN ('command_execution','file_change','web_search')
        OR (i.type = 'dynamic_tool' AND COALESCE(json_extract(i.payload_json, '$.toolName'), '') <> 'ToolSearch'))
    LIMIT 1`;
    if (work !== undefined) return false;
    const [attached] = yield* sql`SELECT 1 FROM avalon_wakeups w
      JOIN orchestration_v2_projection_runs r ON r.thread_id = w.thread_id AND r.run_id = w.run_id
      JOIN orchestration_v2_projection_messages m ON m.thread_id = r.thread_id
        AND m.message_id = json_extract(r.payload_json, '$.userMessageId')
      WHERE w.org_id = ${turn.orgId} AND w.agent_id = ${turn.agentId}
        AND w.wakeup_id = ${turn.wakeupId} AND w.thread_id = ${turn.threadId}
        AND json_array_length(m.payload_json, '$.attachments') > 0 LIMIT 1`;
    if (attached !== undefined) return false;
    const [changed] = yield* sql`SELECT 1 FROM avalon_messages m
      WHERE m.org_id = ${turn.orgId} AND m.chat_id = ${turn.chatId}
        AND ((m.change_seq > ${turn.chatChangeSeq}
          AND (m.edited_at IS NOT NULL OR m.withdrawn_json IS NOT NULL))
          OR ((json_array_length(m.attachments_json) > 0 OR json_array_length(m.refs_json) > 0)
            AND EXISTS (SELECT 1 FROM avalon_events e
              WHERE e.org_id = m.org_id AND e.agent_id = ${turn.agentId}
                AND e.wakeup_id = ${turn.wakeupId} AND e.tag IN ('chat.message','widget.action')
                AND json_extract(e.json, '$.messageId') = m.message_id)))
      LIMIT 1`;
    return changed === undefined;
  },
);

export const OWNER_CHAT_THREAD_PREFIX = `${STORED_ID.prefix}owner-chat:`;
export const OWNER_FORK_THREAD_PREFIX = `${STORED_ID.prefix}owner-fork:`;
export const MIXED_WAKE_THREAD_PREFIX = `${STORED_ID.prefix}mixed-wake:`;

type Wake = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};

/** The owner is an active reader, and no other person can read the chat. */
export const ownerSessionAudience = Effect.fn("AvalonSessionAudience.ownerChat")(function* (
  turn: Pick<Wake, "orgId" | "agentId">,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [chat] = yield* sql<{ owner: string; direct: number }>`
      SELECT a.owner_person_id AS owner, (l.owner_chat_id = c.chat_id) AS direct
      FROM avalon_chats c JOIN avalon_leads l ON l.org_id = c.org_id AND l.agent_id = ${turn.agentId}
      JOIN avalon_agents a USING (org_id, agent_id)
      WHERE c.org_id = ${turn.orgId} AND c.chat_id = ${chatId} AND c.archived_at IS NULL
        AND a.retired_at IS NULL
        AND EXISTS (SELECT 1 FROM avalon_chat_members m JOIN avalon_people p USING (org_id, person_id)
          WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
            AND m.principal_kind = 'person' AND m.person_id = a.owner_person_id AND p.removed_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM avalon_chat_members m
          WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
            AND m.principal_kind = 'person' AND m.person_id IS NOT a.owner_person_id)
      LIMIT 1`;
      if (chat === undefined) return undefined;
      const direct = chat.direct === 1;
      const audience = direct ? null : yield* sessionAudience(turn.orgId, chatId);
      return direct || audience !== null ? { owner: chat.owner, direct, audience } : undefined;
    }),
  );
});

/** A missing event lane is not proof of origin: only known owner-side triggers default to direct. */
export const ownerSessionWake = Effect.fn("AvalonSessionAudience.ownerWake")(function* (
  turn: Wake,
  chatId: string,
  scope: { readonly owner: string; readonly direct: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  const [scopeProof] = yield* sql<{ total: number; allowed: number }>`
    SELECT COUNT(*) AS total, SUM(CASE
      WHEN json_extract(e.json, '$.chatId') IS NOT NULL AND json_extract(e.json, '$.chatId') <> ${chatId} THEN 0
      WHEN json_extract(e.json, '$.origin.chatId') IS NOT NULL AND json_extract(e.json, '$.origin.chatId') <> ${chatId} THEN 0
      WHEN json_extract(e.json, '$.origin.personId') IS NOT NULL AND json_extract(e.json, '$.origin.personId') <> ${scope.owner} THEN 0
      WHEN EXISTS (SELECT 1 FROM json_each(e.json, '$.askedIn') src LEFT JOIN avalon_wakeups parent
        ON parent.org_id = e.org_id AND parent.wakeup_id = src.value
        LEFT JOIN avalon_agent_threads t ON t.org_id = parent.org_id AND t.thread_id = parent.thread_id
        WHERE t.chat_id IS NOT ${chatId} OR t.agent_id IS NOT e.agent_id
          OR substr(t.thread_id, 1, ${OWNER_CHAT_THREAD_PREFIX.length}) IS NOT ${OWNER_CHAT_THREAD_PREFIX}) THEN 0
      WHEN e.tag IN ('chat.message', 'widget.action', 'chat.reaction') THEN CASE WHEN
        json_extract(e.json, '$.chatId') = ${chatId} AND json_type(e.json, '$.origin') IS NULL
        AND m.chat_id = ${chatId} AND m.status = 'posted' AND m.origin_json IS NULL AND m.relay_json IS NULL
        AND NOT ${sql.literal(takenPrivateSql("m"))} AND ${visibleToPeople(sql, "m")}
        AND m.discussion_id IS NULL
        AND json_extract(e.json, '$.provenance._tag') = 'human'
        AND json_extract(e.json, '$.provenance.personId') = ${scope.owner}
        AND EXISTS (SELECT 1 FROM avalon_chat_members member
          WHERE member.org_id = e.org_id AND member.chat_id = ${chatId}
            AND member.principal_kind = 'person' AND member.left_at IS NULL
            AND member.person_id = ${scope.owner}
            AND member.member_id = json_extract(e.json, '$.provenance.memberId'))
        AND (e.tag = 'chat.reaction' OR (m.author_kind = 'human' AND m.author_person_id = ${scope.owner}))
        THEN 1 ELSE 0 END
      WHEN e.tag = 'task.finished' AND EXISTS (SELECT 1 FROM avalon_agent_threads t
        WHERE t.org_id = e.org_id AND t.agent_id = e.agent_id AND t.chat_id = ${chatId}
          AND t.ended_at IS NULL AND t.thread_id = json_extract(e.json, '$.threadId')
          AND substr(t.thread_id, 1, ${OWNER_CHAT_THREAD_PREFIX.length}) = ${OWNER_CHAT_THREAD_PREFIX}) THEN 1
      WHEN (${scope.direct} OR json_extract(e.json, '$.chatId') = ${chatId})
        AND ((json_extract(e.json, '$.provenance._tag') = 'system' AND
          (e.tag IN ('pulse', 'routine', 'watchdog', 'action.resolved')
            OR (e.tag = 'deferral.due' AND json_type(e.json, '$.subject.answered') IS NULL)
            OR (e.tag = 'github' AND COALESCE(json_extract(e.json, '$.askedBy'), ${scope.owner}) = ${scope.owner})))
          OR (e.tag = 'record.changed' AND json_extract(e.json, '$.provenance._tag') = 'human'
            AND json_extract(e.json, '$.provenance.personId') = ${scope.owner})) THEN 1
      ELSE 0 END) AS allowed
    FROM avalon_events e LEFT JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}`;
  return (
    scopeProof !== undefined && scopeProof.total > 0 && scopeProof.total === scopeProof.allowed
  );
});
