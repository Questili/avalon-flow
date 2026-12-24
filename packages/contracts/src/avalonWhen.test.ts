import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  formatAvalonWhen,
  AVALON_TEXT_LOCALE,
  avalonDayName,
  avalonDueElsewhere,
  avalonEndsWithDay,
  avalonInstantOf,
  avalonWhenParts,
} from "./avalonWhen.ts";

// The same hour read "3:00 pm" in budget lines and "15:00" in prompts and away notes.
const AT = Date.UTC(2026, 10, 17, 9, 30);
const ZONE = "Asia/Kolkata";

describe("one way to write a day and a time", () => {
  it.each([
    ["en-GB", "15:00", "Tue 17 Nov", "Tue 17 Nov, 15:00"],
    ["en-US", "3:00 PM", "Tue, Nov 17", "Tue, Nov 17, 3:00 PM"],
    ["en-IN", "3:00 pm", "Tue, 17 Nov", "Tue, 17 Nov, 3:00 pm"],
  ])("%s keeps its own clock: %s", (locale, time, day, dayTime) => {
    expect(formatAvalonWhen(AT, "time", { zone: ZONE, locale })).toBe(time);
    expect(formatAvalonWhen(AT, "day", { zone: ZONE, locale })).toBe(day);
    expect(formatAvalonWhen(AT, "dayTime", { zone: ZONE, locale })).toBe(dayTime);
  });

  it("writes server text in one locale, two-digit 24-hour", () => {
    expect(
      formatAvalonWhen(Date.UTC(2026, 10, 17, 3, 35), "time", {
        zone: ZONE,
        locale: AVALON_TEXT_LOCALE,
      }),
    ).toBe("09:05");
  });

  it("names a day as the company writes it, and finds it again in a title whoever wrote it", () => {
    const moment = "2026-01-05T15:46";
    expect(["en-GB", "en-US", "en-ZA"].map((locale) => avalonDayName(moment, locale))).toEqual([
      "5 Jan 2026 15:46",
      "Jan 5, 2026 3:46 PM",
      "05 Jan 2026 15:46",
    ]);
    for (const locale of ["en-GB", "en-US", "en-ZA", "en-IN", "en-CA"]) {
      expect(avalonEndsWithDay(`Visit, ${avalonDayName(moment, locale)}`, moment)).toBe(true);
      expect(avalonEndsWithDay(avalonDayName("2026-05-01T15:46", locale), moment)).toBe(false);
    }
  });

  it("finds when a company's time comes, on both days its clocks change", () => {
    const comes = (moment: string, zone: string) =>
      DateTime.formatIso(DateTime.makeUnsafe(avalonInstantOf(moment, zone))).slice(0, 16);
    // New York goes from 02:00 to 03:00 on 14 March 2027, and has 01:00 to 02:00 twice on 7 November.
    expect(
      ["2027-03-14T01:59", "2027-03-14T02:30", "2027-03-14T03:00", "2027-11-07T01:30"].map((one) =>
        comes(one, "America/New_York"),
      ),
    ).toEqual(["2027-03-14T06:59", "2027-03-14T07:00", "2027-03-14T07:00", "2027-11-07T05:30"]);
    // Lord Howe moves by half an hour.
    expect(comes("2027-10-03T02:15", "Australia/Lord_Howe")).toBe("2027-10-02T15:30");
  });

  it("names the company's zone to a reader on another clock, and whose day it is there", () => {
    const due = (reader: string, now: string, company = "America/New_York") => {
      const said = avalonDueElsewhere(
        "2027-03-13T17:00",
        company,
        reader,
        Date.parse(now),
        "en-US",
      );
      return said && [said.zone, said.day, said.sameDay];
    };
    // Tomorrow for both; then today in New York, and still tomorrow in Kolkata.
    expect(due("Pacific/Auckland", "2027-03-13T04:30Z")).toEqual([
      "Eastern Time",
      "2027-03-14",
      true,
    ]);
    expect(due("Asia/Kolkata", "2027-03-13T10:00Z")).toEqual(["Eastern Time", "2027-03-14", false]);
    expect(due("America/Toronto", "2027-03-13T10:00Z")).toBeUndefined();
    expect(due("Asia/Calcutta", "2027-03-13T10:00Z", "Asia/Kolkata")).toBeUndefined();
  });

  it("reads an instant's calendar fields in a zone", () => {
    expect(avalonWhenParts(AT, ZONE)).toEqual({
      year: 2026,
      month: 11,
      day: 17,
      hour: 15,
      minute: 0,
      second: 0,
      weekday: "Tue",
      isoDay: "2026-11-17",
    });
  });
});
