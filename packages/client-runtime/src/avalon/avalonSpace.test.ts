import {
  AVALON_SPACE_HOME_SLOTS,
  AVALON_SPACE_SLOT_PART,
  avalonSpaceComposeHome,
  avalonSpaceStarterEntries,
  type AvalonSpaceBody,
  type AvalonSpaceField,
  type AvalonSpaceHomeKind,
  type AvalonSpaceHomePart,
  type AvalonSpaceSlot,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { mSource, type M, type Msg } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { AVALON_MONEY_BLOCKS } from "./avalonMoney.ts";
import {
  avalonProspectsHome,
  avalonSpaceFullRecord,
  avalonSpaceDay,
  avalonSpaceMorph,
  avalonSpaceMorphs,
} from "./avalonSpace.ts";
import { avalonSpaceHome } from "./avalonSpaceHome.ts";

const fields: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Deal", kind: "text", writes: false },
  { name: "stage", label: "Stage", kind: "choice", options: [], writes: true },
  { name: "value", label: "Value", kind: "money", writes: false },
];
const body: AvalonSpaceBody = {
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

describe("avalonSpaceMorph", () => {
  it("offers only the shapes the list's fields fit, never a calendar without a date", () => {
    expect(avalonSpaceMorphs(fields)).toEqual(["rows", "table", "board", "figure"]);
  });

  it("is one set op that keeps the source and carries the grouping and total", () => {
    expect(avalonSpaceMorph(body, "pipeline", "board", fields)).toEqual({
      op: "set",
      part: "pipeline",
      props: { type: "list", layout: "board", groupBy: "stage" },
    });
    expect(avalonSpaceMorph(body, "pipeline", "figure", fields)).toEqual({
      op: "set",
      part: "pipeline",
      props: { type: "figure", agg: { op: "sum", field: "value" }, groupBy: null },
    });
    expect(avalonSpaceMorph(body, "nope", "table", fields)).toBeNull();
  });
});

describe("where prospects live for a viewer", () => {
  it("is their Prospects space only while it is in their dock", () => {
    const prospects = { id: "prospects", name: "Prospects", rev: 0, mine: false, dock: true };
    expect(avalonProspectsHome([prospects])).toBe(true);
    // Taken out of the dock, Clients lists them again.
    expect(avalonProspectsHome([{ ...prospects, dock: false }])).toBe(false);
    // Not listed (no prospect or deal seen yet, or no Clients place), loading, or no spaces.
    expect(avalonProspectsHome([{ ...prospects, id: "leads" }])).toBe(false);
    expect(avalonProspectsHome([])).toBe(false);
    expect(avalonProspectsHome(null)).toBe(false);
  });
});

describe("avalonSpaceDay", () => {
  const now = Date.parse("2026-11-10T12:00:00.000Z");

  it("keeps a renewal day on its calendar date west of UTC", () => {
    expect(
      avalonSpaceDay("2028-02-29", { zone: "America/Los_Angeles", locale: "en-GB", now }),
    ).toBe("29 Feb 2028");
  });

  it("formats company-zoned timestamps in the company timezone and omits the current year", () => {
    // 2026-11-15T00:00:00+05:30 is 2026-11-14T18:30:00Z (still 14 Nov in western timezones).
    expect(
      avalonSpaceDay("2026-11-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Nov");
  });

  it("includes the year when the company calendar day is in a different year", () => {
    expect(
      avalonSpaceDay("2027-01-14T18:30:00.000Z", {
        zone: "Asia/Kolkata",
        locale: "en-GB",
        now,
      }),
    ).toBe("15 Jan 2027");
  });
});

describe("avalonSpaceHome", () => {
  const m = mSource;
  const tasksView = (
    overrides: Partial<AvalonSpaceBody> = {},
    entryTitle = "Tasks",
  ): AvalonSpaceView => ({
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

  const prospectsBody: AvalonSpaceBody = {
    ...body,
    pages: [
      {
        id: "home",
        blocks: [
          { type: "slot", id: "deal-filters", slot: "dealFilters" },
          ...body.pages[0]!.blocks,
        ],
      },
    ],
  };
  const prospectsView = { ...tasksView(), space: "prospects", body: prospectsBody };

  it("offers only readable Money sections and preserves hidden owner parts on edits", () => {
    const view: AvalonSpaceView = {
      ...tasksView({
        pages: [{ id: "home", blocks: [avalonSpaceStarterEntries("money")] }],
        hiddenParts: ["recent"],
      }),
      space: "money",
      ownerLevel: false,
    };
    const layout = avalonSpaceHome(view, m);
    expect(layout.page?.blocks).toEqual([]);
    expect(layout.money).toEqual(["ledgers", "owed", "look", "folds"]);
    expect(layout.choices.map((choice) => choice.id)).toEqual(
      layout.money.map((id) => "home:" + id),
    );
    expect(layout.choices[0]?.change.hiddenParts).toEqual(["recent", "ledgers"]);
    const owner = avalonSpaceHome(
      { ...view, ownerLevel: true, lists: [{ list: "invoices", fields: [], rows: [], more: 0 }] },
      m,
    );
    expect(owner.money).toContain("bank");
    expect(owner.page?.blocks.map((block) => block.id)).toEqual(["entries"]);
    expect(avalonSpaceHome(tasksView(), m).choices).toEqual([]);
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
    const selected = avalonSpaceHome(view, m, "setup");
    expect(selected.choices).not.toHaveLength(0);
    expect(
      avalonSpaceHome(
        { ...view, space: "mine-inventedrota00001", privateArchived: true },
        m,
        "setup",
      ).choices,
    ).toEqual([]);
    expect(selected.tabs.map((tab) => tab.title)).toEqual(["Tasks", "Accounts"]);
    expect(selected.page?.blocks.map((block) => block.id)).toEqual(["setup-alerts"]);
    const empty = avalonSpaceHome(view, m, "removed");
    expect(empty.page?.blocks).toEqual([]);
    expect(empty.work).toBeNull();
    expect(empty.kind).toBeNull();
    expect(empty.money).toEqual([]);
  });

  it("exposes kind, hides starter entries by default, respects hiddenParts: [] and keeps custom titles visible", () => {
    const starter = avalonSpaceHome(tasksView(), m);
    expect(starter.kind).toBe("tasks");
    expect(starter.work).toBe("tasks");
    expect(starter.page?.blocks).toEqual([]);

    const shownAll = avalonSpaceHome(tasksView({ hiddenParts: [] }), m);
    expect(shownAll.kind).toBe("tasks");
    expect(shownAll.page?.blocks.map((block) => block.id)).toEqual(["entries"]);

    const customView = tasksView({}, "Urgent tasks");
    const customTitle = avalonSpaceHome(customView, m);
    expect(customTitle.kind).toBe("tasks");
    expect(customTitle.work).toBe("tasks");
    expect(customTitle.page?.blocks.map((block) => block.id)).toEqual(["entries"]);
    const composedCustom = avalonSpaceHome(
      { ...customView, body: avalonSpaceComposeHome("tasks", customView.body) },
      m,
    );
    expect(composedCustom.page?.blocks.map((block) => block.id)).toEqual(["entries", "task-queue"]);
  });

  it("names a home's parts in its layout menu as their own pages do, never by the slot's name", () => {
    const label = (view: AvalonSpaceView) =>
      avalonSpaceHome({ ...view, ownerLevel: true }, m).choices.map((one) => one.label);
    expect(label(tasksView({ hiddenParts: [] }))).toEqual(["Tasks", "Tasks as a list"]);
    const composed = avalonSpaceComposeHome("tasks", tasksView({ hiddenParts: [] }).body);
    expect(label({ ...tasksView(), body: composed })).toEqual(["Tasks as a list", "Tasks"]);
    const hidden = avalonSpaceComposeHome("tasks", tasksView().body);
    expect(label({ ...tasksView(), body: hidden })).toEqual(["Tasks as a list", "Tasks"]);
    const custom = avalonSpaceComposeHome("tasks", tasksView({}, "Urgent tasks").body);
    expect(label({ ...tasksView(), body: custom })).toEqual(["Urgent tasks", "Tasks"]);
    const renamed = {
      ...composed,
      pages: composed.pages.map((page) => ({
        ...page,
        blocks: page.blocks.map((block) =>
          block.id === "task-queue" ? { ...block, title: "Our queue" } : block,
        ),
      })),
    };
    expect(label({ ...tasksView(), body: renamed })).toEqual(["Tasks as a list", "Our queue"]);
  });

  it("orders composed Money parts to match AVALON_MONEY_BLOCKS and keeps composed homes equivalent to rev0", () => {
    const parts = AVALON_SPACE_HOME_SLOTS.money.flatMap(({ part }) =>
      part === null ? [] : [part],
    );
    expect([...new Set(parts)]).toEqual(AVALON_MONEY_BLOCKS);

    const starterBody = (
      name: string,
      kind: AvalonSpaceHomeKind,
      overrides: Partial<AvalonSpaceBody> = {},
    ): AvalonSpaceBody => {
      const entries = avalonSpaceStarterEntries(kind);
      return {
        name,
        version: 1,
        pages: [
          { id: "home", blocks: [entries] },
          {
            id: "entry",
            param: "key",
            blocks: [
              {
                type: "record",
                id: "details",
                list: entries.source.list,
                fields: entries.columns,
              },
            ],
          },
        ],
        ...overrides,
      };
    };
    const visibleParts = (blocks: ReadonlyArray<{ type: string; slot?: string }>) => {
      const seen = new Set<AvalonSpaceHomePart>();
      const out: Array<AvalonSpaceHomePart> = [];
      for (const block of blocks) {
        if (block.type !== "slot" || !block.slot) continue;
        const part =
          block.slot === "bankAlerts" || block.slot === "bankStatement"
            ? "bank"
            : AVALON_SPACE_SLOT_PART[block.slot as keyof typeof AVALON_SPACE_SLOT_PART];
        if (!part || seen.has(part)) continue;
        seen.add(part);
        out.push(part);
      }
      return out;
    };
    const invoices = [{ list: "invoices" as const, fields: [], rows: [], more: 0 }];
    const cases: ReadonlyArray<{
      readonly space: AvalonSpaceHomeKind;
      readonly name: string;
      readonly overrides?: Partial<AvalonSpaceBody>;
      readonly lists?: AvalonSpaceView["lists"];
      readonly ownerLevel?: boolean;
    }> = [
      { space: "tasks", name: "Tasks" },
      { space: "projects", name: "Projects" },
      { space: "clients", name: "Clients" },
      { space: "tasks", name: "Tasks", overrides: { hiddenParts: [] } },
      { space: "tasks", name: "Tasks", overrides: { hiddenParts: ["tasks", "entries"] } },
      { space: "money", name: "Money", lists: invoices },
      { space: "money", name: "Money", ownerLevel: false, lists: invoices },
      {
        space: "money",
        name: "Money",
        overrides: { hiddenParts: ["bank", "owed", "entries"] },
        lists: invoices,
      },
    ];
    for (const c of cases) {
      const rev0Body = starterBody(c.name, c.space, c.overrides);
      const baseView: AvalonSpaceView = {
        ...tasksView(),
        space: c.space,
        body: rev0Body,
        ownerLevel: c.ownerLevel ?? true,
        lists: c.lists ?? [],
      };
      const rev0 = avalonSpaceHome(baseView, m);
      const composed = avalonSpaceHome(
        { ...baseView, body: avalonSpaceComposeHome(c.space, rev0Body) },
        m,
      );
      expect(rev0.kind).toBe(c.space);
      expect(composed.kind).toBeNull();
      expect(composed.work).toBeNull();
      expect(composed.money).toEqual([]);
      expect(visibleParts(composed.page?.blocks ?? [])).toEqual(
        c.space === "money" ? rev0.money : rev0.work ? [rev0.work] : [],
      );
      expect((composed.page?.blocks ?? []).some((b) => b.id === "entries")).toBe(
        (rev0.page?.blocks ?? []).some((b) => b.id === "entries"),
      );
      expect(rev0.tabs).toEqual([{ id: "home", title: c.name }]);
      expect(composed.tabs).toEqual([{ id: "home", title: c.name }]);
    }

    const moneyBody = starterBody("Money", "money");
    const composedMoney = avalonSpaceComposeHome("money", moneyBody);
    const composedNonOwner = avalonSpaceHome(
      { ...tasksView(), space: "money", body: composedMoney, ownerLevel: false, lists: [] },
      m,
    );
    expect(
      (composedNonOwner.page?.blocks ?? [])
        .filter((b): b is AvalonSpaceSlot => b.type === "slot")
        .map((b) => b.slot),
    ).toEqual(["moneyActions", "moneyLedgers", "moneyOwed", "moneyLook", "moneyFolds"]);
    expect(composedNonOwner.choices.map((c) => c.id)).toEqual([
      "block:money-actions",
      "block:money-ledgers",
      "block:money-owed",
      "block:money-look",
      "block:money-folds",
    ]);
    const archivedTeam = { rev: 1, edit: true, archived: true as const };
    const ownerMoney = { ...tasksView(), space: "money", body: moneyBody, ownerLevel: true };
    expect(avalonSpaceHome(ownerMoney, m).choices).not.toEqual([]);
    expect(avalonSpaceHome({ ...ownerMoney, team: archivedTeam }, m).choices).toEqual([]);
    expect(
      avalonSpaceHome(
        { ...tasksView(), space: "money", body: composedMoney, team: archivedTeam },
        m,
      ).choices,
    ).toEqual([]);

    expect(avalonSpaceComposeHome("prospects", prospectsBody)).toBe(prospectsBody);
    const prospects = avalonSpaceHome(prospectsView, m);
    expect(prospects.kind).toBeNull();
    expect(prospects.work).toBeNull();
    expect(prospects.money).toEqual([]);
    expect(prospects.page?.blocks.map((b) => b.id)).toEqual(["deal-filters", "pipeline"]);
  });

  it("names an untitled block in English even when the app translates", () => {
    const marked = ((message: string | Msg) => `«${mSource(message)}»`) as M;
    expect(avalonSpaceHome(prospectsView, marked).choices.map((choice) => choice.label)).toEqual([
      "«Deal filters»",
      "Deals",
    ]);
  });
});

it("opens a custom-list record on its own list, never Tasks or Money", () => {
  const key = "SITE-7";
  const row = { key, rev: 1, values: {}, can: { edit: true, remove: false } };
  const view = { opened: [{ list: "list:site_visits" as const, row }] };
  expect(avalonSpaceFullRecord(view, key)).toEqual({ kind: "register", list: "site_visits", key });
  expect(avalonSpaceFullRecord(view, "SITE-8")).toBeNull();
  expect(avalonSpaceFullRecord({ opened: [{ list: "invoices", row }] }, key)).toEqual({
    kind: "entry",
    key,
  });
});
