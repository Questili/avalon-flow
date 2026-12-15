import {
  KIN_COMPUTER_NOTICE_PREFIXES,
  type KinComputerNotice,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { personReads } from "../chat/sharing.ts";
import { holds } from "../people/handoverRows.ts";

export const computerNotice = (
  sql: SqlClient.SqlClient,
  alias: "kin_messages" | "tail" = "kin_messages",
) => {
  const id = sql.literal(`${alias}.message_id`);
  return sql`(${sql.literal(`${alias}.author_kind`)} = 'system' AND (
    ${sql.literal(`${alias}.chat_id`)} GLOB 'kin-notices:*' OR
    ${sql.or(KIN_COMPUTER_NOTICE_PREFIXES.map((prefix) => sql`${id} GLOB ${prefix + "*"}`))}
  ))`;
};

/** Owner access to the computer does not grant access to another person's private events. */
export const recentComputerNotices = Effect.fn("KinHostCare.recentComputerNotices")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* holds(orgId, personId, "company"))) return [];
  const rows = yield* sql<Omit<KinComputerNotice, "waiting"> & { waiting: number }>`
    SELECT message_id AS "messageId", created_at AS "createdAt", body,
      EXISTS (SELECT 1 FROM kin_waiting w WHERE w.org_id = kin_messages.org_id
        AND w.message_id = kin_messages.message_id AND w.person_id = ${personId}
        AND w.resolved_at IS NULL) AS waiting
    FROM kin_messages WHERE org_id = ${orgId} AND status = 'posted'
      AND withdrawn_json IS NULL AND ${computerNotice(sql)} AND ${personReads(sql, personId)}
      AND EXISTS (SELECT 1 FROM kin_chats c WHERE c.org_id = kin_messages.org_id
        AND c.chat_id = kin_messages.chat_id AND c.archived_at IS NULL)
    ORDER BY created_at DESC, message_id DESC LIMIT 30`;
  return rows.map((row) => ({ ...row, waiting: row.waiting === 1 }));
});
