import {
  avalonOwnerLevel,
  type AvalonOrgId,
  type AvalonPersonAccess,
} from "@t3tools/contracts/avalonChat";
import type { AvalonScheduledTaskCard } from "@t3tools/contracts/avalonLead";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { nextScheduledRunAt } from "../../scheduledTasks/Schedule.ts";
import { iso } from "../dayText.ts";
import { wishAfresh } from "../triggers/mailWish.ts";
import { decodeSchedule, personAccess, scheduleRows, type SourceRow } from "./rows.ts";
import { scheduledId } from "./wait.ts";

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

export function canResume(
  viewer: { personId: string; access: AvalonPersonAccess },
  row: SourceRow,
) {
  const own = viewer.personId === row.ownerId;
  const owner = avalonOwnerLevel(viewer.access);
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

export const resumeSchedule = Effect.fn("AvalonScheduled.resumeSchedule")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  row: SourceRow,
  now: number,
) {
  yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, paused_at, paused_by, paused_by_owner, note, resumed_at)
    VALUES (${orgId}, ${row.id}, NULL, NULL, 0, NULL, ${now})
    ON CONFLICT (org_id, id) DO UPDATE SET paused_at = NULL, paused_by = NULL,
      paused_by_owner = 0, note = NULL, resumed_at = excluded.resumed_at`;
  yield* sql`UPDATE avalon_scheduled_results SET counts_as_failure = 0
    WHERE org_id = ${orgId} AND id = ${row.id}`;
  if (row.kind === "native" && !row.on)
    yield* sql`UPDATE avalon_schedules SET pending_enabled = 1, updated_at = ${now}
      WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
  // A wish hears of nothing that came while it was off.
  if (row.kind === "native")
    yield* sql`UPDATE avalon_schedules SET ${wishAfresh(sql, now)}
      WHERE org_id = ${orgId} AND schedule_id = ${row.itemId} AND own_mail_json IS NOT NULL`;
  if (row.kind === "once") {
    yield* sql`UPDATE avalon_trigger_inbox SET retry_at = NULL WHERE org_id = ${orgId}
      AND consumed_at IS NULL AND retry_at = 9007199254740991
      AND json_extract(payload_json, '$.payload.triggerId') = ${row.id}`;
    return null;
  }
  if (row.on) return row.nextAt;
  const schedule = yield* decodeSchedule(row.schedule);
  const next = nextScheduledRunAt(schedule, DateTime.makeZonedUnsafe(now, { timeZone: row.zone }));
  const nextAt = next === null ? null : DateTime.toEpochMillis(next);
  if (row.kind === "memory") {
    yield* sql`UPDATE avalon_scheduled_tasks SET paused = 0, updated_at = ${now}
      WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
    yield* sql`UPDATE avalon_triggers SET enabled = 1, next_run_at = ${nextAt}, updated_at = ${now}
      WHERE org_id = ${orgId} AND trigger_id = ${row.id}`;
  }
  return nextAt;
});

/** On schedules held before they had a card of their own: their standing card has Start. */
export const AFTER_OUTSIDE =
  "Set after reading outside text, so it starts only when you tap Start.";
/** Shown in Scheduled for one that waits for Start on its card (`widgets/askedCard.ts`). */
const ON_ITS_CARD = "Starts when you tap Start on its card in chat.";

type Held = Pick<SourceRow, "pausedAt" | "note">;
export const waitsOnCard = (row: Held) => row.pausedAt !== null && row.note === ON_ITS_CARD;
/** Held for outside text: only Start starts it, not even one Run now. */
export const heldAfterOutside = (row: Held) =>
  waitsOnCard(row) || (row.pausedAt !== null && row.note === AFTER_OUTSIDE);

/** Paused before it is saved, so no run slips through; `resumeSchedule` lifts it. */
export const holdUntilResumed = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  itemId: string,
  now: number,
) =>
  sql`INSERT INTO avalon_scheduled_control (org_id, id, paused_at, paused_by, paused_by_owner, note)
    VALUES (${orgId}, ${scheduledId("native", itemId)}, ${now}, NULL, 0, ${ON_ITS_CARD})
    ON CONFLICT (org_id, id) DO UPDATE SET paused_at = excluded.paused_at, paused_by = NULL,
      paused_by_owner = 0, note = excluded.note`;

/** Starts one still waiting for its Start, if `personId` may: what the card and a clean edit do. */
export const startHeld = Effect.fn("AvalonScheduled.startHeld")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  itemId: string,
  personId: string,
  now: number,
) {
  const [row] = yield* scheduleRows(sql, orgId, {
    id: scheduledId("native", itemId),
    reader: personId,
    includeCheckIns: true,
  });
  if (row === undefined) return "gone" as const;
  if (!paused(row)) return "on" as const;
  const viewer = yield* personAccess(sql, orgId, personId);
  if (viewer === undefined || !canResume({ personId, access: viewer.access }, row))
    return "refused" as const;
  yield* resumeSchedule(sql, orgId, row, now);
  return "started" as const;
});

export const resumedCard = (
  { pauseNote: _note, ...card }: AvalonScheduledTaskCard,
  nextAt: number | null,
): AvalonScheduledTaskCard => ({
  ...card,
  status: "active",
  nextRunAt: nextAt === null ? null : iso(nextAt),
});
