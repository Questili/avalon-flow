import type { KinChatId, KinOrgId, KinPersonId, KinWakeupId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { isOwnerLevelSql } from "../people/KinAccess.ts";
import { teamVisible } from "../work/teamView.ts";

/**
 * Who may stop agents in a group or task chat: any active member of that chat (still on the team).
 * Anyone not in it is not told the chat exists.
 */
const decideSql = (sql: SqlClient.SqlClient, personId: KinPersonId) => sql`CASE
    WHEN EXISTS (SELECT 1 FROM kin_chat_members me
      JOIN kin_people sp ON sp.org_id = me.org_id AND sp.person_id = me.person_id
        AND sp.removed_at IS NULL
      WHERE me.org_id = c.org_id AND me.chat_id = c.chat_id
        AND me.principal_kind = 'person' AND me.person_id = ${personId}
        AND me.left_at IS NULL) THEN 'allowed'
    ELSE 'hidden' END`;

export type KinStopDecision = "allowed" | "hidden" | "own_turns";

/**
 * The one rule every way a person stops working agents asks first. `allowed`: all of it.
 * `hidden`: not in the chat, answered like a missing run.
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
    decision: "allowed" | "hidden";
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
  if (decisions.size > 0) return "allowed" satisfies KinStopDecision;
  // A run that isn't there gets the same answer as one in a group the person isn't in.
  if ("wakeupId" in target) {
    const [exists] = yield* sql`SELECT 1 FROM kin_wakeups WHERE org_id = ${orgId}
      AND wakeup_id = ${target.wakeupId} ORDER BY wakeup_id`;
    if (exists === undefined) return "hidden" satisfies KinStopDecision;
  }
  // Outside groups the rule is unchanged: a direct chat is only its members' to stop by chat.
  if ("chatId" in target) {
    const [inChat] = yield* sql`SELECT 1 FROM kin_chat_members cm
      JOIN kin_people p ON p.org_id = cm.org_id AND p.person_id = cm.person_id
        AND p.removed_at IS NULL
      WHERE cm.org_id = ${orgId} AND cm.chat_id = ${target.chatId}
        AND cm.principal_kind = 'person' AND cm.person_id = ${personId}
        AND cm.left_at IS NULL ORDER BY cm.member_id LIMIT 1`;
    if (inChat === undefined) return "hidden" satisfies KinStopDecision;
  }
  return (owner === undefined ? "own_turns" : "allowed") satisfies KinStopDecision;
});
