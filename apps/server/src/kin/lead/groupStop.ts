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
import { stopStarter } from "../reply/replyLane.ts";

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

/** Whether this person may stop agents in this chat; a direct chat leaves it to who started the turn. */
export const mayStopInChat = Effect.fn("KinGroupStop.mayStopInChat")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ kind: string; allowed: number }>`SELECT c.kind AS kind,
      ${allowedSql(sql, personId)} AS allowed
    FROM kin_chats c WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} ORDER BY c.chat_id`;
  if (row === undefined || row.kind === "direct") return "direct" as const;
  return row.allowed === 1 ? ("allowed" as const) : ("refused" as const);
});

/** The same rule for a wake-up: refused when any group chat it works for refuses this person. */
const mayStopWakeupInGroups = Effect.fn("KinGroupStop.mayStopWakeupInGroups")(function* (
  orgId: KinOrgId,
  wakeupId: KinWakeupId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ allowed: number }>`SELECT ${allowedSql(sql, personId)} AS allowed
    FROM kin_chats c
    WHERE c.org_id = ${orgId} AND c.kind <> 'direct' AND c.chat_id IN (
      SELECT json_extract(e.json, '$.chatId') FROM kin_events e
      WHERE e.org_id = ${orgId} AND (e.wakeup_id = ${wakeupId} OR e.event_id IN (
        SELECT j.value FROM kin_wakeups w, json_each(w.event_ids) j
        WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId})))
    ORDER BY c.chat_id`;
  if (rows.length === 0) return "direct" as const;
  return rows.every((row) => row.allowed === 1) ? ("allowed" as const) : ("refused" as const);
});

/**
 * Whether this person may stop this wake-up: the group rule where it works for a group, else an
 * owner or co-owner, or the person whose message started it.
 */
export const mayStopWakeup = Effect.fn("KinGroupStop.mayStopWakeup")(function* (
  orgId: KinOrgId,
  wakeupId: KinWakeupId,
  personId: KinPersonId,
  ownerLevel: boolean,
) {
  const group = yield* mayStopWakeupInGroups(orgId, wakeupId, personId);
  if (group !== "direct") return group;
  if (ownerLevel) return "allowed" as const;
  const starter = yield* stopStarter(orgId, wakeupId);
  return starter?.personId === personId ? ("allowed" as const) : ("not_theirs" as const);
});
