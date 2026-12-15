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
import * as Option from "effect/Option";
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
import { KIN_SPACE_PRESETS } from "../presets.ts";
import { escape } from "./describe.ts";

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
 * A process's message to an owner-level person, posted by Kin as the Chief of staff in that
 * person's own private chat with it, outside any turn. The same `token` posts once and returns
 * that message.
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
      // Checked in the send's own transaction: this owner-level person's own unshared direct
      // chat with the live Chief (a co-owner's too), with nobody else in it, and the Chief's
      // live thread for that chat to post under.
      const [chat] = yield* sql<{
        chatId: string;
        threadId: string;
        domain: string;
        agentOwner: KinPersonId;
      }>`
        SELECT l.domain, c.chat_id AS "chatId", t.thread_id AS "threadId",
          a.owner_person_id AS "agentOwner"
        FROM kin_leads l
        JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
          AND a.role = 'lead' AND a.retired_at IS NULL
        JOIN kin_chats c ON c.org_id = l.org_id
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
          ownerPersonId: chat.agentOwner,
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
 * The workflows another owner can see that `personId` has on, read just before a change takes
 * their owner level (the K300 trigger then pauses them). A personal Space stays theirs alone.
 */
export const activeSharedWorkflows = Effect.fn("KinPrograms.activeSharedWorkflows")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; rev: number; space: string; name: string }>`
    SELECT p.process_id AS id, p.rev, p.space_id AS space, json_extract(v.body, '$.name') AS name
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id,process_id,version)
    WHERE p.org_id = ${orgId} AND p.person_id = ${personId} AND p.status = 'active'
    ORDER BY p.process_id`;
  return rows.filter(
    (row) => row.space.startsWith("team-") || Object.hasOwn(KIN_SPACE_PRESETS, row.space),
  );
});

/**
 * Tells each owner-level person still here, once, in their own chat with the Chief of staff,
 * that `flows` paused because their maker lost owner level. The chat is opened as the app opens
 * it; a line that still can't be posted is logged, not retried.
 */
export const tellOwnersOrphaned = Effect.fn("KinPrograms.tellOwnersOrphaned")(function* (
  orgId: KinOrgId,
  maker: { readonly personId: KinPersonId; readonly displayName: string },
  flows: ReadonlyArray<{ readonly id: string; readonly rev: number; readonly name: string }>,
) {
  if (!flows.length) return;
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* KinChatService;
  const chiefs = (yield* sql<{ agentId: KinAgentId; owner: KinPersonId; domain: string }>`
    SELECT a.agent_id AS "agentId", a.owner_person_id AS owner, l.domain
    FROM kin_agents a JOIN kin_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL AND a.paused_at IS NULL
    ORDER BY a.agent_id`).filter((row) => kinCharacterSeat(row.domain) === CHIEF_OF_STAFF_DOMAIN);
  const owners = yield* sql<{ personId: KinPersonId }>`SELECT o.person_id AS "personId"
    FROM kin_people o WHERE o.org_id = ${orgId} AND o.removed_at IS NULL
      AND o.person_id <> ${maker.personId} AND ${sql.literal(isOwnerLevelSql("o"))}
    ORDER BY o.person_id`;
  for (const { personId } of owners) {
    const chief = chiefs.find((row) => row.owner === personId) ?? chiefs[0];
    if (chief === undefined) return;
    yield* chats
      .createDirect({ _tag: "person", orgId, personId }, { orgId, agentId: chief.agentId })
      .pipe(Effect.ignore);
    for (const flow of flows)
      yield* sendPrivate({
        orgId,
        personId,
        agentId: chief.agentId,
        token: `orphaned:${flow.id}:${flow.rev}`,
        text: `“${escape(flow.name, "”")}” is paused: ${maker.displayName} is no longer an owner or co-owner, so it can’t run for them. You can remove it from its Space.`,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Kin couldn't tell an owner a workflow paused", { cause }),
        ),
      );
  }
});

/**
 * Tells a workflow's maker, once per pause, in their own chat with the Chief of staff, that
 * someone else paused it. Called after the pause commits; pausing one's own tells nobody.
 */
export const tellMakerPaused = Effect.fn("KinPrograms.tellMakerPaused")(
  function* (input: {
    readonly orgId: KinOrgId;
    readonly by: KinPersonId;
    readonly id: string;
    readonly space: string;
  }) {
    const chats = yield* Effect.serviceOption(KinChatService);
    if (Option.isNone(chats)) return;
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{
      maker: KinPersonId;
      agentId: KinAgentId;
      rev: number;
      name: string;
      by: string;
    }>`SELECT p.person_id AS maker, p.agent_id AS "agentId", p.rev,
      json_extract(v.body, '$.name') AS name, b.display_name AS by
    FROM kin_space_processes p JOIN kin_process_versions v USING(org_id,process_id,version)
    JOIN kin_people m ON m.org_id = p.org_id AND m.person_id = p.person_id AND m.removed_at IS NULL
    JOIN kin_people b ON b.org_id = p.org_id AND b.person_id = ${input.by}
    WHERE p.org_id = ${input.orgId} AND p.process_id = ${input.id} AND p.status = 'paused'
      AND p.person_id <> ${input.by}`;
    if (!row) return;
    yield* sendPrivate({
      orgId: input.orgId,
      personId: row.maker,
      agentId: row.agentId,
      token: `paused:${input.id}:${row.rev}`,
      text: `${row.by} paused “${escape(row.name, "”")}” on ${input.space}. You can turn it back on there.`,
    }).pipe(Effect.provideService(KinChatService, chats.value));
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin couldn't tell a maker their workflow paused", { cause }),
  ),
);
