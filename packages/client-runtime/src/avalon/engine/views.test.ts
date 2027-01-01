import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineListBlock, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { avalonAcceptedShows } from "./accepted.ts";
import {
  avalonBoardDrop,
  avalonListCapabilities,
  avalonListMore,
  avalonPagesHeld,
  avalonViewControls,
  avalonViewNarrowed,
  avalonViewQuery,
} from "./lists.ts";
import { spaceLook } from "./spaceLook.ts";
import { avalonStack } from "./stack.ts";
import { avalonLandedList } from "./tabHooks.ts";
import {
  avalonKeptHydration,
  avalonListRead,
  avalonViewBlock,
  avalonViewChoiceKey,
} from "./views.ts";
import { avalonRangeRead, avalonRangeText, avalonRangeUnread, avalonViewLook } from "./viewLook.ts";

it("keeps the same viewer's layout on one host out of another host's list", () => {
  const choice = (host: string) =>
    avalonViewChoiceKey(
      { environmentId: EnvironmentId.make(host), orgId: AvalonOrgId.make("org") },
      "viewer",
      { space: "tasks", screen: "open" },
      "rows",
    );
  expect(choice("one")).not.toBe(choice("two"));
});

const makeBlock = (over: Partial<AvalonEngineListBlock> = {}): AvalonEngineListBlock => ({
  _tag: "list",
  id: "home.team",
  label: "Tasks",
  kind: "tasks",
  views: ["rows"],
  columns: [
    { name: "what", label: "Task", type: { _tag: "text" }, worked: false, editable: true },
    {
      name: "stage",
      label: "Status",
      type: {
        _tag: "choice",
        of: [
          { id: "open", label: "Not started" },
          { id: "doing", label: "In progress" },
          { id: "done", label: "Done" },
        ],
      },
      worked: false,
      editable: false,
    },
    {
      name: "owner",
      label: "Assigned to",
      type: { _tag: "person", many: false },
      worked: false,
      editable: true,
    },
    {
      name: "project",
      label: "Project",
      type: { _tag: "link", kind: "projects", many: false },
      worked: false,
      editable: true,
    },
    {
      name: "due",
      label: "Due",
      type: { _tag: "date", time: false },
      worked: false,
      editable: true,
    },
    {
      name: "value",
      label: "Value",
      type: { _tag: "money" },
      worked: false,
      editable: true,
    },
    {
      name: "notes",
      label: "Notes",
      type: { _tag: "text", long: true },
      worked: false,
      editable: true,
    },
  ],
  can: [
    { id: "start", kind: "tasks", label: "Start", asks: [], confirm: false, to: "doing" },
    {
      id: "finish",
      kind: "tasks",
      label: "Mark done",
      asks: [{ name: "note", label: "Note", type: { _tag: "text" }, need: true }],
      confirm: false,
      to: "done",
    },
    { id: "edit", kind: "tasks", label: "Edit task", asks: [], confirm: false },
  ],
  rows: [],
  count: 0,
  empty: "No tasks yet.",
  ...over,
});

describe("lists & views helpers", () => {
  it("normalizes filters/search and derives filter/sort/group controls and view capabilities", () => {
    const block = makeBlock();
    const controls = avalonViewControls(block);
    // Every shown column is filterable; link and long text are excluded from sort; date is groupable.
    expect(controls.filter.map((c) => c.name)).toEqual([
      "what",
      "stage",
      "owner",
      "project",
      "due",
      "value",
      "notes",
    ]);
    expect(controls.sort.map((c) => c.name)).toEqual(["what", "stage", "owner", "due", "value"]);
    expect(controls.group.map((c) => c.name)).toEqual(["stage", "owner", "project", "due"]);
    // An amount that can hold several currencies has no order.
    const mixed = block.columns.map((c) =>
      c.name === "value" ? { ...c, type: { _tag: "money" as const, mixed: true } } : c,
    );
    expect(avalonViewControls({ columns: mixed }).sort.map((c) => c.name)).not.toContain("value");

    const caps = avalonListCapabilities(block);
    expect(caps.views).toEqual(["rows", "board", "calendar", "table"]);
    expect(caps.boardBy).toBe("stage");
    expect(caps.calendarOn).toBe("due");

    // Read-only list with no moves and no editable choice/person/link gets no board view.
    const readOnly = makeBlock({
      can: [],
      columns: block.columns.map((c) => ({ ...c, editable: false })),
    });
    expect(avalonListCapabilities(readOnly).views).toEqual(["rows", "calendar", "table"]);
    expect(avalonListCapabilities(readOnly).boardBy).toBeUndefined();

    // Empty filters and whitespace search normalize out.
    expect(
      avalonViewQuery({
        search: "   ",
        filters: [
          { name: "what", contains: "  " },
          { name: "due", blank: true },
          { name: "value", min: 5000 },
        ],
        group: null,
      }),
    ).toEqual({
      filters: [
        { name: "due", blank: true },
        { name: "value", min: 5000 },
      ],
      group: null,
    });
    expect(avalonViewNarrowed({ group: "due" })).toBe(false);
    expect(avalonViewNarrowed({ filters: [{ name: "due", blank: true }] })).toBe(true);
  });

  it("checks board drops for stage moves, asking moves, and editable person/link lanes", () => {
    const block = makeBlock();
    const row: AvalonEngineRow = {
      id: "tasks:1",
      kind: "tasks",
      rev: 3,
      title: "Build API",
      cells: {
        stage: "open",
        owner: { _tag: "people", who: [{ id: "dev", name: "Dev" }] },
        project: { _tag: "links", to: [{ id: "projects:1", title: "App" }] },
      },
      can: ["start", "finish", "edit"],
    };
    const rowLook = { id: row.id, row, can: block.can };

    // Instant move
    expect(avalonBoardDrop(block, "stage", rowLook, "doing")).toEqual({
      _tag: "send",
      command: { do: "move", id: "tasks:1", rev: 3, by: "start" },
    });
    // Move that asks a field opens its dialog
    expect(avalonBoardDrop(block, "stage", rowLook, "done")._tag).toBe("ask");
    // Same stage is a no-op
    expect(avalonBoardDrop(block, "stage", rowLook, "open")).toEqual({ _tag: "no" });
    // Disallowed stage is refused
    expect(avalonBoardDrop(block, "stage", rowLook, "dropped")).toEqual({ _tag: "no" });

    // Editable person lane: already Dev -> no, Zoya -> edit command
    expect(avalonBoardDrop(block, "owner", rowLook, "dev")).toEqual({ _tag: "no" });
    expect(avalonBoardDrop(block, "owner", rowLook, "zoya")).toEqual({
      _tag: "send",
      command: { do: "edit", id: "tasks:1", rev: 3, with: { owner: "zoya" } },
    });
    // Editable link lane: already projects:1 -> no, projects:2 -> edit command
    expect(avalonBoardDrop(block, "project", rowLook, "projects:1")).toEqual({ _tag: "no" });
    expect(avalonBoardDrop(block, "project", rowLook, "projects:2")).toEqual({
      _tag: "send",
      command: { do: "edit", id: "tasks:1", rev: 3, with: { project: "projects:2" } },
    });

    // The lane of everything linked to what they can't open is no record to link to.
    expect(avalonBoardDrop(block, "project", rowLook, "private")).toEqual({ _tag: "no" });

    // Paging keeps full-match server count and deduplicates rows
    const page1 = makeBlock({ count: 5, rows: [row], next: "c1" });
    const row2: AvalonEngineRow = { ...row, id: "tasks:2", title: "Ship icons" };
    const merged = avalonListMore(page1, makeBlock({ count: 5, rows: [row, row2] }));
    expect(merged.count).toBe(5);
    expect(merged.rows.map((r) => r.id)).toEqual(["tasks:1", "tasks:2"]);
    expect(merged.next).toBeUndefined();

    // Load more reads one page under those held; once anything moved, all are read again.
    const held = { block: page1, pages: 1, read: "asked at 7" };
    expect(avalonPagesHeld(held, { read: "asked at 7", pages: 2 })).toEqual({
      block: page1,
      pages: 1,
    });
    expect(avalonPagesHeld(held, { read: "asked at 8", pages: 2 })).toEqual({
      block: null,
      pages: 0,
    });
    expect(avalonPagesHeld(held, { read: "asked at 7", pages: 1 })).toEqual({
      block: null,
      pages: 0,
    });
  });

  it("draws the groups a reader asked for, and gives a board only lanes a card can move along", () => {
    const row = (id: string, due: string | null): AvalonEngineRow => ({
      id,
      kind: "tasks",
      rev: 1,
      title: id,
      cells: { stage: "open", due },
      can: [],
    });
    const list = {
      block: makeBlock({
        by: "stage",
        rows: [row("later", "2026-12-20"), row("someday", null), row("first", "2026-12-18")],
        count: 3,
      }),
      views: ["rows", "board", "table"] as const,
      boardBy: "stage",
      calendarOn: "due",
    };
    const at = { now: Date.parse("2026-12-18T06:00:00Z"), zone: "Asia/Kolkata" };
    const lanes = (view: "rows" | "board" | "table", group?: string | null) =>
      avalonViewLook({ ...list, view, query: group === undefined ? {} : { group } }, at, {
        undated: "No date",
      }).look.lanes.map((lane) => [lane.label, lane.rows.map((one) => one.id)]);
    expect(lanes("rows", "due")).toEqual([
      ["Today", ["first"]],
      ["Sun, Dec 20", ["later"]],
      ["No date", ["someday"]],
    ]);
    expect(lanes("rows", null)).toEqual([]);
    expect(lanes("table")).toEqual(lanes("rows"));
    // Nobody can drag a card to another day here, so the board keeps its steps.
    expect(lanes("board", "due")).toEqual(lanes("board"));
    expect(lanes("board").map(([label]) => label)).toEqual(["Not started", "In progress", "Done"]);

    // Calendar keeps host counts when grouped by its own date field without a stay, and counts loaded rows otherwise.
    const calBlock = makeBlock({
      views: ["calendar", "rows"],
      on: "due",
      rows: [row("a", "2026-12-18"), row("b", "2026-12-18")],
      groups: [{ value: "2026-12-18", label: "2026-12-18", count: 5 }],
      count: 5,
    });
    const calCounts = (block: AvalonEngineListBlock, group?: string | null) =>
      avalonViewLook(
        {
          block,
          views: ["calendar", "rows"],
          view: "calendar",
          boardBy: "stage",
          calendarOn: "due",
          query: group === undefined ? {} : { group },
        },
        at,
        { undated: "No date" },
      ).look.lanes.map((lane) => [lane.value, lane.count, lane.rows.length]);
    expect(calCounts(calBlock, "due")).toEqual([["2026-12-18", 5, 2]]);
    expect(calCounts(calBlock)).toEqual([["2026-12-18", 2, 2]]);
    expect(calCounts(calBlock, "stage")).toEqual([["2026-12-18", 2, 2]]);
    const stayBlock: AvalonEngineListBlock = {
      ...calBlock,
      columns: calBlock.columns.map((col) =>
        col.name === "due" ? { ...col, until: "ends" } : col,
      ),
    };
    expect(calCounts(stayBlock, "due")).toEqual([["2026-12-18", 2, 2]]);

    expect(avalonRangeRead("1.234", "KWD", "en-US")).toBe(1234);
    expect(avalonRangeRead("1,234", "KWD", "en-US")).toBe(1234000);
    expect(avalonRangeRead("1.250", "EUR", "de-DE")).toBe(125000);
    expect(avalonRangeText(1234, "KWD", "de-DE")).toBe("1,234");
    expect(avalonRangeRead("1,50,000", "INR")).toBe(15_000_000);
    expect(avalonRangeRead("1,500", null)).toBe(1500);
    expect(avalonRangeRead("lots", null)).toBeUndefined();
    expect(avalonRangeRead("1,2,3", "USD")).toBeUndefined();
    expect(avalonRangeRead("1,2,3 EUR", "EUR")).toBeUndefined();
    expect(avalonRangeRead("1.20,50", "EUR")).toBeUndefined();
    expect(
      ["lots", ",", "1,2,3", "1,500", " "].map((text) =>
        avalonRangeUnread(text, avalonRangeRead(text, "INR")),
      ),
    ).toEqual([true, true, true, false, false]);
    expect(avalonRangeText(15_000_000, "INR")).toBe("150000");
  });
});

describe("the reader's own save", () => {
  it("reads its rows once, beside the page, and everybody else's after it", () => {
    const base = {};
    const start = { base, seq: 10, own: 0, n: 0 };
    const saved = avalonListRead(start, { base, seq: 10, own: 11 });
    expect(saved.n).toBe(1);
    const paged = avalonListRead(saved, { base: {}, seq: 11, own: 11 });
    expect(paged.n).toBe(1);
    expect(avalonListRead(paged, { base: {}, seq: 12, own: 11 }).n).toBe(2);
    // The page was there first, and had it already.
    const ahead = avalonListRead(start, { base: {}, seq: 11, own: 0 });
    expect(avalonListRead(ahead, { ...ahead, own: 11 }).n).toBe(1);
    // When the speculative read failed, the page catching up still triggers a read.
    const failed = avalonListRead(start, { base, seq: 10, own: 11 });
    expect(failed.n).toBe(1);
    expect(avalonListRead(failed, { base: {}, seq: 11, own: 11, failed: true }).n).toBe(2);
  });

  it("stands for a row until the page and every list have it", () => {
    const row = { ...makeBlock(), rows: [{ id: "t1", rev: 3 } as AvalonEngineRow] };
    const lists = [{ block: row, gone: new Set<string>() }];
    const saved = { seq: 11, rev: 4 };
    const shows = (seq: number, at = lists) =>
      avalonAcceptedShows("t1", { on: true, saved }, seq, at);
    expect(avalonAcceptedShows("t1", { on: true, saved: null }, 99, [])).toBe(false);
    expect(shows(10, [])).toBe(false);
    expect(shows(11)).toBe(false);
    expect(shows(11, [{ block: row, gone: new Set(["t1"]) }])).toBe(true);
    expect(shows(11, [])).toBe(true);
  });
});

describe("stays", () => {
  const day = (name: string, until?: string) => ({
    name,
    label: name,
    type: { _tag: "date" as const, time: false },
    worked: false,
    editable: true,
    ...(until === undefined ? {} : { until }),
  });
  const stay = (title: string, from: string, to: string): AvalonEngineRow => ({
    id: `stays:${title}`,
    kind: "stays",
    rev: 1,
    title,
    cells: { from, to },
    can: [],
  });
  const look = (view: "rows" | "calendar", columns = [day("from", "to"), day("to")]) =>
    avalonViewLook(
      {
        block: makeBlock({
          views: ["rows", "calendar"],
          columns,
          on: "from",
          rows: [
            stay("Dev", "2026-12-21", "2026-12-24"),
            stay("Zoya", "2026-12-28", "2026-12-30"),
            stay("Arjun", "2026-12-29", "2026-12-29"),
          ],
          count: 3,
        }),
        query: view === "calendar" ? { group: "from" } : {},
        views: ["rows", "calendar"],
        view,
        boardBy: undefined,
        calendarOn: "from",
      },
      { now: Date.parse("2026-12-23T06:00:00Z"), zone: "Asia/Kolkata", locale: "en-GB" },
      { undated: "No date" },
    ).look;

  it("says a stay's first and last day as one, whether or not its last is a column", () => {
    const said = ["21 Dec – Tomorrow", "28 Dec – 30 Dec", "29 Dec"];
    for (const columns of [undefined, [day("from", "to")]])
      expect(
        look("rows", columns).rows.map((row) => row.second.map((one) => one.text).join()),
      ).toEqual(said);
  });

  it("leaves a day to its heading, and only a time of it on the row", () => {
    const under = (cell: string, late = false) =>
      avalonViewLook(
        {
          block: makeBlock({
            views: ["rows", "calendar"],
            columns: [{ ...day("due"), type: { _tag: "date", time: true } }],
            facts: { due: "due" },
            rows: [{ ...stay("Call", cell, cell), cells: { due: cell }, late }],
            count: 1,
          }),
          query: { group: "due" },
          views: ["rows", "calendar"],
          view: "rows",
          boardBy: undefined,
          calendarOn: "due",
        },
        { now: Date.parse("2026-12-23T06:00:00Z"), zone: "Asia/Kolkata", locale: "en-GB" },
        { undated: "No date" },
      ).look.lanes[0]!.rows.map((row) => [row.second.map((one) => one.text).join(), row.late])[0];
    expect(under("2026-12-28")).toEqual(["", null]);
    expect(under("2026-12-28T14:00")).toEqual(["14:00", null]);
    expect(under("2026-12-20", true)).toEqual(["", "3 days late"]);
  });

  it("shows a stay under today and each later day it covers", () => {
    expect(
      look("calendar").lanes.map((one) => [one.value, one.rows.map((row) => row.title)]),
    ).toEqual([
      ["2026-12-23", ["Dev"]],
      ["2026-12-28", ["Zoya"]],
      ["2026-12-29", ["Zoya", "Arjun"]],
    ]);
  });

  it("builds day lanes for calendar view regardless of query group, sorted by time", () => {
    const timed = { ...day("at"), type: { _tag: "date" as const, time: true } };
    const block = makeBlock({
      views: ["calendar", "rows"],
      by: "stage",
      on: "at",
      columns: [timed],
      groups: [{ value: "open", label: "Open", count: 2 }],
      rows: [
        { ...stay("Late call", "2026-12-22T20:00", ""), cells: { at: "2026-12-22T20:00" } },
        { ...stay("Morning call", "2026-12-22T09:00", ""), cells: { at: "2026-12-22T09:00" } },
      ],
      count: 2,
    });
    for (const query of [{}, { group: null }]) {
      const lanes = avalonViewLook(
        {
          block,
          query,
          views: ["calendar", "rows"],
          view: "calendar",
          boardBy: "stage",
          calendarOn: "at",
        },
        { now: Date.parse("2026-12-22T06:00:00Z"), zone: "Asia/Kolkata", locale: "en-GB" },
        { undated: "No date" },
      ).look.lanes;
      expect(lanes.map((one) => [one.value, one.count, one.rows.map((row) => row.title)])).toEqual([
        ["2026-12-22", 2, ["Morning call", "Late call"]],
      ]);
    }
  });
});

describe("query-truthful list blocks & metadata hydration", () => {
  const row = (id: string, title: string): AvalonEngineRow => ({
    id,
    kind: "tasks",
    rev: 1,
    title,
    cells: { stage: "open" },
    can: ["start"],
  });

  it("never falls back to prior query rows or base rows when a changed filter/query is pending or fails", () => {
    const base = makeBlock({
      rows: [row("tasks:base", "Base task")],
      count: 1,
      total: "100",
      next: "c0",
    });
    const redBlock = makeBlock({
      rows: [row("tasks:red", "Red task")],
      count: 1,
      total: "50",
      next: "c-red",
    });
    const redAnswer = { key: "place:red", block: redBlock };

    // Same-key refresh retains the good Red rows.
    const sameKey = avalonViewBlock({
      base,
      fullKey: "place:red",
      needsServerQuery: true,
      plain: false,
      later: false,
      answer: redAnswer,
    });
    expect(sameKey.matched).toBe(true);
    expect(sameKey.block.rows.map((r) => r.id)).toEqual(["tasks:red"]);
    expect(sameKey.block.count).toBe(1);

    // Changed key (Red -> Blue) pending or failed must NOT display Red rows or unqualified base rows.
    const changedKey = avalonViewBlock({
      base,
      fullKey: "place:blue",
      needsServerQuery: true,
      plain: false,
      later: false,
      answer: redAnswer,
      failedProblem: "Blue failed",
    });
    expect(changedKey.matched).toBe(false);
    expect(changedKey.newest).toBeNull();
    expect(changedKey.block.rows).toEqual([]);
    expect(changedKey.block.count).toBe(0);
    expect(changedKey.block.total).toBeUndefined();
    expect(changedKey.block.next).toBeUndefined();
    // Preserves failure marker on stopped so stacked pages keep the list visible with Retry.
    expect(changedKey.block.stopped).toBe("Blue failed");

    // Unopened plain `later` tab keeps its real count for tab badges & avalonLandedList, while staying unmatched.
    const laterTab = makeBlock({
      id: "home.team",
      label: "Team",
      later: true,
      rows: [],
      count: 12,
    });
    const unopenedLater = avalonViewBlock({
      base: laterTab,
      fullKey: "place:{}",
      needsServerQuery: false,
      plain: true,
      later: true,
      answer: null,
    });
    expect(unopenedLater.matched).toBe(false);
    expect(unopenedLater.block.count).toBe(12);
    expect(unopenedLater.block.later).toBe(true);
    expect(unopenedLater.block.rows).toEqual([]);

    // avalonLandedList resolves a newly added record to the unopened `later` tab whose count grew.
    const mineBlock = makeBlock({
      id: "home.mine",
      label: "Mine",
      rows: [row("tasks:1", "One")],
      count: 1,
    });
    const grewLater = avalonViewBlock({
      base: { ...laterTab, count: 13 },
      fullKey: "place:{}",
      needsServerQuery: false,
      plain: true,
      later: true,
      answer: null,
    });
    const pageLook = spaceLook(
      {
        space: { space: "tasks", name: "Tasks", version: 1, paused: false, kinds: [], screens: [] },
        screen: { id: "home", title: "Tasks" },
        seq: 2,
        blocks: [mineBlock, grewLater.block],
      },
      { now: Date.parse("2026-12-23T06:00:00Z"), locale: "en" },
    );
    const listLooks = pageLook.blocks.filter((b) => b._tag === "list");
    expect(
      avalonLandedList(
        listLooks,
        listLooks[0]!,
        { id: "tasks:99", kind: "tasks" },
        { "home.mine": 1, "home.team": 12 },
      )?.id,
    ).toBe("home.team");

    // Stopped list preserves `stopped` so avalonStack keeps both ok and slow lists on stacked pages.
    const stoppedBlock = makeBlock({
      id: "home.slow",
      label: "Slow",
      stopped: "Timed out",
      rows: [],
      count: 0,
    });
    const stopped = avalonViewBlock({
      base: stoppedBlock,
      fullKey: "place:{}",
      needsServerQuery: false,
      plain: true,
      later: false,
      answer: null,
      failedProblem: "Timed out",
    });
    expect(stopped.matched).toBe(false);
    expect(stopped.block.rows).toEqual([]);
    expect(stopped.block.stopped).toBe("Timed out");
    const stackedLook = spaceLook(
      {
        space: { space: "tasks", name: "Tasks", version: 1, paused: false, kinds: [], screens: [] },
        screen: { id: "home", title: "Tasks" },
        seq: 2,
        blocks: [mineBlock, stopped.block],
      },
      { now: Date.parse("2026-12-23T06:00:00Z"), locale: "en" },
    );
    expect(avalonStack(stackedLook).blocks.map((b) => b.id)).toEqual(["home.mine", "home.slow"]);
  });

  it("blocks late initial metadata hydration from clobbering newer user query or view edits", () => {
    expect(avalonKeptHydration({ query: false, view: false })).toEqual({
      applyQuery: true,
      applyView: true,
    });
    expect(avalonKeptHydration({ query: true, view: false })).toEqual({
      applyQuery: false,
      applyView: true,
    });
    expect(avalonKeptHydration({ query: false, view: true })).toEqual({
      applyQuery: true,
      applyView: false,
    });
    expect(avalonKeptHydration({ query: true, view: true })).toEqual({
      applyQuery: false,
      applyView: false,
    });
  });
});
