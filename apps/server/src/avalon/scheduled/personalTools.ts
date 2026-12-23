import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnAsker, turnChat } from "../lead/Audience.ts";
import { nativeLane } from "./personal.ts";

/**
 * Checks that every scheduled run or teammate check-in in `turn` still stands and matches its
 * stored owner and chat. Once that holds, the run goes through the same tool gate as a typed turn.
 */
export const scheduledRunValid = Effect.fn("AvalonScheduled.scheduledRunValid")(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* sql<{
    scheduleId: string | null;
    saidBy: string;
    sourceEvent: string;
    chatId: string;
    audience: string;
    destination: string | null;
    person: string | null;
    deletedAt: number | null;
  }>`SELECT s.schedule_id AS "scheduleId", s.said_by AS "saidBy", s.source_event AS "sourceEvent",
      s.chat_id AS "chatId", s.audience, s.deleted_at AS "deletedAt",
      json_extract(e.json, '$.chatId') AS destination,
      json_extract(e.json, '$.origin.personId') AS person
    FROM avalon_events e LEFT JOIN avalon_schedules s ON s.org_id = e.org_id AND s.agent_id = e.agent_id
      AND s.schedule_id = COALESCE(json_extract(e.json, '$.subject.itemId'),
        json_extract(e.json, '$.checkIn.scheduleId'))
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND ((e.tag = 'deferral.due'
      AND json_extract(e.json, '$.subject.type') = 'scheduled_task'
      AND (s.schedule_id IS NOT NULL OR json_extract(e.json, '$.subject.triggerId') =
        'native:' || json_extract(e.json, '$.subject.itemId')))
      -- A teammate's own check-in is their unattended run too.
      OR (e.tag = 'pulse' AND json_extract(e.json, '$.checkIn.scheduleId') IS NOT NULL
        AND json_extract(e.json, '$.origin.personId') IS NOT NULL))
    ORDER BY e.event_id`.pipe(NodeSqliteClient.readOnly);
  for (const run of runs) {
    if (run.scheduleId === null) return false;
    const lane = yield* nativeLane(sql, { ...turn, ...run, scheduleId: run.scheduleId });
    if (run.deletedAt !== null || lane === "closed" || lane === "missing") return false;
    if (lane === "owner") continue;
    if (
      runs.length !== 1 ||
      run.person !== run.saidBy ||
      run.destination !== run.chatId ||
      (yield* turnChat(turn))?.chatId !== run.chatId ||
      (yield* turnAsker(turn)) !== run.saidBy
    )
      return false;
  }
  return true;
});
