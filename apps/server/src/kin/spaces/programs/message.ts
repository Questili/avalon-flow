import {
  kinCharacterSeat,
  KinChatError,
  KinChatId,
  type KinAgentId,
  type KinOrgId,
  type KinPersonId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../../persistence/Errors.ts";
import { storedClientId } from "../../chat/KinChatRepository.ts";
import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { chatSharedSql } from "../../chat/sharing.ts";
import { directKey } from "../../lead/LeadAccess.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "../../lead/orgLeads.ts";
import { turnThreadSql } from "../../lead/turnThread.ts";
import { isOwnerLevelSql, ownerLevelSql } from "../../people/KinAccess.ts";
import { sha256Hex } from "../../shortHash.ts";

const notPrivate = new KinChatError({
  reason: "not_allowed",
  message: "Nothing was sent: that chat is no longer private to its owner and their Chief.",
});
const keyTaken = new KinChatError({
  reason: "not_allowed",
  message: "Nothing was sent: that retry key is already used by another message.",
});

/** A run step's key: hashed so no token length or byte reaches the chat's retry column. */
const retryKey = (token: string) => `kin-program:${sha256Hex(token)}`;

/**
 * A process's message to whoever started it, posted by Kin as their Chief of staff in their own
 * private chat with it, outside any turn. The same `token` posts once and returns that message.
 */
export const sendPrivate = Effect.fn("KinPrograms.sendPrivate")(function* (input: {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly agentId: KinAgentId;
  readonly token: string;
  readonly text: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* KinChatService;
  const { orgId, personId, agentId } = input;
  const clientMessageId = retryKey(input.token);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // An earlier try already posted: its row stands even if the chat changed since.
      const [earlier] = yield* sql<{ messageId: string; postingWakeupId: string | null }>`
        SELECT m.message_id AS "messageId", m.posting_wakeup_id AS "postingWakeupId"
        FROM kin_messages m
        JOIN kin_chat_members am ON am.org_id = m.org_id AND am.member_id = m.author_member_id
          AND am.principal_kind = 'agent' AND am.agent_id = ${agentId}
        JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          AND c.kind = 'direct' AND c.direct_key = ${directKey(personId, agentId)}
        WHERE m.org_id = ${orgId} AND m.author_kind = 'agent'
          AND m.client_message_id = ${storedClientId("send", clientMessageId)}
        ORDER BY m.seq LIMIT 1`.pipe(
        Effect.mapError(toPersistenceSqlError("KinPrograms.sendPrivate")),
      );
      if (earlier !== undefined) {
        // A turn's own post under this key is the agent's words, never the process's.
        if (earlier.postingWakeupId !== null) return yield* keyTaken;
        return earlier.messageId;
      }
      // Checked in the send's own transaction: the owner's unshared direct chat with their
      // live Chief, with nobody else in it, and the Chief's live thread to post under.
      const [chat] = yield* sql<{ chatId: string; threadId: string; domain: string }>`
        SELECT l.domain, c.chat_id AS "chatId", t.thread_id AS "threadId"
        FROM kin_leads l
        JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
          AND a.role = 'lead' AND a.retired_at IS NULL AND a.owner_person_id = ${personId}
        JOIN kin_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
          AND c.kind = 'direct' AND c.archived_at IS NULL
          AND c.direct_key = ${directKey(personId, agentId)}
          AND NOT ${sql.literal(chatSharedSql("c"))}
        JOIN kin_chat_members p ON p.org_id = c.org_id AND p.chat_id = c.chat_id
          AND p.principal_kind = 'person' AND p.person_id = ${personId} AND p.left_at IS NULL
        JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'agent' AND m.agent_id = ${agentId} AND m.left_at IS NULL
        JOIN kin_agent_threads t ON t.org_id = l.org_id AND t.agent_id = l.agent_id
          AND t.ended_at IS NULL AND t.thread_id = ${turnThreadSql(sql, "l", sql`c.chat_id`)}
        WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}
          AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
          AND NOT EXISTS (SELECT 1 FROM kin_chat_members o
            WHERE o.org_id = c.org_id AND o.chat_id = c.chat_id AND o.left_at IS NULL
              AND o.member_id NOT IN (p.member_id, m.member_id))
        LIMIT 1`.pipe(Effect.mapError(toPersistenceSqlError("KinPrograms.sendPrivate")));
      if (!chat || kinCharacterSeat(chat.domain) !== CHIEF_OF_STAFF_DOMAIN)
        return yield* notPrivate;
      // Kin posts for the Chief (`hostPosted`), to the one person in the chat (`forChat`): the
      // chat service still checks membership, the pair, the hourly notice limit and the words.
      const sent = yield* chats.send(
        {
          _tag: "agent",
          hostPosted: true,
          orgId,
          agentId,
          ownerPersonId: personId,
          threadId: ThreadId.make(chat.threadId),
        },
        {
          chatId: KinChatId.make(chat.chatId),
          clientMessageId,
          body: input.text,
          intent: "evidence",
          forChat: true,
        },
      );
      return sent.messageId;
    }),
  );
});

/**
 * Someone's owner level was just taken, and with it the rights their workflows ran with (the
 * K300 trigger pauses them). Each owner-level person still here is told, once per workflow.
 */
export const tellOwnersOrphaned = Effect.fn("KinPrograms.tellOwnersOrphaned")(function* (
  orgId: KinOrgId,
  maker: { readonly personId: KinPersonId; readonly displayName: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const made = yield* sql<{ id: string; rev: number; name: string }>`
    SELECT p.process_id AS id, p.rev, json_extract(v.body, '$.name') AS name
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id,process_id,version)
    WHERE p.org_id = ${orgId} AND p.person_id = ${maker.personId} AND p.status = 'paused'
    ORDER BY p.process_id`;
  if (!made.length) return;
  const chiefs = yield* sql<{ personId: KinPersonId; agentId: KinAgentId; domain: string }>`
    SELECT a.owner_person_id AS "personId", a.agent_id AS "agentId", l.domain
    FROM kin_agents a JOIN kin_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    JOIN kin_people o ON o.org_id = a.org_id AND o.person_id = a.owner_person_id
    WHERE a.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
      AND o.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("o"))}
    ORDER BY a.owner_person_id, a.agent_id`;
  for (const flow of made)
    for (const chief of chiefs) {
      if (kinCharacterSeat(chief.domain) !== CHIEF_OF_STAFF_DOMAIN) continue;
      // The change stands even if someone's Chief chat can't take the line.
      yield* sendPrivate({
        orgId,
        personId: chief.personId,
        agentId: chief.agentId,
        token: `orphaned:${flow.id}:${flow.rev}`,
        text: `“${flow.name}” is paused: ${maker.displayName} is no longer an owner or co-owner, so it can’t run for them. You can remove it from its Space.`,
      }).pipe(Effect.ignore);
    }
});
