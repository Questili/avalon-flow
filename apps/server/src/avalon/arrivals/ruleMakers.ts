import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Who each mail rule that woke a turn acts for, as `dueSetters` says it for a schedule: its maker
 * while on the team, with an editor `also`. A run then does only what they may (`turnActors`).
 */
export const ruleMakers = Effect.fnUntraced(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ saidBy: string | null; editedBy: string | null; here: number }>`
    SELECT r.said_by AS "saidBy", r.edited_by AS "editedBy",
      EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = r.org_id
        AND p.person_id = r.said_by AND p.removed_at IS NULL) AS here
    FROM avalon_events e
    LEFT JOIN avalon_mail_rules r ON r.org_id = e.org_id
      AND r.rule_id = json_extract(e.json, '$.rule.ruleId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'pulse'
      AND json_extract(e.json, '$.rule.ruleId') IS NOT NULL
    ORDER BY e.event_id`;
  return rows.map(({ saidBy, editedBy, here }) => {
    const also = editedBy !== null && editedBy !== saidBy ? [editedBy] : [];
    if (saidBy === null) return { setter: null, also };
    return here === 1 ? { setter: saidBy, also } : { setter: null, also: [...also, saidBy] };
  });
});
