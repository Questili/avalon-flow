// oxlint-disable effecttsgo/global-date -- Fixed instants stand in for the reader's clock.
import {
  AvalonConnectionId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  type AvalonCalendarEvent,
  type AvalonCalendarSource,
  type AvalonDateRow,
  type AvalonRecord,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonDatesMonth, avalonMonthCellLabel } from "./avalonDates.ts";
import { avalonNextWeekStart } from "./avalonDays.ts";
import type { AvalonWorkNames } from "./avalonWork.ts";

const rhea = AvalonPersonId.make("person-rhea-7f3a");
const own = AvalonConnectionId.make("conn-google-rhea-01");
const company = AvalonConnectionId.make("conn-ms-tidewater-02");
const sources: ReadonlyArray<AvalonCalendarSource> = [
  {
    connectionId: own,
    service: "google",
    account: "rhea@tidewater.example",
    company: false,
    status: "ok",
  },
  {
    connectionId: company,
    service: "microsoft",
    account: "office@tidewater.example",
    company: true,
    status: "ok",
  },
];
const event = (patch: Partial<AvalonCalendarEvent>): AvalonCalendarEvent => ({
  connectionId: own,
  id: "evt-1",
  title: "Tidewater Freight review",
  start: "2026-11-27",
  end: "2026-11-28",
  allDay: true,
  zone: null,
  link: null,
  repeats: false,
  ...patch,
});
const where = (zone: string, readerZone?: string): AvalonWorkNames => ({
  people: new Map(),
  agents: new Map(),
  me: rhea,
  zone,
  ...(readerZone === undefined ? {} : { readerZone }),
});
const now = new Date("2026-11-20T06:00:00.000Z");
const calendarOf = (...events: ReadonlyArray<AvalonCalendarEvent>) => ({ sources, events });
const record = (patch: Partial<AvalonRecord> = {}): AvalonRecord => ({
  recordId: AvalonRecordId.make("rec-1"),
  orgId: AvalonOrgId.make("org-tidewater"),
  key: "W-1",
  title: "Book the Tidewater Freight trucks",
  state: "open",
  waitingOn: null,
  owner: { _tag: "person", personId: rhea },
  category: null,
  side: "ours",
  dueAt: null,
  dueAllDay: false,
  late: false,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-10T08:00:00.000Z",
  updatedAt: "2026-11-10T08:00:00.000Z",
  closedAt: null,
  ...patch,
});
const dated = (key: string, at: string, allDay: boolean): AvalonDateRow => ({
  record: record({ key, dueAt: at, dueAllDay: allDay }),
  listName: "Work",
  stateLabel: "Not started",
  kind: "due",
  label: "Due",
  at,
  allDay,
});

describe("calendar events beside Work dates", () => {
  // A screen reader hears a day as words, the grid's own calendar day whatever the device's zone.
  it.each([
    ["2026-11-27", "Friday, November 27, 5 entries"],
    ["2026-11-20", "Friday, November 20, Today"],
    ["2026-11-30", "Monday, November 30"],
    ["2026-12-01", "Tuesday, December 1"],
  ])("names %s in words", (day, label) => {
    const rows = [
      dated("W-9", "2026-11-27T09:00:00.000Z", false),
      dated("W-1", "2026-11-27T00:00:00.000Z", true),
    ];
    const events = calendarOf(
      event({ id: "evt-ten", start: "2026-11-27T10:00:00.000Z", end: null, allDay: false }),
      event({ id: "evt-eight", start: "2026-11-27T08:00:00.000Z", end: null, allDay: false }),
      event({ id: "evt-day" }),
    );
    const cell = avalonDatesMonth("2026-11", rows, where("Pacific/Kiritimati", "UTC"), now, events)
      .weeks.flat()
      .find((one) => one.day === day)!;
    expect(avalonMonthCellLabel(cell)).toBe(label);
  });
});

it.each([
  ["Friday, a plain weekend", "2026-12-25", {}, "2026-12-28"],
  ["Monday: a week on, not today", "2026-12-28", {}, "2027-01-04"],
  ["that Monday is a holiday", "2026-12-25", { holidays: ["2026-12-28"] }, "2026-12-29"],
  ["Friday and Saturday off", "2026-12-24", { daysOff: [5, 6] }, "2026-12-27"],
  ["only Sunday off", "2026-12-25", { daysOff: [0] }, "2026-12-28"],
  ["a day off in the middle too", "2026-12-25", { daysOff: [0, 3, 6] }, "2026-12-28"],
  ["a midweek break is not a new week", "2026-12-28", { daysOff: [0, 3, 6] }, "2027-01-04"],
  ["never closed", "2026-12-25", { daysOff: [] }, "2026-12-28"],
])("starts the next week: %s", (_, today, closed, start) => {
  expect(avalonNextWeekStart(today, closed)).toBe(start);
});
