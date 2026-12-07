import {
  KIN_TEAM_ROOM_TEAM_ID,
  KinPersonId,
  type KinChatId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { personSeesRecord } from "../work/recordComments.ts";
import type { PersonIdentity } from "./KinIdentity.ts";

/** A membership row alone never lets a teammate read the Team room or a task chat they lost sight of. */
export const roomReadable = Effect.fn("KinChatMembers.roomReadable")(function* (
  identity: PersonIdentity,
  chat: { readonly chatId?: KinChatId; readonly teamId: string | null },
) {
  if (chat.teamId === KIN_TEAM_ROOM_TEAM_ID)
    return yield* ownerLevel(identity.orgId, identity.personId);
  if (chat.chatId !== undefined) {
    const sql = yield* SqlClient.SqlClient;
    const [linked] = yield* sql<{
      taskRecordId: string | null;
    }>`SELECT task_record_id AS "taskRecordId"
      FROM kin_chats WHERE org_id = ${identity.orgId} AND chat_id = ${chat.chatId} LIMIT 1`.pipe(
      Effect.mapError(toPersistenceSqlError("KinChatMembers.roomReadable")),
    );
    if (linked?.taskRecordId != null) {
      if (yield* ownerLevel(identity.orgId, identity.personId)) return true;
      return yield* personSeesRecord(identity.orgId, identity.personId, linked.taskRecordId).pipe(
        Effect.mapError(toPersistenceSqlError("KinChatMembers.roomReadable")),
      );
    }
  }
  return true;
});

export const teammatesIn = Effect.fn("KinChatMembers.teammatesIn")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id`;
  const out: Array<KinPersonId> = [];
  for (const row of rows) {
    const person = KinPersonId.make(row.personId);
    if (!(yield* ownerLevel(orgId, person))) out.push(person);
  }
  return out;
});
