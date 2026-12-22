import type {
  AvalonSpaceBlock,
  AvalonSpaceBody,
  AvalonSpaceField,
  AvalonSpaceFigure,
  AvalonSpaceListBlock,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonSpaceCalendarField,
  avalonSpaceCompactFigures,
  avalonSpaceDrawnLayout,
  avalonSpaceFigureCanFocus,
  avalonSpacePageControls,
  avalonSpaceFocusFor,
  avalonSpaceMoneySearches,
  avalonSpacePickedViewValid,
  avalonSpaceReaderViews,
  avalonSpaceSavedLayoutKey,
  avalonSpaceShownLayout,
  avalonSpaceSummaryMatchesPage,
  type AvalonSpacePickedView,
} from "./avalonSpaceBlocks.ts";

const FIELDS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Title", kind: "text", writes: true },
  {
    name: "state",
    label: "Stage",
    kind: "choice",
    writes: true,
    options: [{ id: "open", name: "Open" }],
  },
  { name: "owner", label: "Owner", kind: "person", writes: false },
  { name: "due", label: "Due", kind: "date", writes: false },
  { name: "start", label: "Start", kind: "date", writes: false },
];

const listBlock = (overrides: Partial<AvalonSpaceListBlock> = {}): AvalonSpaceListBlock =>
  ({
    type: "list",
    id: "tasks",
    layout: "rows",
    source: { list: "work" },
    columns: ["title", "state", "owner", "due"],
    ...overrides,
  }) as AvalonSpaceListBlock;

describe("avalonSpaceBlocks", () => {
  it("plans controls for the visible page, not per list or per person field", () => {
    const work = { list: "work", fields: FIELDS, rows: [], more: 0 } as const;
    const block = listBlock();
    const other = listBlock({ id: "partners", source: { list: "clients" } });
    const figure: AvalonSpaceFigure = {
      type: "figure",
      id: "due-now",
      source: { list: "work" },
      agg: { op: "count" },
    };
    const plan = avalonSpacePageControls(
      [
        { type: "container", id: "summary", blocks: [figure] },
        block,
        { type: "container", id: "hidden", hidden: true, blocks: [other] },
      ],
      [work, { ...work, list: "clients" }],
    );
    expect(plan.single).toBe(block);
    expect([...plan.mine]).toEqual(["work"]);
    expect(plan.search).toBe("work");
    expect(plan.figures).toEqual([figure]);
    const late = { ...figure, id: "late" };
    const side = { ...figure, id: "other", column: "side" as const };
    expect(avalonSpaceCompactFigures([figure, late, side, block])).toEqual([
      expect.objectContaining({ type: "container", direction: "row", blocks: [figure, late] }),
      side,
      block,
    ]);
    expect(
      avalonSpacePageControls(
        [block],
        [
          {
            ...work,
            fields: [{ name: "reviewer", label: "Reviewer", kind: "person", writes: false }],
          },
        ],
      ).mine.size,
    ).toBe(0);
    const multiple = avalonSpacePageControls([block, other], [work, { ...work, list: "clients" }]);
    expect(multiple.lists).toEqual([block, other]);
    expect(multiple.single).toBeUndefined();
    expect(multiple.search).toBe("work");
    expect([...multiple.mine]).toEqual(["work", "clients"]);
    expect(avalonSpacePageControls([other], [work]).search).toBeUndefined();
    const queue = { type: "slot", id: "queue", slot: "taskQueue" } as const;
    const directory = { type: "slot", id: "directory", slot: "clientDirectory" } as const;
    expect(avalonSpacePageControls([queue, directory], []).search).toBe("work");
    expect(avalonSpacePageControls([{ ...queue, hidden: true }, directory], []).search).toBe(
      "clients",
    );
    const mixed = avalonSpacePageControls([queue, other], [{ ...work, list: "clients" }]);
    expect(mixed.single).toBeUndefined();
    expect(mixed.search).toBe("clients");
    expect(
      avalonSpacePageControls(
        [other, { type: "slot", id: "people", slot: "dealFilters" }],
        [{ ...work, list: "clients" }],
      ).search,
    ).toBeUndefined();
    const local = { list: "work", query: "studio", mine: true } as const;
    expect(avalonSpaceFocusFor(local, "clients")).toBeUndefined();
    expect(avalonSpaceFocusFor({ ...local, pageSearch: true }, "clients")).toEqual({
      list: "clients",
      query: "studio",
    });
  });

  it("defaults reader views to every valid layout the fields and columns fit", () => {
    expect(avalonSpaceReaderViews(listBlock(), FIELDS)).toEqual([
      "rows",
      "table",
      "board",
      "calendar",
    ]);
    // Fewer than four columns drops table and draws a saved table as rows.
    const narrow = listBlock({ layout: "table", columns: ["title", "state", "due"] });
    expect(avalonSpaceDrawnLayout(narrow)).toBe("rows");
    expect(avalonSpaceReaderViews(narrow, FIELDS)).toEqual(["rows", "board", "calendar"]);
    // Without date or group fields, only rows remains even if block.views requests invalid views.
    const plainFields: ReadonlyArray<AvalonSpaceField> = [FIELDS[0]!];
    expect(
      avalonSpaceReaderViews(
        listBlock({ views: ["rows", "board", "calendar", "table"] }),
        plainFields,
      ),
    ).toEqual(["rows", "table"]);
    expect(
      avalonSpaceReaderViews(
        listBlock({ columns: ["title"], views: ["rows", "board", "calendar", "table"] }),
        plainFields,
      ),
    ).toEqual(["rows"]);
  });

  it("picks the calendar date field from dateField, columns, due, then first date field", () => {
    expect(
      avalonSpaceCalendarField(
        listBlock({ layout: "calendar", dateField: "start", columns: ["title", "due"] }),
        FIELDS,
      )?.name,
    ).toBe("start");
    expect(avalonSpaceCalendarField(listBlock({ columns: ["title", "start"] }), FIELDS)?.name).toBe(
      "start",
    );
    expect(avalonSpaceCalendarField(listBlock({ columns: ["title"] }), FIELDS)?.name).toBe("due");
    expect(
      avalonSpaceCalendarField(
        listBlock({ columns: ["title"] }),
        FIELDS.filter((one) => one.name !== "due"),
      )?.name,
    ).toBe("start");
  });

  it("lets a saved layout change win over a reader's local pick", () => {
    const initial = listBlock({ layout: "rows" });
    const views = avalonSpaceReaderViews(initial, FIELDS);
    const picked: AvalonSpacePickedView = {
      blockId: initial.id,
      view: "board",
      over: avalonSpaceSavedLayoutKey(initial),
    };
    expect(avalonSpaceShownLayout(picked, initial, views)).toBe("board");

    const liveCalendar = listBlock({ layout: "calendar", dateField: "due" });
    expect(avalonSpacePickedViewValid(picked, liveCalendar, views)).toBe(false);
    expect(avalonSpaceShownLayout(picked, liveCalendar, views)).toBe("calendar");

    // Removing the picked view from block.views also invalidates the pick.
    const restricted = listBlock({ layout: "rows", views: ["rows", "calendar"] });
    const restrictedViews = avalonSpaceReaderViews(restricted, FIELDS);
    expect(avalonSpacePickedViewValid(picked, restricted, restrictedViews)).toBe(false);
    expect(avalonSpaceShownLayout(picked, restricted, restrictedViews)).toBe("rows");
  });

  it("allows figure focus only with a where filter and a visible list on the same page", () => {
    const figure = (overrides: Partial<AvalonSpaceFigure> = {}): AvalonSpaceFigure => ({
      type: "figure",
      id: "late",
      source: { list: "work", where: [{ field: "due", op: "before", value: "today" }] },
      agg: { op: "count" },
      ...overrides,
    });
    const okFig = figure();
    const canFocus = (
      pages: AvalonSpaceBody["pages"],
      fig: AvalonSpaceFigure = okFig,
      param?: string,
    ) => avalonSpaceFigureCanFocus({ name: "Work", version: 1, pages }, fig, param);

    expect(canFocus([{ id: "home", blocks: [okFig, listBlock()] }])).toBe(true);

    const noWhere = figure({ source: { list: "work" } });
    expect(canFocus([{ id: "home", blocks: [noWhere, listBlock()] }], noWhere)).toBe(false);
    const emptyWhere = figure({ source: { list: "work", where: [] } });
    expect(canFocus([{ id: "home", blocks: [emptyWhere, listBlock()] }], emptyWhere)).toBe(false);

    const grouped = figure({ groupBy: "state" });
    expect(canFocus([{ id: "home", blocks: [grouped, listBlock()] }], grouped)).toBe(false);
    expect(canFocus([{ id: "home", blocks: [okFig, listBlock()] }], okFig, "T-1")).toBe(false);

    expect(
      canFocus([
        { id: "home", blocks: [okFig] },
        { id: "other", blocks: [listBlock()] },
      ]),
    ).toBe(false);
    expect(canFocus([{ id: "home", blocks: [okFig, listBlock({ hidden: true })] }])).toBe(false);
    expect(
      canFocus([
        {
          id: "home",
          blocks: [okFig, { id: "wrap", type: "container", hidden: true, blocks: [listBlock()] }],
        },
      ]),
    ).toBe(false);
    expect(
      canFocus([{ id: "home", blocks: [okFig, listBlock({ source: { list: "deals" } })] }]),
    ).toBe(false);
  });

  it("rejects stale summaries when stamp, seq or total disagree", () => {
    const summary = {
      summaryCount: 10,
      viewSeq: 3,
      viewStamp: "a",
      pageTotal: 10,
      pageSeq: 3,
      pageStamp: "a",
    };
    expect(avalonSpaceSummaryMatchesPage(summary)).toBe(true);
    expect(avalonSpaceSummaryMatchesPage({ ...summary, pageTotal: 0, pageStamp: "b" })).toBe(false);
    expect(
      avalonSpaceSummaryMatchesPage({
        ...summary,
        viewStamp: undefined,
        pageTotal: 0,
        pageStamp: undefined,
      }),
    ).toBe(false);
  });
});

describe("avalonSpaceMoneySearches", () => {
  const slot = (id: string, hidden = false): AvalonSpaceBlock => ({
    type: "slot",
    id,
    slot: id,
    ...(hidden ? { hidden } : {}),
  });
  it("gives a page Money's search once it shows Money's rows", () => {
    expect(avalonSpaceMoneySearches([slot("moneyLedgers")], true)).toBe(true);
    expect(avalonSpaceMoneySearches([slot("bankAlerts"), slot("moneyOwed")], true)).toBe(true);
  });

  it("gives none to a page of set-up actions alone, or rows this viewer can't see", () => {
    expect(avalonSpaceMoneySearches([slot("bankAlerts")], true)).toBe(false);
    expect(avalonSpaceMoneySearches([slot("bankAlerts"), slot("bankStatement")], true)).toBe(false);
    expect(avalonSpaceMoneySearches([slot("moneyActions")], true)).toBe(false);
    expect(avalonSpaceMoneySearches([slot("moneyLedgers", true)], true)).toBe(false);
    expect(avalonSpaceMoneySearches([slot("moneyRecent")], false)).toBe(false);
    expect(avalonSpaceMoneySearches([], true)).toBe(false);
  });
});
