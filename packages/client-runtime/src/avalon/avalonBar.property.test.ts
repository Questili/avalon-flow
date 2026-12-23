import { assert, it } from "@effect/vitest";
import {
  avalonBarIsFixedTab,
  avalonBarNormalizeTabs,
  avalonBarOrder,
  type AvalonShell,
  type AvalonSpaceBar,
} from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";

import {
  avalonBarLayout,
  avalonBarMiddleTabs,
  avalonBarMutationCurrent,
  avalonBarPersonalMutation,
  type AvalonBarPersonalAction,
  type AvalonBarTab,
} from "./avalonBar.ts";
import type { AvalonDockTab } from "./avalonJoin.ts";
import type { AvalonDestination, AvalonNavigationSpace } from "./avalonNavigation.ts";

const flag = Arbitrary.schema(Schema.Boolean);
const pick = <const L extends ReadonlyArray<string>>(literals: L) =>
  Arbitrary.schema(Schema.Literals(literals));
const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** All tab tokens that can appear in current, legacy, or untrusted saved bars. */
const RAW_TABS = [
  "chats",
  "files",
  "tasks",
  "money",
  "clients",
  "deals",
  "space:tasks",
  "space:money",
  "space:clients",
  "space:projects",
  "space:prospects",
  "space:ops",
  "space:secret",
  "space:archived-one",
  "list:bookings",
  "list:expenses",
] as const;

const EDITABLE_TABS: readonly AvalonBarTab[] = [
  "tasks",
  "money",
  "clients",
  "deals",
  "space:projects",
  "space:prospects",
  "space:ops",
  "space:secret",
];

const rawTabList = Arbitrary.array(pick(RAW_TABS), { maxLength: 9 });
const collapseArb = Arbitrary.all({ deals: flag, clients: flag });

const savedBarTabs = Arbitrary.all([flag, Arbitrary.array(pick(RAW_TABS), { maxLength: 7 })]).pipe(
  Arbitrary.map(([isNull, tabs]): readonly string[] | null => (isNull ? null : tabs)),
);

const viewerScenario = Arbitrary.all({
  hasTasks: flag,
  hasMoney: flag,
  hasClientsDest: flag,
  hasFiles: flag,
  seesClients: flag,
  dealsSectionOn: flag,
  moneyDockOn: flag,
  clientsDockOn: flag,
  hasTasksSpace: flag,
  hasMoneySpace: flag,
  hasClientsSpace: flag,
  hasProjectsSpace: flag,
  projectsArchived: flag,
  hasProspectsSpace: flag,
  prospectsArchived: flag,
  hasOpsSpace: flag,
  opsArchived: flag,
  opsShared: flag,
  hasSecretSpace: flag,
  secretArchived: flag,
  hasLegacyList: flag,
  teamTabs: savedBarTabs,
  personalTabs: savedBarTabs,
  teamRev: int(0, 5),
  personalRev: int(0, 5),
  barMissing: flag,
}).pipe(
  Arbitrary.map((s) => {
    const destinations: AvalonDestination[] = ["chats"];
    if (s.hasTasks) destinations.push("tasks");
    if (s.hasMoney) destinations.push("money");
    if (s.hasClientsDest) destinations.push("clients");
    if (s.hasFiles) destinations.push("files");

    const shell: AvalonShell = {
      rev: 1,
      sections: [
        { id: "clients", on: true, dock: s.clientsDockOn },
        { id: "money", on: true, dock: s.moneyDockOn },
        { id: "deals", on: s.dealsSectionOn },
        { id: "list:bookings", on: true, dock: true },
      ],
    };

    const spaces: AvalonNavigationSpace[] = [];
    if (s.hasTasksSpace) spaces.push({ id: "tasks", name: "Tasks" });
    if (s.hasMoneySpace) spaces.push({ id: "money", name: "Money" });
    if (s.hasClientsSpace) spaces.push({ id: "clients", name: "Clients" });
    if (s.hasProjectsSpace)
      spaces.push({
        id: "projects",
        name: "Projects",
        ...(s.projectsArchived ? { archived: true as const } : {}),
      });
    if (s.hasProspectsSpace)
      spaces.push({
        id: "prospects",
        name: "Prospects",
        ...(s.prospectsArchived ? { archived: true as const } : {}),
      });
    if (s.hasOpsSpace)
      spaces.push({
        id: "ops",
        name: "Operations",
        ...(s.opsShared ? { shared: true as const } : {}),
        ...(s.opsArchived ? { archived: true as const } : {}),
      });
    if (s.hasSecretSpace)
      spaces.push({
        id: "secret",
        name: "Secret",
        ...(s.secretArchived ? { archived: true as const } : {}),
      });

    const bar: AvalonSpaceBar | undefined = s.barMissing
      ? undefined
      : {
          team: { rev: s.teamRev, tabs: s.teamTabs },
          personal: { rev: s.personalRev, tabs: s.personalTabs },
        };

    const lists = s.hasLegacyList ? [{ list: "bookings", name: "Bookings" }] : [];

    return {
      raw: s,
      input: {
        destinations,
        shell,
        seesClients: s.seesClients,
        bar,
        spaces,
        lists,
      },
    };
  }),
);

const barAction: Arbitrary.Arbitrary<AvalonBarPersonalAction> = Arbitrary.all({
  kind: pick(["toggle", "replace", "swap", "reset"]),
  a: pick(EDITABLE_TABS),
  b: pick(EDITABLE_TABS),
}).pipe(
  Arbitrary.map(({ kind, a, b }): AvalonBarPersonalAction => {
    switch (kind) {
      case "reset":
        return { kind: "reset" };
      case "toggle":
        return { kind: "toggle", tab: a };
      case "replace":
        return { kind: "replace", replace: a, add: b };
      case "swap":
        return { kind: "swap", tab: a, with: b };
    }
  }),
);

const actionSequence = Arbitrary.array(barAction, { maxLength: 10 });

it.prop(
  "avalonBarNormalizeTabs is idempotent, preserves Chats/Files placement, and honors includeFiles",
  [rawTabList, flag],
  ([tabs, includeFiles]) => {
    const once = avalonBarNormalizeTabs(tabs, { includeFiles });
    const twice = avalonBarNormalizeTabs(once, { includeFiles });
    assert.deepStrictEqual(twice, once);

    // Chats is always present; Files is present iff includeFiles is true.
    assert.isTrue(once.includes("chats"));
    assert.strictEqual(once.includes("files"), includeFiles);

    // Legacy arrays without fixed tabs place Chats first and Files last (when enabled).
    if (!tabs.includes("chats") && !tabs.includes("files")) {
      assert.strictEqual(once[0], "chats");
      if (includeFiles) assert.strictEqual(once.at(-1), "files");
    }

    // Existing custom positions of Chats and Files are preserved.
    if (tabs.includes("chats") && tabs.includes("files") && includeFiles) {
      const origChats = tabs.indexOf("chats");
      const origFiles = tabs.indexOf("files");
      assert.strictEqual(once.indexOf("chats") < once.indexOf("files"), origChats < origFiles);
    }
  },
);

it.prop(
  "avalonBarOrder is idempotent, deduplicates, and canonicalizes primary/deals/clients spaces",
  [rawTabList, collapseArb],
  ([tabs, collapse]) => {
    const once = avalonBarOrder(tabs, collapse);
    const twice = avalonBarOrder(once, collapse);
    assert.deepStrictEqual(twice, once);

    // Unique IDs.
    assert.strictEqual(new Set(once).size, once.length);

    // Primary spaces always drop the redundant `space:` prefix.
    for (const tab of once) {
      assert.notStrictEqual(tab, "space:tasks");
      assert.notStrictEqual(tab, "space:money");
      assert.notStrictEqual(tab, "space:clients");
      if (collapse.deals) assert.notStrictEqual(tab, "deals");
      if (collapse.clients) assert.notStrictEqual(tab, "clients");
    }
  },
);

it.prop(
  "avalonBarLayout guarantees unique tabs, fixed Chats/Files, <=3 removable Spaces, idempotency, and zero unauthorized pin disclosure",
  [viewerScenario],
  ([{ raw, input }]) => {
    const layout = avalonBarLayout(input);
    const { tabs, choices } = layout;

    // 1. Unique visible tab IDs and valid total length (<= 5).
    assert.strictEqual(new Set(tabs).size, tabs.length);
    assert.isAtMost(tabs.length, 5);

    // 2. Chats is always preserved; Files is preserved iff work && files destination.
    const expectFiles = raw.hasTasks && raw.hasFiles;
    assert.isTrue(tabs.includes("chats"));
    assert.strictEqual(tabs.includes("files"), expectFiles);

    // 3. At most 3 editable/removable Spaces.
    const removable = avalonBarMiddleTabs(tabs);
    assert.isAtMost(removable.length, 3);

    // 4. Legacy `list:*` pins never appear as offered choices or visible tabs.
    for (const choice of choices) assert.isFalse(choice.id.startsWith("list:"));
    for (const tab of tabs) assert.isFalse(tab.startsWith("list:"));

    // 5. Zero unauthorized pin disclosure: every visible removable tab must be in viewer's live choices.
    const offeredIds = new Set(choices.map((choice) => choice.id));
    for (const tab of removable) {
      assert.isTrue(offeredIds.has(tab), `unauthorized pin leaked: ${tab}`);
    }

    // Specific permission & archive gates never leak even when saved in personal/team bar.
    if (!raw.hasTasks || !raw.hasClientsDest) {
      assert.isFalse(tabs.includes("clients"));
      assert.isFalse(offeredIds.has("clients"));
    }
    const canSeeFullClients = raw.hasTasks && raw.seesClients && raw.hasClientsDest;
    if (!canSeeFullClients) {
      assert.isFalse(tabs.includes("deals"));
      assert.isFalse(tabs.includes("space:prospects"));
      assert.isFalse(offeredIds.has("deals"));
      assert.isFalse(offeredIds.has("space:prospects"));
    }
    // Project-only viewer with a live Projects Space collapses Clients into `space:projects`.
    if (
      raw.hasTasks &&
      raw.hasClientsDest &&
      !raw.seesClients &&
      raw.hasProjectsSpace &&
      !raw.projectsArchived
    ) {
      assert.isTrue(layout.collapse.clients);
      assert.isFalse(tabs.includes("clients"));
      assert.isFalse(offeredIds.has("clients"));
    }
    if (!raw.hasTasks || !raw.hasMoney) {
      assert.isFalse(tabs.includes("money"));
      assert.isFalse(offeredIds.has("money"));
    }
    if (!raw.hasTasks) {
      assert.deepStrictEqual(tabs, ["chats"]);
      assert.deepStrictEqual(choices, []);
    }
    if (!raw.hasOpsSpace || raw.opsArchived) {
      assert.isFalse(tabs.includes("space:ops"));
      assert.isFalse(offeredIds.has("space:ops"));
    }
    if (!raw.hasSecretSpace || raw.secretArchived) {
      assert.isFalse(tabs.includes("space:secret"));
      assert.isFalse(offeredIds.has("space:secret"));
    }
    assert.isFalse(tabs.includes("space:archived-one"));

    // 6. On a bar-enabled host, re-applying layout.tabs as personal preference is idempotent.
    if (input.bar !== undefined) {
      const rerun = avalonBarLayout({
        ...input,
        bar: {
          team: input.bar.team,
          personal: { rev: input.bar.personal.rev + 1, tabs },
        },
      });
      assert.deepStrictEqual(rerun.tabs, tabs);
    }
  },
);

it.prop(
  "arbitrary sequences of personal bar edits (toggle, replace, swap, reset) preserve Chats/Files, <=3 Spaces, team immutability, and zero unauthorized pins",
  [viewerScenario, actionSequence],
  ([{ raw, input }, actions]) => {
    const teamSnapshot = input.bar?.team ?? { rev: 1, tabs: null };
    let bar: AvalonSpaceBar = {
      team: {
        rev: teamSnapshot.rev,
        tabs: teamSnapshot.tabs === null ? null : [...teamSnapshot.tabs],
      },
      personal: {
        rev: input.bar?.personal.rev ?? 0,
        tabs:
          input.bar?.personal.tabs === null || input.bar?.personal.tabs === undefined
            ? null
            : [...input.bar.personal.tabs],
      },
    };

    const expectFiles = raw.hasTasks && raw.hasFiles;

    for (const action of actions) {
      const before = avalonBarLayout({ ...input, bar });
      const current = avalonBarMutationCurrent(bar, before.tabs);
      const result = avalonBarPersonalMutation({ bar, current, action });

      if (result.kind === "noop") continue;

      if (result.kind === "full") {
        assert.strictEqual(result.current.length, 3);
        for (const tab of result.current) assert.isFalse(avalonBarIsFixedTab(tab));
        continue;
      }

      // Personal mutations never touch team scope and always keep rev exact.
      assert.strictEqual(result.scope, "personal");
      assert.strictEqual(result.rev, bar.personal.rev);

      if (action.kind === "reset") {
        assert.isNull(result.tabs);
      } else {
        assert.isNotNull(result.tabs);
        const saved = result.tabs!;
        assert.strictEqual(new Set(saved).size, saved.length);
        assert.isAtMost(avalonBarMiddleTabs(saved).length, 3);
        assert.isAtMost(saved.length, 5);
        // If current tracked custom fixed-tab positions, fixed tabs remain intact.
        if (current.includes("chats")) assert.isTrue(saved.includes("chats"));
        if (current.includes("files")) assert.isTrue(saved.includes("files"));
      }

      bar = {
        team: bar.team,
        personal: {
          rev: bar.personal.rev + 1,
          tabs: result.tabs === null ? null : [...result.tabs],
        },
      };

      const after = avalonBarLayout({ ...input, bar });
      assert.strictEqual(new Set(after.tabs).size, after.tabs.length);
      assert.isTrue(after.tabs.includes("chats"));
      assert.strictEqual(after.tabs.includes("files"), expectFiles);
      assert.isAtMost(avalonBarMiddleTabs(after.tabs).length, 3);
      const offered = new Set(after.choices.map((choice) => choice.id));
      for (const tab of avalonBarMiddleTabs(after.tabs)) {
        assert.isTrue(offered.has(tab));
      }
      if (action.kind === "reset") {
        const expectedReset = avalonBarLayout({
          ...input,
          bar: { team: bar.team, personal: { rev: bar.personal.rev, tabs: null } },
        });
        assert.deepStrictEqual(after.tabs, expectedReset.tabs);
      }
    }

    // Team default was never mutated by any personal action.
    assert.deepStrictEqual(bar.team, teamSnapshot);
  },
);

it.prop(
  "toggling fixed tabs (chats or files) is always a no-op in avalonBarPersonalMutation",
  [pick(["chats", "files"]), rawTabList],
  ([fixed, raw]) => {
    const bar: AvalonSpaceBar = {
      team: { rev: 1, tabs: null },
      personal: { rev: 2, tabs: ["chats", "tasks", "files"] },
    };
    const current = raw as readonly AvalonDockTab[];
    const res = avalonBarPersonalMutation({
      bar,
      current,
      action: { kind: "toggle", tab: fixed as unknown as AvalonBarTab },
    });
    assert.strictEqual(res.kind, "noop");
  },
);
