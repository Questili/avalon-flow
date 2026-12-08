import {
  KinChatError,
  type KinChatId,
  type KinOrgId,
  type KinPersonId,
  type KinWakeupId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { isOwnerLevelSql } from "../people/KinAccess.ts";

export const GROUP_STOP_REFUSAL = "Only the owner or this group's creator can stop agents here.";

export const groupStopRefused = new KinChatError({
  reason: "not_allowed",
  message: GROUP_STOP_REFUSAL,
});

/**
 * Who may stop agents in a group: an owner or co-owner, and the group's creator (its one `owner`
 * member) while no owner or co-owner is in it. Nobody else, even for a turn they started.
 */
const allowedSql = (sql: SqlClient.SqlClient, personId: KinPersonId) => sql`CASE
    WHEN EXISTS (SELECT 1 FROM kin_people sp WHERE sp.org_id = c.org_id
      AND sp.person_id = ${personId} AND sp.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("sp"))}) THEN 1
    WHEN EXISTS (SELECT 1 FROM kin_chat_members creator WHERE creator.org_id = c.org_id
        AND creator.chat_id = c.chat_id AND creator.principal_kind = 'person'
        AND creator.person_id = ${personId} AND creator.role = 'owner' AND creator.left_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM kin_chat_members om JOIN kin_people op
        ON op.org_id = om.org_id AND op.person_id = om.person_id AND op.removed_at IS NULL
        WHERE om.org_id = c.org_id AND om.chat_id = c.chat_id AND om.principal_kind = 'person'
          AND om.left_at IS NULL AND ${sql.literal(isOwnerLevelSql("op"))}) THEN 1
    ELSE 0 END`;

/**
 * The one rule every way a person stops working agents asks first. `refused`: a group they may not
 * stop agents in. `allowed`: all of it. `own_turns`: outside groups, only what they started, which
 * the caller checks (the turn's starter, or whom the stalled-run card asked).
 */
export const kinStopRule = Effect.fn("KinStopRule.decide")(function* (input: {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly target: { readonly chatId: KinChatId } | { readonly wakeupId: KinWakeupId };
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, personId, target } = input;
  // A wake-up may batch events from several chats; any group among them decides.
  const groups = yield* sql<{ allowed: number }>`SELECT ${allowedSql(sql, personId)} AS allowed
    FROM kin_chats c
    WHERE c.org_id = ${orgId} AND c.kind <> 'direct' AND c.chat_id IN ${
      "chatId" in target
        ? sql`(${target.chatId})`
        : sql`(SELECT json_extract(e.json, '$.chatId') FROM kin_events e
          WHERE e.org_id = ${orgId} AND (e.wakeup_id = ${target.wakeupId} OR e.event_id IN (
            SELECT j.value FROM kin_wakeups w, json_each(w.event_ids) j
            WHERE w.org_id = ${orgId} AND w.wakeup_id = ${target.wakeupId})))`
    }
    ORDER BY c.chat_id`;
  if (groups.length > 0)
    return groups.every((row) => row.allowed === 1) ? ("allowed" as const) : ("refused" as const);
  const [owner] = yield* sql`SELECT 1 FROM kin_people p WHERE p.org_id = ${orgId}
    AND p.person_id = ${personId} AND p.removed_at IS NULL
    AND ${sql.literal(isOwnerLevelSql("p"))} ORDER BY p.person_id`;
  return owner === undefined ? ("own_turns" as const) : ("allowed" as const);
});
