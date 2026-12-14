import {
  kinSpaceStarterEntries,
  type KinSpaceBody,
  type KinSpaceField,
  type KinSpaceView,
} from "@t3tools/contracts";
import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  kinProspectsHome,
  kinSpaceFullRecord,
  kinSpaceDay,
  kinSpaceMorph,
  kinSpaceMorphs,
} from "./kinSpace.ts";
import { kinSpaceHome } from "./kinSpaceHome.ts";

const fields: ReadonlyArray<KinSpaceField> = [
  { name: "title", label: "Deal", kind: "text", writes: false },
  { name: "stage", label: "Stage", kind: "choice", options: [], writes: true },
  { name: "value", label: "Value", kind: "money", writes: false },
];
const body: KinSpaceBody = {
  name: "Prospects",
  version: 1,
  pages: [
    {
      id: "home",
      blocks: [
        {
          type: "list",
          id: "pipeline",
          source: { list: "deals", where: [{ field: "stage", op: "not", value: "won" }] },
          layout: "rows",
          columns: ["title"],
          total: "value",
        },
      ],
    },
  ],
};

describe("kinSpaceMorph", () => {
  it("offers only the shapes the list's fields fit, never a calendar without a date", () => {
    expect(kinSpaceMorphs(fields)).toEqual(["rows", "table", "board", "figure"]);
  });

  it("is one set op that keeps the source and carries the grouping and total", () => {
    expect(kinSpaceMorph(body, "pipeline", "board", fields)).toEqual({
      op: "set",
      part: "pipeline",
      props: { type: "list", layout: "board", groupBy: "stage" },
    });
    expect(kinSpaceMorph(body, "pipeline", "figure", fields)).toEqual({
      op: "set",
      part: "pipeline",
      props: { type: "figure", agg: { op: "sum", field: "value" }, groupBy: null },
    });
    expect(kinSpaceMorph(body, "nope", "table", fields)).toBeNull();
  });
});

describe("where prospects live for a viewer", () => {
  it("is their Prospects space only while it is in their dock", () => {
    const prospects = { id: "prospects", name: "Prospects", rev: 0, mine: false, dock: true };
    expect(kinProspectsHome([prospects])).toBe(true);
    // Taken out of the dock, Clients lists them again.
    expect(kinProspectsHome([{ ...prospects, dock: false }])).toBe(false);
    // Not listed (no prospect or deal seen yet, or no Clients place), loading, or no spaces.
    expect(kinProspectsHome([{ ...prospects, id: "leads" }])).toBe(false);
    expect(kinProspectsHome([])).toBe(false);
    expect(kinProspectsHome(null)).toBe(false);
  });
});

describe("kinSpaceDay", () => {
  const now = Date.parse("2026-11-10T12:00:00.000Z");

  it("formats company-zoned timestamps in the company timezone and omits the current year", () => {
    // 2026-11-15T00:00:00+05:30 is 2026-11-14T18:30:00Z (still 14 Nov in western timezones).
    expect(
      kinSpaceDay("2026-11-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Nov");
  });

  it("includes the year when the company calendar day is in a different year", () => {
    expect(
      kinSpaceDay("2027-01-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Jan 2027");
  });
});

describe("kinSpaceHome", () => {
  const m = mFallback;
  const tasksView = (
    overrides: Partial<KinSpaceBody> = {},
    entryTitle = "Tasks",
  ): KinSpaceView => ({
    space: "tasks",
    body: {
      name: "Tasks",
      version: 1,
      pages: [
        {
          id: "home",
          blocks: [
            {
              type: "list",
              id: "entries",
              title: entryTitle,
              source: {
                list: "work",
                where: [{ field: "state", op: "not", value: "done" }],
                sort: { field: "updated", dir: "desc" },
              },
              layout: "rows",
              views: ["rows", "table", "board"],
              columns: ["title", "owner", "state", "due"],
              opens: "entry",
            },
          ],
        },
        {
          id: "entry",
          param: "key",
          blocks: [{ type: "record", id: "details", list: "work", fields: ["title"] }],
        },
      ],
      ...overrides,
    },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "person:rhea",
    people: [],
    lists: [],
  });

  it("offers only readable Money sections and preserves hidden owner parts on edits", () => {
    const view: KinSpaceView = {
      ...tasksView({
        pages: [{ id: "home", blocks: [kinSpaceStarterEntries("money")] }],
        hiddenParts: ["recent"],
      }),
      space: "money",
      ownerLevel: false,
    };
    const layout = kinSpaceHome(view, m);
    expect(layout.page?.blocks).toEqual([]);
    expect(layout.money).toEqual(["ledgers", "owed", "look", "folds"]);
    expect(layout.choices.map((choice) => choice.id)).toEqual(
      layout.money.map((id) => "home:" + id),
    );
    expect(layout.choices[0]?.change.hiddenParts).toEqual(["recent", "ledgers"]);
    const owner = kinSpaceHome(
      { ...view, ownerLevel: true, lists: [{ list: "invoices", fields: [], rows: [], more: 0 }] },
      m,
    );
    expect(owner.money).toContain("bank");
    expect(owner.page?.blocks.map((block) => block.id)).toEqual(["entries"]);
    expect(kinSpaceHome(tasksView(), m).choices).toEqual([]);
  });

  it("selects a composed tab by id and never injects a home into an empty layout", () => {
    const view = tasksView({
      composed: true,
      pages: [
        { id: "home", blocks: [] },
        { id: "details", param: "key", blocks: [] },
        {
          id: "setup",
          title: "Accounts",
          blocks: [{ type: "slot", id: "setup-alerts", slot: "bankAlerts" }],
        },
      ],
    });
    const selected = kinSpaceHome(view, m, "setup");
    expect(selected.tabs.map((tab) => tab.title)).toEqual(["Tasks", "Accounts"]);
    expect(selected.page?.blocks.map((block) => block.id)).toEqual(["setup-alerts"]);
    const empty = kinSpaceHome(view, m, "removed");
    expect(empty.page?.blocks).toEqual([]);
    expect(empty.work).toBeNull();
    expect(empty.kind).toBeNull();
    expect(empty.money).toEqual([]);
  });

  it("exposes kind, hides starter entries by default, respects hiddenParts: [] and keeps custom titles visible", () => {
    const starter = kinSpaceHome(tasksView(), m);
    expect(starter.kind).toBe("tasks");
    expect(starter.work).toBe("tasks");
    expect(starter.page?.blocks).toEqual([]);

    const shownAll = kinSpaceHome(tasksView({ hiddenParts: [] }), m);
    expect(shownAll.kind).toBe("tasks");
    expect(shownAll.page?.blocks.map((block) => block.id)).toEqual(["entries"]);

    const customTitle = kinSpaceHome(tasksView({}, "Urgent tasks"), m);
    expect(customTitle.kind).toBe("tasks");
    expect(customTitle.page?.blocks.map((block) => block.id)).toEqual(["entries"]);
  });
});

it("opens a custom-list record on its own list, never Tasks or Money", () => {
  const key = "SITE-7";
  const row = { key, rev: 1, values: {}, can: { edit: true, remove: false } };
  const view = { opened: [{ list: "list:site_visits" as const, row }] };
  expect(kinSpaceFullRecord(view, key)).toEqual({ kind: "register", list: "site_visits", key });
  expect(kinSpaceFullRecord(view, "SITE-8")).toBeNull();
  expect(kinSpaceFullRecord({ opened: [{ list: "invoices", row }] }, key)).toEqual({
    kind: "entry",
    key,
  });
});
