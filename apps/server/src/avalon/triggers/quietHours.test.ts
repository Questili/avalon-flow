import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { isInQuietHours, nextQuietEndMs } from "../runtime/NotificationPolicy.ts";
import { hoursEndAfter, hoursStartAfter, AVALON_NO_QUIET_HOURS, workingAt } from "./quietHours.ts";

const IST = "Asia/Kolkata";
const BERLIN = "Europe/Berlin";
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | undefined) =>
  ms === undefined ? undefined : DateTime.formatIso(DateTime.makeUnsafe(ms));
const NIGHT = { days: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" };
const DAY = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };
const SET_QUIET = { from: "22:00", to: "07:00" };

it("hours past midnight run from each of their days into the next morning, on their clock", () => {
  for (const [hours, zone, moment, working] of [
    // Monday to Friday 22:00 to 06:00 in Kolkata: Tuesday 02:00, Tuesday 12:00, Friday 23:00,
    // Saturday 03:00 (Friday's shift) and Saturday 23:00.
    [NIGHT, IST, "2026-11-16T20:30:00Z", true],
    [NIGHT, IST, "2026-11-17T06:30:00Z", false],
    [NIGHT, IST, "2026-11-20T17:30:00Z", true],
    [NIGHT, IST, "2026-11-20T21:30:00Z", true],
    [NIGHT, IST, "2026-11-21T17:30:00Z", false],
    // Monday 22:00 starts it; Tuesday 06:00 ends it; Monday 05:59 follows no Sunday shift.
    [NIGHT, IST, "2026-11-16T16:30:00Z", true],
    [NIGHT, IST, "2026-11-17T00:30:00Z", false],
    [NIGHT, IST, "2026-11-16T00:29:00Z", false],
    // Saturday's shift in Berlin the night the clocks go back: 22:00 CEST to 06:00 CET.
    [{ days: [6], start: "22:00", end: "06:00" }, BERLIN, "2026-10-24T19:59:00Z", false],
    [{ days: [6], start: "22:00", end: "06:00" }, BERLIN, "2026-10-24T20:00:00Z", true],
    [{ days: [6], start: "22:00", end: "06:00" }, BERLIN, "2026-10-25T04:59:00Z", true],
    [{ days: [6], start: "22:00", end: "06:00" }, BERLIN, "2026-10-25T05:00:00Z", false],
    // Day hours as before; hours that start where they end have no minutes.
    [DAY, IST, "2026-11-17T06:30:00Z", true],
    [DAY, IST, "2026-11-17T12:30:00Z", false],
    [{ days: [1, 2, 3, 4, 5], start: "09:00", end: "09:00" }, IST, "2026-11-17T06:30:00Z", false],
  ] as const)
    assert.strictEqual(workingAt(hours, zone, at(moment)), working, `${zone} ${moment}`);
  // When the stretch a moment is in ends, and when the hours next start.
  for (const [hours, zone, moment, ends, starts] of [
    [NIGHT, IST, "2026-11-16T20:30:00Z", "2026-11-17T00:30:00.000Z", "2026-11-17T16:30:00.000Z"],
    [NIGHT, IST, "2026-11-20T21:30:00Z", "2026-11-21T00:30:00.000Z", "2026-11-23T16:30:00.000Z"],
    [DAY, IST, "2026-11-17T06:30:00Z", "2026-11-17T12:30:00.000Z", "2026-11-18T03:30:00.000Z"],
    [
      { days: [6], start: "22:00", end: "06:00" },
      BERLIN,
      "2026-10-24T21:00:00Z",
      "2026-10-25T05:00:00.000Z",
      "2026-10-31T21:00:00.000Z",
    ],
  ] as const) {
    assert.strictEqual(iso(hoursEndAfter(hours, zone, at(moment))), ends, moment);
    assert.strictEqual(iso(hoursStartAfter(hours, zone, at(moment))), starts, moment);
  }
});

it("set quiet hours end on the person's clock", () => {
  for (const moment of ["2026-11-16T21:59:50Z", "2026-11-17T01:29:50Z"])
    assert.strictEqual(
      iso(nextQuietEndMs(at(moment), IST, SET_QUIET)),
      "2026-11-17T01:30:00.000Z",
      moment,
    );
});

it("isInQuietHours checks quiet hours on the person's own clock, including spans across midnight", () => {
  assert.isTrue(isInQuietHours(at("2026-11-16T22:00:00Z"), "UTC", SET_QUIET));
  assert.isTrue(isInQuietHours(at("2026-11-17T06:59:00Z"), "UTC", SET_QUIET));
  assert.isFalse(isInQuietHours(at("2026-11-17T07:00:00Z"), "UTC", SET_QUIET));
  assert.isTrue(isInQuietHours(at("2026-11-17T00:00:00Z"), IST, { from: "05:00", to: "13:00" }));
  assert.isFalse(isInQuietHours(at("2026-11-17T08:30:00Z"), IST, { from: "05:00", to: "13:00" }));
});

it("no quiet hours are set until a person or the company sets them", () => {
  for (const moment of ["2026-11-16T22:00:00Z", "2026-11-17T03:00:00Z", "2026-11-17T12:00:00Z"])
    assert.isFalse(isInQuietHours(at(moment), "UTC", AVALON_NO_QUIET_HOURS), moment);
});

it("nextQuietEndMs resolves DST fall-back second pass and spring-forward gap without drift", () => {
  const NYC = "America/New_York";
  // Fall-back day: 2026-11-01 in America/New_York, quiet hours 22:00-01:30.
  // At 01:15 EST (second pass, 06:15Z), 01:30 EDT (05:30Z) already passed;
  // must resolve to 01:30 EST (06:30Z, +15m), not the next day (+24h15m).
  assert.strictEqual(
    iso(nextQuietEndMs(at("2026-11-01T06:15:00Z"), NYC, { from: "22:00", to: "01:30" })),
    "2026-11-01T06:30:00.000Z",
  );

  // Spring-forward day: 2026-03-08 in America/New_York, quiet hours 22:00-02:30.
  // 02:30 does not exist (02:00 EST jumps to 03:00 EDT = 07:00Z);
  // must resolve to exact transition instant 07:00Z, not 07:30Z (+30m drift).
  assert.strictEqual(
    iso(nextQuietEndMs(at("2026-03-08T04:00:00Z"), NYC, { from: "22:00", to: "02:30" })),
    "2026-03-08T07:00:00.000Z",
  );
});
