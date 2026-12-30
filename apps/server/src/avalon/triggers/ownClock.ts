import type { MemoryItemEvery } from "@t3tools/contracts/avalonLead";
import { avalonInstantOf, avalonWhenParts } from "@t3tools/contracts/avalonWhen";
import * as DateTime from "effect/DateTime";

import { nextScheduledRunAt } from "../../scheduledTasks/Schedule.ts";
import { addDays, iso } from "../dayText.ts";
import { HOUR_MS, MINUTE_MS } from "../durations.ts";

/**
 * A schedule keeps its time in one zone while T3's timer reads times in the host's. Whatever the
 * offset between them is on the day of a run, not today, says which host time that run is.
 */

/** "Around 15:30" is any minute from 15:25 to 15:50: the native task fires at the start. */
export const LOOSE_BEFORE_MINUTES = 5;
const minutesOf = (at: string) => {
  const [hours, minutes] = at.split(":").map(Number);
  return hours! * 60 + minutes!;
};
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** The native task's time for a loose one: five minutes earlier, never before midnight. */
export const windowStart = (at: string) => clock(Math.max(0, minutesOf(at) - LOOSE_BEFORE_MINUTES));
const leadMs = (at: string, around: boolean) =>
  around ? (minutesOf(at) - minutesOf(windowStart(at))) * MINUTE_MS : 0;

/** The most two zones' offsets move against each other from one run to the next. */
const SHIFT_MS = 2 * HOUR_MS;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const weekDayOf = (day: string) => DateTime.toPartsUtc(DateTime.makeUnsafe(day)).weekDay;

/**
 * The first run of `every`, said in `zone`, after `after`: once on a day that has its time twice,
 * and the moment clocks jump to where a day skips it.
 */
export const nextRun = (every: MemoryItemEvery, zone: string, after: number) => {
  const days = every.days.length === 0 ? EVERY_DAY : every.days;
  const today = avalonWhenParts(after, zone).isoDay;
  for (let offset = 0; offset <= 8; offset += 1) {
    const day = addDays(today, offset);
    const weekDay = weekDayOf(day);
    if (!days.includes(weekDay)) continue;
    const at = avalonInstantOf(`${day}T${clock(minutesOf(every.at))}`, zone);
    if (at > after) return { at, weekDay };
  }
  return undefined;
};

const wallAt = (at: number, zone: string) => {
  const { hour, minute, isoDay } = avalonWhenParts(at, zone);
  return { at: clock(hour * 60 + minute), weekDay: weekDayOf(isoDay) };
};
const shifted = (days: ReadonlyArray<number>, by: number) =>
  days.map((day) => (((day + by) % 7) + 7) % 7).toSorted((a, b) => a - b);

/** The same schedule as another zone's clock reads it on its next run. */
export const turned = (
  every: MemoryItemEvery,
  from: string,
  to: string,
  now: number,
): MemoryItemEvery => {
  const next = nextRun(every, from, now);
  if (next === undefined) return every;
  const wall = wallAt(next.at, to);
  return { at: wall.at, days: shifted(every.days, wall.weekDay - next.weekDay) };
};

/** When T3's timer, set to `every` on the host's clock, fires next. */
const nativeNext = (every: MemoryItemEvery, host: string, now: number, around: boolean) => {
  const next = nextScheduledRunAt(
    {
      type: "fixed_time",
      timeOfDay: around ? windowStart(every.at) : every.at,
      weekdays: [...every.days],
    },
    DateTime.makeZonedUnsafe(now, { timeZone: host }),
  );
  return next === null ? undefined : DateTime.toEpochMillis(next);
};

/**
 * What T3's timer must be set to so that it fires for the next run: at that instant, or, while
 * the host's clock can't say it without a run too many (it stands today between the old time and
 * the new, or shows it twice that day), a little before, for `heldUntil` to hold.
 */
export const hostEvery = (
  own: MemoryItemEvery,
  zone: string,
  host: string,
  now: number,
  around = false,
): MemoryItemEvery | undefined => {
  const next = nextRun(own, zone, now + (around ? LOOSE_BEFORE_MINUTES * MINUTE_MS : 0));
  if (next === undefined) return undefined;
  for (let early = 0; early <= SHIFT_MS; early += 30 * MINUTE_MS) {
    const wall = wallAt(next.at - early, host);
    const every = { at: wall.at, days: shifted(own.days, wall.weekDay - next.weekDay) };
    if (nativeNext(every, host, now, around) === next.at - early - leadMs(wall.at, around))
      return every;
  }
  return undefined;
};

/** One schedule's own time and zone, and the time on the host's clock its task has now. */
export interface OwnClock {
  readonly own: MemoryItemEvery;
  readonly zone: string;
  readonly host: MemoryItemEvery;
  readonly around: boolean;
}

/** When a run T3 fired at `slot` is really due, if that is later: it waits until then. */
export const heldUntil = (clock: OwnClock, slot: number) => {
  const lead = leadMs(clock.host.at, clock.around);
  const next = nextRun(clock.own, clock.zone, slot + lead - 1);
  const at = next === undefined ? slot : next.at - lead;
  return at > slot && at - slot <= SHIFT_MS ? at : undefined;
};

/** Whether the current schedule still has a run at the parked `dueAt` instant. */
export const hasOccurrence = (clock: OwnClock, dueAt: number) => {
  const lead = leadMs(clock.host.at, clock.around);
  const next = nextRun(clock.own, clock.zone, dueAt + lead - 1);
  return next !== undefined && next.at - lead === dueAt;
};

/** Whether T3's next fire is still for a run whose own time has passed: moving it would lose it. */
const isOwed = (clock: OwnClock, native: number, now: number) => {
  const lead = leadMs(clock.host.at, clock.around);
  const run = nextRun(clock.own, clock.zone, native + lead - SHIFT_MS - 1);
  return run !== undefined && run.at - lead <= now && run.at - lead < native && native > now;
};

/** When it runs next, given when T3's timer fires. */
export const runsNext = (clock: OwnClock, native: number, now: number) => {
  const lead = leadMs(clock.host.at, clock.around);
  const next = nextRun(clock.own, clock.zone, now + lead);
  if (next === undefined) return native;
  const at = next.at - lead;
  // Not for a run whose time passed while the host slept: T3 still has it to come.
  if (isOwed(clock, native, now)) return native;
  // T3 is on its way to it, or fired for it already and it is held (`heldUntil`).
  if (Math.abs(at - native) <= SHIFT_MS || (at < native && at - now <= SHIFT_MS)) return at;
  return heldUntil(clock, native) ?? native;
};

/** `runsNext` as text, where the schedule's own time is known. */
export const runsNextIso = (clock: OwnClock | undefined, native: string | null, now: number) =>
  clock === undefined || native === null ? native : iso(runsNext(clock, Date.parse(native), now));

/** How long a check-in the host slept through may still be caught up (`checkInCatchUp.ts`). */
export const LATE_MS = 12 * HOUR_MS;
/** Whether today's check-in may still be caught up: a save now would count as a new schedule. */
const isCatchable = (clock: OwnClock, ranAt: string | null, now: number) => {
  const lead = leadMs(clock.host.at, clock.around);
  const run = nextRun(clock.own, clock.zone, now + lead - LATE_MS);
  return (
    run !== undefined &&
    run.at - lead <= now &&
    // News only on its own day.
    avalonWhenParts(run.at, clock.zone).isoDay === avalonWhenParts(now, clock.zone).isoDay &&
    (ranAt === null || Date.parse(ranAt) < run.at - lead - SHIFT_MS)
  );
};

/**
 * The host time a schedule kept at `own` should have by now. Undefined while its last run is still
 * to come or to be caught up, since the host slept: it comes late, not never.
 */
export const movedTo = (
  kept: OwnClock | undefined,
  task: {
    readonly nextRunAt: string | null;
    readonly lastRunAt?: string | null;
    readonly enabled?: number;
  },
  own: MemoryItemEvery & { readonly zone: string },
  host: string,
  now: number,
  around: boolean,
  checkIn = false,
) => {
  if (
    task.enabled !== 0 &&
    kept?.zone === own.zone &&
    kept.own.at === own.at &&
    ((task.nextRunAt !== null && isOwed(kept, Date.parse(task.nextRunAt), now)) ||
      (checkIn && isCatchable(kept, task.lastRunAt ?? null, now)))
  )
    return undefined;
  return hostEvery({ at: own.at, days: own.days }, own.zone, host, now, around);
};
