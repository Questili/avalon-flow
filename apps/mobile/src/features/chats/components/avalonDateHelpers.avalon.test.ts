import { describe, expect, it } from "vite-plus/test";

import { segmentRows } from "../../../components/ui/segmentFit";
import {
  avalonAwayRangeShortcuts,
  avalonClampIsoDay,
  avalonDaysOffPreset,
  avalonIsoDayEndOfDay,
  avalonIsoDayStartOfDay,
  avalonIsoDayToPickerDate,
  avalonLocalizedWeekdays,
  avalonPickerDateToIsoDay,
  avalonToggleWeekday,
  avalonWeekdaySchedulePreset,
} from "./avalonDateHelpers";

describe("avalonDateHelpers", () => {
  it("converts YYYY-MM-DD to picker Date and back without timezone shift", () => {
    for (const day of ["2026-01-01", "2026-03-08", "2026-06-15", "2026-11-01", "2026-12-31"]) {
      const date = avalonIsoDayToPickerDate(day);
      expect(avalonPickerDateToIsoDay(date)).toBe(day);
      expect(avalonPickerDateToIsoDay(avalonIsoDayStartOfDay(day)!)).toBe(day);
      expect(avalonPickerDateToIsoDay(avalonIsoDayEndOfDay(day)!)).toBe(day);
    }
    expect(avalonClampIsoDay("2026-05-25", "2026-05-01", "2026-05-20")).toBe("2026-05-20");
    expect(avalonClampIsoDay("2026-04-25", "2026-05-01", "2026-05-20")).toBe("2026-05-01");
  });

  it("computes Today, Rest of week, 1 week and 2 weeks away shortcuts respecting daysOff", () => {
    // 2026-05-06 is Wednesday in UTC.
    expect(avalonAwayRangeShortcuts(new Date("2026-05-06T09:00:00Z"), "UTC").shortcuts).toEqual([
      { id: "today", first: "2026-05-06", last: "2026-05-06" },
      { id: "restOfWeek", first: "2026-05-06", last: "2026-05-08" },
      { id: "oneWeek", first: "2026-05-06", last: "2026-05-12" },
      { id: "twoWeeks", first: "2026-05-06", last: "2026-05-19" },
    ]);
    // 2026-05-08 is Friday in UTC; rest of week extends through Sunday.
    expect(avalonAwayRangeShortcuts(new Date("2026-05-08T09:00:00Z"), "UTC").shortcuts[1]).toEqual({
      id: "restOfWeek",
      first: "2026-05-08",
      last: "2026-05-10",
    });
    // Sun–Thu workweek (Fri/Sat off [5, 6]): on Tuesday 2026-05-05, rest of week ends Thursday 2026-05-07.
    expect(
      avalonAwayRangeShortcuts(new Date("2026-05-05T09:00:00Z"), "UTC", [5, 6]).shortcuts[1],
    ).toEqual({
      id: "restOfWeek",
      first: "2026-05-05",
      last: "2026-05-07",
    });
    // Split workweek (Mon/Wed/Fri working, [0, 2, 4, 6] off): Monday and Tuesday both end Friday 2026-05-08.
    expect(
      avalonAwayRangeShortcuts(new Date("2026-05-04T09:00:00Z"), "UTC", [0, 2, 4, 6]).shortcuts[1],
    ).toEqual({
      id: "restOfWeek",
      first: "2026-05-04",
      last: "2026-05-08",
    });
    expect(
      avalonAwayRangeShortcuts(new Date("2026-05-05T09:00:00Z"), "UTC", [0, 2, 4, 6]).shortcuts[1],
    ).toEqual({
      id: "restOfWeek",
      first: "2026-05-05",
      last: "2026-05-08",
    });
  });

  it("toggles weekdays in sorted order and localizes weekday labels", () => {
    expect(avalonToggleWeekday([1, 3, 5], 2)).toEqual([1, 2, 3, 5]);
    expect(avalonToggleWeekday([1, 2, 3, 5], 2)).toEqual([1, 3, 5]);
    expect(avalonWeekdaySchedulePreset([1, 2, 3, 4, 5])).toBe("weekdays");
    expect(avalonWeekdaySchedulePreset([0, 1, 2, 3, 4, 5, 6])).toBe("everyday");
    expect(avalonWeekdaySchedulePreset([1, 3, 5])).toBe("custom");
    expect(avalonDaysOffPreset([0, 6])).toBe("weekends");
    expect(avalonDaysOffPreset([])).toBe("none");
    expect(avalonDaysOffPreset([5, 6])).toBe("custom");

    const french = avalonLocalizedWeekdays("fr");
    expect(french).toHaveLength(7);
    expect(french[0]?.day).toBe(1);
    expect(french[0]?.long.toLowerCase()).toBe("lundi");
    expect(french[0]?.narrow.toLowerCase()).toBe("l");
  });

  it("keeps native SegmentedControl when labels fit at fontScale > 1 and wraps only on overflow", () => {
    const shortOptions = [
      { value: "people", label: "People" },
      { value: "agents", label: "Agents" },
    ];
    expect(segmentRows(shortOptions, 358, 13 * 1.2)).toHaveLength(1);

    const longOptions = [
      { value: "a", label: "Everyone's tasks" },
      { value: "b", label: "Assigned to me" },
      { value: "c", label: "Waiting on team" },
    ];
    expect(segmentRows(longOptions, 288, 13 * 2.2)).toHaveLength(2);
  });
});
