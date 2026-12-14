import type {
  KinSpaceBlock,
  KinSpaceBody,
  KinSpaceField,
  KinSpaceFigure,
  KinSpaceListBlock,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinSpaceCalendarField,
  kinSpaceCompactFigures,
  kinSpaceDrawnLayout,
  kinSpaceFigureCanFocus,
  kinSpacePageControls,
  kinSpaceFocusFor,
  kinSpaceMoneySearches,
  kinSpacePickedViewValid,
  kinSpaceReaderViews,
  kinSpaceSavedLayoutKey,
  kinSpaceShownLayout,
  kinSpaceSummaryMatchesPage,
  type KinSpacePickedView,
} from "./kinSpaceBlocks.ts";

const FIELDS: ReadonlyArray<KinSpaceField> = [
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

const listBlock = (overrides: Partial<KinSpaceListBlock> = {}): KinSpaceListBlock =>
  ({
    type: "list",
    id: "tasks",
    layout: "rows",
    source: { list: "work" },
    columns: ["title", "state", "owner", "due"],
    ...overrides,
  }) as KinSpaceListBlock;

describe("kinSpaceBlocks", () => {
  it("plans controls for the visible page, not per list or per person field", () => {
    const work = { list: "work", fields: FIELDS, rows: [], more: 0 } as const;
    const block = listBlock();
    const other = listBlock({ id: "partners", source: { list: "clients" } });
    const figure: KinSpaceFigure = {
      type: "figure",
      id: "due-now",
      source: { list: "work" },
      agg: { op: "count" },
    };
    const plan = kinSpacePageControls(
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
    expect(kinSpaceCompactFigures([figure, late, side, block])).toEqual([
      expect.objectContaining({ type: "container", direction: "row", blocks: [figure, late] }),
      side,
      block,
    ]);
    expect(
      kinSpacePageControls(
        [block],
        [
          {
            ...work,
            fields: [{ name: "reviewer", label: "Reviewer", kind: "person", writes: false }],
          },
        ],
      ).mine.size,
    ).toBe(0);
    const multiple = kinSpacePageControls([block, other], [work, { ...work, list: "clients" }]);
    expect(multiple.lists).toEqual([block, other]);
    expect(multiple.single).toBeUndefined();
    expect(multiple.search).toBe("work");
    expect([...multiple.mine]).toEqual(["work", "clients"]);
    expect(kinSpacePageControls([other], [work]).search).toBeUndefined();
    const queue = { type: "slot", id: "queue", slot: "taskQueue" } as const;
    const directory = { type: "slot", id: "directory", slot: "clientDirectory" } as const;
    expect(kinSpacePageControls([queue, directory], []).search).toBe("work");
    expect(kinSpacePageControls([{ ...queue, hidden: true }, directory], []).search).toBe(
      "clients",
    );
    const mixed = kinSpacePageControls([queue, other], [{ ...work, list: "clients" }]);
    expect(mixed.single).toBeUndefined();
    expect(mixed.search).toBe("clients");
    expect(
      kinSpacePageControls(
        [other, { type: "slot", id: "people", slot: "dealFilters" }],
        [{ ...work, list: "clients" }],
      ).search,
    ).toBeUndefined();
    const local = { list: "work", query: "studio", mine: true } as const;
    expect(kinSpaceFocusFor(local, "clients")).toBeUndefined();
    expect(kinSpaceFocusFor({ ...local, pageSearch: true }, "clients")).toEqual({
      list: "clients",
      query: "studio",
    });
  });

  it("defaults reader views to every valid layout the fields and columns fit", () => {
    expect(kinSpaceReaderViews(listBlock(), FIELDS)).toEqual([
      "rows",
      "table",
      "board",
      "calendar",
    ]);
    // Fewer than four columns drops table and draws a saved table as rows.
    const narrow = listBlock({ layout: "table", columns: ["title", "state", "due"] });
    expect(kinSpaceDrawnLayout(narrow)).toBe("rows");
    expect(kinSpaceReaderViews(narrow, FIELDS)).toEqual(["rows", "board", "calendar"]);
    // Without date or group fields, only rows remains even if block.views requests invalid views.
    const plainFields: ReadonlyArray<KinSpaceField> = [FIELDS[0]!];
    expect(
      kinSpaceReaderViews(
        listBlock({ views: ["rows", "board", "calendar", "table"] }),
        plainFields,
      ),
    ).toEqual(["rows", "table"]);
    expect(
      kinSpaceReaderViews(
        listBlock({ columns: ["title"], views: ["rows", "board", "calendar", "table"] }),
        plainFields,
      ),
    ).toEqual(["rows"]);
  });

  it("picks the calendar date field from dateField, columns, due, then first date field", () => {
    expect(
      kinSpaceCalendarField(
        listBlock({ layout: "calendar", dateField: "start", columns: ["title", "due"] }),
        FIELDS,
      )?.name,
    ).toBe("start");
    expect(kinSpaceCalendarField(listBlock({ columns: ["title", "start"] }), FIELDS)?.name).toBe(
      "start",
    );
    expect(kinSpaceCalendarField(listBlock({ columns: ["title"] }), FIELDS)?.name).toBe("due");
    expect(
      kinSpaceCalendarField(
        listBlock({ columns: ["title"] }),
        FIELDS.filter((one) => one.name !== "due"),
      )?.name,
    ).toBe("start");
  });

  it("lets a saved layout change win over a reader's local pick", () => {
    const initial = listBlock({ layout: "rows" });
    const views = kinSpaceReaderViews(initial, FIELDS);
    const picked: KinSpacePickedView = {
      blockId: initial.id,
      view: "board",
      over: kinSpaceSavedLayoutKey(initial),
    };
    expect(kinSpaceShownLayout(picked, initial, views)).toBe("board");

    const liveCalendar = listBlock({ layout: "calendar", dateField: "due" });
    expect(kinSpacePickedViewValid(picked, liveCalendar, views)).toBe(false);
    expect(kinSpaceShownLayout(picked, liveCalendar, views)).toBe("calendar");

    // Removing the picked view from block.views also invalidates the pick.
    const restricted = listBlock({ layout: "rows", views: ["rows", "calendar"] });
    const restrictedViews = kinSpaceReaderViews(restricted, FIELDS);
    expect(kinSpacePickedViewValid(picked, restricted, restrictedViews)).toBe(false);
    expect(kinSpaceShownLayout(picked, restricted, restrictedViews)).toBe("rows");
  });

  it("allows figure focus only with a where filter and a visible list on the same page", () => {
    const figure = (overrides: Partial<KinSpaceFigure> = {}): KinSpaceFigure => ({
      type: "figure",
      id: "late",
      source: { list: "work", where: [{ field: "due", op: "before", value: "today" }] },
      agg: { op: "count" },
      ...overrides,
    });
    const okFig = figure();
    const canFocus = (pages: KinSpaceBody["pages"], fig: KinSpaceFigure = okFig, param?: string) =>
      kinSpaceFigureCanFocus({ name: "Work", version: 1, pages }, fig, param);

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
    expect(kinSpaceSummaryMatchesPage(summary)).toBe(true);
    expect(kinSpaceSummaryMatchesPage({ ...summary, pageTotal: 0, pageStamp: "b" })).toBe(false);
    expect(
      kinSpaceSummaryMatchesPage({
        ...summary,
        viewStamp: undefined,
        pageTotal: 0,
        pageStamp: undefined,
      }),
    ).toBe(false);
  });
});

describe("kinSpaceMoneySearches", () => {
  const slot = (id: string, hidden = false): KinSpaceBlock => ({
    type: "slot",
    id,
    slot: id,
    ...(hidden ? { hidden } : {}),
  });
  it("gives a page Money's search once it shows Money's rows", () => {
    expect(kinSpaceMoneySearches([slot("moneyLedgers")], true)).toBe(true);
    expect(kinSpaceMoneySearches([slot("bankAlerts"), slot("moneyOwed")], true)).toBe(true);
  });

  it("gives none to a page of set-up actions alone, or rows this viewer can't see", () => {
    expect(kinSpaceMoneySearches([slot("bankAlerts")], true)).toBe(false);
    expect(kinSpaceMoneySearches([slot("bankAlerts"), slot("bankStatement")], true)).toBe(false);
    expect(kinSpaceMoneySearches([slot("moneyActions")], true)).toBe(false);
    expect(kinSpaceMoneySearches([slot("moneyLedgers", true)], true)).toBe(false);
    expect(kinSpaceMoneySearches([slot("moneyRecent")], false)).toBe(false);
    expect(kinSpaceMoneySearches([], true)).toBe(false);
  });
});
