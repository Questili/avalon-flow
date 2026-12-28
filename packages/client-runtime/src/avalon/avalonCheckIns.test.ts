import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { AvalonBrief, AvalonCheckIn } from "@t3tools/contracts";

import {
  avalonBriefLine,
  avalonBriefProblem,
  avalonBriefSave,
  avalonBriefTitle,
  avalonBriefTurnsOff,
  avalonCheckInDays,
  avalonCheckInName,
  avalonCheckInTimeHelp,
  avalonBriefSheetFields,
  avalonClockChoices,
  avalonWeeklyBrief,
} from "./avalonCheckIns.ts";

describe("avalonCheckInDays", () => {
  it.each([
    [[1, 2, 3, 4, 5], "Weekdays"],
    [[0, 1, 2, 3, 4, 5, 6], "Every day"],
    [[6, 0], "Weekends"],
    [[1], "Mondays"],
    [[0, 3, 1], "Mon, Wed, Sun"],
  ])("%j reads %s", (days, label) => {
    expect(avalonCheckInDays(days)).toBe(label);
  });
});

describe("a moved check-in's time", () => {
  // Friday 20 Nov 2026, 9:12 AM in Kolkata.
  const now = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-20T03:42:00.000Z"));
  const help = (at: string, change: { days?: number[]; around?: boolean; was?: string } = {}) =>
    avalonCheckInTimeHelp(
      { at, days: change.days ?? [0, 1, 2, 3, 4, 5, 6], around: change.around },
      change.was === undefined ? "09:30" : change.was,
      "Asia/Kolkata",
      now,
    );

  it("says when it starts once today's time has passed, and nothing extra otherwise", () => {
    expect(help("08:15")).toBe("That time has passed today, so it starts tomorrow.");
    expect(help("08:15", { around: true })).toBe(
      "Around 8:15 AM. That time has passed today, so it starts tomorrow.",
    );
    expect(help("08:15", { days: [1, 2, 3, 4, 5] })).toBe(
      "That time has passed today, so it starts on Monday.",
    );
    // An "around" time opens five minutes early, so today's run is already gone by then.
    expect(help("09:15", { around: true })).toMatch(/starts tomorrow/);
    expect(help("09:15")).toBeUndefined();
    // Not moved, or not due today: nothing to explain.
    expect(help("08:15", { was: "08:15" })).toBeUndefined();
    expect(help("08:15", { days: [1] })).toBeUndefined();
    expect(help("")).toBeUndefined();
  });
});

describe("a check-in's name in the company's list", () => {
  const checkIn = (scheduleId: string, title: string) =>
    ({ scheduleId, title }) as Pick<AvalonCheckIn, "scheduleId" | "title">;

  it("names the seeded evening one as Your check-ins does, and keeps any name someone gave", () => {
    expect(avalonCheckInName(checkIn("checkin-evening", "Evening summary"))).toBe(
      "Evening check-in",
    );
    expect(avalonCheckInName(checkIn("checkin-evening", "Day's wrap"))).toBe("Day's wrap");
    expect(avalonCheckInName(checkIn("checkin-morning", "Morning check-in"))).toBe(
      "Morning check-in",
    );
    expect(avalonCheckInName(checkIn("own-1", "Evening summary"))).toBe("Evening summary");
  });
});

describe("a brief", () => {
  const morning = {
    kind: "morning",
    at: "09:30",
    days: [0, 1, 2, 3, 4, 5, 6],
    around: true,
    on: true,
  } as const;
  it("reads its time and days, and says when it is off", () => {
    // On the reader's clock, as chats write times.
    expect(avalonBriefLine(morning, "en-IN")).toBe("Around 9:30 am · Every day");
    expect(avalonBriefLine(morning, "en-US")).toBe("Around 9:30 AM · Every day");
    expect(avalonBriefLine(morning, "en-GB")).toBe("Around 09:30 · Every day");
    expect(
      avalonBriefLine(
        { ...morning, kind: "evening", at: "18:30", days: [1, 2, 3, 4, 5], on: false },
        "en-US",
      ),
    ).toBe("Off · Around 6:30 PM · Weekdays");
    const page = { ...morning, at: "08:00", days: [1, 2, 3, 4, 5], around: false, page: true };
    expect(avalonBriefLine({ ...page, on: false }, "en-GB")).toBe("Off · 08:00 · Weekdays");
    expect([avalonBriefTitle(morning), avalonBriefTitle(page)]).toEqual([
      "Morning check-in",
      "Morning message",
    ]);
    // The owner's morning check-in always comes; a teammate's own message can be off.
    const kinds: ReadonlyArray<Pick<AvalonBrief, "kind" | "page">> = [
      morning,
      { kind: "evening" },
      page,
    ];
    expect(kinds.map((one) => avalonBriefTurnsOff(one))).toEqual([false, true, true]);
  });
  it.each([
    [{ at: "07:45", days: [1] }, null],
    [{ at: "7:45", days: [1] }, "Set a time such as 09:30."],
    [{ at: "07:45", days: [] }, "Pick at least one day."],
  ])("%j can be saved: %s", (draft, problem) => {
    expect(avalonBriefProblem(draft)).toBe(problem);
  });
  it.each([
    [{ at: "07:45" }, ["at"]],
    // The phone adds a day at the end: the same days in another order are no change.
    [{ days: [1, 2, 3, 4, 5, 6, 0] }, []],
    [{ days: [1, 2] }, ["days"]],
    [{ on: false }, ["on"]],
  ])("a save of %j names only %j as changed", (change, changed) => {
    expect(avalonBriefSave(morning, { ...morning, ...change }).changed).toEqual(changed);
  });
});

describe("the phone's brief sheet", () => {
  const checkIn = (scheduleId: string, numbers?: AvalonCheckIn["numbers"]) =>
    ({ scheduleId, ...(numbers === undefined ? {} : { numbers }) }) as unknown as AvalonCheckIn;
  it("lists the weekly brief with the briefs, and leaves every other check-in to its agent", () => {
    const company = ["checkin-morning", "sched-1", "checkin-weekly"].map((id) => checkIn(id));
    expect(avalonWeeklyBrief(company)?.scheduleId).toBe("checkin-weekly");
    expect(avalonWeeklyBrief(company.slice(0, 2))).toBeNull();
  });
  it("holds on or off, the time and the days; never a name, what it's for or Remove", () => {
    expect(avalonBriefSheetFields({ brief: { kind: "morning" } })).toEqual(["time", "days"]);
    expect(avalonBriefSheetFields({ brief: { kind: "morning", page: true } })).toEqual([
      "on",
      "time",
      "days",
    ]);
    expect(avalonBriefSheetFields({ brief: { kind: "evening" } })).toEqual(["on", "time"]);
    expect(avalonBriefSheetFields({ checkIn: checkIn("checkin-weekly", ["pipeline"]) })).toEqual([
      "on",
      "time",
      "days",
      "pipeline",
    ]);
    expect(avalonBriefSheetFields({ checkIn: checkIn("sched-1") })).toEqual(["on", "time", "days"]);
  });
  it("offers each half hour, keeping a time set between them", () => {
    const grid = avalonClockChoices("09:30");
    expect([grid.length, grid[0], grid.at(-1)]).toEqual([48, "00:00", "23:30"]);
    const kept = avalonClockChoices("07:45");
    expect(kept.length).toBe(49);
    expect(kept.slice(15, 18)).toEqual(["07:30", "07:45", "08:00"]);
  });
});
