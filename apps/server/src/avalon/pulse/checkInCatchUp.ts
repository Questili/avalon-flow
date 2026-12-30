import { agentWorkLimits } from "../agentWorkLimits.ts";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import { AvalonTriggerFired } from "@t3tools/contracts/avalonTriggers";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { staleness } from "../handler/stale.ts";
import { dayIn } from "../work/money.ts";
import { validZone } from "../runtime/NotificationPolicy.ts";
import { recordSkips, slotsBetween, type SkipReason } from "../host/offlineSkips.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { LATE_MS } from "../triggers/ownClock.ts";
import { lastNativeTapAt } from "../triggers/nativeFire.ts";
import { currentFixedTimeSlot } from "../../scheduledTasks/Schedule.ts";
import { ownerZone } from "../work/recordRows.ts";
import { companyQuietHours, inHoursAt } from "./nudge.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";
import type { AvalonQuietHours } from "../triggers/quietHours.ts";
import { teammateScheduleSql } from "../scheduled/personal.ts";

/** With the host's work limits on, a check-in the host slept through is caught up this long. */
const CATCH_UP_MS = staleness.missedCheckIn.windowMs;
/**
 * A check-in is news only on its own day: never caught up or sent this long after it came due, or
 * once that day is over on its person's clock (`queueCheckIn`).
 */
export { LATE_MS };

const decodeFire = Schema.decodeEffect(AvalonTriggerFired);
const decodeDays = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Number)));
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

/**
 * When a check-in slot T3's scheduler skipped as too late should still fire, now: its window
 * start today, or undefined. The current schedule must have existed when the window opened,
 * the scheduler must have moved past it, no run may have covered it since, and it must still be
 * its day, under `LATE_MS` late, on its person's clock (`anchor`).
 */
export const missedSlot = (
  task: {
    readonly since: number;
    readonly timeOfDay: string;
    readonly weekdays: ReadonlyArray<number>;
    readonly nextRunAt: number | null;
    readonly lastRunAt: number | null;
  },
  now: number,
  zone: string,
  limited: boolean,
  anchor = zone,
) => {
  const opens = AvalonSchedules.timeOnDayOf(now, zone, task.timeOfDay);
  if (opens < task.since) return undefined;
  const weekDay = DateTime.toParts(DateTime.makeZonedUnsafe(now, { timeZone: zone })).weekDay;
  if (task.weekdays.length > 0 && !task.weekdays.includes(weekDay)) return undefined;
  if (now < opens || now - opens >= (limited ? CATCH_UP_MS : LATE_MS)) return undefined;
  if (dayIn(now, anchor) !== dayIn(opens, anchor)) return undefined;
  if (task.nextRunAt === null || task.nextRunAt <= now) return undefined;
  if (task.lastRunAt !== null && task.lastRunAt >= opens) return undefined;
  return opens;
};

const STEP_MS = 5 * 60_000;

/**
 * Records the slots T3's scheduler passed over (it moved `nextRunAt` on without running them)
 * that this pass does not run: a check-in once its catch-up can no longer happen, any other Avalon
 * schedule at once. T3 keeps no row for them; this pass is where Avalon sees the gap.
 */
const recordPassed = Effect.fn("AvalonPulse.recordPassedSlots")(function* (
  orgId: AvalonOrgId,
  row: {
    readonly taskId: string;
    readonly checkIn: number;
    readonly timeZone: string | null;
    readonly workHours: string | null;
  },
  task: Parameters<typeof missedSlot>[0],
  at: {
    readonly now: number;
    readonly zone: string;
    readonly anchor: string;
    readonly owners: string;
    readonly quiet: AvalonQuietHours | undefined;
    readonly firing: boolean;
    readonly limited: boolean;
  },
) {
  if (task.nextRunAt === null || task.nextRunAt <= at.now) return;
  const slots = slotsBetween(
    { type: "fixed_time", timeOfDay: task.timeOfDay, weekdays: [...task.weekdays] },
    at.zone,
    Math.max(task.lastRunAt ?? 0, task.since),
    Math.min(task.nextRunAt, at.now + 1),
  );
  if (slots.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const ref = (slot: number) => `ns:${row.taskId}:${slot}`;
  const kind = row.checkIn === 1 ? "check_in" : "scheduled";
  const known = new Set(
    (yield* sql<{ ref: string }>`SELECT ref FROM avalon_offline_skips
      WHERE org_id = ${orgId} AND kind = ${kind} AND ref IN ${sql.in(slots.map(ref))}
      ORDER BY ref`).map((found) => found.ref),
  );
  const caught = new Set(
    row.checkIn === 1
      ? (yield* sql<{ fireId: string }>`SELECT fire_id AS "fireId" FROM avalon_trigger_inbox
          WHERE org_id = ${orgId}
            AND fire_id IN ${sql.in(slots.map((slot) => `${ref(slot)}:scheduled`))}
          ORDER BY fire_id`).map((found) => found.fireId)
      : [],
  );
  const skips: Array<{ ref: string; reason: SkipReason; at: number }> = [];
  for (const slot of slots) {
    if (known.has(ref(slot)) || caught.has(`${ref(slot)}:scheduled`)) continue;
    let reason: SkipReason = "time_passed";
    if (
      row.checkIn === 1 &&
      slot === AvalonSchedules.timeOnDayOf(at.now, at.zone, task.timeOfDay)
    ) {
      if (at.firing) continue;
      const closes = Math.min(
        slot + (at.limited ? CATCH_UP_MS : LATE_MS),
        DateTime.toEpochMillis(
          DateTime.add(
            DateTime.startOf(DateTime.makeZonedUnsafe(slot, { timeZone: at.anchor }), "day"),
            { days: 1 },
          ),
        ),
      );
      // Still catchable today: skipped only when no hours are left before its window closes.
      if (at.now < closes) {
        let hoursLeft = false;
        for (let t = at.now; t < closes && !hoursLeft; t += STEP_MS)
          hoursLeft = inHoursAt(row, at.owners, t, at.quiet);
        if (hoursLeft) continue;
        reason = "outside_hours";
      }
    }
    skips.push({ ref: ref(slot), reason, at: slot });
  }
  yield* recordSkips(orgId, kind, skips);
});

/**
 * Today's check-ins the host was asleep or down for, as the fire their slot would have made,
 * while the owner is in their hours. The fire's id is the slot's, so it is put once. Several due
 * at once for one person come as the latest alone, also when T3's scheduler runs that one itself;
 * the rest are recorded as folded into it.
 */
export const missedCheckIns = Effect.fn("AvalonPulse.missedCheckIns")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    taskId: AvalonSchedules.AvalonSchedule["taskId"];
    scheduleId: AvalonSchedules.AvalonSchedule["scheduleId"];
    timeOfDay: string | null;
    weekdays: string | null;
    nextRunAt: string | null;
    lastRunAt: string | null;
    timeZone: string | null;
    workHours: string | null;
    checkIn: number;
    since: number;
    personId: string;
  }>`SELECT s.task_id AS "taskId", s.schedule_id AS "scheduleId", p.person_id AS "personId",
      s.check_in AS "checkIn", MAX(s.updated_at, COALESCE(s.native_edit_at, s.updated_at)) AS since,
      s.time_of_day AS "timeOfDay", s.weekdays,
      s.next_run_at AS "nextRunAt", s.last_run_at AS "lastRunAt",
      p.time_zone AS "timeZone", p.work_hours_json AS "workHours"
    FROM (${scheduleState(sql)}) s
    -- A teammate's own check-in goes by their hours, the company's by the agent owner's.
    JOIN avalon_people p ON p.org_id = s.org_id AND p.person_id = CASE
      WHEN ${teammateScheduleSql(sql)} THEN s.said_by ELSE s.owner_person_id END
    WHERE s.org_id = ${orgId} AND s.live AND s.schedule_type = 'fixed_time'
    ORDER BY s.task_id`;
  const zone = AvalonSchedules.hostTimeZone();
  const limited = yield* agentWorkLimits;
  const owners = yield* ownerZone(orgId);
  const quiet = yield* companyQuietHours(orgId);
  const due: Array<{ readonly row: (typeof rows)[number]; readonly opens: number }> = [];
  /** By person, the latest check-in T3's scheduler runs now or ran by itself. */
  const own = new Map<string, number>();
  /** Whose slots the scheduler hasn't looked at since the clock moved: the next pass decides. */
  const unsettled = new Set<string>();
  for (const row of rows) {
    if (row.timeOfDay === null || row.nextRunAt === null) continue;
    const nextRunAt = Date.parse(row.nextRunAt);
    const nativeLastRun = row.lastRunAt === null ? null : Date.parse(row.lastRunAt);
    const weekdays =
      row.weekdays === null ? [] : Option.getOrElse(decodeDays(row.weekdays), () => []);
    if (row.checkIn === 1) {
      const slot =
        nextRunAt > now
          ? null
          : currentFixedTimeSlot(
              { type: "fixed_time", timeOfDay: row.timeOfDay, weekdays },
              DateTime.makeZonedUnsafe(now, { timeZone: zone }),
            );
      const ran = slot === null ? nativeLastRun : DateTime.toEpochMillis(slot);
      if (nextRunAt <= now && slot === null) unsettled.add(row.personId);
      if (ran !== null) own.set(row.personId, Math.max(ran, own.get(row.personId) ?? 0));
    }
    if (nextRunAt <= now) continue;
    const tapAt = yield* lastNativeTapAt(sql, { ...row, orgId }, nativeLastRun ?? 0, now);
    const task = {
      since: row.since,
      timeOfDay: row.timeOfDay,
      weekdays,
      nextRunAt,
      lastRunAt: tapAt ?? nativeLastRun,
    };
    const anchor = validZone(row.timeZone) ?? owners;
    const opens = row.checkIn === 1 ? missedSlot(task, now, zone, limited, anchor) : undefined;
    const firing = opens !== undefined && inHoursAt(row, owners, now, quiet);
    yield* recordPassed(orgId, row, task, { now, zone, anchor, owners, quiet, firing, limited });
    if (firing) due.push({ row, opens });
  }
  // One catch-up per person: the latest slot carries what the earlier ones would have told. A
  // slot folded on an earlier pass stays folded.
  const ref = ({ row, opens }: (typeof due)[number]) => `ns:${row.taskId}:${opens}`;
  const gone = new Set(
    due.length === 0
      ? []
      : (yield* sql<{ ref: string }>`SELECT ref FROM avalon_offline_skips
          WHERE org_id = ${orgId} AND kind = 'check_in' AND ref IN ${sql.in(due.map(ref))}
          ORDER BY ref`).map((found) => found.ref),
  );
  const latest = new Map<string, (typeof due)[number]>();
  const settled = due.filter((one) => !unsettled.has(one.row.personId));
  for (const one of settled) {
    if (gone.has(ref(one)) || one.opens < (own.get(one.row.personId) ?? 0)) continue;
    const kept = latest.get(one.row.personId);
    if (kept === undefined || one.opens > kept.opens) latest.set(one.row.personId, one);
  }
  const folded = settled.filter(
    (one) => !gone.has(ref(one)) && latest.get(one.row.personId) !== one,
  );
  yield* recordSkips(
    orgId,
    "check_in",
    folded.map((one) => ({ ref: ref(one), reason: "folded", at: one.opens })),
  );
  return yield* Effect.forEach(latest.values(), ({ row, opens }) =>
    decodeFire({
      fireId: `ns:${row.taskId}:${opens}:scheduled`,
      orgId,
      dueAt: iso(opens),
      firedAt: iso(now),
      lateByMs: now - opens,
      payload: {
        kind: "time",
        triggerId: `native:${row.scheduleId}`,
        subject: { type: "scheduled_task", itemId: AvalonMemoryItemId.make(row.scheduleId) },
      },
    }),
  );
});
