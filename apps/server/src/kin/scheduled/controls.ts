import {
  kinOwnerLevel,
  type KinOrgId,
  type KinPersonAccess,
  type KinScheduledTaskCard,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { nextScheduledRunAt } from "../../scheduledTasks/Schedule.ts";
import { iso } from "../dayText.ts";
import { decodeSchedule, type SourceRow } from "./rows.ts";

export const paused = (row: SourceRow) =>
  Boolean(row.setupMissing) ||
  row.pausedAt !== null ||
  Boolean(row.ownerLeft) ||
  (!row.on && !row.completed);

/**
 * The owner's own item that stays his: a reminder to himself, or one landing in a chat the viewer
 * doesn't read (his private chats, as chat reads decide). `row` must be read with `reader`.
 */
export const ownersPersonal = (row: SourceRow) =>
  row.ownerAccess === "owner" && (!row.readerIn || !row.agentRuns);

export function canResume(viewer: { personId: string; access: KinPersonAccess }, row: SourceRow) {
  const own = viewer.personId === row.ownerId;
  const owner = kinOwnerLevel(viewer.access);
  return (
    (own || owner) &&
    paused(row) &&
    !row.completed &&
    !row.setupMissing &&
    !row.ownerLeft &&
    (!row.pausedByOwner || owner) &&
    (own || !ownersPersonal(row) || row.pausedBy === viewer.personId)
  );
}

export const resumeSchedule = Effect.fn("KinScheduled.resumeSchedule")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  row: SourceRow,
  now: number,
) {
  yield* sql`UPDATE kin_scheduled_control SET paused_at = NULL, paused_by = NULL,
    paused_by_owner = 0, note = NULL WHERE org_id = ${orgId} AND id = ${row.id}`;
  yield* sql`UPDATE kin_scheduled_results SET counts_as_failure = 0
    WHERE org_id = ${orgId} AND id = ${row.id}`;
  if (row.kind === "native" && !row.on)
    yield* sql`UPDATE kin_schedules SET pending_enabled = 1, updated_at = ${now}
      WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
  if (row.kind === "once") {
    yield* sql`UPDATE kin_trigger_inbox SET retry_at = NULL WHERE org_id = ${orgId}
      AND consumed_at IS NULL AND retry_at = 9007199254740991
      AND json_extract(payload_json, '$.payload.triggerId') = ${row.id}`;
    return null;
  }
  if (row.on) return row.nextAt;
  const schedule = yield* decodeSchedule(row.schedule);
  const next = nextScheduledRunAt(schedule, DateTime.makeZonedUnsafe(now, { timeZone: row.zone }));
  const nextAt = next === null ? null : DateTime.toEpochMillis(next);
  if (row.kind === "memory") {
    yield* sql`UPDATE kin_scheduled_tasks SET paused = 0, updated_at = ${now}
      WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
    yield* sql`UPDATE kin_triggers SET enabled = 1, next_run_at = ${nextAt}, updated_at = ${now}
      WHERE org_id = ${orgId} AND trigger_id = ${row.id}`;
  }
  return nextAt;
});

export const resumedCard = (
  { pauseNote: _note, ...card }: KinScheduledTaskCard,
  nextAt: number | null,
): KinScheduledTaskCard => ({
  ...card,
  status: "active",
  nextRunAt: nextAt === null ? null : iso(nextAt),
});
