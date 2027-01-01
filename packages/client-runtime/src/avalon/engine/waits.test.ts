import type { AvalonBellItem } from "@t3tools/contracts/avalonBell";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import {
  avalonOpenApply,
  avalonOpenDiff,
  type AvalonOpenRead,
} from "@t3tools/contracts/avalonOpen";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { makeAvalonBarOrder } from "./barOrder.ts";
import { avalonCellText } from "./cells.ts";
import type { AvalonEngineShown } from "./hooks.ts";
import { avalonBarOrder, avalonSpacePlaces } from "./places.ts";
import {
  avalonAskedRecord,
  avalonAskedNews,
  avalonOpenSpaceCounts,
  avalonOpenSpaceWaitCount,
  avalonOpenSpaceWaits,
  avalonOpenSpaceWaitsSummary,
  avalonNewsLine,
  avalonSpaceWaitDetail,
  avalonSpaceWaitName,
  avalonSpaceWaitParts,
  avalonSpaceWaitRows,
} from "./waits.ts";

const AS_OF = DateTime.makeUnsafe("2026-12-22T10:00:00.000Z");

const item = (over: Partial<AvalonEngineWaitItem> = {}): AvalonEngineWaitItem => ({
  space: "clinic",
  spaceName: "Clinic",
  kind: "bookings",
  kindLabel: "Booking",
  recordId: "bookings:1",
  wait: "waits",
  title: "Asha",
  by: "2026-12-20",
  late: true,
  dueToday: false,
  ...over,
});

const readWith = (
  items: ReadonlyArray<AvalonEngineWaitItem>,
  counts?: Partial<AvalonOpenRead["counts"]>,
): AvalonOpenRead => {
  const spaces: Record<string, number> = {};
  for (const one of items) spaces[one.space] = (spaces[one.space] ?? 0) + 1;
  return {
    asOf: AS_OF,
    counts: {
      needsYou: items.length,
      waiting: 0,
      spaceWaits: items.length,
      spaces,
      ...counts,
    },
    rows: items.map((wait) => ({
      id: `space:${wait.recordId}:${wait.wait}`,
      late: wait.late,
      item: { _tag: "spaceWait", wait },
    })),
  };
};

describe("client-runtime engine waits helpers", () => {
  it("names the company's zone on Home and on the record's page, for a reader elsewhere", () => {
    const by = "2026-12-22T17:00";
    const zone = "America/New_York";
    const said = (readerZone: string, at: string) => {
      const now = Date.parse(at);
      return [
        avalonSpaceWaitParts(item({ by, zone, late: false, dueToday: true }), {
          now,
          readerZone,
          locale: "en-US",
        }).due?.replace(/\u202f/g, " "),
        avalonCellText({ _tag: "date", time: true }, by, {
          now,
          zone,
          readerZone,
          locale: "en-US",
        })?.replace(/\u202f/g, " "),
      ];
    };
    const noon = "2026-12-22T17:00Z";
    expect(said(zone, noon)).toEqual(["Due today at 5:00 PM", "Today, 5:00 PM"]);
    expect(said("America/Los_Angeles", noon)).toEqual([
      "Due today at 5:00 PM Eastern Time",
      "Today, 5:00 PM Eastern Time",
    ]);
    // Today in New York is still tomorrow in Kolkata, so neither says "today".
    expect(said("Asia/Kolkata", noon)).toEqual([
      "Due Dec 22 at 5:00 PM Eastern Time",
      "Dec 22, 5:00 PM Eastern Time",
    ]);
  });

  it.each([
    // [due, now, late, day]: days are counted on the company's calendar, here Kolkata's.
    ["2026-12-20", "2027-01-01T09:00Z", "12 days late", "due Dec 20"],
    ["2026-12-31", "2027-01-01T09:00Z", "1 day late", "due Dec 31"],
    ["2027-01-01", "2027-01-01T09:00Z", null, "Due today"],
    ["2026-01-01", "2027-01-01T09:00Z", "365 days late", "due Jan 1, 2026"],
    ["2027-01-03", "2027-01-01T09:00Z", null, "Due Jan 3"],
    // The new year has begun where the company is, and nowhere west of it.
    ["2027-01-03", "2026-12-31T19:00Z", null, "Due Jan 3"],
    // New Year's Day has begun in Kolkata, not yet in Los Angeles or London.
    ["2026-12-31", "2026-12-31T19:00Z", "1 day late", "due Dec 31"],
    ["2026-12-31", "2026-12-31T18:00Z", null, "Due today"],
    ["2026-12-31T16:00", "2027-01-01T09:00Z", "1 day late", "due Dec 31, 4:00 PM"],
    ["2027-01-01T11:00", "2027-01-01T09:00Z", "Late", "due today, 11:00 AM"],
  ])("says %s at %s as %s, %s", (by, at, late, due) => {
    const isTimed = by.length > 10;
    const zone = "Asia/Kolkata";
    for (const readerZone of isTimed ? [zone] : [zone, "America/Los_Angeles", "Pacific/Auckland"])
      expect(
        avalonSpaceWaitParts(
          item({
            by,
            ...(isTimed ? { zone } : {}),
            late: late !== null,
            dueToday: due === "Due today",
            of: "Orbit Dental Care",
          }),
          { now: Date.parse(at), zone, readerZone, locale: "en-US" },
        ),
      ).toMatchObject({ late, due, rest: expect.stringContaining("Orbit Dental Care") });
  });

  it("goes by the host's word for late until the company's zone is known", () => {
    const now = Date.parse("2027-01-01T12:00Z");
    const late = (by: string, isLate: boolean) =>
      avalonSpaceWaitParts(item({ by, late: isLate }), { now, locale: "en-US" });
    expect(late("2026-12-20", true)).toMatchObject({ late: "12 days late", due: "due Dec 20" });
    // This reader's own day is the other side of midnight from the company's.
    expect(late("2026-12-30", false)).toMatchObject({ late: null, due: "Due Dec 30, 2026" });
    expect(late("2027-01-03", true)).toMatchObject({ late: "Late", due: "due Jan 3" });
  });

  it("says an update is late in the words of its record's own row", () => {
    const at = { now: Date.parse("2027-01-01T09:00Z"), zone: "Asia/Kolkata", locale: "en-US" };
    const news = {
      seq: 1,
      unread: true,
      title: "INV/26-27/001",
      line: "Orbit Dental Care · Was due 20 Dec 2026",
      due: { by: "2026-12-20", late: true, dueToday: false, of: "Orbit Dental Care" },
    } as unknown as AvalonBellItem;
    const { late, due } = avalonSpaceWaitParts(item({ by: "2026-12-20" }), at);
    expect(avalonNewsLine(news, at)).toEqual({
      title: news.title,
      late,
      rest: `${due} · Orbit Dental Care`,
    });
    expect(avalonNewsLine({ ...news, said: "Rhea gave it to you" }, at).rest).toBe(
      "due Dec 20 · Orbit Dental Care · Rhea gave it to you",
    );
    expect(avalonNewsLine(news, { ...at, locale: "de" }).rest).toContain("20. Dez.");
    const { due: _, ...older } = news;
    expect(avalonNewsLine(older, at)).toEqual({ title: news.title, late: null, rest: news.line });
    // Known only by its number, it is headed by whom it is for.
    const headed = { by: "2026-12-20", late: true, dueToday: false, for: "Orbit Dental Care" };
    expect(avalonNewsLine({ ...news, due: headed }, at)).toEqual({
      title: "Orbit Dental Care",
      late,
      rest: `${due} · INV/26-27/001`,
    });
  });

  it("heads a numbered record by whom it is for, its number beside it", () => {
    const at = { now: Date.parse("2027-01-01T09:00Z"), zone: "Asia/Kolkata", locale: "en-US" };
    const bill = item({ title: "INV/26-27/001", of: "Orbit Dental Care", say: "Invoice due" });
    // An older host doesn't say that its title is only a number.
    expect(avalonSpaceWaitName(bill).title).toBe("INV/26-27/001");
    const numbered = { ...bill, for: "Orbit Dental Care" };
    expect(avalonSpaceWaitName(numbered).title).toBe("Orbit Dental Care");
    expect(avalonSpaceWaitDetail(numbered, at)).toBe(
      "12 days late · due Dec 20 · INV/26-27/001 · Clinic · Invoice due",
    );
    expect(avalonAskedRecord(numbered, at)).toMatchObject({
      title: "Orbit Dental Care",
      detail: "12 days late · due Dec 20 · INV/26-27/001 · Invoice due",
    });
  });

  it("extracts space waits, uncapped totals, per-Space badge counts, and diff/apply updates", () => {
    const a = item({ space: "clinic", recordId: "bookings:1", title: "Asha", late: true });
    const b = item({
      space: "tasks",
      spaceName: "Tasks",
      kind: "tasks",
      kindLabel: "Task",
      recordId: "tasks:2",
      title: "Send deck",
      by: "2026-12-22",
      late: false,
      dueToday: true,
    });
    const first = readWith([a], { spaceWaits: 3, spaces: { clinic: 2, tasks: 1 } });
    expect(avalonOpenSpaceWaits(first)).toEqual([a]);
    // The number is the rows Home shows for what was sent, not what is counted elsewhere.
    expect(avalonOpenSpaceWaitCount(first)).toBe(1);
    expect(avalonOpenSpaceCounts(first)).toEqual({ clinic: 2, tasks: 1 });
    expect(avalonOpenSpaceWaitsSummary(first)).toEqual({
      items: [a],
      asked: new Map(),
      total: 1,
      bySpace: { clinic: 2, tasks: 1 },
      batches: [],
    });

    const second = readWith([a, b]);
    const diff = avalonOpenDiff(first, second);
    expect(diff).not.toBeNull();
    expect(avalonOpenApply(first, diff!)).toEqual(second);

    // One an open question is about is said on that question's row, not on a second one.
    const under = { ...b, asked: "w1" };
    expect(avalonOpenSpaceWaitCount(readWith([a, under]))).toBe(1);
    expect(avalonOpenSpaceWaitsSummary(readWith([a, under]))).toMatchObject({
      items: [a],
      asked: new Map([["w1", under]]),
      bySpace: { clinic: 1, tasks: 0 },
    });
    expect(avalonAskedRecord(under, { now: Date.parse("2026-12-22T09:00Z"), zone: "UTC" })).toEqual(
      {
        space: "tasks",
        recordId: "tasks:2",
        title: "Send deck",
        detail: "Due today",
      },
    );
    const news = (key: string, unread = true) =>
      ({
        seq: 1,
        unread,
        said: "Rhea gave it to you",
        to: { _tag: "record", key },
      }) as AvalonBellItem;
    const home = avalonAskedNews(new Map([["w1", under]]), [news("tasks:2"), news("tasks:9")]);
    expect(home.told).toEqual([news("tasks:9")]);
    expect(home.asked.get("w1")?.say).toBe("Rhea gave it to you");
    // Once the record was opened, the row says what it waits for again.
    const read = avalonAskedNews(new Map([["w1", under]]), [news("tasks:2", false)]);
    expect(read.asked.get("w1")).toEqual(under);
    expect(read.told).toEqual([]);

    // Changing only per-Space counts still produces a diff.
    const countsOnly = readWith([a, b], { spaces: { clinic: 1, tasks: 2 } });
    expect(avalonOpenDiff(second, countsOnly)).not.toBeNull();
  });
});

it("folds a long run of the same request, so what comes after it is still in sight", () => {
  const fees = Array.from({ length: 9 }, (_, i) => item({ recordId: `dues:${i}`, kind: "dues" }));
  const one = item({ recordId: "problems:1", kind: "problems", space: "support" });
  const rows = avalonSpaceWaitRows([...fees, one], new Set(), {});
  expect(
    rows.map((row) =>
      row._tag === "rest" ? row.count : row._tag === "wait" ? row.item.recordId : row.title,
    ),
  ).toEqual(["dues:0", "dues:1", "dues:2", 6, "problems:1"]);
  const rest = rows.find((row) => row._tag === "rest")!;
  expect(avalonSpaceWaitRows([...fees, one], new Set([rest.key]), {})).toHaveLength(10);
  expect(avalonSpaceWaitRows(fees.slice(0, 5), new Set(), {})).toHaveLength(5);
  // More wait there than were sent: no number is better than a wrong one.
  const cut = avalonSpaceWaitRows([...fees, one], new Set(), { [fees[0]!.space]: 240 });
  expect(cut.find((row) => row._tag === "rest")?.count).toBeNull();
});

it("shows many alike without a day of their own as one row, and counts what Home shows", () => {
  const { by: _by, ...undated } = item({ late: false, say: "Pay them back", wait: "back" });
  const owed = Array.from({ length: 55 }, (_, i) => ({ ...undated, recordId: `expenses:${i}` }));
  const all = [...owed, item({ recordId: "tasks:1", space: "tasks" })];
  const rows = avalonSpaceWaitRows(all, new Set(), {});
  expect(rows.map((row) => row._tag)).toEqual(["alike", "wait"]);
  expect(rows[0]).toMatchObject({ title: "Pay them back", detail: "55 · Clinic" });
  expect(avalonOpenSpaceWaitCount(readWith(all))).toBe(rows.length);
  expect(avalonSpaceWaitRows(all, new Set([rows[0]!.key]), {})).toHaveLength(56);
  // One of them has a day: it stands by itself, and the rest are still there.
  const mixed = [{ ...item(), ...undated, by: "2026-11-20", recordId: "expenses:late" }, ...owed];
  expect(avalonSpaceWaitRows(mixed, new Set(), {}).map((row) => row._tag)).toEqual([
    "wait",
    "alike",
  ]);
  expect(avalonSpaceWaitRows(mixed.slice(0, 4), new Set(), {})).toHaveLength(4);
});

it("starts the bar with what waits most, a place counting what it holds, and never moves a held one", () => {
  const card = (space: string, inside?: string, paused = false) => ({
    space,
    name: space,
    paused,
    ...(inside === undefined ? {} : { inside: { space: inside, name: inside } }),
  });
  const places = avalonSpacePlaces([
    card("contacts"),
    card("offers"),
    card("books"),
    card("bills", "books"),
    card("costs", "books"),
    card("old", undefined, true),
    card("todo"),
  ]);
  const waits = { contacts: 4, offers: 1, bills: 7, costs: 5, old: 40, todo: 13 };
  const order = avalonBarOrder(places, waits, {});
  expect(order).toEqual(["todo", "books", "contacts", "offers", "old"]);
  // Finishing most of it leaves the tabs where they are; a Space that is gone makes room.
  expect(avalonBarOrder(places, { contacts: 4 }, {}, order)).toEqual(order);
  expect(avalonBarOrder(places.slice(0, 3), { contacts: 4 }, {}, ["todo", "books"])).toEqual([
    "books",
    "contacts",
    "offers",
  ]);
  // Nothing waits: the place that holds others, then the list's own order.
  expect(avalonBarOrder(places, {}, {})).toEqual(["books", "contacts", "offers", "todo", "old"]);
  // Nothing is due yet, but the work is theirs: that goes before a place they only look at.
  expect(avalonBarOrder(places, { offers: 1 }, { todo: 6, offers: 1 })).toEqual([
    "offers",
    "todo",
    "books",
    "contacts",
    "old",
  ]);
});

it("decides the bar once what waits is known, and keeps to it while the bar is shown", () => {
  const target = { environmentId: EnvironmentId.make("env"), orgId: AvalonOrgId.make("org") };
  const spaces = ["contacts", "todo"].map((space) => ({ space, name: space, paused: false }));
  const streamed = Atom.make<boolean | null>(null);
  const live = Atom.make<AsyncResult.AsyncResult<AvalonOpenRead, unknown>>(AsyncResult.initial());
  const open = (counts: Record<string, number>) =>
    AsyncResult.success({ rows: [], counts: { spaces: counts } } as unknown as AvalonOpenRead);
  const at = makeAvalonBarOrder(
    { openStreamed: () => streamed, openLive: () => live } as never,
    () => Atom.make({ spaces, drafts: [] } as unknown as AvalonEngineShown),
  )(target);
  const registry = AtomRegistry.make();
  const seen: Array<ReadonlyArray<string> | null> = [];
  registry.subscribe(at, (order) => seen.push(order), { immediate: true });
  registry.set(streamed, true);
  registry.set(live, open({ todo: 2 }));
  registry.set(live, open({ contacts: 9 }));
  expect(seen).toEqual([null, ["todo", "contacts"]]);
  expect(registry.get(at)).toEqual(["todo", "contacts"]);
});
