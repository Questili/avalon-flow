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
import { teamVisible } from "../work/teamView.ts";

export const GROUP_STOP_REFUSAL =
  "Only an owner here or whoever manages this group can stop agents.";

export const groupStopRefused = new KinChatError({
  reason: "not_allowed",
  message: GROUP_STOP_REFUSAL,
});

/**
 * Who may stop agents in a group, among its members only: an owner or co-owner in it; with none
 * in it, the group's own owner member (its creator, or whom the role passed to), or a task chat's
 * holder. Other members are refused; anyone not in it is not told the group exists.
 */
const decideSql = (sql: SqlClient.SqlClient, personId: KinPersonId) => sql`CASE
    WHEN NOT EXISTS (SELECT 1 FROM kin_chat_members me WHERE me.org_id = c.org_id
      AND me.chat_id = c.chat_id AND me.principal_kind = 'person'
      AND me.person_id = ${personId} AND me.left_at IS NULL) THEN 'hidden'
    WHEN EXISTS (SELECT 1 FROM kin_people sp WHERE sp.org_id = c.org_id
      AND sp.person_id = ${personId} AND sp.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("sp"))}) THEN 'allowed'
    WHEN EXISTS (SELECT 1 FROM kin_chat_members om JOIN kin_people op
        ON op.org_id = om.org_id AND op.person_id = om.person_id AND op.removed_at IS NULL
        WHERE om.org_id = c.org_id AND om.chat_id = c.chat_id AND om.principal_kind = 'person'
          AND om.left_at IS NULL AND ${sql.literal(isOwnerLevelSql("op"))}) THEN 'refused'
    WHEN c.task_record_id IS NOT NULL THEN CASE WHEN EXISTS (SELECT 1 FROM kin_records r
        WHERE r.org_id = c.org_id AND r.record_id = c.task_record_id
          AND r.owner_kind = 'person' AND r.owner_id = ${personId}) THEN 'allowed' ELSE 'refused' END
    WHEN EXISTS (SELECT 1 FROM kin_chat_members gm WHERE gm.org_id = c.org_id
        AND gm.chat_id = c.chat_id AND gm.principal_kind = 'person'
        AND gm.person_id = ${personId} AND gm.role = 'owner' AND gm.left_at IS NULL) THEN 'allowed'
    ELSE 'refused' END`;

export type KinStopDecision = "allowed" | "refused" | "hidden" | "own_turns";

/**
 * The one rule every way a person stops working agents asks first. `allowed`: all of it.
 * `refused`: a group member who may not. `hidden`: not in the chat, answered like a missing run.
 * `own_turns`: outside groups, only what they started, which the caller checks.
 */
export const kinStopRule = Effect.fn("KinStopRule.decide")(function* (input: {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly target: { readonly chatId: KinChatId } | { readonly wakeupId: KinWakeupId };
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, personId, target } = input;
  // A wake-up may batch events from several chats; any group among them decides.
  const groups = yield* sql<{
    decision: "allowed" | "refused" | "hidden";
    taskRecordId: string | null;
  }>`SELECT ${decideSql(sql, personId)} AS decision, c.task_record_id AS "taskRecordId"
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
  const [owner] = yield* sql`SELECT 1 FROM kin_people p WHERE p.org_id = ${orgId}
    AND p.person_id = ${personId} AND p.removed_at IS NULL
    AND ${sql.literal(isOwnerLevelSql("p"))} ORDER BY p.person_id`;
  // A task chat's membership grants no sight of its own: someone who can't see the task is outside.
  const tasks = groups.flatMap((row) =>
    row.decision !== "hidden" && row.taskRecordId !== null ? [row.taskRecordId] : [],
  );
  if (owner === undefined && tasks.length > 0) {
    const seen = yield* teamVisible(orgId, personId, tasks);
    if (tasks.some((task) => !seen.has(task))) return "hidden" satisfies KinStopDecision;
  }
  const decisions = new Set(groups.map((row) => row.decision));
  if (decisions.has("hidden")) return "hidden" satisfies KinStopDecision;
  if (decisions.has("refused")) return "refused" satisfies KinStopDecision;
  if (decisions.size > 0) return "allowed" satisfies KinStopDecision;
  // A run that isn't there gets the same answer as one in a group the person isn't in.
  if ("wakeupId" in target) {
    const [exists] = yield* sql`SELECT 1 FROM kin_wakeups WHERE org_id = ${orgId}
      AND wakeup_id = ${target.wakeupId} ORDER BY wakeup_id`;
    if (exists === undefined) return "hidden" satisfies KinStopDecision;
  }
  // Outside groups the rule is unchanged: a direct chat is only its members' to stop by chat.
  if ("chatId" in target) {
    const [inChat] = yield* sql`SELECT 1 FROM kin_chat_members WHERE org_id = ${orgId}
      AND chat_id = ${target.chatId} AND principal_kind = 'person' AND person_id = ${personId}
      AND left_at IS NULL ORDER BY member_id LIMIT 1`;
    if (inChat === undefined) return "hidden" satisfies KinStopDecision;
  }
  return (owner === undefined ? "own_turns" : "allowed") satisfies KinStopDecision;
});
