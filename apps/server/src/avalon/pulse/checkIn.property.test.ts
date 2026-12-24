import { assert, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { nextScheduledRunAt } from "../../scheduledTasks/Schedule.ts";
import {
  isAround,
  LOOSE_AFTER_MINUTES,
  LOOSE_BEFORE_MINUTES,
  looseSpanMinutes,
  type NativeTask,
} from "../triggers/avalonSchedules.ts";
import { heldUntil, movedTo, nextRun, runsNext, windowStart } from "../triggers/ownClock.ts";
import { looseOffsetMs } from "./checkIn.ts";

const MINUTE = 60_000;
const task: NativeTask = {
  title: "Morning check-in",
  prompt: "Morning check-in.",
  enabled: 1,
  projectId: "project",
  threadId: null,
  threadMode: "new_thread",
  scheduleType: "fixed_time",
  timeOfDay: null,
  weekdays: null,
  nextRunAt: null,
};
const int = (min: number, max: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max })));
const text = Arbitrary.schema(Schema.String);
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

it.prop(
  "a loose slot's minute is a whole minute inside its window, the same every time it is worked out",
  [text, text],
  ([scheduleId, slot]) => {
    const offset = looseOffsetMs(scheduleId, slot);
    return (
      offset % MINUTE === 0 &&
      offset >= 0 &&
      offset <= (LOOSE_BEFORE_MINUTES + LOOSE_AFTER_MINUTES) * MINUTE &&
      looseOffsetMs(scheduleId, slot) === offset
    );
  },
);

it.prop(
  "a check-in around a time comes at a minute from five before it to twenty after",
  [int(0, 24 * 60 - 1), text, text],
  ([minutes, scheduleId, slot]) => {
    const at = clock(minutes);
    // The native task's time Avalon keeps for "around `at`" is the one it still reads as around.
    const start = Array.from({ length: 24 * 60 }, (_, m) => m).find((m) =>
      isAround({ ...task, timeOfDay: clock(m) }, at),
    );
    if (start === undefined) return false;
    const fires = start + looseOffsetMs(scheduleId, slot, looseSpanMinutes(at)) / MINUTE;
    return fires >= minutes - LOOSE_BEFORE_MINUTES && fires <= minutes + LOOSE_AFTER_MINUTES;
  },
);

const ZONES = [
  "Asia/Kolkata",
  "America/New_York",
  "Europe/London",
  "Australia/Lord_Howe",
  "America/Santiago",
] as const;
const YEAR_START = Date.parse("2026-01-01T00:00:00Z");
const dayOf = (at: DateTime.Zoned) => {
  const { year, month, day } = DateTime.toParts(at);
  return Date.UTC(year, month - 1, day);
};

it.prop(
  "a daily slot fires once on each day in the host's zone, through clock changes",
  [Arbitrary.schema(Schema.Literals(ZONES)), int(0, 364 * 24 * 60), int(0, 24 * 60 - 1)],
  ([timeZone, startMinute, minutes]) => {
    const schedule = { type: "fixed_time", timeOfDay: clock(minutes) } as const;
    let from = DateTime.makeZonedUnsafe(YEAR_START + startMinute * MINUTE, { timeZone });
    let previous: number | undefined;
    for (let run = 0; run < 3; run += 1) {
      const next = nextScheduledRunAt(schedule, from);
      if (next === null || !DateTime.isZoned(next)) return false;
      const wait = DateTime.toEpochMillis(next) - DateTime.toEpochMillis(from);
      // Never now or earlier, and never a whole day past one it should have taken.
      if (wait <= 0 || wait > 25 * 60 * MINUTE) return false;
      const day = dayOf(next);
      if (previous !== undefined && day !== previous + 86_400_000) return false;
      previous = day;
      from = next;
    }
    return true;
  },
);

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const minutesOfHost = (ms: number, zone: string) => {
  const { hour, minute } = DateTime.toParts(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));
  return hour * 60 + minute;
};
// Noon, two days before New York's clocks go forward and back, and Lord Howe's by half an hour.
const CHANGES = {
  forward: "2027-03-12T12:00:00Z",
  back: "2027-11-05T12:00:00Z",
  howe: "2027-10-01T12:00:00Z",
};
it.each(["UTC", "Asia/Kolkata", "America/New_York"])(
  "a schedule runs once at its own time each day its clocks change, with the host in %s",
  (host) => {
    const wrong: Array<unknown> = [];
    for (const [change, zone] of [
      ["forward", "America/New_York"],
      ["back", "America/New_York"],
      // Only the host's clock changes.
      ["forward", "UTC"],
      ["back", "UTC"],
      ["howe", "Australia/Lord_Howe"],
    ] as const)
      for (const at of ["00:02", "01:30", "02:30", "03:00", "06:30", "09:00"])
        for (const around of [false, true]) {
          const start = Date.parse(CHANGES[change]);
          const end = start + 4 * 24 * 60 * MINUTE;
          const own = { at, days: [0, 1, 2, 3, 4, 5, 6], zone };
          const native = (every: { at: string; days: ReadonlyArray<number> }, now: number) =>
            DateTime.toEpochMillis(
              nextScheduledRunAt(
                {
                  type: "fixed_time",
                  timeOfDay: around ? windowStart(every.at) : every.at,
                  weekdays: [...every.days],
                },
                DateTime.makeZonedUnsafe(now, { timeZone: host }),
              )!,
            );
          let every = movedTo(undefined, { nextRunAt: null }, own, host, start, around)!;
          let next = native(every, start);
          const ran: Array<number> = [];
          // What the page says a minute ahead must be when it runs.
          let said = 0;
          // Avalon looks every half hour, and a minute after each run.
          for (
            let now = start;
            now < end;
            now = Math.min(next > now ? next : end, now + 30 * MINUTE)
          ) {
            const kept = { own, zone, host: every, around };
            if (next <= now) {
              const goes = heldUntil(kept, next) ?? next;
              if (!around && said !== goes)
                wrong.push([change, zone, at, "said", iso(said), iso(goes)]);
              ran.push(goes);
              next = native(every, now);
            }
            const to = movedTo(kept, { nextRunAt: iso(next) }, own, host, now, around);
            if (to !== undefined && (to.at !== every.at || to.days.join() !== every.days.join())) {
              every = to;
              next = native(every, now);
            }
            said = runsNext({ own, zone, host: every, around }, next, now);
          }
          const due: Array<number> = [];
          const lead = (from: number) =>
            around ? Math.min(5, minutesOfHost(from, host)) * MINUTE : 0;
          // Six days hold every run of four.
          for (let from = start, runs = 0; runs < 6; runs += 1) {
            const run = nextRun(own, zone, from)!;
            const goes = run.at - lead(run.at);
            if (goes > start && goes < end) due.push(goes);
            from = run.at;
          }
          if (ran.join() !== due.join())
            wrong.push([change, zone, at, around, ran.map(iso), due.map(iso)]);
        }
    assert.deepStrictEqual(wrong.slice(0, 3), []);
  },
);

it("a check-in slept through the day before clocks change can still be caught up", () => {
  const zone = "America/New_York";
  const own = { at: "09:30", days: [0, 1, 2, 3, 4, 5, 6], zone };
  const kept = { own, zone, host: { at: "14:30", days: own.days }, around: true };
  const move = (lastRunAt: string, now: string) =>
    movedTo(
      kept,
      { nextRunAt: "2027-03-14T14:25:00Z", lastRunAt },
      own,
      "UTC",
      Date.parse(now),
      true,
      true,
    )?.at;
  // Moving it is a new save, after which that morning's window never existed.
  assert.isUndefined(move("2027-03-12T14:25:00Z", "2027-03-13T16:00:00Z"));
  assert.equal(move("2027-03-13T14:25:00Z", "2027-03-13T16:00:00Z"), "13:30");
  assert.equal(move("2027-03-12T14:25:00Z", "2027-03-14T03:00:00Z"), "13:30");
});
