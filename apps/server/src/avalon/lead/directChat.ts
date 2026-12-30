import {
  AvalonChatId,
  type AvalonAgentId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { directKey } from "./LeadAccess.ts";
import * as Reach from "./Reach.ts";

/** Their direct chat with `agentId`, opened by the usual path, while they may message it now. */
export const directChat = Effect.fn("AvalonPulse.directChat")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  agentId: AvalonAgentId,
  chats: Option.Option<AvalonChatService["Service"]>,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* Reach.reaches(orgId, Reach.person(personId), Reach.agent(agentId))))
    return undefined;
  const [found] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId" FROM avalon_chats c
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
      AND c.direct_key = ${directKey(personId, agentId)}
    ORDER BY c.chat_id LIMIT 1`;
  if (found !== undefined) return AvalonChatId.make(found.chatId);
  if (Option.isNone(chats)) return undefined;
  const made = yield* chats.value
    .createDirect({ _tag: "person", orgId, personId }, { orgId, agentId })
    .pipe(Effect.option);
  return Option.isSome(made) ? made.value.chatId : undefined;
});
