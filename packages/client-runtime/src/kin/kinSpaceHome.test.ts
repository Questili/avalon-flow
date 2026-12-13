import {
  KIN_SPACE_HOME_SLOTS,
  KIN_SPACE_SLOT_PART,
  kinSpaceComposeHome,
  kinSpaceStarterEntries,
  type KinSpaceBody,
  type KinSpaceHomeKind,
  type KinSpaceHomePart,
  type KinSpaceSlot,
  type KinSpaceView,
} from "@t3tools/contracts";
import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { KIN_MONEY_BLOCKS } from "./kinMoney.ts";
import { kinSpaceHome } from "./kinSpaceHome.ts";

const m = mFallback;

function starterBody(
  name: string,
  kind: KinSpaceHomeKind,
  overrides: Partial<KinSpaceBody> = {},
): KinSpaceBody {
  const entries = kinSpaceStarterEntries(kind);
  const {
    columns,
    source: { list },
  } = entries;
  const fields =
    list === "clients"
      ? [...columns, "notes"]
      : list === "invoices"
        ? [...columns, "owner", "updated"]
        : [...columns, "updated"];
  return {
    name,
    version: 1,
    pages: [
      { id: "home", blocks: [entries] },
      { id: "entry", param: "key", blocks: [{ type: "record", id: "details", list, fields }] },
    ],
    ...overrides,
  };
}

function viewOf(
  space: string,
  body: KinSpaceBody,
  overrides: Partial<KinSpaceView> = {},
): KinSpaceView {
  return {
    space,
    body,
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "person:rhea",
    people: [],
    lists: [],
    ownerLevel: true,
    ...overrides,
  };
}

function visiblePartsFromComposed(blocks: ReadonlyArray<{ type: string; slot?: string }>) {
  const parts: Array<KinSpaceHomePart> = [];
  const seen = new Set<KinSpaceHomePart>();
  for (const block of blocks) {
    if (block.type !== "slot" || !block.slot) continue;
    const part =
      block.slot === "bankAlerts" || block.slot === "bankStatement"
        ? "bank"
        : KIN_SPACE_SLOT_PART[block.slot as keyof typeof KIN_SPACE_SLOT_PART];
    if (!part || seen.has(part)) continue;
    seen.add(part);
    parts.push(part);
  }
  return parts;
}

describe("kinSpaceHome over untouched and composed homes", () => {
  it("orders composed Money's parts as the untouched home draws them", () => {
    const parts = KIN_SPACE_HOME_SLOTS.money.flatMap(({ part }) => (part === null ? [] : [part]));
    expect([...new Set(parts)]).toEqual(KIN_MONEY_BLOCKS);
  });

  it("produces equivalent visible sections with no doubled lists across untouched rev0 and Chief-expanded homes", () => {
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
      {
        space: "money",
        name: "Money",
        lists: [{ list: "invoices", fields: [], rows: [], more: 0 }],
      },
      {
        space: "money",
        name: "Money",
        ownerLevel: false,
        lists: [{ list: "invoices", fields: [], rows: [], more: 0 }],
      },
      { space: "tasks", name: "Tasks", overrides: { hiddenParts: [] } },
      { space: "tasks", name: "Tasks", overrides: { hiddenParts: ["tasks", "entries"] } },
      {
        space: "money",
        name: "Money",
        overrides: { hiddenParts: ["bank", "owed", "entries"] },
        lists: [{ list: "invoices", fields: [], rows: [], more: 0 }],
      },
    ];

    for (const c of cases) {
      const rev0Body = starterBody(c.name, c.space, c.overrides);
      const rev0 = kinSpaceHome(
        viewOf(c.space, rev0Body, {
          ...(c.lists ? { lists: c.lists } : {}),
          ...(c.ownerLevel !== undefined ? { ownerLevel: c.ownerLevel } : {}),
        }),
        m,
      );
      const expandedBody = kinSpaceComposeHome(c.space, rev0Body);
      const composed = kinSpaceHome(
        viewOf(c.space, expandedBody, {
          ...(c.lists ? { lists: c.lists } : {}),
          ...(c.ownerLevel !== undefined ? { ownerLevel: c.ownerLevel } : {}),
        }),
        m,
      );

      // Untouched rev0 keeps legacy home kind and hiddenParts controls; composed switches to explicit blocks.
      expect(rev0.kind).toBe(c.space);
      expect(composed.kind).toBeNull();
      expect(composed.work).toBeNull();
      expect(composed.money).toEqual([]);

      // Native sections match in exact order.
      const rev0NativeParts: ReadonlyArray<KinSpaceHomePart> =
        c.space === "money" ? rev0.money : rev0.work ? [rev0.work] : [];
      const composedNativeParts = visiblePartsFromComposed(composed.page?.blocks ?? []);
      expect(composedNativeParts).toEqual(rev0NativeParts);

      // Starter entries visibility matches exactly (no doubled lists on default rev0).
      const rev0HasEntries = (rev0.page?.blocks ?? []).some((block) => block.id === "entries");
      const composedHasEntries = (composed.page?.blocks ?? []).some(
        (block) => block.id === "entries",
      );
      expect(composedHasEntries).toBe(rev0HasEntries);

      // Fallback record page never leaks into home tabs.
      expect(rev0.tabs).toEqual([{ id: "home", title: c.name }]);
      expect(composed.tabs).toEqual([{ id: "home", title: c.name }]);
    }
  });

  it("enforces owner access and invoices-off gating on both rev0 and composed Money homes", () => {
    const rev0Body = starterBody("Money", "money");
    const expandedBody = kinSpaceComposeHome("money", rev0Body);

    // Non-owner with Invoices section off: no owner slots and no invoices entries in either view.
    const rev0NonOwner = kinSpaceHome(
      viewOf("money", rev0Body, { ownerLevel: false, lists: [] }),
      m,
    );
    const composedNonOwner = kinSpaceHome(
      viewOf("money", expandedBody, { ownerLevel: false, lists: [] }),
      m,
    );

    expect(rev0NonOwner.money).toEqual(["ledgers", "owed", "look", "folds"]);
    expect(rev0NonOwner.choices.map((choice) => choice.id)).toEqual([
      "home:ledgers",
      "home:owed",
      "home:look",
      "home:folds",
    ]);

    const visibleSlots = (composedNonOwner.page?.blocks ?? []).filter(
      (block): block is KinSpaceSlot => block.type === "slot",
    );
    expect(visibleSlots.map((block) => block.slot)).toEqual([
      "moneyActions",
      "moneyLedgers",
      "moneyOwed",
      "moneyLook",
      "moneyFolds",
    ]);
    expect(composedNonOwner.choices.some((choice) => choice.id === "block:entries")).toBe(false);
    expect(composedNonOwner.choices.some((choice) => choice.id === "block:money-bank")).toBe(false);
    expect(composedNonOwner.choices.some((choice) => choice.id === "block:bank-alerts")).toBe(
      false,
    );
    expect(composedNonOwner.choices.some((choice) => choice.id === "block:money-recent")).toBe(
      false,
    );
    expect(composedNonOwner.choices.some((choice) => choice.id === "block:money-partners")).toBe(
      false,
    );

    // Archived team layout disables choices in both rev0 and composed views.
    const archivedTeam = { rev: 1, edit: true, archived: true as const };
    expect(kinSpaceHome(viewOf("money", rev0Body, { team: archivedTeam }), m).choices).toEqual([]);
    expect(kinSpaceHome(viewOf("money", expandedBody, { team: archivedTeam }), m).choices).toEqual(
      [],
    );
  });

  it("keeps customized entries visible alongside native slots in both rev0 and composed views", () => {
    const customBody = starterBody("Tasks", "tasks", {
      pages: [
        {
          id: "home",
          blocks: [{ ...kinSpaceStarterEntries("tasks"), title: "Urgent tasks" }],
        },
        starterBody("Tasks", "tasks").pages[1]!,
      ],
    });
    const rev0 = kinSpaceHome(viewOf("tasks", customBody), m);
    const composed = kinSpaceHome(viewOf("tasks", kinSpaceComposeHome("tasks", customBody)), m);

    expect(rev0.work).toBe("tasks");
    expect(rev0.page?.blocks.map((block) => block.id)).toEqual(["entries"]);
    expect(composed.page?.blocks.map((block) => block.id)).toEqual(["entries", "task-queue"]);
  });

  it("leaves non-home spaces like Prospects unchanged in kinSpaceComposeHome", () => {
    const prospects: KinSpaceBody = {
      name: "Prospects",
      version: 1,
      pages: [
        {
          id: "home",
          blocks: [
            { type: "slot", id: "deal-filters", slot: "dealFilters" },
            {
              type: "list",
              id: "pipeline",
              title: "Pipeline",
              source: { list: "deals" },
              layout: "board",
              groupBy: "stage",
              columns: ["title"],
              opens: "deal",
            },
          ],
        },
        { id: "deal", param: "key", blocks: [{ type: "slot", id: "deal-record", slot: "deal" }] },
      ],
    };
    expect(kinSpaceComposeHome("prospects", prospects)).toBe(prospects);
    const layout = kinSpaceHome(viewOf("prospects", prospects), m);
    expect(layout.kind).toBeNull();
    expect(layout.work).toBeNull();
    expect(layout.money).toEqual([]);
    expect(layout.page?.blocks.map((block) => block.id)).toEqual(["deal-filters", "pipeline"]);
  });
});
