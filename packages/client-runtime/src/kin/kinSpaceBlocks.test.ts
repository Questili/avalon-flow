import type {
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
  kinSpaceFocusPending,
  kinSpacePageControls,
  kinSpaceFocusFor,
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
    const body = (pages: KinSpaceBody["pages"]): KinSpaceBody => ({
      name: "Work",
      version: 1,
      pages,
    });

    const okFig = figure();
    expect(
      kinSpaceFigureCanFocus(
        body([{ id: "home", blocks: [okFig, listBlock()] }]),
        okFig,
        undefined,
      ),
    ).toBe(true);

    // No where filter -> not focusable.
    const noWhere = figure({ source: { list: "work" } });
    expect(
      kinSpaceFigureCanFocus(
        body([{ id: "home", blocks: [noWhere, listBlock()] }]),
        noWhere,
        undefined,
      ),
    ).toBe(false);

    // Empty where array -> not focusable.
    const emptyWhere = figure({ source: { list: "work", where: [] } });
    expect(
      kinSpaceFigureCanFocus(
        body([{ id: "home", blocks: [emptyWhere, listBlock()] }]),
        emptyWhere,
        undefined,
      ),
    ).toBe(false);

    // Grouped figure or record page -> not focusable.
    const grouped = figure({ groupBy: "state" });
    expect(
      kinSpaceFigureCanFocus(
        body([{ id: "home", blocks: [grouped, listBlock()] }]),
        grouped,
        undefined,
      ),
    ).toBe(false);
    expect(
      kinSpaceFigureCanFocus(body([{ id: "home", blocks: [okFig, listBlock()] }]), okFig, "T-1"),
    ).toBe(false);

    // List only on another page, hidden, inside hidden container, or for another list -> not focusable.
    expect(
      kinSpaceFigureCanFocus(
        body([
          { id: "home", blocks: [okFig] },
          { id: "other", blocks: [listBlock()] },
        ]),
        okFig,
        undefined,
      ),
    ).toBe(false);
    expect(
      kinSpaceFigureCanFocus(
        body([{ id: "home", blocks: [okFig, listBlock({ hidden: true })] }]),
        okFig,
        undefined,
      ),
    ).toBe(false);
    expect(
      kinSpaceFigureCanFocus(
        body([
          {
            id: "home",
            blocks: [okFig, { id: "wrap", type: "container", hidden: true, blocks: [listBlock()] }],
          },
        ]),
        okFig,
        undefined,
      ),
    ).toBe(false);
    expect(
      kinSpaceFigureCanFocus(
        body([{ id: "home", blocks: [okFig, listBlock({ source: { list: "deals" } })] }]),
        okFig,
        undefined,
      ),
    ).toBe(false);
  });

  it("detects pending focus and rejects stale summaries when stamp, seq or total disagree", () => {
    expect(kinSpaceFocusPending(null)).toBe(false);
    expect(kinSpaceFocusPending({ focus: undefined })).toBe(false);
    expect(kinSpaceFocusPending({ focus: { list: "work", query: "a" }, pending: true })).toBe(true);

    expect(
      kinSpaceSummaryMatchesPage({
        summaryCount: 10,
        viewSeq: 3,
        viewStamp: "a",
        pageTotal: 10,
        pageSeq: 3,
        pageStamp: "a",
      }),
    ).toBe(true);
    expect(
      kinSpaceSummaryMatchesPage({
        summaryCount: 10,
        viewSeq: 3,
        viewStamp: "a",
        pageTotal: 0,
        pageSeq: 3,
        pageStamp: "b",
      }),
    ).toBe(false);
    expect(
      kinSpaceSummaryMatchesPage({
        summaryCount: 10,
        viewSeq: 3,
        viewStamp: undefined,
        pageTotal: 0,
        pageSeq: 3,
        pageStamp: undefined,
      }),
    ).toBe(false);
  });
});
