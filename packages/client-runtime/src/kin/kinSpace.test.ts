import {
  KIN_SPACE_HOME_SLOTS,
  KIN_SPACE_SLOT_PART,
  kinSpaceComposeHome,
  kinSpaceStarterEntries,
  type KinSpaceBody,
  type KinSpaceField,
  type KinSpaceHomeKind,
  type KinSpaceHomePart,
  type KinSpaceSlot,
  type KinSpaceView,
} from "@t3tools/contracts";
import { mFallback, type M, type Msg } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { KIN_MONEY_BLOCKS } from "./kinMoney.ts";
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

  it("keeps a renewal day on its calendar date west of UTC", () => {
    expect(kinSpaceDay("2028-02-29", { zone: "America/Los_Angeles", locale: "en-GB", now })).toBe(
      "29 Feb 2028",
    );
  });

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

  const prospectsBody: KinSpaceBody = {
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
    expect(selected.choices).not.toHaveLength(0);
    expect(
      kinSpaceHome({ ...view, space: "mine-inventedrota00001", privateArchived: true }, m, "setup")
        .choices,
    ).toEqual([]);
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

    const customView = tasksView({}, "Urgent tasks");
    const customTitle = kinSpaceHome(customView, m);
    expect(customTitle.kind).toBe("tasks");
    expect(customTitle.work).toBe("tasks");
    expect(customTitle.page?.blocks.map((block) => block.id)).toEqual(["entries"]);
    const composedCustom = kinSpaceHome(
      { ...customView, body: kinSpaceComposeHome("tasks", customView.body) },
      m,
    );
    expect(composedCustom.page?.blocks.map((block) => block.id)).toEqual(["entries", "task-queue"]);
  });

  it("names a home's parts in its layout menu as their own pages do, never by the slot's name", () => {
    const label = (view: KinSpaceView) =>
      kinSpaceHome({ ...view, ownerLevel: true }, m).choices.map((one) => one.label);
    expect(label(tasksView({ hiddenParts: [] }))).toEqual(["Tasks", "Tasks as a list"]);
    const composed = kinSpaceComposeHome("tasks", tasksView({ hiddenParts: [] }).body);
    expect(label({ ...tasksView(), body: composed })).toEqual(["Tasks as a list", "Tasks"]);
    const hidden = kinSpaceComposeHome("tasks", tasksView().body);
    expect(label({ ...tasksView(), body: hidden })).toEqual(["Tasks as a list", "Tasks"]);
    const custom = kinSpaceComposeHome("tasks", tasksView({}, "Urgent tasks").body);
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

  it("orders composed Money parts to match KIN_MONEY_BLOCKS and keeps composed homes equivalent to rev0", () => {
    const parts = KIN_SPACE_HOME_SLOTS.money.flatMap(({ part }) => (part === null ? [] : [part]));
    expect([...new Set(parts)]).toEqual(KIN_MONEY_BLOCKS);

    const starterBody = (
      name: string,
      kind: KinSpaceHomeKind,
      overrides: Partial<KinSpaceBody> = {},
    ): KinSpaceBody => {
      const entries = kinSpaceStarterEntries(kind);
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
      const seen = new Set<KinSpaceHomePart>();
      const out: Array<KinSpaceHomePart> = [];
      for (const block of blocks) {
        if (block.type !== "slot" || !block.slot) continue;
        const part =
          block.slot === "bankAlerts" || block.slot === "bankStatement"
            ? "bank"
            : KIN_SPACE_SLOT_PART[block.slot as keyof typeof KIN_SPACE_SLOT_PART];
        if (!part || seen.has(part)) continue;
        seen.add(part);
        out.push(part);
      }
      return out;
    };
    const invoices = [{ list: "invoices" as const, fields: [], rows: [], more: 0 }];
    const cases: ReadonlyArray<{
      readonly space: KinSpaceHomeKind;
      readonly name: string;
      readonly overrides?: Partial<KinSpaceBody>;
      readonly lists?: KinSpaceView["lists"];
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
      const baseView: KinSpaceView = {
        ...tasksView(),
        space: c.space,
        body: rev0Body,
        ownerLevel: c.ownerLevel ?? true,
        lists: c.lists ?? [],
      };
      const rev0 = kinSpaceHome(baseView, m);
      const composed = kinSpaceHome(
        { ...baseView, body: kinSpaceComposeHome(c.space, rev0Body) },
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
    const composedMoney = kinSpaceComposeHome("money", moneyBody);
    const composedNonOwner = kinSpaceHome(
      { ...tasksView(), space: "money", body: composedMoney, ownerLevel: false, lists: [] },
      m,
    );
    expect(
      (composedNonOwner.page?.blocks ?? [])
        .filter((b): b is KinSpaceSlot => b.type === "slot")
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
    expect(kinSpaceHome(ownerMoney, m).choices).not.toEqual([]);
    expect(kinSpaceHome({ ...ownerMoney, team: archivedTeam }, m).choices).toEqual([]);
    expect(
      kinSpaceHome({ ...tasksView(), space: "money", body: composedMoney, team: archivedTeam }, m)
        .choices,
    ).toEqual([]);

    expect(kinSpaceComposeHome("prospects", prospectsBody)).toBe(prospectsBody);
    const prospects = kinSpaceHome(prospectsView, m);
    expect(prospects.kind).toBeNull();
    expect(prospects.work).toBeNull();
    expect(prospects.money).toEqual([]);
    expect(prospects.page?.blocks.map((b) => b.id)).toEqual(["deal-filters", "pipeline"]);
  });

  it("names an untitled block in English even when the app translates", () => {
    const marked = ((message: string | Msg) => `«${mFallback(message)}»`) as M;
    expect(kinSpaceHome(prospectsView, marked).choices.map((choice) => choice.label)).toEqual([
      "«Deal filters»",
      "Deals",
    ]);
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
