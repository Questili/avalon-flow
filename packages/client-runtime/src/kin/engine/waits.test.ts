import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  kinOpenApply,
  kinOpenDiff,
  type KinEngineWaitItem,
  type KinOpenRead,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { kinOpenNeeds } from "../kinOpenList.ts";
import { makeKinBarOrder } from "./barOrder.ts";
import type { KinEngineShown } from "./hooks.ts";
import { kinBarOrder, kinSpacePlaces } from "./places.ts";
import {
  kinOpenSpaceCounts,
  kinOpenSpaceWaitCount,
  kinOpenSpaceWaits,
  kinOpenSpaceWaitsSummary,
  kinSpaceWaitDetail,
  kinWaitingBannerWithSpaces,
} from "./waits.ts";

const AS_OF = DateTime.makeUnsafe("2026-12-22T10:00:00.000Z");
const NOW = DateTime.toDateUtc(AS_OF);

const item = (over: Partial<KinEngineWaitItem> = {}): KinEngineWaitItem => ({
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
  items: ReadonlyArray<KinEngineWaitItem>,
  counts?: Partial<KinOpenRead["counts"]>,
): KinOpenRead => {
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
    expect(kinOpenSpaceWaits(first)).toEqual([a]);
    expect(kinOpenSpaceWaitCount(first)).toBe(3);
    expect(kinOpenSpaceCounts(first)).toEqual({ clinic: 2, tasks: 1 });
    expect(kinOpenSpaceWaitsSummary(first)).toEqual({
      items: [a],
      total: 3,
      bySpace: { clinic: 2, tasks: 1 },
    });

    const second = readWith([a, b]);
    const diff = kinOpenDiff(first, second);
    expect(diff).not.toBeNull();
    expect(kinOpenApply(first, diff!)).toEqual(second);

    // Changing only per-Space counts still produces a diff.
    const countsOnly = readWith([a, b], { spaces: { clinic: 1, tasks: 2 } });
    expect(kinOpenDiff(second, countsOnly)).not.toBeNull();
  });

  it("formats plain subtitles and feeds kinOpenNeeds and Waiting on you banner", () => {
    const late = item({ say: "See patient" });
    const todayTimed = item({
      by: "2026-12-22T14:30",
      late: false,
      dueToday: true,
    });
    const undated = item({ by: undefined, late: false, dueToday: false });

    expect(kinSpaceWaitDetail(late, NOW)).toContain("Clinic · Late · Due ");
    expect(kinSpaceWaitDetail(late, NOW)).toContain("See patient");
    expect(kinSpaceWaitDetail(todayTimed, NOW)).toBe("Clinic · Due today at 14:30");
    expect(kinSpaceWaitDetail(undated, NOW)).toBe("Clinic");

    const listed = kinOpenNeeds(readWith([late]), {
      owed: null,
      chats: [],
      agentNames: new Map(),
      names: { me: KinPersonId.make("dev"), people: new Map(), agents: new Map(), zone: "UTC" },
      now: NOW,
    });
    expect(listed.needs).toEqual([
      {
        id: "space:bookings:1:waits",
        kind: "space",
        title: "Asha",
        detail: kinSpaceWaitDetail(late, NOW),
        late: true,
        open: { type: "space", space: "clinic", recordId: "bookings:1" },
      },
    ]);

    expect(kinWaitingBannerWithSpaces(null, 0)).toBeNull();
    expect(kinWaitingBannerWithSpaces(null, 2)).toEqual({
      count: 2,
      summary: "2 in Spaces",
      accessibilityLabel: "Waiting on you, 2 in Spaces",
    });
    expect(
      kinWaitingBannerWithSpaces(
        {
          count: 1,
          summary: "1 question",
          accessibilityLabel: "Waiting on you, 1 item: 1 question",
        },
        2,
      ),
    ).toEqual({
      count: 3,
      summary: "1 question · 2 in Spaces",
      accessibilityLabel: "Waiting on you, 1 item: 1 question. 2 in Spaces",
    });
  });
});

it("starts the bar with what waits most, a place counting what it holds, and never moves a held one", () => {
  const card = (space: string, inside?: string, paused = false) => ({
    space,
    name: space,
    paused,
    ...(inside === undefined ? {} : { inside: { space: inside, name: inside } }),
  });
  const places = kinSpacePlaces([
    card("contacts"),
    card("offers"),
    card("books"),
    card("bills", "books"),
    card("costs", "books"),
    card("old", undefined, true),
    card("todo"),
  ]);
  const waits = { contacts: 4, offers: 1, bills: 7, costs: 5, old: 40, todo: 13 };
  const order = kinBarOrder(places, waits);
  expect(order).toEqual(["todo", "books", "contacts", "offers", "old"]);
  // Finishing most of it leaves the tabs where they are; a Space that is gone makes room.
  expect(kinBarOrder(places, { contacts: 4 }, order)).toEqual(order);
  expect(kinBarOrder(places.slice(0, 3), { contacts: 4 }, ["todo", "books"])).toEqual([
    "books",
    "contacts",
    "offers",
  ]);
  // Nothing waits: the place that holds others, then the list's own order.
  expect(kinBarOrder(places, {})).toEqual(["books", "contacts", "offers", "todo", "old"]);
});

it("decides the bar once what waits is known, and keeps to it while the bar is shown", () => {
  const target = { environmentId: EnvironmentId.make("env"), orgId: KinOrgId.make("org") };
  const spaces = ["contacts", "todo"].map((space) => ({ space, name: space, paused: false }));
  const streamed = Atom.make<boolean | null>(null);
  const live = Atom.make<AsyncResult.AsyncResult<KinOpenRead, unknown>>(AsyncResult.initial());
  const open = (counts: Record<string, number>) =>
    AsyncResult.success({ rows: [], counts: { spaces: counts } } as unknown as KinOpenRead);
  const at = makeKinBarOrder({ openStreamed: () => streamed, openLive: () => live } as never, () =>
    Atom.make({ spaces, drafts: [] } as unknown as KinEngineShown),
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
