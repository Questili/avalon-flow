import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { turnAsker, turnChat } from "../lead/Audience.ts";
import { makerNow, TRIGGER_WAKE } from "../spaceEngine/triggers/wake.ts";
import { nativeLane } from "./personal.ts";

/**
 * Checks that every scheduled run or teammate check-in in `turn` still stands and matches its
 * stored owner and chat. Once that holds, the run goes through the same tool gate as a typed turn.
 * A Space's automation has no schedule: it stands while it is on and its person is in that chat.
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
        AND json_extract(e.json, '$.origin.personId') IS NOT NULL
        AND e.dedupe_key NOT GLOB ${`${TRIGGER_WAKE}*`}))
    ORDER BY e.event_id`.pipe(NodeSqliteClient.readOnly);
  for (const run of runs) {
    if (run.scheduleId === null) return false;
    const lane = yield* nativeLane(sql, { ...turn, ...run, scheduleId: run.scheduleId });
    if (run.deletedAt !== null || lane === "closed" || lane === "missing") return false;
    if (lane === "owner") continue;
    if (
      // Several of one person's own runs may share a turn; anyone else's may not.
      runs.some((other) => other.saidBy !== run.saidBy || other.chatId !== run.chatId) ||
      run.person !== run.saidBy ||
      run.destination !== run.chatId ||
      (yield* turnChat(turn))?.chatId !== run.chatId ||
      (yield* turnAsker(turn)) !== run.saidBy
    )
      return false;
  }
  // Someone who also wrote in this turn is heard, whatever became of what woke it.
  const wakes = yield* sql<{ eventId: string }>`SELECT e.event_id AS "eventId" FROM avalon_events e
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.dedupe_key GLOB ${`${TRIGGER_WAKE}*`}
      AND NOT EXISTS (SELECT 1 FROM avalon_events said WHERE said.org_id = e.org_id
        AND said.agent_id = e.agent_id AND said.wakeup_id = e.wakeup_id
        AND json_extract(said.json, '$.provenance._tag') = 'human')`.pipe(
    NodeSqliteClient.readOnly,
  );
  for (const wake of wakes)
    if ((yield* makerNow(turn.orgId, wake.eventId)) === undefined) return false;
  return true;
});
