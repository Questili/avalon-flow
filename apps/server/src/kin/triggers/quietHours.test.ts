import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import {
  hoursEndAfter,
  hoursStartAfter,
  isQuiet,
  KIN_DEFAULT_QUIET_HOURS,
  quietEndAfter,
  workingAt,
} from "./quietHours.ts";

const IST = "Asia/Kolkata";
const BERLIN = "Europe/Berlin";
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | undefined) =>
  ms === undefined ? undefined : DateTime.formatIso(DateTime.makeUnsafe(ms));
const NIGHT = { days: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" };
const DAY = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };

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

it("the nudge fallback opens when default quiet hours end on the person's clock", () => {
  for (const moment of ["2026-11-16T21:59:50Z", "2026-11-17T01:29:50Z"])
    assert.strictEqual(
      iso(quietEndAfter(KIN_DEFAULT_QUIET_HOURS, IST, at(moment))),
      "2026-11-17T01:30:00.000Z",
      moment,
    );
});

it("isQuiet checks quiet hours on the person's own clock, including spans across midnight", () => {
  assert.isTrue(isQuiet(at("2026-11-16T22:00:00Z"), "UTC", KIN_DEFAULT_QUIET_HOURS));
  assert.isTrue(isQuiet(at("2026-11-17T06:59:00Z"), "UTC", KIN_DEFAULT_QUIET_HOURS));
  assert.isFalse(isQuiet(at("2026-11-17T07:00:00Z"), "UTC", KIN_DEFAULT_QUIET_HOURS));
  assert.isTrue(isQuiet(at("2026-11-17T00:00:00Z"), IST, { from: "05:00", to: "13:00" }));
  assert.isFalse(isQuiet(at("2026-11-17T08:30:00Z"), IST, { from: "05:00", to: "13:00" }));
});
