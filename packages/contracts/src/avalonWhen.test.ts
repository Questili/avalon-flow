import { describe, expect, it } from "vite-plus/test";

import {
  formatAvalonLate,
  formatAvalonWhen,
  AVALON_TEXT_LOCALE,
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

  // V27: a task due in 1999 read "244382 hours past due".
  it.each([
    [0, "for under an hour"],
    [1, "for 1 hour"],
    [47, "for 47 hours"],
    [48, "for 2 days"],
    [59 * 24 + 23, "for 59 days"],
    [60 * 24, "since 18 Sept 2026"],
  ])("writes %i hours late as %s", (hours, text) => {
    const from = AT - 60 * 24 * 3_600_000;
    expect(
      formatAvalonLate(from, from + hours * 3_600_000, { zone: ZONE, locale: AVALON_TEXT_LOCALE }),
    ).toBe(text);
  });
  it("names the day a long-late thing began", () => {
    expect(
      formatAvalonLate(Date.UTC(1999, 0, 1, 6), AT, { zone: ZONE, locale: AVALON_TEXT_LOCALE }),
    ).toBe("since 1 Jan 1999");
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
