import {
  KinMemberId,
  KinMessageId,
  type KinChatId,
  type KinChatMember,
  type KinMessage,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as Chat from "./KinChatRepository.ts";

/**
 * After a group's owner member leaves, the person in it longest takes the role, so someone in the
 * group can always stop its agents. A task's chat keeps its roles by the task; a group with no
 * person left has nobody to pass it to. Returns the new owner member and the line saying so.
 */
export const passGroupOwner = Effect.fn("KinGroups.passOwner")(
  function* (orgId: KinOrgId, chatId: KinChatId, at: string) {
    const sql = yield* SqlClient.SqlClient;
    const repo = yield* Chat.KinChatRepository;
    const [next] = yield* sql<{ memberId: string; name: string }>`
    SELECT m.member_id AS "memberId", p.display_name AS "name"
    FROM kin_chats c
    JOIN kin_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
    JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
    WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind <> 'direct'
      AND c.task_record_id IS NULL AND c.archived_at IS NULL
      AND m.principal_kind = 'person' AND m.left_at IS NULL AND p.removed_at IS NULL
      AND EXISTS (SELECT 1 FROM kin_chat_members gone WHERE gone.org_id = c.org_id
        AND gone.chat_id = c.chat_id AND gone.role = 'owner' AND gone.left_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM kin_chat_members held WHERE held.org_id = c.org_id
        AND held.chat_id = c.chat_id AND held.role = 'owner' AND held.left_at IS NULL)
    ORDER BY m.joined_at, m.member_id LIMIT 1`;
    if (next === undefined) return Option.none<{ member: KinChatMember; line: KinMessage }>();
    // The one who left becomes a member, so coming back never makes a second owner.
    yield* sql`UPDATE kin_chat_members SET role = 'member' WHERE org_id = ${orgId}
    AND chat_id = ${chatId} AND role = 'owner' AND left_at IS NOT NULL`;
    yield* sql`UPDATE kin_chat_members SET role = 'owner' WHERE org_id = ${orgId}
    AND member_id = ${next.memberId}`;
    const member = yield* repo.getMember({ orgId, memberId: KinMemberId.make(next.memberId) });
    const line = yield* repo.insertMessage({
      orgId,
      chatId,
      audience: "chat",
      messageId: KinMessageId.make(`kin-group-owner:${chatId}:${next.memberId}:${at}`),
      author: { _tag: "system" },
      kind: "text",
      body: `${next.name} now manages this group.`,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: at,
      editedAt: null,
    });
    return Option.map(member, (member) => ({ member, line }));
  },
  Effect.catchTags({
    SqlError: (cause) => Effect.fail(toPersistenceSqlError("KinGroups.passOwner")(cause)),
  }),
);
